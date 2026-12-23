import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { id, ZeroHash } from 'ethers';
import { initial, apply } from '../lib/domain.mjs';
import { Store } from '../lib/store.mjs';
import { account, fixture, createLab, attest } from './lab.mjs';

const worker = account('maya');
const poster = account('nico');
const reviewer = account('sam');
const host = account('lea');

function station(t) {
  const db = new Store(':memory:', initial());
  t.after(() => db.close());
  const act = (actor, command) =>
    db.commit(
      {
        actor,
        command,
        key: randomUUID(),
        version: db.read().version,
      },
      apply
    ).receipt;
  return { db, act };
}

test('a paid gig creates exactly one locked credential for the worker', async (t) => {
  const { db, act } = station(t);
  const { id: ref, terms } = db.read().state.gigs[0];
  act('maya', { type: 'gig.claim', id: ref, terms });
  const proof = act('maya', { type: 'gig.submit', id: ref, text: 'Stand complete' });
  const paid = act('nico', { type: 'gig.approve', id: ref });
  const lab = await createLab(db.fingerprint);
  await assert.rejects(lab.ingest(proof), /Ineligible/);
  await assert.rejects(lab.ingest({ ...paid, subject: 'lea' }), /Untrusted/);
  const results = await Promise.allSettled([lab.ingest(paid), lab.ingest(paid)]);
  assert.equal(results[0].value.owner, worker);
  assert.equal(results[0].value.issued, id(paid.signature));
  assert.match(results[1].reason.message, /revert/);
  const foreign = await createLab('a'.repeat(64));
  await assert.rejects(foreign.ingest(paid), /Untrusted/);
});

test('buy, present and check in once using signed records from the app', async (t) => {
  const { db, act } = station(t);
  const lab = await createLab(db.fingerprint);
  const buy = act('maya', { type: 'event.buy', id: 'e1' });
  const other = act('nico', { type: 'event.buy', id: 'e1' });
  act('maya', { type: 'event.present', id: 'e1' });
  const check = act('lea', { type: 'event.checkin', id: 'e1', pass: buy.ref, presentation: 1 });
  const unrelated = await lab.ingest(other);
  await assert.rejects(lab.ingest(check), /revert/);
  const issued = await lab.ingest(buy);
  assert.equal(issued.owner, worker);
  assert.notEqual(unrelated.token, issued.token);
  assert.equal(issued.consumed, ZeroHash);
  const used = await lab.ingest(check);
  assert.equal(used.token, issued.token);
  assert.equal(used.owner, null);
  assert.equal(used.consumed, id(check.signature));
  await assert.rejects(lab.ingest(check), /revert/);
  await assert.rejects(lab.ingest(buy), /revert/);
});

test('issuer, evidence, price, ordering, locks and permanent consumption hold inside the EVM', async () => {
  const pass = await fixture('LocalPass', [id('pin')]);
  const ref = id('e1-pass-1');
  const fields = [true, ref, worker, 2000, 9, id('buy')];
  const use = [ref, host, 2000, 11, id('admit')];
  await assert.rejects(pass('issue', fields, worker), /revert/);
  const [token] = await pass('issue', fields);
  assert.equal((await pass('supportsInterface', ['0xb45a3c0e']))[0], true);
  assert.equal((await pass('supportsInterface', ['0x80ac58cd']))[0], true);
  assert.equal((await pass('locked', [token]))[0], true);
  for (const [name, args] of [
    ['approve', [poster, token]],
    ['setApprovalForAll', [poster, true]],
    ['transferFrom', [worker, poster, token]],
    ['safeTransferFrom(address,address,uint256)', [worker, poster, token]],
    ['consume', use],
  ])
    await assert.rejects(pass(name, args, worker), /revert/);
  for (const invalid of [
    [ref, host, 2001, 11, id('admit')],
    [ref, host, 2000, 8, id('admit')],
    [ref, worker, 2000, 11, id('admit')],
    [ref, host, 2000, 11, id('buy')],
  ])
    await assert.rejects(pass('consume', invalid), /revert/);
  await pass('consume', use);
  await assert.rejects(pass('ownerOf', [token]), /revert/);
  await assert.rejects(pass('consume', [...use.slice(0, 4), id('other check')]), /revert/);
  await assert.rejects(pass('issue', [...fields.slice(0, 5), id('other buy')]), /revert/);
  const [work] = await pass('issue', [false, ref, worker, 2000, 12, id('work')]);
  assert.notEqual(work, token);
  await assert.rejects(pass('consume', [ref, host, 2000, 13, id('more')]), /revert/);
});

