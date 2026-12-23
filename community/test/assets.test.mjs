import { apply, initial } from '../lib/domain.mjs';
import { recover } from '../lib/recovery.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { Store, verifyReceipt } from '../lib/store.mjs';
import { coops, seedCoops, coopsHeld } from '../lib/coops.mjs';
import { assets, assetsHeld, assetView } from '../lib/assets.mjs';

const now = 1_700_000_000_000;
const proposal = { type: 'asset.propose', group: 'c1', item: 'cart', seller: 'maya' };
const supply = (s) =>
  coopsHeld(s) + assetsHeld(s) + Object.values(s.users).reduce((n, u) => n + u.balance, 0);

function setup() {
  const s = {
    users: Object.fromEntries(['maya', 'nico', 'lea', 'sam'].map((id) => [id, { balance: 30000 }])),
  };
  seedCoops(s, now);
  const before = structuredClone(s);
  const { ref: id } = assets(s, 'nico', proposal, now);
  const act = (actor, op, time = now) => assets(s, actor, { type: 'asset.' + op, id }, time);
  const deny = (actor, op, time = now) => {
    const original = structuredClone(s);
    assert.throws(() => act(actor, op, time));
    assert.deepEqual(s, original);
  };
  return { s, before, id, p: s.assets[0], act, deny };
}

test('PS-DAO · restricted pledges do not spend a simultaneous group budget or disclose a vote early', () => {
  const { s, before, id, p, act, deny } = setup();
  assert.equal(supply(s), supply(before));
  const vote = {
    type: 'group.propose',
    id: 'c1',
    title: 'Supplies',
    recipient: 'maya',
    amount: 14000,
  };
  coops(s, 'nico', vote, now);
  const treasury = structuredClone(s.groups[0]);
  deny('sam', 'pledge');
  deny('maya', 'pledge');
  deny('maya', 'show');
  deny('nico', 'confirm');
  act('nico', 'pledge');
  deny('nico', 'pledge');
  assert.equal(assetsHeld(s), 3000);
  assert.deepEqual(assetView(s, 'maya').assets, []);
  assert.throws(() => assets(s, 'lea', { type: 'asset.pledge', id, amount: 1 }, now));
  assert.throws(() => assets(s, 'lea', proposal, now));
  act('lea', 'pledge');
  assert.equal(assetView(s, 'maya').assets.length, 1);
  assert.equal(assetsHeld(s), 6000);
  deny('maya', 'confirm');
  deny('lea', 'show');
  act('maya', 'show');
  act('nico', 'confirm');
  deny('nico', 'confirm');
  assert.equal(p.status, 'confirming');
  assert.equal(s.users.maya.balance, before.users.maya.balance);
  act('lea', 'confirm');
  assert.equal(s.users.maya.balance, before.users.maya.balance + 6000);
  assert.equal(assetsHeld(s), 0);
  assert.equal(supply(s), supply(before));
  assert.deepEqual(s.groups[0], treasury);
  assert.deepEqual(
    p.rights.map((r) => r.holder),
    ['nico', 'lea']
  );
  assert.equal(new Set(p.rights.map((r) => r.id)).size, 2);
  deny('lea', 'confirm');
  deny('nico', 'withdraw');
  deny('maya', 'borrow');
  deny('nico', 'mint');
  deny('nico', 'transfer');
  act('nico', 'borrow');
  const [sellerView] = assetView(s, 'maya').assets;
  assert.equal(sellerView.inUse, undefined);
  assert.equal(sellerView.rights, undefined);
  assert.ok(!sellerView.log.some((e) => e.action === 'asset.borrow'));
  deny('lea', 'borrow');
  deny('lea', 'return');
  act('nico', 'return');
  act('lea', 'borrow');
  p.rights.push({ ...p.rights[0] });
  assert.throws(() => assetsHeld(s));
});

