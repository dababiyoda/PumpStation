import { chromium } from 'playwright-core';

/** Separate browser profiles, one per person. Nothing is shared but the server. */
export async function browsers(t, url, { slow } = {}) {
  const b = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
  t.after(() => b.close());
  const errors = [];
  return {
    errors,
    async person({ lang = 'en-US', width = 390, height = 844, passkey = false } = {}) {
      const ctx = await b.newContext({ viewport: { width, height }, locale: lang });
      const p = await ctx.newPage();
      p.setDefaultTimeout(slow ?? 6000);
      p.on('pageerror', (e) => errors.push(String(e.stack)));
      p.on('console', (m) => m.type() === 'error' && !/status of (4\d\d|503)/.test(m.text()) && errors.push(m.text()));
      if (passkey) {
        const cdp = await ctx.newCDPSession(p);
        await cdp.send('WebAuthn.enable');
        await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
      }
      await p.goto(url);
      await p.waitForFunction(() => document.documentElement.dataset.ready);
      return Object.assign(p, {
        ctx,
        to: async (route) => {
          await p.evaluate((r) => (location.hash = r), route);
          await p.waitForFunction((r) => location.hash === '#' + r && !document.querySelector('#main').hasAttribute('aria-busy'), route);
        },
        tap: (text, scope = '') => p.locator(`${scope} :is(button, a):visible`, { hasText: text }).first().click(),
        async join(handle, name) {
          await p.evaluate(() => (location.hash = 'enter'));
          const f = p.locator('.enter form').first();
          await f.locator('[name=name]').fill(name);
          await f.locator('[name=handle]').fill(handle);
          if (!passkey) {
            await f.locator('summary').click();
            await f.locator('[name=passphrase]').fill(`${handle} walks by the river`);
          }
          await f.locator('[type=submit]').click();
          await p.waitForFunction(() => location.hash === '#near');
        },
        /** Same document wider than the screen is a layout failure on a phone. */
        overflow: () => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      });
    },
  };
}
