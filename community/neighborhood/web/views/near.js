import { EVIDENCE } from '/shared.mjs';
import { PLACES, act, btn, confirm, empty, explain, far, field, form, go, h, icon, link, money, page, refresh, section, sheet, state, store, t, tag, toast, until, view, when, who, words } from '../kit.js';

export const KIND = () => ({ job: t('Job', 'Trabajo'), shift: t('Shift', 'Turno'), bounty: t('Bounty', 'Recompensa'), errand: t('Favor', 'Favor'), service: t('Service', 'Servicio'), sale: t('For sale', 'En venta'), rental: t('To rent', 'En alquiler'), event: t('Event', 'Evento'), game: t('Game', 'Juego'), group: t('Group', 'Grupo'), project: t('Shared project', 'Proyecto compartido'), question: t('Paid question', 'Pregunta pagada'), lesson: t('Lesson', 'Clase'), machine: t('Machine needs a favor', 'Una máquina pide un favor') });
export const ICON = { job: 'package', shift: 'calendar-clock', bounty: 'target', errand: 'footprints', service: 'wrench', sale: 'shopping-bag', rental: 'key-round', event: 'ticket', game: 'gamepad-2', group: 'users', project: 'sprout', question: 'message-circle-question-mark', lesson: 'graduation-cap', machine: 'bot' };
const near = Object.assign({ place: null, within: 5000, where: 'all', kinds: [], people: false, funded: false, q: '', map: false }, JSON.parse(sessionStorage.near ?? '{}'));
const keep = () => (sessionStorage.near = JSON.stringify(near));
export const micro = (p) => ({ lat: Math.round(p.lat * 1e6), lon: Math.round(p.lon * 1e6) });
const query = () => ({ where: near.where, people: near.people, funded: near.funded, q: near.q, ...(near.kinds.length && { kinds: near.kinds }), ...(near.place && near.where !== 'remote' && near.within && { at: micro(near.place), within: near.within }) });
/** From a short walk to everywhere. The same steps widen the list, the map and a saved alert. */
export const REACH = () => [[1600, t('Walking distance', 'A pie')], [5000, t('Neighborhood', 'El barrio')], [16_000, t('City', 'La ciudad')], [80_000, t('Region', 'La región')], [500_000, t('A few hours away', 'A unas horas')], [0, t('Everywhere', 'Todas partes')]];
/** Someone who pays per megabyte can say so once on this phone: no pictures, and the list is not fetched again each time something changes. */
export const lowData = () => store('lowdata') ?? !!navigator.connection?.saveData;
/** Other modules say where their posts open. Without one, a post opens here. */
export const openers = {};
export const opener = (prefix, fn) => (openers[prefix] = fn);
/** Where any post opens, given at least its ref. */
export const postLink = (x) => (openers[x.ref.split('_')[0]] ?? ((r) => 'offer/' + r.ref))(x);

