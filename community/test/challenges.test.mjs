import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { challenges, challengeView } from '../lib/challenges.mjs';
import { initial, apply, project } from '../lib/domain.mjs';
import { Store, verifyReceipt } from '../lib/store.mjs';

const now = 1_900_000_000_000;
const invite = (to = 'nico', game = 'pulse') => ({
  type: 'challenge.invite',
  to,
  game,
  text: 'Lunch break?',
});
const command = (m, action, attrs = {}) => ({
  type: 'challenge.' + action,
  id: m.id,
  terms: m.terms,
  ...attrs,
});
const move = (m, step) => command(m, 'move', { ply: m.steps.length, step });

function setup(game) {
  const s = initial(now);
  const users = structuredClone(s.users);
  const run = (who, c, at = now) => {
    const result = challenges(s, who, c, at);
    assert.deepEqual(s.users, users);
    return result;
  };
  const deny = (who, c, at) => {
    const before = structuredClone(s);
    assert.throws(() => run(who, c, at));
    assert.deepEqual(s, before);
  };
  run('maya', invite('nico', game));
  return { s, m: s.challenges[0], run, deny };
}

test('private game thread, consent both ways, counter, decline and self-exclusion', () => {
  const { s, m, run, deny } = setup();
  for (const to of ['sam', 'maya', 'toString', 'unknown', ['nico']]) deny('maya', invite(to));
  deny('maya', invite());
  deny('nico', invite('maya'));
  deny('maya', command(m, 'accept'));
  deny('lea', command(m, 'say', { text: 'Hello' }));
  deny('sam', command(m, 'accept'));
  const stale = command(m, 'accept');
  run('nico', command(m, 'say', { text: 'How about trivia?' }));
  assert.equal(challengeView(s, 'maya').challenges[0].messages[1].text, 'How about trivia?');
  for (const id of ['sam', 'lea']) assert.deepEqual(challengeView(s, id).challenges, []);
  run('nico', command(m, 'counter', { game: 'trivia' }));
  deny('maya', stale);
  deny('nico', command(m, 'accept'));
  run('maya', command(m, 'decline'));
  deny('maya', command(m, 'accept'));
  run('nico', invite('maya'));
  run('maya', { type: 'challenge.pause' });
  assert.equal(s.challenges[0].status, 'left');
  deny('nico', invite('maya'));
  deny('maya', invite());
  run('maya', { type: 'challenge.resume' });
  run('maya', invite());
});

test('exclusive invitation and game clocks, including disconnected players', () => {
  const { m, run, deny } = setup();
  const expiry = m.expires;
  deny('nico', command(m, 'accept'), expiry);
  run('nico', command(m, 'accept'), expiry - 1);
  deny('maya', command(m, 'expire'), m.expires - 1);
  run('maya', move(m, 2), m.expires - 1);
  deny('nico', move(m, 3), m.expires);
  run('nico', command(m, 'expire'), m.expires);
  assert.equal(m.status, 'expired');
  assert.equal(m.outcome, undefined);
});

test('three private rule sets validate turns and produce deterministic outcomes, draws and rematches', () => {
  for (const [game, steps, winner] of [
    ['pulse', [3, 3, 1], 'maya'],
    ['chess', ['f2f3', 'e7e5', 'g2g4', 'd8h4'], 'nico'],
    ['trivia', [2, 0, 1, 0], null],
    ['trivia', [2, 1, 1, 2], 'maya'],
  ]) {
    const { s, m, run, deny } = setup(game);
    run('nico', command(m, 'accept'));
    const tamper = { ...move(m, steps[0]), winner: 'maya' };
    deny('maya', tamper);
    deny('maya', move(m, 9));
    deny('nico', move(m, steps[0]));
    const stale = move(m, steps[0]);
    for (const [i, step] of steps.entries()) {
      if (i === 2) deny('maya', stale);
      run(i % 2 ? 'nico' : 'maya', move(m, step));
    }
    assert.equal(m.position.winner, winner);
    assert.equal(m.status, 'finished');
    deny('maya', move(m, 1));
    run('nico', command(m, 'rematch'));
    deny('maya', command(m, 'rematch'));
    assert.equal(s.challenges[0].from, 'nico');
    assert.equal(s.challenges[0].status, 'invited');
    run('maya', command(s.challenges[0], 'accept'));
  }
});

test('Store rejects admission of stakes or client results, survives restart and signs one final receipt', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ps-game-'));
  const path = join(dir, 'db');
  let store = new Store(path, initial());
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const fingerprint = store.fingerprint;
  const { users } = store.read().state;
  const send = (actor, command) =>
    store.commit(
      {
        version: store.read().version,
        actor,
        command,
        key: randomUUID(),
      },
      apply
    );
  for (const extra of [{ stake: 1 }, { fee: 0 }, { prize: 1 }, { mode: 'wager' }])
    assert.throws(() => send('maya', { ...invite(), ...extra }));
  send('maya', invite());
  const card = (actor) => project(store.read().state, actor).challenges[0];
  assert.equal(card('lea'), undefined);
  send('nico', command(card('nico'), 'accept'));
  send('maya', move(card('maya'), 3));
  store.close();
  store = new Store(path, initial());
  send('nico', move(card('nico'), 3));
  const packet = { actor: 'maya', command: move(card('maya'), 1), version: 4, key: randomUUID() };
  const { receipt } = store.commit(packet, apply);
  assert.deepEqual(store.commit(packet, apply).receipt, receipt);
  const digest = createHash('sha256')
    .update(JSON.stringify([card('nico').terms, [3, 3, 1]]))
    .digest('hex');
  assert.equal(receipt.ref, 'challenge-1.maya.' + digest);
  assert.ok(verifyReceipt(receipt, fingerprint));
  assert.equal(receipt.subject, 'nico');
  assert.equal(
    verifyReceipt({ ...receipt, ref: receipt.ref.replace('maya', 'nico') }, fingerprint),
    false
  );
  assert.deepEqual(store.read().state.users, users);
  assert.equal(store.receipts().length, 5);
});

