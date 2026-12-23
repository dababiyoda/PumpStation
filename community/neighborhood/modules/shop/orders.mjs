import { randomInt } from 'node:crypto';
import { A } from '../../core/agreement.mjs';
import { AT, E, HEX, I, ID, L, O, Opt, S, T } from '../../core/fields.mjs';
import { P, eligible } from '../../core/identity.mjs';
import { settle } from '../../core/settle.mjs';
import { when } from '../../core/shared.mjs';
import { DAY, HOUR, MIN, need, sha } from '../../core/util.mjs';
import { SHOP, acting, dayOf, begin, deal, items, lineText, lineValue, notYours, openNow, paidTo, price, priceDigest, priced, member, seeing, stock, stranger, tellBuyer, tipTaker, tippable, usd } from './base.mjs';
import { record, saleOf } from './sales.mjs';

/**
 * Pickup orders. The buyer's money and the stock are set aside in one step. Nobody is paid until the buyer
 * shows a pickup code or says they have it. Every other ending gives the money and the stock back.
 */
const OPTIONS = Opt(L(S(3, 5, { pattern: /^\d{1,2}\.\d{1,2}$/ }), 20), []);
export const LINES = L(O({ item: ID, qty: I(1, 99), options: OPTIONS }), 40, 1);
const ORDER = { order: ID };
const CODE = 15 * MIN;
const OPEN = ['placed', 'accepted', 'ready'];

const read = (o) => o && { ...o, lines: JSON.parse(o.lines), discounts: JSON.parse(o.discounts), swap: o.swap && JSON.parse(o.swap) };
export const orders = { get: (db, x) => read(db.get('SELECT * FROM shop_orders WHERE id=?', x)) };
const kept = (l) => l.qty - l.gone;
const worth = (lines) => lines.reduce((a, l) => a + lineValue(l, kept(l)), 0);

/** Anything already due happens first, so a late tap finds the order as the clock left it. */
function load(ctx, x, side, states = OPEN) {
  ctx.settleDue(x);
  const o = orders.get(ctx.db, x);
  need(o && (side === 'buyer' ? o.buyer : o.shop) === ctx.actor, 'NOT_FOUND', 'That order was not found.', 'No se encontró ese pedido.', { status: 404 });
  const a = A.get(ctx.db, x);
  ctx.emit({ order: x, shop: o.shop });
  if (['review', 'decided'].includes(a.state)) ctx.fail('REVIEW', 'An independent person is deciding this order. The money stays set aside until then.', 'Una persona independiente está decidiendo este pedido. El dinero sigue apartado hasta entonces.', { commit: true });
  if (!states.includes(o.state))
    ctx.fail('STATE', `Order ${o.number} is ${WORD[o.state][0]}, so that step is no longer open.`, `El pedido ${o.number} está ${WORD[o.state][1]}; ese paso ya no está disponible.`, { commit: true, detail: { state: o.state } });
  if (side === 'shop') notYours(ctx, o.buyer);
  return [a, o, SHOP.get(ctx.db, o.shop)];
}
const WORD = { placed: ['waiting for the shop', 'esperando a la tienda'], accepted: ['being prepared', 'en preparación'], ready: ['ready', 'listo'], collected: ['collected', 'recogido'], refused: ['refused', 'rechazado'], expired: ['expired', 'vencido'], cancelled: ['cancelled', 'cancelado'], decided: ['decided by a reviewer', 'decidido por una persona revisora'] };
const save = (ctx, o, patch) => {
  const keys = Object.keys(patch);
  ctx.db.run(`UPDATE shop_orders SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`, ...keys.map((k) => (patch[k] && typeof patch[k] === 'object' ? JSON.stringify(patch[k]) : patch[k])), o.id);
  Object.assign(o, patch);
};
const words = (shop, number, lines) => ({
  title: `Order ${number} from ${shop}`,
  scope: `Pick up at ${shop}:\n${lines.map((l) => lineText(l)).join('\n')}`,
  doneWhen: 'You collect it and show your pickup code, or say you have it.',
  other: { title: `Pedido ${number} de ${shop}`, scope: `Recoger en ${shop}:\n${lines.map((l) => lineText(l, 'es')).join('\n')}`, doneWhen: 'Lo recoges y muestras tu código, o dices que ya lo tienes.', machine: false },
});

