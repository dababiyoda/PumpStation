import { randomInt } from 'node:crypto';
import { A } from '../../core/agreement.mjs';
import { AT, B, HEX, I, ID, L, O, Opt, S, T } from '../../core/fields.mjs';
import { P, eligible, find } from '../../core/identity.mjs';
import { settle } from '../../core/settle.mjs';
import { when } from '../../core/shared.mjs';
import { DAY, MIN, digest, id, need, sha, token } from '../../core/util.mjs';
import { SHOP, acting, begin, deal, endEs, guess, lineText, member, price, priceDigest, seeing, stock, stranger, tellBuyer, tipTaker, tippable, usd } from './base.mjs';
import { LINES } from './orders.mjs';
import { record, taxIn } from './sales.mjs';

/**
 * Paying at the counter, and paying a bill later. A code or a tag carries only a short-lived request. A
 * person still looks at who, why and exactly how much, and says yes to that and nothing else.
 */
const TIP = { tip: Opt(I(0, 100_000_00), 0), tipTo: Opt(ID) };
const OFF = Opt(O({ name: S(2, 40), amount: I(1, 100_000_000_00) }));

/** Set aside and paid in one step, because the buyer is standing there. It is still an agreement with a record. */
function payNow(ctx, shop, { kind, source, title, es, scope, bill, basis, person, lines, discounts }) {
  const t = deal(ctx, { kind: 'checkout', title, scope, doneWhen: 'You approve this exact amount. It is paid at once.', other: { title: es, scope, doneWhen: 'Apruebas este monto exacto. Se paga en el momento.', machine: false }, amount: bill.total, dueAt: ctx.now + DAY, lines, discounts, tax: { label: shop.taxLabel, amount: bill.tax } }, {
    payer: ctx.actor,
    performer: shop.org,
    payees: [{ who: shop.org, amount: bill.goods }, ...(bill.tip ? [{ who: bill.tipTo, amount: bill.tip }] : [])],
  });
  const a = A.create(ctx, { kind: 'checkout', t, source, consents: [{ who: ctx.actor, basis: 'direct', person: ctx.person }, { who: shop.org, basis, person }, ...(bill.tip ? [{ who: bill.tipTo, basis: 'tips on', person: bill.tipTo }] : [])] });
  ctx.hook('money.commit', ctx.actor, 'USD', bill.total);
  settle.reserve(ctx, { source: a.id, payer: ctx.actor, asset: 'USD', amount: bill.total });
  begin(ctx, a);
  A.pay(ctx, a, t.payees, 'checkout');
  A.close(ctx, a, 'paid', { paid: t.payees });
  record(ctx, a, { shop: shop.org, kind, person, tax: bill.tax, taxLabel: shop.taxLabel, tipTo: bill.tipTo, title, es, lines, discounts, source });
  SHOP.touch(ctx, shop.org);
  return a.id;
}

/* ---------- the till ---------- */
const readCharge = (c) => c && { ...c, ask: JSON.parse(c.ask) };
const liveState = (c, now) => (c.state === 'open' && now >= c.expires_at ? 'expired' : c.state);
const ONE = { charge: Opt(ID), key: Opt(S(20, 60)) };
/** A request opens for whoever holds its link, whoever typed its code, and the people at the till. */
function chargeFor(ctx, f) {
  const c = readCharge(f.key ? ctx.db.get('SELECT * FROM shop_charges WHERE secret=?', sha(f.key)) : ctx.db.get('SELECT * FROM shop_charges WHERE id=?', f.charge ?? ''));
  const ok = c && (f.key || c.payer === ctx.actor || c.shop === ctx.actor || (ctx.person && ctx.db.get('SELECT 1 FROM shop_charge_seen WHERE charge=? AND person=?', c.id, ctx.person)));
  need(ok, 'NOT_FOUND', 'This payment request does not exist. Ask the seller for a new code.', 'Esta solicitud de pago no existe. Pide un código nuevo a quien vende.', { status: 404 });
  return c;
}
/** Exactly what this person would pay. Prices are read again now, so the amount shown is the amount charged. */
function bill(ctx, shop, c, f) {
  const { ask } = c;
  let b;
  if (ask.lines) b = price(ctx, shop, ask, ctx.actor);
  else {
    const amount = ask.amount ?? f.amount;
    if (!amount) return null;
    const off = ask.off?.amount ?? 0;
    b = { lines: [{ item: null, name: c.reason, es: '', qty: 1, unit: amount, tax: ask.tax, off, options: [], counted: false, gone: 0 }], subtotal: amount, discounts: ask.off ? [{ name: ask.off.name, es: '', amount: off }] : [], tax: ask.tax, taxLabel: shop.taxLabel, goods: amount - off + ask.tax };
  }
  need(!f.tip || ask.tips, 'TIP', 'This request does not take a tip.', 'Esta solicitud no acepta propina.', { status: 400 });
  if (f.tip) tipTaker(ctx, shop, f.tipTo);
  const out = { ...b, tip: f.tip, tipTo: f.tip ? f.tipTo : null, total: b.goods + f.tip };
  return { ...out, digest: priceDigest('charge', { charge: c.id, payee: shop.org, reason: c.reason, payer: ctx.actor ?? null, ...out }) };
}

