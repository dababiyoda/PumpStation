// PS-FIRE-MOBILITY. A private crew agrees to one split. Each earned share
// uses the existing gig reducer for evidence, payment, deadlines and recourse.
import { createHash } from 'node:crypto';
import { exchange, exchangeHeld, sealGig } from './exchange.mjs';

const DAY = 86400000;
const actions = new Map([
  ['crew.offer', ['owner', 'title', 'shares']],
  ['crew.accept', ['id', 'digest']],
  ['crew.decline', ['id', 'digest']],
  ['crew.fund', ['id', 'digest']],
  ['crew.submit', ['id', 'member', 'text']],
  ['crew.pay', ['id', 'member']],
  ['crew.dispute', ['id', 'member', 'text']],
  ['crew.resolve', ['id', 'member', 'text', 'pay']],
  ['crew.appeal', ['id', 'member', 'text']],
  ['crew.expire', ['id', 'member']],
]);
function check(ok, message = 'Check the crew, split and current approvals.') {
  if (!ok) throw new Error(message);
}
function exact(value, fields) {
  check(
    value &&
      typeof value === 'object' &&
      Object.keys(value).length === fields.length &&
      fields.every((k) => Object.hasOwn(value, k))
  );
}
function line(value, max) {
  check(typeof value === 'string');
  const text = value.trim().normalize('NFC');
  check(
    text.length >= 3 && text.length <= max && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text)
  );
  return text;
}
function digest(c) {
  const record = [
    'pumpstation.crew.v1',
    c.id,
    c.owner,
    c.title,
    c.created,
    c.expires,
    'USD-sandbox-cents|fees:0|work-note|work:120m|review:24h|late:review|reviewer:pay-or-refund',
    c.shares.map((r) => [r.member, r.amount, r.detail]),
  ];
  return createHash('sha256').update(JSON.stringify(record)).digest('hex');
}

export function crewHeld(s) {
  let held = 0;
  for (const c of s.crews ?? []) {
    check(digest(c) === c.digest);
    if (!['active', 'closed'].includes(c.status)) continue;
    check(
      c.shares.every(
        (r) =>
          r.owner === c.owner &&
          r.worker === r.member &&
          r.dealDigest === c.digest &&
          r.acceptedAt !== null &&
          r.amount > 0
      )
    );
    held += exchangeHeld({ gigs: c.shares });
  }
  return held;
}

function offer(s, actor, c, now) {
  const eligible = (id) => typeof id === 'string' && id !== 'sam' && Object.hasOwn(s.users, id);
  check(eligible(actor) && eligible(c.owner) && actor !== c.owner);
  check(Array.isArray(c.shares) && c.shares.length === 2 && c.shares[0]?.member === actor);
  const shares = c.shares.map((r, i) => {
    exact(r, ['member', 'amount', 'detail']);
    check(eligible(r.member) && r.member !== c.owner && (!i || r.member !== actor));
    check(Number.isSafeInteger(r.amount) && r.amount > 0 && r.amount <= 50000);
    return {
      member: r.member,
      amount: r.amount,
      detail: line(r.detail, 300),
      status: 'invited',
      acceptedAt: i === 0 ? now : null,
      deadline: now + DAY,
    };
  });
  check(shares[0].amount + shares[1].amount <= 50000);
  const records = s.crews ?? [];
  check(
    records.filter((x) => x.status === 'pending' && x.shares[0].member === actor && now < x.expires)
      .length < 5,
    'Close a pending offer before creating another.'
  );
  const record = {
    id: 'crew-' + (records.length + 1),
    owner: c.owner,
    title: line(c.title, 90),
    created: now,
    expires: now + DAY,
    shares,
    status: 'pending',
  };
  record.digest = digest(record);
  records.unshift(record);
  s.crews = records;
  return { ref: record.digest, subject: shares[1].member };
}

