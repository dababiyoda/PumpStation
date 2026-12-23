import { checkStop } from './safety.mjs';
import { references, referenceView } from './references.mjs';
import { crew, crewView, crewHeld } from './crew.mjs';
import { assets, assetView, assetsHeld } from './assets.mjs';
import { deals, dealView } from './deals.mjs';
import { challenges, challengeView } from './challenges.mjs';
import { machines, machineView } from './machines.mjs';
import { handshake, meetings } from './handshake.mjs';
import { Chess } from 'chess.js';
import { exchange, seedExchange, exchangeHeld } from './exchange.mjs';
import { coops, seedCoops, coopsHeld, commerceView } from './coops.mjs';

export const people = Object.freeze({
  maya: 'Maya Ortiz',
  nico: 'Nico Reyes',
  lea: 'Lea Park',
  sam: 'Sam Brooks',
});
const check = (ok, message = 'Invalid request') => {
  if (!ok) throw new Error(message);
};
function keys(c, fields) {
  check(Object.keys(c).length === fields.length + 1 && fields.every((k) => Object.hasOwn(c, k)));
}
function total(s) {
  const pots = [
    exchangeHeld(s),
    crewHeld(s),
    assetsHeld(s),
    coopsHeld(s),
    ...Object.values(s.users).flatMap((u) => [u.balance, u.savings]),
    ...s.matches.filter((m) => !m.finished).map((m) => m.prize),
  ];
  check(
    pots.every((n) => Number.isSafeInteger(n) && n >= 0),
    'Invalid balance'
  );
  return pots.reduce((a, b) => a + b, 0);
}
// Only the in-memory load exercise supplies additional fictional accounts.
export function roster(extra = 0) {
  check(Number.isInteger(extra) && extra >= 0 && extra <= 100);
  return {
    ...people,
    ...Object.fromEntries(
      Array.from({ length: extra }, (_, i) => ['neighbor' + i, 'Neighbor ' + (i + 1)])
    ),
  };
}
export function initial(now = Date.now(), extra = 0) {
  const users = Object.fromEntries(
    Object.entries(roster(extra)).map(([id, name]) => [
      id,
      { name, balance: id === 'maya' ? 24000 : 120000, savings: 0 },
    ])
  );
  const s = { users, matches: [] };
  seedExchange(s, now);
  seedCoops(s, now);
  sponsor(s, 'lea', 1200, 'computer', now);
  sponsor(s, 'nico', 2500, 'friend', now);
  s.supply = total(s);
  return s;
}

// A third party funds both seats. Entry is always free, including against the computer.
function sponsor(s, actor, prize, mode, now) {
  check(
    ['computer', 'friend'].includes(mode) &&
      Number.isSafeInteger(prize) &&
      prize > 0 &&
      prize <= 10000 &&
      s.users[actor].balance >= prize,
    'Check the prize and balance'
  );
  s.users[actor].balance -= prize;
  const ref = 'match-' + (s.matches.length + 1);
  s.matches.unshift({
    id: ref,
    owner: actor,
    prize,
    mode,
    white: null,
    black: mode === 'computer' ? 'computer' : null,
    moves: [],
    fen: new Chess().fen(),
    expires: now + 86400000,
    finished: false,
    winner: null,
  });
  return { ref, amount: prize };
}
function game(s, actor, c, now) {
  if (c.type === 'play.host') {
    keys(c, ['prize', 'mode']);
    return sponsor(s, actor, c.prize, c.mode, now);
  }
  const m = s.matches.find((x) => x.id === c.id);
  check(m && !m.finished, 'Game closed');
  const ref = m.id;
  if (c.type === 'play.expire') {
    keys(c, ['id']);
    check(now >= m.expires);
    m.finished = true;
    s.users[m.owner].balance += m.prize;
    return { ref, amount: m.prize };
  }
  check(now < m.expires && actor !== m.owner, 'Check the host or expiry');
  if (c.type === 'play.join') {
    keys(c, ['id']);
    check(!m.white || (m.white !== actor && !m.black), 'Seat taken');
    if (!m.white) m.white = actor;
    else m.black = actor;
    return { ref };
  }
  check(c.type === 'play.move' && m.white && m.black);
  keys(c, ['from', 'to', 'id']);
  const board = new Chess();
  for (const san of m.moves) board.move(san);
  const turn = () => (board.turn() === 'w' ? m.white : m.black);
  check(
    actor === turn() &&
      [c.from, c.to].every((x) => typeof x === 'string' && /^[a-h][1-8]$/.test(x)),
    'Check turn or square'
  );
  const move = (step) => {
    m.moves.push(board.move(step).san);
    m.fen = board.fen();
  };
  move({ from: c.from, to: c.to, promotion: 'q' });
  if (turn() === 'computer' && !board.isGameOver()) {
    const moves = board.moves();
    move(moves.find((x) => x.includes('#')) || moves.find((x) => x.includes('x')) || moves[0]);
  }
  if (!board.isGameOver()) return { ref };
  m.finished = true;
  if (board.isCheckmate()) m.winner = board.turn() === 'w' ? m.black : m.white;
  const recipient = m.winner && m.winner !== 'computer' ? m.winner : m.owner;
  s.users[recipient].balance += m.prize;
  return { ref, amount: m.prize, subject: recipient };
}

