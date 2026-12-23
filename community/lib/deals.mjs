// PS-HANDSHAKE. Pairing only opens a conversation. A worker's acceptance and
// a separate payer confirmation bind one immutable version before one hold.
import { createHash, randomBytes } from 'node:crypto';
import { verifyReceipt } from './store.mjs';
import { exchange, sealGig } from './exchange.mjs';

const day = 86_400_000;
const input = ['payer', 'title', 'detail', 'amount', 'minutes', 'remote'];
const fields = new Map([
  ['deal.propose', ['other', 'byCode', ...input]],
  ['deal.join', ['code']],
  ['deal.edit', ['id', 'digest', ...input]],
  ['deal.accept', ['id', 'digest']],
  ['deal.decline', ['id', 'digest']],
  ['deal.message', ['id', 'digest', 'text']],
]);

function check(ok, message = 'Check the invitation, participant and current terms.') {
  if (!ok) throw new Error(message);
}

function line(value, max, min = 3) {
  check(typeof value === 'string');
  const text = value.normalize('NFC').trim();
  check(
    text.length >= min && text.length <= max && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text)
  );
  return text;
}

// This exact UTF-8 string can be independently hashed to match the ref in
// each party's signed acceptance receipt. No conversation or invite secret.
export function commitment(d, v) {
  return JSON.stringify([
    'PumpStation/deal/v1',
    d.id,
    v.number,
    v.proposer,
    v.time,
    d.expires,
    v.payer,
    v.worker,
    v.title,
    v.detail,
    v.amount,
    'USD-sandbox-cents',
    0,
    v.minutes,
    v.remote,
    v.amount
      ? 'hold-on-second-signature|work-note|grace:60m|review:24h|late:dispute|worker-cancel:refund|reviewer:pay-or-refund'
      : 'no-hold|record-only',
  ]);
}

export function digest(d, v) {
  return createHash('sha256').update(commitment(d, v)).digest('hex');
}

// Offline verification of bilateral acceptance at the time of the hold.
// Requires an independently obtained issuer pin. A prior hold never proves
// current funding, performance, final settlement or real-world identity.
export function verifyDeal(packet, pinnedFingerprint) {
  try {
    const { receipts, commitment: bytes } = packet;
    if (!Array.isArray(receipts) || receipts.length !== 2 || typeof bytes !== 'string')
      return false;
    const [first, second] = receipts;
    const ref = createHash('sha256').update(bytes).digest('hex');
    if (
      !receipts.every(
        (r) => r.type === 'deal.accept' && r.ref === ref && verifyReceipt(r, pinnedFingerprint)
      )
    )
      return false;
    const [
      schema,
      id,
      number,
      proposer,
      time,
      expires,
      payer,
      worker,
      title,
      detail,
      amount,
      ,
      ,
      minutes,
      remote,
    ] = JSON.parse(bytes);
    const reconstructed = commitment(
      { id, expires },
      { number, proposer, time, payer, worker, title, detail, amount, minutes, remote }
    );
    return (
      schema === 'PumpStation/deal/v1' &&
      reconstructed === bytes &&
      first.version < second.version &&
      first.time >= time &&
      first.time <= second.time &&
      second.time < expires &&
      payer !== worker &&
      first.actor === worker &&
      first.subject === payer &&
      second.actor === payer &&
      second.subject === worker &&
      first.amount === undefined &&
      second.amount === (amount || undefined)
    );
  } catch {
    return false;
  }
}

function revise(d, actor, c, now) {
  check(d.members.includes(c.payer) && typeof c.remote === 'boolean');
  check(Number.isSafeInteger(c.amount) && c.amount >= 0 && c.amount <= 50_000);
  check(Number.isSafeInteger(c.minutes) && c.minutes >= 5 && c.minutes <= 1440);
  check(d.versions.length < 30, 'Revision limit reached. Start a new deal.');
  const v = {
    number: d.versions.length + 1,
    proposer: actor,
    time: now,
    payer: c.payer,
    worker: d.members.find((id) => id !== c.payer),
    title: line(c.title, 90),
    detail: line(c.detail, 700),
    amount: c.amount,
    minutes: c.minutes,
    remote: c.remote,
    approvals: [],
  };
  v.digest = digest(d, v);
  d.versions.push(v);
  return { ref: v.digest };
}

