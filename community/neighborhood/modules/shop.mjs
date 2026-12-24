import { FEED } from '../core/feed.mjs';
import { A } from '../core/agreement.mjs';
import { AT, B, E, HANDLE, I, ID, L, O, Opt, S, T } from '../core/fields.mjs';
import { P, find } from '../core/identity.mjs';
import { journal } from '../core/journal.mjs';
import { meters } from '../core/shared.mjs';
import { DAY, HOUR, id, need } from '../core/util.mjs';
import { OURS, PICTURE, PLACE, SHOP, acting, dayOf, items, member, openNow, picture, pictured, relist, seeing, stock, tippable } from './shop/base.mjs';
import * as orders from './shop/orders.mjs';
import * as sales from './shop/sales.mjs';
import * as till from './shop/till.mjs';
import * as used from './shop/used.mjs';

/** Selling things: a street cart with one phone, or a business with staff at more than one place. */
const migrations = [
  {
    id: 'shop-001',
    sql: `
CREATE TABLE shops(org TEXT PRIMARY KEY REFERENCES principals(id), head TEXT NOT NULL, person TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('on','closed')), settings TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE INDEX shops_head ON shops(head);
CREATE TABLE shop_items(id TEXT PRIMARY KEY, shop TEXT NOT NULL REFERENCES shops(org), name TEXT NOT NULL, about TEXT NOT NULL, section TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0), member_price INTEGER CHECK(member_price IS NULL OR (member_price>0 AND member_price<price)), tax INTEGER NOT NULL CHECK(tax>=0), options TEXT NOT NULL, other TEXT, adult INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('on','sold-out','off')), counted INTEGER NOT NULL CHECK(counted IN (0,1)), on_hand INTEGER NOT NULL DEFAULT 0 CHECK(on_hand>=0), reserved INTEGER NOT NULL DEFAULT 0 CHECK(reserved>=0), at INTEGER NOT NULL, CHECK(reserved<=on_hand)) STRICT;
CREATE INDEX shop_items_shop ON shop_items(shop);
CREATE TABLE shop_pictures(ref TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES principals(id), mime TEXT NOT NULL CHECK(mime IN ('image/jpeg','image/png','image/webp')), bytes BLOB NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE INDEX shop_pictures_owner ON shop_pictures(owner);
CREATE TABLE shop_stock_log(n INTEGER PRIMARY KEY, item TEXT NOT NULL, hand INTEGER NOT NULL, held INTEGER NOT NULL, why TEXT NOT NULL, ref TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE INDEX shop_stock_log_item ON shop_stock_log(item);
CREATE TABLE shop_discounts(id TEXT PRIMARY KEY, shop TEXT NOT NULL, name TEXT NOT NULL, es TEXT NOT NULL, percent INTEGER NOT NULL CHECK(percent BETWEEN 0 AND 90), amount INTEGER NOT NULL CHECK(amount>=0), min INTEGER NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('on','ended')), CHECK((percent=0)<>(amount=0)), CHECK(amount=0 OR min>amount)) STRICT;
CREATE INDEX shop_discounts_shop ON shop_discounts(shop,state);
CREATE TABLE shop_regulars(head TEXT NOT NULL, person TEXT NOT NULL, joined_at INTEGER NOT NULL, left_at INTEGER, PRIMARY KEY(head,person)) STRICT, WITHOUT ROWID;
CREATE TABLE shop_team(shop TEXT NOT NULL, person TEXT NOT NULL, tips INTEGER NOT NULL DEFAULT 0 CHECK(tips IN (0,1)), refund_each INTEGER NOT NULL DEFAULT 0 CHECK(refund_each>=0), refund_day INTEGER NOT NULL DEFAULT 0 CHECK(refund_day>=0), PRIMARY KEY(shop,person)) STRICT, WITHOUT ROWID;
CREATE TABLE shop_orders(id TEXT PRIMARY KEY REFERENCES agreements(id), shop TEXT NOT NULL, buyer TEXT NOT NULL, day TEXT NOT NULL, number INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('placed','accepted','ready','collected','refused','expired','cancelled','decided')), lines TEXT NOT NULL, discounts TEXT NOT NULL, tax_label TEXT NOT NULL, tip INTEGER NOT NULL, tip_to TEXT, keep INTEGER NOT NULL, note TEXT NOT NULL, swap TEXT, changed INTEGER NOT NULL DEFAULT 0, parts INTEGER NOT NULL DEFAULT 0, why TEXT, by TEXT, placed_at INTEGER NOT NULL, accept_by INTEGER NOT NULL, accepted_at INTEGER, ready_by INTEGER, ready_at INTEGER, collect_by INTEGER, handed_by TEXT, handed_at INTEGER, ended_at INTEGER, code TEXT, code_until INTEGER, tries INTEGER NOT NULL DEFAULT 0, UNIQUE(shop,day,number), CHECK((ended_at IS NULL)=(state IN ('placed','accepted','ready')))) STRICT;
CREATE INDEX shop_orders_open ON shop_orders(shop,ended_at,placed_at);
CREATE INDEX shop_orders_buyer ON shop_orders(buyer,placed_at);
CREATE TABLE shop_sales(id TEXT PRIMARY KEY REFERENCES agreements(id), shop TEXT NOT NULL, buyer TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('order','checkout','invoice','kept')), person TEXT NOT NULL, shift TEXT, amount INTEGER NOT NULL CHECK(amount>0), tax INTEGER NOT NULL CHECK(tax>=0), tax_label TEXT NOT NULL, tip INTEGER NOT NULL CHECK(tip>=0), tip_to TEXT, title TEXT NOT NULL, es TEXT NOT NULL, lines TEXT NOT NULL, discounts TEXT NOT NULL, source TEXT NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE INDEX shop_sales_day ON shop_sales(shop,day);
CREATE INDEX shop_sales_buyer ON shop_sales(buyer,at);
CREATE INDEX shop_sales_source ON shop_sales(source);
CREATE INDEX shop_sales_shift ON shop_sales(shift);
CREATE TABLE shop_refunds(id TEXT PRIMARY KEY, sale TEXT NOT NULL REFERENCES shop_sales(id), shop TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), tax INTEGER NOT NULL, reason TEXT NOT NULL, person TEXT NOT NULL, shift TEXT, day TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE INDEX shop_refunds_sale ON shop_refunds(sale);
CREATE INDEX shop_refunds_day ON shop_refunds(shop,day);
CREATE INDEX shop_refunds_shift ON shop_refunds(shift);
CREATE TABLE shop_asks(id TEXT PRIMARY KEY, sale TEXT NOT NULL REFERENCES shop_sales(id), shop TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), reason TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('open','returned','declined')), answer TEXT, by TEXT, at INTEGER NOT NULL, ended_at INTEGER) STRICT;
CREATE INDEX shop_asks_sale ON shop_asks(sale);
CREATE TABLE shop_takes(id TEXT PRIMARY KEY, shop TEXT NOT NULL, person TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), note TEXT NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE TABLE shop_shifts(id TEXT PRIMARY KEY, shop TEXT NOT NULL, person TEXT NOT NULL, opened_at INTEGER NOT NULL, float INTEGER NOT NULL CHECK(float>=0), state TEXT NOT NULL CHECK(state IN ('open','waiting','closed')), counted INTEGER, expected INTEGER, variance INTEGER, reason TEXT, closed_by TEXT, closed_at INTEGER, alone INTEGER NOT NULL DEFAULT 0, signed_by TEXT, signed_at INTEGER, sign_note TEXT, report TEXT) STRICT;
CREATE UNIQUE INDEX shop_shift_one ON shop_shifts(shop,person) WHERE state='open';
CREATE TABLE shop_cash(id TEXT PRIMARY KEY, shift TEXT NOT NULL REFERENCES shop_shifts(id), kind TEXT NOT NULL CHECK(kind IN ('sale','tip','in','refund','out')), amount INTEGER NOT NULL CHECK(amount>0), who TEXT, note TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE INDEX shop_cash_shift ON shop_cash(shift);
CREATE TABLE shop_charges(id TEXT PRIMARY KEY, shop TEXT NOT NULL, person TEXT NOT NULL, payer TEXT, reason TEXT NOT NULL, ask TEXT NOT NULL, secret TEXT NOT NULL UNIQUE, code TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('open','paid','cancelled')), sale TEXT, paid_by TEXT, paid_at INTEGER, at INTEGER NOT NULL, expires_at INTEGER NOT NULL, CHECK((paid_by IS NOT NULL)=(state='paid'))) STRICT;
CREATE INDEX shop_charges_code ON shop_charges(code,state);
CREATE INDEX shop_charges_shop ON shop_charges(shop,person,at);
CREATE TABLE shop_charge_seen(charge TEXT NOT NULL, person TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(charge,person)) STRICT, WITHOUT ROWID;
CREATE TABLE shop_misses(person TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE INDEX shop_misses_at ON shop_misses(at);
CREATE TABLE shop_invoices(id TEXT PRIMARY KEY, shop TEXT NOT NULL, payer TEXT NOT NULL, person TEXT NOT NULL, number INTEGER NOT NULL, title TEXT NOT NULL, lines TEXT NOT NULL, off TEXT, tax INTEGER NOT NULL, tax_label TEXT NOT NULL, total INTEGER NOT NULL CHECK(total>0), paid INTEGER NOT NULL DEFAULT 0 CHECK(paid>=0), due_at INTEGER NOT NULL, note TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('open','paid','void')), why TEXT, at INTEGER NOT NULL, CHECK(paid<=total), UNIQUE(shop,number)) STRICT;
CREATE INDEX shop_invoices_payer ON shop_invoices(payer);
CREATE TABLE used_items(id TEXT PRIMARY KEY, seller TEXT NOT NULL REFERENCES principals(id), person TEXT NOT NULL, title TEXT NOT NULL, about TEXT NOT NULL, condition TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0), lang TEXT NOT NULL, area TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('open','held','sold','closed')), agreement TEXT, at INTEGER NOT NULL, until INTEGER NOT NULL, CHECK((agreement IS NOT NULL)=(state='held'))) STRICT;
CREATE INDEX used_items_seller ON used_items(seller);
CREATE TABLE used_deals(id TEXT PRIMARY KEY REFERENCES agreements(id), listing TEXT NOT NULL REFERENCES used_items(id), buyer TEXT NOT NULL, seller TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), state TEXT NOT NULL CHECK(state IN ('offered','agreed','handed','done','returned')), spot TEXT, why TEXT, meet_by INTEGER NOT NULL, at INTEGER NOT NULL, ended_at INTEGER) STRICT;
CREATE INDEX used_deals_listing ON used_deals(listing);
CREATE INDEX used_deals_buyer ON used_deals(buyer);
CREATE INDEX used_deals_seller ON used_deals(seller);
`,
  },
];

