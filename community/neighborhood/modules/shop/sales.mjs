import { E, I, ID, Opt, S, T } from '../../core/fields.mjs';
import { P } from '../../core/identity.mjs';
import { journal } from '../../core/journal.mjs';
import { settle } from '../../core/settle.mjs';
import { DAY, id, need } from '../../core/util.mjs';
import { SHOP, acting, dayOf, dayRange, notYours, paidTo, seeing, tellBuyer, usd } from './base.mjs';

/**
 * What was sold, what was given back and what was in the drawer. Every figure here is written next to the
 * payment that made it true, and the day report compares the two.
 */
export const DAYKEY = S(10, 10, { pattern: /^\d{4}-\d{2}-\d{2}$/ });
const sale = (r) => r && { ...r, lines: JSON.parse(r.lines), discounts: JSON.parse(r.discounts) };
export const saleOf = (db, x) => sale(db.get('SELECT * FROM shop_sales WHERE id=?', x));
const shiftOf = (db, shop, person) => db.val("SELECT id FROM shop_shifts WHERE shop=? AND person=? AND state='open'", shop, person) ?? null;
const returned = (db, x) => db.val('SELECT COALESCE(SUM(amount),0) FROM shop_refunds WHERE sale=?', x);
/** The tax inside part of an amount. Parts always add up to exactly the tax inside the whole. */
export const taxIn = (tax, whole, from, to) => (whole ? Math.floor((tax * to) / whole) - Math.floor((tax * from) / whole) : 0);

/** One finished payment to the shop. The amounts are read back from what was really paid. */
export function record(ctx, a, f) {
  const shop = SHOP.get(ctx.db, f.shop);
  const tip = f.tipTo ? paidTo(ctx.db, a.id, f.tipTo) : 0;
  ctx.db.run('INSERT INTO shop_sales(id,shop,buyer,kind,person,shift,amount,tax,tax_label,tip,tip_to,title,es,lines,discounts,source,day,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', a.id, f.shop, a.payer, f.kind, f.person, shiftOf(ctx.db, f.shop, f.person), paidTo(ctx.db, a.id, f.shop), f.tax, f.taxLabel, tip, tip ? f.tipTo : null, f.title, f.es, JSON.stringify(f.lines), JSON.stringify(f.discounts), f.source ?? '', dayOf(ctx.now, shop.tz), ctx.now);
  if (tip) ctx.notify(f.tipTo, 'tips', 'shop', `${usd(tip)[0]} tip for you at ${SHOP.name(ctx.db, f.shop)}. It is already yours.`, `Propina de ${usd(tip)[1]} para ti en ${SHOP.name(ctx.db, f.shop)}. Ya es tuya.`);
}

/** What this person may give back without asking someone who manages the money. */
export function limits(db, shop, person, day) {
  const scopes = SHOP.scopes(db, shop.org, person);
  if (scopes.includes('treasury')) return null;
  const t = db.get('SELECT refund_each,refund_day FROM shop_team WHERE shop=? AND person=?', shop.org, person) ?? { refund_each: 0, refund_day: 0 };
  const used = db.val('SELECT COALESCE(SUM(amount),0) FROM shop_refunds WHERE shop=? AND person=? AND day=?', shop.org, person, day);
  return { each: t.refund_each, day: t.refund_day, left: Math.max(0, Math.min(t.refund_each, t.refund_day - used)) };
}

