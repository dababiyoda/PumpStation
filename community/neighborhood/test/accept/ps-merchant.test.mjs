import assert from 'node:assert/strict';
import test from 'node:test';
import { DAY, HOUR, MIN, YBOR, refused, town } from '../town.mjs';

/** Every person here is a separate client with a separate key, talking to a real local server over HTTP. */
const clean = (w) => assert.deepEqual(w.engine.audit().problems, []);
const CART = { name: 'Rosa Tacos', spot: 'Corner of 7th Ave and 15th St', area: 'Ybor City', at: YBOR, tz: 'America/New_York', taxLabel: 'Sales tax (7.5%)' };
/** A street cart: one owner, one phone, three things on the menu. */
async function cart(w, owner, handle = 'rosatacos', more = {}) {
  const { shop } = await owner.do('shop.open', { ...CART, handle, ...more });
  const add = async (f) => (await owner.do('shop.item', f, { as: shop })).item;
  const taco = await add({ name: 'Taco', other: { name: 'Taco' }, section: 'Food', price: 400, tax: 30, count: 10, options: [{ name: 'Filling', es: 'Relleno', pick: 'one', choices: [{ name: 'Chicken', es: 'Pollo' }, { name: 'Shrimp', es: 'Camarón', extra: 150 }] }] });
  const water = await add({ name: 'Water', other: { name: 'Agua' }, section: 'Drinks', price: 200, tax: 15 });
  const cake = await add({ name: 'Flan', other: { name: 'Flan' }, section: 'Sweets', price: 500, tax: 0, memberPrice: 450, count: 1 });
  return { shop, taco, water, cake };
}
const CHICKEN = ['0.0'];
async function order(buyer, shop, lines, more = {}) {
  const f = { shop, lines, tip: 0, note: '', ...more };
  const q = await buyer.view('shop.quote', f);
  return { q, send: () => buyer.do('shop.order', { ...f, seenAt: q.seenAt, digest: q.digest }) };
}
const place = async (...a) => (await (await order(...a)).send()).order;
const money = async (p, as) => (await p.view('money', {}, as)).balances.USD?.available ?? 0;
/** The seller asks, the buyer looks, then pays exactly what they saw. */
async function look(buyer, key, more = {}) {
  const v = await buyer.view('shop.charge', { key, ...more });
  return { v, input: { key, ...more, digest: v.bill.digest } };
}
const crew = async (w, owner, shop, who, role = 'cashier', more = {}) => {
  await owner.do('shop.staff', { who: '@' + who.handle, role, ...more }, { as: shop });
  await who.do('org.join', { org: shop });
};

test('a street cart opens on one phone, sells for pickup and the day matches the journal', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const sam = await w.phone('sam', 'Sam', { usd: 5000 });
  const s = await cart(w, rosa);
  const menu = await sam.view('shop.page', { shop: 'rosatacos' });
  assert.equal(menu.open, true);
  assert.deepEqual(menu.items.map((i) => [i.section, i.name, i.price, i.tax]), [['Drinks', 'Water', 200, 15], ['Food', 'Taco', 400, 30], ['Sweets', 'Flan', 500, 0]]);
  await rosa.do('shop.post', { item: s.taco, hours: 6 }, { as: s.shop });
  assert.equal((await sam.view('feed', { kinds: ['sale'], at: YBOR })).list.find((f) => f.ref === s.taco).amount, 430);
  await rosa.do('shop.tips', { shop: s.shop, on: true });

  const { q, send } = await order(sam, s.shop, [{ item: s.taco, qty: 2, options: ['0.1'] }, { item: s.water, qty: 1 }], { tip: 300, tipTo: rosa.person, note: 'No onions' });
  assert.deepEqual([q.subtotal, q.tax, q.goods, q.tip, q.total], [1300, 75, 1375, 300, 1675]);
  const { order: id, number } = await send();
  assert.equal(number, 1);
  assert.equal(await money(sam), 5000 - 1675);
  assert.equal(await money(rosa, s.shop), 0);

  await rosa.do('shop.order_accept', { order: id, minutes: 10 }, { as: s.shop });
  await rosa.do('shop.order_ready', { order: id }, { as: s.shop });
  const { code } = await sam.do('shop.order_code', { order: id });
  await assert.rejects(rosa.do('shop.order_hand', { order: id, code: code === '0000' ? '1111' : '0000' }, { as: s.shop }), refused('CODE'));
  const out = await rosa.do('shop.order_hand', { order: id, code }, { as: s.shop });
  assert.deepEqual([out.paid, out.tip], [1375, 300]);
  assert.equal(await money(rosa, s.shop), 1375);
  assert.equal(await money(rosa), 300);

  const day = await rosa.view('shop.day', {}, s.shop);
  assert.deepEqual(day.checks.map((c) => [c.key, c.records, c.journal]), [['sales', 1375, 1375], ['refunds', 0, 0], ['taken', 0, 0]]);
  assert.deepEqual([day.opening, day.closing, day.difference, day.tax.sold, day.tips[0].amount], [0, 1375, 0, 75, 300]);
  assert.equal((await rosa.view('shop.desk', {}, s.shop)).items.find((i) => i.id === s.taco).onHand, 8);
  const receipt = await sam.view('shop.receipt', { sale: id });
  assert.deepEqual([receipt.amount, receipt.tax, receipt.tax_label, receipt.tip, receipt.tipName], [1375, 75, 'Sales tax (7.5%)', 300, 'Rosa']);
  clean(w);
});

