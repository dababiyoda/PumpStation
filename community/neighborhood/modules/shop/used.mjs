import { A } from '../../core/agreement.mjs';
import { FEED, coarse } from '../../core/feed.mjs';
import { AT, B, E, HEX, I, ID, LANG, Opt, S, T } from '../../core/fields.mjs';
import { P } from '../../core/identity.mjs';
import { settle } from '../../core/settle.mjs';
import { when } from '../../core/shared.mjs';
import { DAY, HOUR, id, need } from '../../core/util.mjs';
import { PLACE, begin, deal, endEs, paidTo, priceDigest, tellBuyer, usd } from './base.mjs';

/**
 * One person selling something they own to another. The buyer's money waits until they have the thing in
 * their hands and say yes. Saying no gives the money back and puts the listing up again.
 */
const CONDITION = ['new', 'like-new', 'good', 'worn', 'parts'];
const LISTING = { listing: ID };
const DEAL = { deal: ID };
const listing = (db, x) => db.get('SELECT * FROM used_items WHERE id=?', x);
const offerDigest = (u, amount) => priceDigest('used', { listing: u.id, seller: u.seller, title: u.title, about: u.about, condition: u.condition, price: u.price, amount });
const named = (ctx, who) => P.card(ctx.db, who).name;

/** Is there a sale between these two that is open, or that ended without one in the last week? */
export const openPurchase = (db, a, b, now) => db.val("SELECT id FROM used_deals WHERE ((buyer=? AND seller=?) OR (buyer=? AND seller=?)) AND (state IN ('offered','agreed','handed') OR (state='returned' AND ended_at>?)) ORDER BY at DESC LIMIT 1", a, b, b, a, now - 7 * DAY) ?? null;

function load(ctx, x, side, states) {
  ctx.settleDue(x);
  const d = ctx.db.get('SELECT * FROM used_deals WHERE id=?', x);
  need(d && [].concat(side).some((s) => d[s] === ctx.actor), 'NOT_FOUND', 'That purchase was not found.', 'No se encontró esa compra.', { status: 404 });
  ctx.emit({ deal: x });
  const a = A.get(ctx.db, x);
  if (['review', 'decided'].includes(a.state)) ctx.fail('REVIEW', 'An independent person is deciding this. The money stays set aside until then.', 'Una persona independiente está decidiendo esto. El dinero sigue apartado hasta entonces.', { commit: true });
  if (!states.includes(d.state)) ctx.fail('STATE', 'That step is no longer open for this purchase.', 'Ese paso ya no está disponible para esta compra.', { commit: true, detail: { state: d.state } });
  return [a, d, listing(ctx.db, d.listing)];
}
const set = (ctx, d, patch) => {
  const keys = Object.keys(patch);
  ctx.db.run(`UPDATE used_deals SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`, ...keys.map((k) => patch[k]), d.id);
  Object.assign(d, patch);
};
/** The item is promised to one buyer. Everyone else who offered gets their money back in the same step. */
function agree(ctx, a, d, u) {
  need(ctx.db.run("UPDATE used_items SET state='held',agreement=? WHERE id=? AND state='open'", a.id, u.id).changes === 1, 'TAKEN', 'Someone else just agreed to buy this. Your money did not move.', 'Otra persona acaba de acordar la compra. Tu dinero no se movió.');
  begin(ctx, a);
  set(ctx, d, { state: 'agreed' });
  ctx.untimer(a.id);
  ctx.timer(a.id, 'used.lapse', d.meet_by + DAY);
  FEED.update(ctx, u.id, { state: 'filled' });
  for (const o of ctx.db.all("SELECT * FROM used_deals WHERE listing=? AND state='offered'", u.id)) {
    const b = A.get(ctx.db, o.id);
    settle.refund(ctx, b.id, 'declined');
    A.close(ctx, b, 'declined');
    tellBuyer(ctx, o.buyer, o.id, `${u.title} went to someone else. Your ${usd(o.amount)[0]} is back with you.`, `${u.title} se vendió a otra persona. Tus ${usd(o.amount)[1]} volvieron a ti.`);
  }
}
const giveBack = (ctx, a, key, outcome) => {
  const back = settle.left(ctx.db, a.id);
  settle.refund(ctx, a.id, key);
  A.close(ctx, a, outcome);
  return back;
};

