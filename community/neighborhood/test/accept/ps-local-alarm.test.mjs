import assert from 'node:assert/strict';
import test from 'node:test';
import { DAY, HOUR, MIN, YBOR, job, refused, town } from '../town.mjs';

const TZ = 'America/New_York';
const LOUD = { quietFrom: 0, quietTo: 0, tz: TZ, cap: 50 };
const south = (km) => ({ lat: YBOR.lat - Math.round((km / 111) * 1e6), lon: YBOR.lon });
const near = { name: 'Paid work near me', place: 'Ybor City', at: YBOR, within: 5000, kinds: ['job', 'errand'], tz: TZ };
/** The named local job: $75, set aside first, one spot, for an adult. */
const local = (clock, more) => job(clock, { title: 'Clean a fish tank', amount: 7500, ...more });
const why = async (p, ref) => (await p.view('alert.why', { ref })).reason;
const alertsOf = async (p, ref) => (await p.view('notices')).list.filter((n) => n.kind === 'alert' && (!ref || n.ref === ref));
const clean = (w) => assert.deepEqual(w.engine.audit().problems, []);
const digestOf = async (p, offer) => (await p.view('offer', { offer })).digest;

/** What an open page does: hold the event stream and count the times it is told to look again. */
async function openPage(w, p) {
  const stop = new AbortController();
  const res = await fetch(w.url + '/api/events', { headers: { authorization: 'Bearer ' + p.token }, signal: stop.signal });
  const page = { nudges: 0, close: () => stop.abort() };
  (async () => {
    for await (const chunk of res.body) page.nudges += Buffer.from(chunk).toString().split('data: 1').length - 1;
  })().catch(() => {});
  return page;
}
async function until(check, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (await check()) return;
  assert.fail('it did not happen in time');
}

test('PS-LOCAL-ALARM: a funded $75 job records one decision, with a reason, for every person who asked', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa', 'Rosa', { usd: 500_00 });
  const [maya, far, gone, wary, night, busy, twice, picky, online, silent] = await Promise.all(['maya', 'faraway', 'gone', 'wary', 'nightowl', 'busy', 'twice', 'picky', 'online', 'silent'].map((h) => w.phone(h)));
  const teen = await w.phone('teen', 'Teen', { adult: false });

  for (const p of [maya, gone, wary, night, teen, busy, twice, rosa]) await p.do('alert.save', near);
  await far.do('alert.save', { ...near, at: south(40) });
  await night.do('alert.settings', { quietFrom: 8 * 60, quietTo: 10 * 60, tz: TZ, cap: 10 });
  await busy.do('alert.settings', { quietFrom: 0, quietTo: 0, tz: TZ, cap: 1 });
  await twice.do('alert.save', { ...near, name: 'Anything close', kinds: [], within: 16_000 });
  await picky.do('alert.save', { ...near, min: 9000 });
  await online.do('alert.save', { name: 'From home', reach: 'remote' });
  await silent.do('alert.save', { ...near, on: false });
  await rosa.do('person.block', { who: '@gone' });
  await wary.do('person.block', { who: '@rosa' });

  // Another small job uses up the one alert Busy allows per day.
  const omar = await w.phone('omar', 'Omar', { usd: 100_00 });
  const chairs = await omar.do('work.post', job(w.clock, { title: 'Carry two chairs', amount: 2000 }));
  await w.wait(0);
  assert.equal((await alertsOf(busy)).length, 1);

  const { offer } = await rosa.do('work.post', local(w.clock));
  assert.equal((await rosa.view('money')).balances.USD.hold, 75_00, 'the money is set aside before anyone is told');
  await w.wait(0);

  const got = {};
  for (const p of [maya, far, gone, wary, night, teen, busy, twice, picky, online, silent, rosa]) got[p.handle] = await why(p, offer);
  assert.deepEqual(got, { maya: 'told', faraway: 'area', gone: 'unlisted', wary: 'blocked', nightowl: 'quiet', teen: 'eligible', busy: 'cap', twice: 'told', picky: 'pay', online: 'area', silent: 'none', rosa: 'own' });
  assert.equal(w.engine.db.val('SELECT reason FROM alarm_log WHERE post=? AND who=?', offer, gone.person), 'blocked', 'the record keeps the real reason');
  assert.doesNotMatch(JSON.stringify([await gone.view('alert.why', { ref: offer }), await gone.view('alerts')]), /block/i, 'and the blocked person is never shown it');

  // Two saved searches that both match make one alert.
  assert.equal((await twice.view('alerts')).log.find((l) => l.ref === offer).also, 1);
  assert.equal((await alertsOf(twice, offer)).length, 1);
  assert.equal((await alertsOf(maya, offer))[0].en, 'New: Clean a fish tank. $75 · Ybor City');
  assert.equal((await alertsOf(maya, offer))[0].es, 'Nuevo: Clean a fish tank. $75 · Ybor City');

  // Each reason is something the person can act on. Someone who was blocked is never told so.
  const sentence = async (p) => (await p.view('alert.why', { ref: offer })).why.en;
  assert.match(await sentence(teen), /You confirm you are 18 or older/);
  assert.match(await sentence(wary), /You blocked/);
  assert.doesNotMatch(await sentence(gone), /block/i);
  assert.ok(!(await gone.view('alerts')).log.some((l) => l.ref === offer));

  // The person who posted sees how many, never who, and nothing that points to a block.
  const { startedAt, doneAt, ...reach } = await rosa.view('alert.reach', { ref: offer });
  assert.deepEqual(reach, { sent: true, state: 'done', asked: 11, told: null, waiting: null, tooFar: null, notAsked: null, other: 5 }, 'fewer than five is said as that, so nobody can be located by posting twice');
  assert.equal(doneAt, startedAt);
  await assert.rejects(maya.view('alert.reach', { ref: offer }), refused('NOT_FOUND'));

  // Quiet hours end at 10:00. Both jobs are still open, so they arrive then, as one notice.
  assert.equal((await alertsOf(night)).length, 0);
  await w.wait(HOUR);
  const morning = await alertsOf(night);
  assert.equal(morning.length, 1);
  assert.match(morning[0].en, /^2 posts matched during your quiet hours/);
  assert.equal(await why(night, offer), 'told');
  assert.equal(await why(night, chairs.offer), 'told');
  await w.wait(HOUR / 2);
  assert.equal((await alertsOf(night)).length, 1, 'waking up is not repeated');

  // A person who confirms their age can still take the job they were told about being too young for.
  await teen.do('me.attest', { key: 'adult', yes: true });
  await teen.do('work.claim', { offer, digest: await digestOf(teen, offer) });
  assert.equal((await rosa.view('money')).balances.USD.hold, 75_00, 'the same $75, now for one named person');

  // The unread notice that stood for the whole night keeps up with what is still open.
  assert.match((await alertsOf(night))[0].en, /^New: Carry/);
  await omar.do('work.close', { offer: chairs.offer });
  assert.equal((await alertsOf(night))[0].es, 'Las publicaciones que coincidieron durante tus horas de silencio ya se tomaron. No tienes que hacer nada.');
  clean(w);
});