// Entirely test-local rehearsal. No production import, adapters or monetary units.
// Future real-value games would require separate jurisdiction, operator, license,
// consumer-protection and founder review. This rehearsal grants zero authority.
function lab() {
  const terms = Object.freeze({
    units: 'fictional, nonredeemable',
    rules: 'Pulse to seven, server replay',
    maxLoss: 2,
    fee: 0,
    cancel: 'return',
    draw: 'return',
    disconnect: 'return',
    dispute: 'freeze for independent review',
    limit: 2,
    cooldownMs: 86_400_000,
  });
  const adults = ['adult-a', 'adult-b'];
  const free = [10, 10];
  const consent = new Set();
  const blockedUntil = new Map();
  let held = 0;
  let state = 'open';
  return {
    terms,
    balances: () => [...free, held],
    pause(who, permanent = false) {
      assert.ok(state === 'open' && adults.includes(who));
      blockedUntil.set(who, permanent ? Infinity : now + terms.cooldownMs);
      consent.clear();
    },
    agree(who, accepted, clock = now) {
      assert.ok(Number.isSafeInteger(clock) && clock >= (blockedUntil.get(who) ?? 0));
      assert.ok(state === 'open' && adults.includes(who) && !consent.has(who));
      assert.deepEqual(accepted, terms);
      consent.add(who);
      if (consent.size === 2) {
        assert.ok(terms.maxLoss <= terms.limit && free.every((n) => n >= terms.maxLoss));
        free[0] -= terms.maxLoss;
        free[1] -= terms.maxLoss;
        held = 2 * terms.maxLoss;
        state = 'active';
      }
    },
    dispute(who) {
      assert.ok(state === 'active' && adults.includes(who));
      state = 'frozen';
    },
    resolve(who, record) {
      assert.ok(['active', 'frozen'].includes(state) && who === 'test-reviewer');
      if (['draw', 'disconnect', 'cancel'].includes(record)) {
        free[0] += held / 2;
        free[1] += held / 2;
      } else {
        // Synthetic handles only. No gig, savings or game wallets exist in this fixture.
        const table = { users: { 'adult-a': {}, 'adult-b': {} } };
        challenges(table, adults[0], invite(adults[1]), now);
        const m = table.challenges[0];
        challenges(table, adults[1], command(m, 'accept'), now);
        for (const [i, step] of record.entries())
          challenges(table, adults[i % 2], move(m, step), now);
        assert.ok(m.position?.done && adults.includes(m.position.winner));
        free[adults.indexOf(m.position.winner)] += held;
      }
      held = 0;
      state = 'closed';
    },
  };
}

test('lab cooling-off and exclusion block new agreements without touching the work ledger', () => {
  const sandbox = lab();
  sandbox.agree('adult-a', sandbox.terms);
  sandbox.pause('adult-a');
  assert.throws(() => sandbox.agree('adult-a', sandbox.terms, now + sandbox.terms.cooldownMs - 1));
  sandbox.agree('adult-a', sandbox.terms, now + sandbox.terms.cooldownMs);
  sandbox.pause('adult-b', true);
  assert.throws(() => sandbox.agree('adult-b', sandbox.terms, Number.MAX_SAFE_INTEGER));
  assert.deepEqual(sandbox.balances(), [10, 10, 0]);
});

test('test-only fictional stake format requires bilateral consent and reviewed replay, no wallet link', () => {
  for (const record of [[3, 3, 1], [1, 2, 1, 3], 'cancel', 'draw', 'disconnect']) {
    const sandbox = lab();
    assert.throws(() => sandbox.agree('minor', sandbox.terms));
    sandbox.agree('adult-a', sandbox.terms);
    assert.throws(() => sandbox.agree('adult-b', { ...sandbox.terms, maxLoss: 10 }));
    assert.deepEqual(sandbox.balances(), [10, 10, 0]);
    sandbox.agree('adult-b', sandbox.terms);
    assert.deepEqual(sandbox.balances(), [8, 8, 4]);
    sandbox.dispute('adult-b');
    assert.throws(() => sandbox.resolve('adult-b', record));
    assert.throws(() => sandbox.resolve('test-reviewer', [3, 3, 2]));
    sandbox.resolve('test-reviewer', record);
    assert.deepEqual(
      sandbox.balances(),
      typeof record === 'string' ? [10, 10, 0] : record.length === 3 ? [12, 8, 0] : [8, 12, 0]
    );
    assert.throws(() => sandbox.resolve('test-reviewer', record));
  }
});
