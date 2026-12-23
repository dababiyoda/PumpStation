// Single local issuer, synthetic state only. A receipt attests to what the
// simulator recorded. It cannot attest to real labor, payment or consensus.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
} from 'node:crypto';

const schema = 'pumpstation.local.v1';
const validId = (x) => typeof x === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(x);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hex = (x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const natural = (n) => Number.isSafeInteger(n) && n >= 0;
const fields = new Set([
  'schema',
  'version',
  'time',
  'actor',
  'type',
  'ref',
  'amount',
  'subject',
  'previous',
  'stateHash',
  'requestHash',
  'fingerprint',
  'publicKey',
  'signature',
]);

function check(ok, code = 'INTEGRITY') {
  if (!ok) throw Object.assign(new Error(code), { code });
}

// JSON values only. Sort own string keys lexically in every object. This
// defines the exact UTF-8 message even if a transport reorders JSON fields.
function encode(value) {
  if (Array.isArray(value)) return '[' + Array.from(value, encode).join(',') + ']';
  if (value && typeof value === 'object') {
    check([null, Object.prototype].includes(Object.getPrototypeOf(value)), 'INVALID');
    const pairs = Object.keys(value)
      .sort()
      .map((k) => JSON.stringify(k) + ':' + encode(value[k]));
    return '{' + pairs.join(',') + '}';
  }
  check(
    value === null ||
      ['boolean', 'string'].includes(typeof value) ||
      (Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER),
    'INVALID'
  );
  return JSON.stringify(value);
}

function validBody(body) {
  return (
    body.schema === schema &&
    natural(body.version) &&
    body.version > 0 &&
    natural(body.time) &&
    validId(body.actor) &&
    validId(body.type) &&
    validId(body.ref) &&
    (!Object.hasOwn(body, 'amount') || natural(body.amount)) &&
    (!Object.hasOwn(body, 'subject') || validId(body.subject)) &&
    hex(body.previous) &&
    hex(body.stateHash) &&
    hex(body.requestHash) &&
    Object.keys(body).every((k) => fields.has(k))
  );
}

// Pin a fingerprint obtained separately. Trusting the receipt's own
// fingerprint would let another issuer substitute a self-signed record.
export function verifyReceipt(receipt, pinnedFingerprint) {
  try {
    const { signature, ...body } = receipt;
    if (
      !validBody(body) ||
      !hex(pinnedFingerprint) ||
      body.fingerprint !== pinnedFingerprint ||
      typeof signature !== 'string' ||
      signature.length !== 86 ||
      typeof body.publicKey !== 'string' ||
      body.publicKey.length !== 59
    )
      return false;
    const der = Buffer.from(body.publicKey, 'base64url');
    const sig = Buffer.from(signature, 'base64url');
    if (
      hash(der) !== pinnedFingerprint ||
      sig.toString('base64url') !== signature ||
      der.toString('base64url') !== body.publicKey
    )
      return false;
    const key = createPublicKey({ key: der, type: 'spki', format: 'der' });
    return key.asymmetricKeyType === 'ed25519' && verify(null, Buffer.from(encode(body)), key, sig);
  } catch {
    return false;
  }
}

function signingKey(path, fresh) {
  const memory = path === ':memory:';
  if (!fresh) return createPrivateKey(readFileSync(path + '.key'));
  const { privateKey } = generateKeyPairSync('ed25519');
  if (!memory) {
    // Never reset a missing database under an existing identity.
    const create = { flag: 'wx', mode: 0o600 };
    writeFileSync(path + '.key', privateKey.export({ type: 'pkcs8', format: 'pem' }), create);
    writeFileSync(path, '', create);
  }
  return privateKey;
}

export class Store {
  #db;
  #key;
  #publicKey;
  #fingerprint;
  #verified;
  #history;
  get fingerprint() {
    return this.#fingerprint;
  }

  constructor(path, initialState) {
    const fresh = path === ':memory:' || !existsSync(path);
    this.#key = signingKey(path, fresh);
    check(this.#key.asymmetricKeyType === 'ed25519');
    const der = createPublicKey(this.#key).export({ type: 'spki', format: 'der' });
    this.#publicKey = der.toString('base64url');
    this.#fingerprint = hash(der);
    this.#db = new DatabaseSync(path);
    try {
      this.#db.exec('PRAGMA busy_timeout = 5000; PRAGMA trusted_schema = OFF;');
      if (fresh) {
        this.#db.exec(`
          BEGIN IMMEDIATE;
          CREATE TABLE snapshot (
            id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT NOT NULL,
            genesis TEXT NOT NULL, seal TEXT NOT NULL, version INTEGER NOT NULL,
            state TEXT NOT NULL
          ) STRICT;
          CREATE TABLE events (
            version INTEGER PRIMARY KEY, token TEXT UNIQUE NOT NULL,
            digest TEXT NOT NULL, receipt TEXT NOT NULL
          ) STRICT;
          CREATE TRIGGER events_update BEFORE UPDATE ON events BEGIN
            SELECT RAISE(ABORT, 'append only'); END;
          CREATE TRIGGER events_delete BEFORE DELETE ON events BEGIN
            SELECT RAISE(ABORT, 'append only'); END;
        `);
        const salt = randomBytes(32).toString('hex');
        const state = encode(initialState);
        const genesis = hash(salt + state);
        const seal = this.#sign([schema, 0, salt, genesis]);
        this.#db
          .prepare('INSERT INTO snapshot VALUES (1, ?, ?, ?, 0, ?)')
          .run(salt, genesis, seal, state);
        this.#db.exec('COMMIT');
      }
      this.read(); // Verify before exposing this handle.
    } catch (err) {
      this.close();
      throw err;
    }
  }

  #sign(body) {
    return sign(null, Buffer.from(encode(body)), this.#key).toString('base64url');
  }

  // Only retain the current private snapshot. Earlier states are committed
  // by salted hashes. The token binds the deduplication key to its event.
  #inspect() {
    const snap = this.#db.prepare('SELECT * FROM snapshot WHERE id=1').get();
    const epoch = this.#db.prepare('PRAGMA data_version').get().data_version;
    check(snap && natural(snap.version) && hex(snap.salt) && hex(snap.genesis));
    // Any other connection committing a change invalidates this cache.
    if (this.#verified !== epoch || this.#history?.length !== snap.version) {
      check(this.#sign([schema, 0, snap.salt, snap.genesis]) === snap.seal);
      const history = [];
      let previous = snap.genesis;
      for (const row of this.#db.prepare('SELECT * FROM events ORDER BY version').iterate()) {
        const r = JSON.parse(row.receipt);
        check(
          row.version === history.length + 1 &&
            r.version === row.version &&
            r.previous === previous &&
            hex(row.token) &&
            hex(row.digest) &&
            hash(row.token + row.digest) === r.requestHash &&
            verifyReceipt(r, this.fingerprint) &&
            encode(r) === row.receipt
        );
        previous = hash(row.receipt);
        history.push(r);
      }
      check(snap.version === history.length);
      this.#verified = epoch;
      this.#history = history;
    }
    const last = this.#history.at(-1);
    check(hash(snap.salt + snap.state) === (last?.stateHash ?? snap.genesis));
    return { ...snap, previous: last ? hash(encode(last)) : snap.genesis };
  }

  #transaction(write, run) {
    this.#db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = run(this.#inspect());
      this.#db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.#db.exec('ROLLBACK');
      } catch {
        /* SQLite may already have aborted */
      }
      throw err;
    }
  }

  read() {
    return this.#transaction(false, ({ version, state }) => ({
      version,
      state: JSON.parse(state),
    }));
  }

  receipts() {
    return this.#transaction(false, () => structuredClone(this.#history));
  }

  commit({ version, actor, key, command }, reduce) {
    check(
      natural(version) &&
        validId(actor) &&
        validId(command?.type) &&
        typeof key === 'string' &&
        /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(key),
      'INVALID'
    );
    return this.#transaction(true, (snap) => {
      const token = hash(encode([snap.salt, actor, key.toLowerCase()]));
      const digest = hash(encode([snap.salt, version, command]));
      const replay = this.#db
        .prepare('SELECT version, digest FROM events WHERE token=?')
        .get(token);
      if (replay) {
        check(replay.digest === digest, 'REPLAY');
        return {
          version: replay.version,
          receipt: structuredClone(this.#history[replay.version - 1]),
        };
      }
      check(version === snap.version, 'STALE');
      const state = JSON.parse(snap.state);
      const time = Date.now();
      check(time >= (this.#history.at(-1)?.time ?? 0), 'CLOCK_ROLLBACK');
      const result = reduce(state, actor, structuredClone(command), time);
      const encoded = encode(state);
      const next = version + 1;
      // Allowlist the projection. Free text, location, raw keys, private
      // command details and all other reducer output stay off the receipt.
      const body = {
        schema,
        version: next,
        time,
        actor,
        type:
          result?.diverted === true
            ? command.type.startsWith('crew.')
              ? 'crew.expire'
              : 'gig.expire'
            : command.type,
        ref: result?.ref,
        ...(result?.amount !== undefined && { amount: result.amount }),
        ...(result?.subject !== undefined && { subject: result.subject }),
        previous: snap.previous,
        stateHash: hash(snap.salt + encoded),
        requestHash: hash(token + digest),
        publicKey: this.#publicKey,
        fingerprint: this.fingerprint,
      };
      check(validBody(body), 'INVALID');
      const receipt = { ...body, signature: this.#sign(body) };
      this.#db
        .prepare('INSERT INTO events VALUES (?, ?, ?, ?)')
        .run(next, token, digest, encode(receipt));
      this.#db.prepare('UPDATE snapshot SET state=?, version=? WHERE id=1').run(encoded, next);
      this.#history.push(structuredClone(receipt));
      return { version: next, receipt };
    });
  }

  close() {
    this.#db.close();
  }
}
