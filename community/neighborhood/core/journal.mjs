import { fail, id } from './util.mjs';

/**
 * Balanced, append-only money. The database itself refuses an unbalanced entry, an overdrawn account,
 * and any edit or deletion of history. Amounts are integers in the asset's smallest unit. Assets never net.
 *
 * Buckets a person can read:
 *   available  yours to use now
 *   savings    yours, set aside by you. Moving money here is never a payment or earnings
 *   hold       the payer's money, reserved for one named agreement. Not yet anyone else's
 *   transit    released, waiting for an outside rail to confirm
 *   fund       a group's or campaign's money, held under that group's rules
 *   world      the outside. The only bucket that may go negative: it records what entered and left
 */
export const BUCKETS = ['available', 'savings', 'hold', 'transit', 'fund', 'world'];

export const migrations = [
  {
    id: 'journal-001',
    sql: `
CREATE TABLE assets(code TEXT PRIMARY KEY, name_en TEXT NOT NULL, name_es TEXT NOT NULL, scale INTEGER NOT NULL CHECK(scale BETWEEN 0 AND 18), class TEXT NOT NULL CHECK(class IN ('test-money','play'))) STRICT;
INSERT INTO assets VALUES('USD','US dollars (test money)','Dólares de EE. UU. (dinero de prueba)',2,'test-money'),('COP','Colombian pesos (test money)','Pesos colombianos (dinero de prueba)',2,'test-money'),('PLAY','Play chips. No value','Fichas de juego. Sin valor',0,'play');
CREATE TABLE accounts(id INTEGER PRIMARY KEY, owner TEXT NOT NULL, bucket TEXT NOT NULL CHECK(bucket IN ('available','savings','hold','transit','fund','world')), ref TEXT NOT NULL DEFAULT '', asset TEXT NOT NULL REFERENCES assets(code), balance INTEGER NOT NULL DEFAULT 0, CHECK(bucket='world' OR balance>=0), UNIQUE(owner,bucket,ref,asset)) STRICT;
CREATE TABLE entries(id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, op TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, memo TEXT NOT NULL, reverses TEXT UNIQUE REFERENCES entries(id), at INTEGER NOT NULL) STRICT;
CREATE TABLE postings(entry TEXT NOT NULL, line INTEGER NOT NULL, account INTEGER NOT NULL REFERENCES accounts(id), amount INTEGER NOT NULL CHECK(amount<>0), PRIMARY KEY(entry,line)) STRICT, WITHOUT ROWID;
CREATE INDEX postings_account ON postings(account);
CREATE INDEX entries_ref ON entries(ref);
CREATE TRIGGER posting_open BEFORE INSERT ON postings WHEN EXISTS(SELECT 1 FROM entries WHERE id=NEW.entry) BEGIN SELECT RAISE(ABORT,'JOURNAL_SEALED'); END;
CREATE TRIGGER posting_apply AFTER INSERT ON postings BEGIN UPDATE accounts SET balance=balance+NEW.amount WHERE id=NEW.account; END;
CREATE TRIGGER entry_seal BEFORE INSERT ON entries BEGIN
  SELECT RAISE(ABORT,'JOURNAL_EMPTY') WHERE NOT EXISTS(SELECT 1 FROM postings WHERE entry=NEW.id);
  SELECT RAISE(ABORT,'JOURNAL_UNBALANCED') WHERE EXISTS(SELECT 1 FROM postings p JOIN accounts a ON a.id=p.account WHERE p.entry=NEW.id GROUP BY a.asset HAVING SUM(p.amount)<>0);
END;
CREATE TRIGGER entries_keep BEFORE UPDATE ON entries BEGIN SELECT RAISE(ABORT,'JOURNAL_APPEND_ONLY'); END;
CREATE TRIGGER entries_stay BEFORE DELETE ON entries BEGIN SELECT RAISE(ABORT,'JOURNAL_APPEND_ONLY'); END;
CREATE TRIGGER postings_keep BEFORE UPDATE ON postings BEGIN SELECT RAISE(ABORT,'JOURNAL_APPEND_ONLY'); END;
CREATE TRIGGER postings_stay BEFORE DELETE ON postings BEGIN SELECT RAISE(ABORT,'JOURNAL_APPEND_ONLY'); END;
CREATE TRIGGER accounts_stay BEFORE DELETE ON accounts BEGIN SELECT RAISE(ABORT,'JOURNAL_APPEND_ONLY'); END;
`,
  },
];