export const commands = {
  'used.list': {
    scope: 'work',
    org: 'sell',
    fields: { title: S(3, 100), about: T(3, 1200), condition: E(...CONDITION), price: I(1, 100_000_000), lang: Opt(LANG, 'en'), area: Opt(S(0, 60), ''), at: PLACE, days: Opt(I(1, 60), 30) },
    run(ctx, f) {
      need(ctx.db.val("SELECT COUNT(*) FROM used_items WHERE seller=? AND state IN ('open','held')", ctx.actor) < 30, 'LIMIT', 'You can have 30 things listed at once.', 'Puedes tener 30 cosas publicadas a la vez.');
      const u = id('us');
      const until = ctx.now + f.days * DAY;
      const at = { lat: coarse(f.at.lat / 1e6), lon: coarse(f.at.lon / 1e6) };
      ctx.db.run("INSERT INTO used_items(id,seller,person,title,about,condition,price,lang,area,state,at,until) VALUES(?,?,?,?,?,?,?,?,?,'open',?,?)", u, ctx.actor, ctx.person, f.title, f.about, f.condition, f.price, f.lang, f.area, ctx.now, until);
      FEED.publish(ctx, { ref: u, kind: 'sale', by: ctx.actor, title: f.title, body: f.about, lang: f.lang, asset: 'USD', amount: f.price, ...at, area: f.area, expiresAt: until, econ: { payer: 'the-customer', beneficiary: ctx.actor, value: f.price, source: 'set-aside-when-booked', agreement: 'ps.terms.v1', proof: 'note', deadline: until, remedy: 'independent-review-and-appeal' } });
      ctx.emit({ listing: u });
      return { listing: u };
    },
  },
  'used.edit': {
    scope: 'work',
    org: 'sell',
    fields: { ...LISTING, title: Opt(S(3, 100)), about: Opt(T(3, 1200)), price: Opt(I(1, 100_000_000)) },
    run(ctx, f) {
      const u = listing(ctx.db, f.listing);
      need(u?.seller === ctx.actor && u.state === 'open', 'STATE', 'You can change a listing of yours while nobody has agreed to buy it.', 'Puedes cambiar una publicación tuya mientras nadie haya acordado comprarla.');
      const next = { title: f.title ?? u.title, about: f.about ?? u.about, price: f.price ?? u.price };
      ctx.db.run('UPDATE used_items SET title=?,about=?,price=? WHERE id=?', next.title, next.about, next.price, u.id);
      FEED.update(ctx, u.id, { title: next.title, body: next.about, amount: next.price, econ: JSON.stringify({ ...JSON.parse(FEED.get(ctx.db, u.id).econ), value: next.price }) });
      return { listing: u.id };
    },
  },
  'used.close': {
    scope: 'exit',
    safe: true,
    org: 'sell',
    fields: LISTING,
    run(ctx, f) {
      const u = listing(ctx.db, f.listing);
      need(u?.seller === ctx.actor && u.state === 'open', 'STATE', 'This listing is not open. If someone agreed to buy it, cancel that first.', 'Esta publicación no está abierta. Si alguien acordó comprarla, primero cancela ese acuerdo.');
      for (const o of ctx.db.all("SELECT * FROM used_deals WHERE listing=? AND state='offered'", u.id)) {
        giveBack(ctx, A.get(ctx.db, o.id), 'declined', 'declined');
        tellBuyer(ctx, o.buyer, o.id, `${u.title} is no longer for sale. Your ${usd(o.amount)[0]} is back with you.`, `${u.title} ya no está en venta. Tus ${usd(o.amount)[1]} volvieron a ti.`);
      }
      ctx.db.run("UPDATE used_items SET state='closed' WHERE id=?", u.id);
      FEED.close(ctx, u.id);
      return { listing: u.id };
    },
  },
  /** At the asking price it is agreed at once. Below it, the seller has a day to say yes. */
  'used.buy': {
    scope: 'money',
    org: 'hire',
    fields: { ...LISTING, amount: I(1, 100_000_000), meetBy: AT, digest: HEX },
    run(ctx, f) {
      const u = listing(ctx.db, f.listing);
      need(u, 'NOT_FOUND', 'That listing does not exist.', 'Esa publicación no existe.', { status: 404 });
      ctx.emit({ listing: u.id });
      need(u.state === 'open' && ctx.now < u.until, 'TAKEN', 'This is no longer for sale. Your money did not move.', 'Esto ya no está en venta. Tu dinero no se movió.');
      need(u.seller !== ctx.actor && !P.humans(ctx.db, u.seller).includes(ctx.person), 'SAME_PARTY', 'This is your own listing.', 'Esta publicación es tuya.', { status: 400 });
      need(!ctx.hook('contact.blocked', ctx.actor, u.seller).some(Boolean), 'NOT_ALLOWED', 'You cannot buy from this person.', 'No puedes comprarle a esta persona.', { status: 403 });
      need(offerDigest(u, f.amount) === f.digest, 'STALE', `The seller changed this listing. It is ${usd(u.price)[0]} now. Look again before you buy.`, `Quien vende cambió la publicación. Ahora son ${usd(u.price)[1]}. Mírala otra vez antes de comprar.`, { detail: { price: u.price } });
      need(f.amount <= u.price, 'INPUT', 'You cannot offer more than the asking price.', 'No puedes ofrecer más del precio pedido.', { status: 400 });
      need(f.meetBy >= ctx.now + HOUR && f.meetBy <= ctx.now + 14 * DAY, 'INPUT', 'Choose a time to meet within the next 14 days.', 'Elige cuándo verse en los próximos 14 días.', { status: 400 });
      need(!ctx.db.get("SELECT 1 FROM used_deals WHERE listing=? AND buyer=? AND state='offered'", u.id, ctx.actor), 'STATE', 'You already have an offer waiting here. Take it back first.', 'Ya tienes una oferta pendiente aquí. Retírala primero.');
      const full = f.amount === u.price;
      const t = deal(ctx, { kind: 'sale', lang: u.lang, title: u.title, scope: u.about, condition: u.condition, doneWhen: 'You meet, look at it and say you want it.', other: { title: u.title, scope: u.about, doneWhen: 'Se ven, lo revisas y dices que lo quieres.', machine: false }, amount: f.amount, dueAt: f.meetBy + DAY }, { payer: ctx.actor, performer: u.seller, payees: [{ who: u.seller, amount: f.amount }] });
      const a = A.create(ctx, { kind: 'sale', t, source: u.id, consents: [{ who: ctx.actor, basis: 'direct', person: ctx.person }, ...(full ? [{ who: u.seller, basis: 'offer', person: u.person }] : [])] });
      ctx.hook('money.commit', ctx.actor, 'USD', f.amount);
      settle.reserve(ctx, { source: a.id, payer: ctx.actor, asset: 'USD', amount: f.amount });
      const d = { id: a.id, listing: u.id, buyer: ctx.actor, seller: u.seller, amount: f.amount, meet_by: f.meetBy, state: 'offered' };
      ctx.db.run("INSERT INTO used_deals(id,listing,buyer,seller,amount,state,meet_by,at) VALUES(?,?,?,?,?,'offered',?,?)", d.id, d.listing, d.buyer, d.seller, d.amount, d.meet_by, ctx.now);
      if (full) agree(ctx, a, d, u);
      else ctx.timer(a.id, 'used.offer', Math.min(ctx.now + DAY, f.meetBy));
      tellBuyer(ctx, u.seller, a.id, full ? `${named(ctx, ctx.actor)} wants ${u.title}. ${usd(f.amount)[0]} is set aside. Agree on a public place to meet.` : `${named(ctx, ctx.actor)} offers ${usd(f.amount)[0]} for ${u.title}. Yes or no?`, full ? `${named(ctx, ctx.actor)} quiere ${u.title}. Hay ${usd(f.amount)[1]} apartados. Acuerden un lugar público para verse.` : `${named(ctx, ctx.actor)} ofrece ${usd(f.amount)[1]} por ${u.title}. ¿Sí o no?`);
      return { deal: a.id, state: d.state, held: f.amount };
    },
  },
  'used.answer': {
    scope: 'work',
    org: 'sell',
    fields: { ...DEAL, yes: B, digest: HEX },
    run(ctx, f) {
      const [a, d, u] = load(ctx, f.deal, 'seller', ['offered']);
      need(A.version(ctx.db, a).digest === f.digest, 'STALE', 'This offer changed. Look again.', 'Esta oferta cambió. Mírala otra vez.');
      if (!f.yes) {
        giveBack(ctx, a, 'declined', 'declined');
        tellBuyer(ctx, d.buyer, a.id, `The seller said no to ${usd(d.amount)[0]} for ${u.title}. Your money is back.`, `Quien vende no aceptó ${usd(d.amount)[1]} por ${u.title}. Tu dinero volvió a ti.`);
        return { deal: a.id, state: d.state };
      }
      A.consent(ctx, a, 1, d.seller);
      agree(ctx, a, d, u);
      tellBuyer(ctx, d.buyer, a.id, `Yes to ${usd(d.amount)[0]} for ${u.title}. Agree on a public place to meet.`, `Aceptaron ${usd(d.amount)[1]} por ${u.title}. Acuerden un lugar público para verse.`);
      return { deal: a.id, state: 'agreed' };
    },
  },
  /** Where to meet is shared only once both sides agreed, and only between the two of them. */
  'used.spot': {
    scope: 'work',
    org: ['hire', 'sell'],
    fields: { ...DEAL, spot: S(3, 200) },
    run(ctx, f) {
      const [a, d] = load(ctx, f.deal, ['buyer', 'seller'], ['agreed']);
      set(ctx, d, { spot: f.spot });
      const other = ctx.actor === d.buyer ? d.seller : d.buyer;
      tellBuyer(ctx, other, a.id, `Meet at: ${f.spot}`, `Lugar para verse: ${f.spot}`);
      return { deal: a.id };
    },
  },
  'used.take': {
    scope: 'money',
    safe: true,
    org: 'hire',
    fields: DEAL,
    run(ctx, f) {
      const [a, d, u] = load(ctx, f.deal, 'buyer', ['agreed', 'handed']);
      A.pay(ctx, a, [{ who: d.seller, amount: d.amount }], 'sale');
      A.close(ctx, a, 'paid', { paid: [{ who: d.seller, amount: d.amount }] });
      tellBuyer(ctx, d.seller, a.id, `${named(ctx, d.buyer)} has ${u.title}. ${usd(d.amount)[0]} is yours.`, `${named(ctx, d.buyer)} ya tiene ${u.title}. ${usd(d.amount)[1]} son tuyos.`, 'settled');
      return { deal: a.id, state: 'done', paid: d.amount };
    },
  },
  /** The buyer looked and said no, or takes back an offer nobody answered. No reason has to be good enough. */
  'used.refuse': {
    scope: 'exit',
    safe: true,
    org: 'hire',
    fields: { ...DEAL, why: Opt(S(0, 200), '') },
    run(ctx, f) {
      const [a, d, u] = load(ctx, f.deal, 'buyer', ['offered', 'agreed']);
      set(ctx, d, { why: f.why });
      const offered = d.state === 'offered';
      const back = giveBack(ctx, a, 'refused', 'cancelled');
      tellBuyer(ctx, d.seller, a.id, offered ? `The offer for ${u.title} was taken back.` : `${named(ctx, d.buyer)} did not take ${u.title}. It is for sale again.${f.why ? ` They said: ${f.why}` : ''}`, offered ? `Retiraron la oferta por ${u.title}.` : `${named(ctx, d.buyer)} no se quedó con ${u.title}. Está en venta otra vez.${f.why ? ` Dijo: ${f.why}` : ''}`);
      return { deal: a.id, returned: back };
    },
  },
  /** The seller backs out. The buyer gets everything back, always. */
  'used.cancel': {
    scope: 'exit',
    safe: true,
    org: 'sell',
    fields: { ...DEAL, why: Opt(S(0, 200), '') },
    run(ctx, f) {
      const [a, d, u] = load(ctx, f.deal, 'seller', ['agreed', 'handed']);
      set(ctx, d, { why: f.why });
      const back = giveBack(ctx, a, 'cancelled', 'cancelled');
      tellBuyer(ctx, d.buyer, a.id, `The seller cancelled ${u.title}. Your ${usd(back)[0]} is back with you.`, `Quien vende canceló ${u.title}. Tus ${usd(back)[1]} volvieron a ti.`);
      return { deal: a.id, returned: back };
    },
  },
  /** The buyer left with it and has not said so. This asks them. It never pays the seller by itself. */
  'used.handed': {
    scope: 'work',
    org: 'sell',
    fields: { ...DEAL, note: T(5, 500) },
    run(ctx, f) {
      const [a, d, u] = load(ctx, f.deal, 'seller', ['agreed']);
      A.evidence(ctx, a, { kind: 'proof', text: f.note });
      const by = ctx.now + 48 * HOUR;
      A.set(ctx, a, { state: 'submitted', submitted_at: ctx.now, deadline: by });
      ctx.untimer(a.id);
      ctx.timer(a.id, 'agreement.review', by);
      set(ctx, d, { state: 'handed' });
      tellBuyer(ctx, d.buyer, a.id, `The seller says you have ${u.title}. Say yes, or say what is wrong, before ${when(by)}.`, `Quien vende dice que ya tienes ${u.title}. Confirma o di qué está mal antes de ${endEs(by)}.`);
      return { deal: a.id, answerBy: by };
    },
  },
};

