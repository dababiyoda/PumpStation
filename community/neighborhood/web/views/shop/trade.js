import { act, btn, confirm, empty, facts, field, form, go, h, icon, link, money, page, photo, refresh, section, sheet, state, t, tag, toast, until, view, when, who } from '../../kit.js';
import { placeOf } from '../create.js';
import { areaField, askWhy, endAt, photoButton, photoField, picture, say, share, steps, url } from './bits.js';

/** Between two people: something used that changes hands once, and something lent that has to come back. */
const CONDITION = () => ({ new: t('New', 'Nuevo'), 'like-new': t('Like new', 'Como nuevo'), good: t('Good', 'Bueno'), worn: t('Worn', 'Usado'), parts: t('For parts', 'Para piezas') });
const signed = () => state.me?.signedIn;
const enter = () => go('enter?next=' + encodeURIComponent(location.hash.slice(1)));
const DAY = 86400000;
/** A photo chosen while filling the form, sent as soon as the thing exists. A failed photo never undoes the listing. */
const firstPhoto = () => {
  const input = h('input', { type: 'file', accept: 'image/*', id: 'first-photo' });
  return { node: h('div.field', h('label', { for: 'first-photo' }, t('Photo', 'Foto')), input), send: async (ref) => {
    if (!input.files[0]) return;
    const { mime, data } = await photo(input.files[0], 900);
    await act('shop.photo', { ref, mime, data }).catch((e) => toast(say(e.message, e.es), 'bad'));
  } };
};

/* ---------- used goods ---------- */
export const sell = () =>
  sheet(
    t('Sell something you own', 'Vender algo tuyo'),
    (close) => {
      const pic = firstPhoto();
      return form(
        [
          field('title', t('What is it?', '¿Qué es?'), { required: true, maxlength: 100, placeholder: t('Blue road bike', 'Bicicleta azul de ruta') }),
          h('div.two', field('price', t('Price', 'Precio'), { type: 'money', required: true }), field('condition', t('Condition', 'Estado'), { options: Object.entries(CONDITION()), value: 'good' })),
          field('about', t('Say what is good and what is not', 'Di qué está bien y qué no'), { type: 'area', required: true, maxlength: 1200, hint: t('A scratch you mention is a refund you avoid.', 'Un rayón que mencionas es una devolución que evitas.') }),
          pic.node,
          areaField(),
          h('p.muted', t('The buyer’s money is set aside first. You are paid when they have it in their hands and say yes. They may look at it and say no.', 'Primero se aparta el dinero de quien compra. Cobras cuando lo tiene en sus manos y dice que sí. Puede verlo y decir que no.')),
        ],
        t('Put it up for sale', 'Ponerlo en venta'),
        async ({ place, ...f }) => {
          const { area, at } = placeOf(place);
          const r = await act('used.list', { ...f, lang: state.lang, area, at });
          await pic.send(r.listing);
          close();
          go('used/' + r.listing);
        }
      );
    },
    { wide: true }
  );