/** The whole price for this buyer right now, with a digest over everything they would be agreeing to. */
export function quote(ctx, shop, f) {
  const p = price(ctx, shop, f, ctx.actor);
  const total = p.goods + f.tip;
  if (f.tip) tipTaker(ctx, shop, f.tipTo);
  need(p.goods > 0, 'INPUT', 'This order costs nothing. Ask at the counter.', 'Este pedido no cuesta nada. Pide en el mostrador.', { status: 400 });
  need(p.goods >= shop.minOrder, 'MINIMUM', `Orders here start at ${usd(shop.minOrder)[0]}.`, `Aquí los pedidos son desde ${usd(shop.minOrder)[1]}.`, { status: 400 });
  // What the shop keeps when an order it made ready is never collected. It is on screen before anyone pays.
  const keep = Math.floor((p.goods * shop.keepPct) / 100);
  const out = { ...p, tip: f.tip, tipTo: f.tip ? f.tipTo : null, total, keep };
  return { ...out, digest: priceDigest('quote', { shop: shop.org, buyer: ctx.actor ?? null, note: f.note, ...out }) };
}
const takes = (shop, at) => shop.state === 'on' && !shop.paused && openNow(shop.hours, at, shop.tz);
/** Give back whatever a proposed swap was holding. */
function dropSwap(ctx, a, o) {
  if (!o.swap) return;
  if (o.swap.to.counted) stock(ctx, o.swap.to.item, { held: -kept(o.swap.to), why: 'swap-ended', ref: o.id });
  A.set(ctx, a, { pending: null });
  save(ctx, o, { swap: null });
}
/** Take `n` of one line out of the order and return exactly what they cost. */
function leaveOut(ctx, a, o, i, n) {
  const l = o.lines[i];
  const back = lineValue(l, kept(l)) - lineValue(l, kept(l) - n);
  l.gone += n;
  if (l.counted) stock(ctx, l.item, { hand: -n, held: -n, why: 'missing', ref: o.id });
  save(ctx, o, { lines: o.lines, changed: 1, parts: o.parts + 1 });
  settle.refund(ctx, a.id, `part${o.parts}`, back);
  return back;
}
/** Handed over and paid. A tip for someone who has since left the shop goes back to the buyer. */
function finish(ctx, a, o, shop) {
  need(!o.swap, 'SWAP', 'Answer the suggested replacement first.', 'Primero responde al reemplazo sugerido.');
  const goods = worth(o.lines);
  const tip = o.tip && ctx.db.get('SELECT 1 FROM members WHERE org=? AND person=? AND joined_at IS NOT NULL AND ended_at IS NULL', shop.org, o.tip_to) ? o.tip : 0;
  A.pay(ctx, a, [{ who: shop.org, amount: goods }, ...(tip ? [{ who: o.tip_to, amount: tip }] : [])], 'order');
  if (o.tip && !tip) settle.refund(ctx, a.id, 'tip', o.tip);
  A.close(ctx, a, 'paid', { paid: [{ who: shop.org, amount: goods }] });
  SHOP.touch(ctx, shop.org);
  tellBuyer(ctx, o.buyer, a.id, `Collected. ${usd(goods + tip)[0]} was paid to ${SHOP.name(ctx.db, shop.org)}.`, `Recogido. Se pagaron ${usd(goods + tip)[1]} a ${SHOP.name(ctx.db, shop.org)}.`, 'settled');
  return { order: o.id, state: 'collected', paid: goods, tip };
}
/** A cancelled order returns everything, except the part the buyer agreed the shop keeps once it was made. */
function owes(ctx, o) {
  const late = o.state === 'accepted' && ctx.now > o.ready_by;
  return ['accepted', 'ready'].includes(o.state) && !o.changed && !late ? o.keep : 0;
}

