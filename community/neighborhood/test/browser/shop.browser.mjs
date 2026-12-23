import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { DAY, town } from '../town.mjs';
import { browsers } from './browsers.mjs';

const require = createRequire(import.meta.url);
const jsqr = require('jsqr');
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
/** What a camera would read from the seller's screen. */
async function scan(p) {
  const png = (await p.locator('.shop-qr').screenshot()).toString('base64');
  const { data, width, height } = await p.evaluate(async (b64) => {
    const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/png' }));
    const c = new OffscreenCanvas(img.width, img.height).getContext('2d');
    c.drawImage(img, 0, 0);
    return { data: [...c.getImageData(0, 0, img.width, img.height).data], width: img.width, height: img.height };
  }, png);
  return jsqr(new Uint8ClampedArray(data), width, height)?.data;
}
/** Every page a person passes is checked for labels, contrast, names and for fitting a phone. */
async function sound(p, where) {
  assert.equal(await p.overflow(), 0, `${where} is wider than the screen`);
  await p.evaluate(AXE);
  const { violations } = await p.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }));
  assert.deepEqual(violations.map((v) => `${where}: ${v.id} ${v.nodes[0].html.slice(0, 160)}`), []);
}
const fund = async (p, dollars, add = 'Add test money', yes = 'Add') => {
  await p.to('money');
  await p.tap(add);
  await p.locator('dialog [name=amount]').fill(String(dollars));
  await p.tap(yes, 'dialog');
  await p.waitForSelector(`.purse >> text=$${dollars}`);
};
const fill = async (p, values, scope = '') => {
  for (const [k, v] of Object.entries(values)) await p.locator(`${scope} [name="${k}"]`).fill(v);
};
/** This test cuts the network itself, so the browser's own report of that cut is not an error of the page. */
const own = (errors) => errors.filter((e) => !/net::ERR_(FAILED|INTERNET_DISCONNECTED)$/.test(e));
/** No screen may call a payment paid while it is still only on the buyer's phone. */
const saysPaid = (p) => p.evaluate(() => /(^|\s)(Pagado|Paid)(\s|$)/.test([...document.querySelectorAll('#main h1, #main .pay, #toast')].map((x) => x.textContent).join(' ')));

