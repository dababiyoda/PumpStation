'use strict';

/**
 * PumpStation API.
 *
 * Wallet authentication is a two-step challenge/response (server/auth/siwe.js).
 * The previous single-step version verified a signature over a fixed string and
 * is preserved unmodified at server/superseded/index.static-message.js as the
 * record of what was wrong and why this exists.
 *
 * Every middleware below is here because it closes a named threat. Nothing is
 * present for completeness.
 */

const path = require('node:path');
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const { ethers } = require('ethers');
require('dotenv').config();

const { WalletAuthenticator, AuthError } = require('./auth/siwe');
const { createRateLimiter } = require('./middleware/rate-limit');
const { loadAuthConfig } = require('./config');
const { findOrCreateUser } = require('./users');

const app = express();
const PORT = process.env.PORT || 3001;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/pumpstation';
const config = loadAuthConfig();

app.disable('x-powered-by');
app.set('trust proxy', config.trustProxyHops);

/**
 * Origin allowlist. The previous version called `cors()` with no arguments,
 * which let any site on the internet drive this API. This site's own origin is
 * always allowed; an empty ALLOWED_ORIGINS denies every other one.
 */
app.use((req, res, next) => {
  const { origin } = req.headers;
  // Non-browser callers and same-origin GETs send no Origin header.
  if (origin && !config.allowedOrigins.has(origin)) {
    return res.status(403).json({ error: 'origin not allowed' });
  }
  return next();
});
app.use(cors({ origin: [...config.allowedOrigins], credentials: true }));

/**
 * Security headers, set directly to avoid adding a dependency for six lines.
 * The CSP matters most: it is the control that stops an injected script from
 * becoming a wallet drainer.
 */
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; " +
    // No third-party origins and no inline scripts: the client carries its own
    // JS and CSS, so an injected <script> has nowhere to load from.
    "script-src 'self'; " +
    "style-src 'self'; " +
    "connect-src 'self'; " +
    "img-src 'self' data:; " +
    "object-src 'none'; " +
    "base-uri 'none'; " +
    "frame-ancestors 'none'",
  );
  next();
});

// Bounded body size: an unbounded JSON parser is a free memory-exhaustion DoS.
app.use(express.json({ limit: '16kb' }));

// __dirname-relative. The previous '../client' resolved against the process
// working directory, so the files served depended on where node was started.
app.use(express.static(path.join(__dirname, '..', 'client')));

// Requests fail after 5 seconds without a database, instead of 30.
mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 5000 }).catch((err) => {
  // mongoose does not retry a failed first connection. Exit, so a supervisor
  // restarts the process instead of leaving one that can never log anyone in.
  console.error(`database connection failed at start: ${err.name}`);
  process.exit(1);
});

const userSchema = new mongoose.Schema({
  // No `lowercase: true`: mongoose applies it to queries too, which would hide
  // records the previous server stored in mixed case. users.js lowercases.
  address: { type: String, unique: true, required: true },
  email: String,
  createdAt: { type: Date, default: Date.now },
  lastLoginAt: Date,
}, { collection: 'users' });

const User = mongoose.model('User', userSchema);

const authenticator = new WalletAuthenticator({
  domain: config.domain,
  uri: config.uri,
  chainId: config.chainId,
  verifyMessage: ethers.verifyMessage,
  checksum: ethers.getAddress,
});

// Challenge issuance is cheap per request but allocates state, so it is limited
// more tightly than verification.
const challengeLimiter = createRateLimiter({ windowMs: 60_000, max: 10 });
const verifyLimiter = createRateLimiter({ windowMs: 60_000, max: 20 });

/** Conservative, and only used to decide whether to store the value at all. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Step 1 — request a single-use challenge. */
app.post('/api/auth/challenge', challengeLimiter, (req, res) => {
  try {
    const { address } = req.body || {};
    return res.json(authenticator.challenge(address));
  } catch (err) {
    if (err instanceof AuthError) {
      return res.status(err.code === 'capacity' ? 503 : 400)
        .json({ error: err.message, code: err.code });
    }
    return res.status(500).json({ error: 'internal error' });
  }
});

/** Step 2 — return the signature over the challenge. */
app.post('/api/connect-wallet', verifyLimiter, async (req, res) => {
  const { address, nonce, signature, email } = req.body || {};

  let authenticated;
  try {
    authenticated = authenticator.verify({ address, nonce, signature });
  } catch (err) {
    if (err instanceof AuthError) {
      // Distinguishable to the client, because a user who cannot tell an
      // expired challenge from a rejected one will retry blindly. The codes
      // reveal nothing an attacker does not already know.
      return res.status(401).json({ error: err.message, code: err.code });
    }
    return res.status(500).json({ error: 'internal error' });
  }

  try {
    const user = await findOrCreateUser(User, ethers.getAddress, {
      address: authenticated.address,
      email: typeof email === 'string' && email.length <= 254 && EMAIL_RE.test(email) ? email : undefined,
    });
    return res.json({
      success: true,
      user: { address: user.address, email: user.email, createdAt: user.createdAt },
    });
  } catch (err) {
    // Storage failure must not be reported as an authentication failure: the
    // two have different responses and conflating them hides outages.
    console.error(`login storage error: ${err.name} ${err.code || ''}`.trim());
    return res.status(500).json({ error: 'storage error' });
  }
});

app.get('/api/health', (req, res) => {
  const mongo = mongoose.connection.readyState === 1;
  res.status(mongo ? 200 : 503).json({ ok: mongo, mongo });
});

// Express's default handler answers with an HTML page and, outside production,
// a stack trace. A malformed or oversized body gets a plain JSON refusal.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  return res.status(status).json({ error: status === 500 ? 'internal error' : 'bad request' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    if (config.crossOriginDenied) {
      console.warn('ALLOWED_ORIGINS is empty: all cross-origin requests will be denied');
    }
  });
}

module.exports = { app, authenticator, User };
