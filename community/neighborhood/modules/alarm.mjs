import { FEED, KINDS, coarse } from '../core/feed.mjs';
import { B, E, I, ID, L, O, Opt, S } from '../core/fields.mjs';
import { P, REQUIREMENTS, eligible } from '../core/identity.mjs';
import { meters, money } from '../core/shared.mjs';
import { DAY, MIN, id, need, stableOp } from '../core/util.mjs';

/**
 * PS-LOCAL-ALARM. Someone asks to be told about certain posts near them. When one with money already set aside
 * appears, every person who asked gets exactly one recorded decision: told, or not told and why.
 *
 * The promise is the record, not reach. Nobody pays to be told sooner, nobody is told twice about one post,
 * and a post that already filled is never announced.
 */
const BATCH = 200;
const KEEP = 45 * DAY;
const migrations = [
  {
    id: 'alarm-001',
    sql: `
CREATE TABLE alarm_searches(id TEXT PRIMARY KEY, who TEXT NOT NULL REFERENCES principals(id), name TEXT NOT NULL, place TEXT NOT NULL, lat REAL, lon REAL, reach TEXT NOT NULL CHECK(reach IN ('near','all','remote')), within INTEGER NOT NULL, remote INTEGER NOT NULL, kinds TEXT NOT NULL, min INTEGER NOT NULL CHECK(min>=0), asset TEXT NOT NULL, following INTEGER NOT NULL, since INTEGER, at INTEGER NOT NULL, removed_at INTEGER, CHECK(reach<>'near' OR (lat IS NOT NULL AND lon IS NOT NULL))) STRICT;
CREATE INDEX alarm_searches_who ON alarm_searches(who);
CREATE INDEX alarm_searches_on ON alarm_searches(who) WHERE since IS NOT NULL AND removed_at IS NULL;
CREATE TABLE alarm_settings(who TEXT PRIMARY KEY REFERENCES principals(id), quiet_from INTEGER NOT NULL CHECK(quiet_from BETWEEN 0 AND 1439), quiet_to INTEGER NOT NULL CHECK(quiet_to BETWEEN 0 AND 1439), tz TEXT NOT NULL, cap INTEGER NOT NULL CHECK(cap BETWEEN 1 AND 50)) STRICT;
CREATE TABLE alarm_runs(post TEXT PRIMARY KEY, run INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('running','held','done','filled','closed')), after TEXT NOT NULL, batches INTEGER NOT NULL, seen INTEGER NOT NULL, started_at INTEGER NOT NULL, done_at INTEGER) STRICT;
CREATE TABLE alarm_log(post TEXT NOT NULL REFERENCES alarm_runs(post), who TEXT NOT NULL REFERENCES principals(id), reason TEXT NOT NULL CHECK(reason IN ('told','quiet','cap','area','kind','pay','following','eligible','repeat','blocked','own','filled','closed')), state TEXT NOT NULL CHECK(state IN ('none','waiting','told','filled','closed','held')), search TEXT, also INTEGER NOT NULL DEFAULT 0, missing TEXT NOT NULL DEFAULT '[]', until INTEGER, day TEXT, nth INTEGER, cap INTEGER, notice INTEGER, at INTEGER NOT NULL, told_at INTEGER, PRIMARY KEY(post,who), CHECK((told_at IS NULL)=(nth IS NULL)), CHECK(nth IS NULL OR nth<=cap)) STRICT;
CREATE UNIQUE INDEX alarm_log_day ON alarm_log(who,day,nth) WHERE nth IS NOT NULL;
CREATE INDEX alarm_log_who ON alarm_log(who,at);
CREATE INDEX alarm_log_waiting ON alarm_log(who,until) WHERE state='waiting';
`,
  },
];
const DEFAULTS = { quiet_from: 21 * 60, quiet_to: 7 * 60, tz: 'America/New_York', cap: 10 };

/* Local time -------------------------------------------------------------------------------------------- */

