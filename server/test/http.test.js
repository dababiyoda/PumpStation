'use strict';

/**
 * The running server over HTTP, with real keys. The database is replaced by a
 * recorder here; users.test.js covers the real one.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { ethers } = require('ethers');

mongoose.connect = async () => {};
for (const name of ['ALLOWED_ORIGINS', 'AUTH_DOMAIN', 'AUTH_URI', 'CHAIN_ID', 'NODE_ENV', 'TRUST_PROXY_HOPS']) {
  process.env[name] = '';             // set, so a developer's .env cannot fill it
}
process.env.TRUST_PROXY_HOPS = '1';
const { app, User } = require('../index');

const OWN = 'http://localhost:3001';
let server;
let base;
let client = 0;

test.before(async () => {
  User.findOneAndUpdate = async (filter, update) => ({ ...update.$set, createdAt: new Date() });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

/** Each call is a new client address unless one is named. */
function post(path, body, { origin, ip } = {}) {
  client += 1;
  const headers = {
    'Content-Type': 'application/json',
    'X-Forwarded-For': ip || `192.0.2.${client}`,
  };
  if (origin) headers.Origin = origin;
  return fetch(base + path, {
    method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function signedLogin(wallet, options) {
  const res = await post('/api/auth/challenge', { address: wallet.address }, options);
  assert.equal(res.status, 200);
  const challenge = await res.json();
  return {
    address: wallet.address,
    nonce: challenge.nonce,
    signature: await wallet.signMessage(challenge.message),
  };
}

test("the site's own origin can log in while ALLOWED_ORIGINS is empty", async () => {
  // Browsers send Origin on a same-origin POST, so this is every real login.
  const login = await signedLogin(ethers.Wallet.createRandom(), { origin: OWN });
  const res = await post('/api/connect-wallet', login, { origin: OWN });
  assert.equal(res.status, 200);
});

test('another origin is refused', async () => {
  const { address } = ethers.Wallet.createRandom();
  for (const origin of ['https://evil.example', 'http://localhost:3001.evil.example', 'null']) {
    const res = await post('/api/auth/challenge', { address }, { origin });
    assert.equal(res.status, 403, origin);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  }
});

test('a completed login cannot be sent again, and the old static signature is refused', async () => {
  const wallet = ethers.Wallet.createRandom();
  const login = await signedLogin(wallet);
  assert.equal((await post('/api/connect-wallet', login)).status, 200);
  assert.equal((await post('/api/connect-wallet', login)).status, 401);
  const signature = await wallet.signMessage('Connect PumpStation');
  const old = await post('/api/connect-wallet', { address: wallet.address, signature });
  assert.equal(old.status, 401);
});

test('ten simultaneous uses of one signature authenticate once', async () => {
  const login = await signedLogin(ethers.Wallet.createRandom());
  const results = await Promise.all(Array.from({ length: 10 }, () => post('/api/connect-wallet', login)));
  assert.equal(results.filter((r) => r.status === 200).length, 1);
});

test('the running server binds the message to its configured site and chain', async () => {
  const wallet = ethers.Wallet.createRandom();
  const { message, issuedAt, expiresAt } = await (await post('/api/auth/challenge', { address: wallet.address })).json();
  const lines = message.split('\n');
  assert.equal(lines[0], 'localhost:3001 wants you to sign in with your Ethereum account:');
  assert.equal(lines[1], wallet.address);
  assert.ok(lines.includes(`URI: ${OWN}`));
  assert.ok(lines.includes('Chain ID: 1'));
  assert.equal(Date.parse(expiresAt) - Date.parse(issuedAt), 5 * 60 * 1000);
});

test('every page carries the script and framing restrictions', async () => {
  const { headers } = await fetch(`${base}/`);
  const csp = headers.get('content-security-policy');
  for (const rule of ["default-src 'self'", "script-src 'self'", "object-src 'none'", "frame-ancestors 'none'"]) {
    assert.ok(csp.split(';').map((r) => r.trim()).includes(rule), rule);
  }
  assert.equal(headers.get('x-frame-options'), 'DENY');
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
});

test('one client gets 20 verifications a minute, and one IPv6 network is one client', async () => {
  const statuses = [];
  for (let i = 1; i <= 21; i += 1) {
    statuses.push((await post('/api/connect-wallet', {}, { ip: `2001:db8:1:1::${i.toString(16)}` })).status);
  }
  assert.equal(statuses[19], 401);
  assert.equal(statuses[20], 429);
  assert.equal((await post('/api/connect-wallet', {}, { ip: '2001:db8:1:100::1' })).status, 401);
});

test('an email is stored only when it looks like one', async () => {
  for (const [email, stored] of [['a@example.test', 'a@example.test'], ['nope', undefined],
    [{ $gt: '' }, undefined], [`${'a'.repeat(250)}@example.test`, undefined]]) {
    const login = await signedLogin(ethers.Wallet.createRandom());
    const { user } = await (await post('/api/connect-wallet', { ...login, email })).json();
    assert.equal(user.email, stored);
  }
});

test('a storage failure is a logged 500, and health reports a missing database', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  t.mock.method(User, 'findOneAndUpdate', async () => { throw new Error('down'); });
  const login = await signedLogin(ethers.Wallet.createRandom());
  const res = await post('/api/connect-wallet', login);
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'storage error' });
  assert.equal(logged.mock.callCount(), 1);
  assert.equal((await fetch(`${base}/api/health`)).status, 503);
});

test('a login returns an identity and no authority', async () => {
  const login = await signedLogin(ethers.Wallet.createRandom());
  const res = await post('/api/connect-wallet', login);
  assert.equal(res.headers.get('set-cookie'), null);
  const body = await res.json();
  assert.deepEqual(Object.keys(body).sort(), ['success', 'user']);
  assert.deepEqual(Object.keys(body.user).filter((k) => !['address', 'email', 'createdAt'].includes(k)), []);
});

test('a malformed or oversized body gets JSON, never a stack trace', async () => {
  for (const [body, status] of [['{bad', 400], [JSON.stringify({ a: 'x'.repeat(20000) }), 413]]) {
    const res = await post('/api/auth/challenge', body);
    assert.equal(res.status, status);
    assert.deepEqual(await res.json(), { error: 'bad request' });
  }
});

test('hostile field types are refused without a server error', async () => {
  const { address } = ethers.Wallet.createRandom();
  for (const bad of [{ $ne: null }, ['a'], 7, null]) {
    assert.equal((await post('/api/auth/challenge', { address: bad })).status, 400);
    assert.equal((await post('/api/connect-wallet', { address, nonce: bad, signature: bad })).status, 401);
  }
});

test('behind one proxy, one client hitting the limit does not limit another', async () => {
  const { address } = ethers.Wallet.createRandom();
  const statuses = [];
  for (let i = 0; i < 11; i += 1) {
    // The first entry is what the client wrote; only the last is the proxy's.
    statuses.push((await post('/api/auth/challenge', { address }, { ip: `203.0.113.${i}, 198.51.100.1` })).status);
  }
  assert.equal(statuses[10], 429, 'a client must not escape its limit by writing the header');
  assert.equal((await post('/api/auth/challenge', { address }, { ip: '198.51.100.2' })).status, 200);
});
