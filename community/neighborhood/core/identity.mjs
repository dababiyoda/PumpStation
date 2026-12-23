import { createPublicKey, randomBytes, randomInt, scrypt, timingSafeEqual, verify } from 'node:crypto';
import { promisify } from 'node:util';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { B, E, HANDLE, HEX, I, ID, L, LANG, O, Opt, S, T } from './fields.mjs';
import { DAY, HOUR, MIN, Fail, fail, id, need, sha, token, uuid } from './util.mjs';

/**
 * Who is acting, on which device, for whom, and with how much power right now.
 *
 * Holding a wallet, naming a fixture, sharing a browser, ticking an "agent" box or switching a screen
 * creates nothing here. Reviewer and operator roles are written only by the local console (bin/console.mjs),
 * never by any HTTP request.
 */
const kdf = promisify(scrypt);
const KDF = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const hashPass = async (pass, salt = randomBytes(16)) => `${salt.toString('base64url')}.${(await kdf(pass.normalize('NFKC'), salt, 32, KDF)).toString('base64url')}`;
async function checkPass(pass, stored) {
  const [salt, want] = (stored ?? `${'A'.repeat(22)}.${'A'.repeat(43)}`).split('.');
  const got = await kdf(pass.normalize('NFKC'), Buffer.from(salt, 'base64url'), 32, KDF);
  const w = Buffer.from(want, 'base64url');
  return w.length === got.length && timingSafeEqual(got, w) && !!stored;
}
const JWK = O({ kty: E('EC'), crv: E('P-256'), x: S(43, 43, { pattern: /^[\w-]{43}$/ }), y: S(43, 43, { pattern: /^[\w-]{43}$/ }) });
const PASS = S(12, 200);
export const ORG_SCOPES = ['hire', 'sell', 'work', 'inventory', 'treasury', 'scan', 'publish', 'staff', 'govern', 'agents'];
/** What a new device or session may touch. Money and account security are earned back by re-verification. */
const MODES = { full: ['browse', 'social', 'work', 'money', 'security', 'exit'], shared: ['browse', 'social', 'work', 'money', 'exit'], recovered: ['browse', 'social', 'work', 'exit'] };

const SQL = `
CREATE TABLE principals(id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('person','org','household','group','agent','device','service','campaign')), handle TEXT NOT NULL UNIQUE, name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL DEFAULT 'en', area TEXT NOT NULL DEFAULT '', sponsor TEXT REFERENCES principals(id), disclosure TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, closed_at INTEGER) STRICT;
CREATE TABLE credentials(id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES principals(id), type TEXT NOT NULL CHECK(type IN ('passkey','passphrase')), secret TEXT NOT NULL, counter INTEGER NOT NULL DEFAULT 0, label TEXT NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER, revoked_at INTEGER) STRICT;
CREATE INDEX credentials_person ON credentials(person);
CREATE TABLE devices(id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES principals(id), jwk TEXT NOT NULL, label TEXT NOT NULL, created_at INTEGER NOT NULL, revoked_at INTEGER, UNIQUE(person,jwk)) STRICT;
CREATE TABLE sessions(id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES principals(id), device TEXT NOT NULL REFERENCES devices(id), mode TEXT NOT NULL CHECK(mode IN ('full','shared','recovered')), created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, verified_at INTEGER NOT NULL, full_at INTEGER, revoked_at INTEGER) STRICT;
CREATE INDEX sessions_person ON sessions(person);
CREATE TABLE challenges(id TEXT PRIMARY KEY, purpose TEXT NOT NULL, person TEXT, value TEXT NOT NULL, expires_at INTEGER NOT NULL) STRICT;
CREATE TABLE attempts(key TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE INDEX attempts_key ON attempts(key,at);
CREATE TABLE recovery_codes(person TEXT NOT NULL, hash TEXT NOT NULL, used_at INTEGER, PRIMARY KEY(person,hash)) STRICT;
CREATE TABLE recovery_contacts(person TEXT NOT NULL, contact TEXT NOT NULL REFERENCES principals(id), asked_at INTEGER NOT NULL, accepted_at INTEGER, active_at INTEGER, removed_at INTEGER, PRIMARY KEY(person,contact)) STRICT;
CREATE TABLE recoveries(id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES principals(id), secret TEXT NOT NULL, claim TEXT NOT NULL, opens_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('asking','cancelled','done','expired')), created_at INTEGER NOT NULL) STRICT;
CREATE TABLE recovery_votes(recovery TEXT NOT NULL REFERENCES recoveries(id), contact TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(recovery,contact)) STRICT;
CREATE TABLE roles(person TEXT NOT NULL REFERENCES principals(id), role TEXT NOT NULL CHECK(role IN ('reviewer','operator')), granted_by TEXT NOT NULL, at INTEGER NOT NULL, revoked_at INTEGER, PRIMARY KEY(person,role)) STRICT;
CREATE TABLE members(org TEXT NOT NULL REFERENCES principals(id), person TEXT NOT NULL REFERENCES principals(id), title TEXT NOT NULL, scopes TEXT NOT NULL, added_by TEXT NOT NULL, joined_at INTEGER, ended_at INTEGER, PRIMARY KEY(org,person)) STRICT;
CREATE TABLE eligibility(person TEXT NOT NULL REFERENCES principals(id), key TEXT NOT NULL, source TEXT NOT NULL, at INTEGER NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY(person,key)) STRICT;
CREATE TABLE access_log(id INTEGER PRIMARY KEY, subject TEXT NOT NULL, reader TEXT NOT NULL, what TEXT NOT NULL, ref TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE INDEX access_subject ON access_log(subject);
`;

