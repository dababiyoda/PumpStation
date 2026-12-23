import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { makeServer } from '../server.mjs';
import { verifyReceipt } from '../lib/store.mjs';

// Exercise the HTTP protocol with independent ephemeral device keys, an
// isolated loopback listener and the real reducers and SQLite transaction.
async function sandbox(t, accounts, extra = 0) {
  const server = makeServer(':memory:', { accounts, extra });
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
    const { token, fingerprint } = await send(accounts ? '/login' : '/demo', {
      ...(accounts ? { code: accounts[actor] } : { actor }),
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
    maya.packet('/act', {
      version: 0,
      command: { type: 'save.deposit', amount: 1 },
      key: randomUUID(),
    }),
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
  const [owner, worker, reviewer, other] = await Promise.all(
    ['nico', 'maya', 'sam', 'lea'].map(role)
  );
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

import { accountCodes } from '../lib/accounts.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
test('independent accounts reject role changes and support a third-party review', async (t) => {
  const codes = accountCodes();
  const { role, send } = await sandbox(t, codes);
  const publicKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({
    format: 'jwk',
  });
  await send('/demo', { actor: 'sam', publicKey }, 403);
  await send('/login', { actor: 'sam', code: codes.maya, publicKey }, 403);
  await send('/login', { code: accountCodes().sam, publicKey }, 403);
  const [worker, poster, reviewer, other] = await Promise.all(
    ['maya', 'nico', 'sam', 'lea'].map(role)
  );
  const view = await worker.read();
  assert.equal(view.mode, 'accounts');
  assert.equal(view.actor, 'maya');
  await send('/read', worker.packet('/read', { actor: 'sam' }), 403);
  await send('/read', worker.packet('/read', {}, reviewer.token), 403);
  await worker.act(
    0,
    { type: 'challenge.invite', to: 'nico', game: 'pulse', text: '', stake: 1 },
    422
  );
  const id = 'g1',
    terms = view.gigs.find((g) => g.id === id).terms;
  await worker.act(0, { type: 'gig.claim', id, terms });
  await worker.act(1, { type: 'gig.submit', id, text: 'Flowers ready.' });
  await worker.act(2, { type: 'gig.approve', id }, 422);
  await poster.act(2, { type: 'gig.dispute', id, text: 'Need a second opinion.' });
  assert.equal((await other.read()).gigs.find((g) => g.id === id).proof, undefined);
  const resolve = { type: 'gig.resolve', id, pay: true, text: 'Evidence confirms arrangement.' };
  for (const u of [poster, other, worker]) await u.act(3, resolve, 422);
  assert.equal((await reviewer.read()).gigs.find((g) => g.id === id).proof, 'Flowers ready.');
  const key = randomUUID();
  const done = await reviewer.act(3, resolve, 200, key);
  assert.deepEqual(await reviewer.act(3, resolve, 200, key), done);
  assert.equal((await worker.read()).me.balance, 30500);
  assert.equal((await worker.read()).receipts.filter((r) => r.type === 'gig.resolve').length, 1);
  await send('/revoke', worker.packet('/revoke'));
  await send('/read', worker.packet('/read'), 401);
});
test('operator cannot open an independent account store as a tutorial or vice versa', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ps-mode-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const named of [true, false]) {
    const path = join(dir, named ? 'accounts' : 'tutorial');
    const options = { accounts: accountCodes() };
    const server = makeServer(path, named ? options : {});
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    await new Promise((resolve) => server.close(resolve));
    assert.throws(() => makeServer(path, named ? {} : options), /separate databases/);
  }
});

test('PS-LOCAL-ALARM: 100 independent signed claimants, one funded $75 slot, ten seats', async (t) => {
  const { role } = await sandbox(t, accountCodes(100), 100);
  const owner = await role('nico');
  const people = await Promise.all(Array.from({ length: 100 }, (_, i) => role('neighbor' + i)));
  const before = await owner.read();
  const post = await owner.act(before.version, {
    type: 'gig.post',
    title: 'Set up a neighborhood market',
    detail: 'Place six tables.',
    amount: 7500,
    minutes: 60,
    category: 'event',
    area: 'Tampa',
    miles: 0.3,
    agent: false,
  });
  const listing = (await people[0].read()).gigs.find((g) => g.id === post.receipt.ref);
  assert.equal(listing.status, 'open');
  const claim = { type: 'gig.claim', id: listing.id, terms: listing.terms };
  const start = performance.now();
  const results = await Promise.all(people.map((p) => p.act(post.version, claim, null)));
  t.diagnostic(
    '100 local signed claim requests in ' + Math.round(performance.now() - start) + ' ms'
  );
  assert.equal(results.filter((x) => x.status === 200).length, 1);
  assert.equal(results.filter((x) => x.status === 409 && x.data.error === 'STALE').length, 99);
  const after = await owner.read();
  assert.equal(after.me.balance, before.me.balance - 7500);
  assert.equal(
    after.gigs.find((g) => g.id === listing.id).worker,
    people[results.findIndex((x) => x.status === 200)].actor
  );
  const loser = people[results.findIndex((x) => x.status === 409)];
  await loser.act(after.version, claim, 422);
  assert.equal((await loser.read()).gigs.find((g) => g.id === listing.id).status, 'claimed');
  // Clients explicitly refresh after conflicts, never auto-retry a payment.
  let version = after.version;
  for (const [i, client] of people.entries()) {
    const r = await client.act(version, { type: 'event.buy', id: 'e1' }, i < 10 ? 200 : 422);
    if (i < 10) version = r.version;
  }
  const snapshot = await owner.read();
  assert.equal(snapshot.events.find((e) => e.id === 'e1').sold, 10);
  assert.equal(snapshot.version, after.version + 10);
});
