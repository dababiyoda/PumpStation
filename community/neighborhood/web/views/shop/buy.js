import { act, btn, confirm, deviceStore, empty, facts, field, form, go, h, icon, link, money, page, read, refresh, section, sheet, state, t, tag, toast, until, view, when, who } from '../../kit.js';
import { askWhy, bill, cents, choose, common, endAt, full, lines, local, mins, picture, qty, say, share, steps, tips, url } from './bits.js';

/** The buyer's side: look, choose, see the exact total, set it aside, collect, and get help afterwards. */
const clock = (m) => new Date(2000, 0, 2, 0, m).toLocaleTimeString(state.lang === 'es' ? 'es-US' : 'en-US', { hour: 'numeric', minute: '2-digit' });
const DAYS = () => (state.lang === 'es' ? ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'] : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);
export const hoursText = (x) => (x.off ? t('Closed', 'Cerrado') : `${clock(x.open)} – ${clock(x.close)}`);
export const openTag = (s) => (s.state === 'closed' ? tag(t('Closed for good', 'Cerró definitivamente'), 'bad') : s.paused ? tag(t('Not taking orders now', 'Sin recibir pedidos ahora'), 'warm') : s.open ? tag(t('Open now', 'Abierto'), 'good', 'clock') : tag(t('Closed now', 'Cerrado ahora'), 'warm', 'clock'));

async function shops() {
  const { shops: list } = await view('shop.find', {}, null);
  return page(
    t('Shops', 'Tiendas'),
    h('p.muted', t('Order ahead and collect. Your money is set aside and the shop is paid when you have your order.', 'Pide antes y recoge. Tu dinero queda apartado y la tienda cobra cuando tengas tu pedido.')),
    list.length ? h('div.list', list.map((s) => h('a.item', { href: '#shop/' + s.id }, icon('store'), h('span', s.name, h('small', s.spot)), openTag({ ...s, state: 'on' })))) : empty('store', t('No shops yet', 'Aún no hay tiendas'), t('Be the first. A cart and one phone are enough.', 'Sé la primera persona. Basta un carrito y un teléfono.'), link(t('Set up a shop', 'Abrir una tienda'), 'counter/new', { kind: 'primary' }))
  );
}

/* ---------- choosing ---------- */
const cartKey = (shop) => 'cart.' + shop;
const cartOf = (shop) => JSON.parse(sessionStorage[cartKey(shop)] ?? '[]');
const keep = (shop, cart) => (sessionStorage[cartKey(shop)] = JSON.stringify(cart));
/** One cart is one order, however often it is pressed or resent. The server answers a repeat with the first result. */
const opKey = (shop) => 'cart.op.' + shop;
const opOf = (shop) => (sessionStorage[opKey(shop)] ??= crypto.randomUUID());
const emptied = (shop) => (sessionStorage.removeItem(cartKey(shop)), sessionStorage.removeItem(opKey(shop)));
const count = (cart) => cart.reduce((a, l) => a + l.qty, 0);
function put(shop, line) {
  const cart = cartOf(shop);
  const same = cart.find((l) => l.item === line.item && String(l.options) === String(line.options));
  if (same) same.qty = Math.min(99, same.qty + line.qty);
  else cart.push(line);
  keep(shop, cart);
}
function menuRow(s, i, taking) {
  const name = say(i.name, i.other?.name);
  const sub = say(i.about, i.other?.about);
  const add = async () => {
    const x = i.options.length || i.photo ? await choose(i, t('Add to your order', 'Agregar al pedido')) : { qty: 1, options: [] };
    if (x) put(s.id, { item: i.id, ...x }), refresh();
  };
  return h(
    'div.item.shop-item',
    i.photo ? picture(i.id, '') : '',
    h('span', h('b', name), sub && h('small', sub), h('small.shop-price', h('b', money(s.regular && i.memberPrice ? i.memberPrice : i.price)), i.memberPrice ? (s.regular ? [' ', h('s', money(i.price)), ' ', t('member price', 'precio de miembro')] : ` · ${t('members', 'miembros')} ${money(i.memberPrice)}`) : '', i.adult ? ' · 18+' : '', i.left ? ` · ${t(`${i.left} left`, `quedan ${i.left}`)}` : '')),
    !i.open ? tag(t('Sold out', 'Agotado')) : taking ? h('button.btn.small', { type: 'button', 'aria-label': t(`Add ${name}`, `Agregar ${name}`), onclick: add }, icon('plus'), h('span', t('Add', 'Agregar'))) : ''
  );
}
async function shop({ id }) {
  const s = await view('shop.page', { shop: id });
  const cart = cartOf(s.id).filter((l) => s.items.some((i) => i.id === l.item && i.open));
  keep(s.id, cart);
  const taking = s.state === 'on' && s.open && !s.paused;
  const sections = Object.entries(Object.groupBy(s.items, (i) => i.section));
  const today = new Date(s.now).getDay();
  return page(
    s.card.name,
    h('p.by', h('span.muted', icon('map-pin'), ' ', s.spot), openTag(s)),
    s.about && h('p', s.about),
    s.works ? h('p.note', icon('store'), h('span', t('You work here.', 'Trabajas aquí.')), link(t('Open the counter', 'Abrir el mostrador'), 'counter/' + s.id)) : '',
    s.discounts.length ? h('ul.plain', s.discounts.map((d) => h('li', icon('percent'), h('b', local(d)), ` · ${d.percent ? `${d.percent}%` : money(d.amount)} ${t('off', 'de descuento')}${d.min ? t(` from ${money(d.min)}`, ` desde ${money(d.min)}`) : ''} · ${t('ends', 'termina')} ${until(d.ends_at)}`))) : '',
    s.items.length ? sections.map(([name, list]) => section(common(name) || (sections.length > 1 ? t('More', 'Más') : t('Menu', 'Menú')), h('div.list', list.map((i) => menuRow(s, i, taking))))) : empty('utensils', t('Nothing on the menu yet', 'Aún no hay nada en el menú'), ''),
    s.items.some((i) => i.tax) ? h('p.muted', t(`${common(s.taxLabel)} is added at the end. You see the full total before you agree.`, `${common(s.taxLabel)}: se suma al final. Verás el total completo antes de aceptar.`)) : '',
    s.hasMemberPrices && state.me?.signedIn ? h('p.note', icon('tag'), h('span', s.regular ? t('You get member prices here. The shop sees how many members it has, not who they are.', 'Tienes precios de miembro aquí. La tienda ve cuántos miembros hay, no quiénes son.') : t('Member prices are free. There are no points, and the shop never sees your name on a list.', 'Los precios de miembro son gratis. No hay puntos y la tienda nunca ve tu nombre en una lista.')), btn(s.regular ? t('Leave', 'Salir') : t('Get member prices', 'Quiero precios de miembro'), async () => (await act('shop.regular', { shop: s.id, on: !s.regular }, { as: null }), refresh()), { kind: 'small' })) : '',
    h('details', h('summary', t('Hours and other locations', 'Horario y otros locales')), s.hours.length ? facts(s.hours.map((x, i) => [i === today ? h('b', DAYS()[i]) : DAYS()[i], hoursText(x)])) : h('p', t('No fixed hours. It is open when it says so at the top.', 'Sin horario fijo. Está abierta cuando lo dice arriba.')), s.places.length ? h('div.list', s.places.map((p) => h('a.item', { href: '#shop/' + p.id }, icon('store'), h('span', p.name, h('small', p.spot))))) : ''),
    h('div.actions', btn(t('Share this menu', 'Compartir este menú'), () => share(s.card.name, url('shop/' + (s.card.handle ?? s.id))), { ic: 'share-2' })),
    cart.length ? h('div.dock.shop-dock', link(t(`See your order (${count(cart)})`, `Ver tu pedido (${count(cart)})`), 'cart/' + s.id, { kind: 'primary wide', ic: 'shopping-bag' })) : ''
  );
}

/** Everything a person is about to agree to, on one page, with the exact amount on the button. */
async function cart({ id }) {
  const s = await view('shop.page', { shop: id });
  const mine = (x) => x.shop === s.id;
  const waiting = ({ seenAt }) => {
    const node = page(t('Your order', 'Tu pedido'), h('p.note.bad', { role: 'alert' }, icon('wifi-off'), h('span', t('Your order is on this phone and has not been sent. Nothing is ordered and no money has moved. It goes once, when you are back online.', 'Tu pedido está en este teléfono y no se ha enviado. No hay nada pedido ni se movió dinero. Se envía una sola vez cuando vuelva la conexión.'))), h('p.muted', t('If more than 15 minutes pass, it is not placed and you choose again.', 'Si pasan más de 15 minutos, no se hace y eliges de nuevo.')), link(t('Things you bought', 'Lo que compraste'), 'bought', { ic: 'shopping-bag' }));
    return onceSent(node, 'shop.order', mine, async () => {
      const o = (await view('shop.mine')).orders.find((x) => x.shop === s.id && x.placed_at >= seenAt);
      if (!o) return refresh();
      emptied(s.id);
      go('order/' + o.id);
    });
  };
  const held = () => queued('shop.order', mine);
  const before = await held();
  if (before) return waiting(before);
  let list = cartOf(s.id).filter((l) => s.items.some((i) => i.id === l.item));
  if (!list.length) return page(t('Your order', 'Tu pedido'), empty('shopping-bag', t('Nothing here yet', 'Aún no hay nada'), t('Choose something from the menu.', 'Elige algo del menú.'), link(t('Back to the menu', 'Volver al menú'), 'shop/' + s.id, { kind: 'primary' })));
  const f = { shop: s.id, lines: list, tip: 0, tipTo: undefined, note: '' };
  const total = h('div', { 'aria-live': 'polite' });
  const rows = h('div.list');
  const tip = tips(s.tippable, (n, to) => (Object.assign(f, { tip: n, tipTo: to }), ask()));
  let q;
  const ask = async () => {
    try {
      q = await view('shop.quote', { ...f, ...(f.tip ? {} : { tipTo: undefined }) });
    } catch (e) {
      q = null;
      go2.disabled = true;
      return void total.replaceChildren(h('p.error', { role: 'alert' }, say(e.message, e.es)));
    }
    go2.disabled = !q.taking;
    tip.base(q.goods);
    go2.querySelector('span').textContent = t(`Set aside ${money(q.total)} and order`, `Apartar ${money(q.total)} y pedir`);
    total.replaceChildren(bill(q, { tipName: s.tippable.find((p) => p.id === f.tipTo)?.name }), q.taking ? '' : h('p.note.bad', icon('clock'), t('This shop is not taking orders right now.', 'Esta tienda no recibe pedidos en este momento.')));
    rules.replaceChildren(
      ...[
        t(`The money is set aside, not paid. ${s.card.name} is paid when you collect.`, `El dinero se aparta, no se paga. ${s.card.name} cobra cuando recoges.`),
        t(`If they do not answer in ${mins(s.acceptMin)}, all of it comes back by itself.`, `Si no responden en ${mins(s.acceptMin)}, todo vuelve solo.`),
        q.keep ? t(`Once it is ready, cancelling or not collecting costs ${money(q.keep)}. The rest comes back.`, `Cuando esté listo, cancelar o no recoger cuesta ${money(q.keep)}. El resto vuelve.`) : t('If you do not collect, all of it comes back.', 'Si no lo recoges, todo vuelve.'),
      ].map((x) => h('li', x))
    );
  };
  const draw = () => {
    rows.replaceChildren(
      ...list.map((l) => {
        const i = s.items.find((x) => x.id === l.item);
        const n = qty(l.qty, 0);
        n.node.addEventListener('change', () => {
          l.qty = n.get();
          list = list.filter((x) => x.qty);
          f.lines = list;
          keep(s.id, list);
          if (!list.length) return refresh();
          draw();
          ask();
        });
        return h('div.item', h('span', say(i.name, i.other?.name), l.options.length ? h('small', l.options.map((o) => local(i.options[Number(o.split('.')[0])].choices[Number(o.split('.')[1])])).join(', ')) : ''), n.node);
      })
    );
  };
  const rules = h('ul.plain.muted');
  const go2 = btn(t('Order', 'Pedir'), async () => {
    const { note } = read(noteField);
    const agreed = (x) => x && JSON.stringify([x.lines, x.discounts, x.tax, x.tip, x.total, x.keep]);
    const seen = agreed(q);
    // The note is part of what is agreed, so the total is asked for again with it. If anything else moved, the person looks first.
    if ((note ?? '') !== f.note) ((f.note = note ?? ''), await ask());
    if (agreed(q) !== seen || !q?.taking) throw Object.assign(new Error('Something changed. Look at the new total, then press again.'), { es: 'Algo cambió. Mira el nuevo total y vuelve a tocar.' });
    try {
      const r = await act('shop.order', { ...f, seenAt: q.seenAt, digest: q.digest }, { op: opOf(s.id) });
      emptied(s.id);
      state.dirty = false;
      go('order/' + r.order);
    } catch (e) {
      if (e.code === 'OP_REUSED') {
        emptied(s.id);
        toast(t('This order already went through.', 'Este pedido ya se hizo.'));
        return go('bought');
      }
      const late = await held();
      if (late) return void document.querySelector('#main > .page').replaceWith(waiting(late));
      if (['STALE', 'SOLD_OUT'].includes(e.code)) await ask();
      throw e;
    }
  }, { kind: 'primary wide shop-go' });
  const noteField = h('div', field('note', t('Anything they should know', 'Algo que deban saber'), { maxlength: 200, placeholder: t('No onions', 'Sin cebolla') }));
  draw();
  await ask();
  return page(
    t('Your order', 'Tu pedido'),
    h('p.muted', icon('map-pin'), ' ', t(`Collect at ${s.card.name}, ${s.spot}`, `Recoge en ${s.card.name}, ${s.spot}`)),
    rows,
    link(t('Add something else', 'Agregar algo más'), 'shop/' + s.id, { ic: 'plus' }),
    tip,
    noteField,
    section(t('What it comes to', 'Lo que suma'), total),
    h('div.dock', go2),
    rules
  );
}

/* ---------- waiting and collecting ---------- */
const HEAD = (o) => ({
  placed: [t(`Waiting for ${o.shopName}`, `Esperando a ${o.shopName}`), t(`They answer before ${when(o.accept_by)}, or all your money comes back.`, `Responden antes de ${when(o.accept_by)}, o vuelve todo tu dinero.`)],
  accepted: [t('Being made', 'En preparación'), t(`Ready about ${endAt(o.ready_by)}.`, `Listo cerca de ${endAt(o.ready_by)}.`)],
  ready: [t('Ready for you', 'Listo para ti'), t(`Collect it at ${o.spot} before ${endAt(o.collect_by)}.`, `Recógelo en ${o.spot} antes de ${endAt(o.collect_by)}.`)],
  collected: [t('Collected and paid', 'Recogido y pagado'), when(o.ended_at)],
  refused: [t('The shop could not make it', 'La tienda no pudo hacerlo'), o.why ?? ''],
  expired: [t('This order ran out of time', 'Este pedido venció'), ''],
  cancelled: [t('Cancelled', 'Cancelado'), ''],
  decided: [t('Decided by an independent person', 'Lo decidió una persona independiente'), ''],
})[o.state];
async function order({ id }) {
  const o = await view('shop.order', { order: id });
  const [title, text] = HEAD(o);
  const open = !o.ended_at;
  const live = ['accepted', 'ready'].includes(o.state) && o.agreement !== 'review' && o.agreement !== 'decided';
  const asked = o.agreement === 'submitted';
  const got = async () => {
    if (!(await confirm(t('Do you have your order?', '¿Tienes tu pedido?'), t(`${money(o.total)} is paid now. Check that everything is there first.`, `Se pagan ${money(o.total)} ahora. Revisa primero que esté todo.`), t(`Yes, pay ${money(o.total)}`, `Sí, pagar ${money(o.total)}`)))) return;
    await act('shop.order_got', { order: id });
    go('receipt/' + id);
  };
  // The code stays on the page, not in a sheet, so the page can turn into "Collected and paid" by itself.
  const shown = JSON.parse(sessionStorage['pickup.' + id] ?? 'null');
  const code = async () => {
    const r = await act('shop.order_code', { order: id });
    sessionStorage['pickup.' + id] = JSON.stringify({ code: r.code, until: r.until });
    refresh();
  };
  const ticket = shown && shown.until > o.now ? h('div.panel.shop-code', h('b', t('Show this at the counter', 'Muestra esto en el mostrador')), h('p.shop-digits', { 'aria-label': shown.code.split('').join(' ') }, shown.code), h('p', t(`When they type it, ${money(o.total)} is paid. Check your order first. It works once, until ${endAt(shown.until)}.`, `Cuando lo escriban, se pagan ${money(o.total)}. Revisa primero tu pedido. Sirve una vez, hasta ${endAt(shown.until)}.`))) : '';
  const cancel = async () => {
    if (!(await confirm(t('Cancel this order?', '¿Cancelar este pedido?'), o.owes ? [t(`They already made it, so ${o.shopName} keeps ${money(o.owes)}, as shown when you ordered.`, `Ya lo prepararon, así que ${o.shopName} se queda con ${money(o.owes)}, como se indicó al pedir.`), t(`${money(o.held - o.owes)} comes back to you.`, `Vuelven a ti ${money(o.held - o.owes)}.`)] : t(`All ${money(o.held)} comes back to you.`, `Vuelven a ti los ${money(o.held)}.`), t('Cancel the order', 'Cancelar el pedido'), { kind: 'danger' }))) return;
    await act('shop.order_cancel', { order: id, keep: o.owes }).finally(refresh);
  };
  const wrong = () => askWhy(t('Ask an independent person', 'Pedir ayuda independiente'), t('What happened?', '¿Qué pasó?'), t('Send for review', 'Enviar a revisión'), (reason) => act('agreement.dispute', { agreement: id, reason }), { hint: t('The money stays set aside until they decide.', 'El dinero sigue apartado hasta que decidan.') });
  const swap = o.swap && live ? section(t('They suggest something else', 'Te sugieren otra cosa'), h('div.panel', facts([[t('Instead of', 'En vez de'), full(o.lines[o.swap.line])], [t('You would get', 'Recibirías'), `${o.swap.to.qty} × ${full(o.swap.to)}`], [t('Difference', 'Diferencia'), o.swap.more > 0 ? t(`${money(o.swap.more)} more`, `${money(o.swap.more)} más`) : o.swap.more < 0 ? t(`${money(-o.swap.more)} less`, `${money(-o.swap.more)} menos`) : t('Same price', 'Mismo precio')]]), h('p.muted', t('Nothing changes unless you say yes. If you say no, that item is left out and its price comes back.', 'Nada cambia si no aceptas. Si dices que no, ese producto queda fuera y su precio vuelve.')), h('div.actions', btn(o.swap.more > 0 ? t(`Yes, set aside ${money(o.swap.more)} more`, `Sí, apartar ${money(o.swap.more)} más`) : t('Yes, that is fine', 'Sí, está bien'), () => act('shop.order_swap_yes', { order: id, digest: o.swap.digest }).finally(refresh), { kind: 'primary' }), btn(t('No, leave it out', 'No, déjalo fuera'), () => act('shop.order_swap_no', { order: id }).finally(refresh))))) : '';
  return page(
    t(`Order ${o.number}`, `Pedido ${o.number}`),
    h('div.pay', { role: 'status' }, h('b.shop-state', title), text && h('small', text), open ? h('span', icon('lock'), t(`${money(o.held)} set aside`, `${money(o.held)} apartados`)) : o.returned ? h('span', icon('undo-2'), t(`${money(o.returned)} came back to you`, `Volvieron a ti ${money(o.returned)}`)) : ''),
    o.agreement === 'review' || o.agreement === 'decided' ? h('p.note', icon('scale'), h('span', t('An independent person is looking at this order.', 'Una persona independiente está revisando este pedido.')), link(t('See the review', 'Ver la revisión'), 'deal/' + id)) : '',
    asked ? h('p.note', icon('bell'), t(`${o.shopName} says you already have it. Answer before ${endAt(o.answerBy)}. After that an independent person decides.`, `${o.shopName} dice que ya lo tienes. Responde antes de ${endAt(o.answerBy)}. Después decide una persona independiente.`)) : '',
    swap,
    live && !o.swap ? [ticket, h('div.dock', ticket ? btn(t('Get a new code', 'Pedir otro código'), code) : btn(t('Show my pickup code', 'Mostrar mi código'), code, { kind: 'primary wide', ic: 'package-check' }), btn(t('I have my order', 'Ya tengo mi pedido'), got))] : '',
    open && ['placed', 'accepted', 'ready'].includes(o.state) ? steps([[t('Sent', 'Enviado'), o.placed_at], [t('Accepted', 'Aceptado'), o.accepted_at], [t('Ready', 'Listo'), o.ready_at], [t('Collected', 'Recogido')]], { placed: 0, accepted: 1, ready: 2 }[o.state]) : '',
    section(t('What you ordered', 'Lo que pediste'), lines(o.lines), o.note && h('p.muted', `“${o.note}”`), o.ended_at && o.state !== 'collected' ? '' : bill({ subtotal: o.lines.reduce((a, l) => a + l.left * l.unit, 0), discounts: [o.lines.reduce((a, l) => a + l.left * (l.unit + l.tax) - l.value, 0)].filter(Boolean).map((amount) => ({ name: o.discounts.map((d) => local(d)).join(', '), amount })), tax: o.tax, taxLabel: o.tax_label, tip: o.tip, total: o.total }, { tipName: o.tipName })),
    h('p.muted', icon('map-pin'), ' ', link(o.shopName, 'shop/' + o.shop), ' · ', o.spot),
    o.sale ? link(t('See the receipt', 'Ver el recibo'), 'receipt/' + id, { ic: 'receipt-text' }) : '',
    open && live ? h('div.actions.menu', !asked && btn(t('Cancel', 'Cancelar'), cancel, { ic: 'x' }), btn(t('Something is wrong', 'Algo está mal'), wrong, { ic: 'life-buoy' })) : o.state === 'placed' ? h('div.actions.menu', btn(t('Cancel for free', 'Cancelar gratis'), cancel, { ic: 'x' })) : ''
  );
}

/* ---------- paid ---------- */
/** The same receipt for both sides. The shop also sees who handled it and what may be returned. */
export function receiptPage(r, more = '') {
  return page(
    t('Receipt', 'Recibo'),
    h('div.pay', h('b', money(r.amount + r.tip)), h('span', icon('circle-check'), r.tip ? t(`${money(r.amount)} to ${r.shopName}, ${money(r.tip)} to ${r.tipName}`, `${money(r.amount)} a ${r.shopName}, ${money(r.tip)} a ${r.tipName}`) : t(`Paid to ${r.shopName}`, `Pagado a ${r.shopName}`)), h('small', `${when(r.at)} · ${r.spot}`), r.returned ? h('small', h('b', t(`${money(r.returned)} was returned`, `Se devolvieron ${money(r.returned)}`))) : ''),
    section(say(r.title, r.es), r.lines.length ? lines(r.lines) : h('p.muted', t('Kept from an order that was made and not collected, as shown when it was placed.', 'Retenido de un pedido que se preparó y no se recogió, como se indicó al pedir.')), bill({ subtotal: r.lines.length ? r.lines.reduce((a, l) => a + l.qty * l.unit, 0) : r.amount - r.tax, discounts: r.discounts, tax: r.tax, taxLabel: r.tax_label, tip: r.tip, total: r.amount + r.tip }, { tipName: r.tipName })),
    r.refunds.length ? section(t('Returned', 'Devuelto'), h('div.list', r.refunds.map((x) => h('div.item', icon('undo-2'), h('span', x.reason, h('small', when(x.at))), h('b.num', money(x.amount)))))) : '',
    r.asks.length ? section(t('Refund requests', 'Solicitudes de devolución'), h('div.list', r.asks.map((q) => h('div.item', h('span', q.reason, h('small', `${money(q.amount)} · ${when(q.at)}`), q.answer && h('small', `“${q.answer}”`)), tag({ open: t('Waiting', 'Esperando'), returned: t('Returned', 'Devuelto'), declined: t('Said no', 'Dijeron que no') }[q.state], { open: 'warm', returned: 'good', declined: 'bad' }[q.state]))))) : '',
    more,
    h('details', h('summary', t('Details', 'Detalles')), facts([[t('Receipt number', 'Número de recibo'), h('span.mono', r.id)], ...r.proof.map((p) => [p.kind === 'pay' ? (p.payee === r.shop ? t('Paid to the shop', 'Pagado a la tienda') : t('Paid as a tip', 'Pagado como propina')) : t('Returned', 'Devuelto'), `${money(p.amount)} · ${when(p.settled_at)}`]), [t('Tax', 'Impuesto'), t('The amount was entered by the shop. PumpStation does not calculate tax.', 'El monto lo escribió la tienda. PumpStation no calcula impuestos.')], [t('Money', 'Dinero'), t('Practice money. No bank or card was used.', 'Dinero de práctica. No se usó banco ni tarjeta.')]])),
    h('div.actions.shop-noprint', btn(t('Print', 'Imprimir'), () => print(), { ic: 'printer' }))
  );
}
async function receipt({ id }) {
  const r = await view('shop.receipt', { sale: id });
  const waiting = r.asks.some((q) => q.state === 'open');
  const ask = () => sheet(t('Ask for money back', 'Pedir una devolución'), (close) => form([h('p.muted', t(`You already paid, so ${r.shopName} decides. They answer here and we remind them after three days.`, `Ya pagaste, así que decide ${r.shopName}. Responden aquí y les recordamos a los tres días.`)), field('amount', t('How much', 'Cuánto'), { type: 'money', value: r.left, required: true }), field('reason', t('What was wrong?', '¿Qué estuvo mal?'), { type: 'area', required: true })], t('Ask', 'Pedir'), async (f) => (await act('shop.refund_ask', { sale: id, ...f }), close(), toast(t('Sent to the shop.', 'Enviado a la tienda.')), refresh())));
  return receiptPage(r, h('div.actions.shop-noprint', r.left && !waiting ? btn(t('Ask for money back', 'Pedir una devolución'), ask, { ic: 'undo-2' }) : '', link(t('Order again', 'Pedir otra vez'), 'shop/' + r.shop, { ic: 'repeat' })));
}

/* ---------- paying at the counter ---------- */
/** True while this phone still holds a payment it could not send. Nothing here may look paid until it is gone. */
const queued = async (name, match) => ((await deviceStore.get('pending').catch(() => null)) ?? []).filter((r) => r.sid === state.me?.sid && r.name === name).map((r) => JSON.parse(r.body).input).find(match);
const unsent = async (name, match) => !!(await queued(name, match));
/** A page that says "not sent" keeps looking, so it never goes on saying it after the request went. */
function onceSent(node, name, match, then) {
  const look = setInterval(async () => {
    if (node.isConnected && (await unsent(name, match))) return;
    clearInterval(look);
    if (node.isConnected) then();
  }, 700);
  return node;
}
const NOT_SENT = () => h('p.note.bad', { role: 'alert' }, icon('wifi-off'), h('span', t('Not sent yet. This is not paid. Do not leave until this page says Paid.', 'Aún no se envió. Esto no está pagado. No te vayas hasta que esta página diga Pagado.')));
async function payAt({ id, k }) {
  const ref = id ? { charge: id } : { key: k ?? '' };
  if (!id && !k) return typed();
  const f = {};
  const c = await view('shop.charge', ref);
  const head = h('div', { 'aria-live': 'polite' });
  const box = h('div.part');
  const mine = (x) => (id ? x.charge === id : x.key === k);
  const late = () => onceSent(NOT_SENT(), 'shop.charge_pay', mine, refresh);
  const held = h('div', (await unsent('shop.charge_pay', mine)) ? late() : '');
  if (c.state === 'paid') return c.sale ? page(t('Paid', 'Pagado'), h('div.pay', { role: 'status' }, h('b', money(c.paid)), h('span', icon('circle-check'), t(`Paid to ${c.shop.name}`, `Pagado a ${c.shop.name}`))), link(t('See the receipt', 'Ver el recibo'), 'receipt/' + c.sale, { kind: 'primary', ic: 'receipt-text' })) : page(t('Already paid', 'Ya está pagado'), empty('circle-check', t('Someone else paid this', 'Alguien más pagó esto'), t('You were not charged.', 'No se te cobró.')));
  if (c.state !== 'open') return page(t('This request is over', 'Esta solicitud terminó'), held, empty('clock', c.state === 'cancelled' ? t('The seller took it back', 'Quien vende la retiró') : t('It ran out of time', 'Se acabó el tiempo'), t('You were not charged. Ask for a new code.', 'No se te cobró. Pide un código nuevo.')));
  if (!c.forYou) return page(t('Not for you', 'No es para ti'), empty('user-round', t('This request is for someone else', 'Esta solicitud es para otra persona'), t('You were not charged.', 'No se te cobró.')));
  let now = c;
  const pay = btn('', async () => {
    try {
      const r = await act('shop.charge_pay', { ...ref, ...f, digest: now.bill.digest });
      go('receipt/' + r.sale);
    } catch (e) {
      if (await unsent('shop.charge_pay', mine)) held.replaceChildren(late());
      else if (e.code) refresh();
      throw e;
    }
  }, { kind: 'primary wide shop-go' });
  const signed = state.me?.signedIn;
  const redo = () => again().catch((x) => toast(say(x.message, x.es), 'bad'));
  const tip = tips(c.tips && signed ? c.tippable : [], (n, to) => (Object.assign(f, { tip: n, tipTo: to }), redo()));
  const show = () => {
    const b = now.bill;
    tip.base(b?.goods ?? 0);
    pay.disabled = !b;
    pay.querySelector('span').textContent = b ? t(`Pay ${money(b.total)} to ${c.shop.name}`, `Pagar ${money(b.total)} a ${c.shop.name}`) : t('Type the amount first', 'Primero escribe el monto');
    head.replaceChildren(h('div.pay', b && h('b', money(b.total)), h('small', c.reason)));
    box.replaceChildren(...(b ? [b.lines.length > 1 || b.lines[0].item ? lines(b.lines) : '', bill(b, { tipName: c.tippable.find((p) => p.id === f.tipTo)?.name })].filter(Boolean) : []));
  };
  const again = async () => {
    now = await view('shop.charge', { ...ref, ...f });
    show();
  };
  show();
  return page(
    t(`${c.shop.name} asks you to pay`, `${c.shop.name} te pide pagar`),
    h('p.by', who({ name: c.shop.name, kind: 'org' }, t(`${c.seller} is at the counter · ${c.shop.spot}`, `Atiende ${c.seller} · ${c.shop.spot}`)), tag(t(`Good for ${until(c.until).replace(/^in /, '')}`, `Vence ${until(c.until)}`), '', 'clock')),
    held,
    head,
    c.open ? field('open-amount', t('Amount', 'Monto'), { type: 'money', required: true, onchange: (e) => {
      f.amount = cents(e.target.value) ?? undefined;
      redo();
    } }) : '',
    tip,
    box,
    h('div.dock', signed ? pay : link(t('Sign in to pay', 'Entrar para pagar'), 'enter?next=' + encodeURIComponent(location.hash.slice(1)), { kind: 'primary wide' })),
    h('ul.plain.muted', h('li', t('Opening this page paid nothing. Only the button does.', 'Abrir esta página no pagó nada. Solo el botón paga.')), h('li', t('This is paid at once, like cash. After that, a refund is the shop’s decision.', 'Se paga en el momento, como efectivo. Después, una devolución la decide la tienda.')), h('li', t('If the price is different from what you were told, do not pay. Ask the seller.', 'Si el monto no es el que te dijeron, no pagues. Pregunta a quien vende.')))
  );
}
function typed() {
  return page(
    t('Pay with a code', 'Pagar con un código'),
    h('p.muted', t('Type the six numbers on the seller’s screen. You will see who, why and how much before anything is paid.', 'Escribe los seis números de la pantalla de quien vende. Verás a quién, por qué y cuánto antes de pagar.')),
    form([field('code', t('Six numbers', 'Seis números'), { required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, class: 'shop-codein' })], t('See the payment', 'Ver el pago'), async (f) => {
      const { charge } = await act('shop.charge_open', { code: f.code.replace(/\D/g, '') });
      state.dirty = false;
      go('pay-at/' + charge);
    }),
    h('p.note', icon('scan-line'), t('If you see a QR on their screen, your phone’s camera opens the same page. Both ways work the same.', 'Si ves un QR en su pantalla, la cámara de tu teléfono abre la misma página. Las dos formas funcionan igual.'))
  );
}

/* ---------- bills ---------- */
export function billPage(v, actions) {
  return page(
    v.title,
    h('p.by', who({ name: v.mine ? v.shopName : v.payerName, kind: v.mine ? 'org' : 'person' }, t(`Bill ${v.number}`, `Factura ${v.number}`)), tag(...{ open: v.late ? [t('Past due', 'Vencida'), 'bad'] : [t('Open', 'Abierta'), 'warm'], paid: [t('Paid', 'Pagada'), 'good'], void: [t('Withdrawn', 'Retirada'), ''] }[v.state])),
    h('div.pay', h('b', money(v.state === 'open' ? v.left : v.total)), h('span', icon('calendar-days'), v.state === 'open' ? t(`Left to pay. Due ${when(v.due_at)}`, `Falta pagar. Vence ${when(v.due_at)}`) : v.state === 'paid' ? t('Paid in full', 'Pagada completa') : t('Nothing more is owed', 'No se debe nada más')), v.late ? h('small', t('No late fee is added.', 'No se agrega ningún recargo.')) : ''),
    actions,
    section(t('What it is for', 'Por qué concepto'), h('ul.shop-lines', v.lines.map((l) => h('li', h('b.num', `${l.qty} ×`), h('span', l.name), h('span.num', money(l.qty * l.unit))))), bill({ subtotal: v.lines.reduce((a, l) => a + l.qty * l.unit, 0), discounts: v.off ? [v.off] : [], tax: v.tax, taxLabel: v.tax_label, total: v.total }), v.note && h('p.body', v.note), v.why && h('p.note', t(`Withdrawn: ${v.why}`, `Retirada: ${v.why}`))),
    v.payments.length ? section(t('Payments', 'Pagos'), h('div.list', v.payments.map((p) => h(v.mine ? 'a.item' : 'div.item', { href: v.mine ? '#receipt/' + p.id : null }, icon('circle-check'), h('span', when(p.at), p.returned ? h('small', t(`${money(p.returned)} returned`, `${money(p.returned)} devueltos`)) : ''), h('b.num', money(p.amount)))))) : ''
  );
}
async function billRoute({ id }) {
  const v = await view('shop.invoice', { invoice: id });
  const pay = (amount) => async () => {
    const x = await view('shop.invoice', { invoice: id, amount });
    if (!(await confirm(t(`Pay ${money(x.amount)}?`, `¿Pagar ${money(x.amount)}?`), [t(`${money(x.amount)} goes to ${v.shopName} now for “${v.title}”.`, `${money(x.amount)} van ahora a ${v.shopName} por «${v.title}».`), x.left - x.amount ? t(`${money(x.left - x.amount)} would still be left.`, `Quedarían ${money(x.left - x.amount)}.`) : t('That pays the whole bill.', 'Con eso queda pagada.')], t(`Pay ${money(x.amount)}`, `Pagar ${money(x.amount)}`)))) return;
    const r = await act('shop.invoice_pay', { invoice: id, amount: x.amount, digest: x.digest }).finally(refresh);
    toast(r.left ? t(`Paid. ${money(r.left)} left.`, `Pagado. Quedan ${money(r.left)}.`) : t('Paid in full.', 'Pagada completa.'));
  };
  const part = async () => {
    const amount = await sheet(t('Pay part of it', 'Pagar una parte'), (close) => form([field('amount', t('How much now', 'Cuánto ahora'), { type: 'money', required: true, hint: t(`Up to ${money(v.left)}`, `Hasta ${money(v.left)}`) })], t('Continue', 'Continuar'), async (f) => {
      if (f.amount > v.left) throw Object.assign(new Error(`Only ${money(v.left)} is left.`), { es: `Solo quedan ${money(v.left)}.` });
      close(f.amount);
    }));
    if (amount) await pay(amount)();
  };
  return billPage(v, v.state === 'open' ? h('div.dock', btn(t(`Pay ${money(v.left)}`, `Pagar ${money(v.left)}`), pay(v.left), { kind: 'primary wide' }), btn(t('Pay part of it', 'Pagar una parte'), part)) : '');
}

/* ---------- everything bought ---------- */
async function bought() {
  const m = await view('shop.mine');
  const LABEL = { placed: [t('Sent', 'Enviado'), 'warm'], accepted: [t('Being made', 'En preparación'), 'warm'], ready: [t('Ready', 'Listo'), 'good'], collected: [t('Collected', 'Recogido'), ''], refused: [t('Refused', 'Rechazado'), ''], expired: [t('Expired', 'Vencido'), ''], cancelled: [t('Cancelled', 'Cancelado'), ''], decided: [t('Decided', 'Decidido'), ''], offered: [t('Offer waiting', 'Oferta pendiente'), 'warm'], agreed: [t('Meet up', 'Por verse'), 'warm'], handed: [t('Confirm it', 'Por confirmar'), 'warm'], done: [t('Done', 'Hecho'), 'good'], returned: [t('Money back', 'Dinero devuelto'), ''] };
  const open = m.orders.filter((o) => ['placed', 'accepted', 'ready'].includes(o.state));
  const past = m.orders.filter((o) => !open.includes(o) && o.state !== 'collected');
  const deals = m.deals.filter((d) => d.buying);
  const bills = m.bills.filter((b) => b.state === 'open');
  const nothing = !m.orders.length && !m.receipts.length && !m.bills.length && !deals.length && !m.asked.length;
  return page(
    t('Things you bought', 'Lo que compraste'),
    h('div.actions', link(t('Pay with a code', 'Pagar con un código'), 'pay-at', { kind: 'primary', ic: 'keyboard' }), link(t('Find shops', 'Buscar tiendas'), 'shops', { ic: 'store' })),
    nothing ? empty('shopping-bag', t('Nothing yet', 'Aún nada'), t('Orders, bills and receipts will be here.', 'Aquí verás pedidos, facturas y recibos.')) : '',
    m.asked.length || bills.length ? section(t('Waiting for you to pay', 'Por pagar'), h('div.list', m.asked.map((c) => h('a.item', { href: '#pay-at/' + c.id }, icon('hand-coins'), h('span', c.reason, h('small', `${c.shopName} · ${t('until', 'hasta')} ${when(c.expires_at)}`)))), bills.map((b) => h('a.item', { href: '#bill/' + b.id }, icon('file-text'), h('span', b.title, h('small', `${b.shopName} · ${b.due_at < m.now ? t('past due', 'vencida') : t('due ', 'vence ') + until(b.due_at)}`)), h('b.num', money(b.total - b.paid)))))) : '',
    open.length ? section(t('Open orders', 'Pedidos abiertos'), h('div.list', open.map((o) => h('a.item', { href: '#order/' + o.id }, icon('shopping-bag'), h('span', o.shopName, h('small', t(`Order ${o.number}`, `Pedido ${o.number}`))), tag(...LABEL[o.state]))))) : '',
    deals.length ? section(t('From neighbors', 'De personas vecinas'), h('div.list', deals.map((d) => h('a.item', { href: '#trade/' + d.id }, icon('handshake'), h('span', d.title, h('small', money(d.amount))), tag(...LABEL[d.state]))))) : '',
    m.receipts.length ? section(t('Receipts', 'Recibos'), h('div.list', m.receipts.map((r) => h('a.item', { href: '#receipt/' + r.id }, icon('receipt-text'), h('span', say(r.title, r.es), h('small', when(r.at))), h('b.num', money(r.amount + r.tip)))))) : '',
    past.length ? h('details', h('summary', t('Orders that did not happen', 'Pedidos que no se dieron')), h('div.list', past.map((o) => h('a.item', { href: '#order/' + o.id }, icon('undo-2'), h('span', o.shopName, h('small', `${t(`Order ${o.number}`, `Pedido ${o.number}`)} · ${when(o.placed_at)}`)), tag(...LABEL[o.state]))))) : ''
  );
}
export const routes = {
  shops: { public: true, run: shops },
  shop: { public: true, run: shop },
  cart: { run: cart },
  order: { run: order },
  receipt: { run: receipt },
  'pay-at': { public: true, run: payAt },
  bill: { run: billRoute },
  bought: { run: bought },
};
