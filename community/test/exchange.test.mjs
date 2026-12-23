import test from 'node:test';
import assert from 'node:assert/strict';
import { exchange, exchangeHeld, seedExchange } from '../lib/exchange.mjs';

const NOW = 1_900_000_000_000;
const draft = {
  type: 'gig.post',
  title: 'Staff a table',
  detail: 'Write a count of visitors.',
  amount: 3800,
  area: 'Hyde Park',
  miles: 1.2,
  minutes: 40,
  category: 'event',
  agent: true,
};
const total = (s) => Object.values(s.users).reduce((sum, u) => sum + u.balance, exchangeHeld(s));

function demo() {
  const s = {
    users: {
      nico: { balance: 120000 },
      lea: { balance: 120000 },
      maya: { balance: 24000 },
      sam: { balance: 100000 },
    },
  };
  seedExchange(s, NOW);
  const gig = (id) => s.gigs.find((g) => g.id === id);
  const run = (actor, c, now = NOW) => {
    const result = exchange(s, actor, c, now);
    assert.equal(total(s), 364000);
    return result;
  };
  const reject = (actor, c, now = NOW) => {
    const before = structuredClone(s);
    assert.throws(() => run(actor, c, now));
    assert.deepEqual(s, before);
  };
  const claim = (id) => ({ type: 'gig.claim', id, terms: gig(id).terms });
  return { s, gig, run, reject, claim };
}

test('only funded human or approved agent offers open, balances reconcile', () => {
  const { s, run, gig, reject, claim } = demo();
  assert.equal(total(s), 364000);
  assert.equal(exchangeHeld(s), 35000);
  assert.equal(gig('g7').status, 'draft');
  assert.throws(() => seedExchange(s, NOW));
  assert.equal(s.gigs.filter((g) => g.status === 'open').length, 6);
  const { ref: id } = run('maya', draft);
  assert.equal(s.users.maya.balance, 24000);
  reject('maya', draft);
  reject('nico', claim(id));
  reject('nico', { type: 'gig.fund', id });
  reject('maya', { type: 'gig.fund', id, amount: 10 });
  run('maya', { type: 'gig.fund', id });
  reject('maya', { type: 'gig.fund', id });
  assert.equal(s.users.maya.balance, 20200);
  run('nico', claim(id));
  assert.equal(gig(id).worker, 'nico');
});

test('claim locks one worker to the reviewed offer, verified payment is final', () => {
  const { s, gig, run, reject, claim } = demo();
  const id = 'g1';
  reject('nico', claim(id));
  reject('sam', claim(id));
  reject('maya', { ...claim(id), terms: gig('g2').terms });
  reject('maya', { ...claim(id), worker: 'lea' });
  run('maya', claim(id));
  reject('lea', claim(id));
  reject('maya', claim('g2'));
  reject('nico', { type: 'gig.cancel', id });
  reject('nico', { type: 'gig.approve', id });
  reject('lea', { type: 'gig.submit', id, text: 'Complete.' });
  run('maya', { type: 'gig.submit', id, text: 'Arranged all the flowers.' });
  reject('maya', { type: 'gig.submit', id, text: 'New description.' });
  reject('maya', { type: 'gig.approve', id });
  reject('lea', { type: 'gig.approve', id });
  const payout = run('nico', { type: 'gig.approve', id });
  assert.deepEqual(payout, { ref: id, amount: 6500, subject: 'maya' });
  assert.equal(s.users.maya.balance, 30500);
  assert.equal(gig(id).status, 'paid');
  assert.equal(gig(id).acceptedTerms, gig(id).terms);
  reject('nico', { type: 'gig.approve', id });
  reject('maya', { type: 'gig.cancel', id });
  reject('nico', { type: 'gig.dispute', id, text: 'Try again.' });
  run('maya', claim('g2'));
});

test('statement and amount changes invalidate the commitment, even after claim', () => {
  const { s, gig, run, reject, claim } = demo();
  run('maya', claim('g2'));
  for (const field of ['titleEs', 'detail', 'amount', 'owner', 'acceptedTerms', 'minutes']) {
    const g = gig('g2');
    const original = g[field];
    g[field] = typeof original === 'number' ? original + 1 : original + '!';
    assert.throws(() => exchangeHeld(s));
    reject('maya', { type: 'gig.submit', id: 'g2', text: 'Menu complete.' });
    g[field] = original;
  }
});

