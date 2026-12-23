/**
 * Who gets contested work under different rules, and how many useless alerts each rule sends.
 *
 *   node community/neighborhood/bench/fairness.mjs [--seed 7] [--runs 10] [--days 30] [--json]
 *
 * This is a simulation. Every number about people below is an assumption chosen by us, not a measurement of anyone.
 * It answers one question: if every group is equally interested and equally able, how much does the rule itself favor the quick?
 */
import { parseArgs } from 'node:util';
import { meters } from '../core/shared.mjs';
import { sha } from '../core/util.mjs';

/** share: part of the town. late: minutes before an alert arrives. act: median minutes to open, read and answer. gone: chance of no signal, then the mean minutes without it. */
const GROUPS = {
  'fast phone': { share: 0.45, late: 0.05, act: 0.6, gone: 0.02, away: 20 },
  'slow phone': { share: 0.2, late: 0.5, act: 1.8, gone: 0.05, away: 20 },
  'screen reader': { share: 0.08, late: 0.05, act: 2.6, gone: 0.02, away: 20 },
  'new account': { share: 0.15, late: 0.05, act: 2.2, gone: 0.02, away: 20 },
  'weak signal': { share: 0.12, late: 1, act: 1.4, gone: 0.35, away: 40 },
};
/** look: median minutes until someone glances at the phone, the same for every group. wants: chance that a matching job is one they would take. */
const TOWN = { people: 400, posts: 30, look: 9, spread: 1.3, wants: 0.3, side: 14_000, speed: 1 };
const KINDS = ['clean', 'carry', 'garden', 'food', 'computer', 'drive'];
const CLOSES = 14 * 60;

