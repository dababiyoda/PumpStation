import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { sha } from './core/util.mjs';
import { writeStatement } from './core/identity.mjs';

/** A complete, separate client: its own device key, its own session, nothing shared with any other. */
export class Phone {
  constructor(url, { label = 'Test phone', shared = false } = {}) {
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.url = url;
    this.key = pair.privateKey;
    const { kty, crv, x, y } = pair.publicKey.export({ format: 'jwk' });
    this.device = { device: { kty, crv, x, y }, label, shared };
  }
  /** A lost connection is retried with the same signed bytes. The operation id makes that safe. */
  async #send(path, init = {}, tries = path.startsWith('/api/auth') ? 1 : 3) {
    let res;
    for (let i = 1; !res; i++)
      try {
        res = await this.#fetch(path, init);
      } catch (e) {
        if (i >= tries) throw Object.assign(e, { code: 'NETWORK' });
      }
    const body = await res.json();
    if (!res.ok) throw Object.assign(new Error(body.error?.en ?? res.statusText), { code: body.error?.code, status: res.status, es: body.error?.es, detail: body.error?.detail });
    return body;
  }
  #fetch(path, init) {
    return fetch(this.url + path, { ...init, headers: { ...(this.token && { authorization: 'Bearer ' + this.token }), 'x-ps-client': '1', ...init.headers } });
  }
  async auth(route, body = {}) {
    const out = await this.#send('/api/auth/' + route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (out.token) Object.assign(this, { token: out.token, sid: out.sid, person: out.person });
    return out;
  }
  signup = (handle, name, passphrase = `${handle} walks by the river`, lang = 'en') => this.auth('signup', { handle, name, passphrase, lang, ...this.device });
  login = (handle, passphrase = `${handle} walks by the river`) => this.auth('login', { handle, passphrase, ...this.device });
  /** Build a signed request without sending it, so a test can lose, repeat, race or tamper with it. */
  request(name, input = {}, { as, op = randomUUID() } = {}) {
    const body = JSON.stringify({ op, name, input, ...(as && { as }) });
    const statement = Buffer.from(writeStatement(this.url, this.sid ?? '', op, sha(body)));
    return { body, op, sig: sign('sha256', statement, { key: this.key, dsaEncoding: 'ieee-p1363' }).toString('base64url') };
  }
  submit = (r) => this.#send('/api/do', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ps-sig': r.sig }, body: r.body });
  do = (name, input, opts) => this.submit(this.request(name, input, opts));
  view = (name, input = {}, as) => this.#send(`/api/view/${name}?q=${encodeURIComponent(JSON.stringify(input))}${as ? '&as=' + as : ''}`);
}
