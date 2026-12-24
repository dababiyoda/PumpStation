import * as shared from '/shared.mjs';
export { apportion, canon, explain, meters } from '/shared.mjs';

/* ---------- language ---------- */
export const state = { me: null, lang: 'en', params: {}, dirty: false, as: null };
state.lang = store('lang') ?? (navigator.language?.startsWith('es') ? 'es' : 'en');
/** Spanish hours end in "p. m.", so a sentence that ends with one would show two full stops. */
export const t = (en, es) => (state.lang === 'es' ? es?.replace?.(/\b([ap]\. m\.)\./g, '$1') ?? es : en);
export function store(k, v) {
  try {
    if (v === undefined) return JSON.parse(localStorage.getItem('ps.' + k));
    v === null ? localStorage.removeItem('ps.' + k) : localStorage.setItem('ps.' + k, JSON.stringify(v));
  } catch {
    return null;
  }
}
export const money = (n, asset = 'USD') => shared.money(n, asset, state.lang);
export const when = (at) => shared.when(at, state.lang, Intl.DateTimeFormat().resolvedOptions().timeZone);
export function until(at, now = Date.now()) {
  const m = Math.round((at - now) / 60000);
  if (!m) return t('just now', 'ahora');
  const a = Math.abs(m);
  const n = a < 60 ? [a, 'min', 'min'] : a < 2880 ? [Math.round(a / 60), 'h', 'h'] : [Math.round(a / 1440), a < 2160 ? 'day' : 'days', a < 2160 ? 'día' : 'días'];
  const x = `${n[0]} ${t(n[1], n[2])}`;
  return m >= 0 ? t(`in ${x}`, `en ${x}`) : t(`${x} ago`, `hace ${x}`);
}
export const far = (m) => (m === null || m === undefined ? '' : m < 1000 ? `${Math.round(m / 50) * 50} m` : state.lang === 'es' ? `${(m / 1000).toFixed(m < 1e4 ? 1 : 0)} km` : `${(m / 1609).toFixed(m < 16090 ? 1 : 0)} mi`);
/** The reader's language when the author gave one, always with a way back to the governing words. */
export function words(x) {
  const other = x.other && x.lang !== state.lang ? x.other : null;
  return { ...x, ...(other ?? {}), translated: !!other, machine: !!other?.machine };
}

