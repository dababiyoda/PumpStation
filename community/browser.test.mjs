import './test-support/commerce-browser.mjs';
// Optional real browser smoke test. No public site or persistent fixtures.
import { chromium } from 'playwright-core';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { makeServer } from './server.mjs';

test(
  'mobile learning, meeting, payment, credential and savings journey',
  { timeout: 90000 },
  async (t) => {
    const server = makeServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const origin = 'http://127.0.0.1:' + server.address().port;
    const browser = await chromium.launch(
      process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' }
    );
    t.after(() => browser.close());
    const page = await browser.newPage({ locale: 'en-US', viewport: { width: 390, height: 850 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (r) => {
      if (!r.ok()) errors.push(r.url() + ' ' + r.status());
    });
    page.on('request', (req) => {
      if (!req.url().startsWith(origin + '/')) errors.push('unexpected request');
    });
    const el = (selector) => page.locator(selector).first();
    const click = (selector) => el(selector).click();
    const wait = (selector) => el(selector).waitFor();
    const role = async (actor) => {
      await click('button.user');
      await click('[data-action="switch-' + actor + '"]');
      await wait('.user .' + actor);
    };
    const nav = async (route) => {
      const link = '[data-route="' + route + '"]';
      if (await el('nav ' + link).isVisible()) await click('nav ' + link);
      else {
        await click('#explore');
        await click('#sheet ' + link);
      }
    };
    await page.goto(origin + '/#learn');
    await wait('#lf-allow');
    assert.equal(await el('#lf-next').isDisabled(), true);
    await click('[data-action="language"]');
    assert.equal(await el('html').getAttribute('lang'), 'es');
    await click('[data-action="language"]');
    await click('[value="local"]');
    await click('#lf-allow');
    await click('#lf-feedback');
    await click('#lf-next');
    await click('[data-gig="g1"]');
    await click('[data-do="claim"]');
    await wait('form[data-form="submit"]');
    await click('[data-close]');
    await role('nico');
    await nav('work');
    await click('[data-gig="g1"]');
    await click('#meeting summary');
    await click('[data-meet="issue"]');
    const code = await el('.meet-code').innerText();
    assert.equal(code.length, 22);
    await click('[data-close]');
    await role('maya');
    await click('[data-gig="g1"]');
    await el('#confirm-meet input').fill(code);
    await click('#confirm-meet button');
    await wait('#sheet:has-text("Both profiles checked in")');
    await el('[data-form="submit"] input').fill('Flowers arranged, signs up.');
    await click('[data-form="submit"] button');
    await click('[data-action="switch-nico"]');
    await click('[data-do="approve"]');
    await click('#sheet [data-action="switch-maya"]');
    await click('#sheet [data-route="wallet"]');
    await wait('.totals');
    assert.match(await el('.totals').innerText(), /\$305/);
    await click('[data-receipt]:has-text("Work paid")');
    await wait('#sheet:has-text("Signature verified")');
    await click('#attest');
    await wait('#result:has-text("0x")');
    await click('[data-close]');
    await click('[data-action="reserve"]');
    await el('#save input').fill('15');
    await click('#save button');
    await wait('[data-action="withdraw"]');
    await nav('learn');
    await wait('#lf-save');
    await click('#lf-forget');
    await wait('#lf-next');
    await nav('games');
    await click('[data-match="match-1"]');
    await click('[data-square=e2]:enabled');
    await click('[data-square=e4]');
    await wait('main:has-text("e4 Nc6")');
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 820 });
      for (const name of [
        'learn',
        'feed',
        'groups',
        'events',
        'games',
        'merchant',
        'wallet',
        'work',
      ]) {
        await nav(name);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, name);
      }
    }
    assert.deepEqual(errors, []);
  }
);

