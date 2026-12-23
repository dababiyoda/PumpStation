import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store, verifyReceipt } from '../lib/store.mjs';
import { apply, initial } from '../lib/domain.mjs';
import { coops, coopsHeld, commerceView } from '../lib/coops.mjs';

const hour = 3600000;
const now = 1900000000000;
const e = { id: 'e1' };
const gift = { ...e, user: 'nico' };
function fixture() {
  const s = initial(now);
  const balances = () => Object.values(s.users).reduce((a, v) => a + v.balance, 0) + coopsHeld(s);
  const total = balances();
  const run = (user, type, fields, time = now) => {
    const receipt = coops(s, user, { type, ...fields }, time);
    assert.equal(balances(), total);
    return receipt;
  };
  const deny = (...args) => {
    const before = structuredClone(s);
    assert.throws(() => run(...args));
    assert.deepEqual(s, before);
  };
  const view = (id, at = now) => commerceView(s, id, at);
  return { s, run, deny, view };
}

test('PS-RIGHTS: a named gift requires a fresh acceptance, with no price, resale or reused screenshot', () => {
  const { s, run, deny, view } = fixture();
  const pass = run('maya', 'event.buy', e).ref;
  run('maya', 'event.present', e);
  const old = { ...e, pass, presentation: 1 };
  deny('maya', 'event.gift', { ...gift, price: 10 });
  deny('maya', 'event.gift', { ...e, user: 'lea' });
  deny('maya', 'event.gift', { ...e, user: 'sam' });
  const first = { ...e, offer: run('maya', 'event.gift', gift).ref };
  assert.equal(view('nico').events[0].gift.id, first.offer);
  assert.equal(view('lea').events[0].gift, undefined);
  deny('lea', 'event.accept', first);
  deny('maya', 'event.present', e);
  deny('lea', 'event.checkin', old);
  run('nico', 'event.decline', first);
  const second = { ...e, offer: run('maya', 'event.gift', gift).ref };
  deny('nico', 'event.accept', first);
  run('maya', 'event.withdraw', second);
  deny('nico', 'event.accept', second);
  const third = { ...e, offer: run('maya', 'event.gift', gift).ref };
  const users = structuredClone(s.users);
  run('nico', 'event.accept', third);
  assert.deepEqual(s.users, users);
  assert.deepEqual(view('maya').events[0].passes, []);
  assert.equal(view('nico').events[0].passes[0].status, 'valid');
  deny('nico', 'event.accept', third);
  deny('nico', 'event.gift', { ...e, user: 'maya' });
  deny('maya', 'event.buy', e);
  deny('maya', 'event.present', e);
  run('nico', 'event.present', e);
  deny('lea', 'event.checkin', old);
  run('lea', 'event.checkin', { ...old, presentation: 2 });
  deny('lea', 'event.checkin', { ...old, presentation: 2 });
});

test('original buyer receives cancellation and post-event refunds exactly once, gift expires at start', () => {
  for (const actor of ['nico', 'maya', 'lea']) {
    const { s, run, deny } = fixture();
    const users = structuredClone(s.users);
    run('maya', 'event.buy', e);
    const offer = run('maya', 'event.gift', gift).ref;
    run('nico', 'event.accept', { ...e, offer });
    const end = s.events[0].starts + 4 * hour;
    if (actor === 'lea') run(actor, 'event.cancel', e);
    else {
      deny(actor, 'event.refund', e, end - 1);
      assert.equal(run(actor, 'event.refund', e, end).subject, 'maya');
    }
    assert.deepEqual(s.users, users);
    deny('nico', 'event.refund', e, end + 1);
    deny('maya', 'event.refund', e, end + 1);
  }
  const { s, run, deny } = fixture();
  run('maya', 'event.buy', e);
  const offer = run('maya', 'event.gift', gift).ref;
  deny('nico', 'event.accept', { ...e, offer }, s.events[0].starts);
  run('maya', 'event.present', e, s.events[0].starts);
});

test('100 synthetic buyers compete for 10 seats and two authorized scanners compete for each pass', () => {
  const s = initial(now);
  const entrants = Array.from({ length: 100 }, (_, i) => 'guest' + i);
  for (const guest of entrants) s.users[guest] = { balance: 4500 };
  const before = s.users.lea.balance;
  const held = coopsHeld(s);
  const run = (actor, type, fields) => coops(s, actor, { type, ...fields }, now);
  const shifts = ['nico', 'maya'].map((user) => {
    const id = run('lea', 'pos.invite', { user, scope: 'e1' }).ref;
    run(user, 'pos.accept', { id });
    return id;
  });
  // Serialized reducer exercise, not a throughput claim. Both scanner commands
  // use the identical presentation. Vary their order and check all ten payouts.
  for (const [i, guest] of entrants.entries()) {
    if (i < 10) run(guest, 'event.buy', e);
    else assert.throws(() => run(guest, 'event.buy', e));
    assert.equal(s.users[guest].balance, i < 10 ? 0 : 4500);
  }
  assert.equal(s.events[0].passes.length, 10);
  assert.equal(coopsHeld(s), held + 45000);
  for (const [i, guest] of entrants.slice(0, 10).entries()) {
    run(guest, 'event.present', e);
    const p = commerceView(s, guest, now).events[0].passes[0];
    assert.deepEqual(commerceView(s, 'nico', now).events[0].passes, []);
    const scan = (idx) =>
      run(['nico', 'maya'][idx], 'event.scan', {
        ...e,
        shift: shifts[idx],
        pass: p.id,
        presentation: p.presentation,
        pin: p.pin,
      });
    scan(i % 2);
    assert.throws(() => scan(1 - (i % 2)));
  }
  assert.equal(s.users.lea.balance, before + 45000);
  assert.equal(coopsHeld(s), held);
});

