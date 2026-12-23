import { EVIDENCE } from '/shared.mjs';
import { PLACES, act, avatar, btn, confirm, empty, explain, far, field, form, go, h, icon, link, money, page, refresh, section, sheet, state, store, t, tag, toast, until, view, when, who, words } from '../kit.js';

export const KIND = () => ({ job: t('Job', 'Trabajo'), shift: t('Shift', 'Turno'), bounty: t('Bounty', 'Recompensa'), errand: t('Favor', 'Favor'), service: t('Service', 'Servicio'), sale: t('For sale', 'En venta'), rental: t('To rent', 'En alquiler'), event: t('Event', 'Evento'), game: t('Game', 'Juego'), group: t('Group', 'Grupo'), project: t('Shared project', 'Proyecto compartido'), question: t('Paid question', 'Pregunta pagada'), lesson: t('Lesson', 'Clase'), machine: t('Machine needs a favor', 'Una máquina pide un favor') });
export const ICON = { job: 'package', shift: 'calendar-clock', bounty: 'target', errand: 'footprints', service: 'wrench', sale: 'shopping-bag', rental: 'key-round', event: 'ticket', game: 'gamepad-2', group: 'users', project: 'sprout', question: 'message-circle-question-mark', lesson: 'graduation-cap', machine: 'bot' };
const near = Object.assign({ place: null, within: 5000, where: 'all', kinds: [], people: false, funded: false, q: '' }, JSON.parse(sessionStorage.near ?? '{}'));
const keep = () => (sessionStorage.near = JSON.stringify(near));
const query = () => ({ where: near.where, people: near.people, funded: near.funded, q: near.q, ...(near.kinds.length && { kinds: near.kinds }), ...(near.place && near.where !== 'remote' && near.within && { at: { lat: Math.round(near.place.lat * 1e6), lon: Math.round(near.place.lon * 1e6) }, within: near.within }) });
/** Other modules say where their posts open. Without one, a post opens here. */
export const openers = {};
export const opener = (prefix, fn) => (openers[prefix] = fn);
const to = (x) => (openers[x.ref.split('_')[0]] ?? ((r) => 'offer/' + r.ref))(x);