/* ---------- DOM. Text is always text; nothing here parses markup. ---------- */
export function h(tag, props, ...kids) {
  if (props === null || typeof props !== 'object' || props instanceof Node || Array.isArray(props)) (kids = [props, ...kids]), (props = {});
  const [, name, rest] = /^([a-z0-9]+)(.*)$/.exec(tag);
  const el = document.createElement(name);
  for (const m of rest.matchAll(/([.#])([\w-]+)/g)) m[1] === '.' ? el.classList.add(m[2]) : (el.id = m[2]);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') v.split(' ').filter(Boolean).forEach((c) => el.classList.add(c));
    else if (k === 'style') Object.assign(el.style, v);
    else if (['value', 'checked', 'disabled', 'selected', 'hidden', 'open', 'indeterminate'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
export function add(el, kids) {
  for (const k of [kids].flat(9)) if (k !== null && k !== undefined && k !== false && k !== '') el.append(k instanceof Node ? k : String(k));
  return el;
}
const icons = {};
export function icon(name, label) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', class: 'icon', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) el.setAttribute(k, v);
  label ? (el.setAttribute('role', 'img'), el.setAttribute('aria-label', label)) : el.setAttribute('aria-hidden', 'true');
  (icons[name] ??= import(`/vendor/icons/${name}.js`)).then(({ default: d }) => {
    for (const [tag, attrs] of d) {
      const c = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs)) if (k !== 'key') c.setAttribute(k, v);
      el.append(c);
    }
  }, () => {});
  return el;
}
export const btn = (label, onclick, { kind = '', ic, disabled, type = 'button', ...rest } = {}) =>
  h('button.btn', { type, class: kind, disabled, onclick: onclick && ((e) => work(e.currentTarget, () => onclick(e))), ...rest }, ic && icon(ic), h('span', label));
export const link = (label, to, { ic, kind = 'text' } = {}) => h('a.btn', { href: '#' + to, class: kind }, ic && icon(ic), h('span', label));
export const tag = (label, kind = '', ic) => h('span.tag', { class: kind }, ic && icon(ic), label);
export const avatar = (card) => h('span.avatar', { 'aria-hidden': 'true', class: card?.kind ?? 'person' }, ['agent', 'device', 'service'].includes(card?.kind) ? icon('bot') : ['org', 'group', 'household', 'campaign'].includes(card?.kind) ? icon('store') : (card?.name ?? '?').trim()[0]?.toUpperCase());
/** People, organizations, software and machines are never shown the same way. */
export const who = (card, sub) =>
  h('span.who', avatar(card), h('span', h('b', card?.name ?? '—'), h('small', sub ?? ['@' + card?.handle, card?.kind === 'agent' && t(`software agent run by ${card.sponsor}`, `agente de software de ${card.sponsor}`), card?.kind === 'device' && t(`machine run by ${card.sponsor}`, `máquina de ${card.sponsor}`)].filter(Boolean).join(' · '))));
/** A labeled list of facts. */
export const facts = (rows) => h('dl.facts', rows.filter(Boolean).map(([k, v]) => h('div', h('dt', k), h('dd', v))));
export const empty = (ic, title, text, ...more) => h('div.empty', icon(ic), h('h2', title), text && h('p', text), ...more);
export const section = (title, ...kids) => h('section.part', title && h('h2', title), ...kids);
export const page = (title, ...kids) => h('div.page', h('header.top', h('h1', title)), ...kids);

/* ---------- forms ---------- */
let ids = 0;
/** field('amount', t('Pay','Pago'), { type:'money', value, hint, required }) */
export function field(name, label, { type = 'text', hint, value, options, rows, ...rest } = {}) {
  const fid = `f${++ids}-${name}`;
  const common = { name, id: fid, 'data-type': type, ...(hint && { 'aria-describedby': fid + 'h' }), ...rest };
  let input;
  if (options) input = h('select', common, options.map(([v, l]) => h('option', { value: String(v), selected: String(v) === String(value) }, l)));
  else if (type === 'area') input = h('textarea', { rows: rows ?? 3, ...common, value: value ?? '' });
  else if (type === 'check') return h('label.check', { for: fid }, h('input', { ...common, type: 'checkbox', checked: !!value }), h('span', label, hint && h('small', { id: fid + 'h' }, hint)));
  else input = h('input', { ...common, type: { money: 'text', when: 'datetime-local' }[type] ?? type, ...(type === 'money' && { inputmode: 'decimal', autocomplete: 'off', placeholder: '0' }), value: value === undefined || value === null ? '' : type === 'money' ? String(value / 100) : type === 'when' ? local(value) : value });
  return h('div.field', h('label', { for: fid }, label), type === 'money' ? h('span.cash', h('i', rest['data-asset'] ?? '$'), input) : input, hint && h('small', { id: fid + 'h' }, hint));
}
const local = (at) => {
  const d = new Date(at - new Date(at).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
};
/** Reads named inputs into typed values. Money becomes integer cents by text, never by floating point. */
export function read(form) {
  const out = {};
  for (const el of form.querySelectorAll('[name]')) {
    const type = el.dataset.type;
    let v = el.type === 'checkbox' ? el.checked : el.type === 'radio' ? (el.checked ? el.value : undefined) : el.value.trim();
    if (v === '' || v === undefined) continue;
    if (type === 'money') {
      const m = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(v.replace(/[\s$]/g, ''));
      if (!m) throw Object.assign(new Error(t('Write the amount like 65 or 65.50.', 'Escribe el monto como 65 o 65.50.')), { el });
      v = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
    } else if (type === 'number') v = Number(v);
    else if (type === 'when') v = new Date(v).getTime();
    else if (el.dataset.int) v = Number(v);
    out[el.name] = v;
  }
  return out;
}
/** form(fields, submitLabel, async (values, form) => {...}) */
export function form(kids, submit, onsubmit, { kind = 'primary', more } = {}) {
  const err = h('p.error', { role: 'alert', hidden: true });
  const f = h('form', { novalidate: true, oninput: () => (state.dirty = true) }, kids, err, h('div.actions', btn(submit, null, { kind, type: 'submit' }), more));
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    err.hidden = true;
    const bad = [...f.querySelectorAll('[required]')].find((el) => (el.type === 'checkbox' ? !el.checked : !el.value.trim()));
    if (bad) return show(t('Fill in this part first.', 'Completa esta parte primero.'), bad);
    work(f.querySelector('[type=submit]'), async () => {
      try {
        await onsubmit(read(f), f);
        state.dirty = false;
      } catch (x) {
        if (x.silent) return;
        show(message(x), x.el ?? (typeof x.detail === 'string' && f.querySelector(`[name="${CSS.escape(x.detail.split('.').pop())}"]`)));
      }
    });
  });
  function show(text, el) {
    err.textContent = text;
    err.hidden = false;
    f.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
    if (el) el.setAttribute('aria-invalid', 'true'), el.focus();
  }
  return f;
}
async function work(b, fn) {
  if (b.disabled || b.getAttribute('aria-busy') === 'true') return;
  b.setAttribute('aria-busy', 'true');
  try {
    await fn();
  } catch (e) {
    if (!e.silent) toast(message(e), 'bad');
  } finally {
    b.removeAttribute('aria-busy');
  }
}
export const message = (e) => (state.lang === 'es' && e.es) || e.message || t('That did not work.', 'No funcionó.');

/* ---------- overlays ---------- */
let toastTimer;
export function toast(text, kind = '') {
  const el = document.getElementById('toast');
  el.className = 'on ' + kind;
  el.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = ''), Math.min(9000, 3000 + text.length * 45));
}
const dlg = () => document.getElementById('sheet');
/** sheet(title, body) or sheet(title, close => body). Resolves with whatever close(value) is given. */
export function sheet(title, body, { wide } = {}) {
  const d = dlg();
  if (d.open) d.close();
  d.finish?.();
  const back = document.activeElement;
  return new Promise((ok) => {
    let result;
    const finish = () => {
      d.finish = null;
      state.dirty = false;
      d.replaceChildren();
      back?.isConnected && back.focus();
      ok(result);
    };
    const close = (v) => {
      if (d.finish !== finish) return;
      result = v;
      if (d.open) d.close();
      finish();
    };
    d.finish = finish;
    d.className = wide ? 'wide' : '';
    d.replaceChildren(h('header', h('h2#sheet-title', title), h('button.x', { type: 'button', onclick: () => close(), 'aria-label': t('Close', 'Cerrar') }, icon('x'))), add(h('div.sheet'), typeof body === 'function' ? body(close) : body));
    // The browser reports a close a moment later. By then the next sheet may be open, and it must not be emptied.
    d.onclose = () => d.open || d.finish?.();
    // A handler that returns false cancels the click, and with it every form in the sheet.
    d.onclick = (e) => {
      if (e.target === d) close();
    };
    d.showModal();
  });
}
/** A plain yes/no before something consequential. The first line says exactly what happens. */
export const confirm = (title, lines, yes, { kind = 'primary' } = {}) =>
  sheet(title, (close) => [h('ul.plain', [lines].flat().map((l) => h('li', l))), h('div.actions', btn(yes, () => close(true), { kind }), btn(t('Not now', 'Ahora no'), () => close(false)))]);

/* ---------- identity on this device ---------- */
const DB = 'pumpstation';
const idb = (mode, fn) =>
  new Promise((ok, no) => {
    const o = indexedDB.open(DB, 1);
    o.onupgradeneeded = () => o.result.createObjectStore('kv');
    o.onerror = () => no(o.error);
    o.onsuccess = () => {
      const tx = o.result.transaction('kv', mode);
      const r = fn(tx.objectStore('kv'));
      tx.oncomplete = () => (o.result.close(), ok(r.result));
      tx.onerror = () => (o.result.close(), no(tx.error));
    };
  });
const kv = { get: (k) => idb('readonly', (s) => s.get(k)), set: (k, v) => idb('readwrite', (s) => s.put(v, k)), del: (k) => idb('readwrite', (s) => s.delete(k)) };
export const deviceStore = kv;
let key;
/** The private key is created here, cannot be exported, and never leaves this browser. */
export async function deviceKey(fresh = false) {
  if (!key && !fresh) key = await kv.get('key').catch(() => null);
  if (!key || fresh) {
    key = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    if (!store('shared')) await kv.set('key', key);
  }
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', key.publicKey);
  return { kty, crv, x, y };
}
export async function forgetDevice() {
  key = null;
  await kv.del('key').catch(() => {});
  await kv.del('pending').catch(() => {});
}
const enc = (s) => new TextEncoder().encode(s);
export const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc(s)));
const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/* ---------- talking to the server ---------- */
class ServerError extends Error {}
async function call(path, init) {
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw Object.assign(new Error('You are offline.'), { es: 'Sin conexión.', code: 'NETWORK' });
  }
  const body = await res.json();
  if (!res.ok) throw Object.assign(new ServerError(body.error?.en), { ...body.error, message: body.error?.en, status: res.status });
  return body;
}
export const auth = (route, body = {}) => call('/api/auth/' + route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
export const view = (name, input = {}, as = state.as) => call(`/api/view/${name}?q=${encodeURIComponent(JSON.stringify(input))}${as ? '&as=' + encodeURIComponent(as) : ''}`);
async function sign(name, input, { as = state.as, op = crypto.randomUUID() } = {}) {
  await deviceKey();
  const body = JSON.stringify({ op, name, input, ...(as && { as }) });
  const text = ['ps.do.v2', location.origin, state.me?.sid ?? '', op, await sha256(body)].join('\n');
  return { op, body, sig: b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.privateKey, enc(text))) };
}
const send = (r) => call('/api/do', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ps-sig': r.sig }, body: r.body });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * One tap, one effect. The signed request keeps its operation id through every retry, so a lost answer or
 * a double tap repeats the question and never the payment. If the network stays away, the request is kept
 * on this device and the bar at the top says plainly that it has not been sent.
 */
export async function act(name, input = {}, opts = {}) {
  const r = await sign(name, input, opts);
  try {
    return await deliver(r);
  } catch (e) {
    if (e.code === 'STEP_UP' && (await proveIt())) return deliver(await sign(name, input, { ...opts, op: r.op }));
    if (e.code === 'NETWORK' && !store('shared')) {
      await kv.set('pending', [...((await kv.get('pending')) ?? []), { ...r, name, at: Date.now(), sid: state.me?.sid }]);
      offline();
      throw Object.assign(new Error('Not sent yet. It will go when you are back online, once.'), { es: 'Aún no se envió. Se enviará una sola vez cuando vuelva la conexión.' });
    }
    throw e;
  }
}
async function deliver(r) {
  for (let i = 0; ; i++)
    try {
      return await send(r);
    } catch (e) {
      if (e.code !== 'NETWORK' || i === 2) throw e;
      await pause(300 * 3 ** i);
    }
}
export async function flush() {
  const list = (await kv.get('pending').catch(() => null)) ?? [];
  if (!list.length) return offline();
  const left = [];
  for (const r of list)
    if (r.sid !== state.me?.sid) continue;
    else
      try {
        await send(r);
        toast(t('Sent, once.', 'Enviado una sola vez.'));
      } catch (e) {
        if (e.code === 'NETWORK') left.push(r);
        else toast(message(e), 'bad');
      }
  await kv.set('pending', left);
  offline();
}
export async function offline() {
  const n = ((await kv.get('pending').catch(() => null)) ?? []).filter((r) => r.sid === state.me?.sid).length;
  const bar = document.getElementById('bar');
  bar.hidden = navigator.onLine && !n;
  bar.replaceChildren(h('span', n ? t(`${n} not sent yet. Nothing has changed until it is sent.`, `${n} sin enviar. Nada cambia hasta que se envíe.`) : t('You are offline.', 'Sin conexión.')), n ? btn(t('Try now', 'Intentar ahora'), flush, { kind: 'small' }) : '');
}
/** Ask the person to confirm it is them. Passkey first; passphrase where that is what they have. */
export async function proveIt() {
  const s = await auth('verify-start');
  if (s.options)
    try {
      const { startAuthentication } = await import('/vendor/webauthn/index.js');
      await auth('verify', { ticket: s.ticket, response: await startAuthentication({ optionsJSON: s.options }) });
      return true;
    } catch (e) {
      if (!s.passphrase) throw Object.assign(new Error('That was not confirmed. Nothing changed.'), { es: 'No se confirmó. Nada cambió.' });
      void e;
    }
  return sheet(t('Confirm it is you', 'Confirma que eres tú'), (close) =>
    form([field('passphrase', t('Your passphrase', 'Tu frase de acceso'), { type: 'password', autocomplete: 'current-password', required: true })], t('Confirm', 'Confirmar'), async (f) => {
      await auth('verify', f);
      close(true);
    })
  );
}
/** Take or choose a picture. Re-encoding drops the location and camera data hidden inside it. */
export async function photo(file, max = 1280) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = h('canvas', { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  for (const q of [0.82, 0.65, 0.45]) {
    const url = c.toDataURL('image/jpeg', q);
    if (url.length < 690_000) return { mime: 'image/jpeg', data: url.split(',')[1], url };
  }
  throw Object.assign(new Error('That photo is too large.'), { es: 'Esa foto es demasiado grande.' });
}
export const go = (to) => (location.hash === '#' + to ? window.dispatchEvent(new HashChangeEvent('hashchange')) : (location.hash = to));
export const refresh = () => window.dispatchEvent(new Event('ps:refresh'));
/** Places people name. Used only to center a search on this device; never sent as an identity or stored. */
export const PLACES = [
  ['Ybor City', 27.9601, -82.4378], ['Downtown Tampa', 27.9477, -82.4584], ['Seminole Heights', 27.9953, -82.4595], ['West Tampa', 27.9586, -82.4851], ['Sulphur Springs', 28.0225, -82.4526], ['Town ’n’ Country', 28.0106, -82.5773], ['USF / University', 28.0587, -82.4139], ['Brandon', 27.9378, -82.2859], ['Plant City', 28.0186, -82.1129], ['St. Petersburg', 27.7676, -82.6403], ['Miami', 25.7617, -80.1918], ['Bogotá', 4.711, -74.0721], ['Cali', 3.4516, -76.532], ['Medellín', 6.2442, -75.5812],
];
