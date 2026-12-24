import test from 'node:test';
import assert from 'node:assert/strict';
import { coops, coopsHeld, seedCoops } from '../lib/coops.mjs';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 7, 4);
const group = { id: 'c1' };
const proposal = { ...group, proposal: 'c1-proposal-1' };
const plan = { ...group, amount: 7500, recipient: 'dana', title: 'Rent tables' };
const dinner = { id: 'e1' };
const admit = { ...dinner, pass: 'e1-pass-1', presentation: 1 };

function fixture() {
  const s = {
    users: Object.fromEntries(['maya', 'nico', 'lea', 'dana'].map((id) => [id, { balance: 24000 }])),
  };
  function checkMoney() {
    const balances = Object.values(s.users).map((u) => u.balance);
    assert.ok(balances.every((n) => Number.isSafeInteger(n) && n >= 0));
    assert.equal(balances.reduce((a, b) => a + b) + coopsHeld(s), 96000);
  }
  seedCoops(s, NOW);
  checkMoney();
  function run(actor, type, args, now = NOW) {
    const result = coops(s, actor, { type, ...args }, now);
    checkMoney();
    return result;
  }
  // No partially applied failed command, including a rejected replay.
  function refuse(...args) {
    const before = structuredClone(s);
    assert.throws(() => coops(s, args[0], { type: args[1], ...args[2] }, args[3] ?? NOW));
    assert.deepEqual(s, before);
    checkMoney();
  }
  return { s, run, refuse };
}

test('group owner invites, invitee accepts before chatting or contributing', () => {
  const { s, run, refuse } = fixture();
  const team = { id: run('maya', 'group.create', { title: 'Market crew' }).ref };
  assert.equal(team.id, 'c2');
  refuse('maya', 'group.contribute', { ...team, amount: 1 });
  refuse('dana', 'group.join', team);
  refuse('dana', 'group.invite', { ...team, user: 'dana' });
  run('maya', 'group.invite', { ...team, user: 'dana' });
  refuse('maya', 'group.invite', { ...team, user: 'dana' });
  refuse('dana', 'group.chat', { ...team, text: 'Hey' });
  refuse('dana', 'group.contribute', { ...team, amount: 4000 });
  run('dana', 'group.join', team);
  refuse('dana', 'group.join', team);
  refuse('dana', 'group.invite', { ...team, user: 'nico' });
  refuse('dana', 'group.chat', { ...team, text: '  ' });
  run('dana', 'group.chat', { ...team, text: ' Gear rental? ' });
  run('dana', 'group.contribute', { ...team, amount: 4000 });
  assert.deepEqual(s.groups[1].chat[0], { author: 'dana', text: 'Gear rental?', created: NOW });
  assert.equal(s.groups[1].balance, 4000);
  assert.equal(s.users.dana.balance, 20000);
});

test('a group cannot spend without a majority of at least two independent members', () => {
  const { s, run, refuse } = fixture();
  refuse('dana', 'group.propose', plan);
  refuse('nico', 'group.propose', { ...plan, recipient: 'lea' });
  refuse('nico', 'group.propose', { ...plan, recipient: '__proto__' });
  refuse('nico', 'group.propose', { ...plan, amount: 14001 });
  run('maya', 'group.join', group);
  run('maya', 'group.propose', { ...plan, recipient: 'maya' });
  const p = s.groups[0].proposals[0];
  assert.deepEqual(p.eligible, ['nico', 'lea']);
  assert.equal(p.threshold, 2);
  const approve = { ...proposal, yes: true };
  refuse('maya', 'group.vote', approve);
  refuse('nico', 'group.vote', { ...approve, recipient: 'nico' });
  refuse('nico', 'group.vote', { ...approve, yes: 'false' });
  run('nico', 'group.vote', approve);
  refuse('nico', 'group.vote', approve);
  refuse('lea', 'group.propose', plan);
  assert.equal(s.users.maya.balance, 24000);
  assert.deepEqual(run('lea', 'group.vote', approve), { ref: p.id, amount: 7500, subject: 'maya' });
  assert.equal(p.status, 'paid');
  assert.equal(s.groups[0].balance, 6500);
  assert.equal(s.users.maya.balance, 31500);
  refuse('lea', 'group.vote', approve);
  refuse('nico', 'group.expire', proposal, NOW + 25 * HOUR);
});

