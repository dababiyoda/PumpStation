import { createServer } from 'node:http';
import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { initial, apply, project, people } from './lib/domain.mjs';
import { Store } from './lib/store.mjs';
import { sweep } from './lib/sweep.mjs';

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

export function makeServer(path = ':memory:') {
  const db = new Store(path, initial());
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
      if (req.method === 'GET' && assets.has(req.url)) {
        const file = assets.get(req.url);
        const bytes = readFileSync(root(file));
        res.writeHead(200, { 'Content-Type': mime[file.split('.').pop()] + '; charset=utf-8' });
        return res.end(bytes);
      }
      authorize(
        req.method === 'POST' && ['/demo', '/read', '/act', '/revoke', '/attest'].includes(req.url),
        404
      );
      authorize(
        req.headers.origin === 'http://' + host && req.headers['content-type'] === 'application/json'
      );
      const body = await parse(req);
      const now = Date.now();
      for (const [k, g] of grants) if (g.expires <= now) grants.delete(k);
      // Any local operator may explicitly select a fixture. The device signature
      // binds subsequent requests to the selected role, never to a real person.
      if (req.url === '/demo') {
        authorize(grants.size < 128, 429);
        authorize(
          typeof body.actor === 'string' &&
            Object.hasOwn(people, body.actor) &&
            body.publicKey?.kty === 'EC' &&
            body.publicKey.crv === 'P-256' &&
            !body.publicKey.d
        );
        const key = createPublicKey({ key: body.publicKey, format: 'jwk' });
        const token = randomBytes(32).toString('base64url');
        const expires = now + 30 * 60_000;
        grants.set(token, { key, actor: body.actor, expires });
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
        return json(200, result);
      }
      const { version, state } = db.read();
      if (req.url === '/attest') {
        // No external RPC. Never accept caller-provided receipts or issuer keys.
        const history = db.receipts();
        const bought = history.find((r) => r.version === body.data.version);
        authorize(bought?.subject === actor && ['event.buy', 'gig.approve'].includes(bought.type));
        const checkin = history.find((r) => r.type === 'event.checkin' && r.ref === bought.ref);
        if (bought.type === 'event.buy') {
          const event = state.events.find((e) => e.passes.some((p) => p.id === bought.ref));
          const pass = event?.passes.find((p) => p.id === bought.ref);
          authorize(
            pass &&
              pass.holder === actor &&
              pass.status !== 'refunded' &&
              event.status === 'open' &&
              (checkin || now < event.starts + 14400000),
            422
          );
        }
        const { attest } = await import('./chain/lab.mjs');
        const proof = await attest(db.fingerprint, bought, checkin);
        authorize(grants.has(body.token) && grant.expires > Date.now(), 401);
        authorize(db.read().version === version, 409);
        return json(200, proof);
      }
      if (body.data.since === version) return json(200, { version });
      const view = project(state, actor);
      const passes = new Set(view.events.flatMap((e) => e.passes.map((p) => p.id)));
      const receipts = db
        .receipts()
        .filter(
          (r) =>
            r.version <= version &&
            (r.actor === actor ||
              r.subject === actor ||
              (r.type === 'event.checkin' && passes.has(r.ref)) ||
              (r.type === 'pos.pay' && view.requests.some((q) => q.id === r.ref)))
        );
      return json(200, { ...view, version, receipts, fingerprint: db.fingerprint });
    } catch (e) {
      const status = e.status || (e instanceof SyntaxError || e instanceof TypeError ? 400 : 500);
      json(status, {
        error: status === 500 ? 'Store unavailable. Stop and verify local data.' : 'Request refused',
      });
    }
  });
  // Visibility only. Commands enforce the same deadlines if this never runs.
  const timer = setInterval(() => {
    try {
      sweep(db);
    } catch (e) {
      console.error('Deadline sweep will retry:', e.code || e.message);
    }
  }, 15_000);
  timer.unref();
  server.on('close', () => {
    clearInterval(timer);
    grants.clear();
    db.close();
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync(root('data/'), { recursive: true, mode: 0o700 });
  const server = makeServer(fileURLToPath(root('data/community.sqlite')));
  server.listen(Number(process.env.PORT || 4317), '127.0.0.1', () => {
    console.log('Simulated funds only · http://127.0.0.1:' + server.address().port);
  });
}