export const P = {
  get: (db, who) => db.get('SELECT * FROM principals WHERE id=?', who),
  card(db, who) {
    const p = P.get(db, who);
    return p && { id: p.id, kind: p.kind, handle: p.handle, name: p.closed_at ? '—' : p.name, area: p.area, sponsor: p.sponsor ? P.get(db, p.sponsor)?.name : null, disclosure: p.disclosure, closed: !!p.closed_at };
  },
  /** People who may legally act for a principal right now. */
  humans(db, who) {
    const p = P.get(db, who);
    if (!p) return [];
    if (p.kind === 'person') return [p.id];
    const m = db.all('SELECT person FROM members WHERE org=? AND joined_at IS NOT NULL AND ended_at IS NULL', who).map((r) => r.person);
    return [...new Set([...m, ...(p.sponsor ? P.humans(db, p.sponsor) : [])])];
  },
  /** Opening someone's private details always leaves a line that they can read. */
  opened(ctx, who, what, ref) {
    for (const h of P.humans(ctx.db, who)) ctx.db.run('INSERT INTO access_log(subject,reader,what,ref,at) VALUES(?,?,?,?,?)', h, ctx.person, what, ref, ctx.now);
  },
  create(ctx, { kind, handle, name, about = '', lang = 'en', area = '', sponsor = null, disclosure = '' }) {
    const who = id({ person: 'p', org: 'o', household: 'h', group: 'g', agent: 'a', device: 'd', service: 's', campaign: 'c' }[kind]);
    need(!ctx.db.get('SELECT 1 FROM principals WHERE handle=?', handle), 'HANDLE_TAKEN', 'That username is taken.', 'Ese nombre de usuario ya existe.');
    ctx.db.run('INSERT INTO principals(id,kind,handle,name,about,lang,area,sponsor,disclosure,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', who, kind, handle, name, about, lang, area, sponsor, disclosure, ctx.now);
    return who;
  },
};

/** Has this person been shown to meet a requirement? Unknown is never treated as yes. */
export function eligible(db, who, keys, now) {
  const missing = keys.filter((k) => !db.get('SELECT 1 FROM eligibility WHERE person=? AND key=? AND expires_at>?', who, k, now));
  return { ok: !missing.length, missing };
}
export const REQUIREMENTS = {
  adult: { en: 'You confirm you are 18 or older', es: 'Confirmas que tienes 18 años o más', self: true },
  'food-handler': { en: 'Food handler certificate on file', es: 'Certificado de manipulación de alimentos registrado', self: false },
  'licensed-driver': { en: 'Driver licence checked', es: 'Licencia de conducir verificada', self: false },
};

export const identity = {
  session(db, sid, now) {
    if (!sid) return null;
    const s = db.get(
      'SELECT s.*,p.kind,p.closed_at,d.revoked_at AS device_revoked,d.jwk FROM sessions s JOIN principals p ON p.id=s.person JOIN devices d ON d.id=s.device WHERE s.id=?',
      sid
    );
    if (!s || s.revoked_at || s.device_revoked || s.closed_at || s.expires_at <= now) return null;
    if (s.mode === 'recovered' && s.full_at && s.full_at <= now) s.mode = 'full';
    s.machine = ['agent', 'device'].includes(s.kind);
    if (s.machine) s.kind = 'agent';
    return s;
  },
  hasRole: (db, person, role) => !!db.get('SELECT 1 FROM roles WHERE person=? AND role=? AND revoked_at IS NULL', person, role),
  membership(db, org, person) {
    const m = db.get('SELECT * FROM members WHERE org=? AND person=? AND joined_at IS NOT NULL AND ended_at IS NULL', org, person);
    return m && { ...m, scopes: JSON.parse(m.scopes) };
  },
  checkMode(ctx, spec) {
    const s = ctx.session;
    const scope = spec.scope ?? 'browse';
    if (!MODES[s.mode].includes(scope))
      s.mode === 'recovered'
        ? fail('COOLING', 'This account was just recovered. Sending money and changing security open again after the waiting period. Work, appeals and export are open now.', 'Esta cuenta se acaba de recuperar. Enviar dinero y cambiar la seguridad se habilitan después del período de espera. Trabajar, apelar y exportar siguen abiertos.', { status: 403, detail: { until: s.full_at } })
        : fail('SHARED_DEVICE', 'On a shared phone you cannot change account security. Use your own device.', 'En un teléfono compartido no puedes cambiar la seguridad de la cuenta. Usa tu propio dispositivo.', { status: 403 });
    ctx.stepUp = (why) => {
      const window = s.mode === 'shared' ? 2 * MIN : 10 * MIN;
      if (s.kind !== 'agent' && ctx.now - s.verified_at >= window)
        fail('STEP_UP', 'Confirm it is you to continue.', 'Confirma que eres tú para continuar.', { status: 401, detail: why });
    };
    if (spec.stepUp || (s.mode === 'shared' && scope === 'money')) ctx.stepUp('action');
  },
};