/* ---------- setting up ---------- */
const HOURS = L(O({ open: I(0, 1439), close: I(0, 1440), off: Opt(B, false) }), 7);
const ZONE = { check: (v, p) => (need(zone(v), 'INPUT', `${p}: is not a time zone`, `${p}: no es una zona horaria`, { status: 400, detail: p }), v), schema: { type: 'string', maxLength: 60 } };
const zone = (v) => {
  try {
    return typeof v === 'string' && v.length < 60 && !!new Intl.DateTimeFormat('en-US', { timeZone: v });
  } catch {
    return false;
  }
};
const SETTINGS = {
  spot: S(3, 120),
  area: Opt(S(0, 60), ''),
  hours: Opt(HOURS, []),
  taxLabel: Opt(S(2, 30), 'Sales tax'),
  minOrder: Opt(I(0, 1_000_000), 0),
  acceptMin: Opt(I(2, 240), 15),
  holdMin: Opt(I(10, 1440), 120),
  keepPct: Opt(I(0, 50), 0),
  variance: Opt(I(0, 100_000_00), 500),
};
const CHOICE = O({ name: S(1, 40), es: Opt(S(1, 40)), extra: Opt(I(0, 1_000_000), 0) });
const ITEM = {
  name: S(2, 80),
  about: Opt(T(0, 400), ''),
  section: Opt(S(0, 40), ''),
  price: I(1, 100_000_000),
  memberPrice: Opt(I(1, 100_000_000)),
  tax: Opt(I(0, 100_000_000), 0),
  options: Opt(L(O({ name: S(1, 40), es: Opt(S(1, 40)), pick: E('one', 'any'), choices: L(CHOICE, 12, 1) }), 6), []),
  other: Opt(O({ name: S(2, 80), about: Opt(T(0, 400), '') })),
  adult: Opt(B, false),
  count: Opt(I(0, 1_000_000)),
};
const ROLES = {
  cashier: { en: 'Cashier', es: 'Cajero', scopes: ['sell', 'scan'] },
  stock: { en: 'Stock', es: 'Inventario', scopes: ['inventory'] },
  manager: { en: 'Manager', es: 'Encargado', scopes: ['sell', 'scan', 'inventory', 'publish', 'staff'] },
  partner: { en: 'Partner', es: 'Socio', scopes: ['hire', 'sell', 'work', 'inventory', 'treasury', 'scan', 'publish', 'staff', 'govern', 'agents'] },
};
const itemOf = (ctx, shop, x) => {
  const i = items.get(ctx.db, x);
  need(i?.shop === shop.org && i.state !== 'off', 'NOT_FOUND', 'That item was not found here.', 'No se encontró ese producto aquí.', { status: 404 });
  return i;
};
function addItem(ctx, shop, f) {
  need(!f.memberPrice || f.memberPrice < f.price, 'INPUT', 'The member price must be lower than the normal price.', 'El precio de miembro debe ser menor que el normal.', { status: 400 });
  need(ctx.db.val("SELECT COUNT(*) FROM shop_items WHERE shop=? AND state<>'off'", shop.org) < 300, 'LIMIT', 'A shop can have 300 items.', 'Una tienda puede tener 300 productos.');
  const i = id('it');
  ctx.db.run("INSERT INTO shop_items(id,shop,name,about,section,price,member_price,tax,options,other,adult,state,counted,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,'on',?,?)", i, shop.org, f.name, f.about, f.section, f.price, f.memberPrice ?? null, f.tax, JSON.stringify(f.options), f.other ? JSON.stringify(f.other) : null, f.adult ? 1 : 0, f.count === undefined ? 0 : 1, ctx.now);
  if (f.count) stock(ctx, i, { hand: f.count, why: 'count' });
  return i;
}
const menuItem = (i) => ({ id: i.id, name: i.name, about: i.about, section: i.section, price: i.price, memberPrice: i.member_price, tax: i.tax, options: i.options, other: i.other, adult: i.adult, open: items.open(i), left: i.counted && i.left <= 5 ? Math.max(0, i.left) : null });

