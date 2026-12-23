import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { initial, apply } from '../lib/domain.mjs';

const now = 1_900_000_000_000;
const host = (prize, mode = 'friend') => ({ type: 'play.host', prize, mode });
const join = (id) => ({ type: 'play.join', id });
const move = (id, squares) => ({
  type: 'play.move',
  id,
  from: squares.slice(0, 2),
  to: squares.slice(2),
});
const expire = (id) => ({ type: 'play.expire', id });

function fixture() {
  const s = initial(now);
  const match = (id) => s.matches.find((m) => m.id === id);
  const balances = () => Object.fromEntries(Object.entries(s.users).map(([id, u]) => [id, u.balance]));
  // Independent of domain.total. Only free balances and unfinished prizes
  // may change on game commands, including when the host gets a refund.
  const sum = () =>
    Object.values(balances()).reduce((a, b) => a + b, 0) +
    s.matches.reduce((a, m) => a + (m.finished ? 0 : m.prize), 0);
  const starting = sum();
  function run(actor, c, time = now) {
    const result = apply(s, actor, c, time);
    assert.equal(sum(), starting);
    return result;
  }
  function reject(actor, c, time = now) {
    const before = structuredClone(s);
    assert.throws(() => apply(s, actor, c, time));
    assert.deepEqual(s, before);
  }
  return { match, balances, run, reject };
}

test('chess sponsorship reserves the entire prize up front, entry cannot charge either player', () => {
  const { match, balances, run, reject } = fixture();
  for (const prize of [0, -5, 1.2, '200', 10_001]) reject('maya', host(prize));
  reject('maya', host(100, 'wager'));
  reject('sam', host(100));
  reject('maya', { ...host(100), entryFee: 1 });
  const before = balances();
  const { ref: id } = run('maya', host(10_000));
  assert.equal(match(id).prize, 10_000);
  reject('maya', join(id));
  reject('sam', join(id));
  reject('lea', { ...join(id), stake: 1 });
  run('nico', join(id));
  reject('nico', join(id));
  reject('nico', move(id, 'd2d4'));
  run('lea', join(id));
  reject('lea', join(id));
  assert.deepEqual(balances(), { ...before, maya: before.maya - 10_000 });
  run('maya', host(10_000, 'computer'));
  reject('maya', host(4_001));
});

test('Fool’s mate pays Black exactly once, illegal or out-of-turn moves leave no trace', () => {
  const { match, balances, run, reject } = fixture();
  const id = 'match-2';
  const before = balances();
  run('maya', join(id));
  run('lea', join(id));
  for (const actor of ['nico', 'lea', 'sam', 'unknown']) reject(actor, move(id, 'f2f3'));
  reject('maya', move(id, 'f2f6'));
  reject('maya', move(id, 'i2f3'));
  reject('maya', { ...move(id, 'f2f3'), winner: 'maya' });
  run('maya', move(id, 'f2f3'));
  run('lea', move(id, 'e7e5'));
  run('maya', move(id, 'g2g4'));
  assert.deepEqual(balances(), before);
  const mate = move(id, 'd8h4');
  assert.deepEqual(run('lea', mate), { ref: id, amount: 2500, subject: 'lea' });
  assert.deepEqual(match(id).moves, ['f3', 'e5', 'g4', 'Qh4#']);
  assert.equal(match(id).winner, 'lea');
  assert.ok(new Chess(match(id).fen).isCheckmate());
  reject('lea', mate);
  reject('maya', join(id));
  reject('nico', expire(id), match(id).expires);
  assert.deepEqual(balances(), { ...before, lea: before.lea + 2500 });
});

test('threefold repetition requires full move history and refunds the sponsor', () => {
  const { match, balances, run, reject } = fixture();
  const before = balances();
  const { ref: id } = run('nico', host(700));
  run('lea', join(id));
  run('maya', join(id));
  for (let cycle = 0; cycle < 2; cycle++) {
    run('lea', move(id, 'g1f3'));
    run('maya', move(id, 'g8f6'));
    run('lea', move(id, 'f3g1'));
    assert.equal(match(id).finished, false);
    run('maya', move(id, 'f6g8'));
  }
  assert.equal(match(id).finished, true);
  assert.equal(match(id).winner, null);
  assert.deepEqual(balances(), before);
  reject('nico', expire(id), match(id).expires);
});

test('expiry rejects further moves and refunds exactly once even with both seats filled', () => {
  const { match, balances, run, reject } = fixture();
  const before = balances();
  const { ref: id } = run('nico', host(800));
  const deadline = match(id).expires;
  run('lea', join(id));
  run('maya', join(id));
  run('lea', move(id, 'e2e4'), deadline - 1);
  reject('nico', expire(id), deadline - 1);
  reject('maya', move(id, 'e7e5'), deadline);
  assert.deepEqual(run('maya', expire(id), deadline), { ref: id, amount: 800 });
  reject('nico', expire(id), deadline);
  assert.equal(match(id).finished, true);
  assert.deepEqual(balances(), before);
});

test('disclosed computer replies automatically, cannot be impersonated and stops at checkmate', () => {
  const { match, balances, run, reject } = fixture();
  const id = 'match-1';
  const before = balances();
  assert.equal(match(id).black, 'computer');
  run('maya', join(id));
  reject('nico', join(id));
  reject('computer', move(id, 'e2e4'));
  for (const squares of ['e2e4', 'f1c4', 'd1h5']) {
    const count = match(id).moves.length;
    run('maya', move(id, squares));
    assert.equal(match(id).moves.length, count + 2);
    assert.equal(new Chess(match(id).fen).turn(), 'w');
    assert.deepEqual(balances(), before);
  }
  const payout = run('maya', move(id, 'h5f7'));
  assert.equal(payout.subject, 'maya');
  assert.equal(match(id).moves.length, 7);
  assert.equal(match(id).winner, 'maya');
  assert.equal(new Chess(match(id).fen).isCheckmate(), true);
  assert.deepEqual(balances(), { ...before, maya: before.maya + 1200 });
});

test('computer victory returns the award to the sponsor without charging the player', () => {
  const { match, balances, run, reject } = fixture();
  const before = balances();
  const { ref: id } = run('nico', host(500, 'computer'));
  run('lea', join(id));
  // Legal moves against the deterministic sandbox opponent ending in ...d5#.
  for (const squares of 'e2e3 e1e2 g2g3 e2f3 f3g4 d2d3 g4f3 f3e4 e4d5 f2f4 d1f3 d5e4'.split(' ')) {
    run('lea', move(id, squares));
  }
  assert.ok(new Chess(match(id).fen).isCheckmate());
  assert.equal(match(id).winner, 'computer');
  assert.deepEqual(balances(), before);
  reject('nico', expire(id), match(id).expires);
});
