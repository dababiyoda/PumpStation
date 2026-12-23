import { createHash, createPublicKey, sign, verify } from 'node:crypto';
import { canon, sha } from './util.mjs';

/**
 * What happened, in order, signed. Each record commits to the one before it, so removing, editing or
 * reordering history breaks every later hash. Records carry pseudonymous ids and operation names, not
 * free text, addresses or messages. The log is private to the operator and is never published.
 */
export const migrations = [
  {
    id: 'log-001',
    sql: `
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE log(seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, op TEXT NOT NULL, name TEXT NOT NULL, actor TEXT NOT NULL, person TEXT NOT NULL, data TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, sig TEXT NOT NULL) STRICT;
CREATE INDEX log_actor ON log(actor);
CREATE TRIGGER log_keep BEFORE UPDATE ON log BEGIN SELECT RAISE(ABORT,'LOG_APPEND_ONLY'); END;
CREATE TRIGGER log_stay BEFORE DELETE ON log BEGIN SELECT RAISE(ABORT,'LOG_APPEND_ONLY'); END;
`,
  },
];
const ZERO = '0'.repeat(64);
const body = (r) => canon(['ps.log.v1', r.seq, r.at, r.op, r.name, r.actor, r.person, r.data, r.prev]);

export function append(db, key, { at, op, name, actor, person, data }) {
  const last = db.get('SELECT seq,hash FROM log ORDER BY seq DESC LIMIT 1');
  const r = { seq: (last?.seq ?? 0) + 1, at, op, name, actor, person, data: canon(data ?? {}), prev: last?.hash ?? ZERO };
  r.hash = sha(body(r));
  r.sig = sign(null, Buffer.from(r.hash, 'hex'), key).toString('base64url');
  db.run('INSERT INTO log VALUES(?,?,?,?,?,?,?,?,?,?)', r.seq, r.at, r.op, r.name, r.actor, r.person, r.data, r.prev, r.hash, r.sig);
  return { seq: r.seq, hash: r.hash };
}

export const head = (db) => db.get('SELECT seq,hash FROM log ORDER BY seq DESC LIMIT 1') ?? { seq: 0, hash: ZERO };

/**
 * Walk the whole chain. `checkpoints` are heads an outside party wrote down earlier: a database restored
 * from an older copy still verifies internally, and only an independently held checkpoint exposes it.
 */
export function verifyLog(db, publicKey, checkpoints = []) {
  const key = createPublicKey(publicKey);
  const problems = [];
  const want = new Map(checkpoints.map((c) => [c.seq, c.hash]));
  let prev = ZERO;
  let seq = 0;
  let at = 0;
  for (const r of db.raw.prepare('SELECT * FROM log ORDER BY seq').iterate()) {
    seq++;
    if (r.seq !== seq) return { ok: false, seq, problems: [{ check: 'gap', at: r.seq }] };
    if (r.prev !== prev || sha(body(r)) !== r.hash) return { ok: false, seq, problems: [{ check: 'chain', at: r.seq }] };
    if (!verify(null, Buffer.from(r.hash, 'hex'), key, Buffer.from(r.sig, 'base64url'))) return { ok: false, seq, problems: [{ check: 'signature', at: r.seq }] };
    if (r.at < at) problems.push({ check: 'time', at: r.seq });
    if (want.has(seq) && want.get(seq) !== r.hash) problems.push({ check: 'fork', at: seq });
    want.delete(seq);
    at = r.at;
    prev = r.hash;
  }
  for (const [s] of want) problems.push({ check: 'rollback', at: s });
  return { ok: !problems.length, seq, hash: prev, problems };
}
export const fingerprint = (pem) =>
  createHash('sha256').update(createPublicKey(pem).export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 32);