const commands = {
  /** One place that sells is one organization with its own people, stock and money. A second place is a second one. */
  'shop.open': {
    scope: 'social',
    fields: { handle: HANDLE, name: S(2, 80), about: Opt(T(0, 400), ''), tz: Opt(ZONE, 'America/New_York'), at: PLACE, ...SETTINGS, from: Opt(ID), copyMenu: Opt(B, false) },
    run(ctx, f) {
      const from = f.from && SHOP.need(ctx.db, f.from);
      if (from) need(['staff', 'treasury'].every((x) => SHOP.scopes(ctx.db, from.org, ctx.person).includes(x)), 'NOT_ALLOWED', 'Only someone who runs the first location can add another.', 'Solo quien dirige el primer local puede agregar otro.', { status: 403 });
      const { org } = ctx.engine.commands['org.create'].run(ctx, { kind: 'org', handle: f.handle, name: f.name, about: f.about, area: f.area });
      const { handle, name, about, tz, at, from: _, copyMenu, ...settings } = f;
      void [handle, name, about, _];
      ctx.db.run("INSERT INTO shops(org,head,person,state,settings,at) VALUES(?,?,?,'on',?,?)", org, from?.head ?? org, ctx.person, JSON.stringify({ ...settings, tz, lat: at.lat, lon: at.lon, paused: false }), ctx.now);
      const shop = SHOP.get(ctx.db, org);
      if (from && copyMenu) for (const i of items.of(ctx.db, from.org)) addItem(ctx, shop, { ...i, memberPrice: i.member_price ?? undefined, count: i.counted ? 0 : undefined });
      ctx.emit({ shop: org });
      return { shop: org };
    },
  },
  'shop.settings': {
    scope: 'work',
    org: 'staff',
    // What is left out stays as it was, so an old page can never put a rule back to its default.
    fields: { ...Object.fromEntries(Object.entries(SETTINGS).map(([k, x]) => [k, Opt(x)])), at: Opt(PLACE) },
    run(ctx, { at, ...f }) {
      const shop = acting(ctx);
      const now = JSON.parse(ctx.db.val('SELECT settings FROM shops WHERE org=?', shop.org));
      ctx.db.run('UPDATE shops SET settings=? WHERE org=?', JSON.stringify({ ...now, ...f, ...at }), shop.org);
      SHOP.touch(ctx, shop.org);
      return { shop: shop.org };
    },
  },
  /** Stop or start taking orders. Orders already placed are not touched. */
  'shop.pause': {
    scope: 'work',
    org: ['sell', 'staff'],
    fields: { paused: B },
    run(ctx, f) {
      const shop = acting(ctx);
      const now = JSON.parse(ctx.db.val('SELECT settings FROM shops WHERE org=?', shop.org));
      ctx.db.run('UPDATE shops SET settings=? WHERE org=?', JSON.stringify({ ...now, paused: f.paused }), shop.org);
      ctx.touch('*');
      return { paused: f.paused };
    },
  },
  /** Close for good. Waits until nobody is owed an order, so closing can never strand a buyer. */
  'shop.close': {
    scope: 'exit',
    safe: true,
    org: 'treasury',
    fields: {},
    run(ctx) {
      const shop = acting(ctx);
      need(!ctx.db.get('SELECT 1 FROM shop_orders WHERE shop=? AND ended_at IS NULL', shop.org), 'STATE', 'Finish or refuse the open orders first.', 'Primero termina o rechaza los pedidos abiertos.');
      for (const i of items.of(ctx.db, shop.org)) if (FEED.get(ctx.db, i.id)) FEED.close(ctx, i.id);
      ctx.db.run("UPDATE shops SET state='closed' WHERE org=?", shop.org);
      return { shop: shop.org };
    },
  },
  'shop.item': {
    scope: 'work',
    org: 'publish',
    fields: { item: Opt(ID), ...ITEM },
    run(ctx, f) {
      const shop = acting(ctx);
      if (!f.item) return { item: addItem(ctx, shop, f) };
      const i = itemOf(ctx, shop, f.item);
      need(!f.memberPrice || f.memberPrice < f.price, 'INPUT', 'The member price must be lower than the normal price.', 'El precio de miembro debe ser menor que el normal.', { status: 400 });
      need(f.count === undefined, 'INPUT', 'Change the count from the stock page, so there is a record of why.', 'Cambia la cantidad desde inventario, para que quede registrado el motivo.', { status: 400 });
      ctx.db.run('UPDATE shop_items SET name=?,about=?,section=?,price=?,member_price=?,tax=?,options=?,other=?,adult=? WHERE id=?', f.name, f.about, f.section, f.price, f.memberPrice ?? null, f.tax, JSON.stringify(f.options), f.other ? JSON.stringify(f.other) : null, f.adult ? 1 : 0, i.id);
      relist(ctx, i.id);
      SHOP.touch(ctx, shop.org);
      return { item: i.id };
    },
  },
  'shop.item_off': {
    scope: 'work',
    org: 'publish',
    fields: { item: ID },
    run(ctx, f) {
      const shop = acting(ctx);
      const i = itemOf(ctx, shop, f.item);
      ctx.db.run("UPDATE shop_items SET state='off' WHERE id=?", i.id);
      relist(ctx, i.id);
      return { item: i.id };
    },
  },
  'shop.sold_out': {
    scope: 'work',
    org: ['inventory', 'sell'],
    fields: { item: ID, out: B },
    run(ctx, f) {
      const shop = acting(ctx);
      const i = itemOf(ctx, shop, f.item);
      ctx.db.run('UPDATE shop_items SET state=? WHERE id=?', f.out ? 'sold-out' : 'on', i.id);
      relist(ctx, i.id);
      SHOP.touch(ctx, shop.org);
      return { item: i.id, out: f.out };
    },
  },
  /** `count` is what is on the shelf now, counted by a person. It can never go below what is promised to buyers. */
  'shop.stock': {
    scope: 'work',
    org: 'inventory',
    fields: { item: ID, count: Opt(I(0, 1_000_000)), add: Opt(I(-1_000_000, 1_000_000)), stop: Opt(B, false), why: Opt(S(0, 120), '') },
    run(ctx, f) {
      const shop = acting(ctx);
      const i = itemOf(ctx, shop, f.item);
      need([f.count !== undefined, f.add !== undefined, f.stop].filter(Boolean).length === 1, 'INPUT', 'Give a new count, an amount to add, or stop counting.', 'Indica una cantidad nueva, cuánto agregar o deja de contar.', { status: 400 });
      if (f.stop) {
        need(!i.reserved, 'STATE', `${i.reserved} are promised to open orders. Finish those first.`, `${i.reserved} están prometidos en pedidos abiertos. Termínalos primero.`);
        if (i.on_hand) stock(ctx, i.id, { hand: -i.on_hand, why: 'stopped-counting' });
        ctx.db.run('UPDATE shop_items SET counted=0 WHERE id=?', i.id);
        relist(ctx, i.id);
        return { item: i.id, counted: false };
      }
      if (!i.counted) ctx.db.run('UPDATE shop_items SET counted=1 WHERE id=?', i.id);
      const hand = f.count !== undefined ? f.count - i.on_hand : f.add;
      need(i.on_hand + hand >= i.reserved, 'STATE', `${i.reserved} are promised to open orders, so the count cannot be lower. Mark what is missing in the order first.`, `${i.reserved} están prometidos en pedidos abiertos, así que no puede haber menos. Primero marca lo que falta en el pedido.`, { detail: { reserved: i.reserved } });
      stock(ctx, i.id, { hand, why: f.why || (f.count !== undefined ? 'count' : 'added') });
      SHOP.touch(ctx, shop.org);
      return { item: i.id, count: i.on_hand + hand };
    },
  },
  'shop.photo': {
    scope: 'work',
    org: ['publish', 'sell'],
    fields: { ref: ID, ...PICTURE },
    run(ctx, f) {
      const owner = ctx.db.val('SELECT shop FROM shop_items WHERE id=?', f.ref) ?? ctx.db.val('SELECT seller FROM used_items WHERE id=?', f.ref) ?? ctx.db.val('SELECT owner FROM rent_items WHERE id=?', f.ref);
      need(owner === ctx.actor, 'NOT_FOUND', 'Add the photo to something you are selling.', 'Agrega la foto a algo que tú vendes.', { status: 404 });
      if (ctx.membership && f.ref.startsWith('it_')) need(ctx.membership.scopes.includes('publish'), 'NOT_ALLOWED', 'Your role here does not change the menu.', 'Tu función aquí no cambia el menú.', { status: 403 });
      picture(ctx, f.ref, f);
      return { ref: f.ref };
    },
  },
  /** Show one item to people nearby. It leaves the list by itself when it runs out. */
  'shop.post': {
    scope: 'work',
    org: 'publish',
    fields: { item: ID, hours: I(1, 168) },
    run(ctx, f) {
      const shop = acting(ctx);
      const i = itemOf(ctx, shop, f.item);
      need(items.open(i) && shop.state === 'on', 'SOLD_OUT', 'This is sold out. Add stock first.', 'Esto está agotado. Primero agrega existencias.');
      const until = ctx.now + f.hours * HOUR;
      const live = ctx.db.val("SELECT COUNT(*) FROM feed WHERE by=? AND ref LIKE 'it_%' AND ref<>? AND state<>'closed' AND expires_at>?", shop.org, i.id, ctx.now);
      need(live < 3, 'LIMIT', 'You can show three items nearby at once. Take one down first.', 'Puedes mostrar tres productos cerca a la vez. Quita uno primero.');
      const amount = i.price + i.tax;
      const econ = { payer: 'the-customer', beneficiary: shop.org, value: amount, source: 'set-aside-when-booked', agreement: 'ps.terms.v1', proof: 'code', deadline: until, remedy: 'independent-review-and-appeal' };
      const post = { title: i.name, body: i.about || SHOP.name(ctx.db, shop.org), other: i.other ? JSON.stringify({ title: i.other.name, scope: i.other.about, machine: false }) : null, amount, expires_at: until, state: 'open', closed_at: null, slots: i.counted ? i.left : 1, needs: JSON.stringify(i.adult ? ['adult'] : []), econ: JSON.stringify(econ) };
      if (FEED.get(ctx.db, i.id)) FEED.update(ctx, i.id, post);
      else FEED.publish(ctx, { ref: i.id, kind: 'sale', by: shop.org, title: post.title, body: post.body, other: i.other && { title: i.other.name, scope: i.other.about, machine: false }, asset: 'USD', amount, econ, lat: shop.lat / 1e6, lon: shop.lon / 1e6, area: shop.area, expiresAt: until, slots: post.slots, needs: i.adult ? ['adult'] : [] });
      return { item: i.id, until };
    },
  },
  'shop.unpost': {
    scope: 'work',
    org: 'publish',
    fields: { item: ID },
    run(ctx, f) {
      const i = itemOf(ctx, acting(ctx), f.item);
      need(FEED.get(ctx.db, i.id), 'STATE', 'That item is not shown nearby.', 'Ese producto no se muestra cerca.');
      FEED.close(ctx, i.id);
      return { item: i.id };
    },
  },
  'shop.discount': {
    scope: 'work',
    org: 'publish',
    fields: { name: S(2, 40), es: Opt(S(2, 40)), percent: Opt(I(1, 90), 0), amount: Opt(I(1, 1_000_000), 0), min: Opt(I(0, 100_000_000), 0), startsAt: Opt(AT), endsAt: AT },
    run(ctx, f) {
      const shop = acting(ctx);
      need(!!f.percent !== !!f.amount, 'INPUT', 'Choose a percentage or an amount, not both.', 'Elige un porcentaje o un monto, no ambos.', { status: 400 });
      need(!f.amount || f.min > f.amount, 'INPUT', 'Set a minimum order above the discount, so nothing ends up free by accident.', 'Pon un pedido mínimo mayor que el descuento, para que nada quede gratis por error.', { status: 400 });
      need(f.endsAt > (f.startsAt ?? ctx.now), 'INPUT', 'The end must come after the start.', 'El final debe ser después del inicio.', { status: 400 });
      const d = id('dc');
      ctx.db.run("INSERT INTO shop_discounts VALUES(?,?,?,?,?,?,?,?,?,'on')", d, shop.org, f.name, f.es ?? f.name, f.percent, f.amount, f.min, f.startsAt ?? ctx.now, f.endsAt);
      return { discount: d };
    },
  },
  'shop.discount_end': {
    scope: 'work',
    org: 'publish',
    fields: { discount: ID },
    run(ctx, f) {
      need(ctx.db.run("UPDATE shop_discounts SET state='ended' WHERE id=? AND shop=? AND state='on'", f.discount, acting(ctx).org).changes, 'NOT_FOUND', 'That discount is not running.', 'Ese descuento no está activo.', { status: 404 });
      return { discount: f.discount };
    },
  },
  /** Give someone a job here, or change it. Nobody can hand out a power they do not hold themselves. */
  'shop.staff': {
    scope: 'security',
    org: 'staff',
    fields: { who: S(3, 64), role: E(...Object.keys(ROLES)), refundEach: Opt(I(0, 100_000_00), 2000), refundDay: Opt(I(0, 1_000_000_00), 6000) },
    run(ctx, f) {
      const shop = acting(ctx);
      const mine = sales.limits(ctx.db, shop, ctx.person, dayOf(ctx.now, shop.tz));
      need(!mine || (f.refundEach <= mine.each && f.refundDay <= mine.day), 'NOT_ALLOWED', 'You cannot give a refund limit higher than your own.', 'No puedes dar un límite de devolución mayor que el tuyo.', { status: 403 });
      const r = ROLES[f.role];
      const out = ctx.engine.commands['org.invite'].run(ctx, { who: f.who, title: r.en, scopes: r.scopes });
      ctx.db.run('INSERT INTO shop_team(shop,person,refund_each,refund_day) VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET refund_each=excluded.refund_each,refund_day=excluded.refund_day', shop.org, out.invited, f.refundEach, f.refundDay);
      SHOP.touch(ctx, shop.org);
      return { invited: out.invited, role: f.role };
    },
  },
  /** Only the person who would get the tips can turn this on, for themselves. */
  'shop.tips': {
    scope: 'social',
    fields: { shop: ID, on: B },
    run(ctx, f) {
      need(SHOP.scopes(ctx.db, f.shop, ctx.person).length, 'NOT_FOUND', 'You do not work at that shop.', 'No trabajas en esa tienda.', { status: 404 });
      ctx.db.run('INSERT INTO shop_team(shop,person,tips) VALUES(?,?,?) ON CONFLICT DO UPDATE SET tips=excluded.tips', f.shop, ctx.person, f.on ? 1 : 0);
      SHOP.touch(ctx, f.shop);
      return { on: f.on };
    },
  },
  /** Free, private and only about price. The shop sees how many members it has, never who they are. */
  'shop.regular': {
    scope: 'social',
    fields: { shop: ID, on: B },
    run(ctx, f) {
      const shop = SHOP.need(ctx.db, f.shop);
      if (f.on) ctx.db.run('INSERT INTO shop_regulars VALUES(?,?,?,NULL) ON CONFLICT DO UPDATE SET joined_at=excluded.joined_at,left_at=NULL', shop.head, ctx.person, ctx.now);
      else ctx.db.run('UPDATE shop_regulars SET left_at=? WHERE head=? AND person=?', ctx.now, shop.head, ctx.person);
      return { on: f.on };
    },
  },
  ...orders.commands,
  ...sales.commands,
  ...till.commands,
  ...used.commands,
};

