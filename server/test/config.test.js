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

test('development may allow another local origin over http', () => {
  const config = loadAuthConfig({ ALLOWED_ORIGINS: 'http://localhost:5173' });
  assert.ok(config.allowedOrigins.has('http://localhost:5173'));
});

for (const [name, env] of [
  ['production without a domain', { NODE_ENV: 'production' }],
  ['production without a URI', { NODE_ENV: 'production', AUTH_DOMAIN: 'pump.example' }],
  ['production over http', { ...PROD, AUTH_URI: 'http://pump.example' }],
  ['a URI for another host', { ...PROD, AUTH_URI: 'https://other.example' }],
  ['a URI that is not a URL', { AUTH_URI: 'pump' }],
  ['http on a public site, whatever NODE_ENV says', { NODE_ENV: 'prod', AUTH_DOMAIN: 'p.example', AUTH_URI: 'http://p.example' }],
  ['white space in the URI', { AUTH_URI: 'http://localhost:3001 ' }],
  ['an allowed origin that can never match', { ALLOWED_ORIGINS: 'https://a.example/' }],
  ['an allowed origin over http in production', { ...PROD, ALLOWED_ORIGINS: 'https://a.example,http://b.example' }],
  ['an allowed localhost origin over http in production', { ...PROD, ALLOWED_ORIGINS: 'http://localhost:5173' }],
  ['an allowed public origin over http, whatever NODE_ENV says', { ALLOWED_ORIGINS: 'http://a.example' }],
  ['an allowed http origin that only looks local', { ALLOWED_ORIGINS: 'http://localhost.example' }],
  ['a chain id that is not a number', { CHAIN_ID: 'mainnet' }],
  ['a proxy count of "true"', { TRUST_PROXY_HOPS: 'true' }],
]) {
  test(`the server refuses to start with ${name}`, () => {
    assert.throws(() => loadAuthConfig(env), /authentication configuration/);
  });
}