test('membership changes do not change a live electorate and a defeat releases funds', () => {
  const { s, run, refuse } = fixture();
  run('nico', 'group.propose', plan);
  run('maya', 'group.join', group);
  refuse('maya', 'group.vote', { ...proposal, yes: true });
  run('lea', 'group.vote', { ...proposal, yes: false });
  assert.equal(s.groups[0].proposals[0].status, 'rejected');
  assert.equal(s.groups[0].balance, 14000);
  run('maya', 'group.propose', { ...plan, amount: 14000 });
  assert.deepEqual(s.groups[0].proposals[1].eligible, ['nico', 'lea', 'maya']);
  assert.equal(s.groups[0].proposals[1].threshold, 2);
});

test('expired proposal cannot execute and a member can close it for a new vote', () => {
  const { s, run, refuse } = fixture();
  const expiry = NOW + 24 * HOUR;
  run('nico', 'group.propose', plan);
  run('lea', 'group.vote', { ...proposal, yes: true });
  refuse('nico', 'group.expire', proposal, expiry - 1);
  refuse('nico', 'group.vote', { ...proposal, yes: true }, expiry);
  refuse('maya', 'group.expire', proposal, expiry);
  run('lea', 'group.expire', proposal, expiry);
  assert.equal(s.groups[0].proposals[0].status, 'expired');
  assert.equal(s.groups[0].balance, 14000);
  run('lea', 'group.propose', plan, expiry + 1);
});

test('capacity, one holder per seat, no self-purchase, no arbitrary issue', () => {
  const { run, refuse } = fixture();
  const event = { title: 'Small show', price: 2500, capacity: 1, place: 'Market', starts: NOW + HOUR };
  for (const capacity of [0, 1.5, 101]) refuse('nico', 'event.create', { ...event, capacity });
  refuse('nico', 'event.create', { ...event, starts: NOW });
  const id = run('nico', 'event.create', event).ref;
  refuse('nico', 'event.buy', { id });
  refuse('dana', 'event.buy', { id, holder: 'maya' });
  assert.deepEqual(run('dana', 'event.buy', { id }), {
    ref: 'e3-pass-1',
    amount: 2500,
    subject: 'dana',
  });
  refuse('dana', 'event.buy', { id });
  refuse('maya', 'event.buy', { id });
  refuse('dana', 'event.present', dinner);
  refuse('nico', 'event.checkin', { id, pass: 'e3-pass-1', presentation: 0 });
});

test('only a fresh holder presentation and the right host can release each hold once', () => {
  const { s, run, refuse } = fixture();
  run('maya', 'event.buy', dinner);
  assert.equal(coopsHeld(s), 18500);
  assert.equal(s.users.lea.balance, 18000);
  refuse('lea', 'event.checkin', admit);
  refuse('dana', 'event.present', dinner);
  run('maya', 'event.present', dinner);
  refuse('maya', 'event.checkin', admit);
  refuse('nico', 'event.checkin', { ...admit, id: 'e2' });
  run('maya', 'event.present', dinner, NOW + 10);
  refuse('lea', 'event.checkin', admit, NOW + 11);
  const expired = NOW + 10 + 300000;
  refuse('lea', 'event.checkin', { ...admit, presentation: 2 }, expired);
  run('maya', 'event.present', dinner, expired);
  const renewed = { ...admit, presentation: 3 };
  const receipt = run('lea', 'event.checkin', renewed, expired + 1);
  assert.deepEqual(receipt, { ref: admit.pass, amount: 4500, subject: 'lea' });
  assert.equal(coopsHeld(s), 14000);
  assert.equal(s.users.lea.balance, 22500);
  refuse('lea', 'event.checkin', renewed, expired + 2);
  refuse('maya', 'event.present', dinner, expired + 2);
  refuse('lea', 'event.cancel', dinner, expired + 2);
  refuse('maya', 'event.refund', dinner, NOW + 5 * HOUR);
});