export const commands = {
  'shop.order': {
    scope: 'money',
    org: 'hire',
    fields: { shop: ID, lines: LINES, tip: Opt(I(0, 100_000_00), 0), tipTo: Opt(ID), note: Opt(S(0, 200), ''), seenAt: AT, digest: HEX },
    run(ctx, f) {
      const shop = SHOP.need(ctx.db, f.shop);
      ctx.emit({ shop: shop.org });
      // A phone that was offline sends what it kept. Lunch ordered at noon must not arrive at the shop at five.
      need(Math.abs(ctx.now - f.seenAt) < 15 * MIN, 'STALE', 'You looked at this order a while ago. Look again before you send it. Nothing was charged.', 'Viste este pedido hace rato. Míralo otra vez antes de enviarlo. No se cobró nada.');
      need(takes(shop, ctx.now), 'CLOSED', 'This shop is not taking orders right now. Nothing was charged.', 'Esta tienda no recibe pedidos en este momento. No se cobró nada.');
      stranger(ctx, shop);
      const q = quote(ctx, shop, f);
      need(q.digest === f.digest, 'STALE', `The price or the menu changed while you were ordering. It is ${usd(q.total)[0]} now. Nothing was charged.`, `El precio o el menú cambió mientras pedías. Ahora son ${usd(q.total)[1]}. No se cobró nada.`, { detail: { total: q.total } });
      if (q.lines.some((l) => l.adult)) need(eligible(ctx.db, ctx.person, ['adult'], ctx.now).ok, 'ADULT', 'One of these items is only for people 18 or older. Confirm your age in your profile, or take it out of the order.', 'Uno de estos productos es solo para mayores de 18 años. Confirma tu edad en tu perfil o quítalo del pedido.', { status: 403, detail: { missing: ['adult'] } });
      need(ctx.db.val("SELECT COUNT(*) FROM shop_orders WHERE shop=? AND buyer=? AND state IN ('placed','accepted','ready')", shop.org, ctx.actor) < 3, 'LIMIT', 'You already have three open orders here. Collect or cancel one first.', 'Ya tienes tres pedidos abiertos aquí. Recoge o cancela uno primero.');
      const day = dayOf(ctx.now, shop.tz);
      const number = ctx.db.val('SELECT COUNT(*) FROM shop_orders WHERE shop=? AND day=?', shop.org, day) + 1;
      const name = SHOP.name(ctx.db, shop.org);
      const t = deal(ctx, { kind: 'order', ...words(name, number, q.lines), amount: q.total, dueAt: ctx.now + DAY, lateCancelPay: q.keep, lines: q.lines, discounts: q.discounts, tax: { label: shop.taxLabel, amount: q.tax } }, {
        payer: ctx.actor,
        performer: shop.org,
        payees: [{ who: shop.org, amount: q.goods }, ...(q.tip ? [{ who: q.tipTo, amount: q.tip }] : [])],
      });
      const a = A.create(ctx, { kind: 'order', t, source: shop.org, consents: [{ who: ctx.actor, basis: 'direct', person: ctx.person }, ...(q.tip ? [{ who: q.tipTo, basis: 'tips on', person: q.tipTo }] : [])] });
      ctx.hook('money.commit', ctx.actor, 'USD', q.total);
      settle.reserve(ctx, { source: a.id, payer: ctx.actor, asset: 'USD', amount: q.total });
      const by = ctx.now + shop.acceptMin * MIN;
      ctx.db.run("INSERT INTO shop_orders(id,shop,buyer,day,number,state,lines,discounts,tax_label,tip,tip_to,keep,note,placed_at,accept_by) VALUES(?,?,?,?,?,'placed',?,?,?,?,?,?,?,?,?)", a.id, shop.org, ctx.actor, day, number, JSON.stringify(q.lines), JSON.stringify(q.discounts), shop.taxLabel, q.tip, q.tipTo, q.keep, f.note, ctx.now, by);
      for (const l of q.lines) if (l.counted) stock(ctx, l.item, { held: l.qty, why: 'order', ref: a.id });
      ctx.timer(a.id, 'shop.unanswered', by);
      SHOP.tell(ctx, shop.org, 'sell', `New order ${number}: ${usd(q.goods)[0]}. Answer before ${when(by, 'en', shop.tz)}.`, `Pedido nuevo ${number}: ${usd(q.goods)[1]}. Responde antes de ${when(by, 'es', shop.tz)}.`);
      return { order: a.id, number, held: q.total, acceptBy: by };
    },
  },
  'shop.order_accept': {
    scope: 'work',
    org: 'sell',
    fields: { ...ORDER, minutes: I(1, 1200) },
    run(ctx, f) {
      const shop = acting(ctx);
      const [a, o] = load(ctx, f.order, 'shop', ['placed']);
      A.consent(ctx, a, 1, shop.org);
      const readyBy = ctx.now + f.minutes * MIN;
      const by = readyBy + shop.holdMin * MIN;
      begin(ctx, a);
      ctx.untimer(a.id);
      ctx.timer(a.id, 'shop.uncollected', by);
      save(ctx, o, { state: 'accepted', by: ctx.person, accepted_at: ctx.now, ready_by: readyBy, collect_by: by });
      tellBuyer(ctx, o.buyer, a.id, `Order ${o.number} accepted. Ready about ${when(readyBy, 'en', shop.tz)}.`, `Pedido ${o.number} aceptado. Listo cerca de ${when(readyBy, 'es', shop.tz)}.`);
      SHOP.touch(ctx, shop.org);
      return { order: o.id, state: 'accepted', readyBy, collectBy: by };
    },
  },
  'shop.order_ready': {
    scope: 'work',
    org: 'sell',
    fields: ORDER,
    run(ctx, f) {
      const shop = acting(ctx);
      const [a, o] = load(ctx, f.order, 'shop', ['accepted']);
      const by = Math.max(o.collect_by, ctx.now + shop.holdMin * MIN);
      save(ctx, o, { state: 'ready', ready_at: ctx.now, collect_by: by });
      ctx.timer(a.id, 'shop.uncollected', by);
      tellBuyer(ctx, o.buyer, a.id, `Order ${o.number} is ready. Collect it before ${when(by, 'en', shop.tz)}.`, `El pedido ${o.number} está listo. Recógelo antes de ${when(by, 'es', shop.tz)}.`);
      SHOP.touch(ctx, shop.org);
      return { order: o.id, state: 'ready', collectBy: by };
    },
  },
  /** The shop says no, before or after accepting. Everything goes back either way. */
  'shop.order_refuse': {
    scope: 'exit',
    safe: true,
    org: 'sell',
    fields: { ...ORDER, why: S(3, 200) },
    run(ctx, f) {
      acting(ctx);
      const [a, o] = load(ctx, f.order, 'shop');
      const back = settle.left(ctx.db, a.id);
      save(ctx, o, { why: f.why });
      settle.refund(ctx, a.id, 'refused');
      A.close(ctx, a, o.state === 'placed' ? 'declined' : 'cancelled');
      SHOP.touch(ctx, o.shop);
      tellBuyer(ctx, o.buyer, a.id, `The shop could not make order ${o.number}: ${f.why} ${usd(back)[0]} is back with you.`, `La tienda no pudo hacer el pedido ${o.number}: ${f.why} ${usd(back)[1]} volvieron a ti.`);
      return { order: o.id, state: 'refused', returned: back };
    },
  },
  /** `keep` is the amount the buyer was shown. If it no longer matches, nothing is cancelled. */
  'shop.order_cancel': {
    scope: 'exit',
    safe: true,
    org: 'hire',
    fields: { ...ORDER, keep: Opt(I(0), 0) },
    run(ctx, f) {
      const [a, o] = load(ctx, f.order, 'buyer');
      need(a.state !== 'submitted', 'STATE', 'The shop says you already have this order. Say you have it, or ask an independent person to decide.', 'La tienda dice que ya tienes este pedido. Di que lo tienes o pide que decida una persona independiente.');
      const keep = owes(ctx, o);
      need(f.keep === keep, 'KEEP', keep ? `The shop already made this, so it keeps ${usd(keep)[0]}, as shown when you ordered.` : 'You can cancel this for free now.', keep ? `La tienda ya lo preparó, así que se queda con ${usd(keep)[1]}, como se indicó al pedir.` : 'Ahora puedes cancelarlo gratis.', { detail: { keep } });
      if (keep) A.pay(ctx, a, [{ who: o.shop, amount: keep }], 'keep');
      const back = settle.left(ctx.db, a.id);
      settle.refund(ctx, a.id, 'cancelled');
      A.close(ctx, a, 'cancelled');
      SHOP.tell(ctx, o.shop, 'sell', `Order ${o.number} was cancelled by the buyer.`, `El comprador canceló el pedido ${o.number}.`);
      return { order: o.id, state: 'cancelled', returned: back, kept: keep };
    },
  },
  /** Some of it is not there. The buyer gets that part back now and may still cancel the rest for free. */
  'shop.order_missing': {
    scope: 'work',
    org: 'sell',
    fields: { ...ORDER, line: I(0, 39), n: I(1, 99) },
    run(ctx, f) {
      acting(ctx);
      const [a, o] = load(ctx, f.order, 'shop', ['accepted', 'ready']);
      const l = o.lines[f.line];
      need(l && f.n <= kept(l) && a.state === 'active', 'INPUT', 'Check which item and how many are missing.', 'Revisa qué producto falta y cuántos.', { status: 400 });
      need(o.lines.some((x, i) => kept(x) > (i === f.line ? f.n : 0)), 'INPUT', 'Nothing would be left in this order. Refuse it instead, so everything goes back.', 'No quedaría nada en este pedido. Mejor recházalo y se devuelve todo.', { status: 400 });
      if (o.swap?.line === f.line) dropSwap(ctx, a, o);
      const back = leaveOut(ctx, a, o, f.line, f.n);
      tellBuyer(ctx, o.buyer, a.id, `The shop is out of ${f.n} × ${l.name}. ${usd(back)[0]} is back with you. You can still cancel the rest for free.`, `A la tienda le faltan ${f.n} × ${l.es || l.name}. ${usd(back)[1]} volvieron a ti. Aún puedes cancelar el resto gratis.`);
      return { order: o.id, returned: back };
    },
  },
  /** Suggest something else for one line. It is only a question until the buyer says yes. */
  'shop.order_swap': {
    scope: 'work',
    org: 'sell',
    fields: { ...ORDER, line: I(0, 39), item: ID, options: OPTIONS },
    run(ctx, f) {
      const shop = acting(ctx);
      const [a, o] = load(ctx, f.order, 'shop', ['accepted', 'ready']);
      const l = o.lines[f.line];
      need(l && kept(l) > 0 && a.state === 'active' && !o.swap, 'STATE', 'There is already a suggestion waiting, or that line is gone.', 'Ya hay una sugerencia pendiente o esa línea ya no está.');
      need(l.item !== f.item, 'INPUT', 'Choose a different item.', 'Elige otro producto.', { status: 400 });
      const to = priced(ctx, shop, { item: f.item, qty: kept(l), options: f.options }, member(ctx.db, shop, o.buyer));
      need(!to.adult || l.adult, 'INPUT', 'An 18+ item cannot replace something else.', 'Un producto para mayores de 18 no puede reemplazar a otro.', { status: 400 });
      const next = o.lines.map((x, i) => (i === f.line ? to : x));
      const goods = worth(next);
      const was = A.terms(ctx.db, a);
      const t = { ...was, ...words(SHOP.name(ctx.db, shop.org), o.number, next.filter(kept).map((x) => ({ ...x, qty: kept(x) }))), lines: next, tax: { ...was.tax, amount: next.reduce((x, y) => x + kept(y) * y.tax, 0) }, amount: goods + o.tip, lateCancelPay: 0, payees: was.payees.map((p) => (p.who === shop.org ? { ...p, amount: goods } : p)) };
      const n = A.addVersion(ctx, a, t);
      A.set(ctx, a, { pending: n });
      A.consent(ctx, a, n, shop.org);
      if (o.tip) A.consent(ctx, a, n, o.tip_to, 'tips on', o.tip_to);
      if (to.counted) stock(ctx, to.item, { held: to.qty, why: 'swap', ref: o.id });
      const more = goods - worth(o.lines);
      save(ctx, o, { swap: { line: f.line, to, n, more, digest: A.version(ctx.db, a, n).digest } });
      const [en, es] = [lineText(to), lineText(to, 'es')];
      tellBuyer(ctx, o.buyer, a.id, `Instead of ${l.name}, the shop suggests ${en}. ${more > 0 ? `${usd(more)[0]} more.` : more < 0 ? `${usd(-more)[0]} less.` : 'Same price.'} Yes or no?`, `En vez de ${l.es || l.name}, la tienda sugiere ${es}. ${more > 0 ? `${usd(more)[1]} más.` : more < 0 ? `${usd(-more)[1]} menos.` : 'Mismo precio.'} ¿Sí o no?`);
      return { order: o.id, more, digest: o.swap.digest };
    },
  },
  'shop.order_swap_yes': {
    scope: 'money',
    org: 'hire',
    fields: { ...ORDER, digest: HEX },
    run(ctx, f) {
      const [a, o] = load(ctx, f.order, 'buyer', ['accepted', 'ready']);
      need(o.swap?.digest === f.digest, 'STALE', 'That suggestion changed or was withdrawn. Look again.', 'Esa sugerencia cambió o se retiró. Míralo otra vez.');
      const { line, to, n } = o.swap;
      const add = A.terms(ctx.db, a, n).amount - settle.left(ctx.db, a.id);
      if (add > 0) {
        ctx.hook('money.commit', ctx.actor, 'USD', add);
        settle.top(ctx, { source: a.id, amount: add });
      }
      A.consent(ctx, a, n, ctx.actor);
      A.amended(ctx, a, n);
      ctx.untimer(a.id, 'agreement.due');
      const l = o.lines[line];
      if (l.counted) stock(ctx, l.item, { hand: -kept(l), held: -kept(l), why: 'missing', ref: o.id });
      o.lines[line] = to;
      save(ctx, o, { lines: o.lines, swap: null, keep: 0 });
      SHOP.tell(ctx, o.shop, 'sell', `Order ${o.number}: the buyer said yes to ${lineText(to)}.`, `Pedido ${o.number}: aceptaron ${lineText(to, 'es')}.`);
      return { order: o.id, total: A.get(ctx.db, a.id).amount };
    },
  },
  /** No means leave it out and give that part back. */
  'shop.order_swap_no': {
    scope: 'exit',
    safe: true,
    org: 'hire',
    fields: ORDER,
    run(ctx, f) {
      const [a, o] = load(ctx, f.order, 'buyer', ['accepted', 'ready']);
      need(o.swap, 'STATE', 'There is no suggestion waiting.', 'No hay ninguna sugerencia pendiente.');
      const { line } = o.swap;
      const only = o.lines.every((x, i) => i === line || !kept(x));
      dropSwap(ctx, a, o);
      const back = leaveOut(ctx, a, o, line, kept(o.lines[line]));
      if (only) {
        settle.refund(ctx, a.id, 'cancelled');
        A.close(ctx, a, 'cancelled');
      }
      SHOP.tell(ctx, o.shop, 'sell', `Order ${o.number}: the buyer said no. Leave that item out.`, `Pedido ${o.number}: dijeron que no. Deja fuera ese producto.`);
      return { order: o.id, returned: back, state: only ? 'cancelled' : o.state };
    },
  },
  /** The code is the buyer's yes to pay. It is shown once, works once and stops working in 15 minutes. */
  'shop.order_code': {
    scope: 'money',
    safe: true,
    org: 'hire',
    fields: ORDER,
    run(ctx, f) {
      const [, o] = load(ctx, f.order, 'buyer', ['accepted', 'ready']);
      need(!o.swap, 'SWAP', 'Answer the suggested replacement first.', 'Primero responde al reemplazo sugerido.');
      const code = String(randomInt(10_000)).padStart(4, '0');
      save(ctx, o, { code: sha(`${o.id}:${code}`), code_until: ctx.now + CODE, tries: 0 });
      ctx.once = { code };
      return { order: o.id, until: ctx.now + CODE };
    },
  },
  'shop.order_hand': {
    scope: 'work',
    safe: true,
    org: 'sell',
    fields: { ...ORDER, code: S(4, 4, { pattern: /^\d{4}$/ }) },
    run(ctx, f) {
      const shop = acting(ctx);
      const [a, o] = load(ctx, f.order, 'shop', ['accepted', 'ready']);
      need(o.code && ctx.now < o.code_until && o.tries < 5, 'CODE_OLD', 'That pickup code is no longer good. Ask the buyer to open the order again for a new one.', 'Ese código ya no sirve. Pide al comprador que abra el pedido otra vez para ver uno nuevo.');
      if (sha(`${o.id}:${f.code}`) !== o.code) {
        save(ctx, o, { tries: o.tries + 1 });
        ctx.fail('CODE', 'That is not the code for this order. Do not hand it over yet.', 'Ese no es el código de este pedido. No lo entregues todavía.', { commit: true, detail: { left: 5 - o.tries } });
      }
      save(ctx, o, { code: null, handed_by: ctx.person, handed_at: ctx.now });
      return finish(ctx, a, o, shop);
    },
  },
  /** The buyer walked away with it and never gave a code. This asks them; it does not pay the shop. */
  'shop.order_handed': {
    scope: 'work',
    org: 'sell',
    fields: { ...ORDER, note: T(3, 500) },
    run(ctx, f) {
      const shop = acting(ctx);
      const [a, o] = load(ctx, f.order, 'shop', ['accepted', 'ready']);
      need(a.state === 'active' && !o.swap, 'STATE', 'You already recorded this, or a replacement is waiting for an answer.', 'Ya lo registraste o hay un reemplazo esperando respuesta.');
      A.evidence(ctx, a, { kind: 'proof', text: f.note });
      const by = ctx.now + 48 * HOUR;
      A.set(ctx, a, { state: 'submitted', submitted_at: ctx.now, deadline: by });
      ctx.untimer(a.id);
      ctx.timer(a.id, 'agreement.review', by);
      save(ctx, o, { state: 'ready', ready_at: o.ready_at ?? ctx.now, handed_by: ctx.person, handed_at: ctx.now });
      tellBuyer(ctx, o.buyer, a.id, `${SHOP.name(ctx.db, shop.org)} says you have order ${o.number}. Say yes, or say what is wrong, before ${when(by, 'en', shop.tz)}.`, `${SHOP.name(ctx.db, shop.org)} dice que ya tienes el pedido ${o.number}. Confirma o di qué está mal antes de ${when(by, 'es', shop.tz)}.`);
      SHOP.touch(ctx, shop.org);
      return { order: o.id, answerBy: by };
    },
  },
  'shop.order_got': {
    scope: 'money',
    safe: true,
    org: 'hire',
    fields: ORDER,
    run(ctx, f) {
      const [a, o, shop] = load(ctx, f.order, 'buyer', ['accepted', 'ready']);
      save(ctx, o, { handed_at: o.handed_at ?? ctx.now, handed_by: o.handed_by ?? o.by });
      return finish(ctx, a, o, shop);
    },
  },
};

