import { ASSET, AT, B, E, HEX, I, ID, L, LANG, MONEY, O, Opt, S, T } from './fields.mjs';
import { P, find } from './identity.mjs';
import { settle } from './settle.mjs';
import { apportion, explain, money } from './shared.mjs';
import { DAY, HOUR, digest, id, need, sha } from './util.mjs';

/**
 * The agreement protocol. Every hire, handshake, sale, rental, crew job, machine favor and group purchase
 * is one of these: versioned terms, each party's consent to one exact version, money held under those terms,
 * evidence, an accountable decision, one settlement, and an appeal.
 *
 * Deadlines are exclusive. Before a deadline the disclosed right exists; at or after it, the disclosed
 * consequence applies, whoever's request or background worker arrives first.
 */
const APPEAL = 72 * HOUR;
const CONTEST = 48 * HOUR;
const CASE = 72 * HOUR;
const PARTY = ['hire', 'work', 'sell'];

/** The whole lifecycle as data. The server refuses anything not listed here. */
export const MACHINE = {
  proposed: {
    'agreement.revise': { by: 'any party', to: 'proposed', effect: 'New version. Every earlier consent stops counting.' },
    'agreement.accept': { by: 'any party', to: 'proposed | active', effect: 'Consent to one exact version. When everyone has consented and required money is held, work can start.' },
    'agreement.fund': { by: 'payer', to: 'proposed | active', effect: 'Sets the exact amount aside under these exact terms.' },
    'agreement.decline': { by: 'any party', to: 'closed:declined', effect: 'Anything set aside goes back.' },
  },
  active: {
    'agreement.amend': { by: 'any party', to: 'active', effect: 'Proposes a new version. The current terms keep applying until every party accepts it.' },
    'agreement.accept': { by: 'any party', to: 'active', effect: 'Consent to the proposed amendment. Money is topped up or returned to match.' },
    'agreement.fund': { by: 'payer', to: 'active', effect: 'Sets aside the extra money a proposed change needs.' },
    'agreement.contest_share': { by: 'a payee in a split', to: 'active', effect: 'Holds back only that person\'s share for review.' },
    'agreement.decline': { by: 'any party', to: 'active', effect: 'Drops the proposed amendment.' },
    'agreement.submit': { by: 'performer', to: 'submitted', effect: 'Evidence recorded. Review clock starts. Late evidence is accepted and marked late.' },
    'agreement.cancel': { by: 'any party', to: 'closed:cancelled', effect: 'Before the free date, everything returns. After it, a cancelling payer still pays the agreed late amount.' },
    'agreement.missed': { by: 'payer, at or after the finish time', to: 'missed', effect: 'Starts a 48-hour window to contest. Money stays held.' },
    'agreement.dispute': { by: 'any party', to: 'review', effect: 'Undisputed shares are paid now. The rest stays held for an independent person.' },
  },
  submitted: {
    'agreement.approve': { by: 'payer, before the review deadline', to: 'closed:paid | review', effect: 'Pays each share once. A share a member contested stays held.' },
    'agreement.fix': { by: 'payer, before the review deadline, twice at most', to: 'active', effect: 'Asks for a specific correction and extends the finish time.' },
    'agreement.contest_share': { by: 'a payee in a split', to: 'submitted', effect: 'Holds back only that person\'s share for review.' },
    'agreement.submit': { by: 'performer', to: 'submitted', effect: 'Adds evidence. An approval names the evidence it saw, so it cannot approve something newer.' },
    'agreement.dispute': { by: 'any party', to: 'review', effect: 'Undisputed shares are paid now. The rest stays held.' },
    'timer.agreement.review': { by: 'clock, at the review deadline', to: 'review', effect: 'Money stays held. Nobody is paid or refunded by silence.' },
  },
  missed: {
    'agreement.submit': { by: 'performer', to: 'submitted', effect: 'Late evidence is still evidence.' },
    'agreement.contest': { by: 'performer', to: 'review', effect: 'Money stays held for an independent person.' },
    'timer.agreement.contest': { by: 'clock, 48 hours after the claim', to: 'closed:lapsed', effect: 'Returns the held money to the payer.' },
  },
  review: {
    'agreement.state': { by: 'any party', to: 'review', effect: 'Adds a statement or evidence, on time or late.' },
    'case.take': { by: 'an eligible reviewer', to: 'review', effect: 'Assigns the case for 72 hours. Reading the evidence is logged and shown to the parties.' },
    'case.pass': { by: 'the assigned reviewer', to: 'review', effect: 'Returns the case to the queue.' },
    'case.decide': { by: 'the assigned reviewer', to: 'decided', effect: 'Splits the held amount with a written reason. Nothing moves yet.' },
    'timer.case.stall': { by: 'clock, 72 hours after assignment or opening', to: 'review', effect: 'Reassigns and alerts the operator. Money stays held.' },
  },
  decided: {
    'agreement.settle': { by: 'any party', to: 'decided | closed', effect: 'Accepts the decision. When all sides accept it settles at once.' },
    'agreement.appeal': { by: 'any party, once, before the appeal deadline', to: 'review', effect: 'Goes to a different reviewer whose decision is final here.' },
    'timer.case.final': { by: 'clock, at the appeal deadline or after an appeal decision', to: 'closed:decided', effect: 'Pays and refunds exactly as decided, once.' },
  },
  closed: {},
};

export const migrations = [
  {
    id: 'agreement-001',
    sql: `
CREATE TABLE agreements(id TEXT PRIMARY KEY, kind TEXT NOT NULL, source TEXT NOT NULL DEFAULT '', state TEXT NOT NULL CHECK(state IN ('proposed','active','submitted','missed','review','decided','closed')), outcome TEXT, payer TEXT NOT NULL REFERENCES principals(id), performer TEXT REFERENCES principals(id), version INTEGER NOT NULL, pending INTEGER, asset TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>=0), rail TEXT NOT NULL DEFAULT 'book', due_at INTEGER NOT NULL, submitted_at INTEGER, deadline INTEGER, fixes INTEGER NOT NULL DEFAULT 0, round INTEGER NOT NULL DEFAULT 0, late INTEGER NOT NULL DEFAULT 0, mediated INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, funded_at INTEGER, closed_at INTEGER) STRICT;
CREATE INDEX agreements_payer ON agreements(payer);
CREATE INDEX agreements_performer ON agreements(performer);
CREATE INDEX agreements_source ON agreements(source);
CREATE INDEX agreements_closed ON agreements(closed_at);
CREATE TABLE parties(agreement TEXT NOT NULL REFERENCES agreements(id), who TEXT NOT NULL REFERENCES principals(id), role TEXT NOT NULL CHECK(role IN ('payer','performer','payee','sponsor','watcher')), PRIMARY KEY(agreement,who)) STRICT, WITHOUT ROWID;
CREATE INDEX parties_who ON parties(who);
CREATE TABLE versions(agreement TEXT NOT NULL REFERENCES agreements(id), n INTEGER NOT NULL, terms TEXT NOT NULL, digest TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(agreement,n)) STRICT, WITHOUT ROWID;
CREATE TABLE consents(agreement TEXT NOT NULL, n INTEGER NOT NULL, who TEXT NOT NULL, person TEXT NOT NULL, digest TEXT NOT NULL, basis TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(agreement,n,who)) STRICT, WITHOUT ROWID;
CREATE TABLE evidence(id TEXT PRIMARY KEY, agreement TEXT NOT NULL REFERENCES agreements(id), by TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('proof','fix','statement')), type TEXT NOT NULL, text TEXT NOT NULL, blob TEXT, late INTEGER NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE INDEX evidence_agreement ON evidence(agreement,at);
CREATE TABLE blobs(id TEXT PRIMARY KEY, owner TEXT NOT NULL, ref TEXT NOT NULL, mime TEXT NOT NULL, sha TEXT NOT NULL, bytes BLOB NOT NULL, at INTEGER NOT NULL, delete_after INTEGER NOT NULL) STRICT;
CREATE TABLE contests(agreement TEXT NOT NULL, who TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(agreement,who)) STRICT, WITHOUT ROWID;
CREATE TABLE cases(id TEXT PRIMARY KEY, agreement TEXT NOT NULL REFERENCES agreements(id), round INTEGER NOT NULL, opened_by TEXT NOT NULL, reason TEXT NOT NULL, held INTEGER NOT NULL, reviewer TEXT, taken_at INTEGER, stalls INTEGER NOT NULL DEFAULT 0, awards TEXT, explanation TEXT, decided_at INTEGER, final_at INTEGER, opened_at INTEGER NOT NULL, UNIQUE(agreement,round)) STRICT;
CREATE TABLE case_reviewers(agreement TEXT NOT NULL, reviewer TEXT NOT NULL, why TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(agreement,reviewer)) STRICT, WITHOUT ROWID;
CREATE TABLE settled_by(agreement TEXT NOT NULL, round INTEGER NOT NULL, who TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(agreement,round,who)) STRICT, WITHOUT ROWID;
`,
  },
];