test('a cart opens on one phone, a Spanish-speaking buyer orders and pays, and a cashier takes the next payment', async (t) => {
  const w = await town(t);
  w.clock.at = Date.now();
  const b = await browsers(t, w.url, { slow: 9000 });
  const [rosa, luis, kim] = await Promise.all([b.person(), b.person({ lang: 'es-MX' }), b.person()]);
  await Promise.all([rosa.join('rosa', 'Rosa Vega'), luis.join('luis', 'Luis Ortega'), kim.join('kim', 'Kim Park')]);
  await fund(luis, 100, 'Agregar dinero de prueba', 'Agregar');

  // Rosa opens a shop, adds one thing with a size, and puts it in front of people nearby.
  await rosa.to('create');
  await rosa.tap('Open a shop');
  await rosa.waitForSelector('h1 >> text=Set up your shop');
  await fill(rosa, { name: "Rosa's cart", handle: 'rosas_cart', spot: 'Corner of 7th Ave and 17th St' });
  await sound(rosa, 'shop setup');
  await rosa.tap('Open the shop');
  await rosa.waitForSelector('h1 >> text=Menu and stock');
  await rosa.tap('Add something you sell');
  await fill(rosa, { name: 'Cuban sandwich', price: '9.50', tax: '0.71', count: '5' }, 'dialog');
  await rosa.locator('dialog summary', { hasText: 'Sizes' }).click();
  await rosa.tap('Add a choice', 'dialog');
  await rosa.locator('dialog [name=g-name]').fill('Size');
  await rosa.locator('dialog [name=g-choices]').fill('Whole\nLarge + 2.50');
  await rosa.locator('dialog summary', { hasText: 'More' }).click();
  await rosa.locator('dialog [name=oName]').fill('Sándwich cubano');
  await rosa.locator('dialog [type=submit]').click();
  await rosa.locator('.shop-item', { hasText: 'Cuban sandwich' }).click();
  await rosa.tap('Show it to people nearby', 'dialog');
  await rosa.locator('dialog [type=submit]').click();
  await rosa.waitForSelector('text=shown nearby');
  await sound(rosa, 'menu');
  const shop = (await rosa.evaluate(() => location.hash)).split('/')[1];
  await rosa.to(`counter/${shop}`);
  await rosa.locator('.item', { hasText: 'Tips in your name' }).getByRole('button').click();

  // Luis finds it near him, in Spanish, chooses the large one, tips, and sees the exact amount on the button.
  await luis.to('near');
  await luis.locator('.post', { hasText: 'Sándwich cubano' }).click();
  await luis.waitForSelector('h1 >> text=Rosa');
  await sound(luis, 'shop page');
  await luis.tap('Agregar', '#main');
  await luis.locator('dialog label', { hasText: 'Large' }).click();
  await luis.tap('Agregar al pedido', 'dialog');
  await luis.tap('Ver tu pedido (1)');
  await luis.waitForSelector('text=Apartar $12.71 y pedir');
  // A tip of 20% is still 20% after he adds a second one.
  await luis.locator('.shop-tips .chip', { hasText: '20%' }).click();
  await luis.waitForSelector('text=Apartar $15.25 y pedir');
  await luis.locator('.shop-qty button').last().click();
  await luis.waitForSelector('text=Apartar $30.50 y pedir');
  assert.match(await luis.locator('.shop-tips [aria-pressed=true]').textContent(), /20%\$5\.08/);
  const total = await luis.locator('.shop-bill .sum dd').textContent();
  await luis.locator('[name=note]').fill('Sin mostaza');
  await sound(luis, 'cart');
  await luis.tap(`Apartar ${total} y pedir`);
  await luis.waitForSelector("text=Esperando a Rosa's cart");
  await sound(luis, 'order');

  // Rosa answers; the page on Luis's phone follows by itself. The code on his screen hands it over.
  await rosa.to(`counter/${shop}/orders`);
  await rosa.locator('.shop-order', { hasText: 'Luis' }).locator('a').first().click();
  await rosa.waitForSelector('text=Sin mostaza');
  await rosa.tap('Accept', '.dock');
  await rosa.tap('Accept $', 'dialog');
  await rosa.tap('It is ready');
  await luis.waitForSelector('#main .pay >> text=Listo');
  await luis.tap('Mostrar mi código');
  const digits = (await luis.locator('.shop-digits').textContent()).replace(/\D/g, '');
  await rosa.tap('Hand over', '.dock');
  await rosa.locator('dialog [name=code]').fill(digits);
  await rosa.tap('Check the code', 'dialog');
  await luis.waitForSelector('#main .pay >> text=Recogido y pagado');
  assert.equal(await luis.locator('.shop-digits').count(), 0);
  await sound(rosa, 'seller order');

  // Kim is invited as a cashier. She never sees the shop's money.
  await rosa.to(`counter/${shop}/team`);
  await rosa.tap('Invite someone');
  await rosa.locator('dialog [name=who]').fill('@kim');
  await rosa.locator('dialog [type=submit]').click();
  await kim.to('counter');
  await kim.tap('Join');
  await kim.waitForSelector('text=Take a payment');
  assert.equal(await kim.locator('text=sold today').count(), 0);
  assert.equal(await kim.locator('text=Day report and money').count(), 0);
  await kim.to(`counter/${shop}/drawer`);
  await kim.locator('[name=float]').fill('100');
  await kim.tap('Open my shift');
  await kim.waitForSelector('text=Your shift, since');
  await sound(kim, 'drawer');

  // Kim charges $7.52. Luis's camera reads the code; he sees who, why and how much, then pays. Kim's page changes by itself.
  await kim.to(`counter/${shop}/till`);
  await fill(kim, { amount: '7.52', reason: '2 cafés' });
  await kim.tap('Show the code');
  await kim.waitForSelector('.shop-qr');
  await sound(kim, 'till');
  assert.match(await kim.locator('.shop-sim').textContent(), /Simulated terminal/);
  const link = await scan(kim);
  assert.ok(link?.startsWith(w.url + '/#pay-at?k='), String(link));
  await luis.goto(link);
  await luis.waitForSelector("text=Rosa's cart te pide pagar");
  await luis.waitForSelector('text=2 cafés');
  await sound(luis, 'pay page');
  await luis.locator('.dock button', { hasText: "Pagar $7.52 a Rosa's cart" }).dblclick();
  await luis.waitForSelector('h1 >> text=Recibo');
  await kim.waitForSelector('.shop-paid >> text=$7.52');
  await sound(kim, 'till paid');
  await sound(luis, 'receipt');

  // The six numbers reach the same kind of request. This time Luis loses the network in the middle of paying.
  await kim.to(`counter/${shop}/till`);
  await fill(kim, { amount: '3', reason: 'Agua' });
  await kim.tap('Show the code');
  const six = (await kim.locator('.shop-digits').textContent()).replace(/\D/g, '');
  await luis.to('pay-at');
  await sound(luis, 'typed code');
  await luis.locator('[name=code]').fill(six);
  await luis.tap('Ver el pago');
  await luis.waitForSelector('text=Pagar $3 a');
  await luis.ctx.setOffline(true);
  await luis.tap('Pagar $3 a');
  await luis.waitForSelector('text=Esto no está pagado');
  assert.equal(await saysPaid(luis), false);
  await kim.ctx.setOffline(true);
  await kim.evaluate(() => dispatchEvent(new HashChangeEvent('hashchange')));
  await kim.waitForSelector('text=Treat it as not paid');
  assert.equal(await saysPaid(kim), false);
  await luis.tap('Pagar $3 a');
  await luis.waitForTimeout(300);
  await luis.ctx.setOffline(false);
  await kim.ctx.setOffline(false);
  // Nobody presses anything: both pages find out by themselves.
  await kim.waitForSelector('.shop-paid >> text=$3');
  await luis.waitForSelector('#main .pay >> text=Pagado a');
  const spent = w.engine.db.all("SELECT amount FROM shop_sales WHERE kind='checkout' ORDER BY amount").map((s) => s.amount);
  assert.deepEqual(spent, [300, 752]);

  // Rosa reads the day. It says itself that it matches the money record.
  await rosa.to(`counter/${shop}/day`);
  await rosa.waitForSelector('text=match the money record to the cent');
  await sound(rosa, 'day report');
  assert.deepEqual(w.engine.audit().problems, []);
  assert.deepEqual(own(b.errors), []);
});