test('two buyers reach for the last one at the same moment and only one is charged', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const a = await w.phone('ana', 'Ana', { usd: 2000 });
  const b = await w.phone('ben', 'Ben', { usd: 2000 });
  const s = await cart(w, rosa);
  const [x, y] = await Promise.all([a, b].map((p) => order(p, s.shop, [{ item: s.cake, qty: 1 }])));
  const done = await Promise.allSettled([x.send(), y.send()]);
  assert.deepEqual(done.map((d) => d.status).sort(), ['fulfilled', 'rejected']);
  const lost = done.find((d) => d.status === 'rejected').reason;
  assert.equal(lost.code, 'SOLD_OUT');
  assert.match(lost.message, /Nothing was charged/);
  assert.match(lost.es, /No se cobró nada/);
  assert.deepEqual([await money(a), await money(b)].sort((m, n) => m - n), [1500, 2000]);
  clean(w);
});

test('a price that changes during checkout is never charged under the old yes', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const sam = await w.phone('sam', 'Sam', { usd: 5000 });
  const s = await cart(w, rosa);
  const { q, send } = await order(sam, s.shop, [{ item: s.water, qty: 1 }]);
  await rosa.do('shop.item', { item: s.water, name: 'Water', price: 250, tax: 15 }, { as: s.shop });
  await assert.rejects(send(), (e) => refused('STALE')(e) && e.detail.total === 265);
  assert.equal(await money(sam), 5000);
  const again = await order(sam, s.shop, [{ item: s.water, qty: 1 }]);
  assert.notEqual(again.q.digest, q.digest);
  await again.send();
  // A phone that was offline all afternoon does not order lunch at dinner time.
  const kept = await order(sam, s.shop, [{ item: s.water, qty: 1 }]);
  w.skip(15 * MIN);
  await assert.rejects(kept.send(), refused('STALE'));
  // The tax label and the tip are part of what the buyer agrees to as well.
  const { key } = await rosa.do('shop.charge', { reason: 'Two waters', amount: 400, tax: 30 }, { as: s.shop });
  const { input } = await look(sam, key);
  await rosa.do('shop.settings', { ...CART, name: undefined, at: undefined, tz: undefined, taxLabel: 'City tax' }, { as: s.shop });
  await assert.rejects(sam.do('shop.charge_pay', input), refused('STALE'));
  clean(w);
});

test('a copied checkout code pays once, and only the person it names can pay a named one', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const [sam, eve] = [await w.phone('sam', 'Sam', { usd: 5000 }), await w.phone('eve', 'Eve', { usd: 5000 })];
  const s = await cart(w, rosa);
  const named = await rosa.do('shop.charge', { reason: 'Catering deposit', amount: 2500, to: '@sam' }, { as: s.shop });
  const seen = await eve.view('shop.charge', { key: named.key });
  assert.equal(seen.forYou, false);
  assert.equal(seen.named, null);
  await assert.rejects(eve.do('shop.charge_pay', { key: named.key, digest: seen.bill.digest }), refused('NOT_YOURS'));
  await sam.do('shop.charge_pay', (await look(sam, named.key)).input);

  // Two people hold the same picture of an open code. The first yes wins and the other is told plainly.
  const open = await rosa.do('shop.charge', { reason: 'Lunch', amount: 900 }, { as: s.shop });
  const both = await Promise.all([look(sam, open.key), look(eve, open.key)]);
  const done = await Promise.allSettled([sam.do('shop.charge_pay', both[0].input), eve.do('shop.charge_pay', both[1].input)]);
  assert.deepEqual(done.map((d) => d.status).sort(), ['fulfilled', 'rejected']);
  const lost = done.find((d) => d.status === 'rejected').reason;
  assert.equal(lost.code, 'PAID');
  assert.match(lost.message, /You were not charged/);
  assert.equal((await money(sam)) + (await money(eve)), 10000 - 2500 - 900);
  assert.equal((await money(rosa, s.shop)), 3400);
  // A stranger who still has the picture learns that it is paid, not by whom.
  const after = await eve.view('shop.charge', { key: named.key });
  assert.deepEqual([after.state, after.paidBy, after.sale], ['paid', undefined, undefined]);

  const late = await rosa.do('shop.charge', { reason: 'Late lunch', amount: 900, minutes: 5 }, { as: s.shop });
  const l = await look(sam, late.key);
  w.skip(5 * MIN);
  await assert.rejects(sam.do('shop.charge_pay', l.input), refused('EXPIRED'));
  clean(w);
});

test('a double tap, a lost answer and a restart still make one payment', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const sam = await w.phone('sam', 'Sam', { usd: 5000 });
  const s = await cart(w, rosa);
  const { key } = await rosa.do('shop.charge', { reason: 'Lunch', amount: 1200, tax: 90 }, { as: s.shop });
  const { input } = await look(sam, key);
  const tap = sam.request('shop.charge_pay', input);
  const [one, two] = await Promise.all([sam.submit(tap), sam.submit(tap)]);
  assert.equal(one.sale, two.sale);
  // A second, separate tap is a different request. It is refused and points at the receipt that exists.
  await assert.rejects(sam.do('shop.charge_pay', input), (e) => refused('PAID')(e) && e.detail.sale === one.sale);
  await w.restart();
  assert.equal((await sam.submit(tap)).sale, one.sale);
  assert.equal(await money(sam), 5000 - 1290);
  assert.equal(await money(rosa, s.shop), 1290);

  // An order placed just before the lights went out is still there, with its money and its deadline.
  const { q, send } = await order(sam, s.shop, [{ item: s.taco, qty: 1, options: CHICKEN }]);
  const { order: id } = await send();
  await w.restart();
  assert.equal((await rosa.view('shop.orders', {}, s.shop)).orders[0].held, q.total);
  await w.wait(16 * MIN);
  assert.equal((await sam.view('shop.order', { order: id })).state, 'expired');
  assert.equal(await money(sam), 5000 - 1290);
  clean(w);
});

