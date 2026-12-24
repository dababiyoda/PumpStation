'use strict';

/**
 * Authentication configuration, checked once at start.
 *
 * AUTH_DOMAIN and AUTH_URI are what a signature is bound to (EIP-4361). A wrong
 * value does not fail loudly at login: every user signs for the wrong site and
 * the domain binding protects nothing. So a value that cannot be right stops
 * the process instead.
 */

const LOCAL_DOMAIN = 'localhost:3001';

function fail(message) {
  throw new Error(`authentication configuration: ${message}`);
}

function originOf(value, name) {
  let url;
  try {
    url = new URL(value);
  } catch (err) {
    return fail(`${name} '${value}' is not a URL`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    fail(`${name} must be http or https`);
  }
  return url;
}

// Whatever NODE_ENV says: a misspelt value must not turn the rule off.
function requireHttps(url, name, production) {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && (production || !local)) {
    fail(`${name} must be https; http is only for localhost outside production`);
  }
}

function loadAuthConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  if (production && (!env.AUTH_DOMAIN || !env.AUTH_URI)) {
    fail('AUTH_DOMAIN and AUTH_URI are required when NODE_ENV=production');
  }
  const domain = env.AUTH_DOMAIN || LOCAL_DOMAIN;
  const uri = env.AUTH_URI || `http://${domain}`;
  // The text is signed as written, so it must be exactly what a parser reads.
  if (/\s/.test(uri)) fail('AUTH_URI contains white space');
  const url = originOf(uri, 'AUTH_URI');
  if (url.host !== domain) {
    fail(`AUTH_URI host '${url.host}' is not AUTH_DOMAIN '${domain}'`);
  }
  requireHttps(url, 'AUTH_URI', production);

  const chainId = Number(env.CHAIN_ID || 1);
  if (!Number.isSafeInteger(chainId) || chainId <= 0) {
    fail(`CHAIN_ID '${env.CHAIN_ID}' is not a positive integer`);
  }

  // How many reverse proxies stand in front of this process. 0 ignores
  // X-Forwarded-For, which any client can write. Too low a number puts every
  // user behind the proxy into one rate-limit bucket; too high a number lets a
  // client choose its own address. It is a count, never "true".
  const hops = Number(env.TRUST_PROXY_HOPS || 0);
  if (!Number.isSafeInteger(hops) || hops < 0) {
    fail(`TRUST_PROXY_HOPS '${env.TRUST_PROXY_HOPS}' is not a whole number of proxies`);
  }

  const allowed = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const origin of allowed) {
    // A browser sends the bare origin; 'https://a.example/' would never match.
    const entry = originOf(origin, 'ALLOWED_ORIGINS');
    if (entry.origin !== origin) {
      fail(`ALLOWED_ORIGINS entry '${origin}' is not a bare origin such as https://a.example`);
    }
    // These origins may call the API with credentials. Over http, anyone
    // on the network path can write the page that makes the calls.
    requireHttps(entry, `ALLOWED_ORIGINS entry '${origin}'`, production);
  }

  return {
    domain,
    uri,
    chainId,
    trustProxyHops: hops,
    // Browsers send Origin on same-origin POSTs too, so this site's own origin
    // is always allowed. It comes from configuration, never the Host header.
    allowedOrigins: new Set([url.origin, ...allowed]),
    crossOriginDenied: allowed.length === 0,
  };
}

module.exports = { loadAuthConfig };
