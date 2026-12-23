// Independent browser contexts share only the loopback server's isolated store.
// Synchronize each handoff against the committed version, never fixed sleeps.
import { chromium } from 'playwright-core';
import { once } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountCodes } from '../lib/accounts.mjs';
import { makeServer } from '../server.mjs';

test(
  'four private clients gift a pass, refund a purchase, share a cart and resolve a split',
  { timeout: 100_000 },
  async (t) => {
    const accounts = accountCodes();
    const server = makeServer(':memory:', { accounts });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const base = 'http://127.0.0.1:' + server.address().port;
    const browser = await chromium.launch(
      process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' }
    );
    t.after(() => browser.close());
    const errors = [];
    async function login(actor) {
      const page = await browser.newPage({
        locale: actor === 'nico' ? 'es-CO' : 'en-US',
        viewport: { width: actor === 'maya' ? 390 : 1280, height: 840 },
      });
      page.setDefaultTimeout(12_000);
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('response', (r) => {
        if (!r.ok()) errors.push(r.url() + ' ' + r.status());
      });
      await page.route('**/*', (route) => {
        if (
          route
            .request()
            .url()
            .startsWith(base + '/')
        )
          return route.continue();
        errors.push('Offsite request blocked');
        return route.abort();
      });
      await page.goto(base + (actor === 'sam' ? '/#crew' : '/#events'));
      await page.fill('#login input', accounts[actor]);
      await page.click('#login button');
      await page.waitForSelector('.user .' + actor);
      return page;
    }
    const [maya, nico, lea, sam] = await Promise.all(['maya', 'nico', 'lea', 'sam'].map(login));
    let latest = 0;
    async function sync(page) {
      await page.waitForFunction(
        (v) => Number(document.querySelector('#app').dataset.version) >= v,
        latest
      );
    }
    async function submit(page, selector) {
      await sync(page);
      const [response] = await Promise.all([
        page.waitForResponse((r) => r.url() === base + '/act'),
        page.click(selector),
      ]);
      assert.equal(response.status(), 200, selector);
      const { version, receipt } = await response.json();
      assert.equal(version, latest + 1, selector);
      latest = version;
      await sync(page);
      return receipt;
    }
    async function nav(route) {
      await Promise.all(
        [maya, nico, lea].map(async (page) => {
          await sync(page);
          const link = '[data-route="' + route + '"]';
          if (await page.locator('nav ' + link).isVisible()) await page.click('nav ' + link);
          else {
            await page.click('#explore');
            await page.click('#sheet ' + link);
          }
          await page.waitForSelector('nav ' + link + '[aria-current=page]', { state: 'attached' });
        })
      );
    }
    const unfold = (page, selector) =>
      page
        .locator('details')
        .filter({ has: page.locator(selector) })
        .locator('summary')
        .click();

    // One held seat. The gift suspends the old code before the guest responds.
    await submit(maya, '[data-event=e1] [data-action="event.buy"]');
    await unfold(maya, '[data-op="event.gift"]');
    await maya.selectOption('[data-op="event.gift"] select', 'nico');
    await submit(maya, '[data-op="event.gift"] button');
    await submit(nico, '[data-action="event.accept"]');
    await submit(nico, '[data-action="event.present"]');
    await sync(lea);
    const code = await nico.innerText('[data-event=e1] .col-pass b');
    await lea.fill('[data-event=e1] [data-op="event.checkin"] input', code);
    const admission = await submit(lea, '[data-event=e1] [data-op="event.checkin"] button');
    assert.equal(admission.amount, 4500);
    assert.equal(admission.subject, 'lea');
    await sync(maya);
    assert.equal(await maya.locator('.col-pass').count(), 0);

    // Only the named payer can act on the reference. Refund goes back to Maya.
    await nav('merchant');
    await maya.fill('[data-op=lookup] input', 'R1');
    await maya.click('[data-op=lookup] button');
    await maya.waitForSelector('[data-action="pos.pay"][data-ref=r1]:focus');
    const sale = await submit(maya, '[data-action="pos.pay"][data-ref=r1]');
    await sync(nico);
    await unfold(nico, '[data-action="pos.refund"]');
    const refund = await submit(nico, '[data-action="pos.refund"]');
    assert.equal(refund.subject, 'maya');
    assert.equal(refund.amount, sale.amount);

    // Two buyers independently reserve and then confirm after seller inspection.
    await nav('assets');
    await nico.selectOption('#buy-together select[name=equipment]', 'cart');
    await nico.selectOption('#buy-together select[name=seller]', 'maya');
    await submit(nico, '#buy-together button');
    await submit(nico, '[data-equipment=pledge]');
    await submit(lea, '[data-equipment=pledge]');
    await submit(maya, '[data-equipment=show]');
    await submit(nico, '[data-equipment=confirm]');
    const purchase = await submit(lea, '[data-equipment=confirm]');
    assert.equal(purchase.amount, 6000);
    assert.equal(purchase.subject, 'maya');
    await submit(lea, '[data-equipment=borrow]');
    await sync(nico);
    assert.equal(await nico.locator('[data-equipment=borrow]').count(), 0);
    await submit(lea, '[data-equipment=return]');
    await sync(nico);
    await nico.waitForSelector('[data-equipment=borrow]');

    // Independent review sees only the contested share. Clean work settles first.
    await nav('crew');
    await maya.click('#crew-new summary');
    await maya.selectOption('#crew-offer select[name=owner]', 'nico');
    await submit(maya, '#crew-offer button');
    await submit(lea, '[data-crew=accept]');
    const reservation = await submit(nico, '[data-crew=fund]');
    assert.equal(reservation.amount, 8000);
    for (const [worker, note] of [
      [maya, 'Flowers arranged'],
      [lea, 'Price signs up'],
    ]) {
      await sync(worker);
      await worker.fill('[data-crew=submit] input', note);
      await submit(worker, '[data-crew=submit] button');
    }
    const first = await submit(nico, '[data-crew=pay][data-member=maya]');
    assert.equal(first.amount, 4500);
    await unfold(nico, '[data-crew=dispute][data-member=lea]');
    await nico.fill('[data-crew=dispute][data-member=lea] input', 'Please check the second sign.');
    await submit(nico, '[data-crew=dispute][data-member=lea] button');
    await sync(sam);
    const record = await sam.innerText('main');
    assert.match(record, /Price signs up/);
    assert.doesNotMatch(record, /Flowers arranged/);
    await sam.fill('[data-crew=resolve] input', 'Both signs confirmed.');
    const second = await submit(sam, '[data-crew=resolve] button[value=pay]');
    assert.equal(second.subject, 'lea');
    assert.equal(first.amount + second.amount, reservation.amount);
    await sync(maya);
    await maya.waitForSelector('[data-crew-id]:has-text("Closed")');
    assert.equal(await maya.evaluate(() => document.documentElement.scrollWidth), 390);
    assert.deepEqual(errors, []);
  }
);