test('the typed code reaches the same request, and guessing is stopped', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const [sam, eve] = [await w.phone('sam', 'Sam', { usd: 5000 }), await w.phone('eve', 'Eve', { usd: 5000 })];
  const s = await cart(w, rosa);
  const c = await rosa.do('shop.charge', { reason: 'Lunch', lines: [{ item: s.taco, qty: 2, options: CHICKEN }] }, { as: s.shop });
  assert.match(c.code, /^\d{6}$/);
  const { charge } = await sam.do('shop.charge_open', { code: c.code });
  const v = await sam.view('shop.charge', { charge });
  assert.equal(v.bill.total, 860);
  await assert.rejects(eve.view('shop.charge', { charge }), refused('NOT_FOUND'));
  const wrong = String((Number(c.code) + 1) % 1_000_000).padStart(6, '0');
  for (let i = 0; i < 8; i++) await assert.rejects(eve.do('shop.charge_open', { code: wrong }), refused('CODE'));
  await assert.rejects(eve.do('shop.charge_open', { code: c.code }), refused('SLOW_DOWN'));
  await sam.do('shop.charge_pay', { charge, digest: v.bill.digest });
  assert.equal((await rosa.view('shop.desk', {}, s.shop)).items.find((i) => i.id === s.taco).onHand, 8);
  await assert.rejects(sam.do('shop.charge_open', { code: c.code }), refused('CODE'));
  // Neither secret is ever written down, not even in the signed record of what happened.
  const log = w.engine.db.all('SELECT * FROM shop_charges').concat(w.engine.db.all('SELECT * FROM log')).map((r) => JSON.stringify(r)).join('\n');
  assert.ok(!log.includes(c.key) && !log.includes(`"${c.code}"`));
  clean(w);
});

test('a cashier sells and refunds up to a limit, and nothing more', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const [sam, cass, ivy] = [await w.phone('sam', 'Sam', { usd: 20000 }), await w.phone('cass'), await w.phone('ivy')];
  const s = await cart(w, rosa);
  await crew(w, rosa, s.shop, cass, 'cashier', { refundEach: 1000, refundDay: 1500 });
  const as = { as: s.shop };
  const { key } = await cass.do('shop.charge', { reason: 'Catering', amount: 6000, tax: 450 }, as);
  const { sale } = await sam.do('shop.charge_pay', (await look(sam, key)).input);

  await assert.rejects(cass.do('shop.refund', { sale, amount: 1001, before: 0, reason: 'Too much rice' }, as), (e) => refused('OVER_LIMIT')(e) && e.detail.left === 1000);
  await cass.do('shop.refund', { sale, amount: 1000, before: 0, reason: 'Missing sauce' }, as);
  await assert.rejects(cass.do('shop.refund', { sale, amount: 501, before: 1000, reason: 'Again' }, as), refused('OVER_LIMIT'));
  await cass.do('shop.refund', { sale, amount: 500, before: 1000, reason: 'Cold' }, as);
  await assert.rejects(cass.do('shop.refund', { sale, amount: 1, before: 1500, reason: 'One cent' }, as), refused('OVER_LIMIT'));

  for (const [name, input] of [
    ['shop.take_out', { amount: 100 }],
    ['shop.item', { item: s.taco, name: 'Taco', price: 1 }],
    ['shop.stock', { item: s.taco, add: 5 }],
    ['shop.staff', { who: '@ivy', role: 'cashier' }],
    ['shop.discount', { name: 'Friends', percent: 90, endsAt: w.clock.at + DAY }],
    ['shop.settings', { spot: 'Somewhere else' }],
    ['money.test_deposit', { amount: 100 }],
    ['org.invite', { who: '@ivy', title: 'Boss', scopes: ['treasury'] }],
  ]) await assert.rejects(cass.do(name, input, as), (e) => e.status === 403 || refused('NOT_ALLOWED')(e), name);
  // Selling here does not open the shop's money through another feature either.
  const job = { title: 'Help me paint', scope: 'Paint one wall of my own house', doneWhen: 'The wall is white', evidence: 'note', amount: 3000, dueAt: w.clock.at + DAY, reviewHours: 24, area: 'Ybor City', at: YBOR };
  await assert.rejects(cass.do('work.post', job, as), refused('NOT_ALLOWED'));
  await assert.rejects(cass.do('agreement.propose', { to: '@ivy', i: 'pay', terms: { ...job, kind: 'work', at: undefined }, fund: true }, as), refused('NOT_ALLOWED'));
  await assert.rejects(cass.view('shop.day', {}, s.shop), refused('NOT_ALLOWED'));
  assert.equal((await cass.view('shop.desk', {}, s.shop)).money, null);
  assert.equal(await money(rosa, s.shop), 6450 - 1500);
  clean(w);
});

