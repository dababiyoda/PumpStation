import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Auth, checkDevice, identity } from './identity.mjs';
import { Fail, need, sha } from './util.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = join(HERE, '..', 'web');
const require = createRequire(import.meta.url);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp' };
/** Pinned packages from node_modules, by exact path. Nothing loads from another origin. */
const PKG = join(dirname(require.resolve('chess.js/package.json')), '..');
const VENDOR = {
  '/vendor/chess.js': join(PKG, 'chess.js/dist/esm/chess.js'),
  '/vendor/qr.js': join(PKG, 'qrcode-generator/dist/qrcode.mjs'),
  '/shared.mjs': join(HERE, 'shared.mjs'),
};
const VENDOR_TREE = { '/vendor/webauthn/': join(PKG, '@simplewebauthn/browser/esm'), '/vendor/icons/': join(PKG, 'lucide/dist/esm/icons') };
const HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; manifest-src 'self'; worker-src 'self'; media-src 'self' blob:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=(self), payment=(), publickey-credentials-get=(self), publickey-credentials-create=(self)',
};
const LIMIT = 1_000_000;

async function readBody(req) {
  const parts = [];
  let n = 0;
  for await (const p of req) {
    n += p.length;
    need(n <= LIMIT, 'TOO_BIG', 'That is too large to send.', 'Eso es demasiado grande para enviar.', { status: 413 });
    parts.push(p);
  }
  return Buffer.concat(parts).toString('utf8');
}
const parse = (text) => {
  try {
    const v = JSON.parse(text || '{}');
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch {}
  throw new Fail('INPUT', 'That request was not readable.', 'No se pudo leer la solicitud.', { status: 400 });
};

/**
 * One server for every kind of client. A browser session arrives as a strict same-site cookie. Other
 * clients present the same session as a bearer token. Either way each write also carries a signature from
 * the enrolled device key, so a stolen cookie or token alone cannot act.
 */
export function serve(engine, { port = 0, host = '127.0.0.1', tick = 1000, perMinute = 900 } = {}) {
  const auth = new Auth(engine);
  const streams = new Set();
  const buckets = new Map();
  const throttle = (key) => {
    const now = Date.now();
    const b = buckets.get(key) ?? { at: now, left: perMinute };
    b.left = Math.min(perMinute, b.left + ((now - b.at) * perMinute) / 60_000);
    b.at = now;
    buckets.set(key, b);
    if (buckets.size > 20_000) buckets.delete(buckets.keys().next().value);
    need(b.left >= 1, 'SLOW_DOWN', 'Too many requests. Wait a moment.', 'Demasiadas solicitudes. Espera un momento.', { status: 429 });
    b.left -= 1;
  };
  const sessionOf = (req) => {
    const bearer = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? '')?.[1];
    const cookie = /(?:^|;\s*)ps=([\w-]{43})/.exec(req.headers.cookie ?? '')?.[1];
    const raw = bearer ?? cookie;
    return { sid: raw && sha(raw), viaCookie: !bearer };
  };
  const send = (res, status, body, more = {}) => {
    const text = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(status, { ...HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store', ...more });
    res.end(text);
  };
  const cookie = (token, maxAge) => ({ 'set-cookie': `ps=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${engine.origin.startsWith('https') ? '; Secure' : ''}` });

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const hostOk = [new URL(engine.origin).host, ...(engine.config.hosts ?? [])].includes(req.headers.host);
    need(hostOk, 'HOST', 'Unknown host.', 'Servidor desconocido.', { status: 421 });
    const { sid, viaCookie } = sessionOf(req);
    throttle(sid ?? 'ip:' + req.socket.remoteAddress);
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      need(origin ? origin === engine.origin : !viaCookie || !sid, 'ORIGIN', 'This request came from another site.', 'Esta solicitud vino de otro sitio.', { status: 403 });
      need((req.headers['content-type'] ?? '').startsWith('application/json'), 'INPUT', 'Send JSON.', 'Envía JSON.', { status: 415 });
      const text = await readBody(req);
      const body = parse(text);
      if (url.pathname === '/api/do') {
        const s = sid && identity.session(engine.db, sid, engine.now());
        if (s) checkDevice(s, engine.origin, body.op, text, req.headers['x-ps-sig']);
        return send(res, 200, engine.exec({ session: sid }, { op: body.op, name: body.name, input: body.input, as: body.as }));
      }
      const m = /^\/api\/auth\/([a-z-]+)$/.exec(url.pathname);
      if (m && Object.hasOwn(auth.routes, m[1])) {
        let session;
        if (auth.signedIn.has(m[1])) {
          session = identity.session(engine.db, sid, engine.now());
          need(session, 'SIGN_IN', 'Sign in first.', 'Inicia sesión primero.', { status: 401 });
        }
        const out = await auth.routes[m[1]](body, session);
        if (!out.token) return send(res, 200, out);
        const { token, ...rest } = out;
        // Browsers keep the token where scripts cannot read it. Only a client that asks gets it in the body.
        return send(res, 200, req.headers['x-ps-client'] ? { ...rest, token } : rest, cookie(token, rest.mode === 'shared' ? 1800 : 2_592_000));
      }
      const own = engine.routes?.['POST ' + url.pathname];
      if (own) return send(res, 200, await own({ body, text, headers: req.headers, sid, engine }));
      throw new Fail('UNKNOWN', 'Nothing is here.', 'No hay nada aquí.', { status: 404 });
    }
    need(req.method === 'GET' || req.method === 'HEAD', 'METHOD', 'Not supported.', 'No compatible.', { status: 405 });
    const v = /^\/api\/view\/([a-zA-Z.]+)$/.exec(url.pathname);
    if (v) return send(res, 200, engine.view({ session: sid }, v[1], parse(url.searchParams.get('q') ?? '{}'), url.searchParams.get('as') ?? undefined));
    if (url.pathname === '/api/contract') return send(res, 200, engine.contract());
    if (url.pathname === '/api/health') return send(res, 200, { ok: true, at: engine.now(), paused: engine.db.all('SELECT name,reason_en,reason_es,at FROM switches') });
    if (url.pathname === '/api/events') {
      const s = sid && identity.session(engine.db, sid, engine.now());
      need(s, 'SIGN_IN', 'Sign in first.', 'Inicia sesión primero.', { status: 401 });
      need(streams.size < 2000, 'BUSY', 'Too many open pages.', 'Demasiadas páginas abiertas.', { status: 503 });
      res.writeHead(200, { ...HEADERS, 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write('retry: 2000\n\n');
      let queued = false;
      const w = {
        person: s.person,
        fn: () => {
          if (queued) return;
          queued = true;
          setTimeout(() => ((queued = false), res.write('data: 1\n\n')), 60).unref();
        },
      };
      engine.watchers.add(w);
      streams.add(res);
      const beat = setInterval(() => res.write(': \n\n'), 20_000);
      beat.unref();
      req.on('close', () => (clearInterval(beat), engine.watchers.delete(w), streams.delete(res)));
      return;
    }
    const own = engine.routes?.['GET ' + url.pathname];
    if (own) {
      const out = await own({ url, sid, engine });
      return send(res, out.status ?? 200, out.body, { 'content-type': out.type ?? 'application/json', ...(out.headers ?? {}) });
    }
    need(!url.pathname.startsWith('/api/'), 'UNKNOWN', 'Nothing is here.', 'No hay nada aquí.', { status: 404 });
    let file = VENDOR[url.pathname];
    const tree = Object.keys(VENDOR_TREE).find((k) => url.pathname.startsWith(k));
    if (tree) {
      file = normalize(join(VENDOR_TREE[tree], url.pathname.slice(tree.length)));
      need(file.startsWith(VENDOR_TREE[tree] + sep) && file.endsWith('.js') && existsSync(file), 'UNKNOWN', 'Nothing is here.', 'No hay nada aquí.', { status: 404 });
    }
    if (!file) {
      const rel = normalize(decodeURIComponent(url.pathname)).replace(/^[/\\]+/, '');
      file = join(WEB, rel || 'index.html');
      need(file.startsWith(WEB + sep) && !rel.includes('\0'), 'UNKNOWN', 'Nothing is here.', 'No hay nada aquí.', { status: 404 });
      if (!extname(file) || !existsSync(file)) need(!extname(rel), 'UNKNOWN', 'Nothing is here.', 'No hay nada aquí.', { status: 404 });
      if (!extname(file)) file = join(WEB, 'index.html');
    }
    send(res, 200, await readFile(file), { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache', ...(url.pathname === '/sw.js' && { 'service-worker-allowed': '/' }) });
  }
  const server = createServer((req, res) =>
    handle(req, res).catch((e) => {
      if (res.headersSent) return res.end();
      if (e instanceof Fail) return send(res, e.status, e.toJSON());
      // Internal details stay in the operator's log. The person gets something they can act on.
      const ref = sha(String(e.stack) + engine.now()).slice(0, 8);
      if (!engine.config.quiet) console.error(ref, e);
      send(res, 500, { error: { code: 'INTERNAL', en: `Something went wrong here. Nothing was changed. Reference ${ref}.`, es: `Algo falló de nuestro lado. Nada cambió. Referencia ${ref}.` } });
    })
  );
  server.headersTimeout = 10_000;
  server.requestTimeout = 20_000;
  let busy = false;
  const timer = setInterval(async () => {
    if (busy || engine.closed) return;
    busy = true;
    try {
      engine.sweep();
      await engine.drain();
    } catch (e) {
      if (!engine.config.quiet) console.error('worker', e.message);
    } finally {
      busy = false;
    }
  }, tick);
  timer.unref();
  return new Promise((ok, no) => {
    server.on('error', no);
    server.listen(port, host, () => {
      const at = server.address().port;
      if (!port) engine.origin = `http://localhost:${at}`;
      auth.rp.id = new URL(engine.origin).hostname;
      ok({
        port: at,
        url: engine.origin,
        async close() {
          clearInterval(timer);
          for (const s of streams) s.end();
          server.closeAllConnections();
          await new Promise((r) => server.close(r));
        },
      });
    });
  });
}