/** The statement a device signs for every write. The op id makes a captured request useless twice. */
export const writeStatement = (origin, sid, op, bodyHash) => ['ps.do.v2', origin, sid, op, bodyHash].join('\n');
export function checkDevice(session, origin, op, body, signature) {
  const ok =
    typeof signature === 'string' &&
    verify('sha256', Buffer.from(writeStatement(origin, session.id, op, sha(body))), { key: createPublicKey({ key: JSON.parse(session.jwk), format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'));
  need(ok, 'DEVICE', 'This request was not signed by your enrolled device.', 'Esta solicitud no fue firmada por tu dispositivo registrado.', { status: 401 });
}

function openSession(ctx, person, { jwk, label, shared, mode, full_at = null }) {
  const { db, now } = ctx;
  const key = JSON.stringify(JWK.check(jwk, 'device'));
  let device = db.get('SELECT * FROM devices WHERE person=? AND jwk=?', person, key);
  need(!device?.revoked_at, 'DEVICE_REVOKED', 'This device was removed from the account.', 'Este dispositivo fue retirado de la cuenta.', { status: 401 });
  if (!device) {
    device = { id: id('dev') };
    db.run('INSERT INTO devices(id,person,jwk,label,created_at) VALUES(?,?,?,?,?)', device.id, person, key, label, now);
    if (db.val('SELECT COUNT(*) FROM devices WHERE person=?', person) > 1) ctx.notify(person, device.id, 'security', `New device signed in: ${label}. If this was not you, remove it now.`, `Nuevo dispositivo conectado: ${label}. Si no fuiste tú, retíralo ahora.`);
  }
  const raw = token();
  const sid = sha(raw);
  db.run('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,NULL)', sid, person, device.id, mode ?? (shared ? 'shared' : 'full'), now, now + (shared ? 30 * MIN : 30 * DAY), now, full_at);
  ctx.once = { token: raw };
  return { sid, person, mode: mode ?? (shared ? 'shared' : 'full') };
}
const DEVICE = { device: JWK, label: Opt(S(1, 60), 'Phone'), shared: Opt(B, false) };
const usernamePasswordWrong = () => fail('LOGIN', 'That username and passphrase do not match.', 'El usuario y la frase no coinciden.', { status: 401 });

/** Sign-up, sign-in and recovery. These run before a session exists, so each checks its own proof. */
export class Auth {
  constructor(engine) {
    this.engine = engine;
    this.rp = { id: new URL(engine.origin).hostname, name: 'PumpStation' };
  }
  #throttle(key, max = 5, window = 15 * MIN) {
    const { db } = this.engine;
    const now = this.engine.now();
    db.tx(() => {
      db.run('DELETE FROM attempts WHERE at<?', now - DAY);
      need(db.val('SELECT COUNT(*) FROM attempts WHERE key=? AND at>?', key, now - window) < max, 'SLOW_DOWN', 'Too many tries. Wait 15 minutes, or use a passkey or a recovery code.', 'Demasiados intentos. Espera 15 minutos o usa una llave de acceso o un código de recuperación.', { status: 429 });
      db.run('INSERT INTO attempts VALUES(?,?)', key, now);
    });
  }
  #challenge(purpose, person, value) {
    const { db } = this.engine;
    const c = id('ch');
    const now = this.engine.now();
    db.tx(() => {
      db.run('DELETE FROM challenges WHERE expires_at<?', now);
      need(db.val('SELECT COUNT(*) FROM challenges') < 5000, 'BUSY', 'Too many sign-ins at once. Try again in a minute.', 'Demasiados inicios de sesión a la vez. Intenta en un minuto.', { status: 503 });
      db.run('INSERT INTO challenges VALUES(?,?,?,?,?)', c, purpose, person, JSON.stringify(value), now + 5 * MIN);
    });
    return c;
  }
  /** A challenge is spent before its answer is checked, so it can never be tried twice. */
  #spend(c, purpose) {
    const { db } = this.engine;
    const row = db.tx(() => {
      const r = db.get('SELECT * FROM challenges WHERE id=? AND purpose=?', String(c), purpose);
      if (r) db.run('DELETE FROM challenges WHERE id=?', r.id);
      return r;
    });
    need(row && row.expires_at > this.engine.now(), 'CHALLENGE', 'That request expired. Start again.', 'Esa solicitud venció. Empieza de nuevo.', { status: 401 });
    return { ...row, value: JSON.parse(row.value) };
  }
  #commit(name, fn) {
    return this.engine.system('auth.' + name, uuid(), fn, 'visitor');
  }
  routes = {
    signup: async (body) => {
      const f = O({ handle: HANDLE, name: S(1, 60), lang: Opt(LANG, 'en'), passphrase: PASS, ...DEVICE }).check(body, '');
      const secret = await hashPass(f.passphrase);
      return this.#commit('signup', (ctx) => {
        const who = P.create(ctx, { kind: 'person', handle: f.handle, name: f.name, lang: f.lang });
        ctx.actor = ctx.person = who;
        ctx.db.run('INSERT INTO credentials(id,person,type,secret,label,created_at) VALUES(?,?,?,?,?,?)', id('cr'), who, 'passphrase', secret, 'Passphrase', ctx.now);
        ctx.hook('person.created', who);
        ctx.emit({ who });
        return openSession(ctx, who, { jwk: f.device, label: f.label, shared: f.shared });
      });
    },
    login: async (body) => {
      const f = O({ handle: S(1, 24), passphrase: S(1, 200), ...DEVICE }).check(body, '');
      this.#throttle('login:' + f.handle);
      const { db } = this.engine;
      const c = db.get("SELECT c.* FROM credentials c JOIN principals p ON p.id=c.person WHERE p.handle=? AND p.kind='person' AND p.closed_at IS NULL AND c.type='passphrase' AND c.revoked_at IS NULL ORDER BY c.created_at DESC", f.handle);
      if (!(await checkPass(f.passphrase, c?.secret))) usernamePasswordWrong();
      return this.#commit('login', (ctx) => {
        need(!ctx.db.val('SELECT revoked_at FROM credentials WHERE id=?', c.id), 'LOGIN', 'That passphrase was replaced.', 'Esa frase fue reemplazada.', { status: 401 });
        ctx.db.run('DELETE FROM attempts WHERE key=?', 'login:' + f.handle);
        ctx.db.run('UPDATE credentials SET used_at=? WHERE id=?', ctx.now, c.id);
        ctx.actor = ctx.person = c.person;
        return openSession(ctx, c.person, { jwk: f.device, label: f.label, shared: f.shared });
      });
    },
    'passkey-start': async (body) => {
      const f = O({ handle: Opt(HANDLE), name: Opt(S(1, 60)), lang: Opt(LANG, 'en') }).check(body, '');
      need(f.handle && f.name, 'INPUT', 'Choose a username and a name.', 'Elige un usuario y un nombre.', { status: 400 });
      need(!this.engine.db.get('SELECT 1 FROM principals WHERE handle=?', f.handle), 'HANDLE_TAKEN', 'That username is taken.', 'Ese nombre de usuario ya existe.');
      const options = await this.#creation(f.handle, f.name, []);
      return { ticket: this.#challenge('passkey-signup', null, { challenge: options.challenge, ...f }), options };
    },
    'passkey-finish': async (body) => {
      const f = O({ ticket: S(1, 80), ...DEVICE }).check(omit(body, 'response'), '');
      const c = this.#spend(f.ticket, 'passkey-signup');
      const cred = await this.#registered(body.response, c.value.challenge);
      return this.#commit('signup', (ctx) => {
        const who = P.create(ctx, { kind: 'person', handle: c.value.handle, name: c.value.name, lang: c.value.lang });
        ctx.actor = ctx.person = who;
        savePasskey(ctx, who, cred, f.label);
        ctx.hook('person.created', who);
        ctx.emit({ who });
        return openSession(ctx, who, { jwk: f.device, label: f.label, shared: f.shared });
      });
    },
    'passkey-login-start': async () => {
      const options = await generateAuthenticationOptions({ rpID: this.rp.id, userVerification: 'required' });
      return { ticket: this.#challenge('passkey-login', null, { challenge: options.challenge }), options };
    },
    'passkey-login': async (body) => {
      const f = O({ ticket: S(1, 80), ...DEVICE }).check(omit(body, 'response'), '');
      const c = this.#spend(f.ticket, 'passkey-login');
      const row = await this.#asserted(body.response, c.value.challenge);
      return this.#commit('login', (ctx) => {
        ctx.actor = ctx.person = row.person;
        usePasskey(ctx, row);
        return openSession(ctx, row.person, { jwk: f.device, label: f.label, shared: f.shared });
      });
    },
    /** One saved recovery code replaces the sign-in secret. Money out and security stay closed for 24 hours. */
    'recover-code': async (body) => {
      const f = O({ handle: HANDLE, code: S(8, 40), passphrase: PASS, ...DEVICE }).check(body, '');
      this.#throttle('recover:' + f.handle);
      const secret = await hashPass(f.passphrase);
      return this.#commit('recover', (ctx) => {
        const who = ctx.db.val("SELECT id FROM principals WHERE handle=? AND kind='person' AND closed_at IS NULL", f.handle);
        const hit = who && ctx.db.get('SELECT * FROM recovery_codes WHERE person=? AND hash=? AND used_at IS NULL', who, sha(`${who}:${f.code.toUpperCase().replace(/[^A-Z0-9]/g, '')}`));
        need(hit, 'LOGIN', 'That username and recovery code do not match.', 'El usuario y el código no coinciden.', { status: 401 });
        ctx.db.run('UPDATE recovery_codes SET used_at=? WHERE person=? AND hash=?', ctx.now, who, hit.hash);
        ctx.actor = ctx.person = who;
        return takeBack(ctx, who, secret, f);
      });
    },
    /** Ask trusted contacts. Any signed-in device can cancel during the wait, so nobody is replaced silently. */
    'recover-ask': async (body) => {
      const f = O({ handle: HANDLE, passphrase: PASS }).check(body, '');
      this.#throttle('recover:' + f.handle);
      const secret = await hashPass(f.passphrase);
      const claim = token();
      const r = this.#commit('recover.ask', (ctx) => {
        const who = ctx.db.val("SELECT id FROM principals WHERE handle=? AND kind='person' AND closed_at IS NULL", f.handle);
        const contacts = who ? activeContacts(ctx.db, who, ctx.now) : [];
        // The same answer either way, so this cannot be used to discover who has an account.
        if (contacts.length < 3) return { waitHours: 24 };
        ctx.db.run("UPDATE recoveries SET state='cancelled' WHERE person=? AND state='asking'", who);
        const rid = id('rec');
        ctx.db.run("INSERT INTO recoveries VALUES(?,?,?,?,?,?,'asking',?)", rid, who, secret, sha(claim), ctx.now + DAY, ctx.now + 7 * DAY, ctx.now);
        for (const c of contacts) ctx.notify(c, rid, 'recovery', `${P.get(ctx.db, who).name} may have lost their phone and asked for your help. Call them before you approve.`, `${P.get(ctx.db, who).name} quizá perdió su teléfono y pidió tu ayuda. Llámale antes de aprobar.`);
        ctx.notify(who, rid, 'security', 'Someone asked to recover this account with your trusted contacts. If it was not you, cancel it now.', 'Alguien pidió recuperar esta cuenta con tus contactos de confianza. Si no fuiste tú, cancélalo ahora.');
        return { waitHours: 24 };
      });
      return { ...r, claim };
    },
    'recover-finish': async (body) => {
      const f = O({ claim: S(43, 43), ...DEVICE }).check(body, '');
      return this.#commit('recover.finish', (ctx) => {
        const r = ctx.db.get('SELECT * FROM recoveries WHERE claim=?', sha(f.claim));
        const votes = r ? ctx.db.all('SELECT contact FROM recovery_votes WHERE recovery=?', r.id).filter((v) => activeContacts(ctx.db, r.person, ctx.now).includes(v.contact)).length : 0;
        need(r?.state === 'asking' && r.expires_at > ctx.now && votes >= 2 && r.opens_at <= ctx.now, 'NOT_YET', 'Recovery needs two trusted contacts and a 24-hour wait. It may also have been cancelled.', 'La recuperación necesita dos contactos de confianza y 24 horas de espera. También pudo haberse cancelado.', { status: 403 });
        ctx.db.run("UPDATE recoveries SET state='done' WHERE id=?", r.id);
        ctx.actor = ctx.person = r.person;
        return takeBack(ctx, r.person, r.secret, f);
      });
    },
    /** Signed-in: prove presence again before something consequential, or enrol another passkey. */
    'verify-start': async (body, session) => {
      const keys = this.engine.db.all("SELECT id FROM credentials WHERE person=? AND type='passkey' AND revoked_at IS NULL", session.person);
      if (!keys.length) return { passphrase: true };
      const options = await generateAuthenticationOptions({ rpID: this.rp.id, userVerification: 'required', allowCredentials: keys.map((k) => ({ id: k.id })) });
      return { ticket: this.#challenge('verify', session.person, { challenge: options.challenge }), options, passphrase: !!this.engine.db.get("SELECT 1 FROM credentials WHERE person=? AND type='passphrase' AND revoked_at IS NULL", session.person) };
    },
    verify: async (body, session) => {
      let row;
      if (body.passphrase !== undefined) {
        const f = O({ passphrase: S(1, 200) }).check(body, '');
        this.#throttle('verify:' + session.person);
        const c = this.engine.db.get("SELECT * FROM credentials WHERE person=? AND type='passphrase' AND revoked_at IS NULL ORDER BY created_at DESC", session.person);
        if (!(await checkPass(f.passphrase, c?.secret))) usernamePasswordWrong();
      } else {
        const c = this.#spend(body.ticket, 'verify');
        need(c.person === session.person, 'CHALLENGE', 'That request belongs to someone else.', 'Esa solicitud es de otra persona.', { status: 401 });
        row = await this.#asserted(body.response, c.value.challenge);
        need(row.person === session.person, 'CHALLENGE', 'That passkey belongs to another account.', 'Esa llave es de otra cuenta.', { status: 401 });
      }
      return this.#commit('verify', (ctx) => {
        ctx.actor = ctx.person = session.person;
        if (row) usePasskey(ctx, row);
        ctx.db.run('DELETE FROM attempts WHERE key=?', 'verify:' + session.person);
        ctx.db.run('UPDATE sessions SET verified_at=? WHERE id=?', ctx.now, session.id);
        return { verified: true };
      });
    },
    'passkey-add-start': async (body, session) => {
      const p = P.get(this.engine.db, session.person);
      const have = this.engine.db.all("SELECT id FROM credentials WHERE person=? AND type='passkey' AND revoked_at IS NULL", session.person);
      const options = await this.#creation(p.handle, p.name, have);
      return { ticket: this.#challenge('passkey-add', session.person, { challenge: options.challenge }), options };
    },
    'passkey-add': async (body, session) => {
      const c = this.#spend(body.ticket, 'passkey-add');
      need(c.person === session.person, 'CHALLENGE', 'That request belongs to someone else.', 'Esa solicitud es de otra persona.', { status: 401 });
      const cred = await this.#registered(body.response, c.value.challenge);
      return this.#commit('passkey.add', (ctx) => {
        const s = (ctx.session = identity.session(ctx.db, session.id, ctx.now));
        need(s, 'SIGN_IN', 'Sign in again.', 'Inicia sesión otra vez.', { status: 401 });
        ctx.actor = ctx.person = s.person;
        identity.checkMode(ctx, { scope: 'security', stepUp: true });
        savePasskey(ctx, s.person, cred, S(1, 60).check(body.label ?? 'Passkey', 'label'));
        ctx.notify(s.person, 'security', 'security', 'A passkey was added to your account.', 'Se agregó una llave de acceso a tu cuenta.');
        return { added: true };
      });
    },
  };
  signedIn = new Set(['verify-start', 'verify', 'passkey-add-start', 'passkey-add']);
  #creation(handle, name, have) {
    return generateRegistrationOptions({
      rpName: this.rp.name,
      rpID: this.rp.id,
      userName: handle,
      userDisplayName: name,
      attestationType: 'none',
      excludeCredentials: have.map((k) => ({ id: k.id })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
  }
  async #registered(response, challenge) {
    try {
      const r = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: this.engine.origin, expectedRPID: this.rp.id, requireUserVerification: true });
      if (r.verified) return r.registrationInfo.credential;
    } catch {}
    fail('PASSKEY', 'That passkey could not be verified. Nothing was changed.', 'No se pudo verificar esa llave. Nada cambió.', { status: 401 });
  }
  async #asserted(response, challenge) {
    const row = this.engine.db.get("SELECT * FROM credentials WHERE id=? AND type='passkey' AND revoked_at IS NULL", String(response?.id));
    try {
      if (row) {
        const r = await verifyAuthenticationResponse({
          response,
          expectedChallenge: challenge,
          expectedOrigin: this.engine.origin,
          expectedRPID: this.rp.id,
          requireUserVerification: true,
          credential: { id: row.id, publicKey: new Uint8Array(Buffer.from(row.secret, 'base64url')), counter: row.counter },
        });
        if (r.verified) return { ...row, next: r.authenticationInfo.newCounter };
      }
    } catch {}
    fail('PASSKEY', 'That passkey could not be verified. Nothing was changed.', 'No se pudo verificar esa llave. Nada cambió.', { status: 401 });
  }
}
const omit = (o, k) => Object.fromEntries(Object.entries(o ?? {}).filter(([x]) => x !== k));
const savePasskey = (ctx, who, cred, label) =>
  ctx.db.run('INSERT INTO credentials(id,person,type,secret,counter,label,created_at) VALUES(?,?,?,?,?,?,?)', cred.id, who, 'passkey', Buffer.from(cred.publicKey).toString('base64url'), cred.counter, label, ctx.now);
