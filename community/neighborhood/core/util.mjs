import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { apportion, canon } from './shared.mjs';
export { apportion, canon };

/** A refusal a person can read. `commit` keeps the state change that caused the refusal. */
export class Fail extends Error {
  constructor(code, en, es, { status = 409, commit = false, detail } = {}) {
    super(en);
    Object.assign(this, { code, en, es, status, commit, detail });
  }
  toJSON() {
    return { error: { code: this.code, en: this.en, es: this.es, detail: this.detail } };
  }
}
export const fail = (code, en, es, more) => {
  throw new Fail(code, en, es, more);
};
export const need = (ok, ...rest) => {
  if (!ok) fail(...rest);
};

export const sha = (x) => createHash('sha256').update(x).digest('hex');
/** Domain-separated digest, so a digest for one purpose can never be replayed as another. */
export const digest = (purpose, x) => sha(purpose + '\n' + canon(x));
export const token = (n = 32) => randomBytes(n).toString('base64url');
export const id = (prefix) => prefix + '_' + randomBytes(10).toString('hex');
export const uuid = randomUUID;
/** A stable operation id for work the system repeats, so a retry can never create a second effect. */
export function stableOp(...parts) {
  const h = sha(canon(['ps.op.v1', ...parts]));
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