/** The same seed gives the same town on any machine. */
function dice(seed) {
  let n = 0;
  let pool = [];
  const next = () => {
    if (!pool.length) pool = sha(`${seed}:${n++}`).match(/.{8}/g).map((x) => parseInt(x, 16) / 2 ** 32);
    return pool.pop();
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  return { next, around: (median, spread) => median * Math.exp(spread * normal()), mean: (m) => -m * Math.log(1 - next()), pick: (list) => list[Math.floor(next() * list.length)] };
}
const spot = (d, side) => ({ lat: 27.96 + ((d.next() - 0.5) * side) / 111_000, lon: -82.44 + ((d.next() - 0.5) * side) / 98_000 });
const fits = (p, o) => p.kinds.includes(o.kind) && o.pay >= p.min && meters(p.at, o.at) <= p.reach;

/** Everyone, every post, and the minute each matching person looked and answered. Every rule is then judged on the same luck. */
function townOf(seed, days, town) {
  const d = dice(seed);
  const people = Object.entries(GROUPS).flatMap(([group, g]) => Array.from({ length: Math.round(town.people * g.share) }, () => ({ group, at: spot(d, town.side), reach: d.pick([1600, 5000, 5000, 16_000]), kinds: KINDS.filter(() => d.next() < 0.4), min: d.pick([0, 0, 1000, 2000, 4000]) })));
  people.forEach((p, i) => (p.id = `p${i}`));
  const posts = Array.from({ length: town.posts * days }, (_, i) => {
    const o = { id: `o${i}`, day: Math.floor(i / town.posts), at: spot(d, town.side), kind: d.pick(KINDS), pay: d.pick([1500, 2500, 4000, 6500, 7500]) };
    o.told = people.filter((p) => fits(p, o)).map((p) => {
      const g = GROUPS[p.group];
      const seen = g.late * town.speed + (d.next() < g.gone ? d.mean(g.away) : 0) + d.around(town.look, town.spread);
      return { p, seen, done: seen + d.around(g.act * town.speed, 0.5), wants: d.next() < town.wants };
    });
    return o;
  });
  return { people, posts, days };
}

/** The order the app itself uses for a draw: the hash of a seed fixed before anyone could answer, and each answer's id. */
const lottery = (o, pool) => pool.map((a) => [sha(`${o.id}-seed:${a.p.id}`), a]).sort(([a], [b]) => (a < b ? -1 : 1))[0][1];
const within = (minutes, choose) => (o, list, wins) => {
  const pool = list.filter((a) => a.done <= minutes);
  return pool.length ? { win: choose(o, pool, wins), at: minutes, pool } : { win: list[0], at: list[0].done, pool: [list[0]] };
};
const leastRecent = (o, pool, wins) => {
  const recent = (a) => (wins.get(a.p.id) ?? []).filter((day) => o.day - day < 30).length;
  const least = Math.min(...pool.map(recent));
  return lottery(o, pool.filter((a) => recent(a) === least));
};
const RULES = {
  'first to answer': (o, list) => ({ win: list[0], at: list[0].done, pool: [list[0]] }),
  'fair window, 5 min': within(5, lottery),
  'fair window, 10 min': within(10, lottery),
  'draw, 30 min': within(30, lottery),
  'draw, 2 hours': within(120, lottery),
  'rotation, 10 min': within(10, leastRecent),
};

function play({ people, posts, days }, rule, extra = 0) {
  const wins = new Map();
  const tally = Object.fromEntries(Object.keys(GROUPS).map((g) => [g, { won: 0, fair: 0 }]));
  const times = [];
  let [told, gone, late, refused, cheat] = [0, 0, 0, 0, 0];
  for (const o of posts) {
    const willing = o.told.filter((a) => a.wants && a.done < CLOSES);
    // One quick person who always answers: with one account, or with several opened fresh for each job.
    const quick = extra ? Array.from({ length: extra }, (_, i) => ({ p: { id: extra > 1 ? `x${i}:${o.id}` : 'x', group: 'fast phone', cheat: true }, seen: 2, done: 3 + i / 10, wants: true })) : [];
    const list = [...willing, ...quick].sort((a, b) => a.done - b.done);
    if (!list.length) continue;
    const { win, at, pool } = RULES[rule](o, list, wins);
    times.push(at);
    wins.set(win.p.id, [...(wins.get(win.p.id) ?? []), o.day]);
    cheat += !!win.p.cheat;
    tally[win.p.group].won++;
    for (const a of willing) tally[a.p.group].fair += 1 / willing.length;
    told += o.told.length;
    for (const a of o.told) {
      if (a === win) continue;
      if (a.seen >= at) gone++;
      else if (pool.includes(a)) refused++;
      else if (a.wants) late++;
    }
  }
  const each = (n) => n / people.length / days;
  const busiest = [...wins.values()].map((x) => x.length).sort((a, b) => b - a).slice(0, people.length / 10);
  return {
    ratio: Object.fromEntries(Object.entries(tally).map(([g, x]) => [g, x.won / x.fair])),
    minutes: times.sort((a, b) => a - b)[times.length >> 1],
    busiest: busiest.reduce((a, b) => a + b, 0) / times.length,
    told: each(told),
    gone: each(gone),
    late: each(late),
    refused: each(refused),
    cheat: cheat / times.length,
  };
}

const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
/** The same measure averaged over several towns, with the lowest and highest town beside it. */
const over = (runs, f) => {
  const all = runs.map(f);
  return { mean: mean(all), low: Math.min(...all), high: Math.max(...all) };
};

export function study({ seed = '7', runs = 10, days = 30, town = {} } = {}) {
  const worlds = Array.from({ length: runs }, (_, i) => townOf(`fairness:${seed}:${i}`, days, { ...TOWN, ...town }));
  const rules = Object.keys(RULES).map((rule) => {
    const played = worlds.map((w) => play(w, rule));
    return {
      rule,
      ratio: Object.fromEntries(Object.keys(GROUPS).map((g) => [g, over(played, (r) => r.ratio[g])])),
      ...Object.fromEntries(['minutes', 'busiest', 'told', 'gone', 'late', 'refused'].map((k) => [k, over(played, (r) => r[k])])),
      one: mean(worlds.map((w) => play(w, rule, 1).cheat)),
      five: mean(worlds.map((w) => play(w, rule, 5).cheat)),
    };
  });
  const everyone = mean(worlds.map((w) => w.posts.length / w.days));
  return { rules, spam: { everyone, asked: rules[0].told.mean, unasked: 1 - rules[0].told.mean / everyone } };
}

if (import.meta.main) {
  const { values: o } = parseArgs({ options: { seed: { type: 'string', default: '7' }, runs: { type: 'string', default: '10' }, days: { type: 'string', default: '30' }, json: { type: 'boolean', default: false } } });
  const base = { seed: o.seed, runs: Number(o.runs), days: Number(o.days) };
  const main = study(base);
  if (o.json) console.log(JSON.stringify({ seed: o.seed, GROUPS, TOWN, ...main }, null, 1));
  else {
    const n = (x, d = 2) => x.toFixed(d);
    const line = (cells) => console.log(cells.map((c, i) => (i ? String(c).padStart(17) : String(c).padEnd(21))).join(''));
    console.log(`Simulated. Seed ${o.seed}, ${base.runs} towns of ${TOWN.people} people, ${TOWN.posts} one-person jobs a day for ${base.days} days.`);
    console.log('Assumed, not measured (minutes):');
    line(['', 'part of town', 'alert late', 'time to act', 'no signal']);
    for (const [g, x] of Object.entries(GROUPS)) line([g, `${x.share * 100}%`, x.late, x.act, `${x.gone * 100}% for ${x.away}`]);
    console.log(`Everyone glances at the phone after a median ${TOWN.look} minutes and wants ${TOWN.wants * 100}% of the jobs that match.`);
    console.log('\nJobs won compared with an equal chance (1.00 is fair, lowest and highest town in brackets)');
    line(['', ...Object.keys(GROUPS)]);
    for (const r of main.rules) line([r.rule, ...Object.values(r.ratio).map((x) => `${n(x.mean)} (${n(x.low, 1)}-${n(x.high, 1)})`)]);
    console.log('\nThe same under other assumptions (slow phone / screen reader). The small town has 60 people and 5 jobs a day over 40 km.');
    const variants = [['half as slow', { speed: 0.5 }], ['twice as slow', { speed: 2 }], ['look in 3 min', { look: 3 }], ['look in 30 min', { look: 30 }], ['small town', { people: 60, posts: 5, side: 40_000 }]].map(([name, town]) => [name, study({ ...base, runs: Math.min(4, base.runs), town })]);
    line(['', ...variants.map(([name]) => name)]);
    for (const [i, r] of main.rules.entries()) line([r.rule, ...variants.map(([, v]) => `${n(v.rules[i].ratio['slow phone'].mean)} / ${n(v.rules[i].ratio['screen reader'].mean)}`)]);
    console.log('\nWhat each rule costs, and what one quick person who answers every job wins with one account or with five fresh ones each time');
    line(['', 'min to settle', 'busiest tenth', '1 account wins', '5 fresh win']);
    for (const r of main.rules) line([r.rule, n(r.minutes.mean, 1), `${n(r.busiest.mean * 100, 0)}%`, `${n(r.one * 100, 0)}%`, `${n(r.five * 100, 0)}%`]);
    console.log('\nAlerts for one person in one day');
    line(['', 'sent', 'gone on sight', 'lost the race', 'told no']);
    for (const r of main.rules) line([r.rule, ...['told', 'gone', 'late', 'refused'].map((k) => n(r[k].mean))]);
    console.log(`\nIf every job were announced to everyone: ${n(main.spam.everyone, 1)} a day each, ${n(main.spam.unasked * 100, 0)}% of them nothing they asked for. With saved searches: ${n(main.spam.asked, 1)} a day, none of that kind.`);
  }
}
