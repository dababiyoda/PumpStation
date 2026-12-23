import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { plan, consent, onPaid, readChoice, tally, withdraw, learn } from '../web/learn.js';
import { initial, apply, project } from '../lib/domain.mjs';
import { Store, verifyReceipt } from '../lib/store.mjs';

function session() {
  const data = new Map();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  };
}

test('gap arithmetic uses cents, accepts either decimal separator, rounds up and floors the gap', () => {
  assert.deepEqual(plan('300', '60', '8'), { gap: 24000, weekly: 3000 });
  assert.deepEqual(plan('1,22', '0.21', '2'), { gap: 101, weekly: 51 });
  assert.deepEqual(plan('200', '210', '2'), { gap: 0, weekly: 0 });
  for (const goal of ['-2', '0', '1.223', '5e10', '1,000.00', ''])
    assert.equal(plan(goal, '0', '1'), null);
  for (const weeks of [0, 105, 1.2, '']) assert.equal(plan('1', '0', weeks), null);
});

test('language choices render explicit unchecked opt-ins and never require a referral', () => {
  const base = { s: { actor: 'maya' }, icon: (x) => x, esc: (x) => x, money: (n) => '$' + n / 100 };
  for (const [language, label] of [
    [0, 'Just learn'],
    [1, 'Solo aprender'],
  ]) {
    const html = learn({ ...base, t: (...words) => words[language] });
    assert.ok(html.includes(label));
    assert.doesNotMatch(html, / checked|<form|https?:/);
    assert.match(html, /id="lf-next" disabled/);
  }
});

test('no implicit enrollment, one choice per role, minimal local scope, expiry and withdrawal', () => {
  const storage = session();
  for (const [lane, yes, opt] of [
    ['local', false, false],
    ['wallet', true, true],
    ['other', true, false],
    ['local', 'yes', true],
  ]) {
    assert.equal(consent('maya', lane, yes, opt, storage, 0), false);
  }
  assert.equal(consent('maya', 'local', true, true, null, 0), false);
  assert.equal(consent('sam', 'remote', true, true, storage, 0), false);
  assert.equal(storage.data.size, 0);
  assert.equal(consent('maya', 'remote', true, false, storage, 0), true);
  assert.equal(consent('maya', 'local', true, true, storage, 1), false);
  assert.deepEqual(readChoice('maya', storage, 1), {
    lane: 'remote',
    since: 0,
    feedback: false,
    done: false,
  });
  assert.equal(readChoice('nico', storage, 1), null);
  assert.equal(readChoice('maya', storage, 1800000), null);
  assert.equal(storage.data.size, 0);
  assert.equal(consent('maya', 'merchant', true, false, storage, 1800001), true);
  assert.ok(withdraw('maya', storage));
  assert.equal(storage.data.size, 0);
});

test('only a later matching signed approval in the chosen lane counts once, and it is revocable', (t) => {
  const storage = session();
  const since = Date.now() - 100;
  const db = new Store(':memory:', initial(since));
  t.after(() => db.close());
  const submit = (actor, command) =>
    db.commit({ version: db.read().version, key: randomUUID(), actor, command }, apply);
  const view = () => ({ ...project(db.read().state, 'maya'), receipts: db.receipts() });
  const job = view().gigs.find((g) => g.id === 'g1');
  const id = job.id;
  assert.ok(consent('maya', 'local', true, true, storage, since));
  submit('maya', { type: 'gig.claim', id, terms: job.terms });
  submit('maya', { type: 'gig.submit', id, text: 'Setup finished.' });
  assert.equal(onPaid(view(), storage), false);
  const { receipt } = submit(job.owner, { type: 'gig.approve', id });
  assert.ok(verifyReceipt(receipt, db.fingerprint));
  assert.equal(onPaid({ ...view(), receipts: [] }, storage), false);
  for (const patch of [{ subject: 'lea' }, { ref: 'g2' }, { type: 'gig.resolve' }, { signature: '' }]) {
    assert.equal(onPaid({ ...view(), receipts: [{ ...receipt, ...patch }] }, storage), false);
  }
  assert.ok(onPaid(view(), storage));
  assert.equal(onPaid(view(), storage), false);
  assert.equal(tally(storage), 1);
  assert.deepEqual(readChoice('maya', storage), { lane: 'local', since, feedback: true, done: true });
  withdraw('maya', storage);
  assert.equal(tally(storage), 0);
  assert.equal(onPaid(view(), storage), false);
  for (const [lane, opt, start] of [
    ['local', false, since],
    ['remote', true, since],
    ['local', true, Date.now()],
  ]) {
    assert.ok(consent('maya', lane, true, opt, storage, start));
    assert.equal(onPaid(view(), storage), false);
    withdraw('maya', storage);
  }
});