const usePasskey = (ctx, row) => {
  need(!ctx.db.val('SELECT revoked_at FROM credentials WHERE id=?', row.id), 'PASSKEY', 'That passkey was removed.', 'Esa llave fue retirada.', { status: 401 });
  ctx.db.run('UPDATE credentials SET counter=?,used_at=? WHERE id=?', row.next, ctx.now, row.id);
};
const activeContacts = (db, who, now) => db.all('SELECT contact FROM recovery_contacts WHERE person=? AND active_at<=? AND removed_at IS NULL', who, now).map((r) => r.contact);
/** Recovery ends every other session and every old secret, then waits before money or security can move. */
function takeBack(ctx, who, secret, f) {
  const { db, now } = ctx;
  db.run('UPDATE credentials SET revoked_at=? WHERE person=? AND revoked_at IS NULL', now, who);
  db.run('UPDATE sessions SET revoked_at=? WHERE person=? AND revoked_at IS NULL', now, who);
  db.run('UPDATE devices SET revoked_at=? WHERE person=? AND revoked_at IS NULL AND jwk<>?', now, who, JSON.stringify(JWK.check(f.device, 'device')));
  db.run('INSERT INTO credentials(id,person,type,secret,label,created_at) VALUES(?,?,?,?,?,?)', id('cr'), who, 'passphrase', secret, 'Passphrase', now);
  ctx.emit({ who });
  ctx.notify(who, 'security', 'security', 'Your account was recovered. Every other device was signed out. Sending money opens again in 24 hours.', 'Tu cuenta fue recuperada. Se cerró la sesión en los demás dispositivos. Enviar dinero se habilita en 24 horas.');
  return openSession(ctx, who, { jwk: f.device, label: f.label, mode: 'recovered', full_at: now + DAY });
}

