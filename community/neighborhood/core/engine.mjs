import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { open } from './db.mjs';
import { O } from './fields.mjs';
import { auditJournal, journal, migrations as journalSql } from './journal.mjs';
import { append, fingerprint, head, migrations as logSql, verifyLog } from './log.mjs';
import { Fail, canon, digest, fail, need, stableOp, MIN } from './util.mjs';

const SQL = [
  {
    id: 'engine-001',
    sql: `
CREATE TABLE ops(person TEXT NOT NULL, op TEXT NOT NULL, name TEXT NOT NULL, digest TEXT NOT NULL, refused INTEGER NOT NULL, result TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(person,op)) STRICT, WITHOUT ROWID;
CREATE TABLE timers(ref TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, due INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, error TEXT, PRIMARY KEY(ref,kind)) STRICT, WITHOUT ROWID;
CREATE INDEX timers_due ON timers(due);
CREATE TABLE outbox(id INTEGER PRIMARY KEY, topic TEXT NOT NULL, key TEXT NOT NULL UNIQUE, payload TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('queued','running','done','dead')), tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, lease INTEGER NOT NULL DEFAULT 0, error TEXT, created_at INTEGER NOT NULL, done_at INTEGER) STRICT;
CREATE INDEX outbox_due ON outbox(state,next_at);
CREATE TABLE inbox(source TEXT NOT NULL, event TEXT NOT NULL, digest TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(source,event)) STRICT, WITHOUT ROWID;
CREATE TABLE notices(id INTEGER PRIMARY KEY, "to" TEXT NOT NULL, ref TEXT NOT NULL, kind TEXT NOT NULL, en TEXT NOT NULL, es TEXT NOT NULL, at INTEGER NOT NULL, read_at INTEGER) STRICT;
CREATE INDEX notices_to ON notices("to",id);
CREATE TABLE switches(name TEXT PRIMARY KEY, reason_en TEXT NOT NULL, reason_es TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
`,
  },
];

/** What a session may do before anything else is considered. */
export const SCOPES = ['browse', 'social', 'work', 'money', 'security', 'exit'];

function loadKeys(path) {
  if (path && existsSync(path)) return JSON.parse(readFileSync(path, 'utf8'));
  const pair = generateKeyPairSync('ed25519');
  const keys = {
    private: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    public: pair.publicKey.export({ type: 'spki', format: 'pem' }),
  };
  if (path) writeFileSync(path, JSON.stringify(keys), { mode: 0o600, flag: 'wx' });
  return keys;
}

