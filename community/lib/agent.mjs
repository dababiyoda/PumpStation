// Local simulator only. The operator selects the synthetic sponsor. The
// delegated signer gets one capability and cannot call the general reducer.
import { createHash, createPublicKey, sign, verify } from 'node:crypto';
import { apply } from './domain.mjs';

const fields = ['title', 'detail', 'area', 'miles', 'category', 'amount', 'minutes'];
const duration = 5 * 60_000;
const cutoff = Date.parse('2027-06-23T00:00:00Z');
export const agentId = 'draft-agent';

function check(ok) {
  if (!ok) throw new Error('Draft delegation denied.');
}

function exact(obj, names) {
  check(
    obj &&
      typeof obj === 'object' &&
      Object.keys(obj).length === names.length &&
      names.every((k) => Object.hasOwn(obj, k))
  );
}

function terms(proposal) {
  exact(proposal, fields);
  const ordered = fields.map((k) => proposal[k]);
  return createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
}

function bytes(p) {
  return Buffer.from(
    JSON.stringify([
      'pumpstation.gig.draft.v1',
      p.audience,
      p.id,
      p.sponsor,
      p.key,
      p.since,
      p.until,
      p.terms,
    ])
  );
}

function publicKey(encoded) {
  check(typeof encoded === 'string' && encoded.length === 59);
  const key = createPublicKey({ key: Buffer.from(encoded, 'base64url'), format: 'der', type: 'spki' });
  check(
    key.asymmetricKeyType === 'ed25519' &&
      key.export({ format: 'der', type: 'spki' }).toString('base64url') === encoded
  );
  return key;
}

// No database, signing key of the issuer, or generic action is needed here.
export function submit(permit, proposal, privateKey) {
  check(permit.terms === terms(proposal));
  return {
    type: 'agent.submit',
    id: permit.id,
    proposal,
    signature: sign(null, bytes(permit), privateKey).toString('base64url'),
  };
}

// Bind the receiving store's own pin, never an audience supplied by the agent.
// Store.commit serializes revocation, draft creation and consumption.
export function delegated(audience) {
  check(typeof audience === 'string' && /^[a-f0-9]{64}$/.test(audience));
  return (s, actor, command, now) => {
    check(Number.isSafeInteger(now) && now >= 0 && now < cutoff);
    const permits = s.delegations ?? [];
    if (command.type === 'agent.grant') {
      exact(command, ['type', 'key', 'proposal']);
      check(typeof actor === 'string' && Object.hasOwn(s.users, actor) && actor !== 'sam');
      check(!permits.some((p) => p.sponsor === actor && p.status === 'active' && now < p.until));
      const { proposal, key } = command;
      publicKey(key);
      const hash = terms(proposal);
      // Validate the exact proposed draft with the same rules used at use time.
      apply(structuredClone(s), actor, { ...proposal, type: 'gig.post', agent: true }, now);
      const id = 'grant-' + (permits.length + 1);
      permits.push({
        id,
        audience,
        key,
        sponsor: actor,
        terms: hash,
        since: now,
        until: Math.min(now + duration, cutoff),
        status: 'active',
      });
      s.delegations = permits;
      return { ref: id };
    }

    const p = permits.find((x) => x.id === command.id);
    check(p && p.audience === audience && p.status === 'active' && now >= p.since && now < p.until);
    if (command.type === 'agent.revoke') {
      exact(command, ['type', 'id']);
      check(actor === p.sponsor);
      p.status = 'revoked';
      return { ref: p.id };
    }

    check(actor === agentId && command.type === 'agent.submit');
    exact(command, ['type', 'id', 'proposal', 'signature']);
    check(terms(command.proposal) === p.terms);
    check(typeof command.signature === 'string' && command.signature.length === 86);
    const sig = Buffer.from(command.signature, 'base64url');
    check(sig.toString('base64url') === command.signature && verify(null, bytes(p), publicKey(p.key), sig));
    const draft = apply(s, p.sponsor, { ...command.proposal, type: 'gig.post', agent: true }, now);
    p.status = 'used';
    p.draft = draft.ref;
    return { ref: draft.ref, subject: p.sponsor };
  };
}