test('an order whose answer is lost is placed once, and a new price is looked at before it is agreed', async (t) => {
  const w = await town(t);
  w.clock.at = Date.now();
  const rosa = await w.phone('rosa', 'Rosa Vega');
  const { shop } = await rosa.do('shop.open', { handle: 'rosas_cart', name: "Rosa's cart", at: { lat: 27960000, lon: -82440000 }, spot: '7th Ave', area: 'Ybor City' });
  const { item } = await rosa.do('shop.item', { name: 'Coffee', price: 400, tax: 0 }, { as: shop });
  const b = await browsers(t, w.url, { slow: 9000 });
  const sam = await b.person();
  await sam.join('sam', 'Sam Lee');
  await fund(sam, 50);
  const put = async () => {
    await sam.to('shop/' + shop);
    await sam.tap('Add', '#main');
    await sam.tap('See your order (1)');
  };

  // The price goes up while Sam is typing a note. Pressing the old amount orders nothing and shows the new one.
  await put();
  await sam.waitForSelector('text=Set aside $4 and order');
  await sam.locator('[name=note]').fill('Oat milk');
  await rosa.do('shop.item', { item, name: 'Coffee', price: 450, tax: 0 }, { as: shop });
  await sam.tap('Set aside $4 and order');
  await sam.waitForSelector('text=Set aside $4.50 and order');
  assert.equal(w.engine.db.val('SELECT COUNT(*) FROM shop_orders'), 0);

  // The shop gets the order but every answer is lost. The page says nothing is ordered yet, because this phone cannot know.
  await sam.route('**/api/do', async (r) => (await r.fetch(), r.abort()));
  await sam.tap('Set aside $4.50 and order');
  await sam.waitForSelector('text=Nothing is ordered and no money has moved');
  await sam.unroute('**/api/do');
  await sam.tap('Try now', '#bar');
  await sam.waitForSelector("text=Waiting for Rosa's cart");
  assert.equal(w.engine.db.val('SELECT COUNT(*) FROM shop_orders'), 1);
  await sam.to('cart/' + shop);
  await sam.waitForSelector('text=Nothing here yet');

  // The network is gone before anything is sent. It is placed once when it comes back.
  await put();
  await sam.waitForSelector('text=Set aside $4.50 and order');
  await sam.ctx.setOffline(true);
  await sam.tap('Set aside $4.50 and order');
  await sam.waitForSelector('text=Nothing is ordered and no money has moved');
  assert.equal(w.engine.db.val('SELECT COUNT(*) FROM shop_orders'), 1);
  await sam.ctx.setOffline(false);
  await sam.waitForSelector('h1 >> text=Order 2');
  assert.equal(w.engine.db.val('SELECT COUNT(*) FROM shop_orders'), 2);
  assert.deepEqual(w.engine.audit().problems, []);
  assert.deepEqual(own(b.errors), []);
});