test('a cashier removed in the middle of a shift loses the till at once and the drawer is still closed', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const [sam, cass] = [await w.phone('sam', 'Sam', { usd: 5000 }), await w.phone('cass')];
  const s = await cart(w, rosa);
  const as = { as: s.shop };
  await crew(w, rosa, s.shop, cass);
  await cass.do('shop.tips', { shop: s.shop, on: true });
  const { shift } = await cass.do('shop.shift_open', { float: 5000 }, as);
  await cass.do('shop.cash', { kind: 'sale', amount: 1075 }, as);
  const first = await cass.do('shop.charge', { reason: 'Lunch', amount: 800 }, as);
  await sam.do('shop.charge_pay', (await look(sam, first.key)).input);
  const { key } = await cass.do('shop.charge', { reason: 'More lunch', amount: 900, tips: true }, as);
  const ready = (await look(sam, key)).input;
  const tipped = await order(sam, s.shop, [{ item: s.water, qty: 1 }], { tip: 200, tipTo: cass.person });
  const { order: id } = await tipped.send();

  await rosa.do('org.remove', { person: cass.person }, as);
  await assert.rejects(sam.do('shop.charge_pay', ready), refused('EXPIRED'));
  await assert.rejects(cass.do('shop.charge', { reason: 'Quick one', amount: 100 }, as), (e) => e.status === 403);
  await assert.rejects(cass.view('shop.desk', {}, s.shop), (e) => e.status === 403);
  // The tip was meant for someone who no longer works here. It returns to the buyer, not to the shop.
  await rosa.do('shop.order_accept', { order: id, minutes: 5 }, as);
  const got = await sam.do('shop.order_got', { order: id });
  assert.deepEqual([got.paid, got.tip], [215, 0]);
  assert.equal(await money(cass), 0);
  assert.equal(await money(sam), 5000 - 800 - 215);

  const closed = await rosa.do('shop.shift_close', { shift, counted: 6075, reason: '' }, as);
  assert.deepEqual([closed.state, closed.expected, closed.variance], ['closed', 6075, 0]);
  const seen = (await rosa.view('shop.shifts', {}, s.shop)).shifts[0];
  assert.deepEqual([seen.sales.n, seen.sales.amount, seen.closedBy], [1, 800, 'Rosa']);
  clean(w);
});

test('a refund twice, a refund after closing, and a refund the shop cannot cover', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const [sam, cass] = [await w.phone('sam', 'Sam', { usd: 9000 }), await w.phone('cass')];
  const s = await cart(w, rosa);
  const as = { as: s.shop };
  await crew(w, rosa, s.shop, cass, 'cashier', { refundEach: 5000, refundDay: 5000 });
  const { shift } = await cass.do('shop.shift_open', { float: 2000 }, as);
  const { key } = await cass.do('shop.charge', { reason: 'Party tray', amount: 4000, tax: 301 }, as);
  const { sale } = await sam.do('shop.charge_pay', (await look(sam, key)).input);

  const back = { sale, amount: 1433, before: 0, reason: 'One tray was cold' };
  const r = cass.request('shop.refund', back, as);
  const [a, b] = await Promise.all([cass.submit(r), cass.submit(r)]);
  assert.equal(a.refund, b.refund);
  // Two people at the counter answer the same complaint. The second one is told what already went back.
  await assert.rejects(rosa.do('shop.refund', back, as), (e) => refused('STALE')(e) && e.detail.before === 1433);
  await cass.do('shop.shift_close', { shift, counted: 2000, reason: '' }, as);

  // The next day a refund of yesterday's sale belongs to today and leaves the closed drawer alone.
  const before = (await rosa.view('shop.shifts', {}, s.shop)).shifts[0];
  await w.wait(DAY);
  await rosa.do('shop.refund', { sale, amount: 4301 - 1433, before: 1433, reason: 'All of it, sorry' }, as);
  await assert.rejects(rosa.do('shop.refund', { sale, amount: 1, before: 4301, reason: 'More' }, as), refused('REFUNDED'));
  assert.deepEqual((await rosa.view('shop.shifts', {}, s.shop)).shifts[0].refunds, before.refunds);
  const [yesterday, today] = [await rosa.view('shop.day', { day: '2027-01-08' }, s.shop), await rosa.view('shop.day', {}, s.shop)];
  assert.deepEqual([yesterday.closing, today.opening, today.closing, today.difference, yesterday.difference], [4301 - 1433, 4301 - 1433, 0, 0, 0]);
  // The tax in the pieces adds up to exactly the tax in the whole.
  assert.equal(yesterday.tax.returned + today.tax.returned, 301);
  assert.equal(await money(sam), 9000);

  const again = await rosa.do('shop.charge', { reason: 'Lunch', amount: 1000 }, as);
  const { sale: two } = await sam.do('shop.charge_pay', (await look(sam, again.key)).input);
  await rosa.do('shop.take_out', { amount: 1000, note: 'Rice and beans' }, as);
  await sam.do('shop.refund_ask', { sale: two, amount: 1000, reason: 'It had nuts in it' });
  const [ask] = (await rosa.view('shop.sales', {}, s.shop)).asks;
  await assert.rejects(rosa.do('shop.refund', { sale: two, amount: 1000, before: 0, reason: 'Sorry', ask: ask.id }, as), refused('FUNDS'));
  await rosa.do('money.test_deposit', { amount: 2000 }, as);
  await rosa.do('shop.refund', { sale: two, amount: 1000, before: 0, reason: 'Sorry', ask: ask.id }, as);
  assert.equal((await sam.view('shop.receipt', { sale: two })).asks[0].state, 'returned');
  // A request nobody answers is not forgotten: the shop is reminded and the buyer is told the truth.
  const more = await rosa.do('shop.charge', { reason: 'Soup', amount: 700 }, as);
  const { sale: soup } = await sam.do('shop.charge_pay', (await look(sam, more.key)).input);
  await sam.do('shop.refund_ask', { sale: soup, amount: 700, reason: 'It was cold inside' });
  await w.wait(3 * DAY);
  assert.ok((await sam.view('notices')).list.some((n) => /has not answered your refund request/.test(n.en) && n.ref === soup));
  const { id: late } = (await rosa.view('shop.sales', {}, s.shop)).asks[0];
  await rosa.do('shop.refund_decline', { ask: late, answer: 'It was hot when it left the counter' }, as);
  assert.equal(await money(sam), 9000 - 700);
  clean(w);
});

