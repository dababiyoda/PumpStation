import { Fail } from './util.mjs';

/**
 * Input contracts. One definition both validates a request and publishes its JSON Schema, so the
 * machine-readable contract cannot drift from what the server accepts.
 */
const bad = (path, en, es) => {
  throw new Fail('INPUT', `${path}: ${en}`, `${path}: ${es}`, { status: 400, detail: path });
};
const make = (check, schema) => ({ check, schema });

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
export const S = (min, max, { pattern, multiline = false } = {}) =>
  make(
    (v, p) => {
      if (typeof v !== 'string') bad(p, 'must be text', 'debe ser texto');
      v = v.normalize('NFC').trim();
      if (v.length < min) bad(p, min === 1 ? 'is required' : `needs at least ${min} characters`, min === 1 ? 'es obligatorio' : `necesita al menos ${min} caracteres`);
      if (v.length > max) bad(p, `is longer than ${max} characters`, `supera ${max} caracteres`);
      if (CONTROL.test(v) || (!multiline && /[\r\n]/.test(v))) bad(p, 'contains hidden characters', 'contiene caracteres ocultos');
      if (pattern && !pattern.test(v)) bad(p, 'has the wrong format', 'tiene un formato incorrecto');
      return v;
    },
    { type: 'string', minLength: min, maxLength: max, ...(pattern && { pattern: pattern.source }) }
  );
export const T = (min, max) => S(min, max, { multiline: true });
export const I = (min = 0, max = Number.MAX_SAFE_INTEGER) =>
  make(
    (v, p) => {
      if (!Number.isSafeInteger(v)) bad(p, 'must be a whole number', 'debe ser un número entero');
      if (v < min || v > max) bad(p, `must be between ${min} and ${max}`, `debe estar entre ${min} y ${max}`);
      return v;
    },
    { type: 'integer', minimum: min, maximum: max }
  );
export const B = make(
  (v, p) => (typeof v === 'boolean' ? v : bad(p, 'must be yes or no', 'debe ser sí o no')),
  { type: 'boolean' }
);
export const E = (...values) =>
  make((v, p) => (values.includes(v) ? v : bad(p, `must be one of ${values.join(', ')}`, `debe ser una de estas opciones: ${values.join(', ')}`)), { enum: values });
export const L = (item, max, min = 0) =>
  make(
    (v, p) => {
      if (!Array.isArray(v)) bad(p, 'must be a list', 'debe ser una lista');
      if (v.length > max || v.length < min) bad(p, `needs ${min} to ${max} entries`, `necesita de ${min} a ${max} elementos`);
      return v.map((x, i) => item.check(x, `${p}[${i}]`));
    },
    { type: 'array', items: item.schema, minItems: min, maxItems: max }
  );
export const Opt = (f, fallback) => ({ ...f, optional: true, fallback });
export const O = (fields) =>
  make(
    (v, p) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) bad(p, 'must be an object', 'debe ser un objeto');
      for (const k of Object.keys(v)) if (!Object.hasOwn(fields, k)) bad(p ? `${p}.${k}` : k, 'is not a known field', 'no es un campo conocido');
      const out = {};
      for (const [k, f] of Object.entries(fields)) {
        const at = p ? `${p}.${k}` : k;
        if (!Object.hasOwn(v, k) || v[k] === undefined || v[k] === null) {
          if (!f.optional) bad(at, 'is required', 'es obligatorio');
          if (f.fallback !== undefined) out[k] = structuredClone(f.fallback);
          continue;
        }
        out[k] = f.check(v[k], at);
      }
      return out;
    },
    {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.schema])),
      required: Object.entries(fields)
        .filter(([, f]) => !f.optional)
        .map(([k]) => k),
    }
  );

export const ID = S(3, 64, { pattern: /^[a-z][a-z0-9]*_[A-Za-z0-9_-]+$/ });
export const HEX = S(64, 64, { pattern: /^[0-9a-f]{64}$/ });
export const HANDLE = S(3, 24, { pattern: /^[a-z][a-z0-9_]{2,23}$/ });
export const LANG = E('en', 'es');
/** Milliseconds since the epoch, bounded to years people actually schedule in. */
export const AT = I(1_600_000_000_000, 4_102_444_800_000);
export const MONEY = I(1, 100_000_000_00);
export const ASSET = S(3, 12, { pattern: /^[A-Z][A-Z0-9-]{2,11}$/ });
