// PumpStation PR #22 server/test/kernel-supersession.test.ts parity cases,
// narrowed to the synthetic $500 pilot. No environment or organization keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, verifyReceipt } from '../lib/store.mjs';
import { receiveReversal } from '../lib/reversal.mjs';
import { apply, initial } from '../lib/domain.mjs';

const now = 1_800_000_000_000;
const lineage = 'pilot:000000000001';
// Generated independently with Python hashlib + json.dumps(sort_keys=True,separators=(',',':')).
const ids = [
  null,
  'sha256:602856dbe5074432cd2d92edddc85e19',
  'sha256:defce964d584f1e65f347195e988df55',
  'sha256:d35fd288d024cb72b7d64cf2e76f6029',
];
const sha = (raw) => createHash('sha256').update(raw).digest('hex');
const secret = () => randomBytes(32).toString('hex');
const permit = () => ({
  kernel: secret(),
  organ: secret(),
  purpose: 'simulate:decision.supersede',
  lineage,
  revoked: false,
  from: now - 1,
  until: now + 120000,
});
const seed = (state = 'proposed') => ({
  mode: 'supersession-fixture',
  proposal: { lineage, id: 'commitment-fee.json', state, amount_cents: 50000 },
  applied: [],
  committed_cents: 0,
  financial_authority: false,
});

function decision(revision = 2, disposition = 'withdrawn') {
  const economics = { buyer_net_cents: revision === 1 ? 10000 : -40000 };
  const dependents = [
    {
      id: 'commitment-fee.json',
      kind: 'commitment',
      amount_cents: 50000,
      basis: 'd1',
      disposition,
    },
  ];
  const d = {
    revision,
    id: 'd' + revision,
    verdict: revision === 1 ? 'CONDITIONAL' : 'WALK_AWAY',
    economics,
    basis_digest: 'sha256:' + sha(JSON.stringify(economics)),
  };
  return {
    schema: 'uniimente-decision-supersession/1',
    supersession_id: ids[revision],
    lineage,
    recipient: 'pumpstation',
    decision: d,
    superseded:
      revision === 1
        ? null
        : { id: 'd' + (revision - 1), verdict: revision === 2 ? 'CONDITIONAL' : 'WALK_AWAY' },
    reason: 'Buyer reconciliation',
    dependents,
    provenance: {
      mission_id: 'fixture',
      decision_sha256: 'sha256:' + sha(JSON.stringify(d)),
      consequences_sha256: 'sha256:' + sha(JSON.stringify(dependents)),
    },
    authority: { authority_created: false, financial_authority: false },
  };
}

// Independent construction of the transport v2 identity-scoped test envelope.
function signed(b, key, at = now) {
  const body = JSON.stringify(b),
    ts = String(Math.floor(at / 1000)),
    nonce = randomBytes(16).toString('hex');
  const idem = b.supersession_id.slice(7);
  const ctx = [
    '2',
    'request',
    'kernel',
    'pumpstation',
    'decision.supersede',
    ts,
    nonce,
    idem,
    '1.1',
    '',
    '',
    lineage,
    sha(body),
    'key-scope:identity',
  ];
  const headers = {
    'X-Uniimente-Protocol': '2',
    'X-Service-Identity': 'kernel',
    'X-Recipient': 'pumpstation',
    'X-Timestamp': ts,
    'X-Nonce': nonce,
    'X-Idempotency-Key': idem,
    'X-Schema-Version': '1.1',
    'X-Trace-Id': lineage,
    'X-Operation': 'decision.supersede',
    'X-Request-Digest': '',
    'X-Direction': 'request',
    'X-Response-Status': '',
    'X-Key-Scope': 'identity',
    'X-Signature': createHmac('sha256', key).update(JSON.stringify(ctx)).digest('hex'),
  };
  return { headers, body };
}

function deliver(db, p, b) {
  const request = signed(b, p.kernel);
  const { headers: h, body } = receiveReversal(db, request, p, now);
  const ack = JSON.parse(body);
  assert.equal(ack.schema, 'uniimente-supersession-ack/1');
  assert.equal(ack.request_digest, sha(request.body));
  assert.equal(ack.authority_created, false);
  const ctx = [
    '2',
    'request',
    'pumpstation',
    'kernel',
    'supersession.ack',
    h['X-Timestamp'],
    h['X-Nonce'],
    b.supersession_id.slice(7),
    '1.1',
    ack.request_digest,
    '',
    lineage,
    sha(body),
    'key-scope:identity',
  ];
  assert.equal(
    h['X-Signature'],
    createHmac('sha256', p.organ).update(JSON.stringify(ctx)).digest('hex')
  );
  return ack;
}

