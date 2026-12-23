// An optional exchange of a short-lived secret. This records neither location
// nor proof of presence, work completion or authority to settle a gig.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { exchangeHeld } from './exchange.mjs';

const lifetime = 5 * 60_000;
const validCode = (code) => typeof code === 'string' && /^[a-zA-Z0-9_-]{22}$/.test(code);
const active = (g, now) =>
  g.status === 'claimed' &&
  Number.isFinite(g.miles) &&
  g.miles >= 0 &&
  Number.isSafeInteger(g.claimedAt) &&
  g.claimedAt <= now &&
  now < g.deadline;

function matches(g, record) {
  return (
    record &&
    record.owner === g.owner &&
    record.worker === g.worker &&
    record.terms === g.terms &&
    g.terms === g.acceptedTerms &&
    record.claimedAt === g.claimedAt
  );
}

function check(ok) {
  if (!ok) throw new Error('Check the active local gig, participant and current code.');
}

export function handshake(s, actor, c, now) {
  check(Number.isSafeInteger(now) && now >= 0 && now <= Number.MAX_SAFE_INTEGER - lifetime);
  check(typeof actor === 'string' && actor !== 'sam' && Object.hasOwn(s.users, actor));
  check(c && ['meet.issue', 'meet.revoke', 'meet.confirm'].includes(c.type));
  const confirm = c.type === 'meet.confirm';
  const fields = confirm ? ['type', 'id', 'code'] : ['type', 'id'];
  check(Object.keys(c).length === fields.length && fields.every((key) => Object.hasOwn(c, key)));
  check(typeof c.id === 'string' && /^g[1-9]\d*$/.test(c.id));
  const g = s.gigs.find((gig) => gig.id === c.id);
  check(g && active(g, now) && g.owner !== g.worker && g.worker && g.owner);
  check(actor === (confirm ? g.worker : g.owner));
  exchangeHeld({ gigs: [g] }); // Reuse the exchange's canonical accepted-terms check.

  const record = s.meetings?.[g.id];
  if (record) {
    check(matches(g, record) && record.status !== 'confirmed' && record.issuedAt <= now);
  }
  if (c.type === 'meet.issue') {
    // Replacement immediately invalidates the old code.
    s.meetings ??= {};
    s.meetings[g.id] = {
      owner: g.owner,
      worker: g.worker,
      claimedAt: g.claimedAt,
      terms: g.terms,
      status: 'pending',
      issuedAt: now,
      expires: Math.min(g.deadline, now + lifetime),
      code: randomBytes(16).toString('base64url'),
    };
  } else {
    check(record?.status === 'pending' && now < record.expires);
    if (confirm) {
      check(validCode(c.code) && timingSafeEqual(Buffer.from(c.code), Buffer.from(record.code)));
      record.status = 'confirmed';
      record.confirmedAt = now;
    } else {
      record.status = 'revoked';
    }
    delete record.code;
  }
  return { ref: g.id };
}

// Redact pending codes even from the worker. The poster must present the code
// separately. Retain the confirmation for the original pair after gig closure.
export function meetings(s, actor, now) {
  const visible = {};
  if (actor === 'sam' || !Object.hasOwn(s.users, actor) || !Number.isSafeInteger(now))
    return visible;
  for (const g of s.gigs) {
    const record = s.meetings?.[g.id];
    if (![g.owner, g.worker].includes(actor) || !matches(g, record)) continue;
    const { status, issuedAt, expires, confirmedAt } = record;
    if (status === 'confirmed') {
      visible[g.id] = { status, issuedAt, expires, confirmedAt };
    } else if (status === 'pending' && active(g, now) && issuedAt <= now && now < expires) {
      visible[g.id] = { status, issuedAt, expires };
      if (actor === g.owner) visible[g.id].code = record.code;
    }
  }
  return visible;
}