/* ---------- the drawer ---------- */
const CASH = { sale: 1, tip: 1, in: 1, refund: -1, out: -1 };
/** Cash is what people wrote down. The app never held it and never says it moved. */
export function tally(db, s) {
  const sales = db.get('SELECT COUNT(*) AS n,COALESCE(SUM(amount),0) AS amount,COALESCE(SUM(tax),0) AS tax,COALESCE(SUM(tip),0) AS tips FROM shop_sales WHERE shift=?', s.id);
  const refunds = db.get('SELECT COUNT(*) AS n,COALESCE(SUM(amount),0) AS amount FROM shop_refunds WHERE shift=?', s.id);
  const cash = { sale: 0, tip: 0, in: 0, refund: 0, out: 0 };
  for (const r of db.all('SELECT kind,SUM(amount) AS amount FROM shop_cash WHERE shift=? GROUP BY kind', s.id)) cash[r.kind] = r.amount;
  const owed = db.all("SELECT who,SUM(amount) AS amount FROM shop_cash WHERE shift=? AND kind='tip' GROUP BY who ORDER BY who", s.id);
  return { sales: { ...sales }, refunds: { ...refunds }, cash, owed: owed.map((r) => ({ ...r })), expected: s.float + Object.entries(cash).reduce((a, [k, v]) => a + CASH[k] * v, 0) };
}
const shiftView = (db, s) => ({ ...s, report: undefined, ...(s.report ? JSON.parse(s.report) : tally(db, s)), name: P.card(db, s.person).name, closedBy: s.closed_by && P.card(db, s.closed_by).name, signedBy: s.signed_by && P.card(db, s.signed_by).name, names: Object.fromEntries(db.all("SELECT DISTINCT who FROM shop_cash WHERE shift=? AND kind='tip'", s.id).map((r) => [r.who, P.card(db, r.who).name])) });
/** People at this location who could look at a drawer that is not theirs. */
const signers = (db, shop, s, closer) => SHOP.staff(db, shop.org).filter((m) => m.scopes.some((x) => ['staff', 'treasury'].includes(x)) && ![s.person, closer].includes(m.person));