export const timers = {
  'shop.unanswered'(ctx, ref) {
    const o = orders.get(ctx.db, ref);
    if (o?.state !== 'placed') return;
    const a = A.get(ctx.db, ref);
    settle.refund(ctx, a.id, 'lapsed');
    A.close(ctx, a, 'lapsed');
    tellBuyer(ctx, o.buyer, a.id, 'The shop did not answer in time. All your money is back.', 'La tienda no respondió a tiempo. Todo tu dinero volvió a ti.');
    SHOP.tell(ctx, o.shop, 'sell', `Order ${o.number} expired without an answer.`, `El pedido ${o.number} venció sin respuesta.`);
  },
  'shop.uncollected'(ctx, ref) {
    const o = orders.get(ctx.db, ref);
    const a = A.get(ctx.db, ref);
    if (!['accepted', 'ready'].includes(o?.state) || a.state !== 'active') return;
    const keep = o.state === 'ready' && !o.changed ? o.keep : 0;
    if (keep) A.pay(ctx, a, [{ who: o.shop, amount: keep }], 'keep');
    const back = settle.left(ctx.db, a.id);
    settle.refund(ctx, a.id, 'lapsed');
    A.close(ctx, a, 'lapsed');
    tellBuyer(ctx, o.buyer, a.id, `Order ${o.number} was not collected in time. ${usd(back)[0]} is back with you.${keep ? ` The shop kept ${usd(keep)[0]}, as shown when you ordered.` : ''}`, `El pedido ${o.number} no se recogió a tiempo. ${usd(back)[1]} volvieron a ti.${keep ? ` La tienda se quedó con ${usd(keep)[1]}, como se indicó al pedir.` : ''}`);
    SHOP.tell(ctx, o.shop, 'sell', `Order ${o.number} was not collected.`, `Nadie recogió el pedido ${o.number}.`);
  },
};

