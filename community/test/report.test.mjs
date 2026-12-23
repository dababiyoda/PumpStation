import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Store } from '../lib/store.mjs';
import { report } from '../lib/report.mjs';
import { initial, apply } from '../lib/domain.mjs';

test('the local report counts direct completions separately from review and carries no participant details or authority', (t) => {
  const seed = initial();
  const store = new Store(':memory:', seed);
  t.after(() => store.close());
  const act = (actor, command) =>
    store.commit({ actor, command, version: store.read().version, key: randomUUID() }, apply);
  const score = () => report(store, Date.now() + 1000);
  assert.equal(score().median_claim_ms, null);
  assert.equal(score().funded, 6);
  for (const { id, terms } of seed.gigs.slice(0, 2)) {
    act('maya', { type: 'gig.claim', id, terms });
    act('maya', { type: 'gig.submit', id, text: 'Private test evidence' });
  }
  assert.equal(score().completions, 0);
  act('nico', { type: 'gig.approve', id: 'g1' });
  act('lea', { type: 'gig.dispute', id: 'g2', text: 'Needs review' });
  assert.equal(score().open_disputes, 1);
  act('sam', { type: 'gig.resolve', id: 'g2', pay: true, text: 'Evidence accepted' });
  const r = score();
  assert.deepEqual(
    [r.completions, r.distinct_earners, r.paid_after_review, r.claimed_from_funded],
    [1, 1, 1, 2]
  );
  assert.equal(report(store, Date.now() + 8 * 86400000).completions, 0);
  assert.equal(r.classification, 'SYNTHETIC');
  assert.equal(r.authority_created || r.financial_authority || r.activation_allowed, false);
  assert.doesNotMatch(JSON.stringify(r), /Maya|Nico|Hyde Park|Private test| secret |\bg1\b/i);
});
