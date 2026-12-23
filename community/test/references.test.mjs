import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initial, apply, project } from '../lib/domain.mjs';
import { Store } from '../lib/store.mjs';
import { verifyReference } from '../lib/references.mjs';

test('PS-PORTABILITY: consensual second customer, scoped proof, revocation, expiry and rehire', (t) => {
  const db = new Store(':memory:', initial());
  const other = new Store(':memory:', initial());
  t.after(() => {
    db.close();
    other.close();
  });
  const run = (actor, command) =>
    db.commit({ actor, command, version: db.read().version, key: randomUUID() }, apply).receipt;
  const read = (id) => project(db.read().state, id);
  const id = 'g1',
    share = { type: 'proof.share', to: 'lea', id };
  assert.throws(() => run('maya', share));
  run('maya', { type: 'gig.claim', id, terms: read('maya').gigs[0].terms });
  run('maya', { type: 'gig.submit', id, text: 'Buckets and flowers ready.' });
  run('nico', { type: 'gig.approve', id });
  run('maya', { type: 'save.deposit', amount: 1500 });
  assert.equal(read('maya').me.balance, 29000);
  for (const bad of ['nico', 'lea', 'sam']) assert.throws(() => run(bad, share));
  const r = run('maya', share);
  const status = (ref) => read('lea').references.find((p) => p.ref === ref);
  const valid = () => verifyReference(r, db.fingerprint, 'lea', status);
  assert.ok(valid());
  assert.equal(read('nico').references.length, 0);
  assert.doesNotMatch(
    JSON.stringify([r, status(r.ref)]),
    /nico|6500|"amount"|Buckets|flowers|Hyde Park|"g1"/
  );
  assert.equal(verifyReference(r, other.fingerprint, 'lea', status), false);
  assert.equal(verifyReference(r, db.fingerprint, 'nico', status), false);
  assert.equal(
    verifyReference(r, db.fingerprint, 'lea', () => null),
    false
  );
  assert.equal(verifyReference({ ...r, actor: 'nico' }, db.fingerprint, 'lea', status), false);
  assert.equal(verifyReference(r, db.fingerprint, 'lea', status, r.time + 604800000), false);
  run('lea', {
    type: 'deal.propose',
    other: r.actor,
    byCode: false,
    payer: 'lea',
    title: 'Arrange market stand',
    detail: 'Confirm stand is ready.',
    amount: 5000,
    minutes: 30,
    remote: false,
  });
  const d = read('maya').deals[0];
  const accept = { type: 'deal.accept', id: d.id, digest: d.versions[0].digest };
  run('maya', accept);
  run('lea', accept);
  const next = read('lea').deals[0].gig;
  assert.ok(next);
  assert.equal(
    read('nico').gigs.some((g) => g.id === next),
    false
  );
  assert.throws(() => run('lea', { type: 'proof.revoke', ref: r.ref }));
  run('maya', { type: 'proof.revoke', ref: r.ref });
  assert.equal(valid(), false);
  run('maya', { type: 'gig.submit', id: next, text: 'Finished setup.' });
  run('lea', { type: 'gig.approve', id: next });
  assert.equal(read('maya').me.balance, 34000);
  assert.equal(read('maya').earned, 11500);
});
