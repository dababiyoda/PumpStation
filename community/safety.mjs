// Offline console. No HTTP handler. An exact issuer and ledger revision must
// come from the operator before changing the obligations allowed in practice.
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Store } from './lib/store.mjs';
import { changeStop } from './lib/safety.mjs';
const [mode, op, pin, version] = process.argv.slice(2);
if (!['accounts', 'tutorial'].includes(mode) || !['status', 'pause', 'resume'].includes(op))
  throw Error(
    'Usage: node community/safety.mjs accounts|tutorial status|pause|resume [PIN VERSION]'
  );
const path = fileURLToPath(
  new URL(mode === 'accounts' ? 'data/accounts.sqlite' : 'data/community.sqlite', import.meta.url)
);
if (!existsSync(path)) throw Error('Start the corresponding lab first.');
const db = new Store(path);
try {
  if ((db.read().state.mode ?? 'tutorial') !== mode) throw Error('Wrong lab');
  if (op !== 'status') changeStop(db, pin, Number(version), op, randomUUID());
  const snapshot = db.read();
  console.log({
    mode,
    pin: db.fingerprint,
    version: snapshot.version,
    paused: Boolean(snapshot.state.paused),
  });
} finally {
  db.close();
}
