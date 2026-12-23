// Offline operator provisions unguessable credentials. No self-enrollment,
// email, wallet mapping or client-supplied role in the independent lab.
import { randomBytes, createHash } from 'node:crypto';
import { roster } from './domain.mjs';
export const accountCodes = (extra = 0) =>
  Object.fromEntries(
    Object.keys(roster(extra)).map((id) => [id, randomBytes(32).toString('base64url')])
  );

const hash = (value) => createHash('sha256').update(value).digest('hex');
export function accountsBySecret(codes, extra = 0) {
  const principals = new Map();
  for (const actor of Object.keys(roster(extra))) {
    const secret = codes[actor];
    if (
      typeof secret !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(secret) ||
      principals.has(hash(secret))
    )
      throw new Error('Invalid account configuration');
    principals.set(hash(secret), actor);
  }
  return (code) => (typeof code === 'string' ? principals.get(hash(code)) : undefined);
}
