import { PLACES, act, field, form, go, h, icon, money, page, section, sheet, state, t, toast, view } from '../kit.js';
import { creates } from '../app.js';
import { postHints } from './slots.js';

/** One place to start anything. Every module adds its own entry; they all end in the same agreement and money rules. */
const GROUPS = () => ({ work: t('Work', 'Trabajo'), trade: t('Buy, sell and pay', 'Comprar, vender y pagar'), together: t('Do something together', 'Hacer algo juntos'), own: t('Own and prove', 'Tener y demostrar') });
async function all() {
  const groups = GROUPS();
  return page(t('What do you want to do?', '¿Qué quieres hacer?'), ...Object.entries(groups).map(([g, name]) => {
    const list = creates.filter((c) => c.group === g && (!c.when || c.when(state)));
    return list.length ? section(name, h('div.starts', list.map((c) => h('button.start', { type: 'button', onclick: () => (typeof c.open === 'string' ? go(c.open) : c.open()) }, icon(c.icon), h('b', t(c.en, c.es)), h('small', t(...c.hint)))))) : '';
  }));
}
export const placeField = (value) => field('place', t('Area people see', 'Zona que ven los demás'), { options: [...PLACES.map(([n]) => [n, n]), ['remote', t('Remote, anywhere', 'Remoto, desde cualquier lugar')]], value: value ?? state.me?.me.area ?? 'Ybor City', hint: t('Rounded to about a kilometer. The exact address stays private until both of you agree.', 'Redondeada a un kilómetro. La dirección exacta es privada hasta que ambos acepten.') });
export function placeOf(name) {
  if (name === 'remote') return { remote: true, area: '' };
  const [n, lat, lon] = PLACES.find((p) => p[0] === name) ?? PLACES[0];
  return { remote: false, area: n, at: { lat: Math.round(lat * 1e6), lon: Math.round(lon * 1e6) } };
}
const soon = (h) => Math.ceil((Date.now() + h * 3600000) / 900000) * 900000;