export class Engine {
  constructor({ path = ':memory:', clock = Date.now, modules, origin = 'http://localhost:4318', config = {} }) {
    this.clock = clock;
    this.origin = origin;
    this.config = config;
    this.db = open(path);
    this.modules = modules;
    this.keys = loadKeys(path === ':memory:' ? null : path + '.key');
    this.commands = {};
    this.views = {};
    this.timers = {};
    this.consumers = {};
    this.audits = [];
    this.pulses = [];
    this.watchers = new Set();
    this.gates = [];
    this.hooks = {};
    this.db.migrate([...journalSql, ...logSql, ...SQL, ...modules.flatMap((m) => m.migrations ?? [])], clock());
    for (const m of modules) {
      for (const [k, v] of Object.entries(m.commands ?? {})) this.#add(this.commands, k, { ...v, module: m.name, input: O(v.fields ?? {}) });
      for (const [k, v] of Object.entries(m.views ?? {})) this.#add(this.views, k, { ...v, module: m.name, input: O(v.fields ?? {}) });
      for (const [k, v] of Object.entries(m.timers ?? {})) this.#add(this.timers, k, v);
      for (const [k, v] of Object.entries(m.consumers ?? {})) this.#add(this.consumers, k, v);
      for (const [k, v] of Object.entries(m.hooks ?? {})) (this.hooks[k] ??= []).push(v);
      this.audits.push(...(m.audits ?? []));
      this.pulses.push(...(m.pulses ?? []));
      if (m.gate) this.gates.push(m.gate);
    }
    const fp = fingerprint(this.keys.public);
    this.db.tx(() => {
      const was = this.db.val("SELECT value FROM meta WHERE key='signer'");
      if (was && was !== fp) throw new Error('This database was signed by a different key. Restore the matching .key file.');
      if (!was) this.db.run("INSERT INTO meta VALUES('signer',?),('last_now','0')", fp);
    });
    for (const m of modules) m.start?.(this);
  }
  #add(map, k, v) {
    if (Object.hasOwn(map, k)) throw new Error(`${k} is defined twice`);
    map[k] = v;
  }
  /** Time never runs backwards inside the system, so an expired deadline cannot come back to life. */
  #now() {
    const last = Number(this.db.val("SELECT value FROM meta WHERE key='last_now'"));
    const now = Math.max(this.clock(), last);
    if (now !== last) this.db.run("UPDATE meta SET value=? WHERE key='last_now'", String(now));
    return now;
  }
  now() {
    return Math.max(this.clock(), Number(this.db.val("SELECT value FROM meta WHERE key='last_now'")));
  }
  #ctx(base) {
    const engine = this;
    const { db } = this;
    const ctx = {
      engine,
      db,
      fail,
      need,
      touched: new Set(),
      data: {},
      /** Facts for the signed log. Ids and amounts only: never names, messages, addresses or evidence text. */
      emit: (data) => Object.assign(ctx.data, data),
      notify(to, ref, kind, en, es) {
        ctx.touched.add(to);
        return Number(db.run('INSERT INTO notices("to",ref,kind,en,es,at) VALUES(?,?,?,?,?,?)', to, ref, kind, en, es, ctx.now).lastInsertRowid);
      },
      /** Change what an update says while it is unread. One already read is history and stays. */
      restate: (notice, en, es) => db.run('UPDATE notices SET en=?,es=? WHERE id=? AND read_at IS NULL', en, es, notice),
      unread: (to, ref) => !!db.get('SELECT 1 FROM notices WHERE "to"=? AND ref=? AND read_at IS NULL', to, ref),
      /** This person has seen their updates about one thing, or every update up to a point. */
      seen: (to, { ref = null, upTo = Number.MAX_SAFE_INTEGER }) => db.run('UPDATE notices SET read_at=? WHERE "to"=? AND id<=? AND ref=COALESCE(?,ref) AND read_at IS NULL', ctx.now, to, upTo, ref),
      touch: (...who) => who.forEach((w) => ctx.touched.add(w)),
      enqueue(topic, key, payload, at = ctx.now) {
        need(engine.consumers[topic], 'TOPIC', `No consumer for ${topic}`, `Sin consumidor para ${topic}`, { status: 500 });
        db.run("INSERT INTO outbox(topic,key,payload,state,next_at,created_at) VALUES(?,?,?,'queued',?,?) ON CONFLICT(key) DO NOTHING", topic, key, canon(payload), at, ctx.now);
      },
      timer(ref, kind, at) {
        need(engine.timers[kind], 'TIMER', `No timer for ${kind}`, `Sin temporizador para ${kind}`, { status: 500 });
        db.run('INSERT INTO timers(ref,kind,at,due) VALUES(?,?,?,?) ON CONFLICT(ref,kind) DO UPDATE SET at=excluded.at,due=excluded.due,tries=0,error=NULL', ref, kind, at, at);
      },
      untimer: (ref, kind) => (kind ? db.run('DELETE FROM timers WHERE ref=? AND kind=?', ref, kind) : db.run('DELETE FROM timers WHERE ref=?', ref)),
      /**
       * Apply anything already due for this record before the command looks at it. The outcome is then the
       * same whether the background worker or the person's own tap arrives first, and correct with no worker.
       */
      settleDue(ref) {
        let n = 0;
        for (;;) {
          const t = db.get('SELECT * FROM timers WHERE ref=? AND at<=? ORDER BY at,kind LIMIT 1', ref, ctx.now);
          if (!t || n > 20) return n;
          db.run('DELETE FROM timers WHERE ref=? AND kind=?', ref, t.kind);
          engine.timers[t.kind](ctx, ref, t);
          n++;
        }
      },
      hook: (name, ...args) => (engine.hooks[name] ?? []).map((h) => h(ctx, ...args)),
      ...base,
    };
    return ctx;
  }
  paused(name) {
    const r = this.db.get("SELECT * FROM switches WHERE name=? OR name='all' ORDER BY name='all' DESC LIMIT 1", name);
    return r && { en: r.reason_en, es: r.reason_es, at: r.at, name: r.name };
  }
  /** Every condition is re-read inside the write transaction, immediately before the effect. */
  #authorize(ctx, auth, spec, env) {
    const { db } = this;
    const { identity } = this.modules.find((m) => m.identity);
    const s = (ctx.session = identity.session(db, auth?.session, ctx.now));
    ctx.person = s?.person;
    ctx.actor = s?.person;
    ctx.isAgent = s?.kind === 'agent';
    if (spec.who === 'anyone') return;
    need(s, 'SIGN_IN', 'Sign in to do this.', 'Inicia sesión para hacer esto.', { status: 401 });
    need(spec.who !== 'system', 'NOT_ALLOWED', 'Only the system clock runs this.', 'Solo el reloj del sistema ejecuta esto.', { status: 403 });
    if (['reviewer', 'operator'].includes(spec.who))
      need(!ctx.isAgent && identity.hasRole(db, s.person, spec.who), 'NOT_ALLOWED', 'Your account does not hold this role. Nothing in the app can grant it.', 'Tu cuenta no tiene esta función. Nada en la app puede otorgarla.', { status: 403 });
    identity.checkMode(ctx, spec);
    if (env.as && env.as !== s.person) {
      need(!ctx.isAgent && spec.org, 'NOT_ALLOWED', 'This cannot be done on behalf of an organization.', 'Esto no se puede hacer en nombre de una organización.', { status: 403 });
      ctx.membership = identity.membership(db, env.as, s.person);
      const wants = [spec.org].flat();
      need(ctx.membership?.scopes.some((s) => wants.includes(s)), 'NOT_ALLOWED', `Your role there does not include “${wants.join(' / ')}”.`, `Tu función allí no incluye «${wants.join(' / ')}».`, { status: 403 });
      ctx.actor = env.as;
    }
    if (ctx.isAgent) need(spec.agents, 'NOT_ALLOWED', 'Software agents cannot do this. A person must.', 'Los agentes de software no pueden hacer esto. Debe hacerlo una persona.', { status: 403 });
    const stop = !spec.safe && ['money', 'work'].includes(spec.scope) && this.paused(spec.scope);
    const agentStop = ctx.isAgent && this.paused('agents');
    if (stop || agentStop) {
      const p = stop || agentStop;
      fail('PAUSED', `Paused by the operator: ${p.en} Your money and records are safe. Cancelling, refunds, appeals and export still work.`, `En pausa por el operador: ${p.es} Tu dinero y tus registros están a salvo. Cancelar, reembolsar, apelar y exportar siguen funcionando.`, { status: 503 });
    }
    for (const g of this.gates) g(ctx, spec, env);
  }
  /** One command, one transaction, one signed record. A repeat of the same op returns the first answer. */
  exec(auth, env) {
    const spec = Object.hasOwn(this.commands, env.name) ? this.commands[env.name] : null;
    need(spec, 'UNKNOWN', 'That action does not exist.', 'Esa acción no existe.', { status: 404 });
    need(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(env.op ?? ''), 'INPUT', 'Each action needs an operation id.', 'Cada acción necesita un identificador.', { status: 400 });
    const input = spec.input.check(env.input ?? {}, '');
    return this.#run({ op: env.op, name: env.name, input, as: env.as }, (ctx) => this.#authorize(ctx, auth, spec, env), (ctx) => spec.run(ctx, input));
  }
  /** Work the system itself is answerable for: expiry, imports, operator bootstrap from the local console. */
  system(name, op, fn, who = 'system') {
    return this.#run({ op, name, input: {} }, (ctx) => Object.assign(ctx, { person: who, actor: who }), fn);
  }
  #run({ op, name, input, as }, authorize, run) {
    let refusal;
    let ctx;
    const out = this.db.tx(() => {
      ctx = this.#ctx({ op, name, now: this.#now() });
      authorize(ctx);
      const who = ctx.person ?? 'visitor';
      const d = digest('ps.op.v1', [name, as ?? '', input]);
      const prior = this.db.get('SELECT * FROM ops WHERE person=? AND op=?', who, op);
      if (prior) {
        need(prior.digest === d, 'OP_REUSED', 'That operation id was already used for something else.', 'Ese identificador ya se usó para otra acción.');
        const r = JSON.parse(prior.result);
        if (prior.refused) refusal = new Fail(r.code, r.en, r.es, { status: r.status });
        ctx.touched.clear();
        return r;
      }
      let result;
      let refused = 0;
      try {
        result = run(ctx) ?? {};
      } catch (e) {
        if (!(e instanceof Fail && e.commit)) throw e;
        refusal = e;
        refused = 1;
        result = { code: e.code, en: e.en, es: e.es, status: e.status };
      }
      append(this.db, this.keys.private, { at: ctx.now, op, name, actor: ctx.actor ?? 'visitor', person: who, data: { ...ctx.data, ...(refused && { refused: refusal.code }) } });
      this.db.run('INSERT INTO ops VALUES(?,?,?,?,?,?,?)', who, op, name, d, refused, JSON.stringify(result), ctx.now);
      // `once` carries secrets shown a single time. They are returned but never stored with the result.
      return ctx.once ? { ...result, ...ctx.once } : result;
    });
    this.#wake(ctx.touched);
    if (refusal) throw refusal;
    return out;
  }
  #wake(who) {
    for (const w of this.watchers) if (who.has(w.person) || who.has('*')) w.fn();
  }
  view(auth, name, input = {}, as) {
    const spec = Object.hasOwn(this.views, name) ? this.views[name] : null;
    need(spec, 'UNKNOWN', 'That page does not exist.', 'Esa página no existe.', { status: 404 });
    const checked = spec.input.check(input, '');
    return this.db.snap(() => {
      const ctx = this.#ctx({ op: 'view', name, now: this.now(), viewing: true });
      const { identity } = this.modules.find((m) => m.identity);
      this.#authorizeView(ctx, auth, spec, as, identity);
      return spec.run(ctx, checked);
    });
  }
  #authorizeView(ctx, auth, spec, as, identity) {
    const s = (ctx.session = identity.session(this.db, auth?.session, ctx.now));
    ctx.person = ctx.actor = s?.person;
    ctx.isAgent = s?.kind === 'agent';
    if ((spec.who ?? 'member') !== 'anyone') need(s, 'SIGN_IN', 'Sign in to see this.', 'Inicia sesión para ver esto.', { status: 401 });
    if (['reviewer', 'operator'].includes(spec.who)) need(!ctx.isAgent && identity.hasRole(this.db, s.person, spec.who), 'NOT_ALLOWED', 'Your account does not hold this role.', 'Tu cuenta no tiene esta función.', { status: 403 });
    if (ctx.isAgent) need(spec.agents || spec.who === 'anyone', 'NOT_ALLOWED', 'Software agents cannot read this.', 'Los agentes de software no pueden leer esto.', { status: 403 });
    if (as && as !== s?.person) {
      ctx.membership = s && identity.membership(this.db, as, s.person);
      need(ctx.membership, 'NOT_ALLOWED', 'You do not belong to that organization.', 'No perteneces a esa organización.', { status: 403 });
      ctx.actor = as;
    }
  }
  /** Expire what is due. Each item is its own transaction and its own stable operation id. */
  sweep(limit = 500) {
    const done = [];
    for (const t of this.db.all('SELECT * FROM timers WHERE due<=? ORDER BY due LIMIT ?', this.now(), limit)) {
      try {
        this.system('timer.' + t.kind, stableOp('timer', t.ref, t.kind, t.at), (ctx) => {
          const live = this.db.get('SELECT * FROM timers WHERE ref=? AND kind=? AND at=?', t.ref, t.kind, t.at);
          if (!live) return { skipped: true };
          this.db.run('DELETE FROM timers WHERE ref=? AND kind=?', t.ref, t.kind);
          ctx.emit({ ref: t.ref });
          this.timers[t.kind](ctx, t.ref, t);
          return {};
        });
        done.push(t.ref);
      } catch (e) {
        // The deadline itself still binds at command time; only the background attempt is postponed.
        this.db.tx(() =>
          this.db.run('UPDATE timers SET tries=tries+1,due=?,error=? WHERE ref=? AND kind=?', this.now() + Math.min(60 * MIN, 1000 * 2 ** Math.min(t.tries, 12)), String(e.message).slice(0, 300), t.ref, t.kind)
        );
      }
    }
    for (const p of this.pulses) p(this);
    return done;
  }
  /** Deliver queued effects. Bounded retries, then a dead letter a person must look at. Never dropped silently. */
  async drain({ limit = 200, maxTries = 8 } = {}) {
    let n = 0;
    for (; n < limit; n++) {
      const job = this.db.tx(() => {
        const now = this.now();
        const j = this.db.get("SELECT * FROM outbox WHERE (state='queued' AND next_at<=?) OR (state='running' AND lease<=?) ORDER BY next_at,id LIMIT 1", now, now);
        if (j) this.db.run("UPDATE outbox SET state='running',lease=?,tries=tries+1 WHERE id=?", now + MIN, j.id);
        return j;
      });
      if (!job) break;
      try {
        await this.consumers[job.topic](this, JSON.parse(job.payload), job);
        this.db.tx(() => this.db.run("UPDATE outbox SET state='done',done_at=?,error=NULL WHERE id=?", this.now(), job.id));
      } catch (e) {
        const tries = job.tries + 1;
        const dead = tries >= maxTries || e.permanent;
        this.db.tx(() =>
          this.db.run('UPDATE outbox SET state=?,next_at=?,error=? WHERE id=?', dead ? 'dead' : 'queued', this.now() + Math.min(60 * MIN, 1000 * 2 ** tries), String(e.message).slice(0, 300), job.id)
        );
      }
    }
    return n;
  }
  /** An outside message is applied once. The same id with different content is refused and kept out. */
  receive(source, event, content, fn) {
    const d = digest('ps.inbox.v1', content);
    return this.system(`inbox.${source}`, stableOp('inbox', source, event, d), (ctx) => {
      const seen = this.db.get('SELECT digest FROM inbox WHERE source=? AND event=?', source, event);
      if (seen) {
        need(seen.digest === d, 'EVENT_CONFLICT', 'That event id already carried different content.', 'Ese evento ya tenía otro contenido.');
        return { duplicate: true };
      }
      this.db.run('INSERT INTO inbox VALUES(?,?,?,?)', source, event, d, ctx.now);
      ctx.emit({ source, event });
      return { applied: true, ...fn(ctx) };
    });
  }
  checkpoint() {
    return { ...head(this.db), at: this.now(), signer: fingerprint(this.keys.public) };
  }
  audit(checkpoints = []) {
    return this.db.snap(() => {
      const log = verifyLog(this.db, this.keys.public, checkpoints);
      const problems = [...log.problems, ...auditJournal(this.db), ...this.audits.flatMap((a) => a(this.db, this.now()))];
      return { ok: !problems.length, height: log.seq, head: log.hash, problems };
    });
  }
  /** Every capability a module declares. The compiler and the operator read this same list. */
  capabilities() {
    return this.modules.flatMap((m) => (m.capabilities ?? []).map((c) => ({ ...c, module: m.name })));
  }
  /** The complete machine-readable contract, derived from the same definitions the server enforces. */
  contract() {
    const list = (map, extra) => Object.fromEntries(Object.entries(map).sort().map(([k, v]) => [k, { module: v.module, who: v.who ?? 'member', ...extra(v), input: v.input.schema }]));
    return {
      schema: 'pumpstation.neighborhood/1',
      environment: 'sandbox: test money, no live effects',
      signer: createPublicKey(this.keys.public).export({ format: 'jwk' }),
      commands: list(this.commands, (v) => ({ scope: v.scope, organizationScope: v.org ?? null, agents: v.agents ?? false, stepUp: !!v.stepUp, worksWhilePaused: !!v.safe })),
      views: list(this.views, () => ({})),
      capabilities: this.capabilities(),
      machines: Object.assign({}, ...this.modules.map((m) => m.machines ?? {})),
    };
  }
  close() {
    this.closed = true;
    this.db.close();
  }
}
export { journal };