test('PS-DAO · seller conflicts, new membership, refusal, timeout and one-time restitution', () => {
  for (const scenario of ['one', 'two', 'expire', 'seller']) {
    const { s, before, p, act, deny } = setup();
    coops(s, 'maya', { type: 'group.join', id: 'c1' }, now);
    assert.deepEqual(p.eligible, ['nico', 'lea']);
    act('nico', 'pledge');
    deny('maya', 'pledge');
    if (scenario !== 'one') act('lea', 'pledge');
    if (scenario === 'expire') {
      deny('maya', 'show', p.expires);
      deny('nico', 'expire', p.expires - 1);
      act('nico', 'expire', p.expires);
    } else if (scenario === 'seller') act('maya', 'withdraw');
    else {
      if (scenario === 'two') {
        act('maya', 'show');
        act('nico', 'confirm');
      }
      act('lea', 'withdraw');
    }
    assert.deepEqual(s.users, before.users);
    assert.equal(assetsHeld(s), 0);
    assert.equal(p.rights.length, 0);
    deny('nico', 'withdraw');
    deny('lea', 'expire', p.expires);
    assert.equal(supply(s), supply(before));
  }
});

test('PS-ASSET-CREATOR · no free-form token, self-pay, extra owner or changed charter', () => {
  const { s, before, p, deny } = setup();
  for (const change of [
    { seller: 'nico' },
    { seller: 'sam' },
    { seller: 'lea' },
    { item: 'currency' },
    { item: '__proto__' },
    { amount: 1 },
    { supply: 3 },
    { rights: ['maya'] },
  ]) {
    assert.throws(() => assets(before, 'nico', { ...proposal, ...change }, now));
  }
  s.users.nico.balance = 0;
  deny('nico', 'pledge');
  p.share = 1;
  deny('lea', 'pledge');
  assert.throws(() => assetsHeld(s));
});

test('PS-DAO · immutable charter is bound to receipts and one final payment despite retry', () => {
  const { before } = setup();
  const db = new Store(':memory:', before);
  try {
    const send = (actor, command) => {
      const req = { actor, command, key: randomUUID(), version: db.read().version };
      const result = db.commit(req, assets);
      assert.deepEqual(db.commit(req, assets), result);
      assert.ok(verifyReceipt(result.receipt, db.fingerprint));
      return result.receipt;
    };
    const { ref: id } = send('nico', proposal);
    for (const [actor, op] of [
      ['nico', 'pledge'],
      ['lea', 'pledge'],
      ['maya', 'show'],
      ['lea', 'confirm'],
      ['nico', 'confirm'],
    ]) {
      const receipt = send(actor, { type: 'asset.' + op, id });
      assert.equal(receipt.ref, id);
    }
    const { state } = db.read();
    const [a] = assetView(state, 'nico').assets;
    assert.equal(createHash('sha256').update(a.charter).digest('hex'), id);
    assert.equal(db.receipts().filter((r) => r.subject === 'maya' && r.amount === 6000).length, 1);
    assert.equal(supply(state), supply(before));
  } finally {
    db.close();
  }
});

test('deadline recovery returns an interrupted equipment hold once through the common journal', () => {
  const yesterday = Date.now() - 86_400_001;
  const s = initial();
  s.groups[0].created = yesterday - 1;
  const before = structuredClone(s.users);
  const { ref: id } = apply(s, 'nico', proposal, yesterday);
  apply(s, 'lea', { type: 'asset.pledge', id }, yesterday);
  const db = new Store(':memory:', s);
  try {
    assert.equal(recover(db), 1);
    assert.equal(recover(db), 0);
    assert.deepEqual(db.read().state.users, before);
    assert.equal(db.read().state.assets[0].status, 'expired');
    const [r] = db.receipts();
    assert.ok(verifyReceipt(r, db.fingerprint));
    assert.equal(r.type, 'asset.expire');
    assert.equal(r.amount, 3000);
  } finally {
    db.close();
  }
});