/** However an order ends, this is the one place its state, its stock and its sale record are settled. */
export function closed(ctx, a, t, { outcome }) {
  const o = orders.get(ctx.db, a.id);
  if (!o) return;
  dropSwap(ctx, a, o);
  const got = outcome === 'paid' || (outcome === 'decided' && !!o.handed_at);
  for (const l of o.lines) if (l.counted && kept(l)) stock(ctx, l.item, { hand: got ? -kept(l) : 0, held: -kept(l), why: got ? 'collected' : 'returned', ref: o.id });
  // Only the shop writes a reason, so a cancelled order with one was the shop saying no after accepting.
  save(ctx, o, { state: o.why ? 'refused' : { paid: 'collected', lapsed: 'expired', cancelled: 'cancelled', decided: 'decided' }[outcome], ended_at: ctx.now, code: null });
  const amount = paidTo(ctx.db, a.id, o.shop);
  const goods = worth(o.lines);
  const tax = o.lines.reduce((x, l) => x + kept(l) * l.tax, 0);
  if (amount) record(ctx, a, { shop: o.shop, kind: got ? 'order' : 'kept', person: o.handed_by ?? o.by, tax: got ? Math.floor((tax * amount) / goods) : 0, taxLabel: o.tax_label, tipTo: o.tip_to, title: t.title, es: t.other.title, lines: got ? o.lines.filter(kept).map((l) => ({ ...l, qty: kept(l), gone: 0, off: Math.floor((l.off * kept(l)) / l.qty) })) : [], discounts: got ? o.discounts : [] });
}