test('tips go straight to the named person, never into sales, and cash tips are owed by name', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const [sam, cass, dan] = [await w.phone('sam', 'Sam', { usd: 9000 }), await w.phone('cass'), await w.phone('dan')];
  const s = await cart(w, rosa);
  const as = { as: s.shop };
  await crew(w, rosa, s.shop, cass);
  await crew(w, rosa, s.shop, dan);
  await cass.do('shop.tips', { shop: s.shop, on: true });
  await rosa.do('shop.tips', { shop: s.shop, on: true });
  const { key } = await cass.do('shop.charge', { reason: 'Dinner', amount: 3000, tax: 225, off: { name: 'Neighbor day', amount: 500 }, tips: true }, as);
  const v = await sam.view('shop.charge', { key });
  assert.deepEqual([v.bill.subtotal, v.bill.discounts, v.bill.tax, v.bill.total], [3000, [{ name: 'Neighbor day', es: '', amount: 500 }], 225, 2725]);
  assert.deepEqual(v.tippable.map((p) => p.name), ['Cass', 'Rosa']);
  // Dan never said yes to tips, so nobody can route money to him in his name.
  await assert.rejects(sam.view('shop.charge', { key, tip: 400, tipTo: dan.person }), refused('TIP'));
  const { input } = await look(sam, key, { tip: 400, tipTo: cass.person });
  const { sale } = await sam.do('shop.charge_pay', input);
  assert.equal(await money(cass), 400);
  assert.equal(await money(rosa, s.shop), 2725);
  const day = await rosa.view('shop.day', {}, s.shop);
  assert.deepEqual([day.checks[0].records, day.tips[0].amount, day.closing], [2725, 400, 2725]);
  // A refund returns the sale. The tip was a gift to a person and the shop cannot take it back.
  await assert.rejects(rosa.do('shop.refund', { sale, amount: 2726, before: 0, reason: 'All' }, as), refused('LIMIT'));

  const { shift } = await cass.do('shop.shift_open', { float: 1000 }, as);
  await cass.do('shop.cash', { kind: 'sale', amount: 2000 }, as);
  await cass.do('shop.cash', { kind: 'tip', amount: 300, who: dan.person }, as);
  await cass.do('shop.cash', { kind: 'tip', amount: 150, who: dan.person }, as);
  await assert.rejects(cass.do('shop.cash', { kind: 'tip', amount: 100 }, as), refused('TIP'));
  // Short by more than the limit: it needs a reason, then somebody else's signature.
  await assert.rejects(cass.do('shop.shift_close', { shift, counted: 2650, reason: '' }, as), (e) => refused('VARIANCE')(e) && e.detail.expected === 3450);
  const closed = await cass.do('shop.shift_close', { shift, counted: 2650, reason: 'Gave the wrong change once' }, as);
  assert.deepEqual([closed.state, closed.variance], ['waiting', -800]);
  await assert.rejects(cass.do('shop.shift_sign', { shift, note: 'Fine' }, as), (e) => e.status === 403);
  await rosa.do('shop.shift_sign', { shift, note: 'Counted it again with Cass' }, as);
  const [seen] = (await rosa.view('shop.shifts', {}, s.shop)).shifts;
  assert.deepEqual([seen.state, seen.signedBy, seen.owed, seen.names[dan.person]], ['closed', 'Rosa', [{ who: dan.person, amount: 450 }], 'Dan']);
  clean(w);
});

test('part of an order is missing: a replacement needs the buyer, and every cent is accounted for', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const sam = await w.phone('sam', 'Sam', { usd: 9000 });
  const s = await cart(w, rosa);
  const as = { as: s.shop };
  await rosa.do('shop.discount', { name: 'Friday', es: 'Viernes', percent: 15, endsAt: w.clock.at + DAY }, as);
  const { q, send } = await order(sam, s.shop, [{ item: s.taco, qty: 3, options: CHICKEN }, { item: s.water, qty: 2 }, { item: s.cake, qty: 1 }]);
  // 1200 + 400 + 500 = 2100, less 15% = 315, plus 120 tax.
  assert.deepEqual([q.subtotal, q.discounts[0].amount, q.tax, q.total], [2100, 315, 120, 1905]);
  const { order: id } = await send();
  await rosa.do('shop.order_accept', { order: id, minutes: 10 }, as);
  const { returned } = await rosa.do('shop.order_missing', { order: id, line: 0, n: 1 }, as);
  assert.equal(returned, 430 - 60);
  assert.equal(await money(sam), 9000 - 1905 + 370);

  // The flan fell. The shop suggests water instead; until the buyer says yes the order is unchanged.
  const swap = await rosa.do('shop.order_swap', { order: id, line: 2, item: s.water }, as);
  assert.equal(swap.more, 215 - (500 - 75));
  let seen = await sam.view('shop.order', { order: id });
  assert.equal(seen.lines[2].name, 'Flan');
  await assert.rejects(rosa.do('shop.order_swap_yes', { order: id, digest: swap.digest }, as), (e) => e.status >= 400);
  await assert.rejects(sam.do('shop.order_got', { order: id }), refused('SWAP'));
  await rosa.do('shop.item', { item: s.water, name: 'Water', price: 900, tax: 0 }, as);
  await sam.do('shop.order_swap_yes', { order: id, digest: seen.swap.digest });
  seen = await sam.view('shop.order', { order: id });
  assert.deepEqual([seen.lines[2].name, seen.lines[2].value, seen.held, seen.total], ['Water', 215, 1905 - 370 - 210, 1905 - 370 - 210]);

  // Another suggestion, and this time no. That line comes out and its price goes back.
  await rosa.do('shop.order_swap', { order: id, line: 1, item: s.cake }, as).then(
    () => assert.fail('the only flan was already written off'),
    refused('SOLD_OUT'),
  );
  await rosa.do('shop.stock', { item: s.cake, add: 2, why: 'Baked more' }, as);
  await rosa.do('shop.order_swap', { order: id, line: 1, item: s.cake }, as);
  await sam.do('shop.order_swap_no', { order: id });
  const done = await sam.do('shop.order_got', { order: id });
  assert.equal(done.paid, 1905 - 370 - 210 - (430 - 60));
  assert.equal(await money(rosa, s.shop), done.paid);
  assert.equal(await money(sam), 9000 - done.paid);
  const desk = (await rosa.view('shop.desk', {}, s.shop)).items;
  assert.deepEqual([desk.find((i) => i.id === s.taco), desk.find((i) => i.id === s.cake)].map((i) => [i.onHand, i.reserved]), [[7, 0], [2, 0]]);
  clean(w);
});