export const timers = {
  'used.offer'(ctx, ref) {
    const d = ctx.db.get('SELECT * FROM used_deals WHERE id=?', ref);
    if (d?.state !== 'offered') return;
    giveBack(ctx, A.get(ctx.db, ref), 'lapsed', 'lapsed');
    tellBuyer(ctx, d.buyer, ref, `The seller did not answer your offer. Your ${usd(d.amount)[0]} is back with you.`, `Quien vende no respondió tu oferta. Tus ${usd(d.amount)[1]} volvieron a ti.`);
  },
  'used.lapse'(ctx, ref) {
    const d = ctx.db.get('SELECT * FROM used_deals WHERE id=?', ref);
    if (d?.state !== 'agreed') return;
    giveBack(ctx, A.get(ctx.db, ref), 'lapsed', 'lapsed');
    for (const who of [d.buyer, d.seller]) tellBuyer(ctx, who, ref, `Nobody said this changed hands. ${usd(d.amount)[0]} went back to the buyer.`, `Nadie dijo que se entregó. ${usd(d.amount)[1]} volvieron a quien compraba.`);
  },
};

export function closed(ctx, a, t, { outcome }) {
  const d = ctx.db.get('SELECT * FROM used_deals WHERE id=?', a.id);
  if (!d) return;
  const held = d.state !== 'offered';
  const sold = paidTo(ctx.db, a.id, d.seller) > 0;
  set(ctx, d, { state: sold ? 'done' : 'returned', ended_at: ctx.now });
  if (!held) return;
  const u = listing(ctx.db, d.listing);
  // After a reviewer's decision nobody can say who has the thing, so it does not go back up by itself.
  const next = sold ? 'sold' : outcome === 'decided' || ctx.now >= u.until ? 'closed' : 'open';
  ctx.db.run('UPDATE used_items SET state=?,agreement=NULL WHERE id=?', next, u.id);
  if (next === 'open') FEED.update(ctx, u.id, { state: 'open' });
  else FEED.close(ctx, u.id);
}

