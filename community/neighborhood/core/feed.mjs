import { ASSET, B, E, I, L, LANG, O, Opt, S } from './fields.mjs';
import { P } from './identity.mjs';
import { meters } from './shared.mjs';
import { need } from './util.mjs';

/**
 * The latest eligible activity near you, newest first. No paid placement and no engagement ranking exist
 * in this schema, so none can be switched on quietly.
 *
 * "All activity involves money in it" is enforced here: an item that offers money must name who pays, who
 * benefits, the value, where the money comes from, the agreement, the proof, the deadline and the remedy,
 * and `funded` is true only while a real hold backs it.
 */
export const KINDS = ['job', 'shift', 'bounty', 'errand', 'service', 'sale', 'rental', 'event', 'game', 'group', 'project', 'question', 'lesson', 'machine'];
export const migrations = [
  {
    id: 'feed-001',
    sql: `
CREATE TABLE feed(seq INTEGER PRIMARY KEY, ref TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, by TEXT NOT NULL REFERENCES principals(id), title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL, other TEXT, asset TEXT, amount INTEGER, econ TEXT, funded INTEGER NOT NULL DEFAULT 0, machine INTEGER NOT NULL DEFAULT 0, lat REAL, lon REAL, area TEXT NOT NULL DEFAULT '', remote INTEGER NOT NULL DEFAULT 0, needs TEXT NOT NULL DEFAULT '[]', langs TEXT NOT NULL DEFAULT '[]', access TEXT NOT NULL DEFAULT '', starts_at INTEGER, expires_at INTEGER NOT NULL, slots INTEGER NOT NULL DEFAULT 1, taken INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL CHECK(state IN ('open','filled','closed')), at INTEGER NOT NULL, closed_at INTEGER) STRICT;
CREATE INDEX feed_open ON feed(state,seq);
CREATE INDEX feed_where ON feed(state,lat,lon);
CREATE INDEX feed_by ON feed(by);
`,
  },
];
const ECON = ['payer', 'beneficiary', 'value', 'source', 'agreement', 'proof', 'deadline', 'remedy'];
/** Public positions are rounded to about a kilometer. The exact place is shared only after both sides agree. */
export const coarse = (x) => Math.round(x * 100) / 100;