export const TERMS = {
  kind: Opt(S(2, 24, { pattern: /^[a-z][a-z-]+$/ }), 'deal'),
  title: S(3, 100),
  scope: T(3, 1200),
  doneWhen: T(3, 500),
  evidence: Opt(E('note', 'photo', 'both', 'code', 'telemetry'), 'note'),
  lang: Opt(LANG, 'en'),
  /** An optional translation a person can read. The governing language decides. */
  other: Opt(O({ title: S(3, 100), scope: T(3, 1200), doneWhen: T(3, 500), machine: Opt(B, false) })),
  asset: Opt(ASSET, 'USD'),
  amount: I(0, 100_000_000_00),
  deposit: Opt(I(0, 100_000_000_00), 0),
  fee: Opt(I(0, 0), 0),
  funding: Opt(E('reserved', 'unfunded', 'none'), 'reserved'),
  startAt: Opt(AT),
  dueAt: AT,
  reviewHours: Opt(I(1, 168), 24),
  cancelFreeUntil: Opt(AT),
  lateCancelPay: Opt(I(0), 0),
  area: Opt(S(0, 80), ''),
  remote: Opt(B, false),
  tools: Opt(L(S(1, 60), 12), []),
  /** What the worker may spend. Shown as an estimate, never subtracted from the contract. */
  costs: Opt(L(O({ label: S(1, 60), amount: MONEY }), 8), []),
};

/** Turn checked input plus named parties into the canonical object everyone consents to. */
export function terms(ctx, f, { payer, payees, performer }) {
  need(payees.every((p) => p.who !== payer), 'SAME_PARTY', 'The payer and the person paid must be different.', 'Quien paga y quien cobra deben ser distintos.', { status: 400 });
  need(new Set(payees.map((p) => p.who)).size === payees.length, 'INPUT', 'Each person can appear once in a split.', 'Cada persona puede aparecer una vez en el reparto.', { status: 400 });
  need(payees.reduce((a, p) => a + p.amount, 0) === f.amount, 'SPLIT', 'The shares must add up to the total exactly.', 'Las partes deben sumar exactamente el total.', { status: 400 });
  need(f.funding === 'none' ? f.amount === 0 : f.amount > 0, 'INPUT', 'Say the amount, or mark the agreement as having no money.', 'Indica el monto o marca que el acuerdo no incluye dinero.', { status: 400 });
  need(f.lateCancelPay <= f.amount && f.deposit <= f.amount, 'INPUT', 'A cancellation amount or deposit cannot exceed the total.', 'El pago por cancelación o el depósito no puede superar el total.', { status: 400 });
  need(f.dueAt > ctx.now && (!f.startAt || f.startAt < f.dueAt) && (!f.cancelFreeUntil || f.cancelFreeUntil <= f.dueAt), 'INPUT', 'Check the times. The finish must be in the future and after the start.', 'Revisa las horas. El final debe ser futuro y posterior al inicio.', { status: 400 });
  need(f.asset !== 'PLAY', 'NOT_ALLOWED', 'Play chips cannot be used in an agreement.', 'Las fichas de juego no se pueden usar en un acuerdo.', { status: 400 });
  return { v: 'ps.terms.v1', ...f, payer, performer: performer ?? payees[0]?.who ?? null, payees };
}
export const termsDigest = (t) => digest('ps.terms.v1', t);

const LABEL = { proposed: ['proposed', 'propuesto'], active: ['under way', 'en curso'], submitted: ['waiting for approval', 'esperando aprobación'], missed: ['marked missed', 'marcado como incumplido'], review: ['with an independent reviewer', 'con una persona revisora independiente'], decided: ['decided, appeal open', 'decidido, se puede apelar'], closed: ['closed', 'cerrado'] };