export function apply(s, actor, c, now) {
  check(
    typeof actor === 'string' && Object.hasOwn(s.users, actor) && c && typeof c.type === 'string',
    'Unknown role or operation'
  );
  checkStop(s, c);
  const lane = c.type.split('.')[0];
  check(actor !== 'sam' || ['gig', 'crew'].includes(lane), 'Reviewer role only');
  let result;
  if (lane === 'gig') result = exchange(s, actor, c, now);
  else if (['group', 'event', 'pos'].includes(lane)) result = coops(s, actor, c, now);
  else if (lane === 'proof') result = references(s, actor, c, now);
  else if (lane === 'asset') result = assets(s, actor, c, now);
  else if (lane === 'crew') result = crew(s, actor, c, now);
  else if (lane === 'deal') result = deals(s, actor, c, now);
  else if (lane === 'challenge') result = challenges(s, actor, c, now);
  else if (lane === 'machine') result = machines(s, actor, c, now);
  else if (lane === 'meet') result = handshake(s, actor, c, now);
  else if (lane === 'play') result = game(s, actor, c, now);
  else if (['save.deposit', 'save.withdraw'].includes(c.type)) {
    keys(c, ['amount']);
    check(Number.isSafeInteger(c.amount) && c.amount > 0);
    const delta = c.type === 'save.deposit' ? c.amount : -c.amount;
    s.users[actor].balance -= delta;
    s.users[actor].savings += delta;
    result = { ref: 'reserve', amount: c.amount };
  } else throw new Error('Unavailable in this sandbox');
  check(total(s) === s.supply, 'Ledger out of balance');
  return result;
}

// The browser sees a projection for the selected synthetic role, never the SQLite snapshot.
export function project(s, actor) {
  const gigs = s.gigs
    .filter(
      (g) =>
        !g.privateDeal ||
        [g.owner, g.worker].includes(actor) ||
        (actor === 'sam' && g.status === 'disputed')
    )
    .filter((g) => g.status !== 'draft' || g.owner === actor)
    .map((g) => {
      if ([g.owner, g.worker].includes(actor) || (actor === 'sam' && g.status === 'disputed'))
        return g;
      return Object.fromEntries(
        Object.entries(g).filter(([k]) =>
          [
            'id',
            'title',
            'titleEs',
            'detail',
            'detailEs',
            'owner',
            'status',
            'created',
            'fundedAt',
            'miles',
            'minutes',
            'area',
            'terms',
            'amount',
            'agent',
            'machine',
            'category',
            'comments',
            'expires',
          ].includes(k)
        )
      );
    });
  const groups = s.groups
    .filter((g) => g.members.includes(actor) || g.invited.includes(actor))
    .map((g) =>
      g.members.includes(actor)
        ? g
        : { id: g.id, title: g.title, owner: g.owner, members: g.members, invited: [actor] }
    );
  const completed = s.gigs.filter((g) => g.status === 'paid');
  return {
    actor,
    me: s.users[actor],
    paused: Boolean(s.paused),
    references: referenceView(s, actor),
    ...dealView(s, actor),
    ...challengeView(s, actor),
    ...machineView(s, actor),
    meetings: meetings(s, actor, Date.now()),
    gigs,
    saved: s.saved[actor] || [],
    groups,
    ...commerceView(s, actor),
    ...assetView(s, actor),
    ...crewView(s, actor),
    matches: s.matches,
    people: Object.fromEntries(Object.entries(s.users).map(([id, u]) => [id, u.name])),
    earned:
      (s.crews ?? [])
        .flatMap((c) => c.shares)
        .filter((r) => r.status === 'paid' && r.member === actor)
        .reduce((v, r) => v + r.amount, 0) +
      completed.filter((g) => g.worker === actor).reduce((v, g) => v + g.amount, 0),
    closed: Object.fromEntries(
      Object.keys(s.users).map((id) => [
        id,
        completed.filter((g) => !g.privateDeal && [g.owner, g.worker].includes(id)).length,
      ])
    ),
  };
}
