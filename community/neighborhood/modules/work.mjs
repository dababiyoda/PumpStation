import { A, TERMS, terms } from '../core/agreement.mjs';
import { FEED } from '../core/feed.mjs';
import { AT, B, E, HEX, I, ID, L, LANG, O, Opt, S, T } from '../core/fields.mjs';
import { P, REQUIREMENTS, eligible } from '../core/identity.mjs';
import { settle } from '../core/settle.mjs';
import { money } from '../core/shared.mjs';
import { MIN, digest, id, need, sha, token } from '../core/util.mjs';

/**
 * Offers: work someone will pay for, and services someone will perform.
 *
 * A paid job is funded for every open slot before anyone sees it. Claiming binds to the exact terms the
 * person read. Nobody pays to apply. The exact address appears only after both sides agree, and every look
 * at it is recorded for the person it belongs to.
 */
const migrations = [
  {
    id: 'work-001',
    sql: `
CREATE TABLE offers(id TEXT PRIMARY KEY, by TEXT NOT NULL REFERENCES principals(id), person TEXT NOT NULL, side TEXT NOT NULL CHECK(side IN ('hire','serve')), kind TEXT NOT NULL, terms TEXT NOT NULL, digest TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, slots INTEGER NOT NULL, taken INTEGER NOT NULL DEFAULT 0, policy TEXT NOT NULL CHECK(policy IN ('first','choose','draw')), draw_at INTEGER, seed TEXT, seed_hash TEXT, needs TEXT NOT NULL, machines INTEGER NOT NULL DEFAULT 0, private TEXT, state TEXT NOT NULL CHECK(state IN ('open','filled','closed')), expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL) STRICT;
CREATE INDEX offers_by ON offers(by);
CREATE TABLE applications(id TEXT PRIMARY KEY, offer TEXT NOT NULL REFERENCES offers(id), who TEXT NOT NULL REFERENCES principals(id), person TEXT NOT NULL, digest TEXT NOT NULL, note TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('waiting','standby','chosen','withdrawn','passed')), rank TEXT, at INTEGER NOT NULL, UNIQUE(offer,who)) STRICT;
CREATE INDEX applications_who ON applications(who);
`,
  },
];
const { kind: _k, funding: _f, dueAt, startAt, cancelFreeUntil, ...COMMON } = TERMS;
const WHERE = { at: Opt(O({ lat: I(-90_000_000, 90_000_000), lon: I(-180_000_000, 180_000_000) })) };
const PRIVATE = Opt(O({ address: Opt(S(0, 200), ''), note: Opt(T(0, 500), ''), contact: Opt(S(0, 120), '') }));
const KIND = E('job', 'shift', 'bounty', 'errand', 'service', 'lesson');
const get = (ctx, offer) => {
  const o = ctx.db.get('SELECT * FROM offers WHERE id=?', offer);
  need(o, 'NOT_FOUND', 'That offer is gone.', 'Esa oferta ya no está.', { status: 404 });
  return o;
};
const mine = (ctx, offer) => {
  const o = get(ctx, offer);
  need(o.by === ctx.actor, 'NOT_FOUND', 'That offer is not yours.', 'Esa oferta no es tuya.', { status: 404 });
  return o;
};
/** What an applicant agrees to: the full terms, less the name of the person who will do it. */
const offerDigest = (t, needs, policy) => digest('ps.offer.v1', { t, needs, policy });
const template = (ctx, o) => JSON.parse(o.terms);