export const A = {
  get: (db, a) => db.get('SELECT * FROM agreements WHERE id=?', a),
  terms: (db, a, n) => JSON.parse(db.val('SELECT terms FROM versions WHERE agreement=? AND n=?', a.id, n ?? a.version)),
  version: (db, a, n) => db.get('SELECT * FROM versions WHERE agreement=? AND n=?', a.id, n ?? a.version),
  parties: (db, a) => db.all('SELECT who,role FROM parties WHERE agreement=?', a.id),
  left: (db, a) => settle.left(db, a.id),

  /** Load for a command: apply anything already due, then check this step exists from this state. */
  step(ctx, aid, { roles } = {}) {
    ctx.settleDue(aid);
    const a = A.get(ctx.db, aid);
    const mine = a && ctx.db.get('SELECT role FROM parties WHERE agreement=? AND who=?', aid, ctx.actor);
    need(mine, 'NOT_FOUND', 'That agreement does not exist, or you are not part of it.', 'Ese acuerdo no existe o no eres parte de él.', { status: 404 });
    ctx.emit({ agreement: aid });
    if (!MACHINE[a.state][ctx.name])
      ctx.fail('STATE', `This agreement is ${LABEL[a.state][0]}, so that step is no longer open.`, `Este acuerdo está ${LABEL[a.state][1]}; ese paso ya no está disponible.`, { commit: true, detail: { state: a.state } });
    if (roles) need(roles.includes(mine.role), 'NOT_ALLOWED', 'That step belongs to the other side.', 'Ese paso le corresponde a la otra parte.', { status: 403 });
    return { ...a, role: mine.role };
  },
  tell(ctx, a, kind, en, es, except = ctx.actor) {
    for (const { who, role } of A.parties(ctx.db, a)) if (role !== 'watcher' && who !== except) for (const h of P.humans(ctx.db, who)) if (h !== ctx.person) ctx.notify(h, a.id, kind, en, es);
    ctx.touch(...A.parties(ctx.db, a).flatMap((p) => P.humans(ctx.db, p.who)));
  },
  set(ctx, a, patch) {
    const keys = Object.keys(patch);
    ctx.db.run(`UPDATE agreements SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`, ...keys.map((k) => patch[k]), a.id);
    Object.assign(a, patch);
    if (patch.state) ctx.emit({ state: patch.state, ...(patch.outcome && { outcome: patch.outcome }) });
  },
  addVersion(ctx, a, t) {
    const n = (ctx.db.val('SELECT MAX(n) FROM versions WHERE agreement=?', a.id) ?? 0) + 1;
    ctx.db.run('INSERT INTO versions VALUES(?,?,?,?,?,?)', a.id, n, JSON.stringify(t), termsDigest(t), ctx.actor, ctx.now);
    return n;
  },
  consent(ctx, a, n, who, basis = 'direct', person = ctx.person) {
    ctx.db.run('INSERT INTO consents VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING', a.id, n, who, person, A.version(ctx.db, a, n).digest, basis, ctx.now);
  },
  signers: (t) => [...new Set([t.payer, t.performer, ...t.payees.map((p) => p.who), ...(t.sponsor ? [t.sponsor] : [])].filter(Boolean))],

  /**
   * Create an agreement. `consents` lists parties whose agreement to exactly these terms is already on
   * record, for example a poster who published an offer with these terms.
   */
  create(ctx, { kind, t, source = '', consents = [], rail = 'book' }) {
    const a = { id: id('ag'), kind, source, state: 'proposed', payer: t.payer, performer: t.performer, version: 1, asset: t.asset, amount: t.amount, due_at: t.dueAt, rail };
    ctx.db.run("INSERT INTO agreements(id,kind,source,state,payer,performer,version,asset,amount,rail,due_at,created_at) VALUES(?,?,?,'proposed',?,?,1,?,?,?,?,?)", a.id, kind, source, t.payer, t.performer, t.asset, t.amount, rail, t.dueAt, ctx.now);
    A.syncParties(ctx, a, t);
    A.addVersion(ctx, a, t);
    for (const c of consents) A.consent(ctx, a, 1, c.who, c.basis, c.person);
    ctx.emit({ agreement: a.id, terms: termsDigest(t) });
    return A.get(ctx.db, a.id);
  },
  syncParties(ctx, a, t) {
    const add = (who, role) => who && ctx.db.run('INSERT INTO parties VALUES(?,?,?) ON CONFLICT DO UPDATE SET role=CASE WHEN role=\'watcher\' THEN excluded.role ELSE role END', a.id, who, role);
    add(t.payer, 'payer');
    add(t.performer, 'performer');
    if (t.sponsor) add(t.sponsor, 'sponsor');
    for (const p of t.payees) add(p.who, 'payee');
  },
  allConsented(db, a, n) {
    const have = db.all('SELECT who FROM consents WHERE agreement=? AND n=?', a.id, n).map((r) => r.who);
    return A.signers(A.terms(db, a, n)).every((w) => have.includes(w));
  },
  /** Start work once every party consented and, where the terms require it, the money is really held. */
  activate(ctx, a) {
    const t = A.terms(ctx.db, a);
    if (!A.allConsented(ctx.db, a, a.version)) return false;
    if (t.funding === 'reserved' && settle.left(ctx.db, a.id) !== t.amount) return false;
    A.set(ctx, a, { state: 'active', funded_at: t.funding === 'reserved' ? ctx.now : null });
    ctx.timer(a.id, 'agreement.due', t.dueAt);
    A.tell(ctx, a, 'agreement', `Everyone agreed: ${t.title}.${t.funding === 'reserved' ? ` ${money(t.amount, t.asset)} is set aside.` : ''}`, `Todos aceptaron: ${t.title}.${t.funding === 'reserved' ? ` ${money(t.amount, t.asset, 'es')} apartados.` : ''}`, null);
    ctx.hook('agreement.active', a, t);
    return true;
  },
  /** Switch to an amendment only when everyone consented to it and any added money is already held. */
  amended(ctx, a, n) {
    if (!A.allConsented(ctx.db, a, n)) {
      A.tell(ctx, a, 'agreement', `${P.card(ctx.db, ctx.actor).name} accepted the change.`, `${P.card(ctx.db, ctx.actor).name} aceptó el cambio.`);
      return { agreement: a.id, waiting: 'consent' };
    }
    const was = A.terms(ctx.db, a);
    const t = A.terms(ctx.db, a, n);
    if (t.funding === 'reserved') {
      const delta = t.amount - settle.left(ctx.db, a.id);
      if (delta > 0) {
        ctx.notify(P.humans(ctx.db, a.payer)[0], a.id, 'agreement', `Set aside ${money(delta, t.asset)} more to start the new terms.`, `Aparta ${money(delta, t.asset, 'es')} más para que apliquen los nuevos términos.`);
        return { agreement: a.id, waiting: 'funds', needsFunds: delta };
      }
      if (delta < 0) settle.refund(ctx, a.id, `amend${n}`, -delta);
    }
    A.set(ctx, a, { version: n, pending: null, amount: t.amount, due_at: t.dueAt });
    A.syncParties(ctx, a, t);
    ctx.timer(a.id, 'agreement.due', t.dueAt);
    A.tell(ctx, a, 'agreement', 'Everyone accepted the change. The new terms apply now.', 'Todos aceptaron el cambio. Los nuevos términos ya aplican.', null);
    ctx.hook('agreement.amended', a, t, was);
    return { agreement: a.id, version: n };
  },
  evidence(ctx, a, { kind, type = 'note', text, blob = null, late = false }) {
    const e = id('ev');
    if (blob) need(ctx.db.get('SELECT 1 FROM blobs WHERE id=? AND owner=?', blob, ctx.actor), 'NOT_FOUND', 'That photo was not found.', 'No se encontró esa foto.', { status: 404 });
    ctx.db.run('INSERT INTO evidence VALUES(?,?,?,?,?,?,?,?,?)', e, a.id, ctx.actor, kind, type, text, blob, late ? 1 : 0, ctx.now);
    ctx.emit({ evidence: e });
    return e;
  },
  latestProof: (db, a) => db.val("SELECT id FROM evidence WHERE agreement=? AND kind='proof' ORDER BY at DESC,rowid DESC LIMIT 1", a.id),

  /** Pay part of what is held to the people the terms name, in their agreed proportions. */
  pay(ctx, a, awards, key) {
    for (const [i, w] of awards.entries()) if (w.amount) settle.release(ctx, { source: a.id, to: w.who, amount: w.amount, kind: w.kind ?? 'pay', key: `${key}:${i}:${w.who}` });
  },
  close(ctx, a, outcome, { paid = [] } = {}) {
    ctx.untimer(a.id);
    A.set(ctx, a, { state: 'closed', outcome, closed_at: ctx.now, deadline: null });
    ctx.hook('agreement.closed', a, A.terms(ctx.db, a), { outcome, paid });
  },
  openCase(ctx, a, by, reason) {
    ctx.untimer(a.id);
    const round = a.round + 1;
    const c = id('cs');
    const held = settle.left(ctx.db, a.id);
    ctx.db.run('INSERT INTO cases(id,agreement,round,opened_by,reason,held,opened_at) VALUES(?,?,?,?,?,?,?)', c, a.id, round, by, reason, held, ctx.now);
    A.set(ctx, a, { state: 'review', round, mediated: 1, deadline: ctx.now + CASE });
    ctx.timer(a.id, 'case.stall', ctx.now + CASE);
    ctx.emit({ case: c });
    A.tell(ctx, a, 'case', `${money(held, a.asset)} stays set aside while an independent person decides. Add anything they should know.`, `${money(held, a.asset, 'es')} sigue apartado mientras decide una persona independiente. Agrega lo que deba saber.`, null);
    for (const r of ctx.db.all("SELECT person FROM roles WHERE role='reviewer' AND revoked_at IS NULL")) ctx.touch(r.person);
    return c;
  },
  /** A reviewer must be a stranger to every person on every side, and new to this agreement. */
  conflict(db, a, reviewer) {
    const people = A.parties(db, a).flatMap((p) => P.humans(db, p.who));
    if (people.includes(reviewer)) return 'party';
    for (const p of new Set(people)) {
      if (db.get('SELECT 1 FROM members x JOIN members y ON x.org=y.org WHERE x.person=? AND y.person=?', p, reviewer)) return 'shared organization';
      if (db.get('SELECT 1 FROM recovery_contacts WHERE removed_at IS NULL AND ((person=? AND contact=?) OR (person=? AND contact=?))', p, reviewer, reviewer, p)) return 'trusted contact';
      if (db.get('SELECT 1 FROM parties x JOIN parties y ON x.agreement=y.agreement WHERE x.who=? AND y.who=? LIMIT 1', p, reviewer)) return 'past dealings';
    }
    if (db.get('SELECT 1 FROM case_reviewers WHERE agreement=? AND reviewer=?', a.id, reviewer)) return 'already heard it';
    return null;
  },
  finish(ctx, a) {
    const c = ctx.db.get('SELECT * FROM cases WHERE agreement=? AND round=?', a.id, a.round);
    const awards = JSON.parse(c.awards);
    A.pay(ctx, a, awards, `case${a.round}`);
    const left = settle.left(ctx.db, a.id);
    if (left) settle.refund(ctx, a.id, `case${a.round}:refund`, left);
    A.close(ctx, a, 'decided', { paid: awards });
    A.tell(ctx, a, 'settled', 'The decision is final here and the money has moved as written.', 'La decisión es definitiva aquí y el dinero se movió como se indicó.', null);
  },
};

