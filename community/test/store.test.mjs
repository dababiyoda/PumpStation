import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createPublicKey, verify } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isMainThread, parentPort, workerData, Worker } from 'node:worker_threads';
import { Store, verifyReceipt } from '../lib/store.mjs';

function pathFor(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ps-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'station.db');
}
function request(version = 0) {
  return {
    key: randomUUID(),
    version,
    actor: 'poster',
    command: { type: 'gig.approve', note: 'private note' },
  };
}
function approve(state, actor, command, now) {
  assert.equal(actor, 'poster');
  assert.ok(Number.isSafeInteger(now));
  state.paid += 500;
  return { ref: 'gig-1', amount: 500, subject: 'worker', note: command.note };
}

function race(path, barrier, action) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { path, barrier, action } });
    worker.on('message', resolve);
    worker.on('error', reject);
    worker.on('exit', (code) => {
      if (code) reject(new Error('worker failed'));
    });
  });
}

if (!isMainThread) {
  const { path, barrier, action } = workerData;
  const db = new Store(path);
  const gate = new Int32Array(barrier);
  if (Atomics.add(gate, 0, 1) === 0) {
    assert.notEqual(Atomics.wait(gate, 0, 1, 10_000), 'timed-out');
  } else {
    Atomics.notify(gate, 0);
  }
  let result;
  try {
    result = db.commit(action, approve);
  } catch (error) {
    result = error.code;
  }
  db.close();
  parentPort.postMessage(result);
} else {
  test('signed local receipts are independently verifiable, minimal and issuer-pinned', (t) => {
    const db = new Store(':memory:', { paid: 0, alias: 'private alias' });
    t.after(() => db.close());
    const action = request();
    const { receipt } = db.commit(action, approve);
    const pin = db.fingerprint;
    assert.equal(verifyReceipt(receipt, pin), true);
    assert.doesNotMatch(JSON.stringify(receipt), /private note|private alias/);
    assert.ok(!JSON.stringify(receipt).includes(action.key));
    const { signature, ...body } = receipt;
    // Independent verifier for the flat schema, without this store's encoder.
    const key = createPublicKey({
      key: Buffer.from(receipt.publicKey, 'base64url'),
      type: 'spki',
      format: 'der',
    });
    assert.ok(
      verify(
        null,
        Buffer.from(JSON.stringify(body, Object.keys(body).sort())),
        key,
        Buffer.from(signature, 'base64url')
      )
    );
    for (const change of [
      { amount: 555 },
      { version: 2 },
      { ref: 'other' },
      { subject: 'another' },
      { authority: true },
      { signature: signature + '=' },
      { publicKey: null },
    ])
      assert.equal(verifyReceipt({ ...receipt, ...change }, pin), false);
    assert.equal(verifyReceipt(receipt), false);
    assert.equal(verifyReceipt(receipt, '0'.repeat(64)), false);
    receipt.subject = 'edited';
    db.receipts()[0].amount = 555;
    assert.ok(verifyReceipt(db.receipts()[0], pin));
  });

  test('retry returns the original receipt after restart, stale and conflicting requests fail', (t) => {
    const path = pathFor(t);
    const first = new Store(path, { paid: 0 });
    const action = request();
    const saved = first.commit(action, approve);
    first.commit(request(1), approve);
    first.close();
    const db = new Store(path, { paid: 0 });
    t.after(() => db.close());
    const retry = { ...action, command: { note: 'private note', type: 'gig.approve' } };
    assert.deepEqual(db.commit(retry, assert.fail), saved);
    assert.throws(() => db.commit({ ...action, command: { type: 'gig.cancel' } }, approve), {
      code: 'REPLAY',
    });
    assert.throws(() => db.commit(request(), approve), { code: 'STALE' });
    assert.deepEqual(db.read(), { version: 2, state: { paid: 1000 } });
    assert.equal(db.receipts().length, 2);
  });

  test('failed mutation and invalid receipt leave no changes, key still usable', (t) => {
    const db = new Store(':memory:', { paid: 0 });
    t.after(() => db.close());
    const action = request();
    assert.throws(
      () =>
        db.commit(action, (s) => {
          s.paid = 500;
          throw Error('denied');
        }),
      /denied/
    );
    assert.throws(() => db.commit(action, () => ({ ref: 'gig', amount: -1 })), /INVALID/);
    assert.deepEqual(db.read(), { version: 0, state: { paid: 0 } });
    assert.deepEqual(db.receipts(), []);
    db.commit(action, approve);
    assert.equal(db.read().state.paid, 500);
  });

  for (const sameKey of [false, true]) {
    test(
      sameKey ? 'concurrent retries debit once' : 'concurrent compare-and-swap has one winner',
      async (t) => {
        const path = pathFor(t);
        const db = new Store(path, { paid: 0 });
        t.after(() => db.close());
        const barrier = new SharedArrayBuffer(4);
        const first = request();
        const results = await Promise.all([
          race(path, barrier, first),
          race(path, barrier, sameKey ? first : request()),
        ]);
        if (sameKey) assert.deepEqual(results[0], results[1]);
        else assert.equal(results.filter((r) => r === 'STALE').length, 1);
        assert.deepEqual(db.read(), { version: 1, state: { paid: 500 } });
        assert.equal(db.receipts().length, 1);
      }
    );
  }

  test('state mutation outside this handle is detected on read and restart', (t) => {
    const path = pathFor(t);
    const db = new Store(path, { paid: 0 });
    db.commit(request(), approve);
    const other = new DatabaseSync(path);
    other.exec(`UPDATE snapshot SET state='{"paid":999}'`);
    other.close();
    assert.throws(() => db.read(), /INTEGRITY/);
    db.close();
    assert.throws(() => new Store(path), /INTEGRITY/);
  });

  test('append-only log rejects edits and verifies every prior event before serving', (t) => {
    const path = pathFor(t);
    const db = new Store(path, { paid: 0 });
    db.commit(request(), approve);
    db.commit(request(1), approve);
    db.close();
    const other = new DatabaseSync(path);
    assert.throws(() => other.exec('DELETE FROM events'), /append only/);
    assert.throws(() => other.exec('UPDATE events SET receipt = receipt'), /append only/);
    other.exec(`DROP TRIGGER events_update;
      UPDATE events SET receipt=json_set(receipt,'$.amount',999) WHERE version=1`);
    other.close();
    assert.throws(() => new Store(path), /INTEGRITY/);
  });

  test('missing key or missing data cannot silently reset identity', (t) => {
    const path = pathFor(t);
    new Store(path, {}).close();
    rmSync(path + '.key');
    assert.throws(() => new Store(path, {}), { code: 'ENOENT' });
    const other = pathFor(t);
    new Store(other, {}).close();
    rmSync(other);
    assert.throws(() => new Store(other, {}), { code: 'EEXIST' });
  });
}