export const commands = {
  /** The link, QR, tag and typed code are the same request. Each is shown once and only its hash is kept. */
  'shop.charge': {
    scope: 'work',
    org: 'sell',
    fields: { reason: S(2, 80), amount: Opt(I(1, 100_000_000_00)), lines: Opt(LINES), tax: Opt(I(0, 100_000_000_00), 0), off: OFF, tips: Opt(B, false), to: Opt(S(3, 64)), minutes: Opt(I(1, 60), 10) },
    run(ctx, f) {
      const shop = acting(ctx);
      need(shop.state === 'on', 'CLOSED', 'This shop is closed for good.', 'Esta tienda cerró definitivamente.');
      need(!(f.amount && f.lines) && (f.amount || (!f.off && !(f.lines && f.tax))), 'INPUT', 'Type an amount or choose items, not both.', 'Escribe un monto o elige productos, no ambos.', { status: 400 });
      need(!f.off || f.off.amount < f.amount, 'INPUT', 'The discount cannot cover the whole price.', 'El descuento no puede cubrir todo el precio.', { status: 400 });
      const to = f.to ? find(ctx, f.to).id : null;
      need(to !== shop.org, 'SAME_PARTY', 'Choose someone else to pay this.', 'Elige a otra persona para pagar.', { status: 400 });
      const ask = f.lines ? { lines: f.lines, tips: f.tips } : { amount: f.amount ?? null, tax: f.tax, off: f.off ?? null, tips: f.tips };
      if (f.lines) price(ctx, shop, ask, to);
      const c = id('ch');
      const key = token(24);
      let code;
      do code = String(randomInt(1_000_000)).padStart(6, '0');
      while (ctx.db.get("SELECT 1 FROM shop_charges WHERE code=? AND state='open' AND expires_at>?", sha('till:' + code), ctx.now));
      const until = ctx.now + f.minutes * MIN;
      ctx.db.run("INSERT INTO shop_charges(id,shop,person,payer,reason,ask,secret,code,state,at,expires_at) VALUES(?,?,?,?,?,?,?,?,'open',?,?)", c, shop.org, ctx.person, to, f.reason, JSON.stringify(ask), sha(key), sha('till:' + code), ctx.now, until);
      if (to) tellBuyer(ctx, to, c, `${SHOP.name(ctx.db, shop.org)} asks you to pay: ${f.reason}.`, `${SHOP.name(ctx.db, shop.org)} te pide pagar: ${f.reason}.`);
      SHOP.touch(ctx, shop.org);
      ctx.once = { key, code };
      return { charge: c, until };
    },
  },
  'shop.charge_cancel': {
    scope: 'exit',
    safe: true,
    org: 'sell',
    fields: { charge: ID },
    run(ctx, f) {
      const shop = acting(ctx);
      need(ctx.db.run("UPDATE shop_charges SET state='cancelled' WHERE id=? AND shop=? AND state='open'", f.charge, shop.org).changes, 'STATE', 'That request was already paid or withdrawn.', 'Esa solicitud ya se pagó o se retiró.');
      SHOP.touch(ctx, shop.org);
      return { charge: f.charge };
    },
  },
  /** Typing the six digits. Wrong tries are counted, because a short code can be guessed and a link cannot. */
  'shop.charge_open': {
    scope: 'work',
    org: 'hire',
    fields: { code: S(6, 6, { pattern: /^\d{6}$/ }) },
    run(ctx, f) {
      const g = guess(ctx, 'till:' + ctx.person, 8, 15 * MIN);
      const c = ctx.db.get("SELECT * FROM shop_charges WHERE code=? AND state='open' AND expires_at>?", sha('till:' + f.code), ctx.now);
      if (!c) {
        g.miss();
        ctx.fail('CODE', 'No payment is waiting under that code. Check the six numbers, or ask for a new one.', 'No hay ningún pago con ese código. Revisa los seis números o pide uno nuevo.', { commit: true, status: 404 });
      }
      ctx.db.run('INSERT INTO shop_charge_seen VALUES(?,?,?) ON CONFLICT DO NOTHING', c.id, ctx.person, ctx.now);
      ctx.emit({ charge: c.id });
      return { charge: c.id };
    },
  },
  /** The only step that moves money. It names the exact amount this person saw, and it can succeed once. */
  'shop.charge_pay': {
    scope: 'money',
    org: 'hire',
    fields: { ...ONE, amount: Opt(I(1, 100_000_000_00)), ...TIP, digest: HEX },
    run(ctx, f) {
      const c = chargeFor(ctx, f);
      const shop = SHOP.get(ctx.db, c.shop);
      ctx.emit({ charge: c.id, shop: c.shop });
      need(c.state !== 'paid', 'PAID', c.paid_by === ctx.actor ? 'You already paid this. You were not charged again.' : 'Someone else already paid this. You were not charged.', c.paid_by === ctx.actor ? 'Ya pagaste esto. No se te cobró otra vez.' : 'Alguien más ya pagó esto. No se te cobró.', { detail: c.paid_by === ctx.actor ? { sale: c.sale } : undefined });
      need(liveState(c, ctx.now) === 'open', 'EXPIRED', 'This request is no longer open. Ask the seller for a new code. You were not charged.', 'Esta solicitud ya no está abierta. Pide un código nuevo. No se te cobró.');
      need(!c.payer || c.payer === ctx.actor, 'NOT_YOURS', 'This request is for someone else. You were not charged.', 'Esta solicitud es para otra persona. No se te cobró.', { status: 403 });
      need(SHOP.scopes(ctx.db, shop.org, c.person).includes('sell') && shop.state === 'on', 'EXPIRED', 'The person who made this request no longer sells here. Ask for a new code. You were not charged.', 'Quien hizo esta solicitud ya no vende aquí. Pide un código nuevo. No se te cobró.');
      stranger(ctx, shop);
      need(c.person !== ctx.person, 'SAME_PARTY', 'You made this request. Someone else at the shop has to charge you.', 'Tú hiciste esta solicitud. Otra persona de la tienda debe cobrarte.');
      const b = bill(ctx, shop, c, f);
      need(b?.digest === f.digest, 'STALE', `The amount changed. It is ${usd(b?.total ?? 0)[0]} now. Look again before you pay.`, `El monto cambió. Ahora son ${usd(b?.total ?? 0)[1]}. Míralo otra vez antes de pagar.`, { detail: { total: b?.total } });
      if (b.lines.some((l) => l.adult)) need(eligible(ctx.db, ctx.person, ['adult'], ctx.now).ok, 'ADULT', 'One of these items is only for people 18 or older. Confirm your age in your profile first.', 'Uno de estos productos es solo para mayores de 18 años. Primero confirma tu edad en tu perfil.', { status: 403, detail: { missing: ['adult'] } });
      need(ctx.db.run("UPDATE shop_charges SET state='paid',paid_by=?,paid_at=? WHERE id=? AND state='open'", ctx.actor, ctx.now, c.id).changes === 1, 'PAID', 'This was already paid.', 'Esto ya se pagó.');
      for (const l of b.lines) if (l.counted) stock(ctx, l.item, { hand: -l.qty, why: 'sold', ref: c.id });
      const name = SHOP.name(ctx.db, shop.org);
      const sale = payNow(ctx, shop, { kind: 'checkout', source: c.id, title: `${name}: ${c.reason}`, es: `${name}: ${c.reason}`, scope: b.lines.map((l) => lineText(l)).join('\n'), bill: b, basis: 'checkout', person: c.person, lines: b.lines, discounts: b.discounts });
      ctx.db.run('UPDATE shop_charges SET sale=? WHERE id=?', sale, c.id);
      return { sale, paid: b.total, to: name };
    },
  },
  /** A bill with a due date. It can be paid at once or in parts, and never for more than is left. */
  'shop.invoice': {
    scope: 'work',
    org: 'sell',
    fields: { to: S(3, 64), title: S(3, 80), lines: L(O({ name: S(1, 80), qty: I(1, 9999), unit: I(1, 100_000_000_00) }), 40, 1), off: OFF, tax: Opt(I(0, 100_000_000_00), 0), dueAt: AT, note: Opt(T(0, 500), '') },
    run(ctx, f) {
      const shop = acting(ctx);
      const to = find(ctx, f.to);
      need(to.id !== shop.org && to.id !== ctx.person, 'SAME_PARTY', 'Send the bill to someone else.', 'Envía la factura a otra persona.', { status: 400 });
      need(!ctx.hook('contact.blocked', shop.org, to.id).some(Boolean), 'NOT_ALLOWED', 'You cannot send this person a bill.', 'No puedes enviar una factura a esta persona.', { status: 403 });
      need(f.dueAt > ctx.now, 'INPUT', 'The due date must be in the future.', 'La fecha de pago debe ser futura.', { status: 400 });
      const subtotal = f.lines.reduce((a, l) => a + l.qty * l.unit, 0);
      need(!f.off || f.off.amount < subtotal, 'INPUT', 'The discount cannot cover the whole bill.', 'El descuento no puede cubrir toda la factura.', { status: 400 });
      const total = subtotal - (f.off?.amount ?? 0) + f.tax;
      const v = id('iv');
      const number = ctx.db.val('SELECT COUNT(*) FROM shop_invoices WHERE shop=?', shop.org) + 1;
      ctx.db.run("INSERT INTO shop_invoices(id,shop,payer,person,number,title,lines,off,tax,tax_label,total,due_at,note,state,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'open',?)", v, shop.org, to.id, ctx.person, number, f.title, JSON.stringify(f.lines), f.off ? JSON.stringify(f.off) : null, f.tax, shop.taxLabel, total, f.dueAt, f.note, ctx.now);
      ctx.timer(v, 'shop.invoice_due', f.dueAt);
      tellBuyer(ctx, to.id, v, `${SHOP.name(ctx.db, shop.org)} sent you a bill: ${f.title}, ${usd(total)[0]}. Due ${when(f.dueAt, 'en', shop.tz)}.`, `${SHOP.name(ctx.db, shop.org)} te envió una factura: ${f.title}, ${usd(total)[1]}. Vence ${endEs(f.dueAt, shop.tz)}.`);
      SHOP.touch(ctx, shop.org);
      return { invoice: v, number, total };
    },
  },
  'shop.invoice_void': {
    scope: 'exit',
    safe: true,
    org: 'sell',
    fields: { invoice: ID, why: S(3, 200) },
    run(ctx, f) {
      const shop = acting(ctx);
      const v = ctx.db.get('SELECT * FROM shop_invoices WHERE id=? AND shop=?', f.invoice, shop.org);
      need(v?.state === 'open', 'STATE', 'That bill is not open.', 'Esa factura no está abierta.');
      ctx.db.run("UPDATE shop_invoices SET state='void',why=? WHERE id=?", f.why, v.id);
      ctx.untimer(v.id);
      tellBuyer(ctx, v.payer, v.id, `Bill ${v.number} was withdrawn. You do not owe the rest: ${f.why}`, `La factura ${v.number} se retiró. No debes el resto: ${f.why}`);
      return { invoice: v.id, paid: v.paid };
    },
  },
  'shop.invoice_pay': {
    scope: 'money',
    org: 'hire',
    fields: { invoice: ID, amount: I(1), digest: HEX },
    run(ctx, f) {
      const v = ctx.db.get('SELECT * FROM shop_invoices WHERE id=?', f.invoice);
      need(v?.payer === ctx.actor, 'NOT_FOUND', 'That bill was not found.', 'No se encontró esa factura.', { status: 404 });
      need(v.state === 'open', 'STATE', v.state === 'paid' ? 'This bill is already paid in full.' : 'This bill was withdrawn. You do not owe it.', v.state === 'paid' ? 'Esta factura ya está pagada.' : 'Esta factura se retiró. No la debes.');
      need(f.amount <= v.total - v.paid, 'LIMIT', `Only ${usd(v.total - v.paid)[0]} is left on this bill.`, `De esta factura solo quedan ${usd(v.total - v.paid)[1]}.`, { status: 400 });
      need(payDigest(v, f.amount) === f.digest, 'STALE', 'Part of this bill was just paid. Look again before you pay.', 'Se acaba de pagar una parte de esta factura. Mírala otra vez antes de pagar.');
      const shop = SHOP.get(ctx.db, v.shop);
      stranger(ctx, shop);
      ctx.emit({ invoice: v.id, shop: v.shop });
      const paid = v.paid + f.amount;
      const state = paid === v.total ? 'paid' : 'open';
      need(ctx.db.run('UPDATE shop_invoices SET paid=?,state=? WHERE id=? AND paid=?', paid, state, v.id, v.paid).changes === 1, 'STALE', 'Part of this bill was just paid.', 'Se acaba de pagar una parte de esta factura.');
      if (state === 'paid') ctx.untimer(v.id);
      const name = SHOP.name(ctx.db, shop.org);
      const part = f.amount < v.total;
      const tax = taxIn(v.tax, v.total, v.paid, paid);
      const title = `${name}: bill ${v.number}, ${v.title}`;
      const es = `${name}: factura ${v.number}, ${v.title}`;
      const lines = [{ item: null, name: part ? `Payment on bill ${v.number}` : v.title, es: part ? `Pago de la factura ${v.number}` : v.title, qty: 1, unit: f.amount - tax, tax, off: 0, options: [], counted: false, gone: 0 }];
      const sale = payNow(ctx, shop, { kind: 'invoice', source: v.id, title, es, scope: JSON.parse(v.lines).map((l) => `${l.qty} × ${l.name}`).join('\n'), bill: { goods: f.amount, tax, tip: 0, tipTo: null, total: f.amount }, basis: 'invoice', person: v.person, lines, discounts: [] });
      SHOP.tell(ctx, shop.org, 'treasury', `Bill ${v.number}: ${usd(f.amount)[0]} paid${state === 'paid' ? ', all done' : `, ${usd(v.total - paid)[0]} left`}.`, `Factura ${v.number}: pagaron ${usd(f.amount)[1]}${state === 'paid' ? ', completa' : `, quedan ${usd(v.total - paid)[1]}`}.`);
      return { sale, paid: f.amount, left: v.total - paid };
    },
  },
};
const payDigest = (v, amount) => digest('ps.shop.invoice.v1', { invoice: v.id, payee: v.shop, payer: v.payer, total: v.total, before: v.paid, amount });

