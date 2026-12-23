// A scoped reference reuses the signed journal receipt. The ref contains a
// category and a random nonce, never the first merchant, price or gig id.
import { randomBytes } from 'node:crypto';
import { verifyReceipt } from './store.mjs';

const week = 7 * 86400000;
function check(ok) {
  if (!ok) throw new Error('Check the worker, recipient and reference status.');
}
export function references(s, actor, c, now) {
  const records = s.references ?? [];
  if (c.type === 'proof.share') {
    check(Object.keys(c).length === 3 && typeof c.to === 'string' && Object.hasOwn(s.users, c.to));
    const g = s.gigs.find((g) => g.id === c.id);
    check(
      g &&
        actor === g.worker &&
        ![actor, 'sam', g.owner].includes(c.to) &&
        g.status === 'paid' &&
        !g.reviewedBy &&
        !g.machine &&
        now >= g.closedAt
    );
    check(!records.some((x) => x.gig === g.id && x.to === c.to && !x.revoked && now < x.expires));
    const ref = 'work.' + g.category + '.' + randomBytes(16).toString('hex');
    records.push({ ref, worker: actor, to: c.to, gig: g.id, expires: now + week });
    s.references = records;
    return { ref, subject: c.to };
  }
  check(c.type === 'proof.revoke' && Object.keys(c).length === 2);
  const p = records.find((x) => x.ref === c.ref);
  check(p && p.worker === actor && !p.revoked);
  p.revoked = true;
  return { ref: p.ref, subject: p.to };
}

export function referenceView(s, actor) {
  return (s.references ?? [])
    .filter((p) => [p.worker, p.to].includes(actor))
    .map(({ gig, ...p }) => (p.worker === actor ? { ...p, gig } : p));
}

// Rely on a *current* status lookup from a trusted source in addition to the
// verifier's independently provisioned issuer pin. A PDF or stale JSON copy
// alone is never sufficient to establish continuing consent.
export function verifyReference(receipt, pin, recipient, status, now = Date.now()) {
  if (
    !verifyReceipt(receipt, pin) ||
    receipt.type !== 'proof.share' ||
    receipt.subject !== recipient ||
    receipt.actor === recipient ||
    'amount' in receipt ||
    !/^work\.(garden|delivery|photo|event|moving|remote)\.[0-9a-f]{32}$/.test(receipt.ref) ||
    !Number.isSafeInteger(now) ||
    receipt.time > now ||
    now >= receipt.time + week ||
    typeof status !== 'function'
  )
    return false;
  const p = status(receipt.ref);
  return Boolean(
    p &&
    p.ref === receipt.ref &&
    p.to === recipient &&
    p.worker === receipt.actor &&
    !p.revoked &&
    p.expires === receipt.time + week
  );
}