const CODE = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const newCode = () => Array.from({ length: 12 }, () => CODE[randomInt(CODE.length)]).join('').replace(/(.{4})(?=.)/g, '$1-');
const PERSON = S(3, 64);
export function find(ctx, who) {
  const p = ctx.db.get('SELECT * FROM principals WHERE (id=? OR handle=?) AND closed_at IS NULL', who, who.replace(/^@/, ''));
  need(p, 'NOT_FOUND', 'No one here uses that name.', 'Nadie aquí usa ese nombre.', { status: 404 });
  return p;
}

export default {
  name: 'identity',
  identity,
  migrations: [{ id: 'identity-001', sql: SQL }],
  commands: {
    'me.edit': {
      scope: 'social',
      fields: { name: Opt(S(1, 60)), about: Opt(T(0, 400)), lang: Opt(LANG), area: Opt(S(0, 60)) },
      run(ctx, f) {
        for (const [k, v] of Object.entries(f)) ctx.db.run(`UPDATE principals SET ${k}=? WHERE id=?`, v, ctx.person);
        return P.card(ctx.db, ctx.person);
      },
    },
    /** A person states a fact about themselves only when a feature needs it, and it expires. */
    'me.attest': {
      scope: 'social',
      fields: { key: E(...Object.keys(REQUIREMENTS)), yes: B },
      run(ctx, { key, yes }) {
        need(REQUIREMENTS[key].self, 'NOT_ALLOWED', 'This needs a check by someone else. You cannot confirm it yourself.', 'Esto lo debe verificar otra persona. No puedes confirmarlo tú.', { status: 403 });
        ctx.db.run('DELETE FROM eligibility WHERE person=? AND key=?', ctx.person, key);
        if (yes) ctx.db.run("INSERT INTO eligibility VALUES(?,?,'self',?,?)", ctx.person, key, ctx.now, ctx.now + 365 * DAY);
        return { key, yes };
      },
    },
    'session.end': {
      scope: 'exit',
      safe: true,
      fields: { sid: Opt(HEX) },
      run(ctx, { sid }) {
        ctx.db.run('UPDATE sessions SET revoked_at=? WHERE id=? AND person=?', ctx.now, sid ?? ctx.session.id, ctx.person);
        return { ended: sid ?? ctx.session.id };
      },
    },
    /** Losing a phone must be fixable from any other signed-in device without a waiting period. */
    'device.remove': {
      scope: 'exit',
      safe: true,
      fields: { device: ID },
      run(ctx, { device }) {
        const n = ctx.db.run('UPDATE devices SET revoked_at=? WHERE id=? AND person=? AND revoked_at IS NULL', ctx.now, device, ctx.person).changes;
        need(n, 'NOT_FOUND', 'That device is not on your account.', 'Ese dispositivo no está en tu cuenta.', { status: 404 });
        ctx.db.run('UPDATE sessions SET revoked_at=? WHERE device=? AND revoked_at IS NULL', ctx.now, device);
        ctx.emit({ device });
        return { removed: device };
      },
    },
    'credential.remove': {
      scope: 'security',
      stepUp: true,
      fields: { credential: S(1, 400) },
      run(ctx, { credential }) {
        const left = ctx.db.val('SELECT COUNT(*) FROM credentials WHERE person=? AND revoked_at IS NULL', ctx.person);
        need(left > 1, 'LAST_KEY', 'Add another way to sign in before you remove this one.', 'Agrega otra forma de entrar antes de quitar esta.');
        need(ctx.db.run('UPDATE credentials SET revoked_at=? WHERE id=? AND person=? AND revoked_at IS NULL', ctx.now, credential, ctx.person).changes, 'NOT_FOUND', 'That sign-in method is not on your account.', 'Ese método no está en tu cuenta.', { status: 404 });
        return { removed: true };
      },
    },
    /** Shown once. Stored only as hashes. Making new codes cancels the old ones. */
    'recovery.codes': {
      scope: 'security',
      stepUp: true,
      fields: {},
      run(ctx) {
        ctx.db.run('DELETE FROM recovery_codes WHERE person=?', ctx.person);
        const codes = Array.from({ length: 8 }, newCode);
        for (const c of codes) ctx.db.run('INSERT INTO recovery_codes(person,hash) VALUES(?,?)', ctx.person, sha(`${ctx.person}:${c.replace(/-/g, '')}`));
        ctx.once = { codes };
        return { made: codes.length };
      },
    },
    'recovery.contact': {
      scope: 'security',
      stepUp: true,
      fields: { who: PERSON, remove: Opt(B, false) },
      run(ctx, { who, remove }) {
        const c = find(ctx, who);
        need(c.kind === 'person' && c.id !== ctx.person, 'INPUT', 'Choose another person.', 'Elige a otra persona.', { status: 400 });
        if (remove) ctx.db.run('UPDATE recovery_contacts SET removed_at=? WHERE person=? AND contact=?', ctx.now, ctx.person, c.id);
        else {
          need(ctx.db.val('SELECT COUNT(*) FROM recovery_contacts WHERE person=? AND removed_at IS NULL', ctx.person) < 5, 'LIMIT', 'You can have up to five trusted contacts.', 'Puedes tener hasta cinco contactos de confianza.');
          ctx.db.run('INSERT INTO recovery_contacts(person,contact,asked_at) VALUES(?,?,?) ON CONFLICT DO UPDATE SET asked_at=excluded.asked_at,accepted_at=NULL,active_at=NULL,removed_at=NULL', ctx.person, c.id, ctx.now);
          ctx.notify(c.id, ctx.person, 'recovery', `${P.get(ctx.db, ctx.person).name} asked you to help if they lose their phone. You will never see their money or messages.`, `${P.get(ctx.db, ctx.person).name} te pidió ayuda por si pierde su teléfono. Nunca verás su dinero ni sus mensajes.`);
        }
        return { contact: c.id, removed: remove };
      },
    },
    'recovery.accept': {
      scope: 'social',
      fields: { person: ID },
      run(ctx, { person }) {
        // A new contact counts only after two days, so a stolen session cannot add its own rescuers and strike.
        const n = ctx.db.run('UPDATE recovery_contacts SET accepted_at=?,active_at=? WHERE person=? AND contact=? AND accepted_at IS NULL AND removed_at IS NULL', ctx.now, ctx.now + 2 * DAY, person, ctx.person).changes;
        need(n, 'NOT_FOUND', 'There is no request waiting for you.', 'No hay una solicitud pendiente para ti.', { status: 404 });
        ctx.notify(person, ctx.person, 'security', `${P.get(ctx.db, ctx.person).name} is now a trusted contact. This takes effect in two days.`, `${P.get(ctx.db, ctx.person).name} ya es contacto de confianza. Tendrá efecto en dos días.`);
        return { accepted: true };
      },
    },
    'recovery.approve': {
      scope: 'security',
      stepUp: true,
      fields: { recovery: ID },
      run(ctx, { recovery }) {
        const r = ctx.db.get("SELECT * FROM recoveries WHERE id=? AND state='asking' AND expires_at>?", recovery, ctx.now);
        need(r && activeContacts(ctx.db, r.person, ctx.now).includes(ctx.person), 'NOT_ALLOWED', 'You are not a trusted contact for this request.', 'No eres contacto de confianza para esta solicitud.', { status: 403 });
        ctx.db.run('INSERT INTO recovery_votes VALUES(?,?,?) ON CONFLICT DO NOTHING', r.id, ctx.person, ctx.now);
        ctx.emit({ recovery });
        return { approved: true };
      },
    },
    'recovery.cancel': {
      scope: 'exit',
      safe: true,
      fields: { recovery: ID },
      run(ctx, { recovery }) {
        need(ctx.db.run("UPDATE recoveries SET state='cancelled' WHERE id=? AND person=? AND state='asking'", recovery, ctx.person).changes, 'NOT_FOUND', 'There is nothing to cancel.', 'No hay nada que cancelar.', { status: 404 });
        return { cancelled: true };
      },
    },
    'org.create': {
      scope: 'social',
      fields: { kind: E('org', 'household'), handle: HANDLE, name: S(1, 80), about: Opt(T(0, 400), ''), area: Opt(S(0, 60), '') },
      run(ctx, f) {
        const org = P.create(ctx, f);
        // Every power is written out. There is no wildcard owner.
        ctx.db.run('INSERT INTO members VALUES(?,?,?,?,?,?,NULL)', org, ctx.person, 'Owner', JSON.stringify(ORG_SCOPES), ctx.person, ctx.now);
        ctx.emit({ org });
        return { org };
      },
    },
    'org.invite': {
      scope: 'security',
      org: 'staff',
      fields: { who: PERSON, title: S(1, 40), scopes: L(E(...ORG_SCOPES), ORG_SCOPES.length) },
      run(ctx, { who, title, scopes }) {
        const p = find(ctx, who);
        need(ctx.membership && p.kind === 'person', 'INPUT', 'Choose an organization and a person.', 'Elige una organización y una persona.', { status: 400 });
        need(p.id !== ctx.person, 'NOT_ALLOWED', 'You cannot change your own role.', 'No puedes cambiar tu propia función.', { status: 403 });
        need(scopes.every((s) => ctx.membership.scopes.includes(s)), 'NOT_ALLOWED', 'You cannot give a power you do not hold.', 'No puedes dar un permiso que no tienes.', { status: 403 });
        const was = identity.membership(ctx.db, ctx.actor, p.id);
        need(!was || was.scopes.every((s) => ctx.membership.scopes.includes(s)), 'NOT_ALLOWED', 'That person holds powers you do not. Someone with those powers must make this change.', 'Esa persona tiene permisos que tú no tienes. Debe hacer el cambio alguien que los tenga.', { status: 403 });
        const next = JSON.stringify([...new Set(scopes)].sort());
        if (was) ctx.db.run('UPDATE members SET title=?,scopes=?,added_by=? WHERE org=? AND person=?', title, next, ctx.person, ctx.actor, p.id);
        else ctx.db.run('INSERT INTO members VALUES(?,?,?,?,?,NULL,NULL) ON CONFLICT DO UPDATE SET title=excluded.title,scopes=excluded.scopes,added_by=excluded.added_by,joined_at=NULL,ended_at=NULL', ctx.actor, p.id, title, next, ctx.person);
        ctx.emit({ member: p.id, scopes: scopes.length });
        ctx.notify(p.id, ctx.actor, 'org', `${P.get(ctx.db, ctx.actor).name} ${was ? 'changed your role to' : 'invited you as'} ${title}.`, `${P.get(ctx.db, ctx.actor).name} ${was ? 'cambió tu función a' : 'te invitó como'} ${title}.`);
        return { invited: p.id };
      },
    },
    'org.join': {
      scope: 'social',
      fields: { org: ID },
      run(ctx, { org }) {
        need(ctx.db.run('UPDATE members SET joined_at=? WHERE org=? AND person=? AND joined_at IS NULL AND ended_at IS NULL', ctx.now, org, ctx.person).changes, 'NOT_FOUND', 'There is no invitation waiting for you.', 'No hay una invitación pendiente.', { status: 404 });
        ctx.emit({ org });
        return { org };
      },
    },
    'org.leave': {
      scope: 'exit',
      safe: true,
      fields: { org: ID },
      run(ctx, { org }) {
        const m = identity.membership(ctx.db, org, ctx.person);
        need(m, 'NOT_FOUND', 'You are not a member there.', 'No perteneces a esa organización.', { status: 404 });
        ctx.db.run('UPDATE members SET ended_at=? WHERE org=? AND person=?', ctx.now, org, ctx.person);
        const heir = ctx.db.all('SELECT scopes FROM members WHERE org=? AND joined_at IS NOT NULL AND ended_at IS NULL', org).some((r) => ['staff', 'treasury'].every((s) => JSON.parse(r.scopes).includes(s)));
        need(heir || P.get(ctx.db, org).kind === 'group', 'LAST_OWNER', 'Give another member staff and treasury powers before you leave, so the money and people are not stranded.', 'Da a otro miembro permisos de personal y tesorería antes de salir, para no dejar dinero ni personas sin responsable.');
        ctx.emit({ org });
        return { left: org };
      },
    },
    'org.remove': {
      scope: 'security',
      org: 'staff',
      fields: { person: ID },
      run(ctx, { person }) {
        const m = ctx.membership && identity.membership(ctx.db, ctx.actor, person);
        need(m, 'NOT_FOUND', 'That person is not a member.', 'Esa persona no es miembro.', { status: 404 });
        need(person !== ctx.person && m.scopes.every((s) => ctx.membership.scopes.includes(s)), 'NOT_ALLOWED', 'You cannot remove someone who holds powers you do not.', 'No puedes retirar a alguien con permisos que tú no tienes.', { status: 403 });
        ctx.db.run('UPDATE members SET ended_at=? WHERE org=? AND person=?', ctx.now, ctx.actor, person);
        ctx.emit({ member: person });
        ctx.notify(person, ctx.actor, 'org', `Your role at ${P.get(ctx.db, ctx.actor).name} ended. Work you already finished is still owed to you.`, `Terminó tu función en ${P.get(ctx.db, ctx.actor).name}. El trabajo que ya terminaste se te sigue debiendo.`);
        return { removed: person };
      },
    },
    'notices.read': {
      scope: 'exit',
      safe: true,
      fields: { upTo: I(0) },
      run(ctx, { upTo }) {
        ctx.seen(ctx.person, { upTo });
        return {};
      },
    },
  },
  views: {
    me: {
      who: 'anyone',
      agents: true,
      run(ctx) {
        if (!ctx.person) return { signedIn: false, now: ctx.now };
        const { db, session: s } = ctx;
        return {
          signedIn: true,
          now: ctx.now,
          sid: s.id,
          mode: s.mode,
          fullAt: s.full_at,
          me: { ...P.card(db, ctx.person), about: P.get(db, ctx.person).about, lang: P.get(db, ctx.person).lang },
          roles: db.all('SELECT role FROM roles WHERE person=? AND revoked_at IS NULL', ctx.person).map((r) => r.role),
          orgs: db.all('SELECT org,title,scopes,joined_at FROM members WHERE person=? AND ended_at IS NULL', ctx.person).map((m) => ({ ...P.card(db, m.org), title: m.title, scopes: JSON.parse(m.scopes), joined: !!m.joined_at })),
          unread: db.val('SELECT COUNT(*) FROM notices WHERE "to"=? AND read_at IS NULL', ctx.person),
        };
      },
    },
    notices: {
      run: (ctx) => ({ list: ctx.db.all('SELECT id,ref,kind,en,es,at,read_at FROM notices WHERE "to"=? ORDER BY id DESC LIMIT 100', ctx.person) }),
    },
    security: {
      run(ctx) {
        const { db, person } = ctx;
        return {
          devices: db.all('SELECT id,label,created_at,revoked_at FROM devices WHERE person=? ORDER BY created_at DESC', person).map((d) => ({ ...d, current: d.id === ctx.session.device })),
          sessions: db.all('SELECT id,device,mode,created_at,expires_at FROM sessions WHERE person=? AND revoked_at IS NULL AND expires_at>? ORDER BY created_at DESC', person, ctx.now),
          credentials: db.all('SELECT id,type,label,created_at,used_at FROM credentials WHERE person=? AND revoked_at IS NULL', person),
          codesLeft: db.val('SELECT COUNT(*) FROM recovery_codes WHERE person=? AND used_at IS NULL', person),
          contacts: db.all('SELECT contact,accepted_at,active_at FROM recovery_contacts WHERE person=? AND removed_at IS NULL', person).map((c) => ({ ...c, card: P.card(db, c.contact) })),
          helping: db.all('SELECT person,accepted_at FROM recovery_contacts WHERE contact=? AND removed_at IS NULL', person).map((c) => ({ ...c, card: P.card(db, c.person) })),
          asks: db.all("SELECT r.id,r.person,r.opens_at,r.expires_at FROM recoveries r WHERE r.state='asking' AND r.expires_at>? AND (r.person=? OR r.person IN (SELECT person FROM recovery_contacts WHERE contact=? AND removed_at IS NULL))", ctx.now, person, person).map((r) => ({ ...r, mine: r.person === person, card: P.card(db, r.person) })),
          accessed: db.all('SELECT reader,what,ref,at FROM access_log WHERE subject=? ORDER BY id DESC LIMIT 50', person).map((a) => ({ ...a, reader: P.card(db, a.reader)?.name ?? a.reader })),
          facts: db.all('SELECT key,source,at,expires_at FROM eligibility WHERE person=?', person).map((e) => ({ ...e, ...REQUIREMENTS[e.key] })),
        };
      },
    },
    'org.staff': {
      fields: { org: ID },
      run(ctx, { org }) {
        need(identity.membership(ctx.db, org, ctx.person), 'NOT_ALLOWED', 'You do not belong to that organization.', 'No perteneces a esa organización.', { status: 403 });
        return { org: P.card(ctx.db, org), staff: ctx.db.all('SELECT person,title,scopes,joined_at FROM members WHERE org=? AND ended_at IS NULL', org).map((m) => ({ ...m, scopes: JSON.parse(m.scopes), card: P.card(ctx.db, m.person) })), scopes: ORG_SCOPES };
      },
    },
    find: {
      fields: { q: S(2, 40) },
      run: (ctx, { q }) => ({
        list: ctx.db.all("SELECT id FROM principals WHERE closed_at IS NULL AND kind<>'campaign' AND (handle LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\') ORDER BY handle LIMIT 12", ...Array(2).fill(q.replace(/^@/, '').replace(/[\\%_]/g, '\\$&') + '%')).map((r) => P.card(ctx.db, r.id)),
      }),
    },
  },
};
export { HOUR, Fail };