test('two neighbors finish a used sale and a rental with a deposit, each on their own phone', async (t) => {
  const w = await town(t);
  w.clock.at = Date.now();
  const b = await browsers(t, w.url, { slow: 9000 });
  const [pam, luis] = await Promise.all([b.person(), b.person({ lang: 'es-MX' })]);
  await Promise.all([pam.join('pam', 'Pam Diaz'), luis.join('luis', 'Luis Ortega')]);
  await fund(luis, 300, 'Agregar dinero de prueba', 'Agregar');

  await pam.to('create');
  await pam.tap('Sell something you own');
  await fill(pam, { title: 'Blue road bike', price: '120', about: 'Rides well. Scratch on the left side.' }, 'dialog');
  await sound(pam, 'sell form');
  await pam.locator('dialog [type=submit]').click();
  await pam.waitForSelector('h1 >> text=Blue road bike');
  await luis.to('near');
  await luis.locator('.post', { hasText: 'Blue road bike' }).click();
  await luis.tap('Comprar por $120');
  await luis.tap('Apartar el dinero', 'dialog');
  await luis.waitForSelector('text=Tu dinero, apartado');
  await sound(luis, 'used deal');
  await luis.tap('Lo tengo y lo quiero');
  await luis.tap('Sí, pagar $120', 'dialog');
  await luis.waitForSelector('text=Pagado a Pam Diaz');
  await pam.to('things');
  await pam.waitForSelector('text=Sold');
  await sound(pam, 'my things');

  await pam.to('create');
  await pam.tap('Rent something out');
  await fill(pam, { title: 'Cordless drill', price: '15', deposit: '60', lateFee: '10', about: 'Two batteries and a charger.', spot: '1610 E 8th Ave' }, 'dialog');
  await pam.locator('dialog [type=submit]').click();
  await pam.waitForSelector('h1 >> text=Cordless drill');
  const item = (await pam.evaluate(() => location.hash)).split('/')[1];
  await luis.to('rent/' + item);
  assert.equal(await luis.locator('text=1610').count(), 0);
  await luis.locator('.shop-cal button:enabled').nth(3).click();
  await luis.waitForSelector('text=Apartar $75 y reservar');
  await sound(luis, 'rental page');
  await luis.tap('Apartar $75 y reservar');
  await luis.waitForSelector('text=1610 E 8th Ave');
  await sound(luis, 'booking');
  assert.equal(await luis.locator('text=Ya lo tengo').count(), 0, 'nothing can be picked up days early');

  // Three days later. Both phones are asked nothing they have already answered.
  w.clock.at += 3 * DAY;
  await luis.reload();
  await luis.tap('Ya lo tengo');
  await luis.locator('dialog [name=note]').fill('Funciona. Una marca en el mango.');
  await luis.locator('dialog [type=submit]').click();
  await luis.waitForSelector('text=En uso');
  await luis.tap('Ya lo devolví');
  await luis.locator('dialog [name=note]').fill('Limpio, con las dos baterías.');
  await luis.locator('dialog [type=submit]').click();
  await luis.waitForSelector('text=Sin reclamo, el depósito vuelve');
  await pam.to('things');
  await pam.locator('.item', { hasText: 'Cordless drill' }).first().click();
  await pam.waitForSelector('text=Una marca en el mango');
  await pam.tap('Something is wrong with it');
  await fill(pam, { amount: '20', note: 'One battery came back cracked and no longer holds a charge at all.' }, 'dialog');
  await sound(pam, 'deposit claim');
  await pam.locator('dialog [type=submit]').click();
  await luis.waitForSelector('text=pide $20 del depósito');
  await sound(luis, 'claim answer');
  await luis.tap('Aceptar $20');
  await luis.tap('Sí, $20', 'dialog');
  await luis.waitForSelector('text=Volvieron $40 del depósito');
  await luis.to('money');
  await luis.waitForSelector('.purse >> text=$145');
  assert.deepEqual(w.engine.audit().problems, []);
  assert.deepEqual(b.errors, []);
});
