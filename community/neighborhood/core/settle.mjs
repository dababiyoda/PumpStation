import { journal } from './journal.mjs';
import { id, need } from './util.mjs';

/**
 * One obligation, one settlement authority, one economic effect.
 *
 * Releasing or refunding reserved money creates an obligation with a stable key. The key is unique, so the
 * same obligation can never settle twice, whichever rail carries it and however often a request repeats.
 * The rail is fixed when the money is reserved: the app and a contract can never both pay one obligation.
 */
export const migrations = [
  {
    id: 'settle-001',
    sql: `
CREATE TABLE obligations(id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, source TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('pay','refund','deposit-return','fee')), payer TEXT NOT NULL, payee TEXT NOT NULL, asset TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), rail TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('settled','pending','investigate','returned')), entry TEXT, ref TEXT, created_at INTEGER NOT NULL, settled_at INTEGER) STRICT;
CREATE INDEX obligations_source ON obligations(source);
CREATE INDEX obligations_payee ON obligations(payee,settled_at);
CREATE TABLE holds(source TEXT PRIMARY KEY, payer TEXT NOT NULL, asset TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), rail TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
`,
  },
];

/** The in-app ledger settles in the same transaction as the decision. Other rails register their own. */
const book = {
  reserve() {},
  release(ctx, o) {
    const entry = journal.move(ctx, { kind: o.kind, ref: o.source, memo: o.id, asset: o.asset, amount: o.amount, from: { owner: o.payer, bucket: 'hold', ref: o.source }, to: { owner: o.payee, bucket: 'available' } });
    ctx.db.run("UPDATE obligations SET state='settled',entry=?,settled_at=? WHERE id=?", entry, ctx.now, o.id);
  },
};
const rail = (ctx, name) => (name === 'book' ? book : ctx.engine.rails?.[name]) ?? ctx.fail('RAIL', 'That payment route is not available.', 'Esa vía de pago no está disponible.');

export const settle = {
  /** Move money out of `available` into a hold that only this agreement's rules can open. */
  reserve(ctx, { source, payer, asset, amount, name = 'book', from }) {
    need(!ctx.db.get('SELECT 1 FROM holds WHERE source=?', source), 'ALREADY_HELD', 'Money is already set aside for this.', 'Ya hay dinero apartado para esto.');
    journal.move(ctx, { kind: 'reserve', ref: source, asset, amount, from: from ?? { owner: payer, bucket: 'available' }, to: { owner: payer, bucket: 'hold', ref: source } });
    ctx.db.run('INSERT INTO holds VALUES(?,?,?,?,?,?)', source, payer, asset, amount, name, ctx.now);
    rail(ctx, name).reserve?.(ctx, { source, payer, asset, amount });
  },
  /** Carve one agreement's hold out of a larger one, such as one slot from a ten-slot offer. */
  carve(ctx, { from, to, amount }) {
    const h = ctx.db.get('SELECT * FROM holds WHERE source=?', from);
    need(h, 'NOT_FUNDED', 'No money is set aside for this.', 'No hay dinero apartado para esto.');
    journal.move(ctx, { kind: 'reserve', ref: to, memo: from, asset: h.asset, amount, from: { owner: h.payer, bucket: 'hold', ref: from }, to: { owner: h.payer, bucket: 'hold', ref: to } });
    ctx.db.run('INSERT INTO holds VALUES(?,?,?,?,?,?)', to, h.payer, h.asset, amount, h.rail, ctx.now);
  },
  /** Add to an existing hold, for a raise everyone agreed to or a better-paid open offer. */
  top(ctx, { source, amount }) {
    const h = ctx.db.get('SELECT * FROM holds WHERE source=?', source);
    need(h, 'NOT_FUNDED', 'No money is set aside for this.', 'No hay dinero apartado para esto.');
    journal.move(ctx, { kind: 'reserve', ref: source, asset: h.asset, amount, from: { owner: h.payer, bucket: 'available' }, to: { owner: h.payer, bucket: 'hold', ref: source } });
  },
  /** Put an unused carve-out back, for example when a worker steps away and the slot reopens. */
  uncarve(ctx, { from, to }) {
    const h = ctx.db.get('SELECT * FROM holds WHERE source=?', from);
    const left = settle.left(ctx.db, from);
    if (h && left) journal.move(ctx, { kind: 'reserve', ref: to, memo: from, asset: h.asset, amount: left, from: { owner: h.payer, bucket: 'hold', ref: from }, to: { owner: h.payer, bucket: 'hold', ref: to } });
  },
  left(db, source) {
    const h = db.get('SELECT * FROM holds WHERE source=?', source);
    return h ? journal.balance(db, h.payer, 'hold', h.asset, source) : 0;
  },
  release(ctx, { source, to, amount, kind = 'pay', key }) {
    if (!amount) return null;
    const h = ctx.db.get('SELECT * FROM holds WHERE source=?', source);
    need(h, 'NOT_FUNDED', 'No money is set aside for this.', 'No hay dinero apartado para esto.');
    const o = { id: id('ob'), key: `${source}:${key}`, source, kind, payer: h.payer, payee: to, asset: h.asset, amount, rail: h.rail };
    need(!ctx.db.get('SELECT 1 FROM obligations WHERE key=?', o.key), 'ALREADY_SETTLED', 'This was already settled once.', 'Esto ya se liquidó una vez.');
    ctx.db.run("INSERT INTO obligations(id,key,source,kind,payer,payee,asset,amount,rail,state,created_at) VALUES(?,?,?,?,?,?,?,?,?,'pending',?)", o.id, o.key, o.source, o.kind, o.payer, o.payee, o.asset, o.amount, o.rail, ctx.now);
    rail(ctx, h.rail).release(ctx, o);
    ctx.touch(to, h.payer);
    ctx.emit({ settled: [...(ctx.data.settled ?? []), o.id] });
    return o.id;
  },
  refund: (ctx, source, key = 'refund', amount) => {
    const h = ctx.db.get('SELECT * FROM holds WHERE source=?', source);
    return h ? settle.release(ctx, { source, to: h.payer, amount: amount ?? settle.left(ctx.db, source), kind: 'refund', key }) : null;
  },
};

export function auditSettlement(db) {
  const problems = [];
  // Everything reserved for a source is still held, was released once, or was carved into its own hold.
  for (const o of db.all("SELECT id,entry FROM obligations WHERE state='settled' AND rail='book' AND entry IS NULL")) problems.push({ check: 'settled-without-entry', id: o.id });
  for (const h of db.all("SELECT h.source,h.asset,a.balance FROM holds h JOIN accounts a ON a.owner=h.payer AND a.bucket='hold' AND a.ref=h.source AND a.asset=h.asset JOIN agreements g ON g.id=h.source WHERE g.state='closed' AND a.balance<>0"))
    problems.push({ check: 'closed-with-money-held', ...h });
  return problems;
}