const DEAL = () => ({ offered: [t('Waiting for an answer', 'Esperando respuesta'), 'warm'], agreed: [t('Meet and look', 'Verse y revisar'), 'warm'], handed: [t('Confirm it', 'Por confirmar'), 'warm'], done: [t('Sold', 'Vendido'), 'good'], returned: [t('Money went back', 'El dinero volvió'), ''] });
async function used({ id }) {
  const u = await view('used.item', { listing: id });
  const live = u.deals.find((d) => ['offered', 'agreed', 'handed'].includes(d.state));
  const buy = () =>
    sheet(t(`Buy ${u.title}`, `Comprar ${u.title}`), (close) =>
      form(
        [
          field('amount', t('You pay', 'Pagas'), { type: 'money', required: true, value: u.price, hint: t(`Asking ${money(u.price)}. You can offer less, and then they have a day to answer.`, `Pide ${money(u.price)}. Puedes ofrecer menos; tendrá un día para responder.`) }),
          field('meetBy', t('Meet before', 'Verse antes de'), { type: 'when', required: true, value: Date.now() + 3 * DAY }),
          h('ul.plain', [t('Your money is set aside, not paid.', 'Tu dinero se aparta, no se paga.'), t('You meet, look at it, and decide. If you say no, all of it comes back.', 'Se ven, lo revisas y decides. Si dices que no, vuelve todo.'), t('If nobody says it changed hands, all of it comes back.', 'Si nadie dice que se entregó, vuelve todo.')].map((x) => h('li', icon('check'), x))),
        ],
        t('Set the money aside', 'Apartar el dinero'),
        async (f) => {
          const now = await view('used.item', { listing: id, amount: f.amount });
          const r = await act('used.buy', { listing: id, amount: Math.min(f.amount, now.price), meetBy: f.meetBy, digest: now.digest });
          close();
          go('trade/' + r.deal);
        }
      )
    );
  const edit = () => sheet(t('Change the price or description', 'Cambiar precio o descripción'), (close) => form([field('price', t('Price', 'Precio'), { type: 'money', value: u.price, required: true }), field('about', t('Description', 'Descripción'), { type: 'area', value: u.about, required: true }), h('p.muted', t('Offers made for the old description are returned.', 'Las ofertas hechas con la descripción anterior se devuelven.'))], t('Save', 'Guardar'), async (f) => (await act('used.edit', { listing: id, ...f }), close(), refresh())));
  const off = async () => (await confirm(t('Stop selling this?', '¿Dejar de vender esto?'), t('Any waiting offer gets its money back.', 'Toda oferta pendiente recupera su dinero.'), t('Stop selling', 'Dejar de vender'), { kind: 'danger' })) && (await act('used.close', { listing: id }), refresh());
  return page(
    u.title,
    h('p.by', who(u.sellerCard), h('span.muted', u.area)),
    u.hasPhoto ? picture(id, u.title, 'big') : '',
    h('div.pay', h('b', money(u.price)), h('span', icon('lock'), t('Set aside until you have it and say yes', 'Se aparta hasta que lo tengas y digas que sí')), h('small', CONDITION()[u.condition])),
    h('p.body', u.about),
    u.state === 'sold' ? h('p.note', icon('check'), t('Sold.', 'Vendido.')) : u.state === 'held' && !live ? h('p.note', icon('clock'), t('Someone agreed to buy it. It comes back here if they say no.', 'Alguien acordó comprarlo. Vuelve aquí si dice que no.')) : u.state === 'closed' ? h('p.note', t('No longer for sale.', 'Ya no está en venta.')) : '',
    h('div.dock', u.mine ? '' : live ? link(t('Open your purchase', 'Abrir tu compra'), 'trade/' + live.id, { kind: 'primary wide' }) : u.state === 'open' ? btn(t(`Buy for ${money(u.price)}, or make an offer`, `Comprar por ${money(u.price)} u ofertar`), () => (signed() ? buy() : enter()), { kind: 'primary wide' }) : ''),
    u.mine && u.deals.length ? section(t('Offers and buyers', 'Ofertas y compradores'), h('div.list', u.deals.map((d) => h('a.item', { href: '#trade/' + d.id }, h('span', d.buyerName, h('small', `${money(d.amount)} · ${until(d.at)}`)), tag(...DEAL()[d.state]))))) : '',
    h('div.actions.menu', btn(t('Share', 'Compartir'), () => share(u.title, url('used/' + id)), { ic: 'share-2' }), u.mine && u.state === 'open' && [btn(t('Change', 'Cambiar'), edit, { ic: 'pencil' }), photoButton(id, null, u.hasPhoto ? t('Change the photo', 'Cambiar la foto') : t('Add a photo', 'Agregar foto')), btn(t('Stop selling', 'Dejar de vender'), off, { ic: 'x' })])
  );
}
async function trade({ id }) {
  const d = await view('used.deal', { deal: id });
  const buying = d.buying;
  const them = d.other.name;
  const reviewing = ['review', 'decided'].includes(d.agreement);
  const live = !reviewing && !d.ended_at;
  const send = (name, input) => act(name, { deal: id, ...input }).finally(refresh);
  const take = async () => {
    if (await confirm(t('You have it and you want it?', '¿Lo tienes y lo quieres?'), [t(`${money(d.amount)} goes to ${them} now. This ends the sale.`, `${money(d.amount)} van ahora a ${them}. Con esto termina la venta.`), t('Look it over first. After this, a refund is up to them.', 'Revísalo primero. Después, una devolución depende de esa persona.')], t(`Yes, pay ${money(d.amount)}`, `Sí, pagar ${money(d.amount)}`))) await send('used.take');
  };
  const refuse = () => sheet(d.state === 'offered' ? t('Take the offer back?', '¿Retirar la oferta?') : t('Not what you expected?', '¿No es lo que esperabas?'), (close) => form([h('p', t(`All ${money(d.amount)} comes back to you now. Leave it with ${them}.`, `Vuelven a ti ahora los ${money(d.amount)}. Déjalo con ${them}.`)), d.state === 'offered' ? '' : field('why', t('Tell them why (optional)', 'Explica por qué (opcional)'), { maxlength: 200 })], t('Take my money back', 'Recuperar mi dinero'), async (f) => (await act('used.refuse', { deal: id, ...f }), close(), refresh())));
  const cancel = async () => (await confirm(t('Cancel this sale?', '¿Cancelar esta venta?'), t(`${them} gets all ${money(d.amount)} back.`, `${them} recupera los ${money(d.amount)}.`), t('Cancel it', 'Cancelarla'), { kind: 'danger' })) && send('used.cancel');
  const handed = () => askWhy(t(`${them} already has it?`, `¿${them} ya lo tiene?`), t('When and where did you hand it over?', '¿Cuándo y dónde lo entregaste?'), t('Ask them to confirm', 'Pedir que confirme'), (note) => act('used.handed', { deal: id, note }), { hint: t('This does not pay you. If they stay silent for 48 hours, an independent person decides.', 'Esto no te paga. Si no responde en 48 horas, decide una persona independiente.') });
  const wrong = () => askWhy(t('Ask an independent person', 'Pedir ayuda independiente'), t('What happened?', '¿Qué pasó?'), t('Send for review', 'Enviar a revisión'), (reason) => act('agreement.dispute', { agreement: id, reason }), { hint: t('The money stays set aside until they decide.', 'El dinero sigue apartado hasta que decidan.') });
  const spot = () => sheet(t('Where to meet', 'Dónde verse'), (close) => form([field('spot', t('A public place and a time', 'Un lugar público y una hora'), { required: true, value: d.spot, maxlength: 200, placeholder: t('Library entrance, Saturday 11 am', 'Entrada de la biblioteca, sábado 11 am') }), h('p.muted', t(`Only ${them} sees this.`, `Solo lo ve ${them}.`))], t('Send it', 'Enviar'), async (f) => (await act('used.spot', { deal: id, spot: f.spot }), close(), refresh())));
  const answer = (yes) => async () => {
    if (yes && !(await confirm(t(`Sell for ${money(d.amount)}?`, `¿Vender por ${money(d.amount)}?`), t(`It is promised to ${them}. Other offers are returned.`, `Queda prometido a ${them}. Las demás ofertas se devuelven.`), t('Yes, sell it', 'Sí, vender')))) return;
    await send('used.answer', { yes, digest: d.digest });
  };
  const note = {
    offered: buying ? t(`${them} has until ${when(d.at + DAY)} to answer.`, `${them} tiene hasta ${when(d.at + DAY)} para responder.`) : t(`They offer ${money(d.amount)}. You asked ${money(d.asking)}. Answer before ${endAt(d.at + DAY)}.`, `Ofrece ${money(d.amount)}. Pediste ${money(d.asking)}. Responde antes de ${endAt(d.at + DAY)}.`),
    agreed: t(`Meet before ${endAt(d.meet_by)}. If nobody says it changed hands by ${when(d.meet_by + DAY)}, the money goes back.`, `Véanse antes de ${endAt(d.meet_by)}. Si nadie dice que se entregó antes de ${when(d.meet_by + DAY)}, el dinero vuelve.`),
    handed: buying ? t(`${them} says you have it. Answer before ${endAt(d.answerBy)}. After that an independent person decides.`, `${them} dice que ya lo tienes. Responde antes de ${endAt(d.answerBy)}. Después decide una persona independiente.`) : t(`Waiting for ${them} until ${endAt(d.answerBy)}. After that an independent person decides.`, `Esperando a ${them} hasta ${endAt(d.answerBy)}. Después decide una persona independiente.`),
    done: when(d.ended_at),
    returned: d.why ? `“${d.why}”` : when(d.ended_at),
  }[d.state];
  return page(
    d.title,
    h('p.by', who(d.other), tag(...DEAL()[d.state])),
    d.hasPhoto ? picture(d.listing, d.title, 'big') : '',
    h('div.pay', h('b', money(d.amount)), h('span', icon(d.state === 'done' ? 'circle-check' : d.state === 'returned' ? 'undo-2' : 'lock'), d.state === 'done' ? (buying ? t(`Paid to ${them}`, `Pagado a ${them}`) : t('Paid to you', 'Pagado a ti')) : d.state === 'returned' ? (buying ? t('Back with you', 'Volvió a ti') : t('Went back to the buyer', 'Volvió a quien compraba')) : buying ? t('Your money, set aside', 'Tu dinero, apartado') : t('Set aside for you', 'Apartado para ti')), h('small', note)),
    reviewing ? h('p.note', icon('scale'), h('span', t('An independent person is deciding this.', 'Una persona independiente está decidiendo esto.')), link(t('See the review', 'Ver la revisión'), 'deal/' + id)) : '',
    live && d.state === 'offered' && !buying ? h('div.dock', btn(t(`Sell for ${money(d.amount)}`, `Vender por ${money(d.amount)}`), answer(true), { kind: 'primary wide' }), btn(t('No thanks', 'No, gracias'), answer(false))) : '',
    live && buying && ['agreed', 'handed'].includes(d.state) ? h('div.dock', btn(t('I have it and I want it', 'Lo tengo y lo quiero'), take, { kind: 'primary wide', ic: 'check' }), d.state === 'agreed' && btn(t('No, give me my money back', 'No, quiero mi dinero'), refuse)) : '',
    live && d.state === 'agreed' ? section(t('Meeting', 'Encuentro'), d.spot ? h('p.lead', d.spot) : h('p.muted', t('Agree on a public place. Look at it before you say yes.', 'Acuerden un lugar público. Revísalo antes de decir que sí.')), h('div.actions', btn(d.spot ? t('Change the place', 'Cambiar el lugar') : t('Suggest a place', 'Sugerir un lugar'), spot, { ic: 'map-pin', kind: 'small' }))) : '',
    section(t('What it is', 'Qué es'), h('p.body', d.about), facts([[t('Condition', 'Estado'), CONDITION()[d.condition]]])),
    live ? h('div.actions.menu', buying && d.state === 'offered' && btn(t('Take the offer back', 'Retirar la oferta'), refuse, { ic: 'x' }), !buying && d.state === 'agreed' && btn(t('They already have it', 'Ya lo tiene'), handed, { ic: 'package-check' }), !buying && d.state !== 'offered' && btn(t('Cancel the sale', 'Cancelar la venta'), cancel, { ic: 'x' }), d.state !== 'offered' && btn(t('Something is wrong', 'Algo está mal'), wrong, { ic: 'life-buoy' })) : ''
  );
}