test('an order nobody answers or nobody collects gives back the money and the stock', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const sam = await w.phone('sam', 'Sam', { usd: 9000 });
  const s = await cart(w, rosa, 'rosatacos', { keepPct: 50, holdMin: 60, acceptMin: 10 });
  const as = { as: s.shop };
  const stock = async () => (await rosa.view('shop.desk', {}, s.shop)).items.find((i) => i.id === s.cake);
  const line = [{ item: s.cake, qty: 1 }];

  const one = await place(sam, s.shop, line);
  assert.equal((await stock()).left, 0);
  // The late tap arrives before the clock has run. The deadline still wins, and the money is already back.
  w.skip(10 * MIN);
  await assert.rejects(rosa.do('shop.order_accept', { order: one, minutes: 5 }, as), refused('STATE'));
  assert.equal(await money(sam), 9000);
  assert.deepEqual([(await stock()).onHand, (await stock()).left], [1, 1]);

  const { q, send } = await order(sam, s.shop, line);
  assert.equal(q.keep, 250);
  const { order: two } = await send();
  await rosa.do('shop.order_accept', { order: two, minutes: 5 }, as);
  await rosa.do('shop.order_ready', { order: two }, as);
  await assert.rejects(sam.do('shop.order_cancel', { order: two }), (e) => refused('KEEP')(e) && e.detail.keep === 250);
  await w.wait(65 * MIN);
  assert.equal((await sam.view('shop.order', { order: two })).state, 'expired');
  assert.equal(await money(sam), 9000 - 250);
  assert.equal((await stock()).left, 1);

  // Accepted but never made ready: the shop keeps nothing, however long the buyer waited.
  const three = await place(sam, s.shop, line);
  await rosa.do('shop.order_accept', { order: three, minutes: 5 }, as);
  await w.wait(66 * MIN);
  assert.equal((await sam.view('shop.order', { order: three })).state, 'expired');
  assert.equal(await money(sam), 9000 - 250);
  const four = await place(sam, s.shop, line);
  const no = await rosa.do('shop.order_refuse', { order: four, why: 'The fridge broke.' }, as);
  assert.deepEqual([no.returned, no.state], [500, 'refused']);
  assert.equal((await rosa.view('shop.day', {}, s.shop)).closing, 250);
  clean(w);
});

test('a buyer who left without a code is asked, and an independent person settles silence or a dispute', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const [sam, mina] = [await w.phone('sam', 'Sam', { usd: 9000 }), await w.phone('mina')];
  w.role(mina.person, 'reviewer');
  const s = await cart(w, rosa);
  const as = { as: s.shop };
  const id = await place(sam, s.shop, [{ item: s.taco, qty: 2, options: CHICKEN }]);
  await rosa.do('shop.order_accept', { order: id, minutes: 5 }, as);
  await rosa.do('shop.order_handed', { order: id, note: 'Sam took both tacos and ran for the bus' }, as);
  assert.equal(await money(rosa, s.shop), 0);
  await assert.rejects(sam.do('shop.order_cancel', { order: id }), refused('STATE'));
  await sam.do('agreement.dispute', { agreement: id, reason: 'Only one taco was in the bag.' });
  await assert.rejects(rosa.do('shop.order_refuse', { order: id, why: 'Never mind' }, as), refused('REVIEW'));
  await mina.do('case.take', { agreement: id });
  await mina.do('case.decide', { agreement: id, awards: [{ who: s.shop, amount: 430 }], explanation: 'The shop did not show that both tacos were handed over.' });
  await w.wait(73 * HOUR);
  assert.equal((await sam.view('shop.order', { order: id })).state, 'decided');
  assert.equal(await money(sam), 9000 - 430);
  assert.equal(await money(rosa, s.shop), 430);
  assert.equal((await sam.view('shop.receipt', { sale: id })).amount, 430);

  // The general steps cannot be used to work around the order's own rules.
  const two = await place(sam, s.shop, [{ item: s.taco, qty: 1, options: CHICKEN }]);
  await assert.rejects(rosa.do('agreement.accept', { agreement: two, digest: 'a'.repeat(64) }, as), refused('OWN_PAGE'));
  await rosa.do('shop.order_accept', { order: two, minutes: 5 }, as);
  await assert.rejects(rosa.do('agreement.submit', { agreement: two, note: 'Done, pay me' }, as), refused('OWN_PAGE'));
  await assert.rejects(sam.do('agreement.cancel', { agreement: two }), refused('OWN_PAGE'));
  await sam.do('shop.order_cancel', { order: two });
  assert.equal(await money(sam), 9000 - 430);
  clean(w);
});