/** Everything a person must meet before this offer can bind them. Unknown is treated as not met. */
function mayTake(ctx, o, who) {
  need(o.by !== who && !P.humans(ctx.db, o.by).includes(ctx.person), 'SAME_PARTY', 'You cannot take your own offer.', 'No puedes tomar tu propia oferta.');
  const p = P.get(ctx.db, who);
  need(!['agent', 'device'].includes(p.kind) || o.machines, 'NOT_ALLOWED', 'This offer is for people.', 'Esta oferta es para personas.', { status: 403 });
  const { ok, missing } = eligible(ctx.db, ctx.person, JSON.parse(o.needs), ctx.now);
  need(ok, 'NOT_ELIGIBLE', `Before you take this: ${missing.map((k) => REQUIREMENTS[k].en).join('; ')}.`, `Antes de tomarla: ${missing.map((k) => REQUIREMENTS[k].es).join('; ')}.`, { status: 403, detail: { missing } });
  need(!ctx.hook('contact.blocked', who, o.by).some(Boolean), 'NOT_ALLOWED', 'You cannot take this offer.', 'No puedes tomar esta oferta.', { status: 403 });
}
function open(ctx, o, f) {
  need(o.digest === f.digest, 'STALE', 'The offer changed while you were reading. Look at the new terms first. Nothing was agreed.', 'La oferta cambió mientras la leías. Mira primero los nuevos términos. No se acordó nada.');
  need(o.state !== 'closed' && o.expires_at > ctx.now, 'CLOSED', 'This offer has closed.', 'Esta oferta ya cerró.');
}

/** Bind one slot to one agreement: the poster's published consent plus the taker's own. */
function bind(ctx, o, { who, person, crew, consent = true }) {
  const base = template(ctx, o);
  const hire = o.side === 'hire';
  const payer = hire ? o.by : who;
  const performer = hire ? who : o.by;
  const payees = crew ?? [{ who: performer, amount: base.amount }];
  const t = terms(ctx, base, { payer, performer, payees });
  const a = A.create(ctx, { kind: o.kind, t, source: o.id, consents: [{ who: o.by, basis: 'offer', person: o.person }, ...(consent ? [{ who, basis: 'direct', person }] : [])] });
  if (hire) settle.carve(ctx, { from: o.id, to: a.id, amount: base.amount });
  const taken = o.taken + 1;
  ctx.db.run('UPDATE offers SET taken=?,state=? WHERE id=?', taken, taken >= o.slots ? 'filled' : 'open', o.id);
  Object.assign(o, { taken, state: taken >= o.slots ? 'filled' : 'open' });
  FEED.update(ctx, o.id, { taken, state: o.state, ...(o.state === 'filled' && { funded: 0 }) });
  return a;
}
/** Give the next person on standby the slot. They accept the exact terms they already read, or pass. */
function promote(ctx, o) {
  for (;;) {
    if (o.state === 'closed' || o.taken >= o.slots) return null;
    const next = ctx.db.get("SELECT * FROM applications WHERE offer=? AND state='standby' ORDER BY rank LIMIT 1", o.id);
    if (!next) return null;
    ctx.db.run("UPDATE applications SET state='chosen' WHERE id=?", next.id);
    if (next.digest !== o.digest) continue;
    const a = bind(ctx, o, { who: next.who, person: next.person });
    for (const h of P.humans(ctx.db, next.who)) ctx.notify(h, a.id, 'work', `A spot opened and it is yours: ${template(ctx, o).title}. Step away if you no longer want it.`, `Se abrió un lugar y es tuyo: ${template(ctx, o).title}. Retírate si ya no lo quieres.`);
    A.activate(ctx, a);
    return a.id;
  }
}
function stop(ctx, o) {
  ctx.untimer(o.id);
  ctx.db.run("UPDATE offers SET state='closed' WHERE id=?", o.id);
  o.state = 'closed';
  if (o.side === 'hire') settle.refund(ctx, o.id, `close${o.version}`);
  for (const p of ctx.db.all("SELECT * FROM applications WHERE offer=? AND state IN ('waiting','standby')", o.id)) {
    ctx.db.run("UPDATE applications SET state='passed' WHERE id=?", p.id);
    for (const h of P.humans(ctx.db, p.who)) ctx.notify(h, o.id, 'work', `“${template(ctx, o).title}” closed without needing you. This is not a mark against you.`, `«${template(ctx, o).title}» cerró sin necesitarte. Esto no cuenta en tu contra.`);
  }
  FEED.close(ctx, o.id);
}
const econ = (o, t) => ({ payer: o.side === 'hire' ? o.by : 'the-customer', beneficiary: o.side === 'hire' ? 'whoever-does-it' : o.by, value: t.amount, source: o.side === 'hire' ? 'set-aside-before-posting' : 'set-aside-when-booked', agreement: 'ps.terms.v1', proof: t.evidence, deadline: t.dueAt, remedy: 'independent-review-and-appeal' });

