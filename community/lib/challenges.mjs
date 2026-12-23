// PS-FRIEND-GAME. Private, zero-price cards. Only the pair can participate.
// No wallet, stake, payout, eligibility inference or outbound invitation.
import { createHash } from 'node:crypto';
import { Chess } from 'chess.js';

const DAY = 86_400_000;
const open = (m) => ['invited', 'playing'].includes(m.status);
const hash = (parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const terms = (m) => hash(['free/v1', m.id, m.from, m.to, m.game, m.revision, m.expires, DAY, 0]);
const fields = {
  'challenge.invite': ['to', 'game', 'text'],
  'challenge.accept': ['id', 'terms'],
  'challenge.counter': ['id', 'terms', 'game'],
  'challenge.decline': ['id', 'terms'],
  'challenge.leave': ['id', 'terms'],
  'challenge.move': ['id', 'terms', 'ply', 'step'],
  'challenge.say': ['id', 'terms', 'text'],
  'challenge.rematch': ['id', 'terms'],
  'challenge.expire': ['id', 'terms'],
  'challenge.pause': [],
  'challenge.resume': [],
};
function check(ok, reason = 'Invalid challenge') {
  if (!ok) throw new Error(reason);
}
function message(actor, text) {
  check(typeof text === 'string' && text.length <= 160 && !/[\p{Cc}\p{Cf}]/u.test(text));
  return { actor, text: text.trim() };
}
const games = {
  // Pulse: both players build a single trail. Whoever lights the seventh dot wins.
  pulse(m, step) {
    check(Number.isInteger(step) && step >= 1 && step <= 3);
    const score = m.steps.reduce((a, b) => a + b, step);
    check(score <= 7);
    return { score, done: score === 7, winner: score === 7 ? turn(m) : null };
  },
  trivia(m, step) {
    check([0, 1, 2].includes(step));
    const answers = [2, 0, 1, 0];
    const score = [0, 0];
    const moves = [...m.steps, step];
    for (const [i, choice] of moves.entries()) score[i % 2] += Number(choice === answers[i]);
    const done = moves.length === answers.length;
    const winner = !done || score[0] === score[1] ? null : score[0] > score[1] ? m.from : m.to;
    return { score, done, winner };
  },
  chess(m, step) {
    check(typeof step === 'string' && /^[a-h][1-8][a-h][1-8]$/.test(step));
    const board = new Chess();
    for (const move of [...m.steps, step]) {
      board.move({ from: move.slice(0, 2), to: move.slice(2), promotion: 'q' });
    }
    return {
      fen: board.fen(),
      done: board.isGameOver() || m.steps.length === 399,
      winner: board.isCheckmate() ? turn(m) : null,
    };
  },
};
const turn = (m) => (m.steps.length % 2 ? m.to : m.from);
function offer(s, actor, to, game, text, now, previous = null) {
  check(typeof to === 'string' && to !== actor && to !== 'sam' && Object.hasOwn(s.users, to));
  check(!s.gamePauses?.[actor] && !s.gamePauses?.[to], 'Invitations are paused');
  check(typeof game === 'string' && Object.hasOwn(games, game));
  const existing = s.challenges ?? [];
  check(
    !existing.some(
      (m) =>
        open(m) && now < m.expires && [m.from, m.to].includes(actor) && [m.from, m.to].includes(to)
    ),
    'Finish the current game first'
  );
  const note = message(actor, text);
  const m = {
    id: 'challenge-' + (existing.length + 1),
    from: actor,
    to,
    game,
    previous,
    revision: 1,
    updated: now,
    expires: now + DAY,
    status: 'invited',
    steps: [],
    messages: note.text ? [note] : [],
  };
  m.terms = terms(m);
  s.challenges = [m, ...existing];
  return { ref: m.id, subject: to };
}

export function challenges(s, actor, c, now) {
  check(typeof actor === 'string' && actor !== 'sam' && Object.hasOwn(s.users, actor));
  check(Number.isSafeInteger(now) && now >= 0 && now < Number.MAX_SAFE_INTEGER - DAY);
  check(
    Object.hasOwn(fields, c.type) &&
      Object.keys(c).length === fields[c.type].length + 1 &&
      fields[c.type].every((k) => Object.hasOwn(c, k)),
    'Only free challenges are available'
  );
  if (c.type === 'challenge.invite') return offer(s, actor, c.to, c.game, c.text, now);
  if (c.type === 'challenge.pause' || c.type === 'challenge.resume') {
    const pause = c.type === 'challenge.pause';
    check(Boolean(s.gamePauses?.[actor]) !== pause);
    const active = (s.challenges ?? []).filter((m) => open(m) && [m.from, m.to].includes(actor));
    check(active.every((m) => now >= m.updated));
    if (pause)
      for (const m of active) {
        m.status = now < m.expires ? 'left' : 'expired';
        m.updated = now;
      }
    (s.gamePauses ??= {})[actor] = pause;
    return { ref: 'private-games' };
  }
  const m = s.challenges?.find((x) => x.id === c.id);
  check(m && [m.from, m.to].includes(actor) && now >= m.updated);
  check(m.terms === c.terms && m.terms === terms(m), 'Review the latest rules');
  const other = m.from === actor ? m.to : m.from;
  const result = { ref: m.id, subject: other };
  if (c.type === 'challenge.rematch') {
    check(m.status === 'finished' && !s.challenges.some((x) => x.previous === m.id));
    return offer(s, actor, other, m.game, '', now, m.id);
  }
  check(open(m));
  if (c.type === 'challenge.expire') {
    check(now >= m.expires);
    m.status = 'expired';
  } else {
    check(now < m.expires, 'Time is up');
    switch (c.type) {
      case 'challenge.accept':
        check(m.status === 'invited' && actor === m.to);
        m.status = 'playing';
        m.expires = now + DAY;
        m.terms = terms(m);
        break;
      case 'challenge.counter':
        check(m.status === 'invited' && actor === m.to && m.revision < 6);
        check(typeof c.game === 'string' && Object.hasOwn(games, c.game) && c.game !== m.game);
        [m.from, m.to] = [actor, other];
        m.game = c.game;
        m.revision++;
        m.terms = terms(m);
        break;
      case 'challenge.decline':
        check(m.status === 'invited' && actor === m.to);
        m.status = 'declined';
        break;
      case 'challenge.leave':
        m.status = 'left';
        break;
      case 'challenge.say': {
        const note = message(actor, c.text);
        check(note.text && m.messages.length < 30);
        m.messages.push(note);
        break;
      }
      case 'challenge.move': {
        check(m.status === 'playing' && actor === turn(m) && c.ply === m.steps.length);
        const position = games[m.game](m, c.step);
        m.steps.push(c.step);
        m.position = position;
        if (position.done) {
          m.status = 'finished';
          // Signed by Store. Both players can inspect the receipt. Omit chat.
          m.outcome = result.ref =
            m.id + '.' + (position.winner || 'draw') + '.' + hash([m.terms, m.steps]);
        }
        break;
      }
      default:
        throw new Error('Unsupported challenge');
    }
  }
  m.updated = now;
  return result;
}

export function challengeView(s, actor) {
  return {
    challenges: (s.challenges ?? []).filter((m) => [m.from, m.to].includes(actor)),
    gamePaused: Boolean(s.gamePauses?.[actor]),
  };
}