export const commands = {
  'shop.refund': {
    scope: 'money',
    org: ['sell', 'treasury'],
    fields: { sale: ID, amount: I(1), before: I(0), reason: S(3, 200), ask: Opt(ID) },
    run(ctx, f) {
      const shop = acting(ctx);
      const s = saleOf(ctx.db, f.sale);
      need(s?.shop === shop.org, 'NOT_FOUND', 'That sale was not found at this location.', 'No se encontró esa venta en este local.', { status: 404 });
      notYours(ctx, s.buyer);
      const done = returned(ctx.db, s.id);
      need(done < s.amount, 'REFUNDED', 'This sale was already returned in full.', 'Esta venta ya se devolvió completa.');
      need(done === f.before, 'STALE', `Someone already returned ${usd(done)[0]} of this. Look again before you return more.`, `Ya se devolvieron ${usd(done)[1]} de esta venta. Mírala otra vez antes de devolver más.`, { detail: { before: done } });
      need(done + f.amount <= s.amount, 'LIMIT', `At most ${usd(s.amount - done)[0]} of this sale can still be returned.`, `De esta venta se pueden devolver como máximo ${usd(s.amount - done)[1]}.`, { status: 400 });
      const day = dayOf(ctx.now, shop.tz);
      const lim = limits(ctx.db, shop, ctx.person, day);
      need(!lim || f.amount <= lim.left, 'OVER_LIMIT', `Your limit for refunds is ${usd(lim?.each)[0]} each and ${usd(lim?.day)[0]} a day, with ${usd(lim?.left)[0]} left for this one. Ask someone who manages the money.`, `Tu límite de devoluciones es ${usd(lim?.each)[1]} cada una y ${usd(lim?.day)[1]} al día; para esta quedan ${usd(lim?.left)[1]}. Pide ayuda a quien maneja el dinero.`, { status: 403, detail: lim });
      need(journal.balance(ctx.db, shop.org, 'available', 'USD') >= f.amount, 'FUNDS', 'This location does not have enough money to return that right now. Put money in first.', 'Este local no tiene dinero suficiente para devolver eso ahora. Primero agrega dinero.');
      const r = id('rf');
      settle.reserve(ctx, { source: r, payer: shop.org, asset: 'USD', amount: f.amount });
      settle.release(ctx, { source: r, to: s.buyer, amount: f.amount, kind: 'refund', key: 'refund' });
      ctx.db.run('INSERT INTO shop_refunds VALUES(?,?,?,?,?,?,?,?,?,?)', r, s.id, shop.org, f.amount, taxIn(s.tax, s.amount, done, done + f.amount), f.reason, ctx.person, shiftOf(ctx.db, shop.org, ctx.person), day, ctx.now);
      if (f.ask) need(ctx.db.run("UPDATE shop_asks SET state='returned',by=?,ended_at=? WHERE id=? AND sale=? AND state='open'", ctx.person, ctx.now, f.ask, s.id).changes, 'STATE', 'That request was already answered.', 'Esa solicitud ya fue respondida.');
      if (f.ask) ctx.untimer(f.ask);
      tellBuyer(ctx, s.buyer, s.id, `${SHOP.name(ctx.db, shop.org)} returned ${usd(f.amount)[0]} to you: ${f.reason}`, `${SHOP.name(ctx.db, shop.org)} te devolvió ${usd(f.amount)[1]}: ${f.reason}`, 'settled');
      SHOP.touch(ctx, shop.org);
      return { refund: r, amount: f.amount, left: s.amount - done - f.amount };
    },
  },
  'shop.refund_ask': {
    scope: 'exit',
    safe: true,
    org: 'hire',
    fields: { sale: ID, amount: I(1), reason: T(5, 500) },
    run(ctx, f) {
      const s = saleOf(ctx.db, f.sale);
      need(s?.buyer === ctx.actor, 'NOT_FOUND', 'That purchase was not found.', 'No se encontró esa compra.', { status: 404 });
      need(ctx.now < s.at + 90 * DAY, 'LATE', 'You can ask within 90 days of buying.', 'Puedes pedirlo hasta 90 días después de comprar.');
      need(f.amount <= s.amount - returned(ctx.db, s.id), 'LIMIT', 'That is more than what you paid the shop and have not had back.', 'Es más de lo que pagaste a la tienda y aún no te devuelven.', { status: 400 });
      need(!ctx.db.get("SELECT 1 FROM shop_asks WHERE sale=? AND state='open'", s.id), 'STATE', 'You already asked. The shop has to answer that one first.', 'Ya lo pediste. La tienda debe responder primero.');
      const q = id('rq');
      ctx.db.run("INSERT INTO shop_asks(id,sale,shop,amount,reason,state,at) VALUES(?,?,?,?,?,'open',?)", q, s.id, s.shop, f.amount, f.reason, ctx.now);
      ctx.emit({ ask: q, shop: s.shop });
      ctx.timer(q, 'shop.ask', ctx.now + 3 * DAY);
      SHOP.tell(ctx, s.shop, 'sell', `${P.card(ctx.db, ctx.actor).name} asks for ${usd(f.amount)[0]} back.`, `${P.card(ctx.db, ctx.actor).name} pide que le devuelvan ${usd(f.amount)[1]}.`);
      return { ask: q };
    },
  },
  'shop.refund_decline': {
    scope: 'work',
    org: ['sell', 'treasury'],
    fields: { ask: ID, answer: T(5, 500) },
    run(ctx, f) {
      const shop = acting(ctx);
      const q = ctx.db.get('SELECT * FROM shop_asks WHERE id=?', f.ask);
      need(q?.shop === shop.org && q.state === 'open', 'NOT_FOUND', 'There is no such request waiting.', 'No hay ninguna solicitud así pendiente.', { status: 404 });
      const s = saleOf(ctx.db, q.sale);
      notYours(ctx, s.buyer);
      ctx.db.run("UPDATE shop_asks SET state='declined',answer=?,by=?,ended_at=? WHERE id=?", f.answer, ctx.person, ctx.now, q.id);
      ctx.untimer(q.id);
      tellBuyer(ctx, s.buyer, s.id, `${SHOP.name(ctx.db, shop.org)} said no to the refund: ${f.answer}`, `${SHOP.name(ctx.db, shop.org)} no aceptó la devolución: ${f.answer}`);
      SHOP.touch(ctx, shop.org);
      return { ask: q.id };
    },
  },
  /** Takings leave only through someone who holds the shop's money, and only to that same person. */
  'shop.take_out': {
    scope: 'money',
    org: 'treasury',
    fields: { amount: I(1), note: Opt(S(0, 120), '') },
    run(ctx, f) {
      const shop = acting(ctx);
      const x = id('tk');
      settle.reserve(ctx, { source: x, payer: shop.org, asset: 'USD', amount: f.amount });
      settle.release(ctx, { source: x, to: ctx.person, amount: f.amount, key: 'take' });
      ctx.db.run('INSERT INTO shop_takes VALUES(?,?,?,?,?,?,?)', x, shop.org, ctx.person, f.amount, f.note, dayOf(ctx.now, shop.tz), ctx.now);
      SHOP.tell(ctx, shop.org, 'treasury', `${P.card(ctx.db, ctx.person).name} took out ${usd(f.amount)[0]}.`, `${P.card(ctx.db, ctx.person).name} retiró ${usd(f.amount)[1]}.`);
      return { taken: f.amount, left: journal.balance(ctx.db, shop.org, 'available', 'USD') };
    },
  },
  'shop.shift_open': {
    scope: 'work',
    org: 'sell',
    fields: { float: I(0, 100_000_00) },
    run(ctx, f) {
      const shop = acting(ctx);
      need(!shiftOf(ctx.db, shop.org, ctx.person), 'STATE', 'Your shift is already open.', 'Tu turno ya está abierto.');
      const s = id('sf');
      ctx.db.run("INSERT INTO shop_shifts(id,shop,person,opened_at,float,state) VALUES(?,?,?,?,?,'open')", s, shop.org, ctx.person, ctx.now, f.float);
      SHOP.touch(ctx, shop.org);
      return { shift: s };
    },
  },
  'shop.cash': {
    scope: 'work',
    org: 'sell',
    fields: { kind: E(...Object.keys(CASH)), amount: I(1, 1_000_000_00), who: Opt(ID), note: Opt(S(0, 120), '') },
    run(ctx, f) {
      const shop = acting(ctx);
      const s = shiftOf(ctx.db, shop.org, ctx.person);
      need(s, 'NO_SHIFT', 'Open your shift first, so this is counted.', 'Abre tu turno primero para que esto se cuente.');
      need(!['out', 'in', 'refund'].includes(f.kind) || f.note.length >= 3, 'INPUT', 'Write what this cash was for.', 'Escribe para qué fue este efectivo.', { status: 400 });
      if (f.kind === 'tip') need(f.who && SHOP.scopes(ctx.db, shop.org, f.who).length, 'TIP', 'Say which person here the tip belongs to.', 'Indica de quién de aquí es la propina.', { status: 400 });
      const c = id('ca');
      ctx.db.run('INSERT INTO shop_cash VALUES(?,?,?,?,?,?,?,?)', c, s, f.kind, f.amount, f.kind === 'tip' ? f.who : null, f.note, ctx.person, ctx.now);
      SHOP.touch(ctx, shop.org);
      return { cash: c };
    },
  },
  /** Count first, then see what was expected. A manager can close the drawer of someone who had to leave. */
  'shop.shift_close': {
    scope: 'work',
    safe: true,
    org: ['sell', 'staff', 'treasury'],
    fields: { shift: ID, counted: I(0, 100_000_000_00), reason: Opt(S(0, 300), '') },
    run(ctx, f) {
      const shop = acting(ctx);
      const s = ctx.db.get('SELECT * FROM shop_shifts WHERE id=? AND shop=?', f.shift, shop.org);
      need(s && (s.person === ctx.person || ctx.membership.scopes.some((x) => ['staff', 'treasury'].includes(x))), 'NOT_FOUND', 'That shift was not found.', 'No se encontró ese turno.', { status: 404 });
      need(s.state === 'open', 'STATE', 'That shift is already closed.', 'Ese turno ya está cerrado.');
      const t = tally(ctx.db, s);
      const variance = f.counted - t.expected;
      need(!variance || f.reason.length >= 3, 'VARIANCE', `The drawer should have ${usd(t.expected)[0]} and you counted ${usd(f.counted)[0]}. Count again, or write what happened.`, `Debería haber ${usd(t.expected)[1]} y contaste ${usd(f.counted)[1]}. Cuenta otra vez o escribe qué pasó.`, { detail: { expected: t.expected, variance } });
      const over = Math.abs(variance) > shop.variance;
      const second = over ? signers(ctx.db, shop, s, ctx.person) : [];
      const state = second.length ? 'waiting' : 'closed';
      ctx.db.run('UPDATE shop_shifts SET state=?,counted=?,expected=?,variance=?,reason=?,closed_by=?,closed_at=?,alone=?,report=? WHERE id=?', state, f.counted, t.expected, variance, f.reason, ctx.person, ctx.now, over && !second.length ? 1 : 0, JSON.stringify(t), s.id);
      for (const m of second) ctx.notify(m.person, shop.org, 'shop', `${P.card(ctx.db, s.person).name}'s drawer is ${usd(Math.abs(variance))[0]} ${variance < 0 ? 'short' : 'over'}. Look at it and sign.`, `A la caja de ${P.card(ctx.db, s.person).name} ${variance < 0 ? 'le faltan' : 'le sobran'} ${usd(Math.abs(variance))[1]}. Revísala y firma.`);
      SHOP.touch(ctx, shop.org);
      return { shift: s.id, state, expected: t.expected, counted: f.counted, variance };
    },
  },
  'shop.shift_sign': {
    scope: 'work',
    org: ['staff', 'treasury'],
    fields: { shift: ID, note: S(3, 300) },
    run(ctx, f) {
      const shop = acting(ctx);
      const s = ctx.db.get("SELECT * FROM shop_shifts WHERE id=? AND shop=? AND state='waiting'", f.shift, shop.org);
      need(s, 'NOT_FOUND', 'No shift is waiting for a signature.', 'No hay ningún turno esperando firma.', { status: 404 });
      need(![s.person, s.closed_by].includes(ctx.person), 'SAME_PARTY', 'Someone other than the person who counted has to sign.', 'Debe firmar alguien distinto de quien contó.', { status: 403 });
      ctx.db.run("UPDATE shop_shifts SET state='closed',signed_by=?,signed_at=?,sign_note=? WHERE id=?", ctx.person, ctx.now, f.note, s.id);
      SHOP.touch(ctx, shop.org);
      return { shift: s.id, state: 'closed' };
    },
  },
};