const sideOf = (db, x, now) => ({ orders: db.all('SELECT id,shop,number,state,placed_at FROM shop_orders WHERE buyer=? AND (ended_at IS NULL OR ended_at>?) ORDER BY placed_at DESC LIMIT 30', x, now - 30 * DAY), bills: db.all("SELECT id,shop,number,title,total,paid,due_at,state FROM shop_invoices WHERE payer=? AND (state='open' OR at>?) ORDER BY state<>'open',due_at LIMIT 30", x, now - 90 * DAY) });
const views = {
  /** Everything a passer-by needs before ordering, without an account. */
  'shop.page': {
    who: 'anyone',
    fields: { shop: S(3, 64) },
    run(ctx, f) {
      const shop = SHOP.need(ctx.db, find(ctx, f.shop).id);
      const card = P.card(ctx.db, shop.org);
      const all = items.of(ctx.db, shop.org);
      const pics = new Set(ctx.db.all('SELECT ref FROM shop_pictures WHERE owner=?', shop.org).map((b) => b.ref));
      return {
        id: shop.org, card, about: P.get(ctx.db, shop.org).about, state: shop.state, spot: shop.spot, area: shop.area, hours: shop.hours, tz: shop.tz, now: ctx.now, open: openNow(shop.hours, ctx.now, shop.tz), paused: shop.paused, taxLabel: shop.taxLabel, minOrder: shop.minOrder, keepPct: shop.keepPct, acceptMin: shop.acceptMin,
        regular: member(ctx.db, shop, ctx.actor), hasMemberPrices: all.some((i) => i.member_price),
        items: all.map((i) => ({ ...menuItem(i), photo: pics.has(i.id) })),
        discounts: ctx.db.all("SELECT name,es,percent,amount,min,ends_at FROM shop_discounts WHERE shop=? AND state='on' AND starts_at<=? AND ends_at>?", shop.org, ctx.now, ctx.now),
        tippable: tippable(ctx.db, shop.org),
        places: ctx.db.all("SELECT org FROM shops WHERE head=? AND org<>? AND state='on'", shop.head, shop.org).map((s) => ({ id: s.org, name: SHOP.name(ctx.db, s.org), spot: SHOP.get(ctx.db, s.org).spot })),
        works: ctx.person ? SHOP.scopes(ctx.db, shop.org, ctx.person).length > 0 : false,
      };
    },
  },
  'shop.find': {
    who: 'anyone',
    fields: { at: Opt(PLACE), q: Opt(S(0, 40), '') },
    run(ctx, f) {
      const here = f.at && { lat: f.at.lat / 1e6, lon: f.at.lon / 1e6 };
      const list = ctx.db.all("SELECT org FROM shops WHERE state='on' LIMIT 500").map((r) => SHOP.get(ctx.db, r.org)).filter((s) => items.of(ctx.db, s.org).length && !(ctx.actor && ctx.hook('contact.blocked', ctx.actor, s.org).some(Boolean)))
        .map((s) => ({ id: s.org, name: SHOP.name(ctx.db, s.org), spot: s.spot, open: openNow(s.hours, ctx.now, s.tz) && !s.paused, meters: here ? Math.round(meters(here, { lat: s.lat / 1e6, lon: s.lon / 1e6 }) / 100) * 100 : null }))
        .filter((s) => !f.q || s.name.toLowerCase().includes(f.q.toLowerCase()));
      return { shops: list.sort((a, b) => b.open - a.open || (a.meters ?? 0) - (b.meters ?? 0)).slice(0, 50) };
    },
  },
  /** The places this person works, and only those. Money figures show only where they hold the money. */
  'shop.yours': {
    fields: {},
    run(ctx) {
      const { db } = ctx;
      const mine = db.all('SELECT s.org FROM shops s JOIN members m ON m.org=s.org WHERE m.person=? AND m.joined_at IS NOT NULL AND m.ended_at IS NULL ORDER BY s.at', ctx.person).map((r) => SHOP.get(db, r.org));
      return {
        now: ctx.now,
        shops: mine.map((s) => {
          const scopes = SHOP.scopes(db, s.org, ctx.person);
          const money = scopes.includes('treasury');
          return { id: s.org, head: s.head, state: s.state, paused: s.paused, open: openNow(s.hours, ctx.now, s.tz), spot: s.spot, scopes, name: SHOP.name(db, s.org), waiting: scopes.includes('sell') ? db.val("SELECT COUNT(*) FROM shop_orders WHERE shop=? AND state='placed'", s.org) : null, today: money ? db.val('SELECT COALESCE(SUM(amount),0) FROM shop_sales WHERE shop=? AND day=?', s.org, dayOf(ctx.now, s.tz)) : null };
        }),
        invited: db.all('SELECT m.org,m.title FROM members m JOIN shops s ON s.org=m.org WHERE m.person=? AND m.joined_at IS NULL AND m.ended_at IS NULL', ctx.person).map((m) => ({ ...m, name: SHOP.name(db, m.org) })),
      };
    },
  },
  /** One person's own side: open orders, bills, receipts, and things bought or sold between neighbors. */
  'shop.mine': {
    fields: {},
    run(ctx) {
      const { db, actor } = ctx;
      const s = sideOf(db, actor, ctx.now);
      const name = (o) => ({ ...o, shopName: SHOP.name(db, o.shop) });
      return {
        now: ctx.now,
        orders: s.orders.map(name),
        bills: s.bills.map(name),
        asked: db.all("SELECT id,shop,reason,expires_at FROM shop_charges WHERE payer=? AND state='open' AND expires_at>?", actor, ctx.now).map(name),
        receipts: db.all('SELECT id,shop,kind,title,es,amount,tip,at FROM shop_sales WHERE buyer=? ORDER BY at DESC LIMIT 40', actor).map(name),
        listings: db.all('SELECT id,title,price,state FROM used_items WHERE seller=? ORDER BY at DESC LIMIT 40', actor).map((u) => ({ ...u, offers: db.val("SELECT COUNT(*) FROM used_deals WHERE listing=? AND state='offered'", u.id) })),
        deals: db.all('SELECT d.id,d.state,d.amount,d.buyer,u.title FROM used_deals d JOIN used_items u ON u.id=d.listing WHERE d.buyer=? OR d.seller=? ORDER BY d.at DESC LIMIT 40', actor, actor).map((d) => ({ ...d, buying: d.buyer === actor, buyer: undefined })),
      };
    },
  },
  /** The page behind the counter. What it holds depends on what this person may do at this location. */
  'shop.desk': {
    fields: {},
    run(ctx) {
      const s = seeing(ctx);
      const { db } = ctx;
      const { scopes } = ctx.membership;
      const has = (...x) => scopes.some((y) => x.includes(y));
      const team = db.get('SELECT tips FROM shop_team WHERE shop=? AND person=?', s.org, ctx.person);
      const day = dayOf(ctx.now, s.tz);
      return {
        id: s.org, name: SHOP.name(db, s.org), handle: P.card(db, s.org).handle, scopes, now: ctx.now, today: day, settings: has('staff') ? { ...s } : null, state: s.state, paused: s.paused, open: openNow(s.hours, ctx.now, s.tz), spot: s.spot, tz: s.tz, taxLabel: s.taxLabel,
        tips: !!team?.tips, refunds: has('sell', 'treasury') ? sales.limits(db, s, ctx.person, day) : { each: 0, day: 0, left: 0 },
        orders: has('sell') ? Object.fromEntries(db.all('SELECT state,COUNT(*) AS n FROM shop_orders WHERE shop=? AND ended_at IS NULL GROUP BY state', s.org).map((r) => [r.state, r.n])) : null,
        asks: has('sell', 'treasury') ? db.val("SELECT COUNT(*) FROM shop_asks WHERE shop=? AND state='open'", s.org) : 0,
        signing: has('staff', 'treasury') ? db.val("SELECT COUNT(*) FROM shop_shifts WHERE shop=? AND state='waiting' AND person<>? AND closed_by<>?", s.org, ctx.person, ctx.person) : 0,
        shift: db.get("SELECT id,opened_at FROM shop_shifts WHERE shop=? AND person=? AND state='open'", s.org, ctx.person) ?? null,
        money: has('treasury') ? { available: journal.balance(db, s.org, 'available', 'USD'), today: db.val('SELECT COALESCE(SUM(amount),0) FROM shop_sales WHERE shop=? AND day=?', s.org, day) } : null,
        items: items.of(db, s.org).map((i) => ({ ...menuItem(i), sold: i.state === 'sold-out', counted: i.counted, onHand: i.on_hand, reserved: i.reserved, left: i.left, photo: pictured(db, i.id), posted: (() => { const p = FEED.get(db, i.id); return p && p.state !== 'closed' && p.expires_at > ctx.now ? p.expires_at : null; })() })),
        discounts: has('publish') ? db.all("SELECT * FROM shop_discounts WHERE shop=? AND state='on' AND ends_at>?", s.org, ctx.now) : [],
        members: has('publish', 'treasury') ? db.val('SELECT COUNT(*) FROM shop_regulars WHERE head=? AND left_at IS NULL', s.head) : null,
        staff: has('staff') ? db.all('SELECT m.person,m.title,m.scopes,m.joined_at,t.tips,t.refund_each,t.refund_day FROM members m LEFT JOIN shop_team t ON t.shop=m.org AND t.person=m.person WHERE m.org=? AND m.ended_at IS NULL ORDER BY m.joined_at', s.org).map((m) => ({ ...m, scopes: JSON.parse(m.scopes), name: P.card(db, m.person).name })) : null,
        head: s.head === s.org,
      };
    },
  },
  'shop.picture': {
    who: 'anyone',
    fields: { ref: ID },
    run(ctx, f) {
      const b = ctx.db.get('SELECT mime,bytes FROM shop_pictures WHERE ref=?', f.ref);
      need(b, 'NOT_FOUND', 'There is no picture.', 'No hay foto.', { status: 404 });
      return { mime: b.mime, data: Buffer.from(b.bytes).toString('base64') };
    },
  },
  ...orders.views,
  ...sales.views,
  ...till.views,
  ...used.views,
};

