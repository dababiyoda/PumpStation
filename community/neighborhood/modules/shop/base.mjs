import { FEED } from '../../core/feed.mjs';
import { A, terms } from '../../core/agreement.mjs';
import { E, I, O, S } from '../../core/fields.mjs';
import { P } from '../../core/identity.mjs';
import { apportion, money, when } from '../../core/shared.mjs';
import { digest, need } from '../../core/util.mjs';

/** What every part of the shop shares: who may do what, the shop's own calendar, stock and prices. */

/* ---------- the shop's local calendar ---------- */
const parts = (at, tz) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' }).formatToParts(at).map((p) => [p.type, p.value]));
export const dayOf = (at, tz) => {
  const p = parts(at, tz);
  return `${p.year}-${p.month.padStart(2, '0')}-${p.day.padStart(2, '0')}`;
};
function midnight(day, tz) {
  const want = Date.parse(day + 'T00:00:00Z');
  let at = want;
  for (let i = 0; i < 2; i++) {
    const p = parts(at, tz);
    at += want - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  }
  return at;
}
/** From the first instant of a local day to the first instant of the next. Some days have 23 or 25 hours. */
export const dayRange = (day, tz) => [midnight(day, tz), midnight(new Date(Date.parse(day + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10), tz)];
/** Hours are minutes after midnight, Sunday first. A closing time at or before opening means after midnight. */
export function openNow(hours, at, tz) {
  if (!hours.length) return true;
  const p = parts(at, tz);
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  const m = Number(p.hour) * 60 + Number(p.minute);
  const today = hours[dow];
  const before = hours[(dow + 6) % 7];
  const over = (x) => x.close <= x.open;
  return (!today.off && m >= today.open && (over(today) || m < today.close)) || (!before.off && over(before) && m < before.close);
}

/* ---------- shops and permissions ---------- */
const read = (r) => r && { ...r, ...JSON.parse(r.settings), settings: undefined };
export const SHOP = {
  get: (db, org) => read(db.get('SELECT * FROM shops WHERE org=?', org)),
  need(db, org) {
    const s = SHOP.get(db, org);
    need(s, 'NOT_FOUND', 'That shop does not exist.', 'Esa tienda no existe.', { status: 404 });
    return s;
  },
  name: (db, org) => P.card(db, org).name,
  /** Staff of this exact location. Being staff at another location of the same business grants nothing here. */
  staff: (db, org) => db.all('SELECT person,title,scopes FROM members WHERE org=? AND joined_at IS NOT NULL AND ended_at IS NULL', org).map((m) => ({ ...m, scopes: JSON.parse(m.scopes) })),
  scopes: (db, org, person) => JSON.parse(db.val('SELECT scopes FROM members WHERE org=? AND person=? AND joined_at IS NOT NULL AND ended_at IS NULL', org, person) ?? '[]'),
  /** Wake the people who work here. A routine sale is not worth a notice to everyone. */
  touch: (ctx, org) => ctx.touch(...SHOP.staff(ctx.db, org).map((m) => m.person)),
  tell(ctx, org, scope, en, es) {
    for (const m of SHOP.staff(ctx.db, org)) if (m.scopes.includes(scope) && m.person !== ctx.person) ctx.notify(m.person, org, 'shop', en, es);
    SHOP.touch(ctx, org);
  },
};
/** The shop a command acts for. Every write here is made as the shop, never as a person who works there. */
export function acting(ctx) {
  const s = ctx.membership && SHOP.get(ctx.db, ctx.actor);
  need(s, 'NOT_A_SHOP', 'Choose the shop you are acting for first.', 'Primero elige la tienda por la que actúas.', { status: 400 });
  ctx.emit({ shop: s.org });
  return s;
}
/** Reading as a shop: membership is checked by the engine, the power is checked here. */
export function seeing(ctx, ...scopes) {
  const s = acting(ctx);
  need(!scopes.length || scopes.some((x) => ctx.membership.scopes.includes(x)), 'NOT_ALLOWED', 'Your role at this location does not include that page.', 'Tu función en este local no incluye esa página.', { status: 403 });
  return s;
}
/** Someone who can take the shop's money out would be paying themselves. That is not a sale. */
export function stranger(ctx, shop) {
  const own = [shop.org, shop.head].some((o) => SHOP.scopes(ctx.db, o, ctx.person).includes('treasury'));
  need(ctx.actor !== shop.org && !own, 'SAME_PARTY', 'You cannot buy from a shop whose money you manage.', 'No puedes comprar en una tienda cuyo dinero manejas.');
  need(!ctx.hook('contact.blocked', ctx.actor, shop.org).some(Boolean) && !ctx.hook('contact.blocked', ctx.actor, shop.person).some(Boolean), 'NOT_ALLOWED', 'You cannot buy from this shop.', 'No puedes comprar en esta tienda.', { status: 403 });
}
/** A tip goes straight to a named person who said yes to tips and works here today. */
export function tipTaker(ctx, shop, who) {
  const ok = ctx.db.get('SELECT 1 FROM shop_team t JOIN members m ON m.org=t.shop AND m.person=t.person WHERE t.shop=? AND t.person=? AND t.tips=1 AND m.joined_at IS NOT NULL AND m.ended_at IS NULL', shop.org, who);
  need(ok, 'TIP', 'That person is not taking tips here right now. Choose someone else or leave no tip.', 'Esa persona no recibe propinas aquí ahora. Elige a otra o no dejes propina.');
  need(who !== ctx.actor, 'SAME_PARTY', 'You cannot tip yourself.', 'No puedes darte propina.');
  return who;
}
export const tippable = (db, org) => db.all('SELECT t.person FROM shop_team t JOIN members m ON m.org=t.shop AND m.person=t.person WHERE t.shop=? AND t.tips=1 AND m.joined_at IS NOT NULL AND m.ended_at IS NULL ORDER BY m.joined_at', org).map((r) => ({ id: r.person, name: P.card(db, r.person).name }));

/* ---------- pictures of things for sale ---------- */
export const PICTURE = { mime: E('image/jpeg', 'image/png', 'image/webp'), data: S(16, 700_000, { pattern: /^[A-Za-z0-9+/]+=*$/ }) };
const MAGIC = { 'image/jpeg': [0xff, 0xd8, 0xff], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/webp': [0x52, 0x49, 0x46, 0x46] };
/** One public picture per thing. A new one replaces the old one, bytes included. */
export function picture(ctx, ref, f) {
  const bytes = Buffer.from(f.data, 'base64');
  need(MAGIC[f.mime].every((b, i) => bytes[i] === b), 'INPUT', 'That file is not the kind of image it says it is.', 'Ese archivo no es el tipo de imagen que dice ser.', { status: 400 });
  ctx.db.run('INSERT OR REPLACE INTO shop_pictures(ref,owner,mime,bytes,at) VALUES(?,?,?,?,?)', ref, ctx.actor, f.mime, bytes, ctx.now);
}
export const pictured = (db, ref) => !!db.get('SELECT 1 FROM shop_pictures WHERE ref=?', ref);

/* ---------- stock ---------- */
const ITEM = (r) => r && { ...r, options: JSON.parse(r.options), other: r.other && JSON.parse(r.other), adult: !!r.adult, counted: !!r.counted, left: r.counted ? r.on_hand - r.reserved : null };
export const items = {
  get: (db, item) => ITEM(db.get('SELECT * FROM shop_items WHERE id=?', item)),
  of: (db, shop) => db.all("SELECT * FROM shop_items WHERE shop=? AND state<>'off' ORDER BY section,at,id", shop).map(ITEM),
  open: (i) => i.state === 'on' && (!i.counted || i.left > 0),
};
/**
 * Move stock and write down why. `hand` is what is on the shelf, `held` is what is promised to a buyer who has
 * money set aside. The table itself refuses to promise more than is there.
 */
export function stock(ctx, item, { hand = 0, held = 0, why, ref = '' }) {
  if (!hand && !held) return;
  const n = ctx.db.run('UPDATE shop_items SET on_hand=on_hand+?,reserved=reserved+? WHERE id=? AND counted=1 AND on_hand+?>=reserved+? AND on_hand+?>=0', hand, held, item, hand, held, hand).changes;
  if (!n) {
    const i = items.get(ctx.db, item);
    ctx.fail('SOLD_OUT', `${i.name}: ${i.left ? `only ${i.left} left` : 'sold out a moment ago'}. Nothing was charged.`, `${i.name}: ${i.left ? `solo quedan ${i.left}` : 'se agotó hace un momento'}. No se cobró nada.`, { detail: { item, left: i.left } });
  }
  ctx.db.run('INSERT INTO shop_stock_log(item,hand,held,why,ref,by,at) VALUES(?,?,?,?,?,?,?)', item, hand, held, why, ref, ctx.person ?? 'system', ctx.now);
  relist(ctx, item);
}
/** A post in Near you always matches the shelf: it disappears when the last one is promised and returns with stock. */
export function relist(ctx, item) {
  const f = FEED.get(ctx.db, item);
  if (!f || f.state === 'closed' || f.expires_at <= ctx.now) return;
  const i = items.get(ctx.db, item);
  if (i.state === 'off') return FEED.close(ctx, item);
  const amount = i.price + i.tax;
  const state = items.open(i) ? 'open' : 'filled';
  const slots = i.counted ? Math.max(1, i.left) : 1;
  if (f.state !== state || f.slots !== slots || f.amount !== amount || f.title !== i.name || (f.needs !== '[]') !== i.adult) FEED.update(ctx, item, { state, slots, amount, title: i.name, needs: JSON.stringify(i.adult ? ['adult'] : []), econ: JSON.stringify({ ...JSON.parse(f.econ), value: amount }) });
}

/* ---------- prices ---------- */
export const member = (db, shop, who) => !!who && !!db.get('SELECT 1 FROM shop_regulars WHERE head=? AND person=? AND left_at IS NULL', shop.head, who);
/** What `n` of a line cost with its share of the discount. Exact at every count, so partial refunds never drift. */
export const lineValue = (l, n) => n * (l.unit + l.tax) - Math.floor((l.off * n) / l.qty);
export const lineText = (l, lang = 'en') => {
  const w = lang === 'es' && l.es ? l.es : l.name;
  return `${l.qty} × ${w}${l.options.length ? ` (${l.options.map((o) => (lang === 'es' && o.es) || o.name).join(', ')})` : ''}`;
};
/** One line at today's menu price. Every choice must be one the menu offers. */
export function priced(ctx, shop, f, regular) {
  const i = items.get(ctx.db, f.item);
  need(i && i.shop === shop.org && i.state !== 'off', 'NOT_FOUND', 'Something in your order is no longer on the menu. Look at the menu again.', 'Algo de tu pedido ya no está en el menú. Mira el menú otra vez.', { status: 404 });
  need(i.state === 'on', 'SOLD_OUT', `${i.name} is sold out. Nothing was charged.`, `${i.name} se agotó. No se cobró nada.`, { detail: { item: i.id, left: 0 } });
  const chosen = f.options.map((c) => {
    const [g, n] = c.split('.').map(Number);
    const o = i.options[g]?.choices[n];
    need(o, 'STALE', `The choices for ${i.name} changed. Look at it again.`, `Las opciones de ${i.name} cambiaron. Míralo otra vez.`);
    return { ...o, g };
  });
  i.options.forEach((o, g) => {
    const n = chosen.filter((c) => c.g === g).length;
    need(o.pick === 'any' || n === 1, 'INPUT', `Choose one: ${o.name}.`, `Elige una opción: ${o.es || o.name}.`, { status: 400 });
  });
  const extra = chosen.reduce((a, c) => a + c.extra, 0);
  const off = regular && i.member_price !== null ? (i.price - i.member_price) * f.qty : 0;
  return { item: i.id, name: i.name, es: i.other?.name ?? '', qty: f.qty, unit: i.price + extra, tax: i.tax, off, options: chosen.map(({ name, es = '', extra: x }) => ({ name, es, extra: x })), adult: i.adult, counted: i.counted, gone: 0 };
}
/**
 * The whole price, line by line, exactly as the buyer will see it: menu price, member price, one shop discount
 * (the best one that applies), tax as the shop entered it, then the total. The digest covers all of it.
 */
export function price(ctx, shop, f, who) {
  const regular = member(ctx.db, shop, who);
  const lines = f.lines.map((l) => priced(ctx, shop, l, regular));
  const subtotal = lines.reduce((a, l) => a + l.qty * l.unit, 0);
  const saved = lines.reduce((a, l) => a + l.off, 0);
  const base = subtotal - saved;
  const discounts = saved ? [{ name: 'Member price', es: 'Precio de miembro', amount: saved }] : [];
  const best = ctx.db
    .all("SELECT * FROM shop_discounts WHERE shop=? AND state='on' AND min<=? AND starts_at<=? AND ends_at>?", shop.org, base, ctx.now, ctx.now)
    .map((d) => ({ name: d.name, es: d.es, amount: d.percent ? Math.floor((base * d.percent) / 100) : Math.min(d.amount, base) }))
    .sort((a, b) => b.amount - a.amount)[0];
  if (best?.amount) {
    discounts.push(best);
    apportion(best.amount, lines.map((l) => l.qty * l.unit - l.off)).forEach((x, i) => (lines[i].off += x));
  }
  const tax = lines.reduce((a, l) => a + l.qty * l.tax, 0);
  const goods = lines.reduce((a, l) => a + lineValue(l, l.qty), 0);
  return { lines, subtotal, discounts, tax, taxLabel: shop.taxLabel, goods };
}
export const priceDigest = (kind, x) => digest(`ps.shop.${kind}.v1`, x);
/** A Spanish time at the end of a sentence. "p. m." already ends in a point, so the sentence adds the only one. */
export const endEs = (at, tz) => when(at, 'es', tz).replace(/\.$/, '');
export const usd = (n) => [money(n), money(n, 'USD', 'es')];
export const PLACE = O({ lat: I(-90_000_000, 90_000_000), lon: I(-180_000_000, 180_000_000) });

/* ---------- agreements ---------- */
/** Terms for a sale made from a listing or a menu. Everything the buyer sees is inside what both sides sign. */
export const deal = (ctx, f, who) => terms(ctx, { lang: 'en', evidence: 'note', asset: 'USD', deposit: 0, fee: 0, funding: 'reserved', reviewHours: 48, lateCancelPay: 0, area: '', remote: false, tools: [], costs: [], ...f }, who);
/** Start once everyone has agreed and the exact money is held. Our own messages say what happens next. */
export function begin(ctx, a) {
  need(A.allConsented(ctx.db, a, a.version) && A.left(ctx.db, a) === a.amount, 'NOT_FUNDED', 'The money for this is not set aside.', 'El dinero para esto no está apartado.');
  A.set(ctx, a, { state: 'active', funded_at: ctx.now });
  ctx.hook('agreement.active', a, A.terms(ctx.db, a));
}
/** Which agreements this area keeps, and the generic steps that stay open in all of them. */
export const OURS = new Set(['order', 'checkout', 'sale', 'rental', 'deposit']);
export const paidTo = (db, source, who, kind = 'pay') => db.val("SELECT COALESCE(SUM(amount),0) FROM obligations WHERE source=? AND payee=? AND kind=?", source, who, kind);
/** Nobody handles both sides of the same sale. */
export const notYours = (ctx, buyer) => need(!P.humans(ctx.db, buyer).includes(ctx.person), 'SAME_PARTY', 'This is your own purchase. Someone else at the shop has to handle it.', 'Es tu propia compra. Otra persona de la tienda debe atenderla.', { status: 403 });
export const tellBuyer = (ctx, buyer, ref, en, es, kind = 'bought') => {
  for (const h of P.humans(ctx.db, buyer)) if (h !== ctx.person) ctx.notify(h, ref, kind, en, es);
  ctx.touch(...P.humans(ctx.db, buyer));
};
/** Six numbers can be guessed by trying, so only a few wrong tries are allowed. A miss is recorded even though the try fails. */
export function guess(ctx, max, window) {
  ctx.db.run('DELETE FROM shop_misses WHERE at<=?', ctx.now - window);
  need(ctx.db.val('SELECT COUNT(*) FROM shop_misses WHERE person=?', ctx.person) < max, 'SLOW_DOWN', 'Too many wrong codes. Wait 15 minutes or ask for the QR.', 'Demasiados códigos equivocados. Espera 15 minutos o pide el QR.', { status: 429 });
  return { miss: () => ctx.db.run('INSERT INTO shop_misses(person,at) VALUES(?,?)', ctx.person, ctx.now) };
}