// Project the agreed work into the existing exchange atomically. Keep
// the same hold, review, expiry, refund, evidence and settlement rules.
function activate(s, d, v, now) {
  const pending = { crews: s.crews, users: structuredClone(s.users), gigs: [...s.gigs] };
  const { ref: id } = exchange(
    pending,
    v.payer,
    {
      type: 'gig.post',
      title: v.title,
      detail: v.detail,
      amount: v.amount,
      minutes: v.minutes,
      area: v.remote ? 'Online' : 'Local',
      miles: v.remote ? null : 0,
      category: v.remote ? 'remote' : 'event',
      agent: false,
    },
    now
  );
  const g = pending.gigs[0];
  check(g.id === id);
  g.dealDigest = v.digest;
  sealGig(g);
  exchange(pending, v.worker, { type: 'gig.claim', id, terms: g.terms }, now);
  g.privateDeal = d.id;
  d.gig = id;
  s.users = pending.users;
  s.gigs = pending.gigs;
}

export function deals(s, actor, c, now) {
  const eligible = (id) => typeof id === 'string' && id !== 'sam' && Object.hasOwn(s.users, id);
  check(
    eligible(actor) && Number.isSafeInteger(now) && now >= 0 && now <= Number.MAX_SAFE_INTEGER - day
  );
  const expected = fields.get(c?.type);
  check(
    expected &&
      Object.keys(c).length === expected.length + 1 &&
      expected.every((k) => Object.hasOwn(c, k))
  );
  const list = s.deals || [];
  if (c.type === 'deal.propose') {
    check(eligible(c.other) && actor !== c.other && typeof c.byCode === 'boolean');
    const d = {
      id: 'd-' + randomBytes(12).toString('hex'),
      members: [actor, c.other],
      status: c.byCode ? 'invited' : 'open',
      created: now,
      expires: now + day,
      versions: [],
      messages: [],
    };
    if (c.byCode) {
      d.code = randomBytes(16).toString('base64url');
      d.codeExpires = now + 300_000;
    }
    const result = revise(d, actor, c, now);
    list.unshift(d);
    s.deals = list;
    return result;
  }
  if (c.type === 'deal.join') {
    check(typeof c.code === 'string' && /^[A-Za-z0-9_-]{22}$/.test(c.code));
    const d = list.find(
      (x) => x.status === 'invited' && x.members[1] === actor && x.code === c.code
    );
    check(d && now >= d.created && now < d.codeExpires);
    d.status = 'open';
    d.joinedAt = now;
    delete d.code;
    return { ref: d.id };
  }
  const d = list.find((x) => x.id === c.id && x.members.includes(actor));
  check(d && ['open', 'invited'].includes(d.status) && now < d.expires);
  const v = d.versions.at(-1);
  check(now >= (v.approvals.at(-1)?.time ?? d.joinedAt ?? d.created) && now >= v.time);
  check(
    c.digest === v.digest && digest(d, v) === v.digest,
    'Terms changed. Review the new version.'
  );
  const result = { ref: v.digest };
  if (c.type === 'deal.decline') {
    check(d.status === 'open' || actor === d.members[0]);
    delete d.code;
    d.status = 'declined';
    d.closedBy = actor;
    d.closedAt = now;
    return result;
  }
  check(d.status === 'open');
  if (c.type === 'deal.message') {
    check(d.messages.length < 100);
    d.messages.push({ actor, time: now, text: line(c.text, 360, 1), version: v.number });
    return result;
  }
  if (c.type === 'deal.edit') return revise(d, actor, c, now);

  check(
    c.type === 'deal.accept' && actor === (v.approvals.length ? v.payer : v.worker),
    'The provider confirms first. The payer confirms last.'
  );
  if (actor === v.payer) {
    check(v.approvals.length === 1 && v.approvals[0].actor === v.worker);
    if (v.amount) activate(s, d, v, now);
    d.status = v.amount ? 'activated' : 'recorded';
    d.closedAt = now;
    if (v.amount) result.amount = v.amount;
  }
  v.approvals.push({ actor, time: now });
  result.subject = actor === v.payer ? v.worker : v.payer;
  return result;
}

export function dealView(s, actor, now = Date.now()) {
  return {
    deals: (s.deals || [])
      .filter(
        (d) =>
          d.members.includes(actor) &&
          (actor === d.members[0] || !d.codeExpires || d.joinedAt !== undefined)
      )
      .map((d) => {
        const view = { ...d, commitment: commitment(d, d.versions.at(-1)) };
        if (now >= d.codeExpires || now >= d.expires) delete view.code;
        return view;
      }),
  };
}
