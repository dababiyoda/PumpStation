// PS-PARENT · offline, synthetic commitment fixture only. No HTTP registration,
// environment keys, account grants, money adapter or constitutional decisions.
// Adapted from dababiyoda/PumpStation#22 ea588aa server/src/kernel/supersession.ts.
// Kernel #361 21e3ce0 owns contracts/{decision-supersession,supersession-ack}.schema.json,
// events/supersession_inbox.py and adapters/bridge_transport.py. This narrower
// consumer accepts one known proposal per message. HMAC establishes possession
// by either key holder, never human authorization or nonrepudiation.
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

const sha = (value) => createHash('sha256').update(value).digest('hex');
const hex = (value) => typeof value === 'string' && /^sha256:[0-9a-f]{64}$/.test(value);
const word = (x) => typeof x === 'string' && x.trim().length > 0;
const committed = ['committed', 'collected', 'settled'];
const allowed = ['pending_founder', 'withdrawn', 'zeroed', 'reconcile_required'];
function check(valid, why = 'Unsupported synthetic supersession') {
  if (!valid) throw new Error(why);
}

// Python's sorted compact serialization for the fixture's ASCII keys,
// integer-cent fields and JSON values. Transport signs the original bytes.
function canonical(x) {
  if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']';
  if (x && typeof x === 'object')
    return (
      '{' +
      Object.keys(x)
        .sort()
        .map((k) => canonical(k) + ':' + canonical(x[k]))
        .join(',') +
      '}'
    );
  check(typeof x !== 'number' || Number.isSafeInteger(x));
  return JSON.stringify(x).replace(
    /[\u007f-\uffff]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')
  );
}
const digest = (x) => 'sha256:' + sha(canonical(x));

function envelope(text, b, key, timestamp, nonce, requestDigest = '') {
  const request = !requestDigest;
  const sender = request ? 'kernel' : 'pumpstation',
    recipient = request ? 'pumpstation' : 'kernel';
  const operation = request ? 'decision.supersede' : 'supersession.ack';
  const idem = b.supersession_id.slice(7),
    trace = b.lineage.slice(0, 64);
  const context = [
    '2',
    'request',
    sender,
    recipient,
    operation,
    timestamp,
    nonce,
    idem,
    '1.1',
    requestDigest,
    '',
    trace,
    sha(text),
    'key-scope:identity',
  ];
  return {
    'X-Uniimente-Protocol': '2',
    'X-Service-Identity': sender,
    'X-Recipient': recipient,
    'X-Operation': operation,
    'X-Direction': 'request',
    'X-Response-Status': '',
    'X-Key-Scope': 'identity',
    'X-Request-Digest': requestDigest,
    'X-Schema-Version': '1.1',
    'X-Timestamp': timestamp,
    'X-Nonce': nonce,
    'X-Trace-Id': trace,
    'X-Idempotency-Key': idem,
    'X-Signature': createHmac('sha256', key).update(canonical(context)).digest('hex'),
  };
}

function validate(b, local) {
  check(
    b?.schema === 'uniimente-decision-supersession/1' &&
      Object.keys(b).length === 10 &&
      b.recipient === 'pumpstation' &&
      b.lineage === local.lineage &&
      word(b.reason)
  );
  const d = b.decision,
    revision = d?.revision;
  check(
    word(d?.id) &&
      word(d.verdict) &&
      hex(d.basis_digest) &&
      Number.isSafeInteger(revision) &&
      revision > 0 &&
      Number.isSafeInteger(d.economics?.buyer_net_cents)
  );
  check(
    b.supersession_id ===
      digest({ lineage: b.lineage, recipient: b.recipient, revision }).slice(0, 39)
  );
  check(revision === 1 ? b.superseded === null : word(b.superseded?.id));
  check(hex(b.provenance?.decision_sha256) && hex(b.provenance.consequences_sha256));
  check(
    b.authority?.authority_created === false &&
      b.authority.financial_authority === false &&
      Object.keys(b.authority).every((k) =>
        ['authority_created', 'financial_authority', 'note'].includes(k)
      ),
    'No authority may be created'
  );
  check(Array.isArray(b.dependents) && b.dependents.length === 1);
  const [dep] = b.dependents;
  check(
    dep?.kind === 'commitment' &&
      word(dep.id) &&
      (dep.resource ?? dep.id) === local.id &&
      dep.amount_cents === local.amount_cents &&
      allowed.includes(dep.disposition)
  );
  check(['proposed', ...committed].includes(dep.state ?? 'proposed'));
  return dep;
}