test('PS-LOCAL-ALARM: two people claim the last spot at once; every open page and unread alert says it filled', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa', 'Rosa', { usd: 100_00 });
  const [maya, leo, ana, owl] = await Promise.all(['maya', 'leo', 'ana', 'owl'].map((h) => w.phone(h)));
  for (const p of [maya, leo, ana, owl]) await p.do('alert.save', near);
  await owl.do('alert.settings', { quietFrom: 8 * 60, quietTo: 10 * 60, tz: TZ, cap: 10 });
  const { offer } = await rosa.do('work.post', local(w.clock));
  await w.wait(0);
  const digest = await digestOf(maya, offer);
  const page = await openPage(w, ana);
  t.after(page.close);
  await until(async () => w.engine.watchers.size === 1);

  const results = await Promise.allSettled([maya, leo].map((p) => p.do('work.claim', { offer, digest })));
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  const lost = results.find((r) => r.status === 'rejected').reason;
  assert.equal(lost.code, 'FULL');
  assert.match(lost.message, /Nothing was agreed and nothing was charged/);
  assert.equal((await rosa.view('money')).balances.USD.hold, 75_00, 'one spot, one $75');

  await until(() => page.nudges > 0);
  assert.equal((await ana.view('feed', {})).list.length, 0, 'the filled job left the list');
  assert.equal((await alertsOf(ana, offer))[0].en, 'Filled: Clean a fish tank. Nothing to do.');
  const log = async (p) => (await p.view('alerts')).log.find((l) => l.ref === offer);
  assert.equal((await log(ana)).state, 'filled');
  assert.equal((await log(owl)).reason, 'filled', 'the person in quiet hours is never woken for it');
  await w.wait(HOUR);
  assert.equal((await alertsOf(owl)).length, 0);

  // The winner steps away, so the spot opens. Ana's unread alert is true again; Owl hears for the first time; nobody hears twice.
  const winner = results[0].status === 'fulfilled' ? maya : leo;
  const { agreement } = results.find((r) => r.status === 'fulfilled').value;
  await winner.do('agreement.cancel', { agreement });
  await w.wait(0);
  assert.equal((await alertsOf(ana, offer)).length, 1);
  assert.match((await alertsOf(ana, offer))[0].en, /^New: /);
  assert.equal((await alertsOf(owl, offer)).length, 1);
  await ana.do('work.claim', { offer, digest });
  clean(w);
});

