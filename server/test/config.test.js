'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAuthConfig } = require('../config');

const PROD = { NODE_ENV: 'production', AUTH_DOMAIN: 'pump.example', AUTH_URI: 'https://pump.example' };

test('development defaults allow only the local site', () => {
  const config = loadAuthConfig({});
  assert.deepEqual([...config.allowedOrigins], ['http://localhost:3001']);
  assert.equal(config.trustProxyHops, 0);
});

test('a complete production configuration loads', () => {
  const config = loadAuthConfig({ ...PROD, ALLOWED_ORIGINS: 'https://a.example, https://b.example' });
  assert.deepEqual([...config.allowedOrigins],
    ['https://pump.example', 'https://a.example', 'https://b.example']);
});

for (const [name, env] of [
  ['production without a domain', { NODE_ENV: 'production' }],
  ['production without a URI', { NODE_ENV: 'production', AUTH_DOMAIN: 'pump.example' }],
  ['production over http', { ...PROD, AUTH_URI: 'http://pump.example' }],
  ['a URI for another host', { ...PROD, AUTH_URI: 'https://other.example' }],
  ['a URI that is not a URL', { AUTH_URI: 'pump' }],
  ['a chain id that is not a number', { CHAIN_ID: 'mainnet' }],
  ['a proxy count of "true"', { TRUST_PROXY_HOPS: 'true' }],
]) {
  test(`the server refuses to start with ${name}`, () => {
    assert.throws(() => loadAuthConfig(env), /authentication configuration/);
  });
}