export function receiveReversal(store, { headers, body }, fixture, now = Date.now()) {
  const { version, state } = store.read();
  const { proposal, applied } = state;
  check(state.mode === 'supersession-fixture' && !state.users && Array.isArray(applied));
  // A short-lived and revocable test delivery permit is separate from the
  // envelope. No permit can authorize anything beyond this fixture.
  check(
    fixture?.purpose === 'simulate:decision.supersede' &&
      fixture.lineage === proposal.lineage &&
      fixture.revoked === false &&
      Number.isSafeInteger(now) &&
      Number.isSafeInteger(fixture.from) &&
      Number.isSafeInteger(fixture.until) &&
      fixture.from <= now &&
      now < fixture.until &&
      fixture.until - fixture.from <= 300000 &&
      fixture.kernel !== fixture.organ &&
      [fixture.kernel, fixture.organ].every(
        (k) => typeof k === 'string' && /^[a-f0-9]{64}$/.test(k)
      ),
    'Missing or inactive fixture permit'
  );
  check(typeof body === 'string' && Buffer.byteLength(body) <= 16384);
  const b = JSON.parse(body);
  const ts = headers['X-Timestamp'],
    nonce = headers['X-Nonce'];
  check(
    typeof ts === 'string' &&
      /^\d{1,12}$/.test(ts) &&
      Math.abs(now / 1000 - Number(ts)) <= 300 &&
      typeof nonce === 'string' &&
      /^[0-9a-f]{32}$/.test(nonce),
    'Stale or malformed envelope'
  );
  check(word(b?.lineage) && word(b.supersession_id));
  const expected = envelope(body, b, fixture.kernel, ts, nonce);
  check(
    Object.keys(headers).length === Object.keys(expected).length &&
      Object.entries(expected).every(([k, v]) => k === 'X-Signature' || headers[k] === v),
    'Wrong transport binding'
  );
  const sig = headers['X-Signature'];
  check(
    typeof sig === 'string' &&
      /^[a-f0-9]{64}$/.test(sig) &&
      timingSafeEqual(Buffer.from(sig), Buffer.from(expected['X-Signature'])),
    'Signature mismatch'
  );
  const dep = validate(b, proposal);
  const id = b.supersession_id,
    hash = digest(b),
    revision = b.decision.revision;
  const prior = applied.find((row) => row.id === id),
    last = applied.at(-1);
  let status, results;
  if (prior) {
    check(prior.hash === hash, 'Conflicting body for this revision');
    status = 'duplicate';
    results = prior.results;
  } else if (last && revision < last.revision) {
    status = 'stale_ignored';
    results = [];
  } else {
    check(
      !last || (revision === last.revision + 1 && b.superseded.id === last.decision.id),
      'Unresolved decision lineage'
    );
    const localState = proposal.state;
    check(
      ['proposed', ...committed].includes(localState) &&
        Number.isSafeInteger(proposal.amount_cents) &&
        proposal.amount_cents > 0
    );
    // A wire instruction cannot downgrade local facts or silently revive a withdrawal.
    const reconcile =
      committed.includes(localState) ||
      committed.includes(dep.state) ||
      last?.results[0].disposition === 'reconcile_required';
    const disposition = reconcile
      ? 'reconcile_required'
      : dep.disposition === 'zeroed'
        ? 'withdrawn'
        : dep.disposition;
    check(
      last?.results[0].disposition !== 'withdrawn' || disposition !== 'pending_founder',
      'Fresh proposal required'
    );
    results = [
      {
        id: proposal.id,
        kind: 'funding_proposal',
        disposition,
        amount_cents: proposal.amount_cents,
        state: localState,
      },
    ];
    status = 'applied';
    applied.push({ id, hash, revision, decision: b.decision, results });
  }
  const ack = {
    schema: 'uniimente-supersession-ack/1',
    supersession_id: id,
    organ: 'pumpstation',
    lineage: b.lineage,
    revision,
    status,
    results,
    state_digest: digest(applied.map((row) => [row.id, row.hash])),
    request_digest: sha(body),
    reason: status === 'stale_ignored' ? 'Older revision' : '',
    authority_created: false,
  };
  const text = canonical(ack);
  const output = {
    body: text,
    headers: envelope(
      text,
      b,
      fixture.organ,
      String(Math.floor(now / 1000)),
      randomBytes(16).toString('hex'),
      ack.request_digest
    ),
  };
  if (status === 'applied') {
    store.commit(
      {
        actor: 'fixture',
        version,
        key: randomUUID(),
        command: { type: 'decision.supersede', id, hash },
      },
      (s) => {
        s.applied.push({ ...applied.at(-1), ack: output });
        return { ref: id };
      }
    );
  }
  return output;
}