export const timers = {
  /** A request nobody answered is pushed to whoever runs the shop, and the buyer is told the truth about it. */
  'shop.ask'(ctx, ref) {
    const q = ctx.db.get("SELECT * FROM shop_asks WHERE id=? AND state='open'", ref);
    if (!q) return;
    const s = saleOf(ctx.db, q.sale);
    const name = SHOP.name(ctx.db, q.shop);
    SHOP.tell(ctx, q.shop, 'treasury', `${P.card(ctx.db, s.buyer).name} asked for ${usd(q.amount)[0]} back three days ago. Answer yes or no.`, `${P.card(ctx.db, s.buyer).name} pidió ${usd(q.amount)[1]} de vuelta hace tres días. Responde sí o no.`);
    tellBuyer(ctx, s.buyer, s.id, `${name} has not answered your refund request. We reminded them. You can also ask at the counter with your receipt.`, `${name} no ha respondido a tu solicitud. Le enviamos un recordatorio. También puedes pedirlo en el mostrador con tu recibo.`);
  },
};

/** Opening money, everything that moved, closing money. Records on one side, the journal on the other. */
export function dayReport(db, shop, day) {
  const [from, to] = dayRange(day, shop.tz);
  const acct = db.val("SELECT id FROM accounts WHERE owner=? AND bucket='available' AND ref='' AND asset='USD'", shop.org) ?? -1;
  const upTo = (at) => db.val('SELECT COALESCE(SUM(p.amount),0) FROM postings p JOIN entries e ON e.id=p.entry WHERE p.account=? AND e.at<?', acct, at);
  const moved = db.all('SELECT e.ref,e.kind,e.at,p.amount FROM postings p JOIN entries e ON e.id=p.entry WHERE p.account=? AND e.at>=? AND e.at<? ORDER BY e.seq', acct, from, to);
  const sales = db.all('SELECT * FROM shop_sales WHERE shop=? AND day=? ORDER BY at', shop.org, day);
  const refunds = db.all('SELECT * FROM shop_refunds WHERE shop=? AND day=? ORDER BY at', shop.org, day);
  const takes = db.all('SELECT * FROM shop_takes WHERE shop=? AND day=? ORDER BY at', shop.org, day);
  const sum = (xs, k = 'amount') => xs.reduce((a, x) => a + x[k], 0);
  const inJournal = (xs) => {
    const ids = new Set(xs.map((x) => x.id));
    return sum(moved.filter((m) => ids.has(m.ref)));
  };
  const ours = new Set([...sales, ...refunds, ...takes].map((x) => x.id));
  const other = moved.filter((m) => !ours.has(m.ref));
  const checks = [
    { key: 'sales', records: sum(sales), journal: inJournal(sales) },
    { key: 'refunds', records: -sum(refunds), journal: inJournal(refunds) },
    { key: 'taken', records: -sum(takes), journal: inJournal(takes) },
  ];
  const [opening, closing] = [upTo(from), upTo(to)];
  const by = (xs, k) => Object.entries(Object.groupBy(xs, (x) => x[k])).map(([who, v]) => ({ who, v }));
  return {
    day, from, to, opening, closing, checks, other,
    otherTotal: sum(other),
    difference: closing - opening - sum(sales) + sum(refunds) + sum(takes) - sum(other),
    kinds: by(sales, 'kind').map(({ who, v }) => ({ kind: who, n: v.length, amount: sum(v) })),
    tax: { label: shop.taxLabel, sold: sum(sales, 'tax'), returned: sum(refunds, 'tax') },
    discounts: sales.reduce((a, s) => a + sum(JSON.parse(s.discounts)), 0),
    tips: by(sales.filter((s) => s.tip), 'tip_to').map(({ who, v }) => ({ who, name: P.card(db, who).name, amount: sum(v, 'tip') })),
    people: by(sales, 'person').map(({ who, v }) => ({ who, name: P.card(db, who).name, n: v.length, amount: sum(v) })),
  };
}

