import { accountCodes, accountsBySecret } from './lib/accounts.mjs';
import { recover } from './lib/recovery.mjs';
import { createServer } from 'node:http';
import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { initial, apply, project, roster } from './lib/domain.mjs';
import { Store } from './lib/store.mjs';

const assets = new Map([
  ['/', 'web/index.html'],
  ...[
    'app.js',
    'style.css',
    'river.svg',
    'learn.js',
    'learn.css',
    'collective.js',
    'collective.css',
    'games.js',
    'games.css',
    'crew.js',
    'assets.js',
    'deals.js',
    'machines.js',
    'meet.js',
  ].map((f) => ['/' + f, 'web/' + f]),
  ['/icons.js', 'node_modules/lucide/dist/umd/lucide.min.js'],
  ['/chess.js', 'node_modules/chess.js/dist/esm/chess.js'],
  ['/qr.js', 'node_modules/qrcode-generator/dist/qrcode.mjs'],
]);
const mime = {
  html: 'text/html',
  svg: 'image/svg+xml',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
};
const root = (path) => new URL(path, import.meta.url);
const authorize = (ok, code = 403) => {
  if (!ok) throw Object.assign(new Error('Request refused'), { status: code });
};
async function parse(req) {
  const chunks = [];
  let n = 0;
  for await (const b of req) {
    n += b.length;
    authorize(n <= 16384, 413);
    chunks.push(b);
  }
  const body = JSON.parse(Buffer.concat(chunks).toString());
  authorize(body && typeof body === 'object' && !Array.isArray(body), 400);
  return body;
}

