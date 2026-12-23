import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { initial, apply, project } from '../lib/domain.mjs';
import { deals, dealView, verifyDeal } from '../lib/deals.mjs';
import { exchange } from '../lib/exchange.mjs';
import { Store, verifyReceipt } from '../lib/store.mjs';

const now = 1_900_000_000_000;
const terms = {
  title: 'Move a couch',
  detail: 'Confirm handoff',
  amount: 7500,
  minutes: 60,
  remote: false,
  payer: 'nico',
};
const offer = { type: 'deal.propose', ...terms, other: 'maya', byCode: false };
const action = (d, op = 'accept') => ({
  type: 'deal.' + op,
  id: d.id,
  digest: d.versions.at(-1).digest,
});

function setup(c = offer) {
  const s = initial(now);
  const run = (actor, command, time = now) => deals(s, actor, command, time);
  function deny(actor, command, time = now) {
    const before = structuredClone(s);
    assert.throws(() => run(actor, command, time));
    assert.deepEqual(s, before);
  }
  run('nico', c);
  return { s, d: s.deals[0], run, deny };
}

test('PS-HANDSHAKE · one recipient, one opening, five minutes, zero consent', () => {
  const { s, d, run, deny } = setup({ ...offer, byCode: true });
  const join = { type: 'deal.join', code: d.code };
  const balance = s.users.nico.balance;
  assert.equal(dealView(s, 'nico', now).deals[0].code, d.code);
  for (const actor of ['maya', 'lea', 'sam']) assert.deepEqual(dealView(s, actor, now).deals, []);
  for (const actor of ['nico', 'lea', 'sam']) deny(actor, join);
  deny('maya', action(d));
  deny('maya', action(d, 'decline'));
  deny('maya', join, d.codeExpires);
  deny('maya', { ...join, amount: 5 });
  run('maya', join, d.codeExpires - 1);
  deny('maya', join, d.codeExpires - 1);
  assert.equal(s.users.nico.balance, balance);
  assert.equal(d.versions[0].approvals.length, 0);
  assert.ok(!JSON.stringify(s).includes(join.code));
  assert.equal(dealView(s, 'maya', d.codeExpires).deals[0].id, d.id);
  const second = setup({ ...offer, byCode: true });
  const token = second.d.code;
  second.run('nico', action(second.d, 'decline'));
  second.deny('maya', { type: 'deal.join', code: token });
  assert.deepEqual(dealView(second.s, 'maya', now).deals, []);
});

test('chat cannot change terms, approval cannot survive a revision or refusal', () => {
  const { s, d, run, deny } = setup();
  const balance = s.users.nico.balance;
  const accept = action(d);
  deny('nico', accept);
  deny('lea', accept);
  deny('sam', accept);
  deny('maya', accept, d.expires);
  deny('maya', { ...accept, price: 1 });
  deny('nico', { ...offer, other: 'nico' });
  deny('nico', { ...offer, other: 'sam' });
  deny('nico', { ...offer, payer: 'lea' });
  deny('nico', { ...offer, amount: 10.5 });
  deny('nico', { ...offer, title: 'Hidden\u202etext' });
  run('maya', accept);
  deny('maya', accept);
  run('nico', { ...action(d, 'message'), text: 'Actually $100?' });
  assert.equal(d.versions[0].digest, accept.digest);
  assert.equal(d.versions[0].amount, 7500);
  const edit = { ...action(d, 'edit'), ...terms, amount: 10_000 };
  run('nico', edit);
  deny('maya', edit);
  deny('nico', accept);
  deny('nico', action(d));
  assert.equal(d.versions[0].approvals.length, 1);
  assert.equal(d.versions[1].approvals.length, 0);
  run('maya', action(d, 'decline'));
  deny('maya', action(d));
  assert.equal(s.users.nico.balance, balance);
});