export function card(x) {
  const w = words(x);
  return h('a.post', { href: '#' + postLink(x) }, h('span.pic', { class: x.kind }, icon(ICON[x.kind])), h('span.what', h('b', w.title), h('small', [KIND()[x.kind], x.remote ? t('Anywhere', 'Desde cualquier lugar') : far(x.meters) || x.area, x.startsAt || x.starts_at ? when(x.starts_at) : null].filter(Boolean).join(' · ')), h('small', x.byCard.name, x.byCard.kind === 'agent' || x.byCard.kind === 'device' ? h('i', t(` · software run by ${x.byCard.sponsor}`, ` · software de ${x.byCard.sponsor}`)) : '', ' · ', until(x.at))), h('span.price', x.amount ? h('b', money(x.amount, x.asset)) : h('b.free', t('Free', 'Gratis')), x.funded ? h('small.ok', icon('lock'), t('Set aside', 'Apartado')) : '', x.slots > 1 ? h('small', t(`${x.left} left`, `Quedan ${x.left}`)) : ''));
}
/** The three ways to narrow a list, here and in a saved alert. */
export const WORK = ['job', 'shift', 'bounty', 'errand', 'machine', 'question'];
export const TRADE = ['sale', 'rental', 'service', 'lesson'];
export const TOGETHER = ['event', 'game', 'group', 'project'];
const CALM = 5 * 60_000;
let last = null;
async function latest() {
  const key = JSON.stringify([query(), state.me?.me?.id ?? null]);
  if (last?.key === key && lowData() && Date.now() - last.at < CALM) return last;
  return (last = { key, at: Date.now(), r: await view('feed', query(), null) });
}
async function feed() {
  const { r, at } = await latest();
  const place = near.place && near.within && near.where !== 'remote';
  const label = near.where === 'remote' ? t('Remote', 'Remoto') : place ? `${near.place.name} · ${far(near.within)}` : t('Everywhere', 'Todas partes');
  const pick = (fn) => (fn(), keep(), refresh());
  const search = h('input', { type: 'search', placeholder: t('Search work, sales, events…', 'Busca trabajo, ventas, eventos…'), value: near.q, 'aria-label': t('Search', 'Buscar'), onchange: (e) => pick(() => (near.q = e.target.value.trim())) });
  const chip = (on, text, fn, ic) => h('button.chip', { type: 'button', 'aria-pressed': String(on), onclick: () => pick(fn) }, ic && icon(ic), text);
  const group = (kinds, text) => chip(near.kinds.includes(kinds[0]), text, () => (near.kinds = near.kinds.includes(kinds[0]) ? [] : kinds));
  const first = !state.me?.signedIn;
  const all = [...r.list];
  let cursor = r.next;
  const list = h('div.posts');
  const draw = () => list.replaceChildren(near.map ? map(all, pick) : h('div', all.map(card)));
  draw();
  const more = r.next ? btn(t('Show more', 'Ver más'), async () => {
    const n = await view('feed', { ...query(), before: cursor }, null);
    all.push(...n.list);
    cursor = n.next;
    draw();
    if (!cursor) more.replaceWith(wider());
  }) : '';
  /** The end of a short list is where looking further is most useful, so that is where it is offered. */
  const wider = () => {
    const next = place && REACH()[REACH().findIndex(([m]) => m === near.within) + 1];
    return h('div.actions.near-more', next ? btn(t(`Look further: ${next[1].toLowerCase()}`, `Buscar más lejos: ${next[1].toLowerCase()}`), () => pick(() => (near.within = next[0])), { ic: 'footprints' }) : '', !first && tellMe ? btn(t('Tell me about new ones', 'Avísame de lo nuevo'), () => tellMe(near), { ic: 'bell-plus' }) : '');
  };
  const { blocked = 0, ...other } = r.hidden.reasons;
  const quiet = Object.values(other).reduce((a, n) => a + n, 0);
  return h(
    'div.page.near',
    h('header.hero', { class: first ? 'big' : '' }, h('div', h('h1', first ? t('Find paid work near you. Get paid fairly. Come back for more.', 'Encuentra trabajo pagado cerca. Cobra justo. Vuelve por más.') : t('Near you', 'Cerca de ti')), first && h('p', t('Pay is set aside before a job is posted. Look around without an account.', 'El pago se aparta antes de publicar el trabajo. Mira sin crear cuenta.')), h('button.where', { type: 'button', onclick: choosePlace, 'aria-label': t(`Where to look: ${label}. Change`, `Dónde buscar: ${label}. Cambiar`) }, icon('map-pin'), h('span', label), icon('chevron-down'))), lowData() ? '' : h('img', { src: '/river.svg', alt: '' })),
    h(
      'div.filters',
      h('div.near-bar', h('span.search', icon('search'), search), h('button.near-view', { type: 'button', onclick: () => ((near.map = !near.map), keep(), refresh()) }, icon(near.map ? 'list' : 'map'), near.map ? t('List', 'Lista') : t('Map', 'Mapa'))),
      h('div.chips', chip(!near.kinds.length, t('All', 'Todo'), () => (near.kinds = [])), group(WORK, t('Work', 'Trabajo')), group(TRADE, t('Buy and rent', 'Comprar y alquilar')), group(TOGETHER, t('Do together', 'Hacer juntos')), chip(near.people, t('From people', 'De personas'), () => (near.people = !near.people), 'user'), chip(near.funded, t('Pay set aside', 'Pago apartado'), () => (near.funded = !near.funded), 'lock'))
    ),
    h('p.order', t('Newest first. Nobody can pay to be higher.', 'Lo más nuevo primero. Nadie puede pagar para subir.'), blocked ? ' ' + t(`${blocked} from people you blocked ${blocked === 1 ? 'is' : 'are'} not shown.`, `No se ${blocked === 1 ? 'muestra' : 'muestran'} ${blocked} de personas que bloqueaste.`) : '', quiet ? ' ' + t(`${quiet} ${quiet === 1 ? 'is' : 'are'} not listed right now.`, `${quiet} no ${quiet === 1 ? 'aparece' : 'aparecen'} en este momento.`) : ''),
    all.length ? list : empty('map-pin-off', t('Nothing here yet', 'Todavía no hay nada'), t('Try a wider area or remote work, or be the first to post.', 'Prueba una zona más amplia o trabajo remoto, o publica tú primero.'), btn(t('Search everywhere', 'Buscar en todas partes'), () => pick(() => Object.assign(near, { within: 0, where: 'all', kinds: [], q: '', people: false, funded: false }))), link(t('Create something', 'Crear algo'), 'create')),
    more || wider(),
    h('div.near-low', h('label.check', h('input', { type: 'checkbox', checked: lowData(), onchange: (e) => (store('lowdata', e.target.checked), (last = null), refresh()) }), h('span', t('Use less data on this phone', 'Usar menos datos en este teléfono'), h('small', t('No pictures, and the list is updated every five minutes instead of right away.', 'Sin imágenes, y la lista se actualiza cada cinco minutos en vez de al instante.')))), lowData() ? h('p.muted', t(`Updated ${until(at)}. `, `Actualizado ${until(at)}. `), btn(t('Update now', 'Actualizar ahora'), () => ((last = null), refresh()), { kind: 'text small', ic: 'rotate-ccw' })) : '')
  );
}
/** The alerts page fills this in: the current filters become a saved alert. */
let tellMe = null;
export const onTellMe = (fn) => (tellMe = fn);