export function makeServer(path = ':memory:', { accounts, extra = 0 } = {}) {
  const independent = accounts !== undefined;
  if (extra && (!independent || path !== ':memory:')) throw Error('In-memory lab only.');
  const lookup = independent ? accountsBySecret(accounts, extra) : null;
  const mode = independent ? 'accounts' : 'tutorial';
  const db = new Store(path, { ...initial(Date.now(), extra), mode });
  if ((db.read().state.mode ?? 'tutorial') !== mode) {
    db.close();
    throw new Error('Tutorial and independent accounts require separate databases');
  }
  // The read model follows committed events. An EVM outage can only disable
  // proof display. No mirror result can authorize a debit or block a remedy.
  let bridge,
    quarantined = false;
  async function mirror(history) {
    authorize(!quarantined, 503);
    bridge ??= import('./chain/bridge.mjs').then((m) => m.createBridge(db.fingerprint));
    try {
      const view = await bridge;
      await view.sync(history);
      return view;
    } catch {
      quarantined = true;
      throw Object.assign(Error('Mirror unavailable'), { status: 503 });
    }
  }
  function follow() {
    if (bridge && !quarantined) void mirror(db.receipts()).catch(() => {});
  }
  function sweep() {
    try {
      if (recover(db)) follow();
    } catch {
      console.error('Deadline recovery paused. Verify the store and system clock.');
    }
  }
  sweep();
  const timer = setInterval(sweep, 15000);
  timer.unref();
  const grants = new Map();
  const server = createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address().port;
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=(), payment=()');
    function json(code, x) {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(x));
    }
    try {
      authorize(req.headers.host === host);
      if (req.method === 'GET' && req.url === '/mode') return json(200, { mode });
      if (req.method === 'GET' && assets.has(req.url)) {
        const file = assets.get(req.url);
        const bytes = readFileSync(root(file));
        res.writeHead(200, { 'Content-Type': mime[file.split('.').pop()] + '; charset=utf-8' });
        return res.end(bytes);
      }
      authorize(
        req.method === 'POST' &&
          ['/login', '/demo', '/read', '/act', '/revoke', '/attest'].includes(req.url),
        404
      );
      authorize(
        req.headers.origin === 'http://' + host &&
          req.headers['content-type'] === 'application/json'
      );
      const body = await parse(req);
      const now = Date.now();
      for (const [k, g] of grants) if (g.expires <= now) grants.delete(k);
      if (req.url === '/demo' || req.url === '/login') {
        authorize((req.url === '/login') === independent);
        authorize(grants.size < 128, 429);
        if (independent) authorize(Object.keys(body).length === 2 && !Object.hasOwn(body, 'actor'));
        const actor = independent ? lookup(body.code) : body.actor;
        authorize(
          typeof actor === 'string' &&
            Object.hasOwn(roster(extra), actor) &&
            body.publicKey?.kty === 'EC' &&
            body.publicKey.crv === 'P-256' &&
            !body.publicKey.d
        );
        const key = createPublicKey({ key: body.publicKey, format: 'jwk' });
        const token = randomBytes(32).toString('base64url');
        const expires = now + 30 * 60_000;
        grants.set(token, { key, actor, expires });
        return json(200, { token, expires, fingerprint: db.fingerprint });
      }
      const grant = grants.get(body.token);
      authorize(grant, 401);
      const envelope = JSON.stringify(['ps.demo.v1', host, req.url, body.token, body.data]);
      authorize(
        verify(
          'sha256',
          Buffer.from(envelope),
          { key: grant.key, dsaEncoding: 'ieee-p1363' },
          Buffer.from(body.signature, 'base64url')
        )
      );
      const { actor } = grant;
      authorize(!Object.hasOwn(body.data, 'actor') && !Object.hasOwn(body, 'actor'));
      if (req.url === '/revoke') {
        grants.delete(body.token);
        return json(200, { revoked: true });
      }
      if (req.url === '/act') {
        const { version, key, command } = body.data;
        authorize(grant.expires > Date.now(), 401);
        let result;
        try {
          result = db.commit({ version, actor, key, command }, (...args) => {
            authorize(grants.get(body.token) === grant && grant.expires > Date.now(), 401);
            return apply(...args);
          });
        } catch (e) {
          if (e.status) throw e;
          if (e.code === 'STALE' || e.code === 'REPLAY') return json(409, { error: e.code });
          if (e.code === 'INTEGRITY' || e.code?.startsWith('ERR_SQLITE')) throw e;
          return json(422, { error: e.code || e.message });
        }
        follow();
        return json(200, result);
      }
      const { version, state } = db.read();
      if (req.url === '/attest') {
        // No external RPC. Never accept caller-provided receipts or issuer keys.
        const history = db.receipts();
        const bought = history.find((r) => r.version === body.data.version);
        const gift = bought?.type === 'event.accept';
        authorize(
          gift
            ? bought.actor === actor
            : bought?.subject === actor && ['event.buy', 'gig.approve'].includes(bought.type)
        );
        const ref = gift ? bought.ref.replace(/-gift-\d+$/, '') : bought.ref;
        if (gift || bought.type === 'event.buy') {
          const event = state.events.find((e) => e.passes.some((p) => p.id === ref));
          const pass = event?.passes.find((p) => p.id === ref);
          authorize(
            pass &&
              (!pass.offer || now >= pass.offer.expires) &&
              pass.holder === actor &&
              pass.status !== 'refunded' &&
              event.status === 'open' &&
              (pass.status === 'used' || now < event.starts + 14400000),
            422
          );
        }
        authorize(history.length === version, 409);
        const model = await mirror(history);
        authorize(db.read().version === version, 409);
        const proof = model.proof(ref, version);
        authorize(proof.status !== 'void', 422);
        authorize(grants.has(body.token) && grant.expires > Date.now(), 401);
        authorize(db.read().version === version, 409);
        return json(200, proof);
      }
      if (body.data.since === version) return json(200, { version });
      const view = project(state, actor);
      view.mode = mode;
      const passes = new Set(view.events.flatMap((e) => e.passes.map((p) => p.id)));
      const receipts = db
        .receipts()
        .filter(
          (r) =>
            r.version <= version &&
            (r.actor === actor ||
              r.subject === actor ||
              (r.type === 'gig.expire' &&
                view.gigs.some((g) => g.id === r.ref && [g.owner, g.worker].includes(actor))) ||
              (['event.checkin', 'event.scan'].includes(r.type) && passes.has(r.ref)) ||
              (r.type === 'pos.pay' && view.requests.some((q) => q.id === r.ref)))
        );
      return json(200, { ...view, version, receipts, fingerprint: db.fingerprint });
    } catch (e) {
      const status = e.status || (e instanceof SyntaxError || e instanceof TypeError ? 400 : 500);
      json(status, {
        error:
          status === 500 ? 'Store unavailable. Stop and verify local data.' : 'Request refused',
      });
    }
  });
  if (process.argv.includes('--mirror'))
    void mirror(db.receipts()).catch(() => console.error('Local mirror quarantined.'));
  server.on('close', () => {
    clearInterval(timer);
    grants.clear();
    db.close();
  });
  server.issuerPin = db.fingerprint;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync(root('data/'), { recursive: true, mode: 0o700 });
  const accounts = process.argv.includes('--accounts') ? accountCodes() : undefined;
  const file = accounts ? 'data/accounts.sqlite' : 'data/community.sqlite';
  const server = makeServer(fileURLToPath(root(file)), { accounts });
  server.listen(Number(process.env.PORT || (accounts ? 4318 : 4317)), '127.0.0.1', () => {
    console.log('Practice mode · ' + (accounts ? 'Independent accounts' : 'Tutorial'));
    console.log('Simulated funds only · http://127.0.0.1:' + server.address().port);
    console.log('Local issuer pin · ' + server.issuerPin);
    if (accounts) {
      const codes = root('data/practice-' + randomBytes(8).toString('hex') + '.key');
      writeFileSync(codes, JSON.stringify(accounts, null, 2), { flag: 'wx', mode: 0o600 });
      console.log(
        'Operator only. Synthetic codes rotate on restart. Read privately at ' +
          fileURLToPath(codes)
      );
      function cleanup() {
        try {
          unlinkSync(codes);
        } catch {}
      }
      process.once('exit', cleanup);
      for (const signal of ['SIGTERM', 'SIGINT'])
        process.once(signal, () => server.close(() => process.exit(0)));
    }
  });
}