const shape = (ctx, o, extra = {}) => {
  const a = A.get(ctx.db, o.id);
  const goods = worth(o.lines);
  const { code, tries, ...rest } = o;
  void [code, tries];
  return { ...rest, lines: o.lines.map((l) => ({ ...l, left: kept(l), value: lineValue(l, kept(l)) })), goods, tax: o.lines.reduce((x, l) => x + kept(l) * l.tax, 0), total: goods + o.tip, held: settle.left(ctx.db, o.id), agreement: a.state, answerBy: a.state === 'submitted' ? a.deadline : null, shopName: SHOP.name(ctx.db, o.shop), buyerName: P.card(ctx.db, o.buyer).name, tipName: o.tip_to && P.card(ctx.db, o.tip_to).name, owes: owes(ctx, o), ...extra };
};
export const views = {
  'shop.quote': {
    who: 'anyone',
    fields: { shop: ID, lines: LINES, tip: Opt(I(0, 100_000_00), 0), tipTo: Opt(ID), note: Opt(S(0, 200), '') },
    run(ctx, f) {
      const shop = SHOP.need(ctx.db, f.shop);
      return { ...quote(ctx, shop, f), seenAt: ctx.now, regular: member(ctx.db, shop, ctx.actor), taking: takes(shop, ctx.now), tippable: tippable(ctx.db, shop.org) };
    },
  },
  /** The buyer sees their own order. At the shop, only people who sell or run this exact location do. */
  'shop.order': {
    fields: ORDER,
    run(ctx, f) {
      const o = orders.get(ctx.db, f.order);
      const mine = o?.buyer === ctx.actor;
      need(mine || (o?.shop === ctx.actor && ctx.membership?.scopes.some((s) => ['sell', 'treasury'].includes(s))), 'NOT_FOUND', 'That order was not found.', 'No se encontró ese pedido.', { status: 404 });
      return shape(ctx, o, { mine, spot: SHOP.get(ctx.db, o.shop).spot, sale: saleOf(ctx.db, o.id) && o.id, now: ctx.now, returned: ctx.db.val("SELECT COALESCE(SUM(amount),0) FROM obligations WHERE source=? AND kind='refund'", o.id), menu: mine ? null : items.of(ctx.db, o.shop).filter(items.open) });
    },
  },
  'shop.orders': {
    fields: { done: Opt(E('yes', 'no'), 'no'), before: Opt(AT) },
    run(ctx, f) {
      const s = seeing(ctx, 'sell', 'treasury');
      const rows = f.done === 'yes' ? ctx.db.all('SELECT * FROM shop_orders WHERE shop=? AND ended_at IS NOT NULL AND placed_at<? ORDER BY placed_at DESC LIMIT 40', s.org, f.before ?? ctx.now + 1) : ctx.db.all('SELECT * FROM shop_orders WHERE shop=? AND ended_at IS NULL ORDER BY placed_at', s.org);
      return { orders: rows.map((o) => shape(ctx, read(o))), now: ctx.now, tz: s.tz };
    },
  },
};
/** Every unit a shop has promised is promised to an order that is still open. */
export function promised(db) {
  const n = new Map();
  const add = (l) => l.counted && n.set(l.item, (n.get(l.item) ?? 0) + kept(l));
  for (const o of db.all('SELECT * FROM shop_orders WHERE ended_at IS NULL').map(read)) [...o.lines, ...(o.swap ? [o.swap.to] : [])].forEach(add);
  return n;
}
