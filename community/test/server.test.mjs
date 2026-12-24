import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { makeServer } from '../server.mjs';
import { verifyReceipt } from '../lib/store.mjs';

// Exercise the HTTP protocol with independent ephemeral device keys, an
// isolated loopback listener and the real reducers and SQLite transaction.
async function sandbox(t) {
  const server = makeServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const host = '127.0.0.1:' + server.address().port;
  const origin = 'http://' + host;
  async function send(path, body, status = 200, site = origin) {
    const response = await fetch(origin + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: site },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (status === null) return { status: response.status, data };
    assert.equal(response.status, status, path + ' ' + (data.error ?? ''));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return data;
  }
  async function role(actor) {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const { token, fingerprint } = await send('/demo', {
      actor,
      publicKey: publicKey.export({ format: 'jwk' }),
    });
    function packet(path, data = {}, bearer = token) {
      const bytes = Buffer.from(JSON.stringify(['ps.demo.v1', host, path, bearer, data]));
      const signature = sign('sha256', bytes, { key: privateKey, dsaEncoding: 'ieee-p1363' });
      return { token: bearer, data, signature: signature.toString('base64url') };
    }
    return {
      actor,
      token,
      packet,
      fingerprint,
      read: (data = {}) => send('/read', packet('/read', data)),
      act: (version, command, status, key = randomUUID()) =>
        send('/act', packet('/act', { version, command, key }), status),
    };
  }
  return { role, send };
}

test('HTTP fixture selection binds the origin, grant, signing device, endpoint and command', async (t) => {
  const { role, send } = await sandbox(t);
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const fixture = { actor: 'maya', publicKey: publicKey.export({ format: 'jwk' }) };
  await send('/demo', fixture, 403, 'https://other.invalid');
  await send('/demo', { ...fixture, actor: 'unknown' }, 403);
  const maya = await role('maya');
  const nico = await role('nico');
  const read = maya.packet('/read');
  await send('/read', read, 403, 'https://other.invalid');
  await send('/read', nico.packet('/read', {}, maya.token), 403);
  await send('/revoke', read, 403);
  const request = maya.packet('/act', {
    version: 0,
    command: { type: 'save.deposit', amount: 3 },
    key: randomUUID(),
  });
  request.data.command.amount = 30;
  await send('/act', request, 403);
  assert.equal((await maya.read()).version, 0);
  assert.deepEqual(await send('/revoke', maya.packet('/revoke')), { revoked: true });
  await send('/read', read, 401);
  await send(
    '/act',
    maya.packet('/act', { version: 0, command: { type: 'save.deposit', amount: 1 }, key: randomUUID() }),
    401
  );
  assert.equal((await nico.read()).actor, 'nico');
});

test('HTTP two-worker race, private proof, one signed payout and safe retry', async (t) => {
  const { role } = await sandbox(t);
  const owner = await role('nico');
  const applicants = await Promise.all([role('maya'), role('lea')]);
  const id = 'g1';
  const initial = await owner.read();
  const { terms, amount } = initial.gigs.find((g) => g.id === id);
  const claim = { type: 'gig.claim', id, terms };
  const race = await Promise.all(applicants.map((a) => a.act(0, claim, null)));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const worker = applicants[race.findIndex((r) => r.status === 200)];
  const other = applicants[race.findIndex((r) => r.status === 409)];
  assert.equal(race.find((r) => r.status === 409).data.error, 'STALE');
  await other.act(1, claim, 422);
  const balance = (await worker.read()).me.balance;
  const proof = 'Six buckets and a price board arranged.';
  await worker.act(1, { type: 'gig.submit', id, text: proof });
  assert.equal((await owner.read()).gigs.find((g) => g.id === id).proof, proof);
  const outside = await other.read();
  assert.ok(!JSON.stringify(outside).includes(proof));
  assert.equal(outside.gigs.find((g) => g.id === id).worker, undefined);
  const approve = { type: 'gig.approve', id };
  await worker.act(2, approve, 422);
  await other.act(2, approve, 422);
  const key = randomUUID();
  const payout = await owner.act(2, approve, 200, key);
  assert.deepEqual(await owner.act(2, approve, 200, key), payout);
  assert.equal((await owner.act(2, { type: 'gig.cancel', id }, 409, key)).error, 'REPLAY');
  await owner.act(3, approve, 422);
  const final = await worker.read();
  assert.equal(final.version, 3);
  assert.equal(final.me.balance, balance + amount);
  assert.equal(final.earned, amount);
  assert.deepEqual(await worker.read({ since: 3 }), { version: 3 });
  const receipts = final.receipts.filter((r) => r.type === 'gig.approve');
  assert.deepEqual(receipts, [payout.receipt]);
  assert.ok(verifyReceipt(payout.receipt, worker.fingerprint));
  assert.equal(payout.receipt.subject, worker.actor);
  assert.equal(payout.receipt.amount, amount);
  assert.ok(!JSON.stringify(final.receipts).includes(proof));
  assert.deepEqual((await other.read()).receipts, []);
});

test('HTTP reviewer sees evidence only during a dispute and cannot award themselves funds', async (t) => {
  const { role } = await sandbox(t);
  const [owner, worker, reviewer, other] = await Promise.all(['nico', 'maya', 'sam', 'lea'].map(role));
  const id = 'g1';
  const { terms } = (await worker.read()).gigs.find((g) => g.id === id);
  const proof = 'Arranged all six buckets.';
  const visible = async (who) => (await who.read()).gigs.find((g) => g.id === id).proof;
  await worker.act(0, { type: 'gig.claim', id, terms });
  await worker.act(1, { type: 'gig.submit', id, text: proof });
  assert.equal(await visible(reviewer), undefined);
  await owner.act(2, { type: 'gig.dispute', id, text: 'Check the final setup.' });
  assert.equal(await visible(reviewer), proof);
  assert.equal(await visible(other), undefined);
  const resolve = { type: 'gig.resolve', id, text: 'Setup confirmed.', pay: true };
  await owner.act(3, resolve, 422);
  await reviewer.act(3, { ...resolve, recipient: 'sam' }, 422);
  const { receipt } = await reviewer.act(3, resolve);
  assert.ok(verifyReceipt(receipt, worker.fingerprint));
  assert.equal(receipt.subject, worker.actor);
  assert.equal(await visible(reviewer), undefined);
});

test('local NFT replay is scoped to the holder and current state', async (t) => {
  const { send, role } = await sandbox(t);
  const maya = await role('maya'),
    nico = await role('nico'),
    lea = await role('lea');
  const buy = await maya.act(0, { type: 'event.buy', id: 'e1' });
  const version = buy.version;
  const ref = buy.receipt.ref;
  const mirror = (user, code = 200) => send('/attest', user.packet('/attest', { version }), code);
  await mirror(nico, 403);
  const token = await mirror(maya);
  assert.equal(token.status, 'issued');
  await maya.act(1, { type: 'event.present', id: 'e1' });
  await lea.act(2, { type: 'event.checkin', id: 'e1', pass: ref, presentation: 1 });
  const end = await mirror(maya);
  assert.equal(end.tokenId, token.tokenId);
  assert.equal(end.status, 'consumed');
  await maya.act(3, { type: 'event.buy', id: 'e2' });
  await nico.act(4, { type: 'event.cancel', id: 'e2' });
  await send('/attest', maya.packet('/attest', { version: 4 }), 422);
  assert.equal((await maya.read()).version, 5);
});