export const timers = {
  'shop.invoice_due'(ctx, ref) {
    const v = ctx.db.get('SELECT * FROM shop_invoices WHERE id=?', ref);
    if (v?.state !== 'open') return;
    const name = SHOP.name(ctx.db, v.shop);
    tellBuyer(ctx, v.payer, v.id, `Bill ${v.number} from ${name} is due. ${usd(v.total - v.paid)[0]} is left. No fee is added.`, `Venció la factura ${v.number} de ${name}. Quedan ${usd(v.total - v.paid)[1]}. No se agrega ningún cargo.`);
    SHOP.tell(ctx, v.shop, 'treasury', `Bill ${v.number} is past due.`, `La factura ${v.number} está vencida.`);
  },
};

const invoiceView = (ctx, v) => ({ ...v, lines: JSON.parse(v.lines), off: v.off && JSON.parse(v.off), left: v.total - v.paid, late: v.state === 'open' && ctx.now >= v.due_at, shopName: SHOP.name(ctx.db, v.shop), payerName: P.card(ctx.db, v.payer).name, payments: ctx.db.all('SELECT id,amount,at FROM shop_sales WHERE source=? ORDER BY at', v.id).map((s) => ({ ...s, returned: ctx.db.val('SELECT COALESCE(SUM(amount),0) FROM shop_refunds WHERE sale=?', s.id) })) });
export const views = {
  /** Anyone holding the link sees who asks, why and how much. Who paid is never shown to a stranger. */
  'shop.charge': {
    who: 'anyone',
    fields: { ...ONE, amount: Opt(I(1, 100_000_000_00)), ...TIP },
    run(ctx, f) {
      const c = chargeFor(ctx, f);
      const shop = SHOP.get(ctx.db, c.shop);
      const till = ctx.actor === c.shop;
      const state = liveState(c, ctx.now);
      const b = state === 'open' ? bill(ctx, shop, c, f) : null;
      return {
        id: c.id, state, reason: c.reason, now: ctx.now, until: c.expires_at, open: !c.ask.amount && !c.ask.lines, tips: c.ask.tips,
        shop: { id: shop.org, name: SHOP.name(ctx.db, shop.org), spot: shop.spot }, seller: P.card(ctx.db, c.person).name,
        forYou: !c.payer || c.payer === ctx.actor || till, named: c.payer && (till || c.payer === ctx.actor) ? P.card(ctx.db, c.payer).name : null,
        bill: b, regular: member(ctx.db, shop, ctx.actor),
        // Whoever is serving comes first, so a tip goes to them unless the buyer chooses someone else.
        tippable: c.ask.tips ? tippable(ctx.db, shop.org).sort((a, b) => (b.id === c.person) - (a.id === c.person)) : [],
        ...(state === 'paid' && (till || c.paid_by === ctx.actor) && { sale: c.sale, ...ctx.db.get('SELECT amount+tip AS paid,tip FROM shop_sales WHERE id=?', c.sale), paidBy: P.card(ctx.db, c.paid_by).name }),
      };
    },
  },
  'shop.charges': {
    fields: {},
    run(ctx) {
      const s = seeing(ctx, 'sell');
      return { now: ctx.now, charges: ctx.db.all('SELECT * FROM shop_charges WHERE shop=? AND person=? ORDER BY at DESC LIMIT 12', s.org, ctx.person).map((c) => ({ id: c.id, reason: c.reason, at: c.at, until: c.expires_at, state: liveState(c, ctx.now), sale: c.sale, paid: c.sale && ctx.db.val('SELECT amount+tip FROM shop_sales WHERE id=?', c.sale) })) };
    },
  },
  'shop.invoice': {
    fields: { invoice: ID, amount: Opt(I(1)) },
    run(ctx, f) {
      const v = ctx.db.get('SELECT * FROM shop_invoices WHERE id=?', f.invoice);
      const mine = v?.payer === ctx.actor;
      need(mine || (v?.shop === ctx.actor && ctx.membership?.scopes.some((s) => ['sell', 'treasury'].includes(s))), 'NOT_FOUND', 'That bill was not found.', 'No se encontró esa factura.', { status: 404 });
      const amount = Math.min(f.amount ?? v.total - v.paid, v.total - v.paid);
      return { ...invoiceView(ctx, v), mine, now: ctx.now, amount, digest: payDigest(v, amount) };
    },
  },
  'shop.invoices': {
    fields: {},
    run(ctx) {
      const s = seeing(ctx, 'sell', 'treasury');
      return { now: ctx.now, invoices: ctx.db.all("SELECT * FROM shop_invoices WHERE shop=? ORDER BY state<>'open',due_at LIMIT 100", s.org).map((v) => invoiceView(ctx, v)) };
    },
  },
};

export function audits(db) {
  const bad = [];
  for (const v of db.all('SELECT * FROM shop_invoices')) if (db.val('SELECT COALESCE(SUM(amount),0) FROM shop_sales WHERE source=?', v.id) !== v.paid || (v.state === 'paid') !== (v.paid === v.total)) bad.push({ check: 'bill-paid-figure', id: v.id });
  for (const c of db.all('SELECT c.id,c.state,COUNT(s.id) AS n,COUNT(CASE WHEN s.id=c.sale AND s.buyer=c.paid_by THEN 1 END) AS own FROM shop_charges c LEFT JOIN shop_sales s ON s.source=c.id GROUP BY c.id')) if (c.n !== (c.state === 'paid' ? 1 : 0) || c.own !== c.n) bad.push({ check: 'request-paid-once', id: c.id });
  return bad;
}
