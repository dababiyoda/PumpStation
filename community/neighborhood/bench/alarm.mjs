/**
 * How long one post takes to reach everyone who asked, on this machine, with a real database file.
 *
 *   node --disable-warning=ExperimentalWarning community/neighborhood/bench/alarm.mjs [--people 10000]
 *
 * The people are rows written straight into a throwaway database. The post, its alerts and the audit are the real code.
 */
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { YBOR, job, town } from '../test/town.mjs';

const { values: opt } = parseArgs({ options: { people: { type: 'string', default: '10000' } } });
const people = Number(opt.people);
const w = await town(null);
const rosa = await w.phone('rosa', 'Rosa Vega', { usd: 500_00 });
w.engine.system('bench.people', randomUUID(), ({ db, now }) => {
  for (let i = 0; i < people; i++) {
    const id = `pr_bench${String(i).padStart(8, '0')}`;
    // One in five is far away, one in ten never confirmed their age and one in ten is inside quiet hours.
    const lat = (YBOR.lat + (i % 5 ? (i % 400) * 50 : 900_000)) / 1e6;
    db.run("INSERT INTO principals(id,kind,handle,name,created_at) VALUES(?,'person',?,?,?)", id, `bench_${i}`, `Person ${i}`, now);
    if (i % 10 !== 3) db.run("INSERT INTO eligibility VALUES(?,'adult','self',?,?)", id, now, now + 1e10);
    db.run('INSERT INTO alarm_settings VALUES(?,?,?,?,?)', id, i % 10 === 1 ? 540 : 0, i % 10 === 1 ? 600 : 0, 'America/New_York', 10);
    db.run("INSERT INTO alarm_searches(id,who,name,place,lat,lon,reach,within,remote,kinds,min,asset,following,since,at) VALUES(?,?,'Work','Ybor City',?,?,'near',16000,0,'[\"job\"]',2000,'USD',0,?,?)", `as_bench${i}`, id, lat, YBOR.lon / 1e6, now, now);
  }
  return {};
}, 'bench');

const { offer, digest } = await rosa.do('work.post', job(w.clock, { amount: 7500 }));
const slowest = [];
const began = performance.now();
for (;;) {
  const at = performance.now();
  await w.engine.drain({ limit: 1 });
  const r = await rosa.view('alert.reach', { ref: offer });
  slowest.push(performance.now() - at);
  if (r.state === 'done') break;
}
const total = performance.now() - began;
const reach = await rosa.view('alert.reach', { ref: offer });
const maya = await w.phone('maya');
const claimed = performance.now();
await maya.do('work.claim', { offer, digest });
const filled = performance.now() - claimed;
const { problems } = w.engine.audit();
slowest.sort((a, b) => a - b);
console.log(JSON.stringify({ people, decided: reach.asked, told: reach.told, waiting: reach.waiting, tooFar: reach.tooFar, other: reach.other, seconds: +(total / 1000).toFixed(2), perSecond: Math.round(people / (total / 1000)), longestBatchMs: Math.round(slowest.at(-1)), claimAndMarkEveryAlertFilledMs: Math.round(filled), problems: problems.length }, null, 1));
await w.end();
