// Local evidence export only. No authority, participant records, financial claims
// or reporting endpoint. This is a candidate input, not a Kernel permit.
import { verifyReceipt } from './store.mjs';

export function report(store, until = Date.now()) {
  const { version, state } = store.read();
  const events = store.receipts();
  if (events.length !== version || !events.every((r) => verifyReceipt(r, store.fingerprint)))
    throw new Error('Inconsistent evidence. Reopen before reporting.');
  const from = until - 7 * 86400000;
  const within = (t) => Number.isSafeInteger(t) && t >= from && t < until;
  const funded = state.gigs.filter((g) => within(g.fundedAt));
  const claims = funded
    .filter((g) => within(g.claimedAt))
    .map((g) => g.claimedAt - g.fundedAt)
    .sort((a, b) => a - b);
  const approved = new Map(events.filter((r) => r.type === 'gig.approve').map((r) => [r.ref, r]));
  const clean = state.gigs.filter((g) => {
    const r = approved.get(g.id);
    return (
      g.status === 'paid' &&
      !g.reason &&
      !g.reviewedBy &&
      within(g.closedAt) &&
      g.acceptedTerms === g.terms &&
      r?.actor === g.owner &&
      r.subject === g.worker &&
      r.time === g.closedAt &&
      r.amount === g.amount
    );
  });
  const middle = Math.floor(claims.length / 2);
  return {
    schema: 'pumpstation.sandbox.week.v1',
    source: 'pumpstation',
    audience: 'uniimente',
    classification: 'SYNTHETIC',
    authority_created: false,
    financial_authority: false,
    activation_allowed: false,
    external_effects: [],
    version,
    from,
    until,
    metric: 'directly approved gigs in the last seven days',
    completions: clean.length,
    distinct_earners: new Set(clean.map((g) => g.worker)).size,
    funded: funded.length,
    claimed_from_funded: claims.length,
    median_claim_ms: claims.length
      ? (claims[middle] + claims[Math.floor((claims.length - 1) / 2)]) / 2
      : null,
    open_disputes: state.gigs.filter((g) => g.status === 'disputed').length,
    paid_after_review: state.gigs.filter(
      (g) => g.reviewedBy && g.status === 'paid' && within(g.closedAt)
    ).length,
    admissions: events.filter(
      (r) => ['event.checkin', 'event.scan'].includes(r.type) && within(r.time)
    ).length,
    group_payouts: events.filter((r) => r.type === 'group.vote' && r.amount > 0 && within(r.time))
      .length,
  };
}
