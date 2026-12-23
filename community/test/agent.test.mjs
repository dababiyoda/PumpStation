import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { agentId, delegated, submit } from '../lib/agent.mjs';
import { initial, apply, project } from '../lib/domain.mjs';
import { Store, verifyReceipt } from '../lib/store.mjs';

const time = Date.parse('2026-12-23T15:00:00Z');
const cutoff = Date.parse('2027-06-23T00:00:00Z');
const proposal = {
  title: 'Prepare the market',
  detail: 'Set up signs and tables.',
  area: 'Hyde Park',
  miles: 1,
  category: 'event',
  amount: 4500,
  minutes: 60,
};

function demo(t, start = time) {
  let now = start;
  t.mock.method(Date, 'now', () => now);
  const db = new Store(':memory:', initial(now));
  t.after(() => db.close());
  const reduce = delegated(db.fingerprint);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const issue = {
    type: 'agent.grant',
    proposal,
    key: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
  };
  const request = (actor, command) => ({ actor, command, version: db.read().version, key: randomUUID() });
  const run = (actor, command) => db.commit(request(actor, command), reduce);
  const grant = () => {
    const id = run('maya', issue).receipt.ref;
    const permit = db.read().state.delegations.find((p) => p.id === id);
    return { permit, draft: submit(permit, proposal, privateKey), revoke: { type: 'agent.revoke', id } };
  };
  return { db, reduce, request, run, issue, grant, privateKey, tick: (at) => (now = at) };
}

test('exactly one private agent draft, no balance change and a separate human funding action', (t) => {
  const { db, reduce, request, run, grant } = demo(t);
  const before = db.read().state;
  const { draft, permit } = grant();
  const op = request(agentId, draft);
  const result = db.commit(op, reduce);
  assert.ok(verifyReceipt(result.receipt, db.fingerprint));
  assert.equal(result.receipt.actor, agentId);
  assert.equal(result.receipt.amount, undefined);
  assert.deepEqual(db.commit(op, reduce), result);
  assert.throws(() => run(agentId, draft));
  const { version, state } = db.read();
  assert.equal(version, 2);
  assert.deepEqual(state.users, before.users);
  assert.equal(state.gigs.length, before.gigs.length + 1);
  assert.equal(state.gigs[0].status, 'draft');
  assert.equal(state.gigs[0].owner, 'maya');
  assert.equal(state.gigs[0].amount, proposal.amount);
  assert.equal(project(state, 'maya').gigs[0].id, result.receipt.ref);
  assert.ok(!project(state, 'nico').gigs.some((g) => g.id === result.receipt.ref));
  assert.equal(permit.until, time + 300_000);
  const fund = { type: 'gig.fund', id: result.receipt.ref };
  assert.throws(() => db.commit(request(agentId, fund), apply));
  db.commit(request('maya', fund), apply);
  assert.equal(db.read().state.users.maya.balance, before.users.maya.balance - proposal.amount);
  assert.throws(() => run(agentId, draft));
});

test('agent cannot issue grants, change terms, use another device or audience, or access other actions', (t) => {
  const { db, run, issue, grant, request, privateKey } = demo(t);
  for (const role of [agentId, 'sam']) assert.throws(() => run(role, issue));
  assert.throws(() => run('maya', { ...issue, proposal: { ...proposal, amount: 10001 } }));
  const { draft, permit, revoke } = grant();
  assert.throws(() => run('maya', issue));
  assert.throws(() => run('nico', revoke));
  assert.throws(() => run('maya', draft));
  assert.throws(() => db.commit(request(agentId, draft), delegated('0'.repeat(64))));
  const forged = submit(permit, proposal, generateKeyPairSync('ed25519').privateKey);
  for (const command of [
    issue,
    revoke,
    forged,
    submit({ ...permit, sponsor: 'nico' }, proposal, privateKey),
    { ...draft, proposal: { ...proposal, title: 'Different title' } },
    { ...draft, proposal: { ...proposal, amount: 4400 } },
    { ...draft, proposal: { ...proposal, agent: false } },
    { ...draft, type: 'gig.fund' },
    { type: 'gig.cancel', id: 'g1' },
    { type: 'save.deposit', amount: 20 },
    { type: 'gig.post', ...proposal, agent: true },
  ])
    assert.throws(() => run(agentId, command));
  assert.equal(db.read().version, 1);
  assert.equal(db.read().state.delegations[0].status, 'active');
});

test('sponsor revocation defeats an already signed request even with a fresh retry key', (t) => {
  const { db, grant, run, request, reduce } = demo(t);
  const { draft, revoke } = grant();
  const pending = request(agentId, draft);
  run('maya', revoke);
  assert.throws(() => db.commit(pending, reduce), { code: 'STALE' });
  assert.throws(() => run(agentId, draft));
  assert.equal(db.read().state.delegations[0].status, 'revoked');
  assert.equal(db.read().state.gigs.length, 7);
});

test('five-minute permit is invalid at its deadline', (t) => {
  const { grant, run, tick } = demo(t);
  const { permit, draft } = grant();
  tick(permit.until);
  assert.throws(() => run(agentId, draft));
});

test('absolute cutoff truncates existing grants and prevents new ones', (t) => {
  const { grant, run, tick, issue } = demo(t, cutoff - 1_000);
  const { permit, draft } = grant();
  assert.equal(permit.until, cutoff);
  tick(cutoff);
  assert.throws(() => run(agentId, draft));
  tick(cutoff + 1);
  assert.throws(() => run('nico', issue));
});
