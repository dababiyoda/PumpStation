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
      for (const name of ['learn', 'feed', 'groups', 'events', 'games', 'merchant', 'wallet', 'work']) {
        await nav(name);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, name);
      }
    }
    assert.deepEqual(errors, []);
  }
);
