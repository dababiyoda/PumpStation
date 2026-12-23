import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initial, apply, project } from '../lib/domain.mjs';
import { crewHeld } from '../lib/crew.mjs';
import { recover } from '../lib/recovery.mjs';
import { Store, verifyReceipt } from '../lib/store.mjs';

const start = Date.parse('2026-12-23T10:00:00Z');
const offer = {
  type: 'crew.offer',
  owner: 'nico',
  title: 'Market table',
  shares: [
    { member: 'maya', amount: 4501, detail: 'Arrange the flowers' },
    { member: 'lea', amount: 3502, detail: 'Set out signs' },
  ],
};
const reject = (s, actor, cmd, now = start) =>
  assert.throws(() => apply(structuredClone(s), actor, cmd, now));
function proposal(s) {
  apply(s, 'maya', offer, start);
  const { id, digest } = s.crews[0];
  return {
    id,
    accept: { type: 'crew.accept', id, digest },
    fund: { type: 'crew.fund', id, digest },
    decline: { type: 'crew.decline', id, digest },
    submit: { type: 'crew.submit', id, member: 'maya', text: 'Private note from Maya' },
    pay: { type: 'crew.pay', id, member: 'maya' },
    expire: { type: 'crew.expire', id, member: 'maya' },
    dispute: { type: 'crew.dispute', id, member: 'lea', text: 'Missing price board' },
    refund: { type: 'crew.resolve', id, member: 'lea', text: 'No completed work', pay: false },
  };
}
function funded(s) {
  const x = proposal(s);
  apply(s, 'lea', x.accept, start);
  apply(s, 'nico', x.fund, start);
  return x;
}

test('PS-FIRE-MOBILITY · worker proposal, precise split, third-party hold and withdrawal', () => {
  const s = initial(start);
  const before = s.users.nico.balance;
  const x = proposal(s);
  assert.equal(s.users.nico.balance, before);
  assert.equal(crewHeld(s), 0);
  assert.equal(project(s, 'sam').crews.length, 0);
  reject(s, 'nico', x.fund);
  reject(s, 'maya', x.accept);
  reject(s, 'lea', { ...x.accept, digest: 'modified' });
  reject(s, 'lea', { ...x.accept, amount: 4501 });
  apply(s, 'lea', x.accept, start);
  reject(s, 'lea', x.accept);
  reject(s, 'sam', x.fund);
  reject(s, 'lea', x.fund);
  const withdrawn = structuredClone(s);
  apply(withdrawn, 'lea', x.decline, start);
  reject(withdrawn, 'nico', x.fund);
  assert.equal(crewHeld(withdrawn), 0);
  const tampered = structuredClone(s);
  tampered.crews[0].shares[0].amount++;
  reject(tampered, 'nico', x.fund);
  const receipt = apply(s, 'nico', x.fund, start);
  assert.equal(receipt.amount, 8003);
  assert.equal(s.users.nico.balance, before - 8003);
  assert.equal(crewHeld(s), 8003);
  reject(s, 'nico', x.fund);
  reject(s, 'maya', x.decline);
});

test('PS-FIRE-MOBILITY · invalid splits, self-dealing, insolvency and partial failure are atomic', () => {
  const s = initial(start);
  for (const patch of [
    { amount: 1.2 },
    { amount: -1 },
    { amount: 0 },
    { amount: 50000 },
    { member: 'maya' },
    { member: 'sam' },
    { member: 'nico' },
    { detail: '' },
  ]) {
    const bad = structuredClone(offer);
    Object.assign(bad.shares[1], patch);
    reject(s, 'maya', bad);
  }
  reject(s, 'nico', offer);
  reject(s, 'sam', offer);
  const x = proposal(s);
  apply(s, 'lea', x.accept, start);
  const poor = structuredClone(s);
  poor.users.nico.balance = 8002;
  reject(poor, 'nico', x.fund);
  const gig = s.gigs.find((g) => g.id === 'g1');
  apply(s, 'lea', { type: 'gig.claim', id: gig.id, terms: gig.terms }, start);
  const before = structuredClone(s);
  assert.throws(() => apply(s, 'nico', x.fund, start));
  assert.deepEqual(s, before);
});