export const views = {
  'shop.receipt': {
    fields: { sale: ID },
    run(ctx, f) {
      const { db } = ctx;
      const s = saleOf(db, f.sale);
      const mine = s?.buyer === ctx.actor;
      need(mine || (s?.shop === ctx.actor && ctx.membership?.scopes.some((x) => ['sell', 'treasury'].includes(x))), 'NOT_FOUND', 'That receipt was not found.', 'No se encontró ese recibo.', { status: 404 });
      const shop = SHOP.get(db, s.shop);
      const back = returned(db, s.id);
      return {
        ...s, mine, now: ctx.now, returned: back, left: s.amount - back,
        shopName: SHOP.name(db, s.shop), spot: shop.spot, tz: shop.tz, buyerName: P.card(db, s.buyer).name, tipName: s.tip_to && P.card(db, s.tip_to).name,
        refunds: db.all('SELECT id,amount,tax,reason,at FROM shop_refunds WHERE sale=? ORDER BY at', s.id),
        asks: db.all('SELECT id,amount,reason,state,answer,at,ended_at FROM shop_asks WHERE sale=? ORDER BY at', s.id),
        proof: db.all('SELECT id,kind,payee,amount,entry,settled_at FROM obligations WHERE source=? ORDER BY created_at,rowid', s.id),
        limit: mine ? null : limits(db, shop, ctx.person, dayOf(ctx.now, shop.tz)),
        personName: mine ? null : P.card(db, s.person)?.name,
      };
    },
  },
  /** A cashier can find today's sales here to give a refund. Older days belong to whoever runs the shop. */
  'shop.sales': {
    fields: { day: Opt(DAYKEY) },
    run(ctx, f) {
      const s = seeing(ctx, 'sell', 'treasury');
      const today = dayOf(ctx.now, s.tz);
      const day = f.day ?? today;
      need(day === today || ctx.membership.scopes.some((x) => ['staff', 'treasury'].includes(x)), 'NOT_ALLOWED', 'You can look at today. Ask a manager about other days.', 'Puedes ver el día de hoy. Pregunta a una persona encargada por otros días.', { status: 403 });
      return { day, today, asks: ctx.db.all("SELECT q.*,s.title,s.es FROM shop_asks q JOIN shop_sales s ON s.id=q.sale WHERE q.shop=? AND q.state='open' ORDER BY q.at", s.org), sales: ctx.db.all('SELECT id,kind,title,es,amount,tip,buyer,at FROM shop_sales WHERE shop=? AND day=? ORDER BY at DESC', s.org, day).map((x) => ({ ...x, buyerName: P.card(ctx.db, x.buyer).name, returned: returned(ctx.db, x.id) })) };
    },
  },
  'shop.shifts': {
    fields: {},
    run(ctx) {
      const s = seeing(ctx, 'sell', 'staff', 'treasury');
      const all = ctx.membership.scopes.some((x) => ['staff', 'treasury'].includes(x));
      const rows = ctx.db.all(`SELECT * FROM shop_shifts WHERE shop=? ${all ? '' : 'AND person=?'} ORDER BY state='closed',opened_at DESC LIMIT 40`, s.org, ...(all ? [] : [ctx.person]));
      return { now: ctx.now, limit: s.variance, me: ctx.person, all, shifts: rows.map((x) => shiftView(ctx.db, x)), staff: SHOP.staff(ctx.db, s.org).map((m) => ({ id: m.person, name: P.card(ctx.db, m.person).name })), cash: ctx.db.all("SELECT c.* FROM shop_cash c JOIN shop_shifts f ON f.id=c.shift WHERE f.shop=? AND f.person=? AND f.state='open' ORDER BY c.at DESC", s.org, ctx.person) };
    },
  },
  'shop.day': {
    fields: { day: Opt(DAYKEY) },
    run(ctx, f) {
      const s = seeing(ctx, 'treasury');
      const today = dayOf(ctx.now, s.tz);
      const day = f.day ?? today;
      const r = dayReport(ctx.db, s, day);
      const shifts = ctx.db.all('SELECT * FROM shop_shifts WHERE shop=? AND opened_at<? AND COALESCE(closed_at,?)>=? ORDER BY opened_at', s.org, r.to, ctx.now, r.from).map((x) => shiftView(ctx.db, x));
      return { ...r, today, tz: s.tz, name: SHOP.name(ctx.db, s.org), shifts, open: ctx.db.all("SELECT id FROM shop_orders WHERE shop=? AND ended_at IS NULL", s.org).reduce((a, o) => a + settle.left(ctx.db, o.id), 0) };
    },
  },
};

