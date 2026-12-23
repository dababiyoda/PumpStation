import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { apply, initial, project } from '../lib/domain.mjs';
import { exchangeHeld } from '../lib/exchange.mjs';
import { machineView } from '../lib/machines.mjs';
import { Store, verifyReceipt } from '../lib/store.mjs';

const start = Date.parse('2026-12-23T12:00:00Z');
const pair = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const signature = (privateKey, msg) =>
  sign('sha256', Buffer.from(JSON.stringify(msg)), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');

function enrollment(s, keys = pair()) {
  const key = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
  const policy = machineView(s, 'nico').machines.policy;
  const proof = signature(keys.privateKey, ['ps.parcel.enroll.v1', 'nico', policy, key]);
  return { type: 'machine.enable', key, policy, proof };
}

function enroll(s, time = start) {
  const keys = pair();
  const enable = enrollment(s, keys);
  apply(s, 'nico', enable, time);
  const { id, policy, until } = s.machinePermits.at(-1);
  function signed(type, payload, key = keys.privateKey) {
    const cmd = type === 'machine.favors' ? { slots: payload } : { gig: payload[0] };
    return {
      type,
      id,
      ...cmd,
      signature: signature(key, ['ps.parcel.v1', id, policy, time, until, type, payload]),
    };
  }
  return {
    id,
    until,
    enable,
    favors: (slots = [0], key) => signed('machine.favors', slots, key),
    hire: { type: 'machine.hire', id, policy },
    stop: { type: 'machine.stop', id },
    report: (g, fail = false) => signed(fail ? 'machine.fail' : 'machine.report', [g.id, g.terms]),
  };
}

const offers = (s) => s.gigs.filter((g) => g.machine?.kind === 'favor');
const reject = (s, actor, c, time = start) =>
  assert.throws(() => apply(structuredClone(s), actor, c, time));

test('PS-MACHINE-FAVOR · signed $5 request through the normal exchange settles once', () => {
  const s = initial(start);
  const before = structuredClone(s.users);
  const grant = enroll(s);
  const { ref: id } = apply(s, 'nico', grant.favors(), start);
  assert.equal(s.users.nico.balance, before.nico.balance - 500);
  const g = project(s, 'maya').gigs.find((x) => x.id === id);
  assert.equal(g.machine.label, 'Parcel 7');
  assert.equal(g.area, 'Hyde Park');
  assert.match(g.titleEs, /letrero/);
  assert.ok(!JSON.stringify(project(s, 'maya')).includes(grant.enable.key));
  const claim = { type: 'gig.claim', id, terms: g.terms };
  reject(s, 'nico', claim);
  apply(s, 'maya', claim, start);
  reject(s, 'lea', claim);
  reject(s, 'nico', { type: 'gig.approve', id });
  apply(s, 'maya', { type: 'gig.submit', id, text: 'Sign reads 9 to 5' }, start);
  apply(s, 'nico', grant.stop, start);
  assert.equal(offers(s)[0].status, 'submitted');
  apply(s, 'nico', { type: 'gig.approve', id }, start);
  reject(s, 'nico', { type: 'gig.approve', id });
  assert.equal(s.users.maya.balance, before.maya.balance + 500);
});

test('PS-AGENT-WORK · impersonation, unsafe fields, changed scope and expiry fail closed', () => {
  const s = initial(start);
  const enable = enrollment(s);
  reject(s, 'nico', { ...enable, proof: enrollment(s).proof });
  reject(s, 'lea', enable);
  reject(s, 'sam', enable);
  reject(s, 'nico', enable, Date.parse('2027-06-23T00:00:00Z'));
  const grant = enroll(s);
  const favor = grant.favors();
  for (const cmd of [
    { ...favor, slots: [1] },
    { ...favor, location: 'private' },
    { ...favor, amount: 1 },
    { ...favor, task: 'Access a restricted zone' },
    { ...favor, id: 'other' },
    grant.favors([0], pair().privateKey),
    grant.favors([0, 0]),
    grant.favors([2]),
    grant.favors(['0']),
  ])
    reject(s, 'nico', cmd);
  reject(s, 'lea', favor);
  reject(s, 'nico', favor, start - 1);
  reject(s, 'nico', favor, grant.until);
  reject(s, 'maya', grant.stop);
  apply(s, 'nico', grant.stop, start);
  reject(s, 'nico', favor);
  reject(s, 'maya', grant.hire);
  reject(s, 'nico', grant.enable);
  assert.equal(offers(s).length, 0);
});

test('PS-AGENT-WORK · batch hold, key rotation, duplicate work and rolling cap', () => {
  const s = initial(start);
  const before = s.users.nico.balance;
  const held = exchangeHeld(s);
  const a = enroll(s);
  const batch = a.favors([0, 1]);
  const poor = structuredClone(s);
  poor.users.nico.balance = 999;
  const original = structuredClone(poor);
  assert.throws(() => apply(poor, 'nico', batch, start), /whole batch/);
  assert.deepEqual(poor, original);
  apply(s, 'nico', batch, start);
  assert.equal(exchangeHeld(s), held + 1000);
  assert.equal(s.users.nico.balance, before - 1000);
  reject(s, 'nico', batch);
  const [one, two] = offers(s);
  const tampered = structuredClone(s);
  offers(tampered)[0].machine.label = 'Another robot';
  assert.throws(() => exchangeHeld(tampered));
  for (const [g, actor] of [
    [one, 'maya'],
    [two, 'lea'],
  ])
    apply(s, actor, { type: 'gig.claim', id: g.id, terms: g.terms }, start);
  apply(s, 'maya', { type: 'gig.dispute', id: one.id, text: 'Unsafe approach' }, start);
  apply(s, 'nico', a.stop, start);
  assert.equal(one.status, 'disputed');
  assert.equal(two.status, 'claimed');
  apply(
    s,
    'sam',
    { type: 'gig.resolve', id: one.id, pay: false, text: 'Safety cancellation' },
    start
  );
  assert.equal(exchangeHeld(s), held + 500);
  const b = enroll(s);
  reject(s, 'nico', b.favors([0]));
  reject(s, 'nico', b.favors([1]));
  reject(s, 'nico', a.favors([0]));
});

test('PS-MACHINE-FAVOR · no claimant, stale offer, expired shift and no device key', () => {
  const s = initial(start);
  const before = s.users.nico.balance;
  const a = enroll(s);
  apply(s, 'nico', a.favors([0, 1]), start);
  const [g] = offers(s);
  reject(s, 'maya', { type: 'gig.claim', id: g.id, terms: g.terms }, a.until);
  apply(s, 'nico', a.stop, a.until);
  assert.equal(s.users.nico.balance, before);
  assert.ok(offers(s).every((x) => x.status === 'refunded'));
});

test('PS-MACHINE-FAVOR · delivery telemetry authorizes no payment and stays private', () => {
  const s = initial(start);
  const before = structuredClone(s.users);
  const a = enroll(s);
  reject(s, 'nico', a.hire);
  reject(s, 'maya', { ...a.hire, policy: 'changed' });
  reject(s, 'maya', a.hire, a.until - 1);
  const { ref: id } = apply(s, 'maya', a.hire, start);
  const g = s.gigs.find((x) => x.id === id);
  assert.equal(g.worker, 'nico');
  assert.equal(s.users.maya.balance, before.maya.balance - 800);
  assert.ok(!project(s, 'lea').gigs.some((x) => x.id === id));
  reject(s, 'lea', a.hire);
  reject(s, 'nico', { type: 'gig.submit', id, text: 'unverified' });
  reject(s, 'nico', { type: 'gig.cancel', id });
  reject(s, 'maya', a.report(g));
  reject(s, 'nico', a.report({ ...g, terms: 'changed' }));
  apply(s, 'nico', a.report(g), start);
  assert.equal(g.status, 'submitted');
  reject(s, 'nico', a.report(g));
  assert.equal(s.users.nico.balance, before.nico.balance);
  reject(s, 'nico', { type: 'gig.approve', id });
  apply(s, 'maya', { type: 'gig.approve', id }, start);
  assert.equal(s.users.nico.balance, before.nico.balance + 800);
  reject(s, 'maya', { type: 'gig.approve', id });
});

test('PS-MACHINE-FAVOR · cancellation, failed delivery, operator stop and dispute restore rights', () => {
  for (const action of ['cancel', 'fail', 'stop', 'review']) {
    const s = initial(start);
    const a = enroll(s);
    const before = s.users.maya.balance;
    const { ref: id } = apply(s, 'maya', a.hire, start);
    const g = s.gigs.find((x) => x.id === id);
    const cancel = { type: 'machine.cancel', id: a.id, gig: id };
    reject(s, 'lea', cancel);
    if (action === 'cancel') apply(s, 'maya', cancel, a.until);
    if (action === 'fail') apply(s, 'nico', a.report(g, true), start);
    if (action === 'stop') apply(s, 'nico', a.stop, start);
    if (action === 'review') {
      apply(s, 'nico', a.report(g), start);
      apply(s, 'maya', { type: 'gig.dispute', id, text: 'Not received' }, start);
      apply(s, 'nico', a.stop, start);
      assert.equal(g.status, 'disputed');
      apply(s, 'sam', { type: 'gig.resolve', id, text: 'Unable to verify', pay: false }, start);
    }
    assert.equal(g.status, 'refunded');
    assert.equal(s.users.maya.balance, before);
    reject(s, 'nico', a.report(g));
    reject(s, 'maya', cancel);
  }
});

test('PS-AGENT-WORK · one batch receipt survives retry and storage canonicalization', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const s = initial(start);
  const a = enroll(s);
  const store = new Store(':memory:', s);
  try {
    const req = { version: 0, actor: 'nico', key: randomUUID(), command: a.favors([0, 1]) };
    const first = store.commit(req, apply);
    assert.deepEqual(store.commit(req, apply), first);
    assert.ok(verifyReceipt(first.receipt, store.fingerprint));
    assert.equal(first.receipt.amount, 1000);
    const { state, version } = store.read();
    const [g] = offers(state);
    store.commit(
      {
        version,
        actor: 'maya',
        key: randomUUID(),
        command: {
          type: 'gig.claim',
          id: g.id,
          terms: g.terms,
        },
      },
      apply
    );
    assert.equal(store.receipts().length, 2);
  } finally {
    store.close();
  }
});