test('PS-PARENT · +$100 to −$400 withdraws one pending $500 proposal, with one stored acknowledgment after restart', (t) => {
  const p = permit(),
    dir = mkdtempSync(join(tmpdir(), 'ps-reversal-')),
    path = join(dir, 'fixture.sqlite');
  let db = new Store(path, seed());
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const first = deliver(db, p, decision(1, 'pending_founder'));
  assert.equal(first.results[0].disposition, 'pending_founder');
  const reversal = deliver(db, p, decision());
  assert.equal(reversal.status, 'applied');
  assert.equal(reversal.results[0].disposition, 'withdrawn');
  assert.equal(reversal.results[0].amount_cents, 50000);
  db.close();
  db = new Store(path);
  const retry = deliver(db, p, decision());
  assert.equal(retry.status, 'duplicate');
  assert.equal(retry.state_digest, reversal.state_digest);
  const { state } = db.read();
  assert.deepEqual(
    state.applied.map((r) => r.decision.economics.buyer_net_cents),
    [10000, -40000]
  );
  assert.equal(
    state.applied.filter((r) => JSON.parse(r.ack.body).supersession_id === ids[2]).length,
    1
  );
  assert.equal(state.committed_cents, 0);
  assert.equal(state.financial_authority, false);
  assert.ok(db.receipts().every((r) => verifyReceipt(r, db.fingerprint)));
  assert.equal(JSON.stringify(state).includes(p.kernel), false);
  assert.throws(() => deliver(db, p, decision(3, 'pending_founder')), /Fresh/);
});

test('PS-PARENT · stale, inconsistent, or out-of-order evidence never resurrects a proposal', (t) => {
  const p = permit(),
    db = new Store(':memory:', seed());
  t.after(() => db.close());
  deliver(db, p, decision(2, 'zeroed'));
  const before = db.read();
  assert.equal(deliver(db, p, decision(1, 'pending_founder')).status, 'stale_ignored');
  assert.throws(() => deliver(db, p, decision(2, 'pending_founder')), /Conflicting/);
  const wrong = decision(3);
  wrong.superseded.id = 'other';
  assert.throws(() => deliver(db, p, wrong), /lineage/);
  assert.deepEqual(db.read(), before);
});

test('PS-PARENT · settled, collected or committed obligations require human reconciliation, even on a withdrawal', () => {
  for (const state of ['settled', 'committed', 'collected']) {
    const p = permit(),
      before = seed(state),
      db = new Store(':memory:', before);
    try {
      assert.equal(deliver(db, p, decision()).results[0].disposition, 'reconcile_required');
      assert.deepEqual(db.read().state.proposal, before.proposal);
      assert.equal(db.read().state.committed_cents, 0);
    } finally {
      db.close();
    }
  }
});

test('PS-PARENT · no permit, stale, revoked, forged, wrong scope, foreign or authority-bearing input fails closed', (t) => {
  const p = permit(),
    db = new Store(':memory:', seed());
  t.after(() => db.close());
  const req = signed(decision(), p.kernel);
  for (const bad of [
    null,
    { ...p, revoked: true },
    { ...p, until: now },
    { ...p, purpose: 'fund' },
    { ...p, organ: p.kernel },
  ])
    assert.throws(() => receiveReversal(db, req, bad, now));
  for (const bad of [
    signed(decision(), secret()),
    signed(decision(), p.kernel, now - 301000),
    { ...req, body: req.body.replace('50000', '50001') },
    { ...req, headers: { ...req.headers, 'X-Recipient': 'other' } },
  ])
    assert.throws(() => receiveReversal(db, bad, p, now));
  for (const extra of [
    { authority_created: true },
    { financial_authority: true },
    { grant: true },
  ]) {
    const b = decision();
    Object.assign(b.authority, extra);
    assert.throws(() => deliver(db, p, b), /No authority/);
  }
  for (const extra of [{ amount_cents: 1 }, { kind: 'draft' }, { resource: 'other' }]) {
    const b = decision();
    Object.assign(b.dependents[0], extra);
    assert.throws(() => deliver(db, p, b));
  }
  assert.equal(db.read().version, 0);
  const app = new Store(':memory:', initial());
  t.after(() => app.close());
  assert.throws(() => receiveReversal(app, req, p, now));
  assert.throws(() => apply(initial(), 'nico', { type: 'decision.supersede' }, Date.now()));
});
