import { btn, empty, flush, forgetDevice, go, h, icon, link, message, offline, page, state, store, t, toast, view } from './kit.js';
import views from './views/index.js';

/**
 * The shell. Each view module contributes routes, entries on the Create sheet, and links on the You page.
 * routes: { name: { public?, run(params) => Node } }
 */
const routes = Object.assign({}, ...views.map((v) => v.routes ?? {}));
export const creates = views.flatMap((v) => v.create ?? []);
export const links = views.flatMap((v) => v.you ?? []);
const $ = (id) => document.getElementById(id);
const TABS = () => [
  ['near', 'map-pin', t('Near you', 'Cerca')],
  ['deals', 'handshake', t('Deals', 'Tratos')],
  ['create', 'plus', t('Create', 'Crear')],
  ['money', 'wallet', t('Money', 'Dinero')],
  ['you', 'circle-user-round', t('You', 'Tú')],
];
const SECTION = { offer: 'near', deal: 'deals', feed: 'near', security: 'you', notices: 'you', desk: 'you' };

export async function loadMe() {
  state.me = await view('me', {}, null).catch((e) => (e.code === 'NETWORK' ? state.me : null));
  if (!state.me?.signedIn) state.as = null;
  if (state.as && !state.me.orgs.some((o) => o.id === state.as && o.joined)) state.as = null;
  return state.me;
}
function nav(at) {
  const here = SECTION[at] ?? at;
  const acting = state.as && state.me?.orgs.find((o) => o.id === state.as);
  $('nav').replaceChildren(
    h('a.brand', { href: '#near' }, h('img', { src: '/icon.svg', alt: '' }), h('span', 'PumpStation', h('small', t('Test money only', 'Solo dinero de prueba')))),
    ...TABS().map(([to, ic, label]) =>
      h('a.tab', { href: '#' + to, class: to === 'create' ? 'make' : '', 'aria-current': to === here && 'page' }, h('span', icon(ic), to === 'you' && state.me?.unread ? h('i.dot', { 'aria-label': t(`${state.me.unread} new`, `${state.me.unread} nuevos`) }) : null), label)
    ),
    acting ? h('button.acting', { type: 'button', onclick: () => go('you') }, icon('store'), h('span', t('Acting for', 'Actuando por'), h('b', acting.name))) : ''
  );
}
/** A live update leaves the reader where they were: the same control, with the same half-typed word. */
function held(main) {
  const was = document.activeElement;
  if (was === main || !main.contains(was)) return null;
  const key = (el) => el.getAttribute('href') ?? el.getAttribute('aria-label') ?? el.getAttribute('name') ?? el.textContent;
  const alike = () => [...main.querySelectorAll(was.localName)].filter((el) => key(el) === key(was));
  const nth = alike().indexOf(was);
  const typed = /^(input|textarea)$/.test(was.localName) && !['checkbox', 'radio'].includes(was.type);
  return () => {
    const now = alike()[nth];
    if (!now) return;
    if (typed) now.value = was.value;
    now.focus({ preventScroll: true });
    if (typed && was.selectionStart !== null) now.setSelectionRange(was.selectionStart, was.selectionEnd);
  };
}
let turn = 0;
async function render({ keep = false } = {}) {
  const mine = ++turn;
  const [path, query = ''] = (location.hash.slice(1) || 'near').split('?');
  const [name, id, ...more] = path.split('/');
  const r = routes[name] ?? routes.near;
  document.documentElement.lang = state.lang;
  state.params = Object.fromEntries(new URLSearchParams(query));
  nav(name);
  const main = $('main');
  const y = scrollY;
  if (!keep) main.setAttribute('aria-busy', 'true');
  let node;
  try {
    node = !r.public && !state.me?.signedIn ? await routes.enter.run({ next: location.hash.slice(1) }) : await r.run({ id, more, ...state.params });
  } catch (e) {
    node = e.code === 'SIGN_IN' ? await routes.enter.run({ next: location.hash.slice(1) }) : page(e.code === 'NETWORK' ? t('You are offline', 'Sin conexión') : t('That page could not open', 'No se pudo abrir'), empty(e.code === 'NETWORK' ? 'wifi-off' : 'compass', message(e), '', btn(t('Try again', 'Intentar otra vez'), () => render()), link(t('Go to Near you', 'Ir a Cerca'), 'near')));
    if (!e.code) console.error(e);
  }
  if (mine !== turn) return;
  // A page may hand back the node already on screen after updating it in place, so typing and focus survive.
  if (node !== main.firstChild) {
    const back = keep ? held(main) : null;
    main.replaceChildren(node);
    back?.();
  }
  main.removeAttribute('aria-busy');
  document.title = (main.querySelector('h1')?.textContent ?? '') + ' · PumpStation';
  if (keep) scrollTo(0, y);
  else {
    scrollTo(0, 0);
    if (moved) main.focus({ preventScroll: true });
  }
  moved = true;
}
let moved = false;
/** New information never erases what someone is typing or a decision they are reading. */
let stale = false;
async function update() {
  await loadMe();
  if (document.getElementById('sheet').open || state.dirty) return void (stale = true);
  stale = false;
  render({ keep: true });
}
$('sheet').addEventListener('close', () => stale && setTimeout(update, 50));

let events;
export function listen() {
  events?.close();
  if (!state.me?.signedIn) return;
  events = new EventSource('/api/events');
  events.onmessage = update;
}
/** After sign-in, sign-out or a language change. */
export async function restart(to) {
  await loadMe();
  if (state.me?.signedIn && !store('lang')) state.lang = state.me.me.lang;
  listen();
  state.dirty = false;
  to !== undefined && location.hash !== '#' + to ? go(to) : render();
  flush();
}
export async function signOut() {
  const { act } = await import('./kit.js');
  await act('session.end', {}, { as: null }).catch(() => {});
  if (store('shared')) await forgetDevice();
  store('shared', null);
  state.me = null;
  state.as = null;
  sessionStorage.clear();
  await restart('near');
  toast(t('Signed out.', 'Sesión cerrada.'));
}
/** The phone's Back button closes whatever was open on top, like any app. */
addEventListener('hashchange', () => {
  if ($('sheet').open) $('sheet').close();
  $('toast').className = '';
  state.dirty = false;
  render();
});
addEventListener('ps:refresh', update);
addEventListener('online', flush);
addEventListener('offline', offline);
addEventListener('beforeunload', (e) => state.dirty && e.preventDefault());
document.addEventListener('visibilitychange', () => !document.hidden && state.me?.signedIn && update());
await restart();
offline();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
document.documentElement.dataset.ready = '1';