/* ---------- rentals ---------- */
const each = (r) => (r.per === 'hour' ? t(`${money(r.price)} an hour`, `${money(r.price)} por hora`) : t(`${money(r.price)} a day`, `${money(r.price)} por día`));
const rentFields = (r = {}) => [
  h('div.two', field('price', t('Price', 'Precio'), { type: 'money', value: r.price, required: true }), r.id ? '' : field('per', t('For each', 'Por cada'), { options: [['day', t('Day', 'Día')], ['hour', t('Hour', 'Hora')]] })),
  h('div.two', field('deposit', t('Deposit', 'Depósito'), { type: 'money', value: r.deposit || undefined, hint: t('Held apart. It goes back by itself unless you show a reason.', 'Se guarda aparte. Vuelve solo a menos que muestres un motivo.') }), field('lateFee', t('If late, for each', 'Si llega tarde, por cada'), { type: 'money', value: r.late_fee || undefined, hint: t('Per hour or day started. It comes out of the deposit, never more.', 'Por hora o día empezado. Sale del depósito, nunca más.') })),
  field('spot', t('Where to collect it (private)', 'Dónde recogerlo (privado)'), { value: r.spot, maxlength: 200, hint: t('Only people who booked see this.', 'Solo lo ve quien reservó.') }),
];
export const lend = () =>
  sheet(
    t('Rent something out', 'Alquilar algo tuyo'),
    (close) => {
      const pic = firstPhoto();
      return form(
        [field('title', t('What is it?', '¿Qué es?'), { required: true, maxlength: 100, placeholder: t('Cordless drill with two batteries', 'Taladro inalámbrico con dos baterías') }), field('about', t('What comes with it and how to treat it', 'Qué incluye y cómo cuidarlo'), { type: 'area', required: true, maxlength: 1200 }), ...rentFields(), field('cancelHours', t('Free cancelling until', 'Cancelación gratis hasta'), { options: [[0, t('the start', 'el inicio')], [6, t('6 hours before', '6 horas antes')], [24, t('1 day before', '1 día antes')], [72, t('3 days before', '3 días antes')]], value: 24, 'data-int': 1, hint: t('After that, cancelling costs the first hour or day.', 'Después, cancelar cuesta la primera hora o día.') }), pic.node, areaField()],
        t('Put it up for rent', 'Ponerlo en alquiler'),
        async ({ place, ...f }) => {
          const { area, at } = placeOf(place);
          const r = await act('rent.list', { ...f, lang: state.lang, area, at });
          await pic.send(r.item);
          close();
          go('rent/' + r.item);
        }
      );
    },
    { wide: true }
  );