export function audits(db) {
  const bad = [];
  const flag = (check, x) => bad.push({ check, id: x });
  for (const s of db.all('SELECT * FROM shop_sales')) {
    if (paidTo(db, s.id, s.shop) !== s.amount || (s.tip_to ? paidTo(db, s.id, s.tip_to) : 0) !== s.tip) flag('sale-not-what-was-paid', s.id);
    if (returned(db, s.id) > s.amount) flag('returned-more-than-paid', s.id);
  }
  for (const r of db.all('SELECT r.id,r.amount,s.buyer FROM shop_refunds r JOIN shop_sales s ON s.id=r.sale')) if (paidTo(db, r.id, r.buyer, 'refund') !== r.amount) flag('refund-not-what-was-paid', r.id);
  // A closed drawer never changes afterwards. Its stored figures still equal the rows it was counted from.
  for (const s of db.all('SELECT * FROM shop_shifts WHERE report IS NOT NULL')) if (JSON.stringify(tally(db, s)) !== s.report || s.variance !== s.counted - s.expected) flag('closed-shift-changed', s.id);
  for (const s of db.all('SELECT org FROM shops')) {
    const shop = SHOP.get(db, s.org);
    for (const { day } of db.all('SELECT DISTINCT day FROM (SELECT day FROM shop_sales WHERE shop=? UNION SELECT day FROM shop_refunds WHERE shop=? UNION SELECT day FROM shop_takes WHERE shop=?)', s.org, s.org, s.org)) {
      const r = dayReport(db, shop, day);
      if (r.difference || r.checks.some((c) => c.records !== c.journal)) flag('day-differs-from-journal', `${s.org} ${day}`);
    }
  }
  return bad;
}