// Stage both assignments against a copy. No charge, even in the reducer,
// if a participant, an availability check or either reservation fails.
function fund(s, c, now) {
  const amount = c.shares.reduce((a, r) => a + r.amount, 0);
  check(c.shares.every((r) => r.acceptedAt !== null && now >= r.acceptedAt));
  check(s.users[c.owner].balance >= amount, 'Insufficient funds to reserve both shares.');
  const pending = {
    users: structuredClone(s.users),
    gigs: [...s.gigs],
    crews: s.crews,
  };
  const assignments = c.shares.map((r) => {
    exchange(
      pending,
      c.owner,
      {
        type: 'gig.post',
        title: c.title,
        detail: r.detail,
        amount: r.amount,
        area: 'Local',
        miles: 0,
        minutes: 60,
        category: 'event',
        agent: false,
      },
      now
    );
    const g = pending.gigs[0];
    g.id = c.id + '.' + r.member;
    g.dealDigest = c.digest;
    sealGig(g);
    exchange(pending, r.member, { type: 'gig.claim', id: g.id, terms: g.terms }, now);
    return { ...g, member: r.member, acceptedAt: r.acceptedAt };
  });
  s.users = pending.users;
  c.shares = assignments;
  c.status = 'active';
  c.fundedAt = now;
  return { ref: c.digest, amount };
}

export function crew(s, actor, cmd, now) {
  const fields = actions.get(cmd.type);
  check(
    fields && Number.isSafeInteger(now) && now >= 0 && now <= Number.MAX_SAFE_INTEGER - 2 * DAY
  );
  exact(cmd, ['type', ...fields]);
  if (cmd.type === 'crew.offer') return offer(s, actor, cmd, now);
  const c = s.crews?.find((x) => x.id === cmd.id);
  check(c && now >= c.created && digest(c) === c.digest);
  const mine = c.shares.find((r) => r.member === actor);
  const payer = actor === c.owner;
  if (c.status === 'pending') {
    check((payer || mine) && c.shares.every((r) => r.acceptedAt === null || now >= r.acceptedAt));
    const expire = cmd.type === 'crew.expire';
    if (expire) check(now >= c.expires && c.shares.some((r) => r.member === cmd.member));
    else check(now < c.expires && c.digest === cmd.digest);
    if (expire || cmd.type === 'crew.decline') {
      c.status = expire ? 'expired' : 'declined';
      c.closedAt = now;
      for (const r of c.shares) {
        r.deadline = null;
        r.status = c.status;
      }
      return { ref: c.digest };
    }
    if (cmd.type === 'crew.accept') {
      check(mine && mine.acceptedAt === null);
      mine.acceptedAt = now;
      return { ref: c.digest, subject: c.owner };
    }
    check(cmd.type === 'crew.fund' && payer);
    return fund(s, c, now);
  }

  check(c.status === 'active');
  const row = c.shares.find((r) => r.member === cmd.member);
  check(row && (payer || row.member === actor || (actor === 'sam' && cmd.type === 'crew.resolve')));
  const op = cmd.type === 'crew.pay' ? 'approve' : cmd.type.slice(5);
  check(['submit', 'approve', 'dispute', 'resolve', 'expire', 'appeal'].includes(op));
  const result = exchange(
    { gigs: [row], users: s.users },
    actor,
    {
      type: 'gig.' + op,
      id: row.id,
      ...(fields.includes('text') && { text: cmd.text }),
      ...(fields.includes('pay') && { pay: cmd.pay }),
    },
    now
  );
  if (cmd.type === 'crew.resolve' && !cmd.pay) result.subject = c.owner;
  if (c.shares.every((r) => ['paid', 'refunded'].includes(r.status))) {
    c.status = 'closed';
    c.closedAt = now;
  }
  return result;
}

export function crewView(s, actor) {
  const crews = [];
  for (const c of s.crews ?? []) {
    const reviewer = actor === 'sam';
    if (!reviewer && actor !== c.owner && !c.shares.some((r) => r.member === actor)) continue;
    const shares = c.shares
      .filter((r) => !reviewer || r.status === 'disputed')
      .map((r) => {
        const { member, amount, detail, status, acceptedAt, deadline } = r;
        const visible = reviewer || actor === member || c.owner === actor;
        return {
          member,
          amount,
          detail,
          status,
          acceptedAt,
          deadline,
          ...(visible && {
            proof: r.proof ?? '',
            reason: r.reason ?? '',
            resolution: r.resolution ?? '',
            appeals: r.appeals ?? [],
            reviewStarted: r.reviewStarted ?? null,
          }),
        };
      });
    if (shares.length) crews.push({ ...c, shares });
  }
  return { crews };
}