export const journal = {
  account(db, owner, bucket, asset, ref = '') {
    const found = db.val('SELECT id FROM accounts WHERE owner=? AND bucket=? AND ref=? AND asset=?', owner, bucket, ref, asset);
    if (found !== undefined) return found;
    return Number(db.run('INSERT INTO accounts(owner,bucket,ref,asset) VALUES(?,?,?,?)', owner, bucket, ref, asset).lastInsertRowid);
  },
  balance(db, owner, bucket, asset, ref = '') {
    return db.val('SELECT balance FROM accounts WHERE owner=? AND bucket=? AND ref=? AND asset=?', owner, bucket, ref, asset) ?? 0;
  },
  /**
   * lines: [{owner, bucket, ref?, asset, amount}] signed, summing to zero per asset.
   * kind names why money moved; only kind 'pay' is ever counted as earnings.
   */
  post(ctx, { kind, ref = '', memo = '', reverses = null, lines }) {
    const { db } = ctx;
    const entry = id('je');
    // Money leaves before it arrives, so an overdraft is refused on the account that lacks the money.
    const ordered = lines.filter((l) => l.amount !== 0).sort((a, b) => a.amount - b.amount);
    if (!ordered.length) return null;
    ordered.forEach((l, i) => {
      if (!Number.isSafeInteger(l.amount)) throw new TypeError('journal amounts are integers');
      const account = journal.account(db, l.owner, l.bucket, l.asset, l.ref ?? '');
      try {
        db.run('INSERT INTO postings VALUES(?,?,?,?)', entry, i, account, l.amount);
      } catch (e) {
        if (/CHECK constraint failed/.test(e.message))
          fail('FUNDS', 'There is not enough test money available for this.', 'No hay suficiente dinero de prueba disponible para esto.', {
            detail: { owner: l.owner, bucket: l.bucket },
          });
        throw e;
      }
    });
    const seq = (db.val('SELECT MAX(seq) FROM entries') ?? 0) + 1;
    db.run('INSERT INTO entries VALUES(?,?,?,?,?,?,?,?)', entry, seq, ctx.op, kind, ref, memo, reverses, ctx.now);
    return entry;
  },
  move(ctx, { from, to, asset, amount, ...rest }) {
    return journal.post(ctx, {
      ...rest,
      lines: [
        { ...from, asset, amount: -amount },
        { ...to, asset, amount },
      ],
    });
  },
};

/** Recompute everything from postings. Never trusts a stored balance. */
export function auditJournal(db) {
  const problems = [];
  for (const r of db.all(
    'SELECT a.id,a.owner,a.bucket,a.balance,COALESCE(SUM(p.amount),0) AS total FROM accounts a LEFT JOIN postings p ON p.account=a.id GROUP BY a.id HAVING total<>a.balance'
  ))
    problems.push({ check: 'balance', ...r });
  for (const r of db.all('SELECT a.asset,SUM(p.amount) AS total FROM postings p JOIN accounts a ON a.id=p.account GROUP BY a.asset HAVING total<>0'))
    problems.push({ check: 'conservation', ...r });
  for (const r of db.all('SELECT DISTINCT entry FROM postings WHERE entry NOT IN (SELECT id FROM entries)')) problems.push({ check: 'unsealed', ...r });
  for (const r of db.all("SELECT owner,bucket,balance FROM accounts WHERE bucket<>'world' AND balance<0")) problems.push({ check: 'negative', ...r });
  return problems;
}
