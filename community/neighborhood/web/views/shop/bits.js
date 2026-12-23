import qrcode from '/vendor/qr.js';
import { act, btn, field, form, h, icon, money, photo, refresh, sheet, state, t, toast, view, when } from '../../kit.js';
import { placeField } from '../create.js';

/** Small pieces every shop screen uses. */
export const say = (en, es) => (state.lang === 'es' && es ? es : en);
export const local = (x) => say(x.name, x.es);
/** Words the setup suggests. A shop that kept them gets both languages; its own words are left alone. */
const COMMON = { 'Sales tax': 'Impuesto de venta', Food: 'Comida', Drinks: 'Bebidas', Sweets: 'Postres' };
export const common = (x) => t(x, COMMON[x] ?? x);
export const mins = (n) => (n % 60 === 0 && n >= 60 ? t(`${n / 60} ${n === 60 ? 'hour' : 'hours'}`, `${n / 60} ${n === 60 ? 'hora' : 'horas'}`) : t(`${n} minutes`, `${n} minutos`));
export const day = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString(state.lang === 'es' ? 'es-US' : 'en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
export const KIND = () => ({ order: t('Pickup orders', 'Pedidos para recoger'), checkout: t('At the counter', 'En el mostrador'), invoice: t('Bills', 'Facturas'), kept: t('Kept from orders not collected', 'Retenido de pedidos no recogidos') });

/** Shops and things have to be somewhere, so the remote choice is left out. A shop's spot is public, so its hint says less. */
export const areaField = (hint) => {
  const f = placeField();
  f.querySelector('[value=remote]').remove();
  if (hint) f.querySelector('small').textContent = hint;
  return f;
};
export const tab = (label, to, on) => h('a.chip.shop-tab', { href: '#' + to, 'aria-current': on && 'page' }, label);

/** A time at the end of a sentence. Spanish writes "p. m.", so the sentence would end in two points. */
export const endAt = (x) => when(x).replace(/\.$/, '');

// Fetched while there is still a network, because this is the picture that says there is none.
icon('wifi-off');

/* ---------- pictures ---------- */
const seen = new Map();
/** A photo someone added, loaded after the page is readable. Text never waits for it. */
export function picture(ref, alt, cls = '') {
  const box = h('span.shop-pic', { class: cls });
  if (!seen.has(ref)) seen.set(ref, view('shop.picture', { ref }, null));
  seen.get(ref).then((p) => box.append(h('img', { src: `data:${p.mime};base64,${p.data}`, alt })), () => seen.delete(ref));
  return box;
}
export function photoButton(ref, as, label = t('Add a photo', 'Agregar foto'), done) {
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': label, onchange: async (e) => {
    if (!e.target.files[0]) return;
    try {
      const { mime, data } = await photo(e.target.files[0], 900);
      await act('shop.photo', { ref, mime, data }, { as });
      seen.delete(ref);
      toast(t('Photo saved.', 'Foto guardada.'));
      done?.();
      refresh();
    } catch (x) {
      toast(say(x.message, x.es), 'bad');
    }
  } });
  return [file, btn(label, () => file.click(), { ic: 'camera' })];
}
/** One photo picked for a condition note or a claim. It stays on this phone until the note is sent. */
export function photoField(label) {
  let pic = null;
  const shot = h('img.shot', { hidden: true, alt: t('Your photo', 'Tu foto') });
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': label, onchange: async (e) => {
    if (!e.target.files[0]) return;
    pic = await photo(e.target.files[0]).catch((x) => void toast(say(x.message, x.es), 'bad'));
    if (pic) (shot.src = pic.url), (shot.hidden = false);
  } });
  return { node: [shot, file, btn(label, () => file.click(), { ic: 'camera' })], send: async (agreement) => (pic ? (await act('evidence.photo', { agreement, mime: pic.mime, data: pic.data })).blob : undefined) };
}