export const FEED = {
  publish(ctx, f) {
    const paid = f.amount > 0;
    if (paid) need(f.econ && ECON.every((k) => f.econ[k] !== undefined && f.econ[k] !== ''), 'ECON', 'Every paid post must say who pays, who benefits, the value, the money source, the agreement, the proof, the deadline and the remedy.', 'Toda publicación con dinero debe decir quién paga, quién se beneficia, el valor, el origen del dinero, el acuerdo, la prueba, el plazo y el recurso.', { status: 500 });
    need(f.remote || (Number.isFinite(f.lat) && Number.isFinite(f.lon)), 'INPUT', 'Choose an area, or mark it as remote.', 'Elige una zona o márcalo como remoto.', { status: 400 });
    const seq = Number(
      ctx.db.run(
        "INSERT INTO feed(ref,kind,by,title,body,lang,other,asset,amount,econ,funded,machine,lat,lon,area,remote,needs,langs,access,starts_at,expires_at,slots,state,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'open',?)",
        f.ref, f.kind, f.by, f.title, f.body ?? '', f.lang ?? 'en', f.other ? JSON.stringify(f.other) : null, f.asset ?? null, f.amount ?? null, f.econ ? JSON.stringify(f.econ) : null, f.funded ? 1 : 0, f.machine ? 1 : 0,
        f.remote ? null : coarse(f.lat), f.remote ? null : coarse(f.lon), f.area ?? '', f.remote ? 1 : 0, JSON.stringify(f.needs ?? []), JSON.stringify(f.langs ?? []), f.access ?? '', f.startsAt ?? null, f.expiresAt, f.slots ?? 1, ctx.now
      ).lastInsertRowid
    );
    ctx.touch('*');
    ctx.hook('feed.published', FEED.get(ctx.db, f.ref));
    return seq;
  },
  get: (db, ref) => db.get('SELECT * FROM feed WHERE ref=?', ref),
  update(ctx, ref, patch) {
    const keys = Object.keys(patch);
    ctx.db.run(`UPDATE feed SET ${keys.map((k) => k + '=?').join(',')} WHERE ref=?`, ...keys.map((k) => patch[k]), ref);
    ctx.touch('*');
    ctx.hook('feed.changed', ref, patch);
  },
  close: (ctx, ref, state = 'closed') => FEED.update(ctx, ref, { state, closed_at: ctx.now, ...(state === 'closed' && { funded: 0 }) }),
  row(ctx, r, at) {
    return {
      ...r,
      other: r.other && JSON.parse(r.other),
      econ: r.econ && JSON.parse(r.econ),
      needs: JSON.parse(r.needs),
      langs: JSON.parse(r.langs),
      funded: !!r.funded,
      remote: !!r.remote,
      machine: !!r.machine,
      byCard: P.card(ctx.db, r.by),
      meters: at && r.lat !== null ? Math.round(meters(at, r)) : null,
      left: r.slots - r.taken,
    };
  },
};
export const NEAR = {
  /** Microdegrees, because the contract carries integers only. Used for this request and not stored. */
  at: Opt(O({ lat: I(-90_000_000, 90_000_000), lon: I(-180_000_000, 180_000_000) })),
  within: Opt(I(100, 20_100_000)),
  where: Opt(E('near', 'remote', 'all'), 'all'),
  kinds: Opt(L(E(...KINDS), KINDS.length)),
  speaks: Opt(LANG),
  asset: Opt(ASSET),
  min: Opt(I(0)),
  funded: Opt(B, false),
  people: Opt(B, false),
  q: Opt(S(0, 60), ''),
};
export function query(ctx, f, { limit, before, states = ['open'] }) {
  const at = f.at && { lat: f.at.lat / 1e6, lon: f.at.lon / 1e6 };
  const where = [`state IN (${states.map((s) => `'${s}'`).join(',')})`, 'expires_at>?'];
  const args = [ctx.now];
  const and = (sql, ...a) => (where.push(sql), args.push(...a));
  if (before) and('seq<?', before);
  if (f.where === 'remote') and('remote=1');
  if (f.where === 'near') and('remote=0');
  if (f.kinds?.length) and(`kind IN (${f.kinds.map(() => '?').join(',')})`, ...f.kinds);
  if (f.asset) and('asset=?', f.asset);
  if (f.min) and('amount>=?', f.min);
  if (f.funded) and('funded=1');
  if (f.people) and('machine=0');
  if (f.speaks) and("(langs='[]' OR langs LIKE ?)", `%"${f.speaks}"%`);
  if (f.q) and("(title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\' OR COALESCE(other,'') LIKE ? ESCAPE '\\')", ...Array(3).fill('%' + f.q.replace(/[\\%_]/g, '\\$&') + '%'));
  if (at && f.within && f.within < 20_000_000 && f.where !== 'remote') {
    const dLat = f.within / 111_000 + 0.01;
    const dLon = f.within / (111_000 * Math.max(0.05, Math.cos((at.lat * Math.PI) / 180))) + 0.01;
    and(`(${f.where === 'all' ? 'remote=1 OR ' : ''}(lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?))`, at.lat - dLat, at.lat + dLat, at.lon - dLon, at.lon + dLon);
  }
  const out = [];
  const hidden = { count: 0, reasons: {} };
  for (const r of ctx.db.raw.prepare(`SELECT * FROM feed WHERE ${where.join(' AND ')} ORDER BY seq DESC`).iterate(...args)) {
    const x = FEED.row(ctx, r, at);
    if (at && f.within && x.meters !== null && x.meters > f.within) continue;
    const why = ctx.hook('feed.hide', x).find(Boolean);
    if (why) {
      hidden.count++;
      hidden.reasons[why] = (hidden.reasons[why] ?? 0) + 1;
      continue;
    }
    out.push(x);
    if (out.length > limit) break;
  }
  return { list: out.slice(0, limit), next: out.length > limit ? out[limit - 1].seq : null, hidden };
}

export default {
  name: 'feed',
  migrations,
  views: {
    /** Anyone can look before giving any information. */
    feed: {
      who: 'anyone',
      agents: true,
      fields: { ...NEAR, before: Opt(I(1)), limit: Opt(I(1, 60), 30) },
      run: (ctx, f) => ({ now: ctx.now, ...query(ctx, f, f) }),
    },
    'feed.item': {
      who: 'anyone',
      agents: true,
      fields: { ref: S(3, 64) },
      run(ctx, f) {
        const r = FEED.get(ctx.db, f.ref);
        need(r, 'NOT_FOUND', 'That post is gone.', 'Esa publicación ya no está.', { status: 404 });
        return FEED.row(ctx, r);
      },
    },
  },
  /** Expired posts stop being offered at read time; this only tidies their stored state. */
  pulses: [
    (engine) => {
      const late = engine.db.all("SELECT ref FROM feed WHERE state='open' AND expires_at<=? AND ref NOT IN (SELECT ref FROM timers) LIMIT 200", engine.now());
      for (const { ref } of late) engine.db.tx(() => engine.db.run("UPDATE feed SET state='closed',closed_at=? WHERE ref=?", engine.now(), ref));
    },
  ],
  audits: [
    (db) => db.all("SELECT ref FROM feed WHERE funded=1 AND state='open' AND amount>0 AND NOT EXISTS(SELECT 1 FROM holds h JOIN accounts a ON a.owner=h.payer AND a.bucket='hold' AND a.ref=h.source WHERE h.source=feed.ref AND a.balance>=feed.amount)").map((r) => ({ check: 'funded-without-hold', ...r })),
  ],
};
