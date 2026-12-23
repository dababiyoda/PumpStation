import { DatabaseSync } from 'node:sqlite';
import { sha } from './util.mjs';

export function open(path = ':memory:') {
  const db = new DatabaseSync(path, { timeout: 8000 });
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;');
  db.exec('CREATE TABLE IF NOT EXISTS migrations(id TEXT PRIMARY KEY, digest TEXT NOT NULL, at INTEGER NOT NULL) STRICT');
  const cache = new Map();
  const st = (sql) => {
    let s = cache.get(sql);
    if (!s) cache.set(sql, (s = db.prepare(sql)));
    return s;
  };
  let depth = 0;
  const api = {
    raw: db,
    path,
    get: (sql, ...a) => st(sql).get(...a),
    all: (sql, ...a) => st(sql).all(...a),
    run: (sql, ...a) => st(sql).run(...a),
    val: (sql, ...a) => {
      const r = st(sql).get(...a);
      return r === undefined ? undefined : Object.values(r)[0];
    },
    /** Every write takes the single writer lock before it reads, so a decision never uses a stale read. */
    tx(fn) {
      if (depth) return fn();
      db.exec('BEGIN IMMEDIATE');
      depth++;
      try {
        const out = fn();
        db.exec('COMMIT');
        return out;
      } catch (e) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw e;
      } finally {
        depth--;
      }
    },
    /** Read-only work sees one consistent snapshot. */
    snap(fn) {
      if (depth) return fn();
      db.exec('BEGIN');
      depth++;
      try {
        return fn();
      } finally {
        depth--;
        if (db.isTransaction) db.exec('ROLLBACK');
      }
    },
    migrate(list, at) {
      api.tx(() => {
        for (const m of list) {
          const d = sha(m.sql);
          const was = api.val('SELECT digest FROM migrations WHERE id=?', m.id);
          if (was === d) continue;
          if (was) throw new Error(`migration ${m.id} was edited after it was applied`);
          db.exec(m.sql);
          api.run('INSERT INTO migrations VALUES(?,?,?)', m.id, d, at);
        }
      });
    },
    close: () => {
      cache.clear();
      db.close();
    },
  };
  return api;
}
