// Read-only reconciliation for a seeded, disconnected work / savings / POS drill.
// Store checks its salted snapshot seal. This observer checks the signature chain
// again against a separately retained pin, then rebuilds balances from receipts.
import { createHash } from 'node:crypto';
import { initial } from './domain.mjs';
import { verifyReceipt } from './store.mjs';
import { exchangeHeld } from './exchange.mjs';
import { crewHeld } from './crew.mjs';

const day = 86400000;
const commitment = (r) =>
  createHash('sha256')
    .update(JSON.stringify(r, Object.keys(r).sort()))
    .digest('hex');
const scope = {
  schema: 'pumpstation.synthetic.close.v1',
  classification: 'SYNTHETIC',
  scope: 'Seeded work, crew, savings and checkout',
  activation_allowed: false,
  external_effects: [],
  financial_authority: false,
};
class Exception extends Error {}
function requireThat(ok, code) {
  if (!ok) throw new Exception(code);
}

function audit(db, pin, prior, until) {
  const { state: s, version } = db.read();
  const events = db.receipts();
  requireThat(pin === db.fingerprint && /^[a-f0-9]{64}$/.test(pin), 'ISSUER');
  requireThat(version === events.length && Number.isSafeInteger(until), 'MISSING_EVENTS');
  let previous = null,
    lastTime = 0;
  for (const [i, r] of events.entries()) {
    requireThat(
      verifyReceipt(r, pin) && r.version === i + 1 && (!previous || r.previous === previous),
      'CHAIN'
    );
    requireThat(r.time >= lastTime && r.time < until, 'CLOCK');
    lastTime = r.time;
    previous = commitment(r);
  }
  // The checkpoint must come from the outgoing operator, never from this store.
  if (prior)
    requireThat(
      Number.isSafeInteger(prior.version) &&
        prior.version > 0 &&
        prior.version <= version &&
        commitment(events[prior.version - 1]) === prior.head,
      'DIVERGENCE'
    );

  const seed = initial(Date.UTC(2026, 0, 1));
  const accounts = seed.users;
  const crews = (s.crews ?? []).filter((c) => ['active', 'closed'].includes(c.status));
  const jobs = [...s.gigs, ...crews.flatMap((c) => c.shares)];
  const byId = new Map(jobs.map((g) => [g.id, g]));
  requireThat(jobs.length === byId.size, 'DUPLICATE_WORK');
  const proof = new Set(),
    closed = new Set(),
    funded = new Set(),
    orders = new Set(),
    refunds = new Set();
  let direct = 0,
    mediated = 0,
    crewPaid = 0;
  const credit = (id, n) => {
    requireThat(Object.hasOwn(accounts, id), 'UNKNOWN_ACCOUNT');
    accounts[id].balance += n;
    requireThat(Number.isSafeInteger(accounts[id].balance) && accounts[id].balance >= 0, 'BALANCE');
  };
  for (const r of events) {
    const { amount: n, ref, actor, type } = r;
    const g = byId.get(ref);
    if (['gig.submit', 'crew.submit'].includes(type)) {
      requireThat(
        g && actor === g.worker && g.proof?.trim() && g.submittedAt === r.time && !proof.has(ref),
        'PROOF'
      );
      proof.add(ref);
    }
    if (!n) continue;
    if (type === 'save.deposit' || type === 'save.withdraw') {
      const delta = type === 'save.deposit' ? n : -n;
      credit(actor, -delta);
      accounts[actor].savings += delta;
      requireThat(accounts[actor].savings >= 0, 'SAVINGS');
    } else if (type === 'pos.pay' || type === 'pos.refund') {
      const order = s.requests.find((x) => x.id === ref);
      const pay = type === 'pos.pay';
      requireThat(
        order &&
          n === order.amount &&
          actor === (pay ? order.payer : order.owner) &&
          r.subject === (pay ? order.owner : order.payer) &&
          r.time === (pay ? order.paidAt : order.refundedAt) &&
          (pay ? !orders.has(ref) : orders.has(ref) && !refunds.has(ref)),
        'CHECKOUT'
      );
      (pay ? orders : refunds).add(ref);
      credit(actor, -n);
      credit(r.subject, n);
    } else if (['gig.post', 'gig.fund', 'crew.fund'].includes(type)) {
      const batch = type === 'crew.fund' ? crews.find((c) => c.digest === ref)?.shares : [g];
      requireThat(
        batch?.every((x) => x && x.owner === actor && x.fundedAt === r.time && !funded.has(x.id)) &&
          n === batch.reduce((sum, x) => sum + x.amount, 0),
        'FUNDING'
      );
      credit(actor, -n);
      for (const row of batch) funded.add(row.id);
    } else if (
      [
        'gig.approve',
        'gig.resolve',
        'gig.expire',
        'gig.cancel',
        'crew.pay',
        'crew.resolve',
      ].includes(type)
    ) {
      requireThat(g && n === g.amount && r.time === g.closedAt && !closed.has(ref), 'SETTLEMENT');
      const reviewed = type.endsWith('.resolve');
      const paid = g.status === 'paid';
      const directPayment = type === 'gig.approve' || type === 'crew.pay';
      requireThat(
        reviewed
          ? actor === 'sam' && g.reviewedBy === actor && g.resolution
          : directPayment
            ? actor === g.owner && paid && !g.reason && !g.reviewedBy
            : !paid && [g.owner, g.worker, 'clock'].includes(actor),
        'AUTHORITY'
      );
      requireThat(
        paid
          ? proof.has(ref) && r.subject === g.worker && g.worker !== g.owner
          : g.status === 'refunded' && (!r.subject || r.subject === g.owner),
        'RECIPIENT'
      );
      credit(paid ? g.worker : g.owner, n);
      closed.add(ref);
      if (paid && r.time >= until - 7 * day) {
        if (reviewed) mediated++;
        else if (type === 'crew.pay') crewPaid++;
        else direct++;
      }
    } else throw new Exception('OUT_OF_SCOPE');
  }

  const preheld = new Set(seed.gigs.filter((g) => g.status === 'open').map((g) => g.id));
  for (const g of jobs) {
    requireThat((g.fundedAt !== null) === (preheld.has(g.id) || funded.has(g.id)), 'FUNDING');
    requireThat(['paid', 'refunded'].includes(g.status) === closed.has(g.id), 'SETTLEMENT');
    requireThat(Boolean(g.proof) === proof.has(g.id), 'PROOF');
  }
  for (const q of s.requests)
    requireThat(
      orders.has(q.id) === ['paid', 'refunded'].includes(q.status) &&
        refunds.has(q.id) === (q.status === 'refunded'),
      'CHECKOUT'
    );
  requireThat(
    Object.keys(s.users).length === Object.keys(accounts).length &&
      Object.entries(accounts).every(
        ([id, u]) => s.users[id]?.balance === u.balance && s.users[id].savings === u.savings
      ),
    'BALANCE'
  );
  const held = exchangeHeld(s) + crewHeld(s);
  const sum = (values) => values.reduce((acc, n) => acc + n, 0);
  const funds = sum(Object.values(accounts).map((u) => u.balance + u.savings));
  const other =
    sum(s.groups.map((g) => g.balance)) +
    sum(s.matches.filter((m) => !m.finished).map((m) => m.prize));
  requireThat(!s.assets?.length && s.events.every((e) => !e.passes.length), 'OUT_OF_SCOPE');
  requireThat(s.supply === seed.supply && funds + held + other === seed.supply, 'SUPPLY');
  const pending = jobs.filter((g) => g.status === 'disputed');
  return {
    ...scope,
    status: 'RECONCILED',
    checkpoint: { version, head: previous },
    metrics: {
      seven_days_ending_exclusive: until,
      finality: 'Local signed settlement only',
      direct_approvals: direct,
      crew_approvals: crewPaid,
      mediated_payments: mediated,
      pending_reviews: pending.length,
      overdue_reviews: pending.filter((g) => g.reviewStarted <= until - day).length,
      open_work: jobs.filter((g) => g.status === 'open').length,
      work_holds_cents: held,
      disputed_cents: sum(pending.map((g) => g.amount)),
      checkout_refunds: refunds.size,
      external_revenue: null,
      participant_welfare: null,
    },
    handoff: pending.length
      ? {
          owner: 'Independent reviewer',
          backup: 'Duty supervisor',
          next: 'Keep disputed shares held. Check late evidence and appeals. Escalate after 24 hours.',
        }
      : {
          owner: 'Incoming operator',
          next: 'Compare the retained checkpoint before starting the next shift.',
        },
  };
}

// Containment is limited to withholding the close. No balance mutation, payout
// retry, automatic suspension, case decision or live authorization is possible.
export function closeDay(db, pin, { prior = null, until = Date.now() + 1 } = {}) {
  try {
    return audit(db, pin, prior, until);
  } catch (error) {
    return {
      ...scope,
      status: 'WITHHELD',
      issue: error instanceof Exception ? error.message : 'STORE_OR_STATE',
      metrics: null,
      checkpoint: null,
      handoff: {
        owner: 'Reconciliation lead',
        backup: 'Duty supervisor',
        next: 'Preserve the journal, key and independent checkpoint. Compare an isolated copy, keep appeals open and rerun before release. Never replay payouts.',
      },
    };
  }
}
