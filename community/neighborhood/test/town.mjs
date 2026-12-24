import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Phone } from '../client.mjs';
import { Engine } from '../core/engine.mjs';
import { serve } from '../core/http.mjs';
import modules from '../modules/index.mjs';

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
/** Friday 8 January 2027, 9:00 in Tampa. */
export const T0 = Date.parse('2027-01-08T14:00:00Z');
export const YBOR = { lat: 27_960_100, lon: -82_437_800 };

/** A disposable town with its own database, clock and server. Never points at anyone's real file. */
export async function town(t, { config = {}, with: extra, tick = 3_600_000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ps-town-'));
  const path = join(dir, 'town.db');
  const clock = { at: T0 };
  const make = () => new Engine({ path, clock: () => clock.at, modules: extra ?? modules, config: { quiet: true, ...config } });
  let engine = make();
  let server = await serve(engine, { tick });
  const w = {
    dir,
    path,
    get engine() {
      return engine;
    },
    get url() {
      return server.url;
    },
    clock,
    /** Move time without running the background worker, so tests can put either one first. */
    skip: (ms) => (clock.at += ms),
    async wait(ms) {
      clock.at += ms;
      engine.sweep();
      await engine.drain();
    },
    async phone(handle, name = handle[0].toUpperCase() + handle.slice(1), { usd = 0, adult = true, lang = 'en' } = {}) {
      const p = new Phone(server.url);
      await p.signup(handle, name, undefined, lang);
      if (adult) await p.do('me.attest', { key: 'adult', yes: true });
      if (usd) await p.do('money.test_deposit', { amount: usd });
      p.handle = handle;
      return p;
    },
    role(person, role) {
      engine.system('console.grant', randomUUID(), (ctx) => {
        ctx.db.run('INSERT INTO roles VALUES(?,?,?,?,NULL)', person, role, 'local-console', ctx.now);
        return {};
      }, 'local-console');
    },
    /** Kill the process state and open the same file again. */
    async restart() {
      const port = server.port;
      const origin = server.url;
      await server.close();
      engine.close();
      engine = make();
      engine.origin = origin;
      server = await serve(engine, { tick, port });
    },
    async end() {
      await server.close();
      engine.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
  t?.after(() => w.end());
  return w;
}
export const job = (clock, more = {}) => ({
  title: 'Move flower stand boxes',
  scope: 'Carry 12 boxes of flowers from the van to the stand and stack them.',
  doneWhen: 'All 12 boxes are stacked behind the stand and the van is empty.',
  evidence: 'note',
  amount: 6500,
  startAt: clock.at + 2 * HOUR,
  dueAt: clock.at + 5 * HOUR,
  reviewHours: 24,
  cancelFreeUntil: clock.at + HOUR,
  lateCancelPay: 1000,
  area: 'Ybor City',
  at: YBOR,
  needs: ['adult'],
  costs: [
    { label: 'Bus and scooter', amount: 600 },
    { label: 'Gloves and tape', amount: 400 },
  ],
  private: { address: '1901 N 13th St, behind the blue door', contact: 'Ask for Rosa' },
  ...more,
});
export const refused = (code) => (e) => {
  if (e.code !== code) throw new Error(`expected ${code}, got ${e.code ?? e.message}: ${e.message}`);
  return true;
};
