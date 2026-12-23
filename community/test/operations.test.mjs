import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rehearse } from '../operations.mjs';
import { closeDay } from '../lib/operations.mjs';
import { Store } from '../lib/store.mjs';
import { initial, apply } from '../lib/domain.mjs';
import { report } from '../lib/report.mjs';

function fixture(t) {
  const state = initial();
  const db = new Store(':memory:', state);
  t.after(() => db.close());
  const send = (actor, command, reduce = apply) =>
    db.commit({ actor, key: randomUUID(), version: db.read().version, command }, reduce);
  const work = () => {
    send('maya', {
      type: 'gig.claim',
      id: 'g1',
      terms: state.gigs.find((g) => g.id === 'g1').terms,
    });
    send('maya', { type: 'gig.submit', id: 'g1', text: 'Sensitive proof' });
  };
  return { db, send, work, pin: db.fingerprint };
}

test('PS-BUSINESS · second handle resumes a verified case without exposing participant details', () => {
  const { outgoing, incoming } = rehearse();
  assert.equal(outgoing.status, 'RECONCILED');
  assert.equal(outgoing.metrics.disputed_cents, 4000);
  assert.equal(outgoing.metrics.checkout_refunds, 1);
  assert.equal(outgoing.handoff.owner, 'Independent reviewer');
  assert.equal(incoming.status, 'RECONCILED');
  assert.equal(incoming.checkpoint.version, outgoing.checkpoint.version + 1);
  assert.equal(incoming.metrics.direct_approvals, 1);
  assert.equal(incoming.metrics.mediated_payments, 1);
  assert.equal(incoming.metrics.pending_reviews, 0);
  assert.equal(outgoing.metrics.work_holds_cents - incoming.metrics.work_holds_cents, 4000);
  assert.equal(incoming.activation_allowed, false);
  assert.equal(incoming.metrics.external_revenue, null);
  assert.doesNotMatch(
    JSON.stringify({ outgoing, incoming }),
    /maya|nico|lea park|sam brooks|g1|g2|boards|tampa|signature|publicKey|privateKey/i
  );
});

test('PS-IMMUNE · forged, omitted, reordered and divergent evidence withholds the close, never retries money', (t) => {
  const { db, pin, work, send } = fixture(t);
  work();
  send('nico', { type: 'gig.approve', id: 'g1' });
  const snapshot = db.read();
  const events = db.receipts();
  const until = Date.now() + 1;
  const checked = closeDay(db, pin, { until });
  assert.equal(checked.status, 'RECONCILED');
  assert.equal(checked.metrics.direct_approvals, report(db, until).completions);
  assert.equal(
    closeDay(db, pin, { until: events[2].time + 7 * 86400000 + 1 }).metrics.direct_approvals,
    0
  );
  for (const evidence of [
    events.slice(1),
    [events[1], events[0], events[2]],
    [...events.slice(0, 2), { ...events[2], subject: 'lea' }],
  ]) {
    const result = closeDay(
      { read: () => snapshot, receipts: () => evidence, fingerprint: pin },
      pin,
      { until }
    );
    assert.equal(result.status, 'WITHHELD');
    assert.equal(result.metrics, null);
    assert.equal(result.checkpoint, null);
  }
  assert.equal(closeDay(db, '0'.repeat(64)).issue, 'ISSUER');
  assert.equal(
    closeDay(db, pin, { prior: { ...checked.checkpoint, head: '0'.repeat(64) } }).issue,
    'DIVERGENCE'
  );
  assert.equal(
    closeDay(db, pin, { prior: { ...checked.checkpoint, version: 10 } }).issue,
    'DIVERGENCE'
  );
  assert.deepEqual(db.read(), snapshot);
  assert.deepEqual(closeDay(db, pin, { until, prior: checked.checkpoint }), checked);
});

test('PS-IMMUNE · valid signatures on inconsistent payments or proof do not certify settlement', (t) => {
  for (const fault of ['recipient', 'proof', 'record', 'balance']) {
    const { db, pin, work, send } = fixture(t);
    work();
    send('nico', { type: 'gig.approve', id: 'g1' }, (...args) => {
      const result = apply(...args);
      const state = args[0];
      if (fault === 'recipient') result.subject = 'lea';
      if (fault === 'proof') state.gigs.find((g) => g.id === 'g1').proof = '';
      if (fault === 'record') result.amount++;
      if (fault === 'balance') {
        state.users.maya.balance--;
        state.users.lea.balance++;
      }
      return result;
    });
    const before = db.read();
    const status = closeDay(db, pin);
    assert.equal(status.status, 'WITHHELD', fault);
    assert.equal(status.handoff.owner, 'Reconciliation lead');
    assert.deepEqual(db.read(), before);
    assert.equal(db.receipts().length, 3);
  }
});

test('PS-IMMUNE · compromised role, overdue review, appeals and redemption stay separate', (t) => {
  const { db, work, pin, send } = fixture(t);
  work();
  assert.throws(() => send('maya', { type: 'gig.approve', id: 'g1' }));
  send('nico', { type: 'gig.dispute', id: 'g1', text: 'Needs verification' });
  send('maya', { type: 'gig.appeal', id: 'g1', text: 'Please check again' });
  const overdue = closeDay(db, pin, { until: Date.now() + 86400001 });
  assert.equal(overdue.metrics.overdue_reviews, 1);
  assert.equal(overdue.metrics.direct_approvals, 0);
  assert.equal(overdue.metrics.disputed_cents, 6500);
  send('sam', { type: 'gig.resolve', id: 'g1', pay: false, text: 'Unverified' });
  const cleared = closeDay(db, pin, { prior: overdue.checkpoint });
  assert.equal(cleared.status, 'RECONCILED');
  assert.equal(cleared.metrics.mediated_payments, 0);
  assert.equal(cleared.metrics.pending_reviews, 0);
});

test('PS-BUSINESS · disputed crew share is accounted for separately and unknown lanes fail closed', (t) => {
  const { db, pin, send } = fixture(t);
  const {
    receipt: { ref: digest },
  } = send('maya', {
    type: 'crew.offer',
    owner: 'nico',
    title: 'Market setup',
    shares: [
      { member: 'maya', detail: 'Arrange flowers', amount: 4501 },
      { member: 'lea', detail: 'Mark prices', amount: 3599 },
    ],
  });
  const id = 'crew-1';
  send('lea', { type: 'crew.accept', id, digest });
  send('nico', { type: 'crew.fund', id, digest });
  send('maya', { type: 'crew.submit', id, member: 'maya', text: 'Done' });
  send('nico', { type: 'crew.dispute', id, member: 'lea', text: 'No prices' });
  send('nico', { type: 'crew.pay', id, member: 'maya' });
  const summary = closeDay(db, pin);
  assert.equal(summary.status, 'RECONCILED');
  assert.equal(summary.metrics.crew_approvals, 1);
  assert.equal(summary.metrics.disputed_cents, 3599);
  assert.equal(summary.metrics.direct_approvals, 0);
  send('maya', { type: 'event.buy', id: 'e1' });
  assert.equal(closeDay(db, pin).issue, 'OUT_OF_SCOPE');
});
