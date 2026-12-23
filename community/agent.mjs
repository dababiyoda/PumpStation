// Explicit sandbox operator actions. An ephemeral agent signs only the fixed
// proposal. The operator owns this process and can select any demo sponsor.
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { initial } from './lib/domain.mjs';
import { Store, verifyReceipt } from './lib/store.mjs';
import { agentId, delegated, submit } from './lib/agent.mjs';

const proposal = {
  title: 'Set up a neighborhood market table',
  detail: 'Arrange three displays and confirm that all signs are in place.',
  area: 'Hyde Park',
  miles: 1.1,
  category: 'event',
  amount: 4500,
  minutes: 60,
};
const usage = `PumpStation local simulation. One fixed $45 market setup draft. No funding.
  node agent.mjs --grant maya             In-memory grant and submission
  node agent.mjs --grant maya --revoke    Withdraw before submission
  node agent.mjs --grant maya --local     Use the existing local sandbox
  node agent.mjs --revoke maya --local    Withdraw an interrupted grant
Choose maya, nico or lea. The signing key lasts only for this process.
Grants stop after five minutes or at 2027-06-23 00:00 UTC, whichever comes first.
A human must review and fund any draft.`;

function open(local) {
  if (!local) return new Store(':memory:', initial());
  const path = fileURLToPath(new URL('data/community.sqlite', import.meta.url));
  if (![path, path + '.key'].every((file) => lstatSync(file, { throwIfNoEntry: false })?.isFile())) {
    throw new Error('Start the local sandbox first. The existing database and key are both required.');
  }
  return new Store(path);
}

function run([action, sponsor, ...options]) {
  if (!action || action === '--help') return console.log(usage);
  const local = options.includes('--local');
  const cancel = options.includes('--revoke');
  if (
    !['maya', 'nico', 'lea'].includes(sponsor) ||
    !(action === '--grant' || (action === '--revoke' && local && !cancel)) ||
    options.length !== Number(local) + Number(cancel)
  )
    throw new Error(usage);
  const db = open(local);
  try {
    const reduce = delegated(db.fingerprint);
    function commit(actor, command, version) {
      const result = db.commit({ actor, command, key: randomUUID(), version }, reduce);
      if (!verifyReceipt(result.receipt, db.fingerprint)) throw new Error('Invalid sandbox receipt.');
      console.log(result.receipt.type, result.receipt.ref, '· Receipt', result.version);
      return result;
    }
    const { version, state } = db.read();
    if (action === '--revoke') {
      const p = state.delegations?.find(
        (x) => x.sponsor === sponsor && x.status === 'active' && x.until > Date.now()
      );
      if (!p) throw new Error('No active grant for this sponsor.');
      commit(sponsor, { type: 'agent.revoke', id: p.id }, version);
      return;
    }
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
    const grant = commit(sponsor, { type: 'agent.grant', key, proposal }, version);
    const id = grant.receipt.ref;
    if (cancel) {
      commit(sponsor, { type: 'agent.revoke', id }, grant.version);
      return;
    }
    const permit = db.read().state.delegations.find((x) => x.id === id);
    commit(agentId, submit(permit, proposal, privateKey), grant.version);
    console.log('Unfunded $45 draft for', sponsor, local ? '· Review in My gigs.' : '· In memory only.');
  } finally {
    db.close();
  }
}

try {
  run(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
