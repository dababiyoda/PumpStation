import test from 'node:test';
import assert from 'node:assert/strict';
import { exchange, seedExchange } from '../lib/exchange.mjs';
import { handshake, meetings } from '../lib/handshake.mjs';

const now = 1_900_000_000_000;
const fiveMinutes = 300_000;
const issue = { type: 'meet.issue', id: 'g1' };
const revoke = { type: 'meet.revoke', id: 'g1' };
const confirm = (code) => ({ type: 'meet.confirm', id: 'g1', code });

function world() {
  const users = Object.fromEntries(
    ['maya', 'nico', 'lea', 'sam'].map((id) => [id, { balance: 120000 }])
  );
  const s = { users };
  seedExchange(s, now);
  const claim = (id = 'g1', actor = 'maya') => {
    const g = s.gigs.find((g) => g.id === id);
    exchange(s, actor, { type: 'gig.claim', id, terms: g.terms }, now);
    return g;
  };
  function refuse(actor, command, at = now) {
    const original = structuredClone(s);
    assert.throws(() => handshake(s, actor, command, at));
    assert.deepEqual(s, original);
  }
  const run = (actor, command, at = now) => handshake(s, actor, command, at);
  const view = (actor, at = now) => meetings(s, actor, at);
  return { s, claim, refuse, run, view };
}

test('a handshake only involves the assigned local pair and never settles work', () => {
  const { s, claim, refuse, run, view } = world();
  assert.deepEqual(view('nico'), {});
  refuse('nico', issue);
  claim();
  const before = structuredClone(s);
  for (const actor of ['maya', 'lea', 'sam', 'unknown']) refuse(actor, issue);
  refuse('nico', { ...issue, code: 'chosen' });
  assert.deepEqual(run('nico', issue), { ref: 'g1' });
  const { code } = view('nico').g1;
  assert.match(code, /^[a-zA-Z0-9_-]{22}$/);
  const pending = { status: 'pending', issuedAt: now, expires: now + fiveMinutes };
  assert.deepEqual(view('maya'), { g1: pending });
  for (const actor of ['lea', 'sam', 'unknown']) {
    assert.deepEqual(view(actor), {});
    refuse(actor, confirm(code));
  }
  refuse('nico', confirm(code));
  refuse('maya', revoke);
  refuse('maya', confirm(''));
  refuse('maya', confirm(code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A')));
  refuse('maya', { ...confirm(code), amount: 1 });
  assert.deepEqual(run('maya', confirm(code), now + 1), { ref: 'g1' });
  assert.equal(JSON.stringify(s).includes(code), false);
  const marker = { g1: { ...pending, status: 'confirmed', confirmedAt: now + 1 } };
  assert.deepEqual(view('nico', now + 1), marker);
  assert.deepEqual(view('maya', now + 1), marker);
  assert.deepEqual(view('sam', now + 1), {});
  refuse('maya', confirm(code), now + 2);
  refuse('nico', issue, now + 2);
  refuse('nico', revoke, now + 2);
  const { meetings: _, ...rest } = s;
  assert.deepEqual(rest, before);
  exchange(s, 'maya', { type: 'gig.submit', id: 'g1', text: 'Work finished.' }, now + 3);
  exchange(s, 'nico', { type: 'gig.approve', id: 'g1' }, now + 4);
  assert.deepEqual(view('maya', now + 5), marker);
});

test('expiry, replacement, revocation and work deadline invalidate earlier codes', () => {
  const { claim, refuse, run, view } = world();
  const g = claim();
  run('nico', issue);
  const first = view('nico').g1.code;
  run('nico', issue, now + 1);
  const second = view('nico', now + 1).g1.code;
  assert.notEqual(first, second);
  refuse('maya', confirm(first), now + 2);
  run('nico', revoke, now + 2);
  refuse('maya', confirm(second), now + 3);
  assert.deepEqual(view('nico', now + 3), {});
  run('nico', issue, now + 4);
  const { code, expires } = view('nico', now + 4).g1;
  assert.equal(expires, now + 4 + fiveMinutes);
  refuse('maya', confirm(code), expires);
  assert.deepEqual(view('nico', expires), {});
  run('nico', issue, g.deadline - 1);
  const last = view('nico', g.deadline - 1).g1;
  assert.equal(last.expires, g.deadline);
  refuse('maya', confirm(last.code), g.deadline);
  refuse('nico', issue, g.deadline);
});

test('terms, worker, gig and remote scope are binding even with the correct secret', () => {
  const { s, claim, run, refuse, view } = world();
  const g = claim();
  claim('g3', 'lea');
  run('nico', issue);
  run('nico', { ...issue, id: 'g3' });
  const { code } = view('nico').g1;
  refuse('lea', { ...confirm(code), id: 'g3' });
  g.worker = 'lea';
  refuse('lea', confirm(code));
  g.worker = 'maya';
  g.amount++;
  refuse('maya', confirm(code));
  g.amount--;
  g.terms = g.acceptedTerms = 'changed';
  refuse('maya', confirm(code));
  assert.deepEqual(view('maya'), {});
  assert.equal(s.meetings.g1.status, 'pending');
  const remote = world();
  remote.claim('g6');
  remote.refuse('lea', { ...issue, id: 'g6' });
});

test('pending codes never gate a dispute or allow a confirmation after work changes', () => {
  const { s, claim, run, refuse, view } = world();
  const g = claim();
  run('nico', issue);
  const { code } = view('nico').g1;
  exchange(s, 'maya', { type: 'gig.dispute', id: g.id, text: 'Need a review.' }, now + 1);
  assert.deepEqual(view('nico', now + 1), {});
  refuse('maya', confirm(code), now + 2);
  exchange(
    s,
    'sam',
    { type: 'gig.resolve', id: g.id, text: 'Refund poster.', pay: false },
    now + 3
  );
  assert.equal(g.status, 'refunded');
});
