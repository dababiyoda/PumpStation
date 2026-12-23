import test from 'node:test';
import assert from 'node:assert/strict';
import { initial, apply } from '../lib/domain.mjs';
import { Store } from '../lib/store.mjs';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const id = 'g1';
const start = Date.now();
function setup(t = start) {
  const s = initial(t);
  apply(s, 'maya', { type: 'gig.claim', id, terms: s.gigs[0].terms }, t);
  return s;
}
const note = { type: 'gig.submit', id, text: 'Flowers and prices ready' };
const expire = { type: 'gig.expire', id };
const approve = { type: 'gig.approve', id };
test('review deadline is exclusive and both command orders have the same financial outcome', () => {
  const state = setup();
  apply(state, 'maya', note, start);
  for (const dt of [-1, 0, 1])
    for (const steps of [
      [expire, approve],
      [approve, expire],
    ]) {
      const s = structuredClone(state),
        when = s.gigs[0].deadline + dt;
      for (const action of steps) {
        const call = () => apply(s, 'nico', action, when);
        if (s.gigs[0].status !== 'submitted' || (action === expire && dt < 0)) assert.throws(call);
        else call();
      }
      assert.equal(s.gigs[0].status, dt < 0 ? 'paid' : 'disputed');
      assert.equal(s.users.maya.balance, dt < 0 ? 30500 : 24000);
      assert.equal(s.gigs[0].proof, note.text);
    }
});
test('missed work goes to review even when cancellation races the deadline', () => {
  for (const dt of [-1, 0, 1]) {
    const s = setup(),
      due = s.gigs[0].deadline;
    apply(s, 'maya', { type: 'gig.cancel', id }, due + dt);
    assert.equal(s.gigs[0].status, dt < 0 ? 'refunded' : 'disputed');
    if (dt >= 0) {
      apply(s, 'maya', note, due + dt + 1);
      assert.equal(s.gigs[0].proof, note.text);
      assert.throws(() =>
        apply(s, 'sam', { type: 'gig.resolve', id, pay: true, text: 'Seen.' }, due - 100)
      );
    }
  }
});

import { recover } from '../lib/recovery.mjs';
test('restart with a stalled reviewer preserves evidence and holds, then pays only once', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ps-deadline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'local.db');
  const s = setup(start - 3 * 86400000);
  apply(s, 'maya', note, start - 3 * 86400000);
  const before = s.users.maya.balance;
  new Store(path, s).close();
  const db = new Store(path);
  t.after(() => db.close());
  assert.equal(recover(db), 7);
  assert.equal(recover(db), 0);
  assert.equal(db.read().state.gigs[0].status, 'disputed');
  assert.equal(db.read().state.users.maya.balance, before);
  assert.equal(db.receipts().filter((r) => r.ref === id && r.actor === 'clock').length, 1);
  const act = (actor, command) =>
    db.commit({ version: db.read().version, actor, command, key: randomUUID() }, apply);
  act('maya', { type: 'gig.appeal', id, text: 'Please check my original note.' });
  const req = {
    version: db.read().version,
    actor: 'sam',
    command: { type: 'gig.resolve', id, text: 'Setup confirmed', pay: true },
    key: randomUUID(),
  };
  const res = db.commit(req, apply);
  const reopened = new Store(path);
  try {
    assert.deepEqual(reopened.commit(req, apply), res);
    assert.equal(reopened.read().state.users.maya.balance, before + 6500);
    assert.throws(() => act('sam', req.command));
  } finally {
    reopened.close();
  }
});

import { changeStop } from '../lib/safety.mjs';
test('a pinned operator stop rejects new commitments across restart while preserving evidence and recourse', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ps-stop-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'local.db');
  const db = new Store(path, setup());
  const pin = db.fingerprint;
  const key = randomUUID();
  assert.throws(() => changeStop(db, '0'.repeat(64), 0, 'pause', key));
  const pause = changeStop(db, pin, 0, 'pause', key);
  assert.deepEqual(changeStop(db, pin, 0, 'pause', key), pause);
  db.close();
  const again = new Store(path);
  t.after(() => again.close());
  const send = (actor, command) =>
    again.commit({ actor, command, key: randomUUID(), version: again.read().version }, apply);
  assert.throws(() => send('nico', { type: 'lab.resume' }));
  assert.throws(() => send('maya', { type: 'event.buy', id: 'e1' }));
  send('maya', note);
  send('nico', { type: 'gig.dispute', id, text: 'Review required' });
  send('sam', { type: 'gig.resolve', id, text: 'Complete', pay: true });
  assert.equal(again.read().state.users.maya.balance, 30500);
  assert.throws(() => changeStop(again, pin, 1, 'resume', randomUUID()));
  changeStop(again, pin, 4, 'resume', randomUUID());
  send('maya', { type: 'event.buy', id: 'e1' });
  assert.equal(again.read().state.users.maya.balance, 26000);
});
