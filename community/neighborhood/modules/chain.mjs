import { canon } from '../core/util.mjs';

/**
 * Durable link between the app and a private chain with its own verifier. Callers record an intent inside their
 * own transaction; delivery happens after commit and can be retried forever with the same key and one effect.
 * With no chain configured, intents wait as `waiting` and the app says so. Nothing pretends to be on a chain.
 */
export const CHAIN = {
  /** One contract call, named by a stable key. Safe to repeat. */
  submit(ctx, { key, ref, contract, fn, args = [] }) {
    ctx.db.run("INSERT INTO chain_ops(key,ref,contract,fn,args,state,created_at) VALUES(?,?,?,?,?,'waiting',?) ON CONFLICT(key) DO NOTHING", key, ref, contract, fn, canon(args), ctx.now);
    if (ctx.engine.chain) ctx.enqueue('chain.apply', 'chain:' + key, { key });
    return CHAIN.status(ctx.db, key);
  },
  /** {key, ref, contract, fn, state: waiting|sent|final|failed|disputed, tx, block, error} */
  status: (db, key) => db.get('SELECT key,ref,contract,fn,state,tx,block,error FROM chain_ops WHERE key=?', key),
  of: (db, ref) => db.all('SELECT key,ref,contract,fn,state,tx,block,error FROM chain_ops WHERE ref=? ORDER BY created_at,key', ref),
};

/** Raises `chain.final(op)` once an independent verifier has seen the finalized effect. */
export default {
  name: 'chain',
  migrations: [{ id: 'chain-001', sql: `
CREATE TABLE chain_ops(key TEXT PRIMARY KEY, ref TEXT NOT NULL, contract TEXT NOT NULL, fn TEXT NOT NULL, args TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('waiting','sent','final','failed','disputed')), tx TEXT, block INTEGER, error TEXT, created_at INTEGER NOT NULL, final_at INTEGER) STRICT;
CREATE INDEX chain_ops_ref ON chain_ops(ref);
` }],
  consumers: { async 'chain.apply'() {} },
};