test('host cancellation before opening returns every outstanding hold exactly once', () => {
  const { s, run, refuse } = fixture();
  run('maya', 'event.buy', dinner);
  run('dana', 'event.buy', dinner);
  run('maya', 'event.present', dinner);
  refuse('maya', 'event.cancel', dinner);
  assert.deepEqual(run('lea', 'event.cancel', dinner), { ref: 'e1', amount: 9000 });
  assert.equal(s.users.maya.balance, 24000);
  assert.equal(s.users.dana.balance, 24000);
  assert.ok(s.events[0].passes.every((pass) => pass.status === 'refunded'));
  refuse('lea', 'event.cancel', dinner);
  refuse('lea', 'event.checkin', admit);
  refuse('maya', 'event.buy', dinner);
  refuse('maya', 'event.refund', dinner, NOW + 5 * HOUR);
});

test('admission window boundaries and refund even when a presentation is left open', () => {
  const { s, run, refuse } = fixture();
  const event = { id: 'e2' };
  const start = s.events[1].starts;
  const end = start + 4 * HOUR;
  run('dana', 'event.buy', event);
  refuse('dana', 'event.present', event, start - HOUR - 1);
  run('dana', 'event.present', event, start - HOUR);
  refuse('nico', 'event.cancel', event, start);
  run('dana', 'event.present', event, end - 1);
  assert.equal(s.events[1].passes[0].until, end);
  refuse('dana', 'event.refund', event, end - 1);
  refuse('maya', 'event.buy', event, end);
  refuse('nico', 'event.checkin', { id: 'e2', pass: 'e2-pass-1', presentation: 2 }, end);
  run('dana', 'event.refund', event, end);
  refuse('dana', 'event.refund', event, end + 1);
  assert.equal(s.users.dana.balance, 24000);
});

test('merchant requests never pull funds and only their payer can settle them once', () => {
  const { s, run, refuse } = fixture();
  const id = 'r1';
  refuse('dana', 'pos.pay', { id });
  refuse('maya', 'pos.cancel', { id });
  refuse('maya', 'pos.pay', { id, amount: 1 });
  assert.deepEqual(run('maya', 'pos.pay', { id }), { ref: id, amount: 650, subject: 'nico' });
  refuse('maya', 'pos.pay', { id });
  refuse('nico', 'pos.cancel', { id });
  assert.equal(s.users.nico.balance, 16650);
  assert.equal(s.users.maya.balance, 23350);
  const request = { title: 'Repair', amount: 1200, payer: 'lea' };
  refuse('lea', 'pos.create', request);
  run('dana', 'pos.create', request);
  run('dana', 'pos.cancel', { id: 'r2' });
  refuse('lea', 'pos.pay', { id: 'r2' });
  run('dana', 'pos.create', request);
  refuse('lea', 'pos.pay', { id: 'r3' }, NOW + HOUR);
  run('dana', 'pos.create', { ...request, amount: 24001 }, NOW + HOUR);
  refuse('lea', 'pos.pay', { id: 'r4' }, NOW + HOUR);
});

test('unknown principal, malformed amounts, excess fields and insufficient funds fail closed', () => {
  const { run, refuse } = fixture();
  for (const amount of [-10, 0, 1.1, '50', NaN, Infinity, 1000001]) {
    refuse('maya', 'pos.create', { title: 'Repair', payer: 'dana', amount });
    refuse('nico', 'group.contribute', { ...group, amount });
  }
  refuse('__proto__', 'group.create', { title: 'Invalid' });
  refuse('maya', 'constructor', {});
  refuse('maya', 'event.buy', { ...dinner, financial_authority: true });
  refuse('maya', 'pos.create', { payer: 'constructor', title: 'x', amount: 100 });
  refuse('nico', 'group.contribute', { ...group, amount: 20000 });
  run('maya', 'group.join', group);
  run('maya', 'group.contribute', { ...group, amount: 24000 });
  refuse('maya', 'event.buy', dinner);
});

test('reviewer cannot transact or become a participant indirectly', () => {
  const { s, refuse } = fixture();
  s.users.sam = { balance: 0 };
  refuse('sam', 'group.create', { title: 'Reviewer' });
  refuse('nico', 'group.invite', { ...group, user: 'sam' });
  refuse('nico', 'group.propose', { ...plan, recipient: 'sam' });
  refuse('maya', 'pos.create', { payer: 'sam', title: 'Review', amount: 1 });
});