/* ---------- what may not be done around the edges ---------- */
const GENERAL = new Set(['agreement.dispute', 'agreement.state', 'agreement.settle', 'agreement.appeal']);
const MONEY = ['treasury', 'hire'];
/**
 * Two doors stay shut. Someone who only sells at a shop cannot spend its money through another feature, and a
 * sale with its own buyer protection cannot be reworked into something without it.
 */
function gate(ctx, spec, env) {
  const { db } = ctx;
  const f = env.input ?? {};
  const own = /^(shop|used|rent)\./.test(env.name);
  if (ctx.membership && !own && SHOP.get(db, ctx.actor) && !ctx.membership.scopes.some((s) => MONEY.includes(s))) {
    const pays = spec.scope === 'money' || (env.name === 'agreement.propose' && (f.i === 'pay' || f.fund)) || (env.name === 'agreement.dispute' && f.undisputed > 0);
    need(!pays, 'NOT_ALLOWED', 'Your role at this shop does not include spending its money.', 'Tu función en esta tienda no incluye gastar su dinero.', { status: 403 });
  }
  if (!env.name.startsWith('agreement.')) return;
  const a = typeof f.agreement === 'string' && A.get(db, f.agreement);
  if (f.terms && (f.terms.funding ?? 'reserved') !== 'reserved') {
    const other = a ? [a.payer, a.performer].find((x) => x !== ctx.actor) : db.val('SELECT id FROM principals WHERE id=? OR handle=?', String(f.to ?? ''), String(f.to ?? '').replace(/^@/, '').toLowerCase());
    const live = other && used.openPurchase(db, ctx.actor, other, ctx.now);
    need(!live && !OURS.has(f.terms.kind) && !OURS.has(a?.kind), 'PROTECTED', 'You two are buying and selling something. The money has to be set aside, so the buyer can still say no and get it back.', 'Ustedes están comprando y vendiendo algo. El dinero debe quedar apartado, para que quien compra pueda decir que no y recuperarlo.', { detail: live ? { kind: 'deal', ref: live } : undefined });
  }
  if (!a) return;
  const ours = OURS.has(a.kind) && (db.get('SELECT 1 FROM shop_orders WHERE id=? UNION SELECT 1 FROM used_deals WHERE id=? UNION SELECT 1 FROM rent_bookings WHERE rental_id=? OR deposit_id=? UNION SELECT 1 FROM shop_sales WHERE id=?', a.id, a.id, a.id, a.id, a.id));
  need(!ours || (GENERAL.has(env.name) && !(f.undisputed > 0)), 'OWN_PAGE', 'This purchase has its own page with its own steps. Open it there.', 'Esta compra tiene su propia página con sus propios pasos. Ábrela ahí.', { detail: { kind: a.kind, ref: a.id } });
}