test('PS-FIRE-MOBILITY · uncontested work is paid while the other share stays held for appeal', () => {
  const s = initial(start);
  const before = structuredClone(s.users);
  const x = funded(s);
  reject(s, 'lea', x.submit);
  reject(s, 'nico', x.pay);
  apply(s, 'maya', x.submit, start);
  apply(s, 'nico', x.dispute, start);
  assert.equal(JSON.stringify(project(s, 'lea')).includes(x.submit.text), false);
  assert.equal(JSON.stringify(project(s, 'maya')).includes(x.dispute.text), false);
  const review = project(s, 'sam').crews[0];
  assert.equal(review.shares.length, 1);
  assert.equal(review.shares[0].member, 'lea');
  reject(s, 'sam', { ...x.refund, pay: true });
  reject(s, 'maya', x.refund);
  reject(s, 'nico', x.refund);
  apply(s, 'nico', x.pay, start);
  assert.equal(crewHeld(s), 3502);
  assert.equal(s.users.maya.balance, before.maya.balance + 4501);
  assert.equal(project(s, 'maya').earned, 4501);
  reject(s, 'nico', x.pay);
  const appeal = { type: 'crew.appeal', id: x.id, member: 'lea', text: 'Please check the stall.' };
  apply(s, 'lea', appeal, start);
  reject(s, 'lea', appeal);
  assert.equal(project(s, 'sam').crews[0].shares[0].appeals.length, 1);
  apply(s, 'sam', x.refund, start);
  assert.equal(s.crews[0].status, 'closed');
  assert.equal(s.users.nico.balance, before.nico.balance - 4501);
  assert.equal(s.users.lea.balance, before.lea.balance);
  assert.equal(crewHeld(s), 0);
  assert.equal(project(s, 'sam').crews.length, 0);
  reject(s, 'sam', x.refund);
});

test('PS-FIRE-MOBILITY · exclusive invitation, submission and review deadlines, even without scheduler', () => {
  const proposed = initial(start);
  const y = proposal(proposed);
  const expires = proposed.crews[0].expires;
  reject(proposed, 'lea', y.accept, expires);
  apply(proposed, 'nico', y.expire, expires);
  assert.equal(proposed.crews[0].status, 'expired');
  assert.equal(crewHeld(proposed), 0);
  const s = initial(start);
  const x = funded(s);
  const deadline = s.crews[0].shares[0].deadline;
  for (const offset of [-1, 0, 1]) {
    const copy = structuredClone(s);
    const row = copy.crews[0].shares[0];
    apply(copy, 'maya', x.submit, deadline + offset);
    assert.equal(row.proof, x.submit.text);
    assert.equal(row.status, offset < 0 ? 'submitted' : 'disputed');
  }
  apply(s, 'maya', x.submit, start);
  const review = s.crews[0].shares[0].deadline;
  for (const offset of [-1, 0, 1]) {
    const copy = structuredClone(s);
    apply(copy, 'nico', x.pay, review + offset);
    assert.equal(copy.crews[0].shares[0].status, offset < 0 ? 'paid' : 'disputed');
    assert.equal(crewHeld(copy), offset < 0 ? 3502 : 8003);
  }
  apply(s, 'nico', x.expire, review);
  reject(s, 'nico', x.pay, review);
  apply(
    s,
    'sam',
    { ...x.refund, member: 'maya', pay: true, text: 'Evidence accepted' },
    review + 1
  );
  assert.equal(crewHeld(s), 3502);
});

test('PS-FIRE-MOBILITY · persisted distinct payment receipts and exactly one settlement per worker', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const s = initial(start);
  const x = funded(s);
  const db = new Store(':memory:', s);
  try {
    for (const member of ['maya', 'lea']) {
      const commit = (actor, command) => ({
        actor,
        key: randomUUID(),
        version: db.read().version,
        command,
      });
      db.commit(commit(member, { ...x.submit, member }), apply);
      const pay = commit('nico', { ...x.pay, member });
      const result = db.commit(pay, apply);
      assert.deepEqual(db.commit(pay, apply), result);
      assert.equal(result.receipt.subject, member);
      assert.equal(result.receipt.ref, x.id + '.' + member);
      assert.ok(verifyReceipt(result.receipt, db.fingerprint));
    }
    const { state } = db.read();
    assert.equal(state.crews[0].status, 'closed');
    assert.equal(crewHeld(state), 0);
    assert.equal(db.receipts().length, 4);
  } finally {
    db.close();
  }
});

test('PS-FIRE-MOBILITY · missed crew deadlines reconcile once, no premature transfer', (t) => {
  const s = initial(start);
  const x = funded(s);
  const g = s.gigs.find((item) => item.id === 'g1');
  reject(s, 'maya', { type: 'gig.claim', id: g.id, terms: g.terms });
  apply(s, 'maya', x.submit, start);
  const deadline = s.crews[0].shares[1].deadline;
  t.mock.timers.enable({ apis: ['Date'], now: deadline });
  const store = new Store(':memory:', s);
  try {
    assert.equal(recover(store), 1);
    assert.equal(recover(store), 0);
    const current = store.read().state;
    assert.equal(current.crews[0].shares[0].status, 'submitted');
    assert.equal(current.crews[0].shares[1].status, 'disputed');
    assert.equal(crewHeld(current), 8003);
    assert.equal(store.receipts()[0].type, 'crew.expire');
    assert.equal(store.receipts()[0].actor, 'clock');
    assert.deepEqual(current.users, s.users);
  } finally {
    store.close();
  }
});