/** Parties see everything about their own agreement. A reviewer sees what the case needs, and it is logged. */
export function readAgreement(ctx, a, { reviewer = false } = {}) {
  const { db } = ctx;
  const t = A.terms(db, a);
  const names = Object.fromEntries(A.parties(db, a).map((p) => [p.who, P.card(db, p.who)?.name]));
  if (!ctx.viewing && reviewer) for (const p of A.parties(db, a)) for (const h of P.humans(db, p.who)) db.run('INSERT INTO access_log(subject,reader,what,ref,at) VALUES(?,?,?,?,?)', h, ctx.person, 'case evidence', a.id, ctx.now);
  const pend = a.pending && A.version(db, a, a.pending);
  const cases = db.all('SELECT * FROM cases WHERE agreement=? ORDER BY round', a.id);
  return {
    ...a,
    terms: t,
    digest: A.version(db, a).digest,
    names,
    parties: A.parties(db, a).map((p) => ({ ...p, card: P.card(db, p.who) })),
    consents: db.all('SELECT n,who,person,digest,basis,at FROM consents WHERE agreement=? ORDER BY n,at', a.id),
    amendment: pend && { n: a.pending, terms: JSON.parse(pend.terms), digest: pend.digest, by: pend.by },
    held: settle.left(db, a.id),
    evidence: db.all('SELECT * FROM evidence WHERE agreement=? ORDER BY at,rowid', a.id).map((e) => ({ ...e, byName: names[e.by] ?? '—' })),
    contests: db.all('SELECT who,reason,at FROM contests WHERE agreement=?', a.id),
    cases: cases.map((c) => ({ ...c, awards: c.awards && JSON.parse(c.awards), reviewer: c.reviewer ? 'assigned' : null })),
    accepted: db.all('SELECT who FROM settled_by WHERE agreement=? AND round=?', a.id, a.round).map((r) => r.who),
    obligations: db.all('SELECT id,kind,payee,asset,amount,rail,state,settled_at FROM obligations WHERE source=? ORDER BY created_at,rowid', a.id),
    role: db.val('SELECT role FROM parties WHERE agreement=? AND who=?', a.id, ctx.actor) ?? null,
    steps: Object.keys(MACHINE[a.state]).filter((k) => !k.startsWith('timer.')),
  };
}

