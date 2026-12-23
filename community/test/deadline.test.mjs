// One precedence rule: a disclosed deadline is exclusive. Before it the parties
// decide. At or after it the money stays held and the case goes to review,
// whichever command arrives first and whether or not a worker process is alive.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { initial, apply } from '../lib/domain.mjs';
import { exchangeHeld } from '../lib/exchange.mjs';
import { Store } from '../lib/store.mjs';
import { due, sweep } from '../lib/sweep.mjs';

const T0 = 1_900_000_000_000;
const gig = (s, id = 'g1') => s.gigs.find((g) => g.id === id);
const outcome = (s) => ({
  status: gig(s).status,
  deadline: gig(s).deadline,
  held: exchangeHeld(s),
  maya: s.users.maya.balance,
  nico: s.users.nico.balance,
  proof: gig(s).proof,
});
function claimed() {
  const s = initial(T0);
  apply(s, 'maya', { type: 'gig.claim', id: 'g1', terms: gig(s).terms }, T0 + 1000);
  return s;
}
function submitted() {
  const s = claimed();
  apply(s, 'maya', { type: 'gig.submit', id: 'g1', text: 'Flowers arranged, signs up.' }, T0 + 2000);
  return s;
}
const after = (s, steps) => {
  const copy = structuredClone(s);
  for (const [actor, type, at, extra] of steps) {
    try {
      apply(copy, actor, { type, id: 'g1', ...extra }, at);
    } catch {
      /* A refused command leaves the copy unchanged, as the store would. */
    }
  }
  return outcome(copy);
};

test('review deadline: one millisecond before pays, at and after always goes to review', () => {
  const s = submitted();
  const d = gig(s).deadline;
  const early = after(s, [['nico', 'gig.approve', d - 1]]);
  assert.equal(early.status, 'paid');
  assert.equal(early.maya, 30500);
  assert.deepEqual(after(s, [['nico', 'gig.expire', d - 1]]), outcome(s));
  for (const at of [d, d + 1, d + 86_400_000]) {
    const approve = after(s, [['nico', 'gig.approve', at]]);
    const expire = after(s, [['nico', 'gig.expire', at]]);
    assert.equal(approve.status, 'disputed');
    assert.deepEqual(approve, expire);
    // Any order of both commands converges on the same held state.
    assert.deepEqual(
      after(s, [['nico', 'gig.approve', at], ['clock', 'gig.expire', at]]),
      after(s, [['clock', 'gig.expire', at], ['nico', 'gig.approve', at]])
    );
    assert.equal(approve.maya, 24000);
    assert.equal(approve.held, exchangeHeld(s));
    assert.equal(approve.proof, gig(s).proof);
  }
});

test('work deadline: late cancellation cannot race expiry into a silent refund', () => {
  const s = claimed();
  const d = gig(s).deadline;
  assert.equal(after(s, [['maya', 'gig.cancel', d - 1]]).status, 'refunded');
  for (const at of [d, d + 1]) {
    const cancel = after(s, [['maya', 'gig.cancel', at]]);
    assert.equal(cancel.status, 'disputed');
    assert.deepEqual(cancel, after(s, [['clock', 'gig.expire', at]]));
  }
});

test('late evidence and a late account of the problem stay admissible in either order', () => {
  const s = claimed();
  const d = gig(s).deadline;
  const proof = { text: 'Finished late. The bridge was up.' };
  const a = after(s, [['maya', 'gig.submit', d, proof], ['clock', 'gig.expire', d]]);
  const b = after(s, [['clock', 'gig.expire', d], ['maya', 'gig.submit', d, proof]]);
  assert.deepEqual(a, b);
  assert.equal(a.proof, proof.text);
  assert.equal(a.status, 'disputed');
  for (const steps of [
    [['nico', 'gig.dispute', d, { text: 'Nobody came to the stand.' }], ['clock', 'gig.expire', d]],
    [['clock', 'gig.expire', d], ['nico', 'gig.dispute', d, { text: 'Nobody came to the stand.' }]],
  ]) {
    const copy = structuredClone(s);
    for (const [actor, type, at, extra] of steps) {
      try {
        apply(copy, actor, { type, id: 'g1', ...extra }, at);
      } catch {
        /* Already routed. */
      }
    }
    assert.equal(gig(copy).reason, 'Nobody came to the stand.');
    assert.equal(gig(copy).disputedBy, 'nico');
  }
});

test('a stalled reviewer never releases the hold and a routed case still resolves fairly', () => {
  const s = submitted();
  const d = gig(s).deadline;
  apply(s, 'clock', { type: 'gig.expire', id: 'g1' }, d);
  const year = d + 365 * 86_400_000;
  for (const [actor, type] of [['nico', 'gig.approve'], ['nico', 'gig.cancel'], ['maya', 'gig.cancel'], ['clock', 'gig.expire']])
    assert.throws(() => apply(structuredClone(s), actor, { type, id: 'g1' }, year));
  assert.equal(gig(s).status, 'disputed');
  assert.equal(s.users.maya.balance, 24000);
  apply(s, 'sam', { type: 'gig.resolve', id: 'g1', text: 'Photos match the plan.', pay: true }, year);
  assert.equal(s.users.maya.balance, 30500);
});

test('the clock may only expire. It cannot approve, resolve, post or read', () => {
  const s = submitted();
  const d = gig(s).deadline;
  for (const type of ['gig.approve', 'gig.resolve', 'gig.cancel', 'group.create', 'save.deposit'])
    assert.throws(() => apply(structuredClone(s), 'clock', { type, id: 'g1' }, d));
});

test('durable expiry: concurrent, retried, restarted and skewed clocks give one effect', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ps-deadline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'x.sqlite');
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  let db = new Store(path, initial(T0));
  const act = (store, actor, command) =>
    store.commit({ version: store.read().version, actor, key: randomUUID(), command }, apply);
  act(db, 'maya', { type: 'gig.claim', id: 'g1', terms: gig(db.read().state).terms });
  act(db, 'maya', { type: 'gig.submit', id: 'g1', text: 'Flowers arranged.' });
  const d = gig(db.read().state).deadline;

  t.mock.timers.setTime(d - 1);
  assert.equal(due(db.read().state, d - 1).some((x) => x.id === 'g1'), false);

  // The worker process is down across the deadline. The command itself enforces it.
  t.mock.timers.setTime(d);
  const other = new Store(path);
  const late = act(other, 'nico', { type: 'gig.approve', id: 'g1' });
  assert.equal(late.receipt.amount, undefined, 'no money moved');
  assert.equal(gig(db.read().state).status, 'disputed');
  other.close();

  // Two sweepers, a retry and a restart produce one receipt per overdue item.
  const second = new Store(path);
  const first = sweep(db, d + 86_400_000 * 3);
  sweep(second, d + 86_400_000 * 3);
  sweep(db, d + 86_400_000 * 3);
  second.close();
  db.close();
  db = new Store(path);
  assert.deepEqual(sweep(db, d + 86_400_000 * 3), []);
  const receipts = db.receipts().filter((r) => r.type === 'gig.expire');
  assert.equal(new Set(receipts.map((r) => r.ref)).size, receipts.length);
  assert.equal(receipts.length, first.length);
  assert.ok(receipts.every((r) => r.actor === 'clock'));

  // A clock that jumps backwards is refused instead of reviving a closed window.
  t.mock.timers.setTime(T0 - 5000);
  assert.throws(() => act(db, 'nico', { type: 'gig.approve', id: 'g1' }));
  db.close();
});