test('dispute freezes settlement until an independent reasoned decision', () => {
  for (const pay of [true, false]) {
    const { gig, run, reject, claim } = demo();
    const id = 'g1';
    run('maya', claim(id));
    run('maya', { type: 'gig.submit', id, text: 'All six buckets arranged.' });
    reject('lea', { type: 'gig.dispute', id, text: 'Interfere.' });
    run('nico', { type: 'gig.dispute', id, text: 'One bucket is empty.' });
    reject('nico', { type: 'gig.approve', id });
    const decision = { type: 'gig.resolve', id, pay, text: 'Compared the setup notes.' };
    for (const actor of ['nico', 'maya', 'lea']) reject(actor, decision);
    reject('sam', { ...decision, pay: 'true' });
    reject('sam', { ...decision, text: '' });
    const outcome = run('sam', decision);
    assert.equal(outcome.subject, pay ? 'maya' : undefined);
    assert.equal(gig(id).status, pay ? 'paid' : 'refunded');
    assert.equal(gig(id).reason, 'One bucket is empty.');
    assert.equal(gig(id).reviewedBy, 'sam');
    reject('sam', decision);
  }
});

test('cancel and timeout refund exactly once before work begins', () => {
  const { s, gig, run, reject, claim } = demo();
  const id = 'g2';
  const expiry = gig(id).expires;
  reject('maya', { type: 'gig.expire', id }, expiry - 1);
  reject('maya', claim(id), expiry);
  run('maya', { type: 'gig.expire', id }, expiry);
  assert.equal(gig(id).status, 'refunded');
  reject('lea', { type: 'gig.expire', id }, expiry);
  reject('lea', { type: 'gig.fund', id: 'g7' }, expiry);
  run('sam', { type: 'gig.expire', id: 'g7' }, expiry);
  assert.equal(gig('g7').status, 'cancelled');
  const { ref } = run('maya', { ...draft, agent: false }, expiry);
  assert.equal(s.users.maya.balance, 20200);
  run('maya', { type: 'gig.cancel', id: ref }, expiry);
  assert.equal(s.users.maya.balance, 24000);
  reject('maya', { type: 'gig.cancel', id: ref }, expiry);
});

test('missed work and approval deadlines preserve the hold and review rights', () => {
  for (const submitted of [false, true]) {
    const { s, gig, run, reject, claim } = demo();
    const id = 'g1';
    run('maya', claim(id));
    const evidence = { type: 'gig.submit', id, text: 'Arrangement completed.' };
    if (submitted) run('maya', evidence);
    const due = gig(id).deadline;
    reject('sam', { type: 'gig.expire', id }, due - 1);
    run('sam', { type: 'gig.expire', id }, due);
    assert.equal(gig(id).status, 'disputed');
    assert.equal(exchangeHeld(s), 35000);
    const pay = { type: 'gig.resolve', id, pay: true, text: 'Evidence confirmed.' };
    if (!submitted) {
      reject('sam', pay, due);
      run('maya', evidence, due);
    }
    run('sam', pay, due + 1);
  }
});

test('social actions have no settlement authority, closed bookmarks can be removed', () => {
  const { s, gig, run, reject, claim } = demo();
  const id = 'g1';
  run('maya', { type: 'gig.save', id });
  run('maya', { type: 'gig.comment', id, text: 'Are the buckets heavy?' });
  assert.equal(gig(id).comments[0].actor, 'maya');
  assert.deepEqual(s.saved.maya, [id]);
  assert.deepEqual(s.saved.lea, []);
  run('maya', claim(id));
  reject('lea', { type: 'gig.comment', id, text: 'Unrelated reply.' });
  run('maya', { type: 'gig.cancel', id });
  run('maya', { type: 'gig.save', id });
  assert.deepEqual(s.saved.maya, []);
  assert.equal(s.users.maya.balance, 24000);
});

test('invalid money, roles, metadata and unaffordable posts fail without mutation', () => {
  const { reject } = demo();
  for (const amount of [-1, 0, 0.1, '8', 10001, NaN, Infinity]) reject('maya', { ...draft, amount });
  for (const patch of [
    { title: '   ' },
    { title: 'x\u202eyz' },
    { owner: 'nico' },
    { status: 'paid' },
    { agent: 'false' },
    { agent: false, amount: 24001 },
    { miles: null },
    { minutes: 0 },
  ]) {
    reject('maya', { ...draft, ...patch });
  }
  for (const actor of ['sam', 'agent', 'toString', '__proto__']) reject(actor, draft);
  reject('maya', { type: 'gig.withdraw' });
});