const start = (x) => new Date(new Date(x).setHours(0, 0, 0, 0)).getTime();
const stamp = (at) => new Date(at - new Date(at).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
/** Six weeks at a glance. Each day says in words whether it is free, so nothing depends on seeing a color. */
function calendar(busy, onpick) {
  const today = start(Date.now());
  const first = new Date(today);
  first.setDate(first.getDate() - first.getDay());
  const lang = state.lang === 'es' ? 'es-US' : 'en-US';
  const cell = (i) => {
    const d = new Date(first);
    d.setDate(d.getDate() + i);
    const from = d.getTime();
    const to = new Date(d).setDate(d.getDate() + 1);
    const taken = busy.filter((b) => b.from_at < to && b.to_at > from).reduce((a, b) => a + Math.min(to, b.to_at) - Math.max(from, b.from_at), 0);
    const kind = from < today ? 'past' : taken >= to - from - 60000 ? 'taken' : taken ? 'part' : 'free';
    const words = { past: t('past', 'pasado'), taken: t('taken', 'ocupado'), part: t('partly taken', 'ocupado en parte'), free: t('free', 'libre') }[kind];
    return h('button', { type: 'button', class: kind, 'data-at': from, disabled: kind === 'past' || kind === 'taken', 'aria-label': `${d.toLocaleDateString(lang, { weekday: 'long', month: 'long', day: 'numeric' })}, ${words}`, onclick: () => onpick(from) }, h('span', d.getDate() === 1 || !i ? d.toLocaleDateString(lang, { month: 'short', day: 'numeric' }) : String(d.getDate())), kind === 'part' ? h('small', t('part', 'parte')) : kind === 'taken' ? h('small', t('taken', 'ocup.')) : '');
  };
  return h('div.shop-cal', { role: 'group', 'aria-label': t('Days', 'Días') }, Array.from({ length: 7 }, (_, i) => h('b', { 'aria-hidden': 'true' }, new Date(2024, 8, 1 + i).toLocaleDateString(lang, { weekday: 'narrow' }))), Array.from({ length: 42 }, (_, i) => cell(i)));
}
async function rent({ id }) {
  const r = await view('rent.item', { item: id });
  const unit = r.per === 'hour' ? DAY / 24 : DAY;
  const from = field('from', t('From', 'Desde'), { type: 'when' });
  const to = field('to', t('Until', 'Hasta'), { type: 'when' });
  const total = h('div', { 'aria-live': 'polite' });
  const [a, b] = [from, to].map((x) => x.querySelector('input'));
  let q = null;
  const book = btn(t('Choose your days', 'Elige tus días'), async () => {
    if (!q) return cal.querySelector('button:not(:disabled)')?.focus();
    if (!signed()) return enter();
    const r2 = await act('rent.book', { item: id, from: q.at[0], to: q.at[1], digest: q.digest }).catch((e) => (['STALE', 'BOOKED'].includes(e.code) && ask(), Promise.reject(e)));
    state.dirty = false;
    go('booking/' + r2.booking);
  }, { kind: 'primary wide' });
  const label = (x) => (book.querySelector('span').textContent = x);
  const ask = async () => {
    q = null;
    label(t('Choose your days', 'Elige tus días'));
    if (!a.value || !b.value) return total.replaceChildren();
    const at = [a, b].map((x) => new Date(x.value).getTime());
    const v = await view('rent.item', { item: id, from: at[0], to: at[1] }).catch((e) => void total.replaceChildren(h('p.error', { role: 'alert' }, say(e.message, e.es))));
    if (!v) return;
    if (!v.quote) return total.replaceChildren(h('p.error', { role: 'alert' }, t('The end must come after the start, and the start cannot be in the past.', 'El final debe ser después del inicio, y el inicio no puede haber pasado.')));
    mark(at);
    const n = v.quote;
    if (!n.free) return total.replaceChildren(h('p.error', { role: 'alert' }, t('Someone else has it for part of that time.', 'Otra persona lo tiene en parte de ese tiempo.')));
    q = { ...n, at };
    const row = (k, x, cls = '') => h('div', { class: cls }, h('dt', k), h('dd.num', x));
    total.replaceChildren(
      h('dl.shop-bill', row(r.per === 'hour' ? t(`${n.units} × ${money(n.each)} an hour`, `${n.units} × ${money(n.each)} por hora`) : t(`${n.units} × ${money(n.each)} a day`, `${n.units} × ${money(n.each)} por día`), money(n.price)), n.deposit ? row(t('Deposit, comes back to you', 'Depósito, vuelve a ti'), money(n.deposit)) : '', row(t('Set aside now', 'Se aparta ahora'), money(n.total), 'sum')),
      h('ul.plain.muted', [t(`Cancel free until ${endAt(n.freeUntil)}. After that it costs ${money(n.cancelPays)}.`, `Cancela gratis hasta ${endAt(n.freeUntil)}. Después cuesta ${money(n.cancelPays)}.`), n.lateFee ? t(`Late: ${money(n.lateFee)} for each ${r.per} started, only from the deposit.`, `Tarde: ${money(n.lateFee)} por cada ${r.per === 'hour' ? 'hora empezada' : 'día empezado'}, solo del depósito.`) : '', n.deposit ? t('The deposit comes back by itself 48 hours after you return it, unless the owner shows damage. Then you can answer.', 'El depósito vuelve solo 48 horas después de devolverlo, a menos que se muestre un daño. Entonces puedes responder.') : ''].filter(Boolean).map((x) => h('li', x)))
    );
    label(t(`Set aside ${money(n.total)} and book`, `Apartar ${money(n.total)} y reservar`));
  };
  const mark = ([x, y]) => cal.querySelectorAll('button').forEach((c) => c.setAttribute('aria-pressed', String(Number(c.dataset.at) >= start(x) && Number(c.dataset.at) <= start(y - 1))));
  let second = false;
  const cal = calendar(r.busy, (day) => {
    // First tap is the start, second is the end. Nine in the morning is only a suggestion the fields can change.
    const nine = Math.max(day + 9 * 3600000, Math.ceil((Date.now() + 1800000) / 1800000) * 1800000);
    const begun = a.value && new Date(a.value).getTime();
    if (second && nine > begun) b.value = stamp(r.per === 'day' ? day + (begun - start(begun)) : nine);
    else (a.value = stamp(nine)), (b.value = stamp(nine + unit));
    second = !second;
    state.dirty = true;
    ask();
  });
  for (const x of [a, b]) x.addEventListener('change', ask);
  const edit = () => sheet(t('Change it', 'Cambiarlo'), (close) => form([field('about', t('What comes with it', 'Qué incluye'), { type: 'area', value: r.about, required: true }), ...rentFields(r), h('p.muted', t('People who already booked keep their price and terms.', 'Quien ya reservó conserva su precio y condiciones.'))], t('Save', 'Guardar'), async (f) => (await act('rent.edit', { item: id, deposit: 0, lateFee: 0, spot: '', ...f }), close(), refresh())));
  const block = () => sheet(t('Days you need it', 'Días que lo necesitas'), (close) => form([field('from', t('From', 'Desde'), { type: 'when', required: true, value: start(Date.now()) + DAY + 9 * 3600000 }), field('to', t('Until', 'Hasta'), { type: 'when', required: true, value: start(Date.now()) + 2 * DAY + 9 * 3600000 })], t('Keep these days', 'Apartar estos días'), async (f) => (await act('rent.block', { item: id, ...f }), close(), refresh())));
  const off = async () => (await confirm(t('Stop renting this out?', '¿Dejar de alquilar esto?'), t('Bookings you already have stay.', 'Las reservas que ya tienes siguen.'), t('Stop', 'Dejar de alquilar'), { kind: 'danger' })) && (await act('rent.close', { item: id }), refresh());
  return page(
    r.title,
    h('p.by', who(r.ownerCard), h('span.muted', r.area)),
    r.hasPhoto ? picture(id, r.title, 'big') : '',
    h('div.pay', h('b', each(r)), r.deposit ? h('span', icon('lock'), t(`${money(r.deposit)} deposit, held apart and returned`, `Depósito de ${money(r.deposit)}, aparte y se devuelve`)) : h('span', t('No deposit', 'Sin depósito'))),
    h('p.body', r.about),
    r.on ? '' : h('p.note', t('Not for rent right now.', 'No se alquila en este momento.')),
    section(t('When it is free', 'Cuándo está libre'), cal, r.on && !r.mine ? [h('p.muted', t('Tap the first day, then the last. Change the hours below.', 'Toca el primer día y luego el último. Cambia las horas abajo.')), h('div.two', from, to), total] : ''),
    r.on && !r.mine ? h('div.dock', book) : '',
    r.mine ? section(t('Bookings', 'Reservas'), r.bookings.length ? h('div.list', r.bookings.map((x) => h('a.item', { href: '#booking/' + x.id }, icon('calendar-range'), h('span', x.renterName, h('small', `${when(x.from_at)} – ${when(x.to_at)}`)), tag(...BOOKED()[x.state])))) : h('p.muted', t('None yet.', 'Aún ninguna.')), r.blocks.length ? h('div.list', r.blocks.map((x) => h('div.item', icon('lock'), h('span', t('Kept by you', 'Lo apartaste tú'), h('small', `${when(x.from_at)} – ${when(x.to_at)}`)), btn(t('Free it', 'Liberar'), async () => (await act('rent.unblock', { block: x.id }), refresh()), { kind: 'small' })))) : '') : '',
    h('div.actions.menu', btn(t('Share', 'Compartir'), () => share(r.title, url('rent/' + id)), { ic: 'share-2' }), r.mine && r.state === 'on' && [btn(t('Keep some days', 'Apartar días'), block, { ic: 'calendar-days' }), btn(t('Change', 'Cambiar'), edit, { ic: 'pencil' }), photoButton(id, null, r.hasPhoto ? t('Change the photo', 'Cambiar la foto') : t('Add a photo', 'Agregar foto')), btn(t('Stop renting it out', 'Dejar de alquilar'), off, { ic: 'x' })])
  );
}

const BOOKED = () => ({ booked: [t('Booked', 'Reservado'), 'warm'], out: [t('Out now', 'En uso'), 'warm'], claimed: [t('Deposit asked for', 'Piden del depósito'), 'bad'], done: [t('Finished', 'Terminado'), 'good'], cancelled: [t('Cancelled', 'Cancelado'), ''], lapsed: [t('Not collected', 'No se recogió'), ''], decided: [t('Decided', 'Decidido'), ''] });
async function booking({ id }) {
  const b = await view('rent.booking', { booking: id });
  const me = b.renting;
  const them = b.other.name;
  const agreement = b.deposit_id ?? b.rental_id;
  /** A note, with a photo if there is one, because what is written now is what both sides have later. */
  const record = (title, label, submit, name, { lead, more = [], extra = () => ({}), kind } = {}) =>
    sheet(title, (close) => {
      const pic = photoField(t('Add a photo', 'Agregar foto'));
      return form([lead && h('p', lead), ...more, field('note', label, { type: 'area', required: true, minlength: 3 }), h('div', pic.node)], submit, async (f) => {
        const { note, ...rest } = f;
        const blob = await pic.send(agreement);
        await act(name, { booking: id, note, ...(blob && { blob }), ...extra(rest) });
        close();
        refresh();
      }, { kind: kind ?? 'primary' });
    });
  const got = () => record(t('You have it?', '¿Ya lo tienes?'), t('What does it look like? Note every mark.', '¿Cómo está? Anota cada marca.'), t(`I have it, pay ${money(b.price)}`, `Ya lo tengo, pagar ${money(b.price)}`), 'rent.got', { lead: t(`${money(b.price)} goes to ${them} now.${b.deposit ? ` Your ${money(b.deposit)} deposit stays apart.` : ''}`, `${money(b.price)} van ahora a ${them}.${b.deposit ? ` Tu depósito de ${money(b.deposit)} sigue aparte.` : ''}`) });
  const gave = () => record(t('They already have it?', '¿Ya lo tiene?'), t('What did it look like when you handed it over?', '¿Cómo estaba cuando lo entregaste?'), t('Ask them to confirm', 'Pedir que confirme'), 'rent.handed', { lead: t('This does not pay you. If they stay silent for 48 hours, an independent person decides.', 'Esto no te paga. Si no responde en 48 horas, decide una persona independiente.') });
  const returned = () => record(t('You gave it back?', '¿Ya lo devolviste?'), t('What does it look like now?', '¿Cómo está ahora?'), t('It is back', 'Ya lo devolví'), 'rent.back', { lead: t(`${them} has 48 hours to look at it. If they say nothing, your deposit comes back by itself.`, `${them} tiene 48 horas para revisarlo. Si no dice nada, tu depósito vuelve solo.`) });
  const fine = () => record(t('It is back and all is well', 'Volvió y todo está bien'), t('What does it look like?', '¿Cómo está?'), b.heldDeposit ? t(`Return the ${money(b.heldDeposit)} deposit`, `Devolver el depósito de ${money(b.heldDeposit)}`) : t('Finish', 'Terminar'), 'rent.received');
  const claim = () => {
    const late = b.lateNow ? field('late', t(`Late charge, ${money(b.lateNow)}`, `Cargo por demora, ${money(b.lateNow)}`), { type: 'check', value: true }) : '';
    const missing = b.now > b.to_at + 1800000 && !b.back_at ? field('missing', t('It never came back', 'Nunca volvió'), { type: 'check' }) : '';
    return record(t('Ask for part of the deposit', 'Pedir parte del depósito'), t('What is wrong, and how was it before?', '¿Qué está mal y cómo estaba antes?'), t('Ask for it', 'Pedirlo'), 'rent.received', {
      lead: t(`You can ask for up to ${money(b.heldDeposit)}. The rest goes back to ${them} now. They can agree, or an independent person decides.`, `Puedes pedir hasta ${money(b.heldDeposit)}. El resto vuelve ahora a ${them}. Puede aceptar, o decide una persona independiente.`),
      more: [late, missing, field('amount', t('For damage or a missing part', 'Por daño o por una pieza que falta'), { type: 'money', hint: t('Needs a photo, or a full description.', 'Necesita una foto o una descripción completa.') })],
      extra: (f) => ({ amount: f.amount ?? 0, late: !!f.late, back: !f.missing }),
      kind: 'danger',
    });
  };
  const cancel = async () => {
    const pays = b.cancelNow;
    if (!(await confirm(t('Cancel this booking?', '¿Cancelar esta reserva?'), pays ? [t(`Free cancelling ended ${endAt(b.free_until)}. ${them} keeps ${money(pays)}, as shown when you booked.`, `La cancelación gratis terminó ${endAt(b.free_until)}. ${them} se queda con ${money(pays)}, como se indicó al reservar.`), t(`${money(b.price + b.deposit - pays)} comes back to you.`, `Vuelven a ti ${money(b.price + b.deposit - pays)}.`)] : t(`All ${money(b.price + b.deposit)} goes back to ${me ? 'you' : them}.`, `Los ${money(b.price + b.deposit)} vuelven a ${me ? 'ti' : them}.`), t('Cancel it', 'Cancelarla'), { kind: 'danger' }))) return;
    await act('rent.cancel', { booking: id, pays }).finally(refresh);
  };
  const agree = async () => (await confirm(t(`Give up ${money(b.claim)} of your deposit?`, `¿Ceder ${money(b.claim)} de tu depósito?`), t(`${money(b.claim)} goes to ${them} now and this ends.`, `${money(b.claim)} van ahora a ${them} y esto termina.`), t(`Yes, ${money(b.claim)}`, `Sí, ${money(b.claim)}`))) && act('rent.agree', { booking: id, amount: b.claim }).finally(refresh);
  const object = () =>
    sheet(t('Say why not', 'Di por qué no'), (close) => {
      const pic = photoField(t('Add a photo', 'Agregar foto'));
      return form([h('p', t('The money stays apart. An independent person reads both sides and the notes from pickup and return.', 'El dinero sigue aparte. Una persona independiente lee a ambas partes y las notas de entrega y devolución.')), field('reason', t('What happened?', '¿Qué pasó?'), { type: 'area', required: true }), h('div', pic.node)], t('Send for review', 'Enviar a revisión'), async (f) => {
        const blob = await pic.send(agreement);
        await act('rent.object', { booking: id, reason: f.reason, ...(blob && { blob }) });
        close();
        refresh();
      });
    });
  const wrong = () => askWhy(t('Ask an independent person', 'Pedir ayuda independiente'), t('What happened?', '¿Qué pasó?'), t('Send for review', 'Enviar a revisión'), (reason) => act('agreement.dispute', { agreement: b.state === 'booked' ? b.rental_id : agreement, reason }));
  const early = b.now < b.from_at - DAY;
  const text = {
    booked: b.handed ? (me ? t(`${them} says you have it. Answer before ${endAt(b.answerBy)}.`, `${them} dice que ya lo tienes. Responde antes de ${endAt(b.answerBy)}.`) : t(`Waiting for ${them} until ${endAt(b.answerBy)}.`, `Esperando a ${them} hasta ${endAt(b.answerBy)}.`)) : t(`Starts ${when(b.from_at)}`, `Empieza ${when(b.from_at)}`),
    out: b.back_at ? (b.freeAt ? t(`Said to be back ${endAt(b.back_at)}. Without a claim, the deposit returns ${endAt(b.freeAt)}.`, `Se devolvió ${endAt(b.back_at)}. Sin reclamo, el depósito vuelve ${endAt(b.freeAt)}.`) : '') : b.now > b.to_at ? t(`Was due back ${when(b.to_at)}`, `Debía volver ${when(b.to_at)}`) : t(`Due back ${when(b.to_at)}`, `Debe volver ${when(b.to_at)}`),
    claimed: b.answerBy ? t(`Answer before ${endAt(b.answerBy)}. Silence goes to an independent person, not to the owner.`, `Hay hasta ${when(b.answerBy)} para responder. El silencio va a una persona independiente, no a quien lo alquila.`) : '',
  }[b.state];
  const live = !b.ended_at && !b.review;
  const photos = (e) => {
    const box = h('div');
    if (e.blob) view('photo', { blob: e.blob }).then((p) => box.append(h('img.shot', { src: `data:${p.mime};base64,${p.data}`, alt: t(`Photo by ${e.byName}`, `Foto de ${e.byName}`) })), () => box.append(h('small', t('The photo could not load.', 'No se pudo cargar la foto.'))));
    return h('li', h('small', `${e.byName} · ${when(e.at)}`), h('p', e.text), box);
  };
  return page(
    b.title,
    h('p.by', who(b.other), tag(...BOOKED()[b.state])),
    h('div.pay', h('b', money(b.price)), b.deposit ? h('span', icon(b.heldDeposit ? 'lock' : 'undo-2'), b.heldDeposit ? t(`${money(b.heldDeposit)} deposit held apart`, `${money(b.heldDeposit)} de depósito, aparte`) : b.keptFromDeposit ? t(`${money(b.deposit - b.keptFromDeposit)} of the deposit went back, ${money(b.keptFromDeposit)} was kept`, `Volvieron ${money(b.deposit - b.keptFromDeposit)} del depósito y se retuvieron ${money(b.keptFromDeposit)}`) : t(`The ${money(b.deposit)} deposit went back`, `El depósito de ${money(b.deposit)} volvió`)) : '', text && h('small', text)),
    b.review ? h('p.note', icon('scale'), h('span', t('An independent person is deciding this.', 'Una persona independiente está decidiendo esto.')), link(t('See the review', 'Ver la revisión'), 'deal/' + b.review)) : '',
    b.state === 'out' && b.now > b.to_at + 1800000 && !b.back_at ? h('p.note.bad', icon('clock'), b.lateNow ? t(`It is late. ${money(b.lateNow)} so far, only from the deposit.`, `Está tarde. Van ${money(b.lateNow)}, solo del depósito.`) : t('It is late.', 'Está tarde.')) : '',
    b.state === 'claimed' ? h('div.panel', h('b', t(`${me ? them : 'You'} asked for ${money(b.claim)} of the deposit`, me ? `${them} pide ${money(b.claim)} del depósito` : `Pediste ${money(b.claim)} del depósito`)), h('p', `“${b.claim_why}”`), b.claim_late ? h('small', t(`${money(b.claim_late)} of it is the late charge.`, `${money(b.claim_late)} son por la demora.`)) : '') : '',
    live
      ? h('div.dock', b.state === 'booked' && me && !early ? btn(t('I have it', 'Ya lo tengo'), got, { kind: 'primary wide', ic: 'package-check' }) : '', b.state === 'out' && me && !b.back_at ? btn(t('I gave it back', 'Ya lo devolví'), returned, { kind: 'primary wide', ic: 'rotate-ccw' }) : '', b.state === 'out' && !me ? [btn(t('It is back and fine', 'Volvió y está bien'), fine, { kind: 'primary wide', ic: 'check' }), b.heldDeposit ? btn(t('Something is wrong with it', 'Algo le pasó'), claim) : ''] : '', b.state === 'claimed' && me && b.answerBy ? [btn(t(`Agree to ${money(b.claim)}`, `Aceptar ${money(b.claim)}`), agree, { kind: 'primary' }), btn(t('I do not agree', 'No estoy de acuerdo'), object)] : '')
      : '',
    live ? steps([[t('Booked', 'Reservado'), b.at], [t('Picked up', 'Recogido'), b.out_at], [t('Returned', 'Devuelto'), b.back_at], [b.deposit ? t('Deposit back', 'Depósito devuelto') : t('Finished', 'Terminado')]], b.state === 'booked' ? 0 : b.back_at || b.state === 'claimed' ? 2 : 1) : '',
    section(t('Times and place', 'Fechas y lugar'), facts([[t('From', 'Desde'), when(b.from_at)], [t('Until', 'Hasta'), when(b.to_at)], b.spot ? [t('Collect at', 'Se recoge en'), b.spot] : null, b.late_fee ? [t('If late', 'Si llega tarde'), t(`${money(b.late_fee)} for each ${b.per} started`, `${money(b.late_fee)} por cada ${b.per === 'hour' ? 'hora empezada' : 'día empezado'}`)] : null])),
    section(t('What it looked like', 'Cómo estaba'), b.condition.length ? [['pickup', t('At pickup', 'Al recogerlo')], ['return', t('At return', 'Al devolverlo')]].map(([m, name]) => (b.condition.some((e) => e.moment === m) ? [h('h3', name), h('ul.evidence', b.condition.filter((e) => e.moment === m).map(photos))] : '')) : h('p.muted', t('Write it down together before it changes hands. It protects both of you.', 'Anótenlo juntos antes de entregarlo. Protege a ambas partes.')), live && ['booked', 'out'].includes(b.state) ? h('div.actions', btn(t('Add a note or photo', 'Agregar nota o foto'), () => record(t('What does it look like?', '¿Cómo está?'), t('Note every mark', 'Anota cada marca'), t('Save', 'Guardar'), 'rent.note', { extra: () => ({ moment: b.state === 'booked' ? 'pickup' : 'return' }) }), { ic: 'camera', kind: 'small' })) : ''),
    live ? h('div.actions.menu', b.state === 'booked' && !b.handed && btn(t('Cancel', 'Cancelar'), cancel, { ic: 'x' }), b.state === 'booked' && !me && !b.handed && !early && btn(t('They already have it', 'Ya lo tiene'), gave, { ic: 'package-check' }), ['booked', 'out'].includes(b.state) && btn(t('Something is wrong', 'Algo está mal'), wrong, { ic: 'life-buoy' })) : '',
    link(t('Open the listing', 'Abrir la publicación'), 'rent/' + b.item)
  );
}

/* ---------- my things ---------- */
async function things() {
  const [m, r] = await Promise.all([view('shop.mine'), view('rent.mine')]);
  const deals = m.deals.filter((d) => !d.buying);
  const state2 = (u) => (u.offers ? tag(t(`${u.offers} offers`, `${u.offers} ofertas`), 'hot') : tag({ open: t('For sale', 'En venta'), held: t('Promised', 'Prometido'), sold: t('Sold', 'Vendido'), closed: t('Off', 'Retirado') }[u.state], u.state === 'open' ? 'good' : ''));
  const list = (xs) => h('div.list', xs.map((b) => h('a.item', { href: '#booking/' + b.id }, icon('calendar-range'), h('span', b.title, h('small', `${when(b.from_at)} – ${when(b.to_at)}`)), tag(...BOOKED()[b.state]))));
  const [mine, theirs] = [r.bookings.filter((b) => b.renting), r.bookings.filter((b) => !b.renting)];
  return page(
    t('Rentals and things you sell', 'Alquileres y cosas en venta'),
    h('div.actions', btn(t('Sell something', 'Vender algo'), sell, { ic: 'tag', kind: 'primary' }), btn(t('Rent something out', 'Alquilar algo'), lend, { ic: 'key-round' })),
    mine.length ? section(t('You are renting', 'Estás alquilando'), list(mine)) : '',
    theirs.length ? section(t('Booked from you', 'Te reservaron'), list(theirs)) : '',
    deals.length ? section(t('Buyers', 'Compradores'), h('div.list', deals.map((d) => h('a.item', { href: '#trade/' + d.id }, icon('handshake'), h('span', d.title, h('small', money(d.amount))), tag(...DEAL()[d.state]))))) : '',
    m.listings.length ? section(t('Your listings', 'Tus publicaciones'), h('div.list', m.listings.map((u) => h('a.item', { href: '#used/' + u.id }, icon('tag'), h('span', u.title, h('small', money(u.price))), state2(u))))) : '',
    r.items.length ? section(t('Yours to rent', 'Tuyo para alquilar'), h('div.list', r.items.map((x) => h('a.item', { href: '#rent/' + x.id }, icon('key-round'), h('span', x.title, h('small', each(x))), x.state === 'on' ? '' : tag(t('Off', 'Retirado')))))) : '',
    m.listings.length + r.items.length + r.bookings.length + deals.length ? '' : empty('key-round', t('Nothing here yet', 'Aún no hay nada'), t('Sell something you no longer use, or rent out something that sits idle.', 'Vende algo que ya no usas o alquila algo que tienes guardado.'))
  );
}
export const routes = { used: { public: true, run: used }, trade: { run: trade }, rent: { public: true, run: rent }, booking: { run: booking }, things: { run: things } };
