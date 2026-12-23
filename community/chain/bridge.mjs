// A rebuildable read model. SQLite is the single writer of economic outcomes.
// The verifier can run in another process with only the public pin and a
// read-only copy of the database, never the server's .key file.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { id, toBeHex } from 'ethers';
import { account, fixture } from './lab.mjs';
import { verifyReceipt } from '../lib/store.mjs';

const commitment = (r) =>
  createHash('sha256')
    .update(JSON.stringify(r, Object.keys(r).sort()))
    .digest('hex');
function check(ok) {
  if (!ok) throw Error('Mirror divergence: quarantine this view and check the signed journal.');
}

export function readJournal(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; BEGIN;');
    const { version, genesis } = db
      .prepare('SELECT version,genesis FROM snapshot WHERE id=1')
      .get();
    const rows = db.prepare('SELECT version,receipt FROM events ORDER BY version').all();
    check(version === rows.length && rows.every((row, i) => row.version === i + 1));
    const receipts = rows.map((row) => JSON.parse(row.receipt));
    if (version) check(receipts[0].previous === genesis);
    return receipts;
  } finally {
    db.close();
  }
}

export async function createBridge(pin, anchor) {
  check(/^[a-f0-9]{64}$/.test(pin));
  const call = await fixture('LocalPass', ['0x' + pin]);
  const items = new Map();
  let version = 0,
    head,
    failed = false,
    queue = Promise.resolve();
  const current = () => ({ version, head: head ?? null });
  async function issue(r, ref, owner, amount, ticket, tag) {
    check(!items.has(ref) && Number.isSafeInteger(amount) && amount > 0 && owner);
    const [token] = await call('issue', [
      ticket,
      id(tag),
      account(owner),
      amount,
      r.version,
      id(r.signature),
    ]);
    const record = await call('records', [token]);
    check(
      record.issued === id(r.signature) &&
        (await call('ownerOf', [token]))[0].toLowerCase() === account(owner)
    );
    items.set(ref, {
      ref,
      tag,
      version: r.version,
      amount,
      owner: account(owner),
      tokenId: toBeHex(token, 32),
      status: 'issued',
      proof: { chainId: 31337, issued: record.issued, consumed: null },
    });
  }
  async function close(r, item, used = false) {
    check(item?.status === 'issued' && item.version < r.version);
    const marker = used ? id(r.signature) : id('void/' + item.tag + '/' + r.signature);
    if (used) {
      check(item.amount === r.amount && r.subject);
      await call('consume', [id(item.tag), account(r.subject), r.amount, r.version, marker]);
    } else await call('invalidate', [id(item.tag), r.version, marker]);
    const record = await call('records', [item.tokenId]);
    check(record.consumed === marker);
    item.proof.consumed = marker;
    item.owner = null;
    item.status = used ? 'consumed' : 'void';
  }
  async function replay(rows) {
    check(!failed && rows.length >= version);
    if (anchor)
      check(
        Number.isSafeInteger(anchor.version) &&
          anchor.version > 0 &&
          anchor.version <= rows.length &&
          commitment(rows[anchor.version - 1]) === anchor.head
      );
    let prior;
    for (const [i, r] of rows.entries()) {
      check(verifyReceipt(r, pin) && r.version === i + 1 && (!i || r.previous === prior));
      prior = commitment(r);
      if (r.version === version) check(prior === head);
    }
    for (const r of rows.slice(version)) {
      if (r.type === 'gig.approve' && r.amount) {
        check(r.subject !== r.actor && /^g[1-9]\d*$/.test(r.ref));
        await issue(r, r.ref, r.subject, r.amount, false, r.ref);
      } else if (r.type === 'event.buy') {
        check(r.actor === r.subject && /^e[1-9]\d*-pass-[1-9]\d*$/.test(r.ref));
        await issue(r, r.ref, r.actor, r.amount, true, r.ref);
      } else if (r.type === 'event.accept') {
        const ref = r.ref.replace(/-gift-\d+$/, '');
        const original = items.get(ref);
        check(ref !== r.ref && original?.owner === account(r.subject) && r.actor !== r.subject);
        await close(r, original);
        items.delete(ref);
        await issue(r, ref, r.actor, original.amount, true, r.ref);
      } else if (['event.scan', 'event.checkin'].includes(r.type)) {
        await close(r, items.get(r.ref), true);
      } else if (r.type === 'event.refund') {
        await close(r, items.get(r.ref));
      } else if (r.type === 'event.cancel') {
        const passes = [...items.values()].filter((p) => p.ref.startsWith(r.ref + '-pass-'));
        check(passes.reduce((n, p) => n + p.amount, 0) === r.amount);
        for (const p of passes) await close(r, p);
      }
      head = commitment(r);
      version = r.version;
    }
    return current();
  }
  return {
    sync(history) {
      const copy = structuredClone(history);
      const job = queue.then(() => replay(copy));
      queue = job.catch(() => {
        failed = true;
      });
      return job;
    },
    proof(ref, expectedVersion) {
      check(!failed && expectedVersion === version);
      const p = items.get(ref);
      check(p);
      return structuredClone({ ...p, ...current(), mode: 'local-vm' });
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , path, pin, v, digest] = process.argv;
  if (!path || !pin || Boolean(v) !== Boolean(digest))
    throw Error('Usage: node chain/bridge.mjs DATABASE PIN [VERSION HEAD]');
  const bridge = await createBridge(pin, v ? { version: Number(v), head: digest } : undefined);
  console.log(JSON.stringify(await bridge.sync(readJournal(path))));
}