export const views = {
  'used.item': {
    who: 'anyone',
    fields: { ...LISTING, amount: Opt(I(1, 100_000_000)) },
    run(ctx, f) {
      const u = listing(ctx.db, f.listing);
      need(u, 'NOT_FOUND', 'That listing does not exist.', 'Esa publicación no existe.', { status: 404 });
      const mine = u.seller === ctx.actor;
      const amount = Math.min(f.amount ?? u.price, u.price);
      const deals = ctx.actor ? ctx.db.all('SELECT * FROM used_deals WHERE listing=? AND (buyer=? OR seller=?) ORDER BY at DESC', u.id, ctx.actor, ctx.actor) : [];
      return { ...u, agreement: undefined, person: undefined, mine, now: ctx.now, amount, digest: offerDigest(u, amount), sellerCard: P.card(ctx.db, u.seller), hasPhoto: !!ctx.db.get('SELECT 1 FROM blobs WHERE ref=?', u.id), deals: deals.map((d) => ({ id: d.id, state: d.state, amount: d.amount, at: d.at, buyerName: named(ctx, d.buyer) })) };
    },
  },
  'used.deal': {
    fields: DEAL,
    run(ctx, f) {
      const d = ctx.db.get('SELECT * FROM used_deals WHERE id=?', f.deal);
      need(d && [d.buyer, d.seller].includes(ctx.actor), 'NOT_FOUND', 'That purchase was not found.', 'No se encontró esa compra.', { status: 404 });
      const a = A.get(ctx.db, d.id);
      const u = listing(ctx.db, d.listing);
      return { ...d, now: ctx.now, buying: d.buyer === ctx.actor, title: u.title, about: u.about, condition: u.condition, hasPhoto: !!ctx.db.get('SELECT 1 FROM blobs WHERE ref=?', u.id), asking: u.price, digest: A.version(ctx.db, a).digest, agreement: a.state, outcome: a.outcome, answerBy: a.state === 'submitted' ? a.deadline : null, held: settle.left(ctx.db, a.id), other: P.card(ctx.db, d.buyer === ctx.actor ? d.seller : d.buyer) };
    },
  },
};

export function audits(db) {
  const bad = [];
  for (const u of db.all("SELECT * FROM used_items WHERE state='held'")) if (db.val("SELECT COUNT(*) FROM used_deals WHERE listing=? AND state IN ('agreed','handed')", u.id) !== 1) bad.push({ check: 'one-buyer-per-thing', id: u.id });
  for (const u of db.all("SELECT u.id FROM used_items u LEFT JOIN used_deals d ON d.listing=u.id AND d.state='done' GROUP BY u.id HAVING COUNT(d.id)<>(u.state='sold')")) bad.push({ check: 'sold-once', id: u.id });
  for (const d of db.all('SELECT * FROM used_deals WHERE ended_at IS NOT NULL')) if (paidTo(db, d.id, d.seller) + paidTo(db, d.id, d.buyer, 'refund') !== d.amount) bad.push({ check: 'used-money-not-all-settled', id: d.id });
  return bad;
}