test('PS-LOCAL-ALARM: a crash between batches, and one after a batch landed, still tell each person exactly once', async (t) => {
  const w = await town(t, { config: { alarmBatch: 3 } });
  const rosa = await w.phone('rosa', 'Rosa', { usd: 200_00 });
  const people = await Promise.all(Array.from({ length: 8 }, (_, i) => w.phone(`near${i}`)));
  for (const p of people) await p.do('alert.save', near);
  const { offer } = await rosa.do('work.post', local(w.clock));

  await w.engine.drain({ limit: 1 });
  assert.equal((await rosa.view('alert.reach', { ref: offer })).state, 'running');
  assert.equal((await Promise.all(people.map((p) => alertsOf(p, offer)))).flat().length, 3);
  assert.equal(await why(people.find((p) => p.person === people.map((x) => x.person).sort().at(-1)), offer), 'soon');
  await w.restart();
  // The first batch had committed, but the process died before it could mark that delivery as finished.
  w.engine.db.run("UPDATE outbox SET state='running',lease=? WHERE topic='alarm.fan' AND state='done'", w.engine.now());
  await w.wait(MIN);
  for (const p of people) assert.equal((await alertsOf(p, offer)).length, 1);
  assert.deepEqual((({ asked, told, state }) => ({ asked, told, state }))(await rosa.view('alert.reach', { ref: offer })), { asked: 8, told: 8, state: 'done' });

  // The next job fills after its first batch. The people not yet reached are recorded and never interrupted.
  const second = await rosa.do('work.post', local(w.clock, { title: 'Paint one door' }));
  await w.engine.drain({ limit: 1 });
  await people[0].do('work.claim', { offer: second.offer, digest: second.digest });
  await w.wait(0);
  let told = 0;
  for (const p of people) {
    const list = await alertsOf(p, second.offer);
    told += list.length;
    for (const n of list) assert.match(n.en, /^Filled: /);
  }
  assert.equal(told, 3);
  clean(w);
});

test('PS-LOCAL-ALARM: the person widens from walking distance to the city, the region, everywhere and remote', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa', 'Rosa', { usd: 1000_00 });
  const maya = await w.phone('maya');
  await maya.do('alert.settings', LOUD);
  const { search } = await maya.do('alert.save', { ...near, kinds: [], within: 1600 });
  const places = { walk: { at: south(1) }, city: { at: south(12) }, region: { at: south(60) }, country: { at: south(400) }, remote: { at: undefined, remote: true, area: 'Online' } };
  const round = async (name) => {
    const out = {};
    for (const [k, more] of Object.entries(places)) {
      const { offer } = await rosa.do('work.post', local(w.clock, { title: `${name} ${k}`, amount: 1000, lateCancelPay: 0, ...more }));
      await w.wait(0);
      out[k] = await why(maya, offer);
      await rosa.do('work.close', { offer });
    }
    return Object.keys(out).filter((k) => out[k] === 'told').join(' ');
  };
  const widen = (more) => maya.do('alert.save', { ...near, kinds: [], search, ...more });
  assert.equal(await round('one'), 'walk');
  await widen({ within: 16_000 });
  assert.equal(await round('two'), 'walk city');
  await widen({ within: 80_000 });
  assert.equal(await round('three'), 'walk city region');
  await widen({ within: 80_000, remote: true });
  assert.equal(await round('four'), 'walk city region remote');
  await widen({ reach: 'all' });
  assert.equal(await round('five'), 'walk city region country remote');
  await widen({ reach: 'remote' });
  assert.equal(await round('six'), 'remote');
  assert.equal((await maya.view('alerts')).searches.length, 1);

  // The list a person browses widens the same way.
  for (const [k, more] of Object.entries(places)) await rosa.do('work.post', local(w.clock, { title: k, amount: 1000, lateCancelPay: 0, ...more }));
  const browse = async (f) => (await maya.view('feed', f)).list.map((x) => x.title).reverse().join(' ');
  assert.equal(await browse({ at: YBOR, within: 1600, where: 'near' }), 'walk');
  assert.equal(await browse({ at: YBOR, within: 80_000, where: 'near' }), 'walk city region');
  assert.equal(await browse({}), 'walk city region country remote');
  assert.equal(await browse({ where: 'remote' }), 'remote');
  clean(w);
});