test('escrow fixes the offer and pays only the claimant after proof and poster approval', async () => {
  const job = await fixture('LocalCommitment', [poster, reviewer]);
  const ref = id('g1'),
    terms = id('terms');
  await job('reserve', [ref, terms, 6500], poster);
  assert.equal((await job('balance', [poster]))[0], 43500n);
  assert.equal((await job('held'))[0], 6500n);
  await assert.rejects(job('reserve', [id('g2'), terms, 45000], poster), /revert/);
  await assert.rejects(job('claim', [ref, id('different')], worker), /revert/);
  await assert.rejects(job('claim', [ref, terms], reviewer), /revert/);
  await job('claim', [ref, terms], worker);
  await assert.rejects(job('claim', [ref, terms], host), /revert/);
  await assert.rejects(job('settle', [ref, true], poster), /revert/);
  await job('submit', [ref, id('proof')], worker);
  await assert.rejects(job('settle', [ref, true], worker), /revert/);
  await job('settle', [ref, true], poster);
  await assert.rejects(job('settle', [ref, true], poster), /revert/);
  assert.equal((await job('balance', [worker]))[0], 6500n);
  assert.equal((await job('held'))[0], 0n);
});

test('only the independent reviewer can unfreeze a dispute, never pay without proof', async () => {
  const job = await fixture('LocalCommitment', [poster, reviewer]);
  for (const pay of [false, true]) {
    const ref = id(String(pay)),
      terms = id('terms');
    await job('reserve', [ref, terms, 4000], poster);
    await job('claim', [ref, terms], worker);
    await job('dispute', [ref], worker);
    await assert.rejects(job('settle', [ref, false], poster), /revert/);
    await assert.rejects(job('settle', [ref, true], reviewer), /revert/);
    if (pay) await job('submit', [ref, id('proof')], worker);
    await assert.rejects(job('settle', [ref, pay], worker), /revert/);
    await job('settle', [ref, pay], reviewer);
    await assert.rejects(job('settle', [ref, !pay], reviewer), /revert/);
  }
  assert.equal((await job('held'))[0], 0n);
  assert.equal((await job('balance', [poster]))[0], 46000n);
  assert.equal((await job('balance', [worker]))[0], 4000n);
});

test('server adapter checks its inputs and returns a portable, JSON-safe mirror', async (t) => {
  const { db, act } = station(t);
  const pin = db.fingerprint;
  const purchase = act('maya', { type: 'event.buy', id: 'e1' });
  const different = act('nico', { type: 'event.buy', id: 'e1' });
  act('maya', { type: 'event.present', id: 'e1' });
  const check = act('lea', {
    type: 'event.checkin',
    id: 'e1',
    pass: purchase.ref,
    presentation: 1,
  });
  await assert.rejects(attest(pin, different, check), /mismatch/);
  await assert.rejects(attest(pin, purchase, { ...check, ref: different.ref }), /Untrusted/);
  await assert.rejects(attest(pin, check), /issuance/);
  const issued = await attest(pin, purchase);
  assert.equal(issued.owner, worker);
  assert.equal(issued.status, 'issued');
  assert.equal(issued.proof.consumed, null);
  const consumed = JSON.parse(JSON.stringify(await attest(pin, purchase, check)));
  assert.equal(issued.tokenId, consumed.tokenId);
  assert.equal(consumed.owner, null);
  assert.equal(consumed.status, 'consumed');
  assert.deepEqual(consumed.proof, {
    chainId: 31337,
    issued: id(purchase.signature),
    consumed: id(check.signature),
  });
});

async function group() {
  const call = await fixture('LocalTreasury', [[poster, host, worker, account('seller')]]);
  await call('invite', [host], poster);
  await assert.rejects(call('contribute', [8000], poster), /revert/);
  await call('join', [], host);
  await call('contribute', [8000], poster);
  await call('contribute', [6000], host);
  await call('invite', [worker], poster);
  return call;
}