const clocks = new Map();
/** The calendar day and the minute of the day where the person is. */
function localTime(at, tz) {
  if (!clocks.has(tz)) clocks.set(tz, new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
  const p = Object.fromEntries(clocks.get(tz).formatToParts(at).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
}
/** When quiet hours end, or null if it is not a quiet time. Checked again after a clock change moves the hour. */
function quietUntil(at, { quiet_from: from, quiet_to: to, tz }) {
  const { minute } = localTime(at, tz);
  const quiet = from < to ? minute >= from && minute < to : from > to && (minute >= from || minute < to);
  if (!quiet) return null;
  const end = Math.floor(at / MIN) * MIN + ((to - minute + 1440) % 1440) * MIN;
  const off = to - localTime(end, tz).minute;
  return Math.abs(off) <= 120 ? end + off * MIN : end;
}
const settingsOf = (db, who) => db.get('SELECT * FROM alarm_settings WHERE who=?', who) ?? { who, ...DEFAULTS };

/* Deciding ---------------------------------------------------------------------------------------------- */

/** How far one saved search gets with one post. The furthest search is the one worth explaining to the person. */
const ORDER = ['area', 'kind', 'pay', 'following', 'match'];
function fits(db, s, post) {
  const here = post.remote ? s.reach !== 'near' || s.remote : s.reach === 'all' || (s.reach === 'near' && meters(s, post) <= s.within);
  if (!here) return 'area';
  const kinds = JSON.parse(s.kinds);
  if (kinds.length && !kinds.includes(post.kind)) return 'kind';
  if (s.min && !(post.asset === s.asset && post.amount >= s.min)) return 'pay';
  if (s.following && !db.get('SELECT 1 FROM social_follows WHERE by=? AND who=?', s.who, post.by)) return 'following';
  return 'match';
}
const openNow = (post, now) => post.state === 'open' && post.expires_at > now && post.taken < post.slots;
/**
 * One person, one post, one answer. Cheap and private reasons come first, and limits on being told come last,
 * so a person is only ever told that a limit stopped something they would really have wanted.
 */
function decide(ctx, who, post) {
  const { db, now } = ctx;
  const no = (reason, more) => ({ reason, state: 'none', ...more });
  if (post.by === who || P.humans(db, post.by).includes(who)) return no('own');
  const found = db.all('SELECT * FROM alarm_searches WHERE who=? AND since IS NOT NULL AND removed_at IS NULL ORDER BY at', who).map((s) => ({ s, got: fits(db, s, post) }));
  const hits = found.filter((x) => x.got === 'match');
  if (!hits.length) return no(ORDER[Math.max(...found.map((x) => ORDER.indexOf(x.got)))]);
  const by = { search: hits[0].s.id, also: hits.length - 1 };
  if (!openNow(post, now)) return no(post.taken >= post.slots ? 'filled' : 'closed', by);
  if (ctx.hook('contact.blocked', who, post.by).some(Boolean)) return no('blocked', by);
  const { missing } = eligible(db, who, JSON.parse(post.needs), now);
  if (missing.length) return no('eligible', { ...by, missing: JSON.stringify(missing) });
  if (db.get("SELECT 1 FROM alarm_log l JOIN feed f ON f.ref=l.post WHERE l.who=? AND l.post<>? AND l.at>? AND l.state<>'none' AND f.by=? AND f.kind=? AND f.title=? COLLATE NOCASE", who, post.ref, now - DAY, post.by, post.kind, post.title)) return no('repeat', by);
  const set = settingsOf(db, who);
  const until = quietUntil(now, set);
  if (until) return { reason: 'quiet', state: 'waiting', until, ...by };
  const { day } = localTime(now, set.tz);
  const nth = (db.val('SELECT MAX(nth) FROM alarm_log WHERE who=? AND day=?', who, day) ?? 0) + 1;
  return nth > set.cap ? no('cap', by) : { reason: 'told', state: 'told', day, nth, cap: set.cap, told_at: now, ...by };
}
const headline = (post, lang) => `${post.title}${post.amount ? `. ${money(post.amount, post.asset, lang)}` : ''}${post.area ? ` · ${post.area}` : ''}`;
const words = {
  told: (p) => [`New: ${headline(p, 'en')}`, `Nuevo: ${headline(p, 'es')}`],
  filled: (p) => [`Filled: ${p.title}. Nothing to do.`, `Ya se llenó: ${p.title}. No tienes que hacer nada.`],
  closed: (p) => [`Closed: ${p.title}. Nothing to do.`, `Ya cerró: ${p.title}. No tienes que hacer nada.`],
  night: (list) => [`${list.length} posts matched during your quiet hours. The newest: ${headline(list.at(-1), 'en')}`, `${list.length} publicaciones coincidieron durante tus horas de silencio. La más nueva: ${headline(list.at(-1), 'es')}`],
  over: () => ['The posts that matched during your quiet hours are taken. Nothing to do.', 'Las publicaciones que coincidieron durante tus horas de silencio ya se tomaron. No tienes que hacer nada.'],
  held: (p) => [`A person is checking this post: ${p.title}.`, `Una persona está revisando esta publicación: ${p.title}.`],
};
function notify(ctx, who, ref, [en, es]) {
  ctx.notify(who, ref, 'alert', en, es);
  return ctx.db.val('SELECT last_insert_rowid()');
}
function record(ctx, post, who, d) {
  const row = { search: null, also: 0, missing: '[]', until: null, day: null, nth: null, cap: null, notice: null, told_at: null, ...d };
  ctx.db.run(
    'INSERT INTO alarm_log(post,who,reason,state,search,also,missing,until,day,nth,cap,notice,at,told_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(post,who) DO UPDATE SET reason=excluded.reason,state=excluded.state,search=excluded.search,also=excluded.also,missing=excluded.missing,until=excluded.until,day=excluded.day,nth=excluded.nth,cap=excluded.cap,notice=excluded.notice,told_at=excluded.told_at',
    post.ref, who, row.reason, row.state, row.search, row.also, row.missing, row.until, row.day, row.nth, row.cap, row.notice, ctx.now, row.told_at
  );
}

/* Telling people ---------------------------------------------------------------------------------------- */

const enqueue = (ctx, r) => ctx.enqueue('alarm.fan', `alarm:${r.post}:${r.run}:${r.batches}`, { post: r.post, run: r.run, step: r.batches });
/** One batch in one transaction: its decisions, its notices and the order for the next batch land together or not at all. */
function fan(ctx, { post: ref, run, step }) {
  const { db } = ctx;
  const r = db.get('SELECT * FROM alarm_runs WHERE post=?', ref);
  if (!r || r.run !== run || r.batches !== step || r.state !== 'running') return { skipped: true };
  const post = FEED.get(db, ref);
  if (ctx.hook('post.held', ref).some(Boolean)) {
    db.run("UPDATE alarm_runs SET state='held' WHERE post=?", ref);
    return { held: true };
  }
  const size = ctx.engine.config.alarmBatch ?? BATCH;
  const people = db.all('SELECT DISTINCT who FROM alarm_searches WHERE since IS NOT NULL AND since<=? AND removed_at IS NULL AND who>? ORDER BY who LIMIT ?', r.started_at, r.after, size).map((x) => x.who);
  let seen = 0;
  for (const who of people) {
    const was = db.get('SELECT reason FROM alarm_log WHERE post=? AND who=?', ref, who);
    if (was && was.reason !== 'filled') continue;
    const d = decide(ctx, who, post);
    if (d.state === 'told') d.notice = notify(ctx, who, ref, words.told(post));
    if (d.state === 'waiting') ctx.enqueue('alarm.wake', `alarm.wake:${who}:${d.until}`, { who, until: d.until }, d.until);
    record(ctx, post, who, d);
    seen += was ? 0 : 1;
  }
  const done = people.length < size;
  db.run('UPDATE alarm_runs SET after=?,batches=batches+1,seen=seen+?,state=?,done_at=? WHERE post=?', people.at(-1) ?? r.after, seen, done ? 'done' : 'running', done ? ctx.now : null, ref);
  if (!done) enqueue(ctx, { ...r, batches: r.batches + 1 });
  ctx.touch(...P.humans(db, post.by));
  ctx.emit({ post: ref, batch: step, decided: people.length });
  return { decided: people.length };
}
/** Quiet hours ended. Everything that waited is looked at again as it is now, and arrives as one notice. */
function wake(ctx, { who, until }) {
  const { db } = ctx;
  const told = [];
  for (const { post: ref } of db.all("SELECT post FROM alarm_log WHERE who=? AND state='waiting' AND until<=? ORDER BY at,rowid", who, until)) {
    const post = FEED.get(db, ref);
    const d = decide(ctx, who, post);
    if (d.state === 'waiting') ctx.enqueue('alarm.wake', `alarm.wake:${who}:${d.until}`, { who, until: d.until }, d.until);
    record(ctx, post, who, d);
    if (d.state === 'told') told.push(post);
  }
  if (!told.length) return { told: 0 };
  const notice = notify(ctx, who, told.length === 1 ? told[0].ref : 'alerts', told.length === 1 ? words.told(told[0]) : words.night(told));
  for (const post of told) db.run('UPDATE alarm_log SET notice=? WHERE post=? AND who=?', notice, post.ref, who);
  return { told: told.length };
}
/** Change what an alert says once the post is no longer what it announced. Notices already read are history and stay. */
function restate(ctx, ref, from, to) {
  const post = FEED.get(ctx.db, ref);
  const [en, es] = words[to](post);
  ctx.db.run(`UPDATE notices SET en=?,es=? WHERE read_at IS NULL AND ref=? AND id IN (SELECT notice FROM alarm_log WHERE post=? AND state IN (${from.map((s) => `'${s}'`).join(',')}))`, en, es, ref, ref);
  ctx.db.run(`UPDATE alarm_log SET state=? WHERE post=? AND state IN (${from.map((s) => `'${s}'`).join(',')})`, to, ref);
  // One notice can stand for a whole night of posts. It keeps counting only those still open.
  for (const { id } of ctx.db.all("SELECT id FROM notices WHERE read_at IS NULL AND ref='alerts' AND id IN (SELECT notice FROM alarm_log WHERE post=?)", ref)) {
    const left = ctx.db.all("SELECT post FROM alarm_log WHERE notice=? AND state='told' ORDER BY at,rowid", id).map((l) => FEED.get(ctx.db, l.post));
    const [now, ahora] = left.length > 1 ? words.night(left) : left.length ? words.told(left[0]) : words.over();
    ctx.db.run('UPDATE notices SET en=?,es=? WHERE id=?', now, ahora, id);
  }
}
function end(ctx, ref, state) {
  ctx.db.run('UPDATE alarm_runs SET state=?,done_at=COALESCE(done_at,?) WHERE post=?', state, ctx.now, ref);
  restate(ctx, ref, ['told', 'held', ...(state === 'closed' ? ['filled'] : [])], state);
  ctx.db.run("UPDATE alarm_log SET state='none',reason=? WHERE post=? AND state='waiting'", state, ref);
}
/** Go on from a given person. Anyone already told is skipped, so nobody hears about one post twice. */
function resume(ctx, r, after) {
  ctx.db.run("UPDATE alarm_runs SET run=run+1,batches=0,state='running',after=?,done_at=NULL WHERE post=?", after, r.post);
  enqueue(ctx, { post: r.post, run: r.run + 1, batches: 0 });
}

const SEARCH = {
  search: Opt(ID),
  name: S(1, 40),
  place: Opt(S(0, 60), ''),
  at: Opt(O({ lat: I(-90_000_000, 90_000_000), lon: I(-180_000_000, 180_000_000) })),
  reach: Opt(E('near', 'all', 'remote'), 'near'),
  within: Opt(I(500, 1_000_000), 5000),
  remote: Opt(B, false),
  kinds: Opt(L(E(...KINDS), KINDS.length), []),
  min: Opt(I(0, 100_000_000_00), 0),
  asset: Opt(E('USD', 'COP'), 'USD'),
  following: Opt(B, false),
  on: Opt(B, true),
};
const mine = (ctx, ref) => ctx.db.get('SELECT * FROM alarm_searches WHERE id=? AND who=? AND removed_at IS NULL', ref, ctx.person) ?? ctx.fail('NOT_FOUND', 'That saved search was not found.', 'No se encontró esa búsqueda guardada.', { status: 404 });
const validZone = (tz) => {
  try {
    return !!new Intl.DateTimeFormat('en', { timeZone: tz });
  } catch {
    return false;
  }
};

/** Posting the same thing from several places must not reveal where one particular person is looking for work. */
const enough = (n) => (n < 5 ? null : n);

/** Plain reasons, in the second person. A block by the other side is never described as one. */
const WHY = {
  told: ['It matched what you asked for, so you were told.', 'Coincidió con lo que pediste, así que te avisamos.'],
  quiet: ['It matched, and it is waiting for your quiet hours to end.', 'Coincidió y espera a que terminen tus horas de silencio.'],
  cap: ['It matched, but you had already reached your limit of alerts for that day.', 'Coincidió, pero ya habías llegado a tu límite de avisos de ese día.'],
  area: ['It is outside the area you chose.', 'Está fuera de la zona que elegiste.'],
  kind: ['It is not one of the kinds you asked for.', 'No es de los tipos que pediste.'],
  pay: ['It pays less than the minimum you set.', 'Paga menos que el mínimo que pusiste.'],
  following: ['You asked only for posts by people you follow.', 'Pediste solo publicaciones de personas que sigues.'],
  repeat: ['You were already told about the same thing from the same person that day.', 'Ya te habíamos avisado de lo mismo, de la misma persona, ese día.'],
  blocked: ['You blocked the person who posted it.', 'Bloqueaste a quien la publicó.'],
  unlisted: ['It is not listed right now.', 'No está en la lista en este momento.'],
  own: ['It is your own post.', 'Es tu propia publicación.'],
  filled: ['It filled before we could tell you, so you were not interrupted.', 'Se llenó antes de poder avisarte, así que no te interrumpimos.'],
  closed: ['It closed before we could tell you, so you were not interrupted.', 'Cerró antes de poder avisarte, así que no te interrumpimos.'],
};
const NOT_ASKED = { none: ['You have no alerts turned on.', 'No tienes avisos activados.'], late: ['You turned your alerts on after this was posted.', 'Activaste tus avisos después de esta publicación.'], soon: ['Alerts for this post are still going out.', 'Los avisos de esta publicación aún se están enviando.'], unpaid: ['Alerts are only sent when the money is already set aside.', 'Solo se envían avisos cuando el dinero ya está apartado.'] };
/** The log says who was kept apart. The person who was blocked is never told so, in words or in the raw answer. */
const tellable = (ctx, row) => (row.reason === 'blocked' && !ctx.db.get('SELECT 1 FROM social_blocks b JOIN feed f ON f.by=b.who WHERE b.by=? AND f.ref=?', row.who, row.post) ? 'unlisted' : row.reason);
function explain(ctx, row) {
  if (row.reason === 'eligible') {
    const list = JSON.parse(row.missing);
    return { en: `It asks for something you have not confirmed: ${list.map((k) => REQUIREMENTS[k].en).join('; ')}.`, es: `Pide algo que no has confirmado: ${list.map((k) => REQUIREMENTS[k].es).join('; ')}.` };
  }
  const [en, es] = WHY[tellable(ctx, row)];
  return { en, es };
}

export default {
  name: 'alarm',
  migrations,
  consumers: {
    async 'alarm.fan'(engine, job) {
      engine.system('alarm.fan', stableOp('alarm.fan', job.post, job.run, job.step), (ctx) => fan(ctx, job));
    },
    async 'alarm.wake'(engine, job) {
      engine.system('alarm.wake', stableOp('alarm.wake', job.who, job.until), (ctx) => wake(ctx, job));
    },
  },
  hooks: {
    /** Work that promises money is announced only once that money is set aside. Things for sale or free promise none. */
    'feed.published'(ctx, post) {
      const promises = post.amount > 0 && post.econ && JSON.parse(post.econ).payer === post.by;
      if (promises && !post.funded) return;
      ctx.db.run("INSERT INTO alarm_runs(post,run,state,after,batches,seen,started_at) VALUES(?,1,'running','',0,0,?)", post.ref, ctx.now);
      enqueue(ctx, { post: post.ref, run: 1, batches: 0 });
    },
    'feed.changed'(ctx, ref, patch) {
      const r = patch.state && ctx.db.get('SELECT * FROM alarm_runs WHERE post=?', ref);
      if (!r || r.state === patch.state) return;
      if (patch.state !== 'open') end(ctx, ref, patch.state);
      else if (r.state === 'filled') {
        restate(ctx, ref, ['filled'], 'told');
        resume(ctx, r, '');
      }
    },
    'post.limited'(ctx, ref) {
      if (!ctx.db.run("UPDATE alarm_runs SET state='held' WHERE post=? AND state IN ('running','done')", ref).changes) return;
      restate(ctx, ref, ['told'], 'held');
    },
    'post.released'(ctx, ref) {
      const r = ctx.db.get("SELECT * FROM alarm_runs WHERE post=? AND state='held'", ref);
      if (!r) return;
      restate(ctx, ref, ['held'], 'told');
      if (r.done_at) ctx.db.run("UPDATE alarm_runs SET state='done' WHERE post=?", ref);
      else resume(ctx, r, r.after);
    },
    'me.export': (ctx, who) => ({
      savedSearches: ctx.db.all('SELECT * FROM alarm_searches WHERE who=? AND removed_at IS NULL', who),
      alertSettings: settingsOf(ctx.db, who),
      alerts: ctx.db.all("SELECT post,reason,state,at,told_at FROM alarm_log WHERE who=? AND reason<>'blocked' ORDER BY at", who),
    }),
  },
  commands: {
    'alert.save': {
      scope: 'social',
      fields: { ...SEARCH, tz: Opt(S(1, 60)) },
      run(ctx, f) {
        const { db, person: who } = ctx;
        const was = f.search && mine(ctx, f.search);
        need(f.reach !== 'near' || f.at, 'INPUT', 'Choose a place, or widen the search to everywhere.', 'Elige un lugar o amplía la búsqueda a todas partes.', { status: 400 });
        need(was || db.val('SELECT COUNT(*) FROM alarm_searches WHERE who=? AND removed_at IS NULL', who) < 10, 'LIMIT', 'You can keep ten saved searches. Remove one first.', 'Puedes guardar diez búsquedas. Quita una primero.');
        const search = was?.id ?? id('sv');
        const at = f.reach === 'near' ? { lat: coarse(f.at.lat / 1e6), lon: coarse(f.at.lon / 1e6) } : { lat: null, lon: null };
        const since = f.on ? (was?.since ?? ctx.now) : null;
        db.run(
          'INSERT INTO alarm_searches(id,who,name,place,lat,lon,reach,within,remote,kinds,min,asset,following,since,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,place=excluded.place,lat=excluded.lat,lon=excluded.lon,reach=excluded.reach,within=excluded.within,remote=excluded.remote,kinds=excluded.kinds,min=excluded.min,asset=excluded.asset,following=excluded.following,since=excluded.since',
          search, who, f.name, f.place, at.lat, at.lon, f.reach, f.within, f.remote ? 1 : 0, JSON.stringify([...new Set(f.kinds)].sort()), f.min, f.asset, f.following ? 1 : 0, since, ctx.now
        );
        if (f.tz && validZone(f.tz)) db.run('INSERT INTO alarm_settings VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING', who, DEFAULTS.quiet_from, DEFAULTS.quiet_to, f.tz, DEFAULTS.cap);
        return { search, on: f.on };
      },
    },
    'alert.drop': {
      scope: 'exit',
      safe: true,
      fields: { search: ID },
      run(ctx, f) {
        ctx.db.run('UPDATE alarm_searches SET removed_at=?,since=NULL WHERE id=?', ctx.now, mine(ctx, f.search).id);
        return {};
      },
    },
    /** Minutes after midnight where the person is. The same start and end means no quiet hours. */
    'alert.settings': {
      scope: 'social',
      fields: { quietFrom: I(0, 1439), quietTo: I(0, 1439), tz: S(1, 60), cap: I(1, 50) },
      run(ctx, f) {
        need(validZone(f.tz), 'INPUT', 'That time zone is not known.', 'Esa zona horaria no se conoce.', { status: 400 });
        ctx.db.run('INSERT INTO alarm_settings VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET quiet_from=excluded.quiet_from,quiet_to=excluded.quiet_to,tz=excluded.tz,cap=excluded.cap', ctx.person, f.quietFrom, f.quietTo, f.tz, f.cap);
        return {};
      },
    },
  },
  views: {
    alerts: {
      run(ctx) {
        const { db, person: who } = ctx;
        const set = settingsOf(db, who);
        const { day } = localTime(ctx.now, set.tz);
        const near = "('told','quiet','cap','eligible','repeat','filled','closed')";
        const log = db.all(`SELECT * FROM alarm_log WHERE who=? AND reason IN ${near} ORDER BY at DESC,rowid DESC LIMIT 60`, who);
        const asked = log.flatMap((l) => JSON.parse(l.missing));
        return {
          now: ctx.now,
          searches: db.all('SELECT * FROM alarm_searches WHERE who=? AND removed_at IS NULL ORDER BY at', who).map((s) => ({ id: s.id, name: s.name, place: s.place, at: s.lat === null ? null : { lat: Math.round(s.lat * 1e6), lon: Math.round(s.lon * 1e6) }, reach: s.reach, within: s.within, remote: !!s.remote, kinds: JSON.parse(s.kinds), min: s.min, asset: s.asset, following: !!s.following, on: s.since !== null })),
          settings: { quietFrom: set.quiet_from, quietTo: set.quiet_to, tz: set.tz, cap: set.cap },
          quietUntil: quietUntil(ctx.now, set),
          today: db.val('SELECT COUNT(*) FROM alarm_log WHERE who=? AND day=? AND nth IS NOT NULL', who, day),
          log: log.map((l) => ({ ref: l.post, reason: l.reason, state: l.state, at: l.at, until: l.until, also: l.also, why: explain(ctx, l), post: FEED.row(ctx, FEED.get(db, l.post)) })),
          /** Things only this person can say yes to, that kept posts from them and still would. */
          asks: Object.keys(REQUIREMENTS)
            .filter((k) => REQUIREMENTS[k].self && asked.includes(k) && eligible(db, who, [k], ctx.now).missing.length)
            .map((key) => ({ key, en: REQUIREMENTS[key].en, es: REQUIREMENTS[key].es, posts: asked.filter((k) => k === key).length })),
          skipped: Object.fromEntries(db.all("SELECT reason,COUNT(*) AS n FROM alarm_log WHERE who=? AND reason IN ('area','kind','pay','following') AND at>? GROUP BY reason", who, ctx.now - 7 * DAY).map((r) => [r.reason, r.n])),
        };
      },
    },
    /** Why this one person was or was not told about this one post. */
    'alert.why': {
      fields: { ref: S(3, 64) },
      run(ctx, f) {
        const post = FEED.get(ctx.db, f.ref);
        need(post, 'NOT_FOUND', 'That post is gone.', 'Esa publicación ya no está.', { status: 404 });
        const row = ctx.db.get('SELECT * FROM alarm_log WHERE post=? AND who=?', f.ref, ctx.person);
        if (row) return { reason: tellable(ctx, row), state: row.state, until: row.until, also: row.also, missing: JSON.parse(row.missing), why: explain(ctx, row) };
        const r = ctx.db.get('SELECT * FROM alarm_runs WHERE post=?', f.ref);
        const since = ctx.db.val('SELECT MIN(since) FROM alarm_searches WHERE who=? AND removed_at IS NULL', ctx.person);
        const key = since === null ? 'none' : !r ? 'unpaid' : since > r.started_at ? 'late' : 'soon';
        return { reason: key, state: 'none', until: null, also: 0, missing: [], why: { en: NOT_ASKED[key][0], es: NOT_ASKED[key][1] } };
      },
    },
    /** For the person who posted: how many, never who. Private reasons are folded into one number, and fewer than five is only ever said as that. */
    'alert.reach': {
      fields: { ref: S(3, 64) },
      run(ctx, f) {
        const { db } = ctx;
        const post = FEED.get(db, f.ref);
        need(post?.by === ctx.actor, 'NOT_FOUND', 'That is not one of your posts.', 'Esa no es una de tus publicaciones.', { status: 404 });
        const r = db.get('SELECT * FROM alarm_runs WHERE post=?', f.ref);
        if (!r) return { sent: false };
        const n = (sql) => enough(db.val(`SELECT COUNT(*) FROM alarm_log WHERE post=? AND ${sql}`, f.ref));
        return { sent: true, state: r.state, asked: enough(r.seen), told: n('told_at IS NOT NULL'), waiting: n("state='waiting'"), tooFar: n("reason='area'"), notAsked: n("reason IN ('kind','pay','following')"), other: n("told_at IS NULL AND state<>'waiting' AND reason NOT IN ('area','kind','pay','following')"), startedAt: r.started_at, doneAt: r.done_at };
      },
    },
  },
  pulses: [
    /** Old decisions about posts that ended are nobody's business any more. */
    (engine) => {
      const old = engine.db.all("SELECT r.post FROM alarm_runs r JOIN feed f ON f.ref=r.post WHERE r.started_at<? AND f.state<>'open' LIMIT 50", engine.now() - KEEP);
      for (const { post } of old)
        engine.db.tx(() => {
          engine.db.run('DELETE FROM alarm_log WHERE post=?', post);
          engine.db.run('DELETE FROM alarm_runs WHERE post=?', post);
        });
    },
  ],
  audits: [
    (db) => [
      ...db.all('SELECT post FROM alarm_runs r WHERE seen<>(SELECT COUNT(*) FROM alarm_log WHERE post=r.post)').map((r) => ({ check: 'alert-count', ...r })),
      ...db.all('SELECT l.post,l.who FROM alarm_log l LEFT JOIN notices n ON n.id=l.notice AND n."to"=l.who WHERE l.told_at IS NOT NULL AND n.id IS NULL').map((r) => ({ check: 'told-without-notice', ...r })),
      ...db.all(`SELECT "to" AS who,ref,COUNT(*) AS n FROM notices WHERE kind='alert' AND ref<>'alerts' GROUP BY "to",ref HAVING COUNT(*)>1`).map((r) => ({ check: 'told-twice', ...r })),
      ...db.all("SELECT l.post,l.who FROM alarm_log l JOIN feed f ON f.ref=l.post WHERE l.state IN ('told','waiting') AND f.state<>'open' AND f.closed_at IS NULL AND f.taken>=f.slots").map((r) => ({ check: 'alert-for-a-filled-post', ...r })),
      ...db.all("SELECT l.post,l.who FROM alarm_log l WHERE l.state='waiting' AND NOT EXISTS(SELECT 1 FROM outbox o WHERE o.key='alarm.wake:'||l.who||':'||l.until AND o.state<>'dead')").map((r) => ({ check: 'waiting-forever', ...r })),
    ],
  ],
  capabilities: [{ id: 'local-alarm', version: 1, en: 'Tell people nearby about funded work, once, with a reason for every decision', es: 'Avisar a personas cercanas sobre trabajo con dinero apartado, una sola vez y con un motivo por cada decisión', status: 'tested', command: 'alert.save', gate: 'a push or text provider with opt-in consent and measured delivery outside the app', proof: 'test/accept/ps-local-alarm.test.mjs' }],
};