export const WORK = { bind, mayTake, promote, get, template };

export default {
  name: 'work',
  migrations,
  timers: {
    'work.expire'(ctx, ref) {
      const o = ctx.db.get('SELECT * FROM offers WHERE id=?', ref);
      if (o && o.state !== 'closed') stop(ctx, o);
    },
    /**
     * A disclosed, checkable draw. The seed was fixed and its fingerprint shown before anyone applied, and
     * the order is a hash anyone can recompute afterwards. Being quick, paying, or being popular cannot help.
     */
    'work.draw'(ctx, ref) {
      const o = ctx.db.get('SELECT * FROM offers WHERE id=?', ref);
      if (!o || o.state === 'closed') return;
      for (const p of ctx.db.all("SELECT * FROM applications WHERE offer=? AND state='waiting'", ref)) ctx.db.run("UPDATE applications SET state='standby',rank=? WHERE id=?", sha(`${o.seed}:${p.id}`), p.id);
      while (promote(ctx, o));
      for (const p of ctx.db.all("SELECT * FROM applications WHERE offer=? AND state='standby'", ref)) for (const h of P.humans(ctx.db, p.who)) ctx.notify(h, ref, 'work', `You are on standby for ${template(ctx, o).title}. If someone steps away, you are next in the published order.`, `Estás en espera para ${template(ctx, o).title}. Si alguien se retira, sigues tú en el orden publicado.`);
    },
    /** A crew has half an hour to all say yes; then the slot opens again for everyone. */
    'work.crew'(ctx, ref) {
      const a = A.get(ctx.db, ref);
      if (a?.state !== 'proposed') return;
      if (!ctx.hook('agreement.reopen', a, A.terms(ctx.db, a), 'performer').some(Boolean)) settle.refund(ctx, a.id, 'crew');
      A.close(ctx, a, 'lapsed');
      A.tell(ctx, a, 'work', 'Not everyone in the crew accepted in time, so the spot opened again. Nobody was charged.', 'No todos en la cuadrilla aceptaron a tiempo, así que el lugar se abrió otra vez. No se cobró a nadie.', null);
    },
  },
  hooks: {
    'agreement.reopen'(ctx, a, t, role) {
      const o = role === 'performer' && a.source.startsWith('of_') && ctx.db.get('SELECT * FROM offers WHERE id=?', a.source);
      if (!o || o.state === 'closed' || o.expires_at <= ctx.now) return false;
      // If the pay has since gone up, reopening would need new money from the poster. Return this money instead.
      if (o.side === 'hire' && a.amount < template(ctx, o).amount) return false;
      reopen(ctx, o, a);
      return o.side === 'hire';
    },
    'agreement.active': (ctx, a) => ctx.untimer(a.id, 'work.crew'),
    /** An application is a standing request for contact. A later draw or choice must not turn it into a deal. */
    'people.apart': (ctx, a, b) => ctx.db.run("UPDATE applications SET state='passed' WHERE state IN ('waiting','standby') AND ((who=? AND offer IN (SELECT id FROM offers WHERE by=?)) OR (who=? AND offer IN (SELECT id FROM offers WHERE by=?)))", a, b, b, a),
    'me.export': (ctx, person) => ({ applications: ctx.db.all('SELECT id,offer,state,note,at FROM applications WHERE person=?', person) }),
  },
  commands: {
    'work.post': {
      scope: 'money',
      org: ['hire', 'sell'],
      agents: 'post',
      fields: {
        side: Opt(E('hire', 'serve'), 'hire'),
        kind: Opt(KIND, 'job'),
        ...COMMON,
        ...WHERE,
        startAt,
        dueAt,
        cancelFreeUntil,
        expiresAt: Opt(AT),
        slots: Opt(I(1, 500), 1),
        policy: Opt(E('first', 'choose', 'draw'), 'first'),
        drawMinutes: Opt(I(1, 7 * 24 * 60), 30),
        needs: Opt(L(E(...Object.keys(REQUIREMENTS)), 5), []),
        langs: Opt(L(LANG, 2), []),
        access: Opt(S(0, 200), ''),
        machines: Opt(B, false),
        private: PRIVATE,
      },
      run(ctx, f) {
        const { side, kind, at, expiresAt = f.startAt ?? f.dueAt, slots, policy, drawMinutes, needs, langs, access, machines, private: secret, ...rest } = f;
        const o = { id: id('of'), by: ctx.actor, person: ctx.person, side, kind, slots, needs: JSON.stringify([...new Set(needs)].sort()), policy, version: 1, taken: 0 };
        need(f.amount > 0, 'ECON', 'Say what it pays. Every activity here involves real terms and money.', 'Indica cuánto se paga. Aquí toda actividad tiene términos claros y dinero.', { status: 400 });
        need(expiresAt > ctx.now && expiresAt <= f.dueAt, 'INPUT', 'The offer must close before the work is due.', 'La oferta debe cerrar antes de la entrega.', { status: 400 });
        need(policy !== 'draw' || ctx.now + drawMinutes * MIN < expiresAt, 'INPUT', 'The draw must happen before the offer closes.', 'El sorteo debe ocurrir antes de que cierre la oferta.', { status: 400 });
        const t = { ...rest, kind, funding: 'reserved' };
        terms(ctx, t, { payer: ctx.actor, performer: 'x', payees: [{ who: 'x', amount: t.amount }] });
        const seed = policy === 'draw' ? token() : null;
        const d = offerDigest(t, JSON.parse(o.needs), policy);
        ctx.db.run("INSERT INTO offers(id,by,person,side,kind,terms,digest,slots,policy,draw_at,seed,seed_hash,needs,machines,private,state,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'open',?,?)", o.id, o.by, o.person, side, kind, JSON.stringify(t), d, slots, policy, seed && ctx.now + drawMinutes * MIN, seed, seed && sha(seed), o.needs, machines ? 1 : 0, secret ? JSON.stringify(secret) : null, expiresAt, ctx.now);
        if (side === 'hire') {
          ctx.hook('money.commit', ctx.actor, t.asset, t.amount * slots);
          settle.reserve(ctx, { source: o.id, payer: o.by, asset: t.asset, amount: t.amount * slots });
        }
        FEED.publish(ctx, { ref: o.id, kind: ctx.isAgent ? 'machine' : kind, by: o.by, title: t.title, body: t.scope, lang: t.lang, other: t.other, asset: t.asset, amount: t.amount, econ: econ(o, t), funded: side === 'hire', machine: ctx.isAgent, lat: at && at.lat / 1e6, lon: at && at.lon / 1e6, area: t.area, remote: t.remote, needs: JSON.parse(o.needs), langs, access, startsAt: t.startAt, expiresAt, slots });
        ctx.timer(o.id, 'work.expire', expiresAt);
        if (seed) ctx.timer(o.id, 'work.draw', ctx.now + drawMinutes * MIN);
        ctx.emit({ offer: o.id, digest: d });
        return { offer: o.id, digest: d, held: side === 'hire' ? t.amount * slots : 0 };
      },
    },
    /** Changing an open offer changes its digest, so nobody can be bound to terms they did not read. */
    'work.edit': {
      scope: 'money',
      org: ['hire', 'sell'],
      fields: { offer: ID, base: HEX, amount: Opt(I(1, 100_000_000_00)), scope: Opt(T(3, 1200)), doneWhen: Opt(T(3, 500)), needs: Opt(L(E(...Object.keys(REQUIREMENTS)), 5)), other: TERMS.other },
      run(ctx, f) {
        ctx.settleDue(f.offer);
        const o = mine(ctx, f.offer);
        need(o.digest === f.base, 'STALE', 'This offer changed since you opened it.', 'Esta oferta cambió desde que la abriste.');
        need(o.state === 'open', 'CLOSED', 'This offer is not open.', 'Esta oferta no está abierta.');
        const was = template(ctx, o);
        const t = { ...was, ...Object.fromEntries(['amount', 'scope', 'doneWhen', 'other'].filter((k) => f[k] !== undefined).map((k) => [k, f[k]])) };
        if ((f.scope || f.doneWhen) && was.other && !f.other) delete t.other;
        need(t.lateCancelPay <= t.amount, 'INPUT', 'The late-cancel amount cannot exceed the pay.', 'El pago por cancelar tarde no puede superar el pago.', { status: 400 });
        const needs = f.needs ? [...new Set(f.needs)].sort() : JSON.parse(o.needs);
        const d = offerDigest(t, needs, o.policy);
        const version = o.version + 1;
        if (o.side === 'hire') {
          const delta = (o.slots - o.taken) * (t.amount - was.amount);
          if (delta > 0) {
            ctx.hook('money.commit', ctx.actor, t.asset, delta);
            settle.top(ctx, { source: o.id, amount: delta });
          }
          if (delta < 0) settle.refund(ctx, o.id, `edit${version}`, -delta);
        }
        ctx.db.run('UPDATE offers SET terms=?,digest=?,version=?,needs=? WHERE id=?', JSON.stringify(t), d, version, JSON.stringify(needs), o.id);
        FEED.update(ctx, o.id, { amount: t.amount, body: t.scope, other: t.other ? JSON.stringify(t.other) : null, econ: JSON.stringify(econ(o, t)), needs: JSON.stringify(needs) });
        for (const p of ctx.db.all("SELECT * FROM applications WHERE offer=? AND state IN ('waiting','standby')", o.id)) for (const h of P.humans(ctx.db, p.who)) ctx.notify(h, o.id, 'work', `“${t.title}” changed. Read the new terms and apply again if you still want it.`, `«${t.title}» cambió. Lee los nuevos términos y postúlate otra vez si aún la quieres.`);
        ctx.db.run("UPDATE applications SET state='passed' WHERE offer=? AND state IN ('waiting','standby')", o.id);
        ctx.emit({ offer: o.id, digest: d });
        return { offer: o.id, digest: d, version };
      },
    },
    /**
     * Take an open spot now. Creates the binding agreement and starts it in the same transaction.
     * For a service, the customer is the payer, so `fund` is their explicit choice to set the money aside.
     */
    'work.claim': {
      scope: 'work',
      org: ['work', 'hire'],
      agents: 'work',
      fields: { offer: ID, digest: HEX, fund: Opt(B, false), crew: Opt(L(O({ who: ID, amount: I(1) }), 20, 2)) },
      run(ctx, f) {
        ctx.settleDue(f.offer);
        const o = get(ctx, f.offer);
        open(ctx, o, f);
        need(o.policy === 'first', 'APPLY', 'The poster is choosing from applications. Apply instead.', 'Quien publica elige entre postulaciones. Postúlate.');
        need(o.taken < o.slots, 'FULL', 'Someone took the last spot a moment ago. Nothing was agreed and nothing was charged.', 'Alguien tomó el último lugar hace un momento. No se acordó ni se cobró nada.');
        mayTake(ctx, o, ctx.actor);
        need(!ctx.db.get("SELECT 1 FROM agreements WHERE source=? AND ? IN (payer,performer) AND state<>'closed'", o.id, ctx.actor), 'ALREADY', 'You already have this one.', 'Ya tienes esta.');
        if (f.crew) {
          need(o.side === 'hire' && f.crew.some((c) => c.who === ctx.actor), 'INPUT', 'Include yourself in the crew.', 'Inclúyete en la cuadrilla.', { status: 400 });
          for (const c of f.crew) need(P.get(ctx.db, c.who)?.kind === 'person', 'INPUT', 'Every crew member must be a person here.', 'Cada integrante debe ser una persona registrada.', { status: 400 });
        }
        if (o.side === 'serve') {
          const t = template(ctx, o);
          need(f.fund, 'NOT_FUNDED', `Confirm that you want to set aside ${money(t.amount, t.asset)} to book this.`, `Confirma que quieres apartar ${money(t.amount, t.asset, 'es')} para reservar.`);
          need(ctx.session.mode !== 'recovered', 'COOLING', 'This account was just recovered. Paying opens again after the waiting period.', 'Esta cuenta se acaba de recuperar. Pagar se habilita después del período de espera.', { status: 403 });
          if (ctx.session.mode === 'shared') ctx.stepUp('pay');
          ctx.hook('money.commit', ctx.actor, t.asset, t.amount);
        }
        const a = bind(ctx, o, { who: ctx.actor, person: ctx.person, crew: f.crew });
        if (o.side === 'serve') settle.reserve(ctx, { source: a.id, payer: ctx.actor, asset: a.asset, amount: a.amount });
        const active = A.activate(ctx, a);
        if (!active) {
          ctx.timer(a.id, 'work.crew', Math.min(ctx.now + 30 * MIN, a.due_at));
          A.tell(ctx, a, 'work', `${P.card(ctx.db, ctx.actor).name} added you to a crew: ${template(ctx, o).title}. See your share and accept within 30 minutes.`, `${P.card(ctx.db, ctx.actor).name} te agregó a una cuadrilla: ${template(ctx, o).title}. Mira tu parte y acepta en 30 minutos.`);
        }
        return { agreement: a.id, active };
      },
    },
    'work.apply': {
      scope: 'work',
      org: 'work',
      agents: 'work',
      fields: { offer: ID, digest: HEX, note: Opt(T(0, 500), '') },
      run(ctx, f) {
        ctx.settleDue(f.offer);
        const o = get(ctx, f.offer);
        open(ctx, o, f);
        need(o.policy !== 'first', 'CLAIM', 'You can take this one right away.', 'Esta la puedes tomar de una vez.');
        mayTake(ctx, o, ctx.actor);
        const late = o.policy === 'draw' && ctx.now >= o.draw_at;
        const p = id('ap');
        ctx.db.run('INSERT INTO applications VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(offer,who) DO UPDATE SET digest=excluded.digest,note=excluded.note,state=excluded.state,rank=excluded.rank,at=excluded.at', p, o.id, ctx.actor, ctx.person, f.digest, f.note, late ? 'standby' : 'waiting', late ? `~${String(ctx.now)}:${p}` : null, ctx.now);
        if (o.policy === 'choose') for (const h of P.humans(ctx.db, o.by)) ctx.notify(h, o.id, 'work', `${P.card(ctx.db, ctx.actor).name} applied for ${template(ctx, o).title}.`, `${P.card(ctx.db, ctx.actor).name} se postuló a ${template(ctx, o).title}.`);
        if (late) promote(ctx, o);
        ctx.emit({ offer: o.id });
        return { application: ctx.db.val('SELECT id FROM applications WHERE offer=? AND who=?', o.id, ctx.actor), drawAt: o.draw_at };
      },
    },
    'work.withdraw': {
      scope: 'exit',
      safe: true,
      org: 'work',
      fields: { offer: ID },
      run(ctx, f) {
        ctx.db.run("UPDATE applications SET state='withdrawn' WHERE offer=? AND who=? AND state IN ('waiting','standby')", f.offer, ctx.actor);
        return {};
      },
    },
    'work.choose': {
      scope: 'money',
      org: ['hire', 'sell'],
      agents: 'post',
      fields: { offer: ID, application: ID },
      run(ctx, f) {
        ctx.settleDue(f.offer);
        const o = mine(ctx, f.offer);
        need(o.policy === 'choose' && o.state === 'open', 'CLOSED', 'This offer is not open for choosing.', 'Esta oferta no está abierta para elegir.');
        const p = ctx.db.get("SELECT * FROM applications WHERE id=? AND offer=? AND state='waiting'", f.application, o.id);
        need(p && p.digest === o.digest, 'STALE', 'That person applied to earlier terms or withdrew.', 'Esa persona se postuló con términos anteriores o se retiró.');
        const { ok } = eligible(ctx.db, p.person, JSON.parse(o.needs), ctx.now);
        need(ok, 'NOT_ELIGIBLE', 'That person no longer meets a requirement.', 'Esa persona ya no cumple un requisito.', { status: 403 });
        ctx.db.run("UPDATE applications SET state='chosen' WHERE id=?", p.id);
        const a = bind(ctx, o, { who: p.who, person: p.person });
        A.activate(ctx, a);
        return { agreement: a.id };
      },
    },
    'work.close': {
      scope: 'exit',
      safe: true,
      org: ['hire', 'sell'],
      agents: 'post',
      fields: { offer: ID },
      run(ctx, f) {
        ctx.settleDue(f.offer);
        const o = mine(ctx, f.offer);
        if (o.state !== 'closed') stop(ctx, o);
        ctx.emit({ offer: o.id });
        return { offer: o.id };
      },
    },
    /** The exact place. Only the two sides of a live agreement, and each look is recorded for the owner. */
    'work.place': {
      scope: 'exit',
      safe: true,
      org: 'work',
      agents: 'work',
      fields: { agreement: ID },
      run(ctx, f) {
        const a = A.get(ctx.db, f.agreement);
        const o = a && ctx.db.get('SELECT * FROM offers WHERE id=?', a.source);
        const party = a && ctx.db.get("SELECT 1 FROM parties WHERE agreement=? AND who=? AND role<>'watcher'", a.id, ctx.actor);
        need(o && party && ['active', 'submitted'].includes(a.state), 'NOT_ALLOWED', 'The exact place is shown to the two sides while the agreement is under way.', 'El lugar exacto se muestra a ambas partes mientras el acuerdo está en curso.', { status: 403 });
        P.opened(ctx, o.person, 'meeting place', a.id);
        ctx.once = { place: o.private ? JSON.parse(o.private) : { address: '', note: '', contact: '' } };
        return { agreement: a.id };
      },
    },
  },
  views: {
    offer: {
      who: 'anyone',
      agents: true,
      fields: { offer: ID },
      run(ctx, f) {
        const o = get(ctx, f.offer);
        const own = ctx.actor === o.by;
        const t = template(ctx, o);
        const mineA = ctx.actor && ctx.db.get('SELECT id,state,rank FROM applications WHERE offer=? AND who=?', o.id, ctx.actor);
        const missing = ctx.person ? eligible(ctx.db, ctx.person, JSON.parse(o.needs), ctx.now).missing : JSON.parse(o.needs);
        const available = ctx.actor ? (ctx.db.val("SELECT balance FROM accounts WHERE owner=? AND bucket='available' AND ref='' AND asset=?", ctx.actor, t.asset) ?? 0) : null;
        return {
          now: ctx.now,
          id: o.id,
          side: o.side,
          kind: o.kind,
          terms: t,
          digest: o.digest,
          version: o.version,
          by: P.card(ctx.db, o.by),
          slots: o.slots,
          taken: o.taken,
          policy: o.policy,
          drawAt: o.draw_at,
          seedHash: o.seed_hash,
          seed: o.draw_at && o.draw_at <= ctx.now && !ctx.db.get("SELECT 1 FROM timers WHERE ref=? AND kind='work.draw'", o.id) ? o.seed : null,
          needs: JSON.parse(o.needs).map((k) => ({ key: k, ...REQUIREMENTS[k], met: ctx.person ? !missing.includes(k) : null })),
          state: o.expires_at <= ctx.now ? 'closed' : o.state,
          expiresAt: o.expires_at,
          feed: ctx.db.get('SELECT area,remote,lat,lon,access,langs,machine FROM feed WHERE ref=?', o.id),
          held: o.side === 'hire' ? settle.left(ctx.db, o.id) : 0,
          own,
          mine: mineA ?? null,
          /** What the numbers mean for this reader, before they agree to anything. */
          math: { pays: t.amount, costs: t.costs.reduce((a, c) => a + c.amount, 0), available },
          agreement: ctx.actor ? (ctx.db.val("SELECT a.id FROM agreements a JOIN parties p ON p.agreement=a.id WHERE a.source=? AND p.who=? AND a.state<>'closed' LIMIT 1", o.id, ctx.actor) ?? null) : null,
          applications: own ? ctx.db.all("SELECT * FROM applications WHERE offer=? AND state IN ('waiting','standby','chosen') ORDER BY rank,at", o.id).map((p) => ({ id: p.id, state: p.state, note: p.note, at: p.at, who: P.card(ctx.db, p.who), done: ctx.db.val("SELECT COUNT(*) FROM agreements WHERE performer=? AND outcome='paid'", p.who) })) : null,
        };
      },
    },
    'my.offers': {
      agents: true,
      run: (ctx) => ({
        list: ctx.db.all('SELECT * FROM offers WHERE by=? ORDER BY created_at DESC LIMIT 100', ctx.actor).map((o) => ({ id: o.id, side: o.side, kind: o.kind, title: template(ctx, o).title, amount: template(ctx, o).amount, asset: template(ctx, o).asset, slots: o.slots, taken: o.taken, state: o.state, expiresAt: o.expires_at, waiting: ctx.db.val("SELECT COUNT(*) FROM applications WHERE offer=? AND state='waiting'", o.id) })),
        applied: ctx.db.all("SELECT p.id,p.offer,p.state,p.at,o.terms FROM applications p JOIN offers o ON o.id=p.offer WHERE p.who=? AND p.state IN ('waiting','standby') ORDER BY p.at DESC", ctx.actor).map(({ terms: t, ...p }) => ({ ...p, title: JSON.parse(t).title })),
      }),
    },
  },
  audits: [
    (db) => {
      const out = [];
      for (const o of db.all("SELECT * FROM offers WHERE side='hire' AND state<>'closed'")) {
        const want = (o.slots - o.taken) * JSON.parse(o.terms).amount;
        const held = settle.left(db, o.id);
        if (want !== held) out.push({ check: 'offer-funding', id: o.id, want, held });
      }
      for (const r of db.all("SELECT source,COUNT(*) AS n FROM agreements WHERE source LIKE 'of_%' AND (state<>'closed' OR outcome NOT IN ('cancelled','lapsed','declined')) GROUP BY source")) {
        const slots = db.val('SELECT slots FROM offers WHERE id=?', r.source);
        if (r.n > slots) out.push({ check: 'oversold', id: r.source, n: r.n, slots });
      }
      return out;
    },
  ],
};
function reopen(ctx, o, a) {
  if (o.side === 'hire') {
    settle.uncarve(ctx, { from: a.id, to: o.id });
    const extra = a.amount - template(ctx, o).amount;
    if (extra > 0) settle.refund(ctx, o.id, `reopen:${a.id}`, extra);
  }
  o.taken -= 1;
  o.state = 'open';
  ctx.db.run("UPDATE offers SET taken=?,state='open' WHERE id=?", o.taken, o.id);
  FEED.update(ctx, o.id, { taken: o.taken, state: 'open', funded: o.side === 'hire' ? 1 : 0 });
  promote(ctx, o);
}