test('snapshot group vote matches the app and pays only at threshold, exactly once', async (t) => {
  const { db, act } = station(t);
  const call = await group();
  const starting = db.read().state.users.maya.balance;
  const proposal = act('nico', {
    type: 'group.propose',
    id: 'c1',
    title: 'Rent tables',
    amount: 4300,
    recipient: 'maya',
  }).ref;
  const ref = id(proposal);
  await call('propose', [ref, worker, 4300], poster);
  const snapshot = await call('proposals', [ref]);
  assert.equal(snapshot.threshold, BigInt(db.read().state.groups[0].proposals[0].threshold));
  await assert.rejects(call('propose', [id('second'), worker, 2000], host), /revert/);
  act('maya', { type: 'group.join', id: 'c1' });
  await call('join', [], worker);
  const vote = { type: 'group.vote', id: 'c1', proposal, yes: true };
  assert.throws(() => act('maya', vote));
  await assert.rejects(call('vote', [ref, true], worker), /revert/);
  act('nico', vote);
  await call('vote', [ref, true], poster);
  assert.equal((await call('pool'))[0], 14000n);
  assert.throws(() => act('nico', vote));
  await assert.rejects(call('vote', [ref, true], poster), /revert/);
  const result = act('lea', vote);
  await call('vote', [ref, true], host);
  const state = db.read().state;
  assert.equal(result.amount, 4300);
  assert.equal((await call('pool'))[0], BigInt(state.groups[0].balance));
  assert.equal(
    (await call('balance', [worker]))[0] - 10000n,
    BigInt(state.users.maya.balance - starting)
  );
  assert.equal((await call('active'))[0], ZeroHash);
  await assert.rejects(call('vote', [ref, true], host), /revert/);
  await assert.rejects(call('propose', [ref, worker, 4300], poster), /revert/);
});

test('late joins, conflicts, rejection and expiry cannot redirect or strand group funds', async () => {
  const call = await group();
  const ref = id('first'),
    second = id('second'),
    seller = account('seller');
  await call('propose', [ref, seller, 2500], host);
  await call('join', [], worker);
  await assert.rejects(call('vote', [ref, true], worker), /revert/);
  await call('vote', [ref, false], poster);
  assert.equal((await call('active'))[0], ZeroHash);
  assert.equal((await call('proposals', [ref])).status, 3n);
  await call('propose', [second, host, 10000], poster);
  await assert.rejects(call('vote', [second, true], host), /revert/);
  await assert.rejects(call('expire', [second], poster), /revert/);
  await assert.rejects(call('vote', [second, true], worker, 86400), /revert/);
  await call('expire', [second], worker);
  assert.equal((await call('active'))[0], ZeroHash);
  assert.equal((await call('proposals', [second])).status, 4n);
  assert.equal((await call('pool'))[0], 14000n);
});

import { createBridge, readJournal } from './bridge.mjs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, copyFileSync, rmSync } from 'node:fs';
test('signed journal rebuilds the local VM after interruption, rejects divergence and invalidates a gift or refund', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ps-journal-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const path = join(dir, 'ledger');
  const store = new Store(path, initial());
  const pin = store.fingerprint;
  const run = (actor, command) =>
    store.commit({ actor, command, key: randomUUID(), version: store.read().version }, apply)
      .receipt;
  const m = await createBridge(pin);
  const pass = run('maya', { type: 'event.buy', id: 'e1' }).ref;
  const saved = await m.sync(store.receipts());
  const first = m.proof(pass, 1);
  assert.equal(first.owner, worker);
  assert.deepEqual(await m.sync(store.receipts()), saved);
  const offer = run('maya', { type: 'event.gift', id: 'e1', user: 'nico' }).ref;
  run('nico', { type: 'event.accept', id: 'e1', offer });
  await m.sync(store.receipts());
  assert.throws(() => m.proof(pass, 1));
  assert.equal(m.proof(pass, 3).owner, poster);
  assert.notEqual(m.proof(pass, 3).tokenId, first.tokenId);
  run('nico', { type: 'event.present', id: 'e1' });
  run('lea', { type: 'event.checkin', id: 'e1', pass, presentation: 1 });
  const returned = run('maya', { type: 'event.buy', id: 'e2' }).ref;
  run('nico', { type: 'event.cancel', id: 'e2' });
  const snapshot = await m.sync(store.receipts());
  store.close();
  const copy = join(dir, 'copy');
  copyFileSync(path, copy);
  const rows = readJournal(copy);
  const rebuilt = await createBridge(pin, saved);
  assert.deepEqual(await rebuilt.sync(rows), snapshot);
  assert.deepEqual(rebuilt.proof(pass, 7), m.proof(pass, 7));
  assert.equal(rebuilt.proof(pass, 7).status, 'consumed');
  assert.equal(rebuilt.proof(returned, 7).status, 'void');
  await assert.rejects(rebuilt.sync(rows.slice(0, -1)), /divergence/);
  assert.throws(() => rebuilt.proof(pass, 7));
  const forged = structuredClone(rows);
  forged[1].actor = 'sam';
  await assert.rejects(m.sync(forged), /divergence/);
  const bad = await createBridge(pin, { version: 1, head: 'a'.repeat(64) });
  await assert.rejects(bad.sync(rows), /divergence/);
});