function audits(db) {
  const bad = [];
  const held = orders.promised(db);
  for (const i of db.all('SELECT i.id,i.counted,i.on_hand,i.reserved,COALESCE(SUM(l.hand),0) AS hand,COALESCE(SUM(l.held),0) AS held FROM shop_items i LEFT JOIN shop_stock_log l ON l.item=i.id GROUP BY i.id')) {
    if (i.hand !== i.on_hand || i.held !== i.reserved) bad.push({ check: 'stock-differs-from-its-record', id: i.id });
    if ((held.get(i.id) ?? 0) !== i.reserved) bad.push({ check: 'promised-stock-has-no-order', id: i.id });
  }
  for (const o of db.all("SELECT o.id FROM shop_orders o JOIN agreements a ON a.id=o.id WHERE (o.ended_at IS NULL)=(a.state='closed') OR (o.state='placed')<>(a.state='proposed')")) bad.push({ check: 'order-and-agreement-disagree', id: o.id });
  return [...bad, ...sales.audits(db), ...till.audits(db), ...used.audits(db)];
}

const SALE = 'test/accept/ps-merchant.test.mjs';
const RAIL = 'A licensed payment provider, the merchant\'s own verified account with it, and the local licences and tax registration the merchant needs.';
export default {
  name: 'shop',
  migrations,
  commands,
  views,
  gate,
  audits: [audits],
  timers: { ...orders.timers, ...sales.timers, ...till.timers, ...used.timers },
  hooks: {
    'agreement.closed'(ctx, a, t, how) {
      orders.closed(ctx, a, t, how);
      used.closed(ctx, a, t, how);
    },
    /** Names for money lines that are not an agreement or a post. */
    'money.title'(ctx, ref) {
      const r = ctx.db.get('SELECT s.title FROM shop_refunds r JOIN shop_sales s ON s.id=r.sale WHERE r.id=?', ref);
      const k = !r && ctx.db.get('SELECT shop FROM shop_takes WHERE id=?', ref);
      return r?.title ?? (k ? SHOP.name(ctx.db, k.shop) : null);
    },
    'me.export': (ctx, person) => ({ shopping: { ...sideOf(ctx.db, person, 0), receipts: ctx.db.all('SELECT id,shop,kind,title,amount,tax,tip,lines,discounts,at FROM shop_sales WHERE buyer=?', person), memberships: ctx.db.all('SELECT head,joined_at,left_at FROM shop_regulars WHERE person=?', person), listings: ctx.db.all('SELECT id,title,about,condition,price,state,at FROM used_items WHERE seller=?', person), usedDeals: ctx.db.all('SELECT id,listing,amount,state,at,ended_at FROM used_deals WHERE buyer=? OR seller=?', person, person) } }),
  },
  capabilities: [
    { id: 'shop.menu', version: 1, en: 'Set up a shop with a menu, prices, stock and hours', es: 'Montar una tienda con menú, precios, existencias y horario', status: 'simulated', command: 'shop.open', gate: 'The merchant confirms their own business registration, food or sales permits and tax registration.', proof: SALE },
    { id: 'shop.orders', version: 1, en: 'Order for pickup with the money and the stock set aside', es: 'Pedir para recoger con el dinero y las existencias apartados', status: 'simulated', command: 'shop.order', gate: RAIL, proof: SALE },
    { id: 'shop.checkout', version: 1, en: 'Pay at the counter with a QR, a link or a typed code', es: 'Pagar en el mostrador con QR, enlace o código escrito', status: 'simulated', command: 'shop.charge_pay', gate: RAIL + ' A tag or card reader needs a hardware test on real devices, which has not been done.', proof: SALE },
    { id: 'shop.bills', version: 1, en: 'Send a bill with a due date and take part payments', es: 'Enviar una factura con vencimiento y recibir pagos parciales', status: 'simulated', command: 'shop.invoice', gate: RAIL, proof: SALE },
    { id: 'shop.staff', version: 1, en: 'Staff with limits, shifts, a counted drawer and a day report', es: 'Personal con límites, turnos, caja contada y reporte del día', status: 'simulated', command: 'shop.staff', gate: 'Local wage, tip and record-keeping rules checked by someone qualified.', proof: SALE },
    { id: 'shop.used', version: 1, en: 'Buy a used item after you have seen it', es: 'Comprar algo usado después de verlo', status: 'simulated', command: 'used.buy', gate: RAIL, proof: 'test/accept/rent.test.mjs' },
  ],
};