test('PS-LOCAL-ALARM: reposting the same job, reopening pages and lost responses never multiply alerts', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa', 'Rosa', { usd: 1000_00 });
  const maya = await w.phone('maya');
  const eve = await w.phone('eve');
  const save = maya.request('alert.save', near);
  const first = await maya.submit(save);
  assert.deepEqual(await maya.submit(save), first, 'the answer was lost and the same request was sent again');
  assert.equal((await maya.view('alerts')).searches.length, 1);
  await assert.rejects(eve.do('alert.save', { ...near, search: first.search }), refused('NOT_FOUND'));
  await assert.rejects(eve.do('alert.drop', { search: first.search }), refused('NOT_FOUND'));
  await assert.rejects(maya.do('alert.settings', { ...LOUD, tz: 'Mars/Olympus' }), refused('INPUT'));

  const reasons = [];
  for (let i = 0; i < 4; i++) {
    const { offer } = await rosa.do('work.post', local(w.clock, { title: i ? 'clean a FISH tank' : 'Clean a fish tank' }));
    await w.wait(0);
    reasons.push(await why(maya, offer));
    await rosa.do('work.close', { offer });
  }
  assert.deepEqual(reasons, ['told', 'repeat', 'repeat', 'repeat']);
  assert.equal((await alertsOf(maya)).length, 1);
  assert.equal((await alertsOf(maya))[0].en, 'Closed: Clean a fish tank. Nothing to do.');
  assert.equal((await rosa.view('money')).balances.USD.available, 1000_00, 'closing returned every dollar');

  // Turning alerts on later does not dig up what was posted before.
  const { offer } = await rosa.do('work.post', local(w.clock, { title: 'Water plants' }));
  await w.wait(0);
  w.skip(MIN);
  await eve.do('alert.save', near);
  assert.equal(await why(eve, offer), 'late');

  // Off means off, and a removed search is gone.
  await maya.do('alert.save', { ...near, search: first.search, on: false });
  await eve.do('alert.drop', { search: (await eve.view('alerts')).searches[0].id });
  const last = await rosa.do('work.post', local(w.clock, { title: 'Sweep a porch' }));
  await w.wait(0);
  assert.equal(await why(maya, last.offer), 'none');
  assert.equal((await rosa.view('alert.reach', { ref: last.offer })).asked, null);
  clean(w);
});

test('PS-LOCAL-ALARM: a job that asks the worker to pay first is not announced until that is gone', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa', 'Rosa', { usd: 200_00 });
  const maya = await w.phone('maya');
  await maya.do('alert.save', near);
  const bad = 'Clean the tank in my shop. Send a $40 registration fee before you start.';
  const { offer, digest } = await rosa.do('work.post', local(w.clock, { scope: bad }));
  await w.wait(0);
  assert.equal((await alertsOf(maya)).length, 0);
  assert.equal((await maya.view('feed', {})).list.length, 0);
  assert.match((await rosa.view('notices')).list.find((n) => n.kind === 'safety').en, /asks the worker to pay first/);
  await assert.rejects(maya.do('work.claim', { offer, digest }), refused('HELD'));

  await rosa.do('work.edit', { offer, base: digest, scope: 'Clean the tank in my shop. Nobody pays a registration fee here.' });
  await w.wait(0);
  assert.equal((await alertsOf(maya, offer)).length, 1);
  assert.equal((await maya.view('feed', {})).list.length, 1);
  await maya.do('work.claim', { offer, digest: await digestOf(maya, offer) });

  // If nobody looks within a day the post shows by itself, and people are told then if it is still open.
  const slow = await rosa.do('work.post', local(w.clock, { title: 'Clean a second tank', scope: bad, startAt: w.clock.at + 3 * DAY, dueAt: w.clock.at + 4 * DAY, cancelFreeUntil: undefined, lateCancelPay: 0 }));
  await w.wait(23 * HOUR);
  assert.equal((await alertsOf(maya, slow.offer)).length, 0);
  await w.wait(HOUR);
  assert.equal((await alertsOf(maya, slow.offer)).length, 1);
  const about = await maya.view('post.about', { ref: slow.offer });
  assert.equal(about.held, null);
  assert.deepEqual(about.warn.map((x) => x.key), ['upfront'], 'the warning stays');
  clean(w);
});