export function card(x) {
  const w = words(x);
  return h('a.post', { href: '#' + to(x) }, h('span.pic', { class: x.kind }, icon(ICON[x.kind])), h('span.what', h('b', w.title), h('small', [KIND()[x.kind], x.remote ? t('Anywhere', 'Desde cualquier lugar') : far(x.meters) || x.area, x.startsAt || x.starts_at ? when(x.starts_at) : null].filter(Boolean).join(' · ')), h('small', x.byCard.name, x.byCard.kind === 'agent' || x.byCard.kind === 'device' ? h('i', t(` · software run by ${x.byCard.sponsor}`, ` · software de ${x.byCard.sponsor}`)) : '', ' · ', until(x.at))), h('span.price', x.amount ? h('b', money(x.amount, x.asset)) : h('b.free', t('Free', 'Gratis')), x.funded ? h('small.ok', icon('lock'), t('Set aside', 'Apartado')) : '', x.slots > 1 ? h('small', t(`${x.left} left`, `Quedan ${x.left}`)) : ''));
}
let live;
async function feed() {
  const r = await view('feed', query(), null);
  const label = near.where === 'remote' ? t('Remote', 'Remoto') : !near.within || !near.place ? t('Everywhere', 'Todas partes') : `${near.place.name} · ${far(near.within)}`;
  const pick = async (fn) => (fn(), keep(), refresh());
  const search = h('input', { type: 'search', placeholder: t('Search work, sales, events…', 'Busca trabajo, ventas, eventos…'), value: near.q, 'aria-label': t('Search', 'Buscar'), onchange: (e) => pick(() => (near.q = e.target.value.trim())) });
  const chip = (on, text, fn, ic) => h('button.chip', { type: 'button', 'aria-pressed': String(on), onclick: () => pick(fn) }, ic && icon(ic), text);
  clearInterval(live);
  const list = h('div.posts', r.list.map(card));
  let cursor = r.next;
  const more = r.next ? btn(t('Show more', 'Ver más'), async () => {
    const n = await view('feed', { ...query(), before: cursor }, null);
    list.append(...n.list.map(card));
    cursor = n.next;
    if (!cursor) more.remove();
  }) : '';
  const first = !state.me?.signedIn;
  return h('div.page.near', h('header.hero', { class: first ? 'big' : '' }, h('div', h('h1', first ? t('Find paid work near you. Get paid fairly. Come back for more.', 'Encuentra trabajo pagado cerca. Cobra justo. Vuelve por más.') : t('Near you', 'Cerca de ti')), first && h('p', t('Pay is set aside before a job is posted. Look around without an account.', 'El pago se aparta antes de publicar el trabajo. Mira sin crear cuenta.')), h('button.where', { type: 'button', onclick: choosePlace }, icon('map-pin'), h('span', label), icon('chevron-down'))), h('img', { src: '/river.svg', alt: '' })), h('div.filters', h('span.search', icon('search'), search), h('div.chips', chip(!near.kinds.length, t('All', 'Todo'), () => (near.kinds = [])), chip(near.kinds.includes('job'), t('Work', 'Trabajo'), () => (near.kinds = near.kinds.includes('job') ? [] : ['job', 'shift', 'bounty', 'errand', 'machine', 'question'])), chip(near.kinds.includes('sale'), t('Buy and rent', 'Comprar y alquilar'), () => (near.kinds = near.kinds.includes('sale') ? [] : ['sale', 'rental', 'service', 'lesson'])), chip(near.kinds.includes('event'), t('Do together', 'Hacer juntos'), () => (near.kinds = near.kinds.includes('event') ? [] : ['event', 'game', 'group', 'project'])), chip(near.people, t('From people', 'De personas'), () => (near.people = !near.people), 'user'), chip(near.funded, t('Pay set aside', 'Pago apartado'), () => (near.funded = !near.funded), 'lock'))), h('p.order', t('Newest first. Nobody can pay to be higher.', 'Lo más nuevo primero. Nadie puede pagar para subir.'), r.hidden.count ? ' ' + t(`${r.hidden.count} hidden by your safety settings.`, `${r.hidden.count} ocultas por tus ajustes de seguridad.`) : ''), r.list.length ? list : empty('map-pin-off', t('Nothing here yet', 'Todavía no hay nada'), t('Try a wider area or remote work, or be the first to post.', 'Prueba una zona más amplia o trabajo remoto, o publica tú primero.'), btn(t('Search everywhere', 'Buscar en todas partes'), () => pick(() => Object.assign(near, { within: 0, where: 'all', kinds: [], q: '', people: false, funded: false }))), link(t('Create something', 'Crear algo'), 'create')), more);
}
const choosePlace = () =>
  sheet(t('Where?', '¿Dónde?'), (close) => {
    const save = (p) => (Object.assign(near, p), keep(), close(), refresh());
    const wide = field('within', t('How far', 'Qué tan lejos'), { options: [[1600, far(1600)], [5000, far(5000)], [16000, far(16000)], [80000, far(80000)], [500000, far(500000)], [0, t('Worldwide', 'Todo el mundo')]], value: near.within });
    const far2 = () => Number(wide.querySelector('select').value);
    return [
      wide,
      btn(t('Use where I am now', 'Usar mi ubicación'), () => new Promise((ok, no) => navigator.geolocation.getCurrentPosition((g) => (save({ place: { name: t('Where I am', 'Donde estoy'), lat: g.coords.latitude, lon: g.coords.longitude }, within: far2(), where: 'all' }), ok()), () => no(Object.assign(new Error('Location is off. Choose an area below.'), { es: 'La ubicación está desactivada. Elige una zona.' })), { timeout: 8000 })), { ic: 'locate', kind: 'primary wide' }),
      h('p.muted', t('Used on this phone to sort results. It is not saved or shown to anyone.', 'Se usa en este teléfono para ordenar. No se guarda ni se muestra.')),
      h('div.list', PLACES.map(([name, lat, lon]) => h('button.item', { type: 'button', onclick: () => save({ place: { name, lat, lon }, within: far2() || 5000, where: 'all' }) }, icon('map-pin'), h('span', name)))),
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
export const termLines = (terms, names, me = self()) => h('ul.terms', explain(terms, state.lang, names, Intl.DateTimeFormat().resolvedOptions().timeZone, me).map((l) => h('li', { 'data-k': l.key }, l.text)));

async function offer({ id }) {
  const o = await view('offer', { offer: id });
  const w = words(o.terms);
  const signed = state.me?.signedIn;
  const serve = o.side === 'serve';
  const names = { [o.by.id]: o.by.name };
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
  return page(
    w.title,
    h('p.by', who(o.by), h('span.muted', [KIND()[o.kind], o.feed.remote ? t('Anywhere', 'Desde cualquier lugar') : o.feed.area].filter(Boolean).join(' · '))),
    h('div.pay', h('b', money(o.terms.amount, o.terms.asset)), h('span', o.side === 'hire' ? [icon('lock'), t('Set aside before this was posted', 'Apartado antes de publicar')] : t('You set it aside when you book', 'Lo apartas al reservar')), !serve && o.math.costs ? h('small', o.terms.costs.map((c) => `${c.label} ${money(c.amount, o.terms.asset)}`).join(' · '), h('b', t(`You likely keep ${money(net, o.terms.asset)}. This is an estimate.`, `Probablemente te quedan ${money(net, o.terms.asset)}. Es una estimación.`))) : ''),
    w.translated && h('p.note', icon('languages'), h('span', w.machine ? t('Machine translation. ', 'Traducción automática. ') : t('Translated by the poster. ', 'Traducido por quien publica. '), t('The original wording decides.', 'Vale el texto original.')), h('details', h('summary', t('See the original', 'Ver el original')), h('p', o.terms.title), h('p', o.terms.scope), h('p', o.terms.doneWhen))),
    section(t('What to do', 'Qué hay que hacer'), h('p.body', w.scope), o.terms.tools.length ? h('p.muted', t('Bring: ', 'Trae: ') + o.terms.tools.join(', ')) : '', o.feed.access ? h('p.muted', icon('accessibility'), ' ', o.feed.access) : ''),
    section(t('The deal', 'El trato'), termLines({ ...shown, doneWhen: w.doneWhen }, names, o.own ? o.by.id : 'x')),
    o.needs.length ? section(t('What it asks of you', 'Qué te pide'), h('ul.plain', o.needs.map((n) => h('li', icon(n.met ? 'circle-check' : 'circle'), t(n.en, n.es))))) : '',
    o.policy === 'draw' ? h('p.note', icon('dices'), o.seed ? t(`Drawn fairly. The order can be recomputed from the published seed ${o.seed.slice(0, 10)}…`, `Sorteo justo. El orden se puede recalcular con la semilla publicada ${o.seed.slice(0, 10)}…`) : t(`Drawn ${until(o.drawAt)} among everyone who applies. The seed was fixed before anyone could.`, `Se sortea ${until(o.drawAt)} entre quienes se postulen. La semilla quedó fija antes.`)) : '',
    h('div.dock', o.agreement ? link(t('Open your deal', 'Abrir tu trato'), 'deal/' + o.agreement, { kind: 'primary wide' }) : o.own ? [open ? btn(t('Change', 'Cambiar'), () => editOffer(o)) : '', o.state !== 'closed' ? btn(t('Stop taking people', 'Dejar de recibir'), async () => ((await confirm(t('Close this offer?', '¿Cerrar esta oferta?'), t(`${money(o.held, o.terms.asset)} not yet promised to anyone returns to you.`, `Los ${money(o.held, o.terms.asset)} aún sin comprometer vuelven a ti.`), t('Close it', 'Cerrar'))) && (await act('work.close', { offer: o.id })), refresh())) : tag(t('Closed', 'Cerrada'))] : o.mine && ['waiting', 'standby'].includes(o.mine.state) ? [tag(o.mine.state === 'standby' ? t('On standby', 'En espera') : t('You applied', 'Te postulaste'), 'good'), btn(t('Withdraw', 'Retirarme'), async () => (await act('work.withdraw', { offer: o.id }), refresh()))] : open ? btn(!signed ? t('Sign in to take it', 'Entra para tomarlo') : serve ? t(`Book for ${money(o.terms.amount, o.terms.asset)}`, `Reservar por ${money(o.terms.amount, o.terms.asset)}`) : o.policy === 'first' ? t('Take this job', 'Tomar este trabajo') : o.policy === 'draw' ? t('Enter the draw', 'Entrar al sorteo') : t('Apply for free', 'Postularme gratis'), take, { kind: 'primary wide' }) : h('p.muted', o.state === 'filled' ? t('All spots are taken. New ones open if someone steps away.', 'No quedan lugares. Se abren si alguien se retira.') : t('This closed.', 'Ya cerró.'))),
    o.applications?.length ? section(t('People who applied', 'Personas postuladas'), h('div.list', o.applications.map((a) => h('div.item', who(a.who, `${a.done ? t(`${a.done} jobs finished here`, `${a.done} trabajos terminados aquí`) : t('First job here', 'Primer trabajo aquí')}${a.note ? ' · ' + a.note : ''}`), a.state === 'waiting' && o.policy === 'choose' ? btn(t('Choose', 'Elegir'), async () => go('deal/' + (await act('work.choose', { offer: o.id, application: a.id })).agreement), { kind: 'small primary' }) : tag(a.state === 'chosen' ? t('Chosen', 'Elegida') : t('Waiting', 'En espera')))))) : '',
    ...offerExtras.map((f) => f(o))
  );
}
/** Other modules can add a safety menu, a question box or a crew button to every offer page. */
export const offerExtras = [];
const editOffer = (o) =>
  sheet(t('Change this offer', 'Cambiar esta oferta'), (close) =>
    form([h('p.muted', t('People already working keep their terms. Anyone waiting must read the new ones.', 'Quienes ya trabajan conservan sus términos. Quien espera debe leer los nuevos.')), field('amount', t('Pay for each person', 'Pago por persona'), { type: 'money', value: o.terms.amount, required: true }), field('scope', t('What to do', 'Qué hay que hacer'), { type: 'area', value: o.terms.scope, required: true }), field('doneWhen', t('Done when', 'Termina cuando'), { type: 'area', value: o.terms.doneWhen, required: true })], t('Save', 'Guardar'), async (f) => {
      await act('work.edit', { offer: o.id, base: o.digest, ...f });
      close();
      refresh();
    })
  );
void avatar;
void store;
export default { routes: { near: { public: true, run: feed }, offer: { public: true, run: offer } } };
