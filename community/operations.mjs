// No production path or runtime parameters. Rehearse handoff on a disposable
// journal with two distinct Store handles. Identities and outcomes are synthetic.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { initial, apply } from './lib/domain.mjs';
import { Store } from './lib/store.mjs';
import { closeDay } from './lib/operations.mjs';

export function rehearse() {
  const dir = mkdtempSync(join(tmpdir(), 'pumpstation-drill-'));
  const path = join(dir, 'shift.sqlite');
  let db;
  try {
    db = new Store(path, initial());
    const pin = db.fingerprint;
    const send = (actor, command) =>
      db.commit({ version: db.read().version, actor, key: randomUUID(), command }, apply);
    const claim = (actor, id) =>
      send(actor, {
        type: 'gig.claim',
        id,
        terms: db.read().state.gigs.find((g) => g.id === id).terms,
      });
    claim('maya', 'g1');
    send('maya', { type: 'gig.submit', id: 'g1', text: 'Display ready' });
    send('nico', { type: 'gig.approve', id: 'g1' });
    send('maya', { type: 'save.deposit', amount: 1500 });
    const id = db.read().state.requests[0].id;
    send('maya', { type: 'pos.pay', id });
    send('nico', { type: 'pos.refund', id });
    claim('maya', 'g2');
    send('maya', { type: 'gig.submit', id: 'g2', text: 'Three boards photographed' });
    send('lea', { type: 'gig.dispute', id: 'g2', text: 'Check the third board' });
    send('maya', { type: 'gig.appeal', id: 'g2', text: 'Third board included' });
    const outgoing = closeDay(db, pin);
    if (outgoing.status !== 'RECONCILED') throw new Error('Outgoing close withheld.');
    db.close();
    db = new Store(path, {});
    const check = closeDay(db, pin, { prior: outgoing.checkpoint });
    if (check.status !== 'RECONCILED') throw new Error('Transfer withheld.');
    send('sam', { type: 'gig.resolve', id: 'g2', pay: true, text: 'Reviewed all three boards' });
    const incoming = closeDay(db, pin, { prior: outgoing.checkpoint });
    return { outgoing, incoming };
  } finally {
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = rehearse();
  console.log(JSON.stringify(result, null, 2));
  if (result.incoming.status !== 'RECONCILED') process.exitCode = 1;
}
