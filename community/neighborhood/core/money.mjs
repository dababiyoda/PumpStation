import { ASSET, E, I, MONEY, Opt, S } from './fields.mjs';
import { P } from './identity.mjs';
import { journal } from './journal.mjs';
import { need } from './util.mjs';

/** Your money: what is yours, what you set aside, what you have promised, and every line that explains it. */
const WHY = {
  'test-deposit': ['Test money added', 'Dinero de prueba agregado'],
  reserve: ['Set aside for an agreement', 'Apartado para un acuerdo'],
  pay: ['Paid for finished work', 'Pago por trabajo terminado'],
  refund: ['Returned to you', 'Devuelto a ti'],
  'deposit-return': ['Deposit returned', 'Depósito devuelto'],
  save: ['Moved to savings', 'Pasado a ahorros'],
  unsave: ['Moved out of savings', 'Sacado de ahorros'],
};
export const why = (kind) => WHY[kind] ?? [kind, kind];
export const register = (more) => Object.assign(WHY, more);

export default {
  name: 'money',
  commands: {
    /** The sandbox's only source of money. It is labeled a test deposit everywhere and never counts as earnings. */
    'money.test_deposit': {
      scope: 'money',
      org: 'treasury',
      fields: { asset: Opt(ASSET, 'USD'), amount: I(1, 1_000_000_00) },
      run(ctx, f) {
        need(ctx.engine.config.testDeposits !== false && f.asset !== 'PLAY', 'NOT_ALLOWED', 'Test deposits are off.', 'Los depósitos de prueba están desactivados.', { status: 403 });
        const today = ctx.db.val("SELECT COALESCE(SUM(p.amount),0) FROM entries e JOIN postings p ON p.entry=e.id JOIN accounts a ON a.id=p.account WHERE e.kind='test-deposit' AND a.owner=? AND a.asset=? AND e.at>?", ctx.actor, f.asset, ctx.now - 86_400_000);
        need(today + f.amount <= 5_000_000_00, 'LIMIT', 'That is over the daily test limit.', 'Eso supera el límite diario de prueba.');
        journal.move(ctx, { kind: 'test-deposit', asset: f.asset, amount: f.amount, from: { owner: 'world', bucket: 'world', ref: 'test-bank' }, to: { owner: ctx.actor, bucket: 'available' } });
        return { available: journal.balance(ctx.db, ctx.actor, 'available', f.asset) };
      },
    },
    'money.save': {
      scope: 'exit',
      safe: true,
      org: 'treasury',
      fields: { asset: Opt(ASSET, 'USD'), amount: MONEY, direction: Opt(E('in', 'out'), 'in') },
      run(ctx, f) {
        const [a, b] = f.direction === 'in' ? ['available', 'savings'] : ['savings', 'available'];
        journal.move(ctx, { kind: f.direction === 'in' ? 'save' : 'unsave', asset: f.asset, amount: f.amount, from: { owner: ctx.actor, bucket: a }, to: { owner: ctx.actor, bucket: b } });
        return { available: journal.balance(ctx.db, ctx.actor, 'available', f.asset), savings: journal.balance(ctx.db, ctx.actor, 'savings', f.asset) };
      },
    },
  },
  views: {
    money: {
      fields: { before: Opt(I(1)) },
      run(ctx, f) {
        const { db, actor } = ctx;
        const balances = {};
        for (const r of db.all("SELECT bucket,asset,SUM(balance) AS n FROM accounts WHERE owner=? AND asset<>'PLAY' GROUP BY bucket,asset", actor)) (balances[r.asset] ??= { available: 0, savings: 0, hold: 0, transit: 0, fund: 0 })[r.bucket] = r.n;
        const earned = db.all("SELECT asset,SUM(amount) AS n,COUNT(*) AS jobs FROM obligations WHERE payee=? AND kind='pay' AND state='settled' GROUP BY asset", actor);
        return {
          now: ctx.now,
          balances,
          earned,
          holds: db.all("SELECT a.ref,a.asset,a.balance,g.kind,v.terms FROM accounts a LEFT JOIN agreements g ON g.id=a.ref LEFT JOIN versions v ON v.agreement=g.id AND v.n=g.version WHERE a.owner=? AND a.bucket='hold' AND a.balance>0", actor).map(({ terms: t, ...h }) => ({ ...h, title: t ? JSON.parse(t).title : db.val('SELECT title FROM feed WHERE ref=?', h.ref) ?? h.ref })),
          coming: db.all("SELECT source,asset,amount,rail,state FROM obligations WHERE payee=? AND state<>'settled'", actor),
          lines: db
            .all(`SELECT e.seq,e.kind,e.ref,e.at,a.bucket,a.asset,p.amount FROM postings p JOIN accounts a ON a.id=p.account JOIN entries e ON e.id=p.entry WHERE a.owner=? AND a.bucket IN ('available','savings') AND a.asset<>'PLAY' ${f.before ? 'AND e.seq<?' : ''} ORDER BY e.seq DESC,p.line LIMIT 60`, ...(f.before ? [actor, f.before] : [actor]))
            .map((l) => ({ ...l, en: why(l.kind)[0], es: why(l.kind)[1], title: titleOf(db, l.ref) })),
        };
      },
    },
    /** Everything held about you, in one file you can keep. */
    'me.export': {
      run(ctx) {
        const { db, person } = ctx;
        const rows = (sql, ...a) => db.all(sql, ...a);
        return {
          format: 'pumpstation.export/1',
          at: ctx.now,
          me: P.get(db, person),
          money: rows('SELECT e.seq,e.kind,e.ref,e.at,a.bucket,a.asset,p.amount FROM postings p JOIN accounts a ON a.id=p.account JOIN entries e ON e.id=p.entry WHERE a.owner=? ORDER BY e.seq', person),
          agreements: rows('SELECT a.id,a.kind,a.state,a.outcome,a.created_at,a.closed_at,v.terms,v.digest FROM parties p JOIN agreements a ON a.id=p.agreement JOIN versions v ON v.agreement=a.id AND v.n=a.version WHERE p.who=?', person).map((r) => ({ ...r, terms: JSON.parse(r.terms) })),
          evidence: rows('SELECT id,agreement,kind,type,text,late,at FROM evidence WHERE by=?', person),
          devices: rows('SELECT id,label,created_at,revoked_at FROM devices WHERE person=?', person),
          facts: rows('SELECT key,source,at,expires_at FROM eligibility WHERE person=?', person),
          accessed: rows('SELECT reader,what,ref,at FROM access_log WHERE subject=?', person),
          log: rows('SELECT seq,at,name,hash FROM log WHERE person=? ORDER BY seq', person),
          more: Object.assign({}, ...ctx.hook('me.export', person)),
        };
      },
    },
  },
};
const titleOf = (db, ref) => {
  if (!ref) return null;
  const t = db.val('SELECT v.terms FROM agreements a JOIN versions v ON v.agreement=a.id AND v.n=a.version WHERE a.id=?', ref);
  return t ? JSON.parse(t).title : (db.val('SELECT title FROM feed WHERE ref=?', ref) ?? null);
};
void S;