const AG = { agreement: ID };
const PROOF = { note: Opt(T(0, 2000), ''), blob: Opt(ID), type: Opt(E('note', 'photo', 'code', 'checkin', 'telemetry'), 'note') };
export default {
  name: 'agreement',
  migrations,
  machines: { agreement: MACHINE },
  timers: {
    'agreement.review'(ctx, ref) {
      const a = A.get(ctx.db, ref);
      if (a?.state === 'submitted') A.openCase(ctx, a, 'clock', 'The review time ended with no answer.');
    },
    'agreement.due'(ctx, ref) {
      const a = A.get(ctx.db, ref);
      if (a?.state !== 'active') return;
      A.set(ctx, a, { late: 1 });
      A.tell(ctx, a, 'agreement', 'The finish time passed. Late proof is still accepted. Nothing has been paid or returned.', 'Pasó la hora de terminar. Todavía se acepta la prueba. Nada se ha pagado ni devuelto.', null);
    },
    'agreement.contest'(ctx, ref) {
      const a = A.get(ctx.db, ref);
      if (a?.state !== 'missed') return;
      settle.refund(ctx, a.id, 'lapsed');
      A.close(ctx, a, 'lapsed');
      A.tell(ctx, a, 'agreement', 'No proof was sent and nobody objected in 48 hours. The money went back to the payer.', 'No se envió prueba y nadie objetó en 48 horas. El dinero volvió a quien pagaba.', null);
    },
    'case.stall'(ctx, ref) {
      const a = A.get(ctx.db, ref);
      if (a?.state !== 'review') return;
      const c = ctx.db.get('SELECT * FROM cases WHERE agreement=? AND round=?', ref, a.round);
      if (c.reviewer) ctx.db.run("INSERT INTO case_reviewers VALUES(?,?,'stalled',?) ON CONFLICT DO NOTHING", ref, c.reviewer, ctx.now);
      ctx.db.run('UPDATE cases SET reviewer=NULL,taken_at=NULL,stalls=stalls+1 WHERE id=?', c.id);
      A.set(ctx, a, { deadline: ctx.now + CASE });
      ctx.timer(ref, 'case.stall', ctx.now + CASE);
      A.tell(ctx, a, 'case', 'This is taking longer than it should. The money is still set aside, and an operator has been alerted.', 'Esto está tardando más de lo debido. El dinero sigue apartado y se avisó a un operador.', null);
      for (const o of ctx.db.all("SELECT person FROM roles WHERE role='operator' AND revoked_at IS NULL")) ctx.notify(o.person, ref, 'ops', `A dispute has waited ${c.stalls + 1} review periods. Find a reviewer.`, `Una disputa ha esperado ${c.stalls + 1} períodos. Busca a alguien que la revise.`);
    },
    'case.final'(ctx, ref) {
      const a = A.get(ctx.db, ref);
      if (a?.state === 'decided') A.finish(ctx, a);
    },
  },
  commands: {
    /**
     * Offer a deal straight to someone you know or have worked with. `again` ties it to an earlier
     * agreement, which is how repeat work is counted without anyone writing a review.
     */
    'agreement.propose': {
      scope: 'work',
      org: PARTY,
      agents: 'propose',
      fields: { to: S(3, 64), i: E('pay', 'do'), terms: O(TERMS), again: Opt(ID), fund: Opt(B, false) },
      run(ctx, f) {
        const other = find(ctx, f.to);
        need(other.id !== ctx.actor, 'SAME_PARTY', 'Choose someone other than yourself.', 'Elige a alguien que no seas tú.', { status: 400 });
        need(!ctx.hook('contact.blocked', ctx.actor, other.id).some(Boolean), 'NOT_ALLOWED', 'You cannot send this person a deal.', 'No puedes enviarle un trato a esta persona.', { status: 403 });
        if (f.again) need(ctx.db.val('SELECT COUNT(*) FROM parties WHERE agreement=? AND who IN (?,?)', f.again, ctx.actor, other.id) === 2, 'NOT_FOUND', 'You two did not share that agreement.', 'Ustedes no compartieron ese acuerdo.', { status: 404 });
        const [payer, performer] = f.i === 'pay' ? [ctx.actor, other.id] : [other.id, ctx.actor];
        const t = terms(ctx, f.terms, { payer, performer, payees: [{ who: performer, amount: f.terms.amount }] });
        const a = A.create(ctx, { kind: f.terms.kind, t, source: f.again ?? '', consents: [{ who: ctx.actor, basis: 'direct', person: ctx.person }] });
        if (f.fund && payer === ctx.actor && t.funding === 'reserved') {
          ctx.hook('money.commit', ctx.actor, t.asset, t.amount);
          settle.reserve(ctx, { source: a.id, payer, asset: t.asset, amount: t.amount });
        }
        A.tell(ctx, a, 'agreement', `${P.card(ctx.db, ctx.actor).name} sent you a deal: ${t.title}.`, `${P.card(ctx.db, ctx.actor).name} te envió un trato: ${t.title}.`);
        return { agreement: a.id, digest: termsDigest(t) };
      },
    },
    /** Replace the proposed terms. The base digest proves the editor saw the version they are replacing. */
    'agreement.revise': {
      scope: 'work',
      org: PARTY,
      fields: { ...AG, base: HEX, terms: O(TERMS) },
      run(ctx, f) {
        const a = A.step(ctx, f.agreement);
        need(A.version(ctx.db, a).digest === f.base, 'STALE', 'The other side changed the terms while you were editing. Look at the new version first.', 'La otra parte cambió los términos mientras editabas. Mira primero la nueva versión.');
        const was = A.terms(ctx.db, a);
        const payees = was.payees.length > 1 ? was.payees.map((p, i, all) => ({ who: p.who, amount: apportion(f.terms.amount, all.map((x) => x.amount))[i] })) : was.payees.map((p) => ({ who: p.who, amount: f.terms.amount }));
        const t = terms(ctx, f.terms, { payer: was.payer, performer: was.performer, payees });
        const n = A.addVersion(ctx, a, { ...t, ...(was.sponsor && { sponsor: was.sponsor }) });
        A.set(ctx, a, { version: n, asset: t.asset, amount: t.amount, due_at: t.dueAt });
        A.consent(ctx, a, n, ctx.actor);
        A.tell(ctx, a, 'agreement', 'The terms changed. Read the new version before you accept.', 'Cambiaron los términos. Lee la nueva versión antes de aceptar.');
        return { agreement: a.id, version: n, digest: termsDigest(A.terms(ctx.db, a)) };
      },
    },
    /** `fund` is the payer's separate, explicit choice to set the money aside in the same step. */
    'agreement.accept': {
      scope: 'money',
      org: PARTY,
      fields: { ...AG, digest: HEX, fund: Opt(B, false) },
      run(ctx, f) {
        const a = A.step(ctx, f.agreement);
        const n = a.state === 'active' ? a.pending : a.version;
        need(n, 'STATE', 'There is no change waiting for you.', 'No hay ningún cambio pendiente.');
        const v = A.version(ctx.db, a, n);
        need(v.digest === f.digest, 'STALE', 'These are not the latest terms. Read the new version before you accept.', 'Estos no son los últimos términos. Lee la nueva versión antes de aceptar.');
        const t = JSON.parse(v.terms);
        need(A.signers(t).includes(ctx.actor), 'NOT_ALLOWED', 'You are not one of the people who must agree.', 'No eres una de las personas que deben aceptar.', { status: 403 });
        need(t.dueAt > ctx.now, 'LATE', 'The finish time already passed. Propose a new time.', 'La hora de terminar ya pasó. Propón una nueva.');
        A.consent(ctx, a, n, ctx.actor);
        if (a.state === 'active') return A.amended(ctx, a, n);
        if (f.fund) {
          need(ctx.actor === a.payer && t.funding === 'reserved', 'NOT_ALLOWED', 'Only the payer sets the money aside.', 'Solo quien paga aparta el dinero.', { status: 403 });
          ctx.hook('money.commit', ctx.actor, t.asset, t.amount);
          settle.reserve(ctx, { source: a.id, payer: a.payer, asset: t.asset, amount: t.amount, name: a.rail });
        }
        const started = A.activate(ctx, a);
        if (!started) A.tell(ctx, a, 'agreement', `${P.card(ctx.db, ctx.actor).name} accepted.`, `${P.card(ctx.db, ctx.actor).name} aceptó.`);
        return { agreement: a.id, version: n, active: started, funded: settle.left(ctx.db, a.id) === t.amount && t.funding === 'reserved' };
      },
    },
    /** For a payer who accepted first and sets the money aside later. */
    'agreement.fund': {
      scope: 'money',
      org: 'hire',
      fields: { ...AG, digest: HEX },
      run(ctx, f) {
        ctx.settleDue(f.agreement);
        const a = A.get(ctx.db, f.agreement);
        need(a?.payer === ctx.actor && ['proposed', 'active'].includes(a.state), 'NOT_FOUND', 'There is nothing here for you to fund.', 'No hay nada que financiar aquí.', { status: 404 });
        const n = a.state === 'active' ? a.pending : a.version;
        const v = n && A.version(ctx.db, a, n);
        need(v?.digest === f.digest, 'STALE', 'These are not the latest terms. Nothing was set aside.', 'Estos no son los últimos términos. No se apartó nada.');
        const t = JSON.parse(v.terms);
        need(t.funding === 'reserved', 'NOT_ALLOWED', 'These terms do not set money aside.', 'Estos términos no apartan dinero.');
        const left = settle.left(ctx.db, a.id);
        const delta = t.amount - left;
        need(delta > 0, 'ALREADY_HELD', 'The money is already set aside.', 'El dinero ya está apartado.');
        ctx.hook('money.commit', ctx.actor, t.asset, delta);
        ctx.emit({ agreement: a.id });
        if (a.state === 'active') {
          settle.top(ctx, { source: a.id, amount: delta });
          ctx.db.run("INSERT INTO consents VALUES(?,?,?,?,?,'fund',?) ON CONFLICT DO UPDATE SET basis='fund'", a.id, n, a.payer, ctx.person, v.digest, ctx.now);
          return { funded: true, ...A.amended(ctx, a, n) };
        }
        A.consent(ctx, a, n, ctx.actor);
        settle.reserve(ctx, { source: a.id, payer: a.payer, asset: t.asset, amount: t.amount, name: a.rail });
        return { agreement: a.id, active: A.activate(ctx, a), funded: true };
      },
    },
    'agreement.decline': {
      scope: 'exit',
      safe: true,
      org: PARTY,
      fields: { ...AG, why: Opt(S(0, 200), '') },
      run(ctx, f) {
        const a = A.step(ctx, f.agreement);
        if (a.state === 'active') {
          need(a.pending, 'STATE', 'There is no change waiting.', 'No hay ningún cambio pendiente.');
          const over = settle.left(ctx.db, a.id) - a.amount;
          if (over > 0) settle.refund(ctx, a.id, `declined${a.pending}`, over);
          A.set(ctx, a, { pending: null });
          A.tell(ctx, a, 'agreement', 'The change was declined. The current terms still apply.', 'Se rechazó el cambio. Siguen vigentes los términos actuales.');
          return { agreement: a.id };
        }
        if (!ctx.hook('agreement.reopen', a, A.terms(ctx.db, a), 'performer').some(Boolean)) settle.refund(ctx, a.id, 'declined');
        A.close(ctx, a, 'declined');
        A.tell(ctx, a, 'agreement', 'The deal was declined. No money moved.', 'Se rechazó el trato. No se movió dinero.');
        return { agreement: a.id };
      },
    },
    /** A message changes nothing. Changing live terms takes this, and everyone's consent. */
    'agreement.amend': {
      scope: 'work',
      org: PARTY,
      fields: { ...AG, base: HEX, terms: O(TERMS), payees: Opt(L(O({ who: ID, amount: I(0) }), 30, 1)) },
      run(ctx, f) {
        const a = A.step(ctx, f.agreement);
        need(A.version(ctx.db, a).digest === f.base, 'STALE', 'The terms changed since you opened this.', 'Los términos cambiaron desde que abriste esto.');
        const was = A.terms(ctx.db, a);
        need(f.terms.funding === was.funding && f.terms.asset === was.asset, 'NOT_ALLOWED', 'Money already set aside keeps its currency and protection. Close this and make a new deal instead.', 'El dinero apartado conserva su moneda y protección. Cierra este trato y haz uno nuevo.');
        const payees = f.payees ?? (was.payees.length > 1 ? apportion(f.terms.amount, was.payees.map((p) => p.amount)).map((amount, i) => ({ who: was.payees[i].who, amount })) : [{ who: was.payees[0].who, amount: f.terms.amount }]);
        const over = a.pending ? settle.left(ctx.db, a.id) - a.amount : 0;
        if (over > 0) settle.refund(ctx, a.id, `replaced${a.pending}`, over);
        const n = A.addVersion(ctx, a, { ...terms(ctx, f.terms, { payer: was.payer, performer: was.performer, payees }), ...(was.sponsor && { sponsor: was.sponsor }) });
        A.set(ctx, a, { pending: n });
        A.consent(ctx, a, n, ctx.actor);
        A.tell(ctx, a, 'agreement', 'Someone proposed a change. The current terms apply until everyone accepts.', 'Alguien propuso un cambio. Los términos actuales aplican hasta que todos acepten.');
        return { agreement: a.id, version: n, digest: A.version(ctx.db, a, n).digest, needsFunds: Math.max(0, f.terms.amount - a.amount) };
      },
    },
    'evidence.photo': {
      scope: 'work',
      org: PARTY,
      fields: { ...AG, mime: E('image/jpeg', 'image/png', 'image/webp'), data: S(16, 700_000, { pattern: /^[A-Za-z0-9+/]+=*$/ }) },
      run(ctx, f) {
        const a = A.get(ctx.db, f.agreement);
        need(a && ctx.db.get('SELECT 1 FROM parties WHERE agreement=? AND who=?', a.id, ctx.actor), 'NOT_FOUND', 'That agreement was not found.', 'No se encontró ese acuerdo.', { status: 404 });
        const bytes = Buffer.from(f.data, 'base64');
        const magic = { 'image/jpeg': [0xff, 0xd8, 0xff], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/webp': [0x52, 0x49, 0x46, 0x46] }[f.mime];
        need(magic.every((b, i) => bytes[i] === b), 'INPUT', 'That file is not the kind of image it says it is.', 'Ese archivo no es el tipo de imagen que dice ser.', { status: 400 });
        need(ctx.db.val('SELECT COUNT(*) FROM blobs WHERE ref=? AND owner=?', a.id, ctx.actor) < 6, 'LIMIT', 'You can add up to six photos.', 'Puedes agregar hasta seis fotos.');
        const b = id('bl');
        ctx.db.run('INSERT INTO blobs VALUES(?,?,?,?,?,?,?,?)', b, ctx.actor, a.id, f.mime, sha(bytes), bytes, ctx.now, ctx.now + 180 * DAY);
        return { blob: b };
      },
    },
    'agreement.submit': {
      scope: 'work',
      org: 'work',
      agents: 'perform',
      fields: { ...AG, ...PROOF },
      run(ctx, f) {
        const a = A.step(ctx, f.agreement, { roles: ['performer'] });
        const t = A.terms(ctx.db, a);
        need(f.note.length >= 3 || f.blob, 'INPUT', 'Add a short note or a photo of what you did.', 'Agrega una nota breve o una foto de lo que hiciste.', { status: 400 });
        need(t.evidence !== 'photo' || f.blob || ctx.db.get("SELECT 1 FROM evidence WHERE agreement=? AND blob IS NOT NULL AND kind='proof'", a.id), 'INPUT', 'This agreement asks for a photo.', 'Este acuerdo pide una foto.', { status: 400 });
        const late = ctx.now >= t.dueAt;
        const e = A.evidence(ctx, a, { kind: 'proof', type: f.blob ? 'photo' : f.type, text: f.note, blob: f.blob, late });
        const deadline = a.state === 'submitted' ? a.deadline : ctx.now + t.reviewHours * HOUR;
        A.set(ctx, a, { state: 'submitted', submitted_at: a.submitted_at ?? ctx.now, deadline, late: late ? 1 : a.late });
        ctx.untimer(a.id);
        ctx.timer(a.id, 'agreement.review', deadline);
        A.tell(ctx, a, 'agreement', `Proof is in for ${t.title}. Answer before the review time ends.`, `Llegó la prueba de ${t.title}. Responde antes de que termine el plazo.`);
        ctx.hook('agreement.submitted', a, t, e);
        return { agreement: a.id, evidence: e, reviewBefore: deadline, late };
      },
    },
    'agreement.fix': {
      scope: 'work',
      org: 'hire',
      fields: { ...AG, what: T(5, 500), hours: Opt(I(1, 168), 24) },
      run(ctx, f) {
        const a = A.step(ctx, f.agreement, { roles: ['payer'] });
        need(a.fixes < 2, 'LIMIT', 'You already asked for two corrections. Approve it, or ask an independent person to decide.', 'Ya pediste dos correcciones. Apruébalo o pide que decida una persona independiente.');
        A.evidence(ctx, a, { kind: 'fix', text: f.what });
        ctx.untimer(a.id);
        const due = Math.max(a.due_at, ctx.now + f.hours * HOUR);
        A.set(ctx, a, { state: 'active', fixes: a.fixes + 1, due_at: due, deadline: null });
        ctx.timer(a.id, 'agreement.due', due);
        A.tell(ctx, a, 'agreement', `A correction was asked for: ${f.what.slice(0, 120)}`, `Pidieron una corrección: ${f.what.slice(0, 120)}`);
        return { agreement: a.id, due };
      },
    },
    /** Approval names the evidence it read. If newer evidence arrived, it must be read first. */
    'agreement.approve': {
      scope: 'money',
      org: 'hire',
      fields: { ...AG, evidence: ID },
      run(ctx, f) {
        const a = A.step(ctx, f.agreement, { roles: ['payer'] });
        need(A.latestProof(ctx.db, a) === f.evidence, 'STALE', 'New proof arrived. Look at it before you approve.', 'Llegó una prueba nueva. Mírala antes de aprobar.');
        const t = A.terms(ctx.db, a);
        ctx.hook('agreement.approving', a, t);
        const contested = new Set(ctx.db.all('SELECT who FROM contests WHERE agreement=?', a.id).map((r) => r.who));
        const now = t.payees.filter((p) => !contested.has(p.who));
        if (t.funding === 'reserved') A.pay(ctx, a, now, 'approve');
        if (contested.size && settle.left(ctx.db, a.id)) {
          const c = A.openCase(ctx, a, [...contested][0], 'A member of the group contests how their share was set.');
          return { agreement: a.id, state: 'review', case: c, paid: now.reduce((x, p) => x + p.amount, 0) };
        }
        A.close(ctx, a, 'paid', { paid: t.payees });
        A.tell(ctx, a, 'settled', t.funding === 'reserved' ? `Approved. ${money(t.amount, t.asset)} was paid for ${t.title}.` : `Approved: ${t.title}.`, t.funding === 'reserved' ? `Aprobado. Se pagaron ${money(t.amount, t.asset, 'es')} por ${t.title}.` : `Aprobado: ${t.title}.`);
        return { agreement: a.id, state: 'closed', paid: t.funding === 'reserved' ? t.amount : 0 };
      },
    },
    /** A crew member can hold back only their own share for review. Everyone else still gets paid. */
    'agreement.contest_share': {
      scope: 'exit',
      safe: true,
      fields: { ...AG, reason: T(5, 500) },
      run(ctx, f) {
        ctx.settleDue(f.agreement);
        const a = A.get(ctx.db, f.agreement);
        const t = a && A.terms(ctx.db, a);
        need(t && t.payees.length > 1 && t.payees.some((p) => p.who === ctx.actor), 'NOT_FOUND', 'You do not have a share in that agreement.', 'No tienes una parte en ese acuerdo.', { status: 404 });
        need(['active', 'submitted'].includes(a.state), 'STATE', 'The shares were already settled.', 'Las partes ya se liquidaron.');
        ctx.db.run('INSERT INTO contests VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET reason=excluded.reason', a.id, ctx.actor, f.reason, ctx.now);
        ctx.emit({ agreement: a.id });
        A.tell(ctx, a, 'agreement', 'One member asked for an independent look at their share. Other shares are not affected.', 'Un miembro pidió una revisión independiente de su parte. Las demás no se afectan.');
        return { agreement: a.id };
      },
    },
    'agreement.dispute': {
      scope: 'exit',
      safe: true,
      org: PARTY,
      fields: { ...AG, reason: T(10, 1000), /** What the payer agrees is owed. Paid now; only the rest is argued about. */ undisputed: Opt(I(0), 0) },
      run(ctx, f) {
        const a = A.step(ctx, f.agreement);
        const left = settle.left(ctx.db, a.id);
        need(!f.undisputed || a.role === 'payer', 'NOT_ALLOWED', 'Only the payer can release part of the money.', 'Solo quien paga puede liberar una parte.', { status: 403 });
        need(f.undisputed <= left && (f.undisputed < left || !left), 'INPUT', 'If all of it is owed, approve it instead.', 'Si todo se debe, apruébalo.', { status: 400 });
        A.evidence(ctx, a, { kind: 'statement', text: f.reason });
        if (f.undisputed) {
          const t = A.terms(ctx.db, a);
          A.pay(ctx, a, apportion(f.undisputed, t.payees.map((p) => p.amount)).map((amount, i) => ({ who: t.payees[i].who, amount })), 'undisputed');
        }
        const c = A.openCase(ctx, a, ctx.actor, f.reason.slice(0, 200));
        return { agreement: a.id, case: c, paid: f.undisputed, held: left - f.undisputed };
      },
    },
    'agreement.state': {
      scope: 'exit',
      safe: true,
      org: PARTY,
      fields: { ...AG, note: T(3, 2000), blob: Opt(ID) },
      run(ctx, f) {
        const a = A.step(ctx, f.agreement);
        const e = A.evidence(ctx, a, { kind: 'statement', type: f.blob ? 'photo' : 'note', text: f.note, blob: f.blob });
        return { agreement: a.id, evidence: e };
      },
    },
    'agreement.cancel': {
      scope: 'exit',
      safe: true,
      org: PARTY,
      fields: { ...AG, why: Opt(S(0, 200), '') },
      run(ctx, f) {
        const a = A.step(ctx, f.agreement, { roles: ['payer', 'performer'] });
        const t = A.terms(ctx.db, a);
        const free = a.role === 'performer' || (t.cancelFreeUntil ? ctx.now < t.cancelFreeUntil : t.lateCancelPay === 0);
        const owed = free || t.funding !== 'reserved' ? 0 : t.lateCancelPay;
        if (owed) A.pay(ctx, a, apportion(owed, t.payees.map((p) => p.amount)).map((amount, i) => ({ who: t.payees[i].who, amount })), 'late-cancel');
        const handled = !owed && ctx.hook('agreement.reopen', a, t, a.role).some(Boolean);
        if (!handled) settle.refund(ctx, a.id, 'cancel');
        A.close(ctx, a, 'cancelled');
        A.tell(ctx, a, 'agreement', `${P.card(ctx.db, ctx.actor).name} cancelled ${t.title}.${owed ? ` ${money(owed, t.asset)} was still paid, as agreed.` : ' Nothing was charged.'}`, `${P.card(ctx.db, ctx.actor).name} canceló ${t.title}.${owed ? ` Igual se pagaron ${money(owed, t.asset, 'es')}, según lo acordado.` : ' No se cobró nada.'}`);
        return { agreement: a.id, paid: owed };
      },
    },
    'agreement.missed': {
      scope: 'exit',
      safe: true,
      org: 'hire',
      fields: AG,
      run(ctx, f) {
        const a = A.step(ctx, f.agreement, { roles: ['payer'] });
        need(ctx.now >= a.due_at, 'EARLY', 'The finish time has not passed yet.', 'Todavía no pasa la hora de terminar.');
        A.set(ctx, a, { state: 'missed', deadline: ctx.now + CONTEST });
        ctx.untimer(a.id);
        ctx.timer(a.id, 'agreement.contest', ctx.now + CONTEST);
        A.tell(ctx, a, 'agreement', 'The payer says the work was not done. Send proof or object within 48 hours. The money is still set aside.', 'Quien paga dice que no se hizo el trabajo. Envía la prueba u objeta en 48 horas. El dinero sigue apartado.');
        return { agreement: a.id, contestBefore: a.deadline };
      },
    },
    'agreement.contest': {
      scope: 'exit',
      safe: true,
      org: 'work',
      fields: { ...AG, reason: T(5, 1000) },
      run(ctx, f) {
        const a = A.step(ctx, f.agreement, { roles: ['performer', 'payee'] });
        A.evidence(ctx, a, { kind: 'statement', text: f.reason });
        return { agreement: a.id, case: A.openCase(ctx, a, ctx.actor, f.reason.slice(0, 200)) };
      },
    },
    'case.take': {
      who: 'reviewer',
      scope: 'work',
      safe: true,
      fields: AG,
      run(ctx, f) {
        ctx.settleDue(f.agreement);
        const a = A.get(ctx.db, f.agreement);
        need(a?.state === 'review', 'STATE', 'That case is not open.', 'Ese caso no está abierto.');
        const why = A.conflict(ctx.db, a, ctx.person);
        need(!why, 'CONFLICT', `You cannot hear this case: ${why}.`, 'No puedes revisar este caso: tienes relación con alguna de las partes o ya lo revisaste.', { status: 403 });
        const n = ctx.db.run('UPDATE cases SET reviewer=?,taken_at=? WHERE agreement=? AND round=? AND reviewer IS NULL', ctx.person, ctx.now, a.id, a.round).changes;
        need(n, 'TAKEN', 'Another reviewer already has this case.', 'Otra persona ya tiene este caso.');
        A.set(ctx, a, { deadline: ctx.now + CASE });
        ctx.timer(a.id, 'case.stall', ctx.now + CASE);
        ctx.emit({ agreement: a.id });
        readAgreement(ctx, a, { reviewer: true });
        A.tell(ctx, a, 'case', 'An independent reviewer started on your case.', 'Una persona independiente empezó a revisar tu caso.', null);
        return { agreement: a.id, decideBefore: a.deadline };
      },
    },
    'case.pass': {
      who: 'reviewer',
      scope: 'exit',
      safe: true,
      fields: { ...AG, why: S(3, 200) },
      run(ctx, f) {
        const a = A.get(ctx.db, f.agreement);
        const n = a && ctx.db.run('UPDATE cases SET reviewer=NULL,taken_at=NULL WHERE agreement=? AND round=? AND reviewer=? AND decided_at IS NULL', a.id, a.round, ctx.person).changes;
        need(n, 'NOT_FOUND', 'You do not have that case.', 'No tienes ese caso.', { status: 404 });
        ctx.db.run("INSERT INTO case_reviewers VALUES(?,?,'passed',?) ON CONFLICT DO NOTHING", a.id, ctx.person, ctx.now);
        ctx.emit({ agreement: a.id });
        return { agreement: a.id };
      },
    },
    /** The reviewer divides only what is still held, among only the people the terms name. */
    'case.decide': {
      who: 'reviewer',
      scope: 'work',
      safe: true,
      fields: { ...AG, awards: L(O({ who: ID, amount: I(0) }), 30), explanation: T(20, 2000) },
      run(ctx, f) {
        ctx.settleDue(f.agreement);
        const a = A.get(ctx.db, f.agreement);
        const c = a && ctx.db.get('SELECT * FROM cases WHERE agreement=? AND round=? AND reviewer=?', a.id, a.round, ctx.person);
        need(a?.state === 'review' && c, 'NOT_ALLOWED', 'You do not have this case right now.', 'No tienes este caso en este momento.', { status: 403 });
        const why = A.conflict(ctx.db, a, ctx.person);
        need(!why, 'CONFLICT', 'You now have a connection to one of the people in this case. Pass it on.', 'Ahora tienes relación con una de las partes. Pasa el caso.', { status: 403 });
        const t = A.terms(ctx.db, a);
        const held = settle.left(ctx.db, a.id);
        need(f.awards.every((w) => t.payees.some((p) => p.who === w.who)) && new Set(f.awards.map((w) => w.who)).size === f.awards.length, 'INPUT', 'Money can only go to the people in the agreement.', 'El dinero solo puede ir a las personas del acuerdo.', { status: 400 });
        const total = f.awards.reduce((x, w) => x + w.amount, 0);
        need(total <= held, 'INPUT', 'That is more than what is set aside.', 'Eso supera lo que está apartado.', { status: 400 });
        const last = a.round >= 2;
        const finalAt = last ? ctx.now : ctx.now + APPEAL;
        ctx.db.run('UPDATE cases SET awards=?,explanation=?,decided_at=?,final_at=? WHERE id=?', JSON.stringify(f.awards), f.explanation, ctx.now, finalAt, c.id);
        ctx.db.run("INSERT INTO case_reviewers VALUES(?,?,'decided',?) ON CONFLICT DO NOTHING", a.id, ctx.person, ctx.now);
        ctx.untimer(a.id);
        A.set(ctx, a, { state: 'decided', deadline: finalAt });
        ctx.emit({ agreement: a.id, award: total, back: held - total });
        if (last) A.finish(ctx, a);
        else {
          ctx.timer(a.id, 'case.final', finalAt);
          A.tell(ctx, a, 'case', `Decision: ${money(total, a.asset)} paid, ${money(held - total, a.asset)} returned. You have 72 hours to appeal to someone else.`, `Decisión: se pagan ${money(total, a.asset, 'es')} y se devuelven ${money(held - total, a.asset, 'es')}. Tienes 72 horas para apelar ante otra persona.`, null);
        }
        return { agreement: a.id, state: a.state, appealBefore: last ? null : finalAt };
      },
    },
    'agreement.settle': {
      scope: 'exit',
      safe: true,
      org: PARTY,
      fields: { ...AG, round: I(1, 9) },
      run(ctx, f) {
        const a = A.step(ctx, f.agreement);
        need(a.round === f.round, 'STALE', 'There is a newer decision. Read it first.', 'Hay una decisión más reciente. Léela primero.');
        ctx.db.run('INSERT INTO settled_by VALUES(?,?,?,?) ON CONFLICT DO NOTHING', a.id, a.round, ctx.actor, ctx.now);
        const have = ctx.db.all('SELECT who FROM settled_by WHERE agreement=? AND round=?', a.id, a.round).map((r) => r.who);
        const all = A.signers(A.terms(ctx.db, a)).every((w) => have.includes(w));
        if (all) A.finish(ctx, a);
        return { agreement: a.id, settled: all };
      },
    },
    'agreement.appeal': {
      scope: 'exit',
      safe: true,
      org: PARTY,
      fields: { ...AG, reason: T(10, 1000) },
      run(ctx, f) {
        const a = A.step(ctx, f.agreement);
        need(!ctx.db.get('SELECT 1 FROM settled_by WHERE agreement=? AND round=? AND who=?', a.id, a.round, ctx.actor), 'STATE', 'You already accepted this decision.', 'Ya aceptaste esta decisión.');
        A.evidence(ctx, a, { kind: 'statement', text: f.reason });
        return { agreement: a.id, case: A.openCase(ctx, a, ctx.actor, `Appeal: ${f.reason.slice(0, 180)}`) };
      },
    },
  },
  views: {
    agreement: {
      agents: true,
      fields: AG,
      run(ctx, f) {
        const a = A.get(ctx.db, f.agreement);
        const party = a && ctx.db.get('SELECT 1 FROM parties WHERE agreement=? AND who=?', a.id, ctx.actor);
        const rev = a && !party && ctx.db.get('SELECT 1 FROM cases WHERE agreement=? AND round=? AND reviewer=? AND decided_at IS NULL', a.id, a.round, ctx.person ?? '');
        need(party || rev, 'NOT_FOUND', 'That agreement does not exist, or you are not part of it.', 'Ese acuerdo no existe o no eres parte de él.', { status: 404 });
        return { now: ctx.now, reviewing: !!rev, ...readAgreement(ctx, a) };
      },
    },
    agreements: {
      agents: true,
      fields: { state: Opt(E('open', 'closed')) },
      run: (ctx, f) => ({
        list: ctx.db
          .all(`SELECT a.*,p.role,v.terms FROM parties p JOIN agreements a ON a.id=p.agreement JOIN versions v ON v.agreement=a.id AND v.n=a.version WHERE p.who=? ${f.state ? (f.state === 'closed' ? "AND a.state='closed'" : "AND a.state<>'closed'") : ''} ORDER BY a.created_at DESC,a.rowid DESC LIMIT 200`, ctx.actor)
          .map(({ terms: t, ...a }) => ({ ...a, title: JSON.parse(t).title, payerCard: P.card(ctx.db, a.payer), performerCard: P.card(ctx.db, a.performer) })),
      }),
    },
    cases: {
      who: 'reviewer',
      run: (ctx) => ({
        list: ctx.db
          .all("SELECT c.id,c.agreement,c.round,c.reason,c.held,c.opened_at,c.stalls,c.reviewer,a.asset,a.deadline,a.kind FROM cases c JOIN agreements a ON a.id=c.agreement AND a.round=c.round WHERE a.state='review' ORDER BY c.stalls DESC,c.opened_at LIMIT 100")
          .filter((c) => !c.reviewer || c.reviewer === ctx.person)
          .map((c) => ({ ...c, mine: c.reviewer === ctx.person, conflict: c.reviewer === ctx.person ? null : A.conflict(ctx.db, A.get(ctx.db, c.agreement), ctx.person) })),
      }),
    },
    photo: {
      fields: { blob: ID },
      run(ctx, f) {
        const b = ctx.db.get('SELECT * FROM blobs WHERE id=?', f.blob);
        const ok = b && (ctx.db.get('SELECT 1 FROM parties WHERE agreement=? AND who=?', b.ref, ctx.actor) || ctx.db.get('SELECT 1 FROM cases WHERE agreement=? AND reviewer=? AND decided_at IS NULL', b.ref, ctx.person));
        need(ok, 'NOT_FOUND', 'That photo was not found.', 'No se encontró esa foto.', { status: 404 });
        return { mime: b.mime, data: Buffer.from(b.bytes).toString('base64') };
      },
    },
  },
  audits: [
    (db) => {
      const out = [];
      for (const a of db.all("SELECT a.id,a.state,a.amount,v.terms FROM agreements a JOIN versions v ON v.agreement=a.id AND v.n=a.version WHERE a.state NOT IN ('proposed','closed')")) {
        const t = JSON.parse(a.terms);
        const moved = db.val('SELECT COALESCE(SUM(amount),0) FROM obligations WHERE source=?', a.id);
        const held = settle.left(db, a.id);
        if (t.funding === 'reserved' && held + moved < a.amount) out.push({ check: 'underfunded', id: a.id, held, moved, amount: a.amount });
        if (!A.allConsented(db, a, db.val('SELECT version FROM agreements WHERE id=?', a.id))) out.push({ check: 'active-without-consent', id: a.id });
      }
      for (const v of db.all('SELECT agreement,n,terms,digest FROM versions')) if (termsDigest(JSON.parse(v.terms)) !== v.digest) out.push({ check: 'terms-digest', id: v.agreement, n: v.n });
      return out;
    },
  ],
};
export { explain, find };