test('insufficient balance or busy worker never leaves a hold or orphan job', () => {
  const { s, d, run, deny } = setup({ ...offer, payer: 'maya', amount: 50000 });
  run('nico', action(d));
  deny('maya', action(d));
  run('nico', { ...action(d, 'edit'), ...terms });
  run('maya', action(d));
  const g = s.gigs.find((x) => x.id === 'g1');
  exchange(s, 'maya', { type: 'gig.claim', id: g.id, terms: g.terms }, now);
  deny('nico', action(d));
  d.versions.at(-1).amount = 123;
  deny('nico', action(d));
});

test('nonfinancial agreements have no hold and no settlement path', () => {
  const { s, d, run, deny } = setup({ ...offer, amount: 0 });
  const users = structuredClone(s.users);
  run('maya', action(d));
  run('nico', action(d));
  deny('nico', action(d));
  assert.equal(d.status, 'recorded');
  assert.equal(d.gig, undefined);
  assert.deepEqual(s.users, users);
});

test('PS-HANDSHAKE · two receipts bind exact terms and a single private hold with recourse', () => {
  const db = new Store(':memory:', initial());
  const send = (actor, command) => {
    const request = { actor, version: db.read().version, command, key: randomUUID() };
    const result = db.commit(request, apply);
    assert.deepEqual(db.commit(request, apply), result);
    return result.receipt;
  };
  try {
    const before = db.read().state.users;
    send('nico', offer);
    const d = db.read().state.deals[0];
    const first = send('maya', action(d));
    assert.deepEqual(db.read().state.users, before);
    const second = send('nico', action(d));
    const s = db.read().state;
    const owner = project(s, 'nico').deals[0];
    const worker = project(s, 'maya').deals[0];
    assert.equal(owner.commitment, worker.commitment);
    assert.equal(s.users.nico.balance, before.nico.balance - offer.amount);
    assert.equal(s.users.maya.balance, before.maya.balance);
    const id = owner.gig;
    for (const actor of ['lea', 'sam']) {
      const view = project(s, actor);
      assert.equal(
        view.gigs.some((g) => g.id === id),
        false
      );
      assert.deepEqual(view.deals, []);
    }
    for (const receipt of [first, second]) {
      assert.ok(verifyReceipt(receipt, db.fingerprint));
      assert.equal(receipt.ref, createHash('sha256').update(owner.commitment).digest('hex'));
      assert.equal(JSON.stringify(receipt).includes(offer.detail), false);
    }
    const packet = { receipts: [first, second], commitment: owner.commitment };
    assert.ok(verifyDeal(packet, db.fingerprint));
    assert.equal(verifyDeal(packet, '0'.repeat(64)), false);
    assert.equal(
      verifyDeal(
        { ...packet, commitment: owner.commitment.replace('7500', '9500') },
        db.fingerprint
      ),
      false
    );
    assert.equal(verifyDeal({ ...packet, receipts: [second, first] }, db.fingerprint), false);
    assert.equal(verifyDeal({ ...packet, receipts: [first] }, db.fingerprint), false);
    assert.equal(verifyDeal({ ...packet, receipts: [first, first] }, db.fingerprint), false);
    assert.throws(() => send('nico', action(d)));
    send('maya', { type: 'gig.submit', id, text: 'Done in lobby.' });
    send('nico', { type: 'gig.dispute', id, text: 'Check condition' });
    assert.ok(project(db.read().state, 'sam').gigs.some((x) => x.id === id));
    send('sam', { type: 'gig.resolve', id, pay: true, text: 'Handoff verified' });
    assert.throws(() => send('nico', { type: 'gig.approve', id }));
    assert.equal(db.read().state.users.maya.balance, before.maya.balance + offer.amount);
    // A second customer independently hires the same worker for remote work.
    send('lea', { ...offer, payer: 'lea', remote: true, title: 'Review copy' });
    const repeat = db.read().state.deals[0];
    send('maya', action(repeat));
    send('lea', action(repeat));
    const job = db.read().state.gigs[0];
    assert.equal(job.miles, null);
    send('maya', { type: 'gig.submit', id: job.id, text: 'Reviewed.' });
    send('lea', { type: 'gig.approve', id: job.id });
    assert.equal(db.read().state.users.maya.balance, before.maya.balance + 2 * offer.amount);
  } finally {
    db.close();
  }
});