/* ---------- prices ---------- */
/** What someone typed as whole cents, or null when it is not an amount. Never through floating point. */
export function cents(text) {
  const m = /^\$?(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  return m && Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}
const row = (label, n, cls = '') => h('div', { class: cls }, h('dt', label), h('dd.num', n));
/** Every amount that makes up a total, in the order a person would add them. */
export const bill = (b, { tipName, more = [] } = {}) =>
  h('dl.shop-bill', b.discounts?.length || b.tax || b.tip ? row(t('Items', 'Productos'), money(b.subtotal)) : '', (b.discounts ?? []).map((d) => row(local(d), '−' + money(d.amount))), b.tax ? row(common(b.taxLabel), money(b.tax)) : '', b.tip ? row(tipName ? t(`Tip for ${tipName}`, `Propina para ${tipName}`) : t('Tip', 'Propina'), money(b.tip)) : '', ...more.map(([k, v]) => row(k, v)), row(t('Total', 'Total'), money(b.total), 'sum'));
/** The thing with its size and extras, for sentences where a person decides about it. */
export const full = (l) => [local(l), ...(l.options ?? []).map((o) => local(o))].join(', ');
export const lines = (list) =>
  h('ul.shop-lines', list.map((l) => h('li', { class: l.left === 0 ? 'gone' : '' }, h('b.num', `${l.left ?? l.qty} ×`), h('span', local(l), l.options?.length ? h('small', l.options.map((o) => local(o)).join(', ')) : '', l.gone ? h('small', l.left ? t(`${l.gone} not available`, `${l.gone} no disponibles`) : t('Not available. Returned to you.', 'No disponible. Se devolvió.')) : ''), h('span.num', money((l.left ?? l.qty) * l.unit)))));

export const qty = (value, min = 1) => {
  const out = h('output', { 'aria-live': 'polite' }, String(value));
  const step = (d) => ((value = Math.max(min, Math.min(99, value + d))), (out.textContent = value), out.dispatchEvent(new Event('change', { bubbles: true })));
  return { node: h('span.shop-qty', h('button.x', { type: 'button', 'aria-label': t('One less', 'Uno menos'), onclick: () => step(-1) }, icon('minus')), out, h('button.x', { type: 'button', 'aria-label': t('One more', 'Uno más'), onclick: () => step(1) }, icon('plus'))), get: () => value };
};
/** Size, extras and how many. Resolves with { qty, options }, or nothing when it was closed. */
export const choose = (i, submit, { count = true } = {}) =>
  sheet(say(i.name, i.other?.name), (close) => {
    const n = qty(1);
    const about = say(i.about, i.other?.about);
    const body = form(
      [
        i.photo && picture(i.id, say(i.name, i.other?.name), 'big'),
        about && h('p', about),
        ...i.options.map((o, g) =>
          h('fieldset', h('legend', local(o), h('small', ' ', o.pick === 'one' ? t('Choose one', 'Elige una') : t('Optional', 'Opcional'))), o.choices.map((c, k) => h('label.check', h('input', { type: o.pick === 'one' ? 'radio' : 'checkbox', name: `g${g}`, value: `${g}.${k}`, checked: o.pick === 'one' && k === 0 }), h('span', local(c), c.extra ? h('small', '+' + money(c.extra)) : ''))))
        ),
        count && h('div.shop-row', h('span', t('How many', 'Cuántos')), n.node),
      ],
      submit,
      async () => close({ qty: n.get(), options: [...body.querySelectorAll('input:checked')].map((x) => x.value) })
    );
    return body;
  });

/**
 * A tip is offered once, starts at none, and always names who gets it. `onpick(tip, who)` runs on every change.
 * Call `.base(cents)` on the result when the purchase changes: a chosen percentage stays that percentage.
 */
export function tips(people, onpick) {
  if (!people.length) return Object.assign(h('div'), { base() {} });
  let now = 0;
  let percent = 0;
  let goods = 0;
  let to = people[0].id;
  const other = field('tip-other', t('Another amount', 'Otro monto'), { type: 'money' });
  const typed = other.querySelector('input');
  const chips = h('div.shop-tips', { role: 'group', 'aria-label': t('Tip', 'Propina') });
  const worth = (p) => Math.round((goods * p) / 100);
  const set = (n) => {
    now = n;
    draw();
    onpick(now, now ? to : undefined);
  };
  // Kept in place, so choosing one does not throw the keyboard back to the top of the page.
  const buttons = [0, 10, 15, 20].map((p) => h('button.chip', { type: 'button', onclick: () => ((typed.value = ''), (percent = p), set(worth(p))) }, p ? h('span', `${p}%`, h('small')) : t('No tip', 'Sin propina')));
  const draw = () =>
    buttons.forEach((b, i) => {
      const p = [0, 10, 15, 20][i];
      b.disabled = p > 0 && !goods;
      b.setAttribute('aria-pressed', String(p ? percent === p : !now && !percent));
      if (p) b.querySelector('small').textContent = goods ? money(worth(p)) : '';
    });
  chips.append(...buttons);
  draw();
  typed.addEventListener('change', () => {
    const n = cents(typed.value);
    if (n === null) typed.value = '';
    percent = 0;
    set(n ?? 0);
  });
  const pick = people.length > 1 ? field('tip-to', t('Goes to', 'Es para'), { options: people.map((p) => [p.id, p.name]), value: to, onchange: (e) => ((to = e.target.value), now && onpick(now, to)) }) : '';
  const node = h('section.part', h('h2', t('Add a tip?', '¿Dejar propina?')), h('p.muted', people.length > 1 ? t('Optional. All of it goes to the person you choose, not to the shop.', 'Opcional. Todo es para la persona que elijas, no para la tienda.') : t(`Optional. All of it goes to ${people[0].name}, not to the shop.`, `Opcional. Todo es para ${people[0].name}, no para la tienda.`)), chips, h('div.two', other, pick));
  return Object.assign(node, {
    base(n) {
      goods = n;
      draw();
      if (percent && worth(percent) !== now) set(worth(percent));
    },
  });
}

/* ---------- a link people can scan, tap or type ---------- */
export function qr(text, label) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: `0 0 ${n + 8} ${n + 8}`, class: 'shop-qr', role: 'img', 'aria-label': label, 'shape-rendering': 'crispEdges' })) el.setAttribute(k, v);
  for (const [tag, attrs] of [['rect', { width: n + 8, height: n + 8, fill: '#fff' }], ['path', { d, fill: '#000' }]]) {
    const c = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) c.setAttribute(k, v);
    el.append(c);
  }
  return el;
}
export const url = (route) => `${location.origin}/#${route}`;
export async function share(title, link) {
  if (navigator.share) return navigator.share({ title, url: link }).catch(() => {});
  await navigator.clipboard.writeText(link);
  toast(t('Link copied.', 'Enlace copiado.'));
}
export const shareSheet = (title, link) => sheet(title, () => [h('div.shop-code', qr(link, t('QR code for this link', 'Código QR de este enlace'))), h('p.mono', link), h('div.actions', btn(t('Share the link', 'Compartir enlace'), () => share(title, link), { ic: 'share-2', kind: 'primary' }), btn(t('Print', 'Imprimir'), () => print(), { ic: 'printer' }))]);

/** Where something is now, and what comes next. */
export const steps = (list, at) => h('ol.shop-steps', list.map(([label, time], i) => h('li', { class: i < at ? 'done' : '', 'aria-current': i === at && 'step' }, icon(i < at ? 'circle-check' : i === at ? 'circle-dot' : 'circle'), h('span', label, time && h('small', when(time))))));
/** One question answered in a person's own words, then sent. */
export const askWhy = (title, label, submit, send, { hint } = {}) => sheet(title, (close) => form([field('text', label, { type: 'area', required: true, hint })], submit, async (f) => (await send(f.text), close(), refresh())));