import { accountCodes } from './lib/accounts.mjs';
test(
  'independent private clients negotiate, pay, play, rematch and hire a robot',
  { timeout: 120000 },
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
    async function member(id, locale = 'en-US') {
      const p = await browser.newPage({ locale, viewport: { width: 360, height: 820 } });
      p.setDefaultTimeout(12000);
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('response', (r) => {
        if (!r.ok()) errors.push(r.url() + ' ' + r.status());
      });
      await p.goto(base + '/#deals');
      await p.fill('#login input', accounts[id]);
      await p.click('#login button');
      await p.waitForSelector('.user .' + id);
      assert.equal(await p.locator('[data-action=roles]').count(), 0);
      return p;
    }
    const [m, n] = await Promise.all([member('maya', 'es-CO'), member('nico')]);
    let latest = 0;
    async function sync(p) {
      await p.waitForFunction(
        (v) => Number(document.querySelector('#app').dataset.version) >= v,
        latest
      );
    }
    async function change(p, selector) {
      await sync(p);
      const done = p.waitForResponse((r) => r.url() === base + '/act');
      await p.click(selector);
      const response = await done;
      assert.equal(response.status(), 200, selector);
      latest = (await response.json()).version;
      await sync(p);
    }
    async function nav(p, route) {
      const link = '[data-route="' + route + '"]';
      if (await p.locator('nav ' + link).isVisible()) await p.click('nav ' + link);
      else {
        await p.click('#explore');
        await p.click('#sheet ' + link);
      }
    }
    await n.click('#invite-deal');
    const form = n.locator('#deal-editor');
    await form.locator('select[name=other]').selectOption('maya');
    await form.locator('[name=title]').fill('Move a table');
    await form.locator('[name=detail]').fill('Confirm table at pickup');
    await form.locator('[name=amount]').fill('75');
    await change(n, '#deal-editor button');
    const code = await n.innerText('.meet-code');
    await sync(m);
    await m.click('#join-deal');
    await m.fill('#pair-deal input', code);
    // Recheck before submission if a different participant advanced the ledger.
    await change(m, '#pair-deal .primary');
    await change(m, '[data-deal-action=accept]');
    await change(n, '[data-deal-action=accept]');
    await m.click('main [data-gig]');
    await m.fill('[data-form=submit] input', 'Table is ready');
    await change(m, '[data-form=submit] button');
    await m.click('[data-close]');
    await sync(n);
    await n.waitForSelector('main [data-gig]');
    await n.click('main [data-gig]');
    await change(n, '[data-do=approve]');
    await n.waitForSelector('[data-rehire=maya]');
    await n.click('[data-close]');
    await nav(m, 'games');
    await nav(n, 'games');
    await sync(m);
    await m.selectOption('#challenge-form select[name=to]', 'nico');
    await change(m, '#challenge-form button');
    await change(n, '[data-challenge=accept]');
    await change(m, '[data-step="3"]:enabled');
    await change(n, '[data-step="3"]:enabled');
    await change(m, '[data-step="1"]:enabled');
    await n.waitForSelector('main:has-text("Winner · Maya Ortiz")');
    await change(n, '[data-challenge=rematch]');
    await m.waitForSelector('[data-challenge=accept]');
    await nav(n, 'machines');
    await change(n, '[data-machine=enable]');
    await change(n, '[data-machine=one]');
    await nav(m, 'machines');
    await change(m, '[data-machine=hire]');
    await change(n, '[data-machine=report]');
    await nav(m, 'work');
    await sync(m);
    await m.click('button.heading:has-text("Parcel 7")');
    await change(m, '[data-do=approve]');
    await m.click('[data-close]');
    await nav(m, 'wallet');
    assert.match(await m.innerText('.totals'), /\$307/);
    await m.click('[data-action=logout]');
    await m.waitForSelector('#login');
    assert.equal(await m.locator('.totals').count(), 0);
    assert.deepEqual(errors, []);
  }
);

test(
  'voluntary Spanish FIRE lesson, first earnings, savings and a second merchant',
  { timeout: 70000 },
  async (t) => {
    const accounts = accountCodes();
    const server = makeServer(':memory:', { accounts });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const browser = await chromium.launch(
      process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' }
    );
    t.after(() => browser.close());
    const base = 'http://127.0.0.1:' + server.address().port;
    const errors = [];
    async function login(id, route) {
      const p = await browser.newPage({
        locale: id === 'maya' ? 'es-CO' : 'en-US',
        viewport: { width: 360, height: 820 },
      });
      p.setDefaultTimeout(12000);
      p.on('response', (r) => {
        if (!r.ok()) errors.push(r.url() + ' ' + r.status());
      });
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(base + '/#' + route);
      await p.fill('#login input', accounts[id]);
      await p.click('#login button');
      await p.waitForSelector('.user .' + id);
      return p;
    }
    const m = await login('maya', 'learn');
    await m.click('[value=local]');
    await m.click('#lf-allow');
    await m.click('#lf-next');
    await m.click('[data-gig=g1]');
    await m.click('details:has(#cost) summary');
    await m.fill('#cost', '10');
    assert.match(await m.innerText('#net'), /55/);
    await m.click('[data-do=claim]');
    await m.fill('[data-form=submit] input', 'Puesto de flores listo.');
    await m.click('[data-form=submit] button');
    await m.waitForSelector('#app[data-version="2"]');
    await m.click('[data-close]');
    const n = await login('nico', 'work');
    await n.click('[data-gig=g1]');
    await n.click('[data-do=approve]');
    await m.waitForSelector('#app[data-version="3"]');
    await m.click('nav [data-route=wallet]');
    assert.match(await m.innerText('.totals'), /305/);
    await m.click('[data-action=reserve]');
    await m.fill('#save input', '15');
    await m.click('#save button');
    await m.waitForSelector('[data-action=withdraw]');
    assert.match(await m.innerText('.totals'), /290/);
    await m.selectOption('[data-share=g1] select', 'lea');
    await m.click('[data-share=g1] button');
    await m.waitForSelector('[data-unshare]');
    const l = await login('lea', 'wallet');
    await l.click('[data-check-ref]');
    await l.click('[data-rehire=maya]');
    assert.equal(await l.inputValue('#deal-editor select[name=other]'), 'maya');
    await l.fill('#deal-editor input[name=title]', 'Prepare a second flower stand');
    await l.fill('#deal-editor input[name=detail]', 'Confirm price board ready');
    await l.fill('#deal-editor input[name=amount]', '50');
    await l.click('#deal-editor button');
    await m.waitForSelector('#app[data-version="6"]');
    await m.click('[data-unshare]');
    await m.waitForSelector('#app[data-version="7"]');
    await m.click('nav [data-route=deals]');
    await m.click('[data-deal-action=accept]');
    await l.click('[data-deal-action=accept]');
    await l.waitForSelector('main [data-gig]');
    assert.equal(await l.evaluate(() => document.documentElement.scrollWidth), 360);
    assert.deepEqual(errors, []);
  }
);