test('a second location has its own people, stock and money, and its staff cannot see the first', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const [sam, cass, lee] = [await w.phone('sam', 'Sam', { usd: 9000 }), await w.phone('cass'), await w.phone('lee')];
  const one = await cart(w, rosa);
  const { shop: two } = await rosa.do('shop.open', { ...CART, handle: 'rosatacos2', name: 'Rosa Tacos Heights', spot: 'Franklin Street market', from: one.shop, copyMenu: true });
  await crew(w, rosa, one.shop, cass, 'manager');
  await crew(w, rosa, two, lee, 'cashier');
  const menu = await sam.view('shop.page', { shop: 'rosatacos2' });
  assert.deepEqual(menu.items.map((i) => i.name), ['Water', 'Taco', 'Flan']);
  assert.deepEqual(menu.items.map((i) => i.open), [true, false, false], 'copied items that are counted start at zero');
  assert.deepEqual(menu.places.map((p) => p.name), ['Rosa Tacos']);

  const { key } = await rosa.do('shop.charge', { reason: 'Lunch', amount: 1500 }, { as: one.shop });
  const { sale } = await sam.do('shop.charge_pay', (await look(sam, key)).input);
  const { order: id } = await (await order(sam, one.shop, [{ item: one.water, qty: 1 }])).send();
  for (const [name, input] of [['shop.desk', {}], ['shop.orders', {}], ['shop.sales', {}], ['shop.shifts', {}], ['shop.order', { order: id }], ['shop.receipt', { sale }]])
    await assert.rejects(lee.view(name, input, one.shop), (e) => e.status === 403, name);
  // Asking through the location Lee does work at does not reach the other one either.
  await assert.rejects(lee.view('shop.order', { order: id }, two), refused('NOT_FOUND'));
  await assert.rejects(lee.view('shop.receipt', { sale }, two), refused('NOT_FOUND'));
  await assert.rejects(lee.do('shop.refund', { sale, amount: 100, before: 0, reason: 'Mine now' }, { as: two }), refused('NOT_FOUND'));
  await assert.rejects(lee.do('shop.order_accept', { order: id, minutes: 5 }, { as: two }), refused('NOT_FOUND'));
  assert.deepEqual((await lee.view('shop.yours')).shops.map((x) => [x.name, x.today]), [['Rosa Tacos Heights', null]]);
  assert.deepEqual((await rosa.view('shop.yours')).shops.map((x) => x.today), [1500, 0]);
  assert.equal(await money(rosa, two), 0);
  // A manager who does not hold the money cannot open a branch in the business's name.
  await assert.rejects(cass.do('shop.open', { ...CART, handle: 'casstacos', from: one.shop }), refused('NOT_ALLOWED'));
  clean(w);
});

test('a bill is paid in parts, never twice and never too much', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const [sam, eve] = [await w.phone('sam', 'Sam', { usd: 90000 }), await w.phone('eve', 'Eve', { usd: 90000 })];
  const s = await cart(w, rosa);
  const as = { as: s.shop };
  const bill = { to: '@sam', title: 'Wedding lunch', lines: [{ name: 'Plates', qty: 40, unit: 1100 }, { name: 'Setup', qty: 1, unit: 6001 }], off: { name: 'Family', amount: 2000 }, tax: 3751, dueAt: w.clock.at + 7 * DAY };
  const { invoice, total } = await rosa.do('shop.invoice', bill, as);
  assert.equal(total, 44000 + 6001 - 2000 + 3751);
  await assert.rejects(eve.view('shop.invoice', { invoice }), refused('NOT_FOUND'));
  const see = (amount) => sam.view('shop.invoice', { invoice, amount });
  const pay = async (amount) => sam.do('shop.invoice_pay', { invoice, amount, digest: (await see(amount)).digest });
  await pay(20000);
  // The same screen, sent again as a new request, was agreed to before the first part was paid.
  const stale = (await see(10000)).digest;
  await pay(10000);
  await assert.rejects(sam.do('shop.invoice_pay', { invoice, amount: 10000, digest: stale }), refused('STALE'));
  await assert.rejects(sam.do('shop.invoice_pay', { invoice, amount: 21753, digest: stale }), refused('LIMIT'));
  await w.wait(7 * DAY);
  const late = await see();
  assert.deepEqual([late.late, late.left, late.payments.length], [true, 21752, 2]);
  assert.ok((await sam.view('notices')).list.some((n) => /is due/.test(n.en)));
  await pay(21752);
  await assert.rejects(pay(1), (e) => ['STATE', 'INPUT'].includes(e.code));
  const taxes = w.engine.db.all('SELECT tax FROM shop_sales WHERE source=?', invoice).map((r) => r.tax);
  assert.equal(taxes.reduce((a, b) => a + b, 0), 3751);

  const { invoice: two } = await rosa.do('shop.invoice', { ...bill, title: 'Extra chairs', dueAt: w.clock.at + DAY }, as);
  const v = await sam.view('shop.invoice', { invoice: two });
  await rosa.do('shop.invoice_void', { invoice: two, why: 'Sent by mistake' }, as);
  await assert.rejects(sam.do('shop.invoice_pay', { invoice: two, amount: v.amount, digest: v.digest }), refused('STATE'));
  assert.equal(await money(rosa, s.shop), total);
  clean(w);
});

test('members see a real lower price, privately, and age-limited items fail closed for that item only', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const [sam, kid] = [await w.phone('sam', 'Sam', { usd: 9000 }), await w.phone('kid', 'Kid', { usd: 9000, adult: false })];
  const s = await cart(w, rosa);
  const line = [{ item: s.cake, qty: 1 }];
  assert.equal((await sam.view('shop.quote', { shop: s.shop, lines: line })).total, 500);
  await sam.do('shop.regular', { shop: s.shop, on: true });
  const q = await sam.view('shop.quote', { shop: s.shop, lines: line });
  assert.deepEqual([q.subtotal, q.discounts, q.total], [500, [{ name: 'Member price', es: 'Precio de miembro', amount: 50 }], 450]);
  const desk = await rosa.view('shop.desk', {}, s.shop);
  assert.equal(desk.members, 1);
  assert.ok(!JSON.stringify(desk).includes(sam.person), 'the shop never learns who its members are');
  await sam.do('shop.regular', { shop: s.shop, on: false });
  assert.equal((await sam.view('shop.quote', { shop: s.shop, lines: line })).total, 500);

  const { item: beer } = await rosa.do('shop.item', { name: 'Beer', price: 600, adult: true }, { as: s.shop });
  const adult = await order(kid, s.shop, [{ item: beer, qty: 1 }]);
  await assert.rejects(adult.send(), refused('ADULT'));
  await (await order(kid, s.shop, [{ item: s.water, qty: 1 }])).send();
  clean(w);
});