/* ---------- the map ---------- */
const svg = (name, attrs, ...kids) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [k, v] of Object.entries(attrs)) k.startsWith('on') ? el.addEventListener(k.slice(2), v) : el.setAttribute(k, v);
  el.append(...kids);
  return el;
};
let spot = null;
/**
 * A drawing, not a street map: a plain grid, the names people use for places, and one mark per rounded point.
 * No tiles are fetched, so nobody outside learns where someone is looking. Everything in the list is here too:
 * marks open the same posts below, and posts without a place are listed under the drawing.
 */
function map(posts, pick) {
  const placed = posts.filter((x) => x.lat !== null);
  const loose = posts.filter((x) => x.lat === null);
  const at = {};
  for (const x of placed) (at[`${x.lat},${x.lon}`] ??= []).push(x);
  const spots = Object.entries(at).map(([key, list]) => ({ key, list, lat: list[0].lat, lon: list[0].lon })).sort((a, b) => b.lat - a.lat || a.lon - b.lon);
  const centered = near.place && near.within && near.where !== 'remote';
  const lats = spots.map((s) => s.lat);
  const lons = spots.map((s) => s.lon);
  const c = centered ? near.place : { lat: lats.length ? (Math.min(...lats) + Math.max(...lats)) / 2 : PLACES[0][1], lon: lons.length ? (Math.min(...lons) + Math.max(...lons)) / 2 : PLACES[0][2] };
  const squeeze = Math.cos((c.lat * Math.PI) / 180);
  const half = centered ? near.within / 111_000 : Math.max(0.02, (Math.max(...lats) - Math.min(...lats)) / 2 || 0, (((Math.max(...lons) - Math.min(...lons)) / 2) * squeeze) || 0);
  const W = 600;
  const H = 460;
  const k = (H / 2 - 46) / half;
  const xy = (p) => [W / 2 + (p.lon - c.lon) * squeeze * k, H / 2 - (p.lat - c.lat) * k];
  // Names sit under their point, so a mark on the same place does not cover them.
  const names = [];
  for (const [name, lat, lon] of [...spots.map((s) => [s.list[0].area, s.lat, s.lon]), ...PLACES]) {
    if (!name || names.some((n) => n.name === name)) continue;
    const [x, y] = xy({ lat, lon });
    const wide = name.length * 6.5;
    if (x > wide && x < W - wide && y > 10 && y < H - 56 && names.every((n) => Math.abs(n.x - x) > n.wide + wide || Math.abs(n.y - y) > 30)) names.push({ name, x, y, wide });
  }
  if (!spots.some((s) => s.key === spot)) spot = null;
  const shown = h('div.near-spot', { 'aria-live': 'polite' });
  const show = () => {
    const s = spots.find((x) => x.key === spot);
    shown.replaceChildren(s ? h('div', h('h2', t(`${s.list.length} here`, `${s.list.length} aquí`)), s.list.map(card)) : h('p.muted', spots.length ? t('Choose a mark to see what is there. Places are rounded to about a kilometer.', 'Elige una marca para ver qué hay. Los lugares se redondean a un kilómetro.') : t('Nothing here has a place on the map.', 'Nada de esto tiene un lugar en el mapa.')));
    for (const g of marks) g.setAttribute('aria-pressed', String(g.dataset.key === spot));
  };
  const marks = spots.map((s) => {
    const [x, y] = xy(s);
    const what = s.list.map((p) => words(p).title + (p.amount ? ' ' + money(p.amount, p.asset) : '')).join('; ');
    const choose = () => ((spot = s.key), show());
    const g = svg('g', { class: 'near-mark', role: 'button', tabindex: 0, transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})`, 'aria-label': `${s.list[0].area}: ${what}`, onclick: choose, onkeydown: (e) => ['Enter', ' '].includes(e.key) && (e.preventDefault(), choose()) }, svg('circle', { r: 38, class: 'touch' }), svg('circle', { r: 24 }), svg('text', { y: 8, 'text-anchor': 'middle' }, String(s.list.length)));
    g.dataset.key = s.key;
    return g;
  });
  const step = 60;
  const lines = [...Array(Math.ceil(W / step) + 1).keys()].map((i) => `M${i * step} 0V${H}`).concat([...Array(Math.ceil(H / step) + 1).keys()].map((i) => `M0 ${i * step}H${W}`)).join('');
  const reach = REACH();
  const i = reach.findIndex(([m]) => m === near.within);
  const zoom = (d) => pick(() => (near.within = reach[i + d][0]));
  show();
  return h(
    'div.near-map',
    svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': t(`Map with ${spots.length} marks. The list below has the same posts.`, `Mapa con ${spots.length} marcas. La lista de abajo tiene las mismas publicaciones.`) }, svg('path', { d: lines, class: 'grid' }), ...(centered ? [svg('circle', { cx: W / 2, cy: H / 2, r: (half * k).toFixed(1), class: 'edge' })] : []), ...names.map((n) => svg('text', { x: n.x.toFixed(1), y: (n.y + 48).toFixed(1), 'text-anchor': 'middle', class: 'name', 'aria-hidden': 'true' }, n.name)), ...marks),
    centered ? h('div.actions.near-zoom', btn(t('Closer', 'Más cerca'), () => zoom(-1), { disabled: i <= 0, ic: 'footprints', kind: 'small' }), h('span.muted', `${reach[i]?.[1] ?? ''} · ${far(near.within)}`), btn(t('Wider', 'Más lejos'), () => zoom(1), { ic: 'globe', kind: 'small' })) : '',
    shown,
    loose.length ? section(t('No place needed', 'Sin lugar fijo'), h('div', loose.map(card))) : ''
  );
}
const choosePlace = () =>
  sheet(t('Where?', '¿Dónde?'), (close) => {
    const save = (p) => (Object.assign(near, p), keep(), close(), refresh());
    const wide = field('within', t('How far', 'Qué tan lejos'), { options: REACH().map(([m, name]) => [m, m ? `${name} · ${far(m)}` : name]), value: near.within });
    const reach = () => Number(wide.querySelector('select').value);
    wide.querySelector('select').addEventListener('change', () => near.place && save({ within: reach(), where: 'all' }));
    return [
      wide,
      btn(t('Use where I am now', 'Usar mi ubicación'), () => new Promise((ok, no) => navigator.geolocation.getCurrentPosition((g) => (save({ place: { name: t('Where I am', 'Donde estoy'), lat: g.coords.latitude, lon: g.coords.longitude }, within: reach() || 5000, where: 'all' }), ok()), () => no(Object.assign(new Error('Location is off. Choose an area below.'), { es: 'La ubicación está desactivada. Elige una zona.' })), { timeout: 8000 })), { ic: 'locate', kind: 'primary wide' }),
      h('p.muted', t('Used on this phone to sort results. It is not saved or shown to anyone.', 'Se usa en este teléfono para ordenar. No se guarda ni se muestra.')),
      h('div.list', PLACES.map(([name, lat, lon]) => h('button.item', { type: 'button', onclick: () => save({ place: { name, lat, lon }, within: reach() || 5000, where: 'all' }) }, icon('map-pin'), h('span', name), near.place?.name === name ? icon('check') : ''))),
      h('div.actions', btn(t('Only remote', 'Solo remoto'), () => save({ where: 'remote' }), { ic: 'globe' }), btn(t('Everywhere', 'Todas partes'), () => save({ where: 'all', within: 0 }))),
    ];
  });

/** The money box: who pays, who benefits, how much, from where, under what, proven how, by when, and then what. */
export function moneyBox(e, { asset, payer, beneficiary } = {}) {
  const say = { 'whoever-does-it': t('Whoever does it', 'Quien lo haga'), 'the-customer': t('The customer', 'El cliente'), 'set-aside-before-posting': t('Set aside before posting', 'Apartado antes de publicar'), 'set-aside-when-booked': t('Set aside when booked', 'Apartado al reservar'), 'independent-review-and-appeal': t('An independent person decides, with one appeal', 'Decide una persona independiente, con una apelación'), ...Object.fromEntries(Object.entries(EVIDENCE).map(([k, v]) => [k, v[state.lang]])) };
  return h('dl.facts', [[t('Paid by', 'Paga'), payer ?? say[e.payer] ?? e.payer], [t('Goes to', 'Recibe'), beneficiary ?? say[e.beneficiary] ?? e.beneficiary], [t('Amount', 'Monto'), money(e.value, asset)], [t('The money', 'El dinero'), say[e.source] ?? e.source], [t('Proof', 'Prueba'), say[e.proof] ?? e.proof], [t('Finish by', 'Terminar antes de'), typeof e.deadline === 'number' ? when(e.deadline) : e.deadline], [t('If you disagree', 'Si no están de acuerdo'), say[e.remedy] ?? e.remedy]].map(([k, v]) => h('div', h('dt', k), h('dd', v))));
}
/** Terms in plain language, generated on this phone from the exact terms being approved. */
export const self = () => state.as ?? state.me?.me?.id;
export const termLines = (terms, names, me = self()) => h('ul.terms', explain(terms, state.lang, names, Intl.DateTimeFormat().resolvedOptions().timeZone, me).map((l) => h('li', { 'data-k': l.key }, t(l.text, l.text))));

async function offer({ id }) {
  const o = await view('offer', { offer: id });
  const w = words(o.terms);
  const signed = state.me?.signedIn;
  const serve = o.side === 'serve';
  const names = { [o.by.id]: o.by.name, x: serve ? t('Whoever books it', 'Quien lo reserve') : t('whoever takes it', 'quien lo tome') };
  const shown = { ...o.terms, payer: serve ? 'x' : o.by.id, performer: serve ? o.by.id : 'x', payees: [{ who: serve ? o.by.id : 'x', amount: o.terms.amount }] };
  const net = o.math.pays - o.math.costs;
  const missing = o.needs.filter((n) => n.met === false);
  const take = async () => {
    if (!signed) return go('enter');
    for (const n of missing) {
      if (!n.self) throw Object.assign(new Error(`This needs: ${n.en}. Someone else has to check it.`), { es: `Falta: ${n.es}. Lo debe verificar otra persona.` });
      if (!(await confirm(t('One thing first', 'Una cosa primero'), t(n.en, n.es) + '.', t('Yes, that is true', 'Sí, es verdad')))) return;
      await act('me.attest', { key: n.key, yes: true }, { as: null });
    }
    if (o.policy !== 'first') {
      const note = await sheet(o.policy === 'draw' ? t('Enter the draw', 'Entrar al sorteo') : t('Apply', 'Postularme'), (close) => form([h('p', o.policy === 'draw' ? t(`One name per person. Drawn ${until(o.drawAt)}. Being first does not help.`, `Un nombre por persona. Se sortea ${until(o.drawAt)}. Llegar primero no ayuda.`) : t('Applying is free. If you are chosen, these exact terms start.', 'Postularse es gratis. Si te eligen, empiezan estos mismos términos.')), field('note', t('Say something about yourself (optional)', 'Di algo sobre ti (opcional)'), { type: 'area', maxlength: 500 })], t('Send', 'Enviar'), async (f) => close(f.note ?? '')));
      if (note === undefined) return;
      await act('work.apply', { offer: o.id, digest: o.digest, note });
      toast(t('You are in. We will tell you either way.', 'Listo. Te avisamos en cualquier caso.'));
      return refresh();
    }
    const yes = await confirm(serve ? t('Book this?', '¿Reservar?') : t('Take this job?', '¿Tomar este trabajo?'), serve ? [t(`${money(o.terms.amount, o.terms.asset)} leaves your available money and is set aside. ${o.by.name} is paid only when you approve.`, `${money(o.terms.amount, o.terms.asset)} salen de tu dinero disponible y quedan apartados. ${o.by.name} cobra solo cuando apruebes.`), t(`You have ${money(o.math.available, o.terms.asset)} available.`, `Tienes ${money(o.math.available, o.terms.asset)} disponibles.`)] : [t(`${money(o.terms.amount, o.terms.asset)} is already set aside for you.`, `${money(o.terms.amount, o.terms.asset)} ya están apartados para ti.`), t(`Finish before ${when(o.terms.dueAt)}.`, `Termina antes de ${when(o.terms.dueAt)}.`), t('You can step away before sending proof. Nothing is charged.', 'Puedes retirarte antes de enviar la prueba. No se cobra nada.')], serve ? t('Set aside and book', 'Apartar y reservar') : t('Take it', 'Tomarlo'));
    if (!yes) return;
    const r = await act('work.claim', { offer: o.id, digest: o.digest, ...(serve && { fund: true }) }).catch((e) => {
      if (['STALE', 'FULL', 'CLOSED'].includes(e.code)) refresh();
      throw e;
    });
    go('deal/' + r.agreement);
  };
  const open = o.state === 'open' && o.taken < o.slots;
  const [top, end] = await Promise.all([offerTop, offerExtras].map((list) => Promise.all(list.map((f) => f(o)))));
  return page(
    w.title,
    h('p.by', h('a', { href: '#person/' + o.by.handle }, who(o.by)), h('span.muted', [KIND()[o.kind], o.feed.remote ? t('Anywhere', 'Desde cualquier lugar') : o.feed.area].filter(Boolean).join(' · '))),
    h('div.pay', h('b', money(o.terms.amount, o.terms.asset)), h('span', o.side === 'hire' ? [icon('lock'), t('Set aside before this was posted', 'Apartado antes de publicar')] : t('You set it aside when you book', 'Lo apartas al reservar')), !serve && o.math.costs ? h('small', o.terms.costs.map((c) => `${c.label} ${money(c.amount, o.terms.asset)}`).join(' · '), h('b', t(`You likely keep ${money(net, o.terms.asset)}. This is an estimate.`, `Probablemente te quedan ${money(net, o.terms.asset)}. Es una estimación.`))) : ''),
    w.translated && h('p.note', icon('languages'), h('span', w.machine ? t('Machine translation. ', 'Traducción automática. ') : t('Translated by the poster. ', 'Traducido por quien publica. '), t('The original wording decides.', 'Vale el texto original.')), h('details', h('summary', t('See the original', 'Ver el original')), h('p', o.terms.title), h('p', o.terms.scope), h('p', o.terms.doneWhen))),
    ...top,
    section(t('What to do', 'Qué hay que hacer'), h('p.body', w.scope), o.terms.tools.length ? h('p.muted', t('Bring: ', 'Trae: ') + o.terms.tools.join(', ')) : '', o.feed.access ? h('p.muted', icon('accessibility'), ' ', o.feed.access) : ''),
    section(t('The deal', 'El trato'), termLines({ ...shown, doneWhen: w.doneWhen }, names, o.own ? o.by.id : 'x')),
    o.needs.length ? section(t('What it asks of you', 'Qué te pide'), h('ul.plain', o.needs.map((n) => h('li', icon(n.met ? 'circle-check' : 'circle'), t(n.en, n.es))))) : '',
    o.policy === 'draw' ? h('p.note', icon('dices'), o.seed ? t(`Drawn fairly. The order can be recomputed from the published seed ${o.seed.slice(0, 10)}…`, `Sorteo justo. El orden se puede recalcular con la semilla publicada ${o.seed.slice(0, 10)}…`) : t(`Drawn ${until(o.drawAt)} among everyone who applies. The seed was fixed before anyone could.`, `Se sortea ${until(o.drawAt)} entre quienes se postulen. La semilla quedó fija antes.`)) : '',
    h('div.dock', o.agreement ? link(t('Open your deal', 'Abrir tu trato'), 'deal/' + o.agreement, { kind: 'primary wide' }) : o.own ? [open ? btn(t('Change', 'Cambiar'), () => editOffer(o)) : '', o.state !== 'closed' ? btn(t('Stop taking people', 'Dejar de recibir'), async () => ((await confirm(t('Close this offer?', '¿Cerrar esta oferta?'), t(`${money(o.held, o.terms.asset)} not yet promised to anyone returns to you.`, `Los ${money(o.held, o.terms.asset)} aún sin comprometer vuelven a ti.`), t('Close it', 'Cerrar'))) && (await act('work.close', { offer: o.id })), refresh())) : tag(t('Closed', 'Cerrada'))] : o.mine && ['waiting', 'standby'].includes(o.mine.state) ? [tag(o.mine.state === 'standby' ? t('On standby', 'En espera') : t('You applied', 'Te postulaste'), 'good'), btn(t('Withdraw', 'Retirarme'), async () => (await act('work.withdraw', { offer: o.id }), refresh()))] : o.paused ? '' : open ? btn(!signed ? t('Sign in to take it', 'Entra para tomarlo') : serve ? t(`Book for ${money(o.terms.amount, o.terms.asset)}`, `Reservar por ${money(o.terms.amount, o.terms.asset)}`) : o.policy === 'first' ? t('Take this job', 'Tomar este trabajo') : o.policy === 'draw' ? t('Enter the draw', 'Entrar al sorteo') : t('Apply for free', 'Postularme gratis'), take, { kind: 'primary wide' }) : h('p.muted', o.state === 'filled' ? t('All spots are taken. New ones open if someone steps away.', 'No quedan lugares. Se abren si alguien se retira.') : t('This closed.', 'Ya cerró.'))),
    o.applications?.length ? section(t('People who applied', 'Personas postuladas'), h('div.list', o.applications.map((a) => h('div.item', who(a.who, `${a.done ? t(`${a.done} jobs finished here`, `${a.done} trabajos terminados aquí`) : t('First job here', 'Primer trabajo aquí')}${a.note ? ' · ' + a.note : ''}`), a.state === 'waiting' && o.policy === 'choose' ? btn(t('Choose', 'Elegir'), async () => go('deal/' + (await act('work.choose', { offer: o.id, application: a.id })).agreement), { kind: 'small primary' }) : tag(a.state === 'chosen' ? t('Chosen', 'Elegida') : t('Waiting', 'En espera')))))) : '',
    ...end
  );
}
/** Other modules can add a safety menu, a question box or a crew button to every offer page. */
export const offerExtras = [];
/** What a reader should see before deciding goes above the description: (offer) => Node | Promise<Node>. Setting offer.paused takes the main button away. */
export const offerTop = [];
const editOffer = (o) =>
  sheet(t('Change this offer', 'Cambiar esta oferta'), (close) =>
    form([h('p.muted', t('People already working keep their terms. Anyone waiting must read the new ones.', 'Quienes ya trabajan conservan sus términos. Quien espera debe leer los nuevos.')), field('amount', t('Pay for each person', 'Pago por persona'), { type: 'money', value: o.terms.amount, required: true }), field('scope', t('What to do', 'Qué hay que hacer'), { type: 'area', value: o.terms.scope, required: true }), field('doneWhen', t('Done when', 'Termina cuando'), { type: 'area', value: o.terms.doneWhen, required: true })], t('Save', 'Guardar'), async (f) => {
      await act('work.edit', { offer: o.id, base: o.digest, ...f });
      close();
      refresh();
    })
  );
export default { routes: { near: { public: true, run: feed }, offer: { public: true, run: offer } } };