test('host and delegated scanner race on separate SQLite handles, stale retry cannot collect again', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ps-doors-'));
  const path = join(dir, 'lab');
  const one = new Store(path, initial()),
    two = new Store(path, initial());
  t.after(() => {
    one.close();
    two.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const send = (db, actor, command, version = db.read().version) =>
    db.commit({ actor, command, version, key: randomUUID() }, apply);
  const id = send(one, 'lea', { type: 'pos.invite', scope: 'e1', user: 'nico' }).receipt.ref;
  send(two, 'nico', { type: 'pos.accept', id });
  send(one, 'maya', { type: 'event.buy', ...e });
  send(one, 'maya', { type: 'event.present', ...e });
  const { state, version } = two.read();
  const p = state.events[0].passes[0];
  const host = { type: 'event.checkin', ...e, pass: p.id, presentation: p.presentation };
  const scan = { ...host, type: 'event.scan', shift: id, pin: p.pin };
  assert.throws(() => send(two, 'nico', { ...scan, pin: '00000000' }));
  const { receipt } = send(two, 'nico', scan, version);
  assert.equal(receipt.subject, 'lea');
  assert.ok(verifyReceipt(receipt, one.fingerprint));
  assert.throws(() => send(one, 'lea', host, version), { code: 'STALE' });
  assert.throws(() => send(one, 'lea', host));
  assert.equal(one.read().state.users.lea.balance, state.users.lea.balance + 4500);
  assert.equal(one.read().state.events[0].passes[0].pin, undefined);
});

test('PS-MERCHANT: requests are capped per shift, confirmed by payer, refundable only by original merchant', () => {
  const { s, run, deny, view } = fixture();
  const before = structuredClone(s.users);
  const id = run('lea', 'pos.invite', { scope: 'checkout', user: 'nico' }).ref;
  const order = { id, title: 'Picnic kit', payer: 'maya', amount: 6000 };
  deny('nico', 'pos.request', order);
  deny('maya', 'pos.accept', { id });
  run('nico', 'pos.accept', { id });
  deny('nico', 'pos.request', { ...order, payer: 'lea' });
  deny('nico', 'pos.request', { ...order, payer: 'nico' });
  const sale = { id: run('nico', 'pos.request', order).ref };
  assert.deepEqual(s.users, before);
  deny('nico', 'pos.request', order);
  assert.equal(view('nico').shifts[0].remaining, 4000);
  deny('nico', 'pos.pay', sale);
  assert.equal(run('maya', 'pos.pay', sale).subject, 'lea');
  deny('nico', 'pos.refund', sale);
  deny('maya', 'pos.refund', sale);
  deny('lea', 'pos.refund', { ...sale, payer: 'nico' });
  const other = { id: run('nico', 'pos.request', { ...order, amount: 4000 }).ref };
  run('lea', 'pos.close', { id });
  assert.equal(
    view('nico').requests.some((r) => r.shift === id),
    false
  );
  deny('maya', 'pos.pay', other);
  deny('nico', 'pos.request', order);
  assert.equal(run('lea', 'pos.refund', sale).subject, 'maya');
  deny('lea', 'pos.refund', sale);
  assert.deepEqual(s.users, before);
});

test('shift authority cannot cross owner, event, duty, expiry or revocation', () => {
  const { run, deny, view } = fixture();
  const id = run('lea', 'pos.invite', { scope: 'checkout', user: 'nico' }).ref;
  run('nico', 'pos.accept', { id });
  const door = run('lea', 'pos.invite', { scope: 'e1', user: 'nico' }).ref;
  run('nico', 'pos.accept', { id: door });
  const order = { id, title: 'Soup', payer: 'maya', amount: 50 };
  deny('nico', 'pos.request', { ...order, id: door });
  deny('nico', 'pos.invite', { scope: 'e1', user: 'maya' });
  run('maya', 'event.buy', e);
  run('maya', 'event.present', e);
  const p = view('maya').events[0].passes[0];
  const scan = { ...e, shift: id, presentation: p.presentation, pass: p.id, pin: p.pin };
  deny('nico', 'event.scan', scan);
  run('lea', 'pos.close', { id: door });
  deny('nico', 'event.scan', { ...scan, shift: door });
  const r = run('nico', 'pos.request', order, now + hour - 1).ref;
  deny('nico', 'pos.request', order, now + hour);
  deny('maya', 'pos.pay', { id: r }, now + hour);
  assert.deepEqual(view('nico', now + hour).shifts, []);
});