test('changing one shop setting leaves every other setting as it was', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa', 'Rosa');
  const s = await cart(w, rosa, 'rosatacos', { minOrder: 1500, keepPct: 40, acceptMin: 25 });
  await rosa.do('shop.settings', { taxLabel: 'City tax' }, { as: s.shop });
  const { settings } = await rosa.view('shop.desk', {}, s.shop);
  assert.deepEqual([settings.taxLabel, settings.minOrder, settings.keepPct, settings.acceptMin, settings.spot, settings.tz], ['City tax', 1500, 40, 25, CART.spot, CART.tz]);
  clean(w);
});

test('owners cannot buy from themselves, staff cannot serve themselves, and closed shops take nothing', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa', 'Rosa', { usd: 9000 });
  const [cass, sam] = [await w.phone('cass', 'Cass', { usd: 9000 }), await w.phone('sam', 'Sam', { usd: 9000 })];
  // Open Friday 11:00 to 02:00. It is Friday 9:00 now.
  const hours = Array.from({ length: 7 }, (_, d) => (d === 5 ? { open: 660, close: 120 } : { open: 0, close: 0, off: true }));
  const s = await cart(w, rosa, 'rosatacos', { hours });
  const as = { as: s.shop };
  await crew(w, rosa, s.shop, cass);
  const line = [{ item: s.water, qty: 1 }];
  await assert.rejects(place(sam, s.shop, line), refused('CLOSED'));
  w.skip(3 * HOUR);
  await assert.rejects(place(rosa, s.shop, line), refused('SAME_PARTY'));
  const id = await place(cass, s.shop, line);
  await assert.rejects(cass.do('shop.order_accept', { order: id, minutes: 5 }, as), refused('SAME_PARTY'));
  await rosa.do('shop.order_accept', { order: id, minutes: 5 }, as);
  const { key } = await cass.do('shop.charge', { reason: 'My lunch', amount: 10 }, as);
  await assert.rejects(cass.do('shop.charge_pay', (await look(cass, key)).input), refused('SAME_PARTY'));
  await assert.rejects(rosa.do('shop.close', {}, as), refused('STATE'));
  await cass.do('shop.order_got', { order: id });
  w.skip(13 * HOUR);
  await place(sam, s.shop, line).then((x) => sam.do('shop.order_cancel', { order: x }));
  w.skip(HOUR);
  await assert.rejects(place(sam, s.shop, line), refused('CLOSED'));
  await rosa.do('shop.close', {}, as);
  await assert.rejects(place(sam, s.shop, line), refused('CLOSED'));
  clean(w);
});

test('the checks behind every report notice a figure that was changed by hand', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa');
  const sam = await w.phone('sam', 'Sam', { usd: 20000 });
  const s = await cart(w, rosa);
  const as = { as: s.shop };
  const { shift } = await rosa.do('shop.shift_open', { float: 1000 }, as);
  const { key, charge } = await rosa.do('shop.charge', { reason: 'Lunch', amount: 1200, tips: true }, as);
  const { sale } = await sam.do('shop.charge_pay', (await look(sam, key)).input);
  const { refund } = await rosa.do('shop.refund', { sale, amount: 200, before: 0, reason: 'No drink' }, as);
  await rosa.do('shop.cash', { kind: 'sale', amount: 500 }, as);
  await rosa.do('shop.shift_close', { shift, counted: 1500, reason: '' }, as);
  const { invoice } = await rosa.do('shop.invoice', { to: '@sam', title: 'Catering', lines: [{ name: 'Trays', qty: 2, unit: 3000 }], tax: 0, dueAt: w.clock.at + DAY }, as);
  await sam.do('shop.invoice_pay', { invoice, amount: 2500, digest: (await sam.view('shop.invoice', { invoice, amount: 2500 })).digest });
  const order = await place(sam, s.shop, [{ item: s.taco, qty: 2, options: CHICKEN }]);
  clean(w);

  const { db } = w.engine;
  for (const [table, id, column, wrong, check] of [
    ['shop_sales', sale, 'amount', 1201, 'sale-not-what-was-paid'],
    ['shop_sales', sale, 'amount', 1201, 'day-differs-from-journal'],
    ['shop_refunds', refund, 'amount', 199, 'refund-not-what-was-paid'],
    ['shop_shifts', shift, 'counted', 1400, 'closed-shift-changed'],
    ['shop_invoices', invoice, 'paid', 2400, 'bill-paid-figure'],
    ['shop_charges', charge, 'sale', null, 'request-paid-once'],
    ['shop_items', s.taco, 'on_hand', 11, 'stock-differs-from-its-record'],
    ['shop_items', s.taco, 'reserved', 1, 'promised-stock-has-no-order'],
    ['shop_orders', order, 'state', 'accepted', 'order-and-agreement-disagree'],
  ]) {
    const was = db.val(`SELECT ${column} FROM ${table} WHERE id=?`, id);
    db.run(`UPDATE ${table} SET ${column}=? WHERE id=?`, wrong, id);
    const found = w.engine.audit().problems.map((p) => p.check);
    db.run(`UPDATE ${table} SET ${column}=? WHERE id=?`, was, id);
    assert.ok(found.includes(check), `${table}.${column} was changed and the checks said ${JSON.stringify(found)}`);
  }
  clean(w);
});