export async function openPost(side, hire) {
  const m = await view('money').catch(() => null);
  const available = m?.balances.USD?.available ?? 0;
  const total = h('p.total', { 'aria-live': 'polite' });
  const body = form(
    [
      field('title', hire ? t('What do you need?', '¿Qué necesitas?') : t('What will you do?', '¿Qué harás?'), { required: true, maxlength: 100, placeholder: hire ? t('Move flower stand boxes', 'Mover cajas del puesto de flores') : t('Clean a small storefront', 'Limpiar un local pequeño') }),
      field('scope', t('Say it plainly', 'Explícalo claro'), { type: 'area', required: true, maxlength: 1200 }),
      field('doneWhen', t('It is done when…', 'Termina cuando…'), { type: 'area', rows: 2, required: true, maxlength: 500, hint: t('Something both of you can see. This is what a reviewer would look at.', 'Algo que ambos puedan ver. Es lo que miraría quien revise.') }),
      h('div.two', field('amount', hire ? t('Pay per person', 'Pago por persona') : t('Your price', 'Tu precio'), { type: 'money', required: true }), field('slots', hire ? t('People needed', 'Personas') : t('Bookings you can take', 'Reservas posibles'), { type: 'number', value: 1, min: 1, max: 500 })),
      total,
      h('div.two', field('startAt', t('Starts', 'Empieza'), { type: 'when', value: soon(2), required: true }), field('dueAt', t('Finish by', 'Terminar antes de'), { type: 'when', value: soon(5), required: true })),
      placeField(),
      field('address', t('Exact place (private)', 'Lugar exacto (privado)'), { maxlength: 200, hint: t('Shown only to the person who takes it. You can see each time they look.', 'Solo lo ve quien lo tome. Verás cada vez que lo mire.') }),
      h('details', h('summary', t('More choices', 'Más opciones')), field('policy', t('Who gets it', 'Quién lo toma'), { options: [['first', t('First eligible person', 'La primera persona que cumpla')], ['choose', t('I choose from people who apply', 'Yo elijo entre quienes se postulen')], ['draw', t('A fair draw after 30 minutes', 'Un sorteo justo después de 30 minutos')]] }), field('evidence', t('Proof', 'Prueba'), { options: [['note', t('A short note', 'Una nota breve')], ['photo', t('A photo', 'Una foto')]] }), field('reviewHours', t('Hours to approve', 'Horas para aprobar'), { type: 'number', value: 24, min: 1, max: 168 }), field('late', t('If you cancel in the last hour, still pay', 'Si cancelas en la última hora, igual pagas'), { type: 'money', value: 0 }), field('access', t('Access details', 'Accesibilidad'), { maxlength: 200, placeholder: t('Step-free entrance, seated work', 'Entrada sin escalones, trabajo sentado') }), field('needsAdult', t('Must be 18 or older', 'Debe tener 18 años o más'), { type: 'check', value: true })),
      h('details', h('summary', state.lang === 'es' ? 'Agregar la versión en inglés' : 'Add a Spanish version'), field('oTitle', t('Title in Spanish', 'Título en inglés')), field('oScope', t('Description in Spanish', 'Descripción en inglés'), { type: 'area' }), field('oDone', t('Done when, in Spanish', 'Termina cuando, en inglés'), { type: 'area', rows: 2 })),
    ],
    hire ? t('Set aside the pay and post', 'Apartar el pago y publicar') : t('Post', 'Publicar'),
    async (f) => {
      const { place, address, late = 0, needsAdult, oTitle, oScope, oDone, ...rest } = f;
      const r = await act('work.post', { side, kind: hire ? 'job' : 'service', ...rest, ...placeOf(place), lang: state.lang, needs: needsAdult ? ['adult'] : [], langs: oTitle ? ['en', 'es'] : [state.lang], cancelFreeUntil: f.startAt - 3600000 > Date.now() ? f.startAt - 3600000 : undefined, lateCancelPay: late, ...(address && { private: { address } }), ...(oTitle && oScope && oDone && { other: { title: oTitle, scope: oScope, doneWhen: oDone } }) });
      dlgClose();
      toast(hire ? t(`Posted. ${money(r.held)} is set aside.`, `Publicado. ${money(r.held)} apartados.`) : t('Posted.', 'Publicado.'));
      go('offer/' + r.offer);
    }
  );
  const sum = () => {
    const v = (n) => body.querySelector(`[name=${n}]`).value;
    const n = Math.round(Number(v('amount').replace(',', '.')) * 100) * Number(v('slots') || 1);
    total.textContent = !hire || !n ? '' : n > available ? t(`This sets aside ${money(n)}. You have ${money(available)}. Add test money first.`, `Esto aparta ${money(n)}. Tienes ${money(available)}. Agrega dinero de prueba primero.`) : t(`${money(n)} is set aside now. ${money(available - n)} stays available. Unused money comes back.`, `Se apartan ${money(n)} ahora. Te quedan ${money(available - n)} disponibles. Lo no usado regresa.`);
  };
  body.addEventListener('input', sum);
  for (const hint of postHints) total.before(hint(body, { side }) ?? '');
  const dlgClose = () => document.getElementById('sheet').close();
  sheet(hire ? t('Hire someone', 'Contratar a alguien') : t('Offer a service', 'Ofrecer un servicio'), body, { wide: true });
}
export default {
  routes: { create: { run: all } },
  create: [
    { group: 'work', icon: 'hand-helping', en: 'Hire someone', es: 'Contratar a alguien', hint: ['A job, shift, errand or bounty. Pay is set aside first.', 'Trabajo, turno, favor o recompensa. El pago se aparta primero.'], open: () => openPost('hire', true) },
    { group: 'work', icon: 'wrench', en: 'Offer a service', es: 'Ofrecer un servicio', hint: ['People book you at your price.', 'Te reservan a tu precio.'], open: () => openPost('serve', false) },
  ],
};
