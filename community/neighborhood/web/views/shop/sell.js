import { act, btn, confirm, empty, facts, field, form, go, h, icon, link, money, page, refresh, section, sheet, state, t, tag, toast, until, view, when } from '../../kit.js';
import { placeOf } from '../create.js';
import { KIND, areaField, askWhy, cents, choose, common, day, endAt, full, lines, local, mins, photoButton, picture, say, share, shareSheet, steps, tab, url } from './bits.js';
import { billPage, hoursText, openTag, receiptPage } from './buy.js';
import { till } from './till.js';

/** Behind the counter. Each page asks the server what this person may do at this one location, and shows only that. */
const at = (d, more) => `counter/${d.id}${more ? '/' + more : ''}`;
const can = (d, ...x) => x.some((s) => d.scopes.includes(s));
const back = (d) => h('p.shop-back', link(d.name, at(d), { ic: 'arrow-left' }));
const run = (d, name, input, op) => act(name, input, { as: d.id, ...(op && { op }) });

async function yours() {
  const y = await view('shop.yours', {}, null);
  const join = async (i) => {
    await act('org.join', { org: i.org }, { as: null });
    toast(t(`You work at ${i.name} now.`, `Ya trabajas en ${i.name}.`));
    go('counter/' + i.org);
  };
  return page(
    t('Your shops', 'Tus tiendas'),
    y.invited.length ? section(t('Invitations', 'Invitaciones'), h('div.list', y.invited.map((i) => h('div.item', icon('user-plus'), h('span', i.name, h('small', role(i.title))), btn(t('Join', 'Unirme'), () => join(i), { kind: 'primary small' }))))) : '',
    y.shops.length ? h('div.list', y.shops.map((s) => h('a.item', { href: '#counter/' + s.id }, icon('store'), h('span', h('b', s.name), h('small', s.spot), s.today !== null ? h('small', t(`${money(s.today)} sold today`, `${money(s.today)} vendidos hoy`)) : ''), s.waiting ? tag(t(`${s.waiting} waiting`, `${s.waiting} por responder`), 'hot') : openTag(s)))) : y.invited.length ? '' : empty('store', t('A cart and one phone are enough', 'Basta un carrito y un teléfono'), t('Add what you sell, share the link or show a code, and get paid. Setting it up is free and uses practice money.', 'Agrega lo que vendes, comparte el enlace o muestra un código y cobra. Abrirla es gratis y usa dinero de práctica.')),
    h('div.actions', link(y.shops.length ? t('Set up another shop', 'Abrir otra tienda') : t('Set up a shop', 'Abrir una tienda'), 'counter/new', { kind: y.shops.length ? '' : 'primary', ic: 'plus' }))
  );
}
async function setup({ from }) {
  const first = from && (await view('shop.desk', {}, from));
  return page(
    first ? t('Add a location', 'Agregar un local') : t('Set up your shop', 'Abre tu tienda'),
    h('p.muted', first ? t(`It gets its own people, stock and money. Staff at ${first.name} cannot see it unless you invite them there too.`, `Tendrá su propio personal, existencias y dinero. El personal de ${first.name} no podrá verlo a menos que también lo invites ahí.`) : t('Two minutes. You can change all of this later.', 'Dos minutos. Podrás cambiar todo después.')),
    form(
      [
        field('name', t('Shop name', 'Nombre de la tienda'), { required: true, maxlength: 80, placeholder: first ? `${first.name} 2` : t('Rosa’s cart', 'El carrito de Rosa') }),
        field('handle', t('Short name for the link', 'Nombre corto para el enlace'), { required: true, maxlength: 24, autocapitalize: 'none', spellcheck: 'false', hint: t('Lowercase letters, numbers and _', 'Minúsculas, números y _') }),
        field('spot', t('Where people find you', 'Dónde te encuentran'), { required: true, maxlength: 120, placeholder: t('Corner of 7th Ave and 17th St', 'Esquina de la 7.ª avenida y la calle 17'), hint: t('Everyone sees this.', 'Esto lo ve todo el mundo.') }),
        areaField(t('Puts you in searches nearby.', 'Te muestra en búsquedas cercanas.')),
        field('about', t('What you sell', 'Qué vendes'), { type: 'area', rows: 2, maxlength: 400 }),
        first && field('copyMenu', t('Copy the menu', 'Copiar el menú'), { type: 'check', value: true, hint: t('Prices come along. Stock starts at zero.', 'Se copian los precios. Las existencias empiezan en cero.') }),
      ],
      first ? t('Add this location', 'Agregar este local') : t('Open the shop', 'Abrir la tienda'),
      async ({ place, ...f }) => {
        const { area, at: p } = placeOf(place);
        const r = await act('shop.open', { ...f, handle: f.handle.toLowerCase(), area, at: p, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(first && { from }) }, { as: null });
        state.dirty = false;
        go(`counter/${r.shop}/menu`);
      }
    )
  );
}

/* ---------- the counter ---------- */
const role = (title) => ({ Owner: t('Owner', 'Titular'), Cashier: t('Cashier', 'Caja'), Stock: t('Stock', 'Inventario'), Manager: t('Manager', 'Encargado'), Partner: t('Partner', 'Socio') })[title] ?? title;
function desk(d) {
  const row = (ic, label, to, sub, badge) => h('a.item', { href: '#' + at(d, to) }, icon(ic), h('span', label, sub && h('small', sub)), badge || '');
  const n = d.orders ?? {};
  const open = (n.placed ?? 0) + (n.accepted ?? 0) + (n.ready ?? 0);
  const sells = can(d, 'sell');
  const pause = async () => {
    await run(d, 'shop.pause', { paused: !d.paused });
    refresh();
  };
  return page(
    d.name,
    h('p.by', openTag(d), h('span.muted', d.spot)),
    d.money ? h('div.purse', h('b.num', money(d.money.today)), h('p', t(`sold today · ${money(d.money.available)} in the shop`, `vendidos hoy · ${money(d.money.available)} en la tienda`))) : '',
    d.state === 'closed' ? h('p.note', icon('store'), t('This shop is closed for good. Its records stay here.', 'Esta tienda cerró definitivamente. Sus registros siguen aquí.')) : '',
    sells && d.state === 'on' ? h('div.dock', link(t('Take a payment', 'Cobrar'), at(d, 'till'), { kind: 'primary wide', ic: 'qr-code' })) : '',
    !d.items.length && can(d, 'publish') ? h('p.note', icon('utensils'), h('span', t('Your menu is empty. Add the first thing you sell.', 'Tu menú está vacío. Agrega lo primero que vendes.')), link(t('Add it', 'Agregar'), at(d, 'menu'))) : '',
    h(
      'div.list',
      sells && row('shopping-bag', t('Orders', 'Pedidos'), 'orders', open ? t(`${open} open`, `${open} abiertos`) : t('None right now', 'Ninguno ahora'), n.placed ? tag(t(`${n.placed} to answer`, `${n.placed} por responder`), 'hot') : ''),
      can(d, 'publish', 'inventory', 'sell') && row('utensils', can(d, 'publish') ? t('Menu, stock and discounts', 'Menú, existencias y descuentos') : t('Menu and stock', 'Menú y existencias'), 'menu', t(`${d.items.length} items`, `${d.items.length} productos`)),
      can(d, 'sell', 'treasury') && row('receipt-text', t('Sales and refunds', 'Ventas y devoluciones'), 'sales', d.refunds ? t(`You can return up to ${money(d.refunds.each)} each, ${money(d.refunds.left)} left for the next one`, `Puedes devolver hasta ${money(d.refunds.each)} cada vez; quedan ${money(d.refunds.left)} para la próxima`) : '', d.asks ? tag(t(`${d.asks} asked`, `${d.asks} pedidas`), 'hot') : ''),
      can(d, 'sell', 'staff', 'treasury') && row('banknote', t('Shift and cash drawer', 'Turno y caja'), 'drawer', d.shift ? t(`Open since ${when(d.shift.opened_at)}`, `Abierto desde ${when(d.shift.opened_at)}`) : t('No shift open', 'Sin turno abierto'), d.signing ? tag(t(`${d.signing} to sign`, `${d.signing} por firmar`), 'warm') : ''),
      can(d, 'sell', 'treasury') && row('file-text', t('Bills', 'Facturas'), 'bills', t('With a due date, paid at once or in parts', 'Con fecha de pago, completas o en partes')),
      can(d, 'treasury') && row('chart-column', t('Day report and money', 'Reporte del día y dinero'), 'day'),
      can(d, 'staff') && row('users', t('People', 'Personal'), 'team', t(`${d.staff.length} here`, `${d.staff.length} aquí`)),
      can(d, 'staff') && row('settings', t('Hours and rules', 'Horario y reglas'), 'settings')
    ),
    section(
      t('For you', 'Para ti'),
      h('div.item', icon('heart'), h('span', t('Tips in your name', 'Propinas a tu nombre'), h('small', d.tips ? t('Buyers can choose you. Tips go straight to you, never through the shop.', 'Quien compra puede elegirte. La propina va directo a ti, nunca pasa por la tienda.') : t('Off. Buyers do not see your name.', 'Apagado. Quien compra no ve tu nombre.'))), h('button.chip', { type: 'button', 'aria-pressed': String(d.tips), onclick: async () => (await act('shop.tips', { shop: d.id, on: !d.tips }, { as: null }), refresh()) }, d.tips ? t('On', 'Sí') : t('Off', 'No')))
    ),
    h('div.actions.menu', d.state === 'on' && btn(t('Order link and QR', 'Enlace y QR del menú'), () => shareSheet(d.name, url('shop/' + d.handle)), { ic: 'share-2' }), d.state === 'on' && can(d, 'sell', 'staff') && btn(d.paused ? t('Take orders again', 'Volver a recibir pedidos') : t('Pause orders', 'Pausar pedidos'), pause, { ic: d.paused ? 'play' : 'pause' }))
  );
}

/* ---------- orders ---------- */
const STATE = () => ({ placed: [t('Answer it', 'Por responder'), 'hot'], accepted: [t('Being made', 'En preparación'), 'warm'], ready: [t('Ready', 'Listo'), 'good'], collected: [t('Collected', 'Recogido'), ''], refused: [t('You refused', 'Rechazado'), ''], expired: [t('Expired', 'Vencido'), ''], cancelled: [t('Cancelled', 'Cancelado'), ''], decided: [t('Decided', 'Decidido'), ''] });
const answer = (d, o) =>
  sheet(t(`Accept order ${o.number}`, `Aceptar el pedido ${o.number}`), (close) => {
    let n = 15;
    const chips = h('div.chips', { role: 'group', 'aria-label': t('Ready in', 'Listo en') }, [5, 10, 15, 20, 30, 45, 60].map((m) => h('button.chip', { type: 'button', 'aria-pressed': String(m === n), onclick: (e) => ((n = m), chips.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)))) }, t(`${m} min`, `${m} min`))));
    return [h('p', t('When will it be ready?', '¿Cuándo estará listo?')), chips, h('div.actions', btn(t(`Accept ${money(o.goods)}`, `Aceptar ${money(o.goods)}`), async () => (await run(d, 'shop.order_accept', { order: o.id, minutes: n }), close(), refresh()), { kind: 'primary' }))];
  });
const refuse = (d, o) => askWhy(t(`Refuse order ${o.number}?`, `¿Rechazar el pedido ${o.number}?`), t('Tell them why', 'Explica por qué'), t(`Refuse and return ${money(o.held)}`, `Rechazar y devolver ${money(o.held)}`), (why) => run(d, 'shop.order_refuse', { order: o.id, why }), { hint: t('They read this. All their money goes back now.', 'Lo leerán. Todo su dinero vuelve ahora.') });
const hand = (d, o) =>
  sheet(t(`Hand over order ${o.number}`, `Entregar el pedido ${o.number}`), (close) => [
    h('p', t(`Ask ${o.buyerName} for the four numbers on their phone. The right code pays you ${money(o.goods)}.`, `Pide a ${o.buyerName} los cuatro números de su teléfono. El código correcto te paga ${money(o.goods)}.`)),
    form([field('code', t('Four numbers', 'Cuatro números'), { required: true, inputmode: 'numeric', maxlength: 4, autocomplete: 'off', class: 'shop-codein' })], t('Check the code', 'Revisar el código'), async (f) => {
      await run(d, 'shop.order_hand', { order: o.id, code: f.code });
      close();
      toast(t(`Paid ${money(o.goods)}.`, `Pagado ${money(o.goods)}.`));
      go(at(d, 'orders/' + o.id));
    }),
    h('details', h('summary', t('They left without giving a code', 'Se fue sin dar el código')), form([field('note', t('What happened?', '¿Qué pasó?'), { type: 'area', required: true, hint: t('This asks them to confirm. It does not pay you. If they stay silent for 48 hours, an independent person decides.', 'Esto les pide confirmar. No te paga. Si no responden en 48 horas, decide una persona independiente.') })], t('Ask them to confirm', 'Pedir que confirme'), async (f) => (await run(d, 'shop.order_handed', { order: o.id, note: f.note }), close(), refresh()), { kind: '' })),
  ]);
const ready = async (d, o) => (await run(d, 'shop.order_ready', { order: o.id }), refresh());
const next = (d, o, kind = 'primary small') => (o.agreement === 'submitted' || o.agreement === 'review' ? '' : o.state === 'placed' ? btn(t('Accept', 'Aceptar'), () => answer(d, o), { kind }) : o.state === 'accepted' ? btn(t('It is ready', 'Está listo'), () => ready(d, o), { kind }) : o.state === 'ready' ? btn(t('Hand over', 'Entregar'), () => hand(d, o), { kind }) : '');
const short = (o) => o.lines.filter((l) => l.left).map((l) => `${l.left} × ${local(l)}`).join(', ');
async function orders(d, { done }) {
  const past = done === 'yes';
  const { orders: list } = await view('shop.orders', { done: past ? 'yes' : 'no' }, d.id);
  const time = (o) => (o.state === 'placed' ? t(`Answer ${until(o.accept_by)}`, `Responde ${until(o.accept_by)}`) : o.state === 'accepted' ? t(`Promised ${until(o.ready_by)}`, `Prometido ${until(o.ready_by)}`) : o.state === 'ready' ? t(`Held until ${when(o.collect_by)}`, `Guardado hasta ${when(o.collect_by)}`) : when(o.ended_at));
  return page(
    t('Orders', 'Pedidos'),
    back(d),
    h('div.chips', tab(t('Open', 'Abiertos'), at(d, 'orders'), !past), tab(t('Finished', 'Terminados'), at(d, 'orders?done=yes'), past)),
    list.length
      ? h('div.list', list.map((o) => h('div.item.shop-order', h('a', { href: '#' + at(d, 'orders/' + o.id) }, h('b', `${o.number} · ${o.buyerName}`), h('small', short(o)), h('small', time(o))), past ? tag(...STATE()[o.state]) : o.swap ? tag(t('Waiting for their answer', 'Esperando su respuesta'), 'warm') : o.agreement === 'submitted' ? tag(t('Asked them', 'Se les preguntó'), 'warm') : next(d, o) || tag(...STATE()[o.state]))))
      : empty('shopping-bag', past ? t('No finished orders yet', 'Aún no hay pedidos terminados') : t('No open orders', 'No hay pedidos abiertos'), past ? '' : t('New orders appear here by themselves and in your updates.', 'Los pedidos nuevos aparecen aquí solos y en tus novedades.'))
  );
}
async function order(d, id) {
  const o = await view('shop.order', { order: id }, d.id);
  const live = ['accepted', 'ready'].includes(o.state) && o.agreement === 'active';
  const swap = async (i, m) => {
    const x = m.options.length ? await choose(m, t('Ask them', 'Preguntar'), { count: false }) : { options: [] };
    if (x) await run(d, 'shop.order_swap', { order: id, line: i, item: m.id, options: x.options }).then(refresh, (e) => toast(say(e.message, e.es), 'bad'));
  };
  const gone = async (l, i) => {
    const m = await sheet(t(`${local(l)} is not available`, `${local(l)} no está disponible`), (close) => {
      const others = o.menu.filter((m) => m.id !== l.item && (!m.adult || l.adult));
      const pick = field('item', t('Something else instead', 'Otra cosa en su lugar'), { options: others.map((m) => [m.id, `${say(m.name, m.other?.name)} · ${money(m.price)}`]) });
      return [
        form([l.left > 1 ? field('n', t('How many are missing?', '¿Cuántos faltan?'), { type: 'number', value: l.left, min: 1, max: l.left, required: true }) : '', h('p.muted', t('Their money for it goes back now, and they can cancel the rest for free.', 'Su dinero por eso vuelve ahora, y pueden cancelar el resto gratis.'))], t('Leave it out and return the money', 'Dejarlo fuera y devolver el dinero'), async (f) => (await run(d, 'shop.order_missing', { order: id, line: i, n: f.n ?? 1 }), close(), refresh())),
        others.length && !o.swap ? form([h('h3', t('Or suggest a replacement', 'O sugiere un reemplazo')), pick, h('p.muted', t('It is only a question. Nothing changes until they say yes.', 'Es solo una pregunta. Nada cambia hasta que acepten.'))], t('Ask them', 'Preguntar'), async (f) => close(others.find((x) => x.id === f.item)), { kind: '' }) : '',
      ];
    });
    if (m) await swap(i, m);
  };
  return page(
    t(`Order ${o.number}`, `Pedido ${o.number}`),
    h('p.shop-back', link(t('All orders', 'Todos los pedidos'), at(d, 'orders'), { ic: 'arrow-left' })),
    h('div.pay', h('b', money(o.goods)), h('span', icon(o.sale ? 'circle-check' : 'lock'), o.sale ? t(`${money(o.sale ? o.goods : 0)} paid to the shop`, `${money(o.goods)} pagados a la tienda`) : o.ended_at ? t(`${money(o.returned)} returned to ${o.buyerName}`, `${money(o.returned)} devueltos a ${o.buyerName}`) : t('Set aside. Yours when they collect.', 'Apartado. Es tuyo cuando lo recojan.')), h('small', t(`For ${o.buyerName}`, `Para ${o.buyerName}`), o.tip ? t(` · ${money(o.tip)} tip for ${o.tipName}`, ` · ${money(o.tip)} de propina para ${o.tipName}`) : '')),
    o.agreement === 'submitted' ? h('p.note', icon('bell'), t(`You said they have it. They can answer until ${endAt(o.answerBy)}. After that an independent person decides.`, `Dijiste que ya lo tienen. Pueden responder hasta ${endAt(o.answerBy)}. Después decide una persona independiente.`)) : '',
    o.agreement === 'review' ? h('p.note', icon('scale'), h('span', t('An independent person is looking at this order.', 'Una persona independiente está revisando este pedido.')), link(t('Give your side', 'Dar tu versión'), 'deal/' + id)) : '',
    o.swap ? h('p.note', icon('clock'), h('span', t(`You suggested ${full(o.swap.to)}. Waiting for ${o.buyerName}.`, `Sugeriste ${full(o.swap.to)}. Esperando a ${o.buyerName}.`))) : '',
    next(d, o, 'primary wide') && !o.swap ? h('div.dock', next(d, o, 'primary wide'), o.state === 'accepted' && btn(t('Hand over now', 'Entregar ya'), () => hand(d, o))) : '',
    !o.ended_at ? steps([[t('Sent', 'Enviado'), o.placed_at], [t('Accepted', 'Aceptado'), o.accepted_at], [t('Ready', 'Listo'), o.ready_at], [t('Collected', 'Recogido')]], { placed: 0, accepted: 1, ready: 2 }[o.state]) : h('p', tag(...STATE()[o.state])),
    o.note ? h('p.note', icon('pencil'), h('b', o.note)) : '',
    section(t('What they ordered', 'Lo que pidieron'), lines(o.lines), live && !o.swap ? h('div.list', o.lines.map((l, i) => (l.left ? h('div.item', h('span', local(l)), btn(t('Not available', 'No disponible'), () => gone(l, i), { kind: 'small', 'aria-label': t(`${local(l)} is not available`, `${local(l)} no está disponible`) })) : ''))) : ''),
    o.why ? h('p.muted', t(`Your reason: ${o.why}`, `Tu motivo: ${o.why}`)) : '',
    o.sale ? link(t('Receipt and refunds', 'Recibo y devoluciones'), at(d, 'sales/' + id), { ic: 'receipt-text' }) : '',
    !o.ended_at && ['active', 'proposed'].includes(o.agreement) ? h('div.actions.menu', btn(t('Refuse it', 'Rechazar'), () => refuse(d, o), { ic: 'x', kind: 'danger' })) : ''
  );
}

/* ---------- menu, stock and discounts ---------- */
/** A choice is written the way people write menus: "Large +1.50", one on each line, with "/" for the other language. */
const choicesText = (o) => o.choices.map((c) => c.name + (c.es ? ' / ' + c.es : '') + (c.extra ? ' +' + (c.extra / 100).toFixed(2) : '')).join('\n');
const parseChoices = (text) =>
  text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = /^(.+?)(?:\s*\+\s*(\$?\d{1,4}(?:[.,]\d{1,2})?))?$/.exec(l);
    const [name, es] = m[1].split('/').map((x) => x.trim());
    return { name, ...(es && { es }), extra: cents(m[2] ?? '0') };
  });
function edit(d, i) {
  // The menu keeps English in one place and Spanish in the other. Whoever writes only one language fills only one.
  const es = state.lang === 'es';
  const [mine, theirs] = es && i?.other ? [i.other, { name: i.name, about: i.about }] : [i, i?.other];
  const groups = h('div.shop-groups');
  const group = (o) => {
    const el = h('fieldset.panel', h('legend', t('A choice', 'Una opción')), field('g-name', t('What is it?', '¿Cuál es?'), { value: o && say(o.name, o.es), maxlength: 40, placeholder: t('Size', 'Tamaño') }), field('g-pick', t('How many can they pick?', '¿Cuántas pueden elegir?'), { options: [['one', t('Exactly one', 'Solo una')], ['any', t('Any, or none', 'Las que quiera, o ninguna')]], value: o?.pick }), field('g-choices', t('One on each line', 'Una en cada línea'), { type: 'area', rows: 4, value: o && choicesText(o), placeholder: t('Small\nLarge +1.50', 'Chico\nGrande +1.50') }), btn(t('Remove this choice', 'Quitar esta opción'), () => el.remove(), { kind: 'small', ic: 'trash-2' }));
    el.dataset.es = o?.es ?? '';
    groups.append(el);
  };
  i?.options.forEach(group);
  const read = () =>
    [...groups.children].map((el) => {
      const v = (n) => el.querySelector(`[name=${n}]`).value.trim();
      return { name: v('g-name'), ...(el.dataset.es && { es: el.dataset.es }), pick: v('g-pick'), choices: parseChoices(v('g-choices')) };
    }).filter((g) => g.name && g.choices.length);
  return sheet(
    i ? t('Change this item', 'Cambiar este producto') : t('Add something you sell', 'Agrega algo que vendes'),
    (close) =>
      form(
        [
          field('name', t('Name', 'Nombre'), { value: mine?.name, required: true, maxlength: 80, placeholder: t('Cuban sandwich', 'Sándwich cubano') }),
          h('div.two', field('price', t('Price', 'Precio'), { type: 'money', value: i?.price, required: true }), field('tax', common(d.taxLabel), { type: 'money', value: i?.tax || undefined, hint: t('For one. You enter it. Nothing here calculates tax.', 'Por unidad. Lo escribes tú. Aquí no se calculan impuestos.') })),
          i ? '' : field('count', t('How many do you have?', '¿Cuántos tienes?'), { type: 'number', min: 0, hint: t('Leave it empty if you do not count this one.', 'Déjalo vacío si no llevas la cuenta.') }),
          field('about', t('What is in it', 'Qué lleva'), { type: 'area', rows: 2, value: mine?.about, maxlength: 400 }),
          h('details', { open: !!i?.options.length }, h('summary', t('Sizes, extras and other choices', 'Tamaños, extras y otras opciones')), groups, btn(t('Add a choice', 'Agregar una opción'), () => group(), { ic: 'plus', kind: 'small' })),
          h('details', { open: !!(i?.memberPrice || i?.adult || i?.other || i?.section) }, h('summary', t('More', 'Más')), field('section', t('Section of the menu', 'Sección del menú'), { value: i?.section, maxlength: 40, placeholder: t('Drinks', 'Bebidas') }), field('memberPrice', t('Member price', 'Precio de miembro'), { type: 'money', value: i?.memberPrice || undefined, hint: t('Lower than the normal price. Members join for free. There are no points.', 'Menor que el precio normal. Hacerse miembro es gratis. No hay puntos.') }), field('adult', t('Only for people 18 or older', 'Solo para mayores de 18 años'), { type: 'check', value: i?.adult }), field('oName', t('Name in Spanish', 'Nombre en inglés'), { value: theirs?.name, maxlength: 80 }), field('oAbout', t('What is in it, in Spanish', 'Qué lleva, en inglés'), { type: 'area', rows: 2, value: theirs?.about, maxlength: 400 })),
        ],
        i ? t('Save', 'Guardar') : t('Add it', 'Agregar'),
        async ({ oName, oAbout, 'g-name': _, 'g-pick': __, 'g-choices': ___, ...f }) => {
          void [_, __, ___];
          const me = { name: f.name, about: f.about ?? '' };
          const other = { name: oName, about: oAbout ?? '' };
          const [en, sp] = oName ? (es ? [other, me] : [me, other]) : [me, null];
          await run(d, 'shop.item', { ...f, ...en, ...(sp && { other: sp }), options: read(), ...(i && { item: i.id }) });
          close();
          toast(i ? t('Saved. Open orders keep the price they agreed to.', 'Guardado. Los pedidos abiertos conservan el precio acordado.') : t('Added to your menu.', 'Agregado a tu menú.'));
          refresh();
        }
      ),
    { wide: true }
  );
}
const count = (d, i) =>
  sheet(t(`Stock: ${say(i.name, i.other?.name)}`, `Existencias: ${say(i.name, i.other?.name)}`), (close) => [
    i.counted ? facts([[t('On the shelf', 'En el estante'), i.onHand], [t('Promised to open orders', 'Prometidos en pedidos abiertos'), i.reserved], [t('Left to sell', 'Quedan para vender'), i.left]]) : h('p.muted', t('You are not counting this one, so it never runs out by itself.', 'No llevas la cuenta de este, así que nunca se agota solo.')),
    form([field('count', t('Count them now', 'Cuéntalos ahora'), { type: 'number', min: 0, required: true, value: i.counted ? i.onHand : undefined }), field('why', t('Note', 'Nota'), { maxlength: 120, placeholder: t('New delivery', 'Llegó mercancía') })], t('Save the count', 'Guardar la cantidad'), async (f) => (await run(d, 'shop.stock', { item: i.id, ...f }), close(), refresh())),
    i.counted ? h('div.actions', btn(t('Stop counting this', 'Dejar de contarlo'), async () => (await run(d, 'shop.stock', { item: i.id, stop: true }), close(), refresh()), { kind: 'small' })) : '',
  ]);
const post = (d, i) =>
  sheet(t('Show it to people nearby', 'Mostrarlo cerca'), (close) => form([h('p', t(`${say(i.name, i.other?.name)} appears in Near you at ${money(i.price + i.tax)}. It leaves by itself when it runs out or time is up.`, `${say(i.name, i.other?.name)} aparece en Cerca a ${money(i.price + i.tax)}. Se quita solo cuando se agota o termina el tiempo.`)), field('hours', t('For how long', 'Por cuánto tiempo'), { options: [[2, t('2 hours', '2 horas')], [6, t('6 hours', '6 horas')], [24, t('1 day', '1 día')], [168, t('1 week', '1 semana')]], value: 6, 'data-int': 1 })], t('Show it', 'Mostrarlo'), async (f) => (await run(d, 'shop.post', { item: i.id, hours: f.hours }), close(), refresh())));
/** What someone picks here opens after this sheet has closed, never on top of it. */
async function itemSheet(d, i) {
  const name = say(i.name, i.other?.name);
  const go2 = (label, ic, fn, kind) => btn(label, fn, { ic, kind });
  const off = async () => {
    if (await confirm(t(`Take ${name} off the menu?`, `¿Quitar ${name} del menú?`), t('Open orders for it stay as they are.', 'Los pedidos abiertos no cambian.'), t('Take it off', 'Quitarlo'), { kind: 'danger' })) await run(d, 'shop.item_off', { item: i.id }), refresh();
  };
  const next = await sheet(name, (close) => [
    i.photo ? picture(i.id, name, 'big') : '',
    h('div.shop-stack', can(d, 'publish') && [go2(t('Change name, price or choices', 'Cambiar nombre, precio u opciones'), 'pencil', () => close(() => edit(d, i))), photoButton(i.id, d.id, i.photo ? t('Change the photo', 'Cambiar la foto') : t('Add a photo', 'Agregar foto'), close), i.posted ? go2(t('Stop showing it nearby', 'Dejar de mostrarlo cerca'), 'map-pin', async () => (await run(d, 'shop.unpost', { item: i.id }), close(), refresh())) : go2(t('Show it to people nearby', 'Mostrarlo cerca'), 'map-pin', () => close(() => post(d, i)))], can(d, 'inventory') && go2(t('Count the stock', 'Contar existencias'), 'boxes', () => close(() => count(d, i))), can(d, 'inventory', 'sell') && go2(i.sold ? t('It is back', 'Ya hay otra vez') : t('Mark sold out', 'Marcar agotado'), i.sold ? 'check' : 'x', async () => (await run(d, 'shop.sold_out', { item: i.id, out: !i.sold }), close(), refresh())), can(d, 'publish') && go2(t('Take it off the menu', 'Quitarlo del menú'), 'trash-2', () => close(off), 'danger')),
  ]);
  await next?.();
}
const discount = (d) =>
  sheet(t('New discount', 'Descuento nuevo'), (close) =>
    form(
      [
        field('name', t('What buyers see', 'Lo que ven quienes compran'), { required: true, maxlength: 40, placeholder: t('Happy hour', 'Hora feliz') }),
        h('div.two', field('kind', t('Kind', 'Tipo'), { options: [['percent', t('Percent off', 'Porcentaje')], ['amount', t('Money off', 'Monto')]] }), field('value', t('How much', 'Cuánto'), { required: true, inputmode: 'decimal', placeholder: '10', hint: t('10 means 10% or $10', '10 significa 10% o $10') })),
        field('min', t('Only for orders from', 'Solo en pedidos desde'), { type: 'money' }),
        field('endsAt', t('Ends', 'Termina'), { type: 'when', required: true, value: Date.now() + 4 * 3600000 }),
      ],
      t('Start it', 'Activar'),
      async ({ kind, value, ...f }) => {
        const n = Number(value.replace(',', '.'));
        if (!(n > 0)) throw Object.assign(new Error('Write a number like 10.'), { es: 'Escribe un número como 10.' });
        await run(d, 'shop.discount', { ...f, [kind]: kind === 'percent' ? Math.round(n) : Math.round(n * 100) });
        close();
        refresh();
      }
    )
  );
function menu(d) {
  const groups = Object.entries(Object.groupBy(d.items, (i) => i.section));
  const status = (i) => (i.sold ? tag(t('Sold out', 'Agotado'), 'warm') : i.counted ? tag(i.left ? t(`${i.left} left`, `quedan ${i.left}`) : t('None left', 'No quedan'), i.left ? (i.left <= 5 ? 'warm' : '') : 'warm') : i.posted ? tag(t('Shown nearby', 'Se muestra cerca'), 'good') : '');
  return page(
    t('Menu and stock', 'Menú y existencias'),
    back(d),
    can(d, 'publish') ? h('div.dock', btn(t('Add something you sell', 'Agrega algo que vendes'), () => edit(d), { ic: 'plus', kind: 'primary' })) : '',
    d.items.length ? groups.map(([name, list]) => section(common(name) || (groups.length > 1 ? t('More', 'Más') : ''), h('div.list', list.map((i) => h('button.item.shop-item', { type: 'button', onclick: () => itemSheet(d, i) }, i.photo ? picture(i.id, '') : '', h('span', h('b', say(i.name, i.other?.name)), h('small', money(i.price), i.tax ? ` + ${money(i.tax)} ${d.taxLabel}` : '', i.memberPrice ? ` · ${t('members', 'miembros')} ${money(i.memberPrice)}` : '', i.posted ? ' · ' + t('shown nearby', 'se muestra cerca') : '')), status(i)))))) : empty('utensils', t('Nothing here yet', 'Aún no hay nada'), t('A name and a price are enough to start.', 'Con un nombre y un precio basta para empezar.')),
    can(d, 'publish') ? section(t('Discounts', 'Descuentos'), d.discounts.length ? h('div.list', d.discounts.map((x) => h('div.item', icon('percent'), h('span', local(x), h('small', `${x.percent ? x.percent + '%' : money(x.amount)}${x.min ? t(` from ${money(x.min)}`, ` desde ${money(x.min)}`) : ''} · ${t('ends', 'termina')} ${when(x.ends_at)}`)), btn(t('End it', 'Terminar'), async () => (await run(d, 'shop.discount_end', { discount: x.id }), refresh()), { kind: 'small' })))) : h('p.muted', t('None running. Buyers see a discount as its own line before the total.', 'Ninguno activo. Quien compra ve el descuento en su propia línea antes del total.')), h('div.actions', btn(t('New discount', 'Descuento nuevo'), () => discount(d), { ic: 'percent', kind: 'small' }))) : '',
    d.members !== null && d.items.some((i) => i.memberPrice) ? h('p.muted', t(`${d.members} people get your member prices. You see the number, never the names.`, `${d.members} personas tienen tus precios de miembro. Ves el número, nunca los nombres.`)) : ''
  );
}

/* ---------- sales and refunds ---------- */
async function sales(d, { day: on }) {
  const s = await view('shop.sales', on ? { day: on } : {}, d.id);
  return page(
    t('Sales and refunds', 'Ventas y devoluciones'),
    back(d),
    s.asks.length ? section(t('People asking for money back', 'Piden una devolución'), h('div.list', s.asks.map((q) => h('a.item', { href: '#' + at(d, 'sales/' + q.sale) }, icon('undo-2'), h('span', `“${q.reason}”`, h('small', `${say(q.title, q.es)} · ${until(q.at)}`)), h('b.num', money(q.amount)))))) : '',
    section(day(s.day), can(d, 'staff', 'treasury') ? dayPick(d, 'sales', s) : '', s.sales.length ? h('div.list', s.sales.map((x) => h('a.item', { href: '#' + at(d, 'sales/' + x.id) }, icon('receipt-text'), h('span', x.buyerName, h('small', `${KIND()[x.kind]} · ${when(x.at)}`), x.returned ? h('small', t(`${money(x.returned)} returned`, `${money(x.returned)} devueltos`)) : ''), h('b.num', money(x.amount))))) : h('p.muted', t('No sales this day.', 'No hubo ventas ese día.')))
  );
}
const dayPick = (d, where, s) => {
  const move = (n) => new Date(Date.parse(s.day + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  return h('div.actions.shop-noprint', link(t('Day before', 'Día anterior'), at(d, `${where}?day=${move(-1)}`), { ic: 'arrow-left', kind: 'small' }), s.day < s.today ? link(t('Day after', 'Día siguiente'), at(d, `${where}?day=${move(1)}`), { kind: 'small' }) : '');
};
async function sale(d, id) {
  const r = await view('shop.receipt', { sale: id }, d.id);
  const open = r.asks.find((q) => q.state === 'open');
  const refund = (q) =>
    sheet(t('Return money', 'Devolver dinero'), (close) =>
      form(
        [
          h('p', t(`${money(r.left)} of this sale can still go back to ${r.buyerName}. The tip is not part of it, because it belongs to ${r.tipName ?? t('the person who got it', 'quien la recibió')}.`, `Aún se pueden devolver ${money(r.left)} de esta venta a ${r.buyerName}. ${r.tipName ? `La propina no entra, porque es de ${r.tipName}.` : ''}`)),
          r.limit ? h('p.note', icon('shield-check'), t(`Your limit for this one is ${money(r.limit.left)}. For more, ask someone who manages the money.`, `Tu límite para esta es ${money(r.limit.left)}. Para más, pide ayuda a quien maneja el dinero.`)) : '',
          field('amount', t('How much', 'Cuánto'), { type: 'money', required: true, value: q?.amount ?? r.left }),
          field('reason', t('Why', 'Por qué'), { required: true, maxlength: 200, value: q ? '' : undefined, hint: t('The buyer reads this.', 'Quien compró lo lee.') }),
        ],
        t('Return it now', 'Devolver ahora'),
        async (f) => (await run(d, 'shop.refund', { sale: id, before: r.returned, ...f, ...(q && { ask: q.id }) }), close(), toast(t('Returned.', 'Devuelto.')), refresh()),
        { kind: 'danger' }
      )
    );
  const no = (q) => askWhy(t('Say no to this refund?', '¿No aceptar esta devolución?'), t('Explain it to them', 'Explícaselo'), t('Send the answer', 'Enviar la respuesta'), (answer) => run(d, 'shop.refund_decline', { ask: q.id, answer }));
  return receiptPage(
    r,
    [
      facts([[t('Bought by', 'Compró'), r.buyerName], [t('Served by', 'Atendió'), r.personName]]),
      open ? h('div.panel', h('b', t(`${r.buyerName} asks for ${money(open.amount)} back`, `${r.buyerName} pide que le devuelvan ${money(open.amount)}`)), h('p', `“${open.reason}”`), h('div.actions', btn(t('Return money', 'Devolver dinero'), () => refund(open), { kind: 'primary' }), btn(t('Say no', 'Decir que no'), () => no(open)))) : r.left ? h('div.actions.shop-noprint', btn(t('Return money', 'Devolver dinero'), () => refund(), { ic: 'undo-2' })) : h('p.muted', t('All of this was returned.', 'Todo esto ya se devolvió.')),
      h('p.shop-back.shop-noprint', link(t('All sales', 'Todas las ventas'), at(d, 'sales'), { ic: 'arrow-left' })),
    ]
  );
}

/* ---------- shift and drawer ---------- */
const CASH = () => ({ sale: t('Cash sale', 'Venta en efectivo'), tip: t('Cash tip', 'Propina en efectivo'), in: t('Put cash in', 'Entró efectivo'), refund: t('Cash given back', 'Devolución en efectivo'), out: t('Took cash out', 'Salió efectivo') });
const variance = (n) => (n ? tag(n < 0 ? t(`${money(-n)} short`, `faltan ${money(-n)}`) : t(`${money(n)} over`, `sobran ${money(n)}`), 'bad') : tag(t('Exact', 'Exacto'), 'good'));
function shiftBox(x) {
  const c = x.cash;
  return h('div', h('dl.facts', [[t('Started with', 'Empezó con'), money(x.float)], [t('Cash in', 'Entró efectivo'), money(c.sale + c.tip + c.in)], [t('Cash out', 'Salió efectivo'), money(c.refund + c.out)], ...(x.state === 'open' ? [] : [[t('Expected in the drawer', 'Se esperaba en la caja'), money(x.expected)], [t('Counted', 'Se contó'), money(x.counted)]]), [t('Paid through the app', 'Pagado por la app'), `${money(x.sales.amount)} · ${x.sales.n}`], ...x.owed.map((o) => [t(`Cash tips owed to ${x.names[o.who]}`, `Propinas en efectivo de ${x.names[o.who]}`), money(o.amount)])].map(([k, v]) => h('div', h('dt', k), h('dd.num', v)))), x.reason ? h('p.muted', `“${x.reason}” ${x.closedBy ?? ''}`) : '', x.sign_note ? h('p.muted', t(`Signed by ${x.signedBy}: “${x.sign_note}”`, `Firmó ${x.signedBy}: «${x.sign_note}»`)) : '', x.alone ? h('p.muted', t('Nobody else here could sign this difference. It stays marked.', 'No había nadie más que pudiera firmar esta diferencia. Queda marcada.')) : '');
}
const close = (d, x) =>
  sheet(t(`Close ${x.name}’s shift`, `Cerrar el turno de ${x.name}`), (done) => {
    const why = h('div', { hidden: true }, field('reason', t('What happened?', '¿Qué pasó?'), { type: 'area', rows: 2 }));
    return form(
      [h('p', t('Count the cash first. Then you see what was expected.', 'Primero cuenta el efectivo. Después verás cuánto se esperaba.')), field('counted', t('Cash in the drawer', 'Efectivo en la caja'), { type: 'money', required: true }), why],
      t('Close the shift', 'Cerrar el turno'),
      async (f) => {
        const r = await run(d, 'shop.shift_close', { shift: x.id, ...f }).catch((e) => {
          if (e.code === 'VARIANCE') why.hidden = false;
          throw e;
        });
        done();
        toast(r.state === 'waiting' ? t('Closed. Someone else has to sign the difference.', 'Cerrado. Otra persona debe firmar la diferencia.') : t('Shift closed.', 'Turno cerrado.'));
        refresh();
      }
    );
  });
async function drawer(d) {
  const s = await view('shop.shifts', {}, d.id);
  const mine = s.shifts.find((x) => x.state === 'open' && x.person === s.me);
  const others = s.shifts.filter((x) => x !== mine && x.state === 'open');
  const waiting = s.shifts.filter((x) => x.state === 'waiting');
  const past = s.shifts.filter((x) => x.state === 'closed');
  // One open sheet is one entry in the drawer, even if it is pressed twice or sent late.
  const write = (kind) => sheet(CASH()[kind], (done, op = crypto.randomUUID()) => form([field('amount', t('Amount', 'Monto'), { type: 'money', required: true }), kind === 'tip' ? field('who', t('Whose tip is it?', '¿De quién es?'), { options: s.staff.map((p) => [p.id, p.name]), value: s.me }) : field('note', t('What for', 'Para qué'), { required: kind !== 'sale', maxlength: 120 })], t('Write it down', 'Anotar'), async (f) => (await run(d, 'shop.cash', { kind, ...f }, op), done(), refresh())));
  const sign = (x) => sheet(t('Sign the difference', 'Firmar la diferencia'), (done) => [shiftBox(x), form([field('note', t('What you checked', 'Qué revisaste'), { required: true, maxlength: 300 })], t('Sign', 'Firmar'), async (f) => (await run(d, 'shop.shift_sign', { shift: x.id, note: f.note }), done(), refresh()))]);
  return page(
    t('Shift and cash drawer', 'Turno y caja'),
    back(d),
    h('p.muted', t('Cash is what you write down here. The app never holds it and never says it moved.', 'El efectivo es lo que anotas aquí. La app nunca lo tiene ni dice que se movió.')),
    mine
      ? section(t(`Your shift, since ${when(mine.opened_at)}`, `Tu turno, desde ${when(mine.opened_at)}`), h('div.shop-stack.two', Object.keys(CASH()).map((k) => btn(CASH()[k], () => write(k)))), shiftBox(mine), s.cash.length ? h('details', h('summary', t(`Everything written down (${s.cash.length})`, `Todo lo anotado (${s.cash.length})`)), h('div.list', s.cash.map((c) => h('div.item', h('span', CASH()[c.kind], h('small', [c.note, when(c.at)].filter(Boolean).join(' · '))), h('b.num', (['refund', 'out'].includes(c.kind) ? '−' : '') + money(c.amount)))))) : '', h('div.dock', btn(t('Count and close', 'Contar y cerrar'), () => close(d, mine), { kind: 'primary wide', ic: 'banknote' })))
      : can(d, 'sell') ? form([field('float', t('Cash in the drawer to start', 'Efectivo para empezar'), { type: 'money', required: true, hint: t('Write 0 if you have none.', 'Escribe 0 si no tienes.') })], t('Open my shift', 'Abrir mi turno'), async (f) => (await run(d, 'shop.shift_open', { float: f.float }), (state.dirty = false), refresh())) : '',
    waiting.length ? section(t('Waiting for a second person', 'Esperan a una segunda persona'), h('p.muted', t(`Any difference over ${money(s.limit)} needs someone else to look at it.`, `Una diferencia mayor de ${money(s.limit)} necesita que otra persona la revise.`)), h('div.list', waiting.map((x) => h('div.item', h('span', x.name, h('small', when(x.closed_at))), variance(x.variance), s.all && ![x.person, x.closed_by].includes(s.me) ? btn(t('Look and sign', 'Revisar y firmar'), () => sign(x), { kind: 'primary small' }) : '')))) : '',
    others.length ? section(t('Other open shifts', 'Otros turnos abiertos'), h('div.list', others.map((x) => h('div.item', h('span', x.name, h('small', t(`since ${when(x.opened_at)}`, `desde ${when(x.opened_at)}`))), btn(t('Count and close', 'Contar y cerrar'), () => close(d, x), { kind: 'small' }))))) : '',
    past.length ? section(t('Closed', 'Cerrados'), h('div.list', past.map((x) => h('details', h('summary', h('span', `${x.name} · ${when(x.closed_at)}`), ' ', variance(x.variance)), shiftBox(x))))) : ''
  );
}

/* ---------- bills ---------- */
async function bills(d) {
  const { invoices } = await view('shop.invoices', {}, d.id);
  return page(
    t('Bills', 'Facturas'),
    back(d),
    can(d, 'sell') ? h('div.dock', link(t('Write a bill', 'Hacer una factura'), at(d, 'bills/new'), { ic: 'plus', kind: 'primary' })) : '',
    invoices.length ? h('div.list', invoices.map((v) => h('a.item', { href: '#' + at(d, 'bills/' + v.id) }, icon('file-text'), h('span', v.payerName, h('small', `${v.number} · ${v.title}`), h('small', v.state === 'open' ? t(`due ${when(v.due_at)}`, `vence ${when(v.due_at)}`) : '')), v.state === 'paid' ? tag(t('Paid', 'Pagada'), 'good') : v.state === 'void' ? tag(t('Withdrawn', 'Retirada')) : v.late ? tag(t(`${money(v.left)} past due`, `${money(v.left)} vencidos`), 'bad') : h('b.num', money(v.left))))) : empty('file-text', t('No bills yet', 'Aún no hay facturas'), t('For work or goods someone pays later, all at once or in parts.', 'Para trabajos o productos que se pagan después, completos o en partes.'))
  );
}
function newBill(d) {
  const rows = h('div.shop-groups');
  const row = () => rows.append(h('div.shop-billrow', field('l-name', t('What', 'Qué'), { maxlength: 80, required: !rows.children.length }), field('l-qty', t('How many', 'Cuántos'), { type: 'number', value: 1, min: 1 }), field('l-unit', t('Each', 'Cada uno'), { type: 'money', required: !rows.children.length })));
  row();
  return page(
    t('Write a bill', 'Hacer una factura'),
    h('p.shop-back', link(t('Bills', 'Facturas'), at(d, 'bills'), { ic: 'arrow-left' })),
    form(
      [
        field('to', t('Who pays', 'Quién paga'), { required: true, autocapitalize: 'none', placeholder: '@username' }),
        field('title', t('What it is for', 'Por qué concepto'), { required: true, maxlength: 80, placeholder: t('Catering, Saturday', 'Comida para el sábado') }),
        rows,
        btn(t('Add a line', 'Agregar línea'), row, { ic: 'plus', kind: 'small' }),
        h('div.two', field('tax', common(d.taxLabel), { type: 'money', hint: t('You enter it.', 'Lo escribes tú.') }), field('dueAt', t('Due', 'Vence'), { type: 'when', required: true, value: Date.now() + 14 * 86400000 })),
        h('details', h('summary', t('Discount and note', 'Descuento y nota')), h('div.two', field('offName', t('Name of the discount', 'Nombre del descuento'), { maxlength: 40 }), field('off', t('Money off', 'Monto'), { type: 'money' })), field('note', t('Note', 'Nota'), { type: 'area', maxlength: 500 })),
      ],
      t('Send the bill', 'Enviar la factura'),
      async (f, el) => {
        const lines = [...el.querySelectorAll('.shop-billrow')].map((r) => Object.fromEntries(['name', 'qty', 'unit'].map((k) => [k, r.querySelector(`[name=l-${k}]`).value.trim()]))).filter((l) => l.name);
        const each = lines.map((l) => ({ name: l.name, qty: Number(l.qty), unit: cents(l.unit) }));
        if (each.some((l) => !l.unit)) throw Object.assign(new Error('Write each price like 65 or 65.50.'), { es: 'Escribe cada precio como 65 o 65.50.' });
        const r = await run(d, 'shop.invoice', { to: f.to, title: f.title, dueAt: f.dueAt, tax: f.tax, note: f.note, ...(f.off && { off: { name: f.offName ?? t('Discount', 'Descuento'), amount: f.off } }), lines: each });
        state.dirty = false;
        toast(t(`Sent. ${money(r.total)} due ${endAt(f.dueAt)}.`, `Enviada. ${money(r.total)}, vence ${endAt(f.dueAt)}.`));
        go(at(d, 'bills/' + r.invoice));
      }
    )
  );
}
async function oneBill(d, id) {
  const v = await view('shop.invoice', { invoice: id }, d.id);
  const gone = () => askWhy(t('Withdraw this bill?', '¿Retirar esta factura?'), t('Why', 'Por qué'), t('Withdraw it', 'Retirarla'), (why) => run(d, 'shop.invoice_void', { invoice: id, why }), { hint: v.paid ? t(`${money(v.paid)} was already paid and stays paid. Return it from the receipt if you need to.`, `Ya se pagaron ${money(v.paid)} y siguen pagados. Devuélvelos desde el recibo si hace falta.`) : t('They no longer owe it.', 'Ya no la deberán.') });
  return billPage(v, [h('p.shop-back', link(t('Bills', 'Facturas'), at(d, 'bills'), { ic: 'arrow-left' })), v.state === 'open' && can(d, 'sell') ? h('div.actions', btn(t('Share the link', 'Compartir enlace'), () => share(v.title, url('bill/' + id)), { ic: 'share-2' }), btn(t('Withdraw it', 'Retirarla'), gone, { kind: 'danger' })) : '']);
}

/* ---------- people ---------- */
const ROLES = () => ({
  cashier: [t('Cashier', 'Caja'), t('Takes payments and orders. Returns money up to a limit. Cannot change prices, take money out or see other locations.', 'Cobra y atiende pedidos. Devuelve dinero hasta un límite. No cambia precios, no retira dinero ni ve otros locales.')],
  stock: [t('Stock', 'Inventario'), t('Counts and marks things sold out. Does not sell or see money.', 'Cuenta y marca agotados. No vende ni ve dinero.')],
  manager: [t('Manager', 'Encargado'), t('Runs the menu, the stock and the people. Cannot take money out.', 'Maneja el menú, las existencias y al personal. No retira dinero.')],
  partner: [t('Partner', 'Socio'), t('Can do everything here, including taking money out.', 'Puede hacer todo aquí, incluso retirar dinero.')],
});
function team(d) {
  const kinds = ROLES();
  const invite = (m) =>
    sheet(m ? m.name : t('Invite someone', 'Invitar a alguien'), (close) => {
      const now = m && Object.keys(kinds).find((k) => role(m.title) === kinds[k][0]);
      const about = h('p.muted', { 'aria-live': 'polite' }, kinds[now ?? 'cashier'][1]);
      return form(
        [
          m ? '' : field('who', t('Their username', 'Su usuario'), { required: true, autocapitalize: 'none', placeholder: '@username' }),
          field('role', t('What they do here', 'Qué hace aquí'), { options: Object.entries(kinds).map(([k, [n]]) => [k, n]), value: now ?? 'cashier', onchange: (e) => (about.textContent = kinds[e.target.value][1]) }),
          about,
          h('div.two', field('refundEach', t('Can return, each time', 'Puede devolver, cada vez'), { type: 'money', value: m ? (m.refund_each ?? 0) : 2000 }), field('refundDay', t('Can return, each day', 'Puede devolver, cada día'), { type: 'money', value: m ? (m.refund_day ?? 0) : 6000 })),
        ],
        m ? t('Save', 'Guardar') : t('Send the invitation', 'Enviar la invitación'),
        async (f) => (await run(d, 'shop.staff', { who: m?.person, ...f }), close(), toast(m ? t('Saved. It applies now.', 'Guardado. Se aplica ya.') : t('Invited. They have to say yes.', 'Invitación enviada. Debe aceptarla.')), refresh())
      );
    });
  const remove = async (m) => {
    if (!(await confirm(t(`Remove ${m.name}?`, `¿Quitar a ${m.name}?`), [t('Their access ends right now, even in the middle of a shift.', 'Su acceso termina ya, aunque esté en un turno.'), t('You can still count and close their drawer.', 'Aún podrás contar y cerrar su caja.')], t('Remove', 'Quitar'), { kind: 'danger' }))) return;
    await run(d, 'org.remove', { person: m.person });
    refresh();
  };
  const me = state.me.me.id;
  return page(
    t('People', 'Personal'),
    back(d),
    h('div.dock', btn(t('Invite someone', 'Invitar a alguien'), () => invite(), { ic: 'user-plus', kind: 'primary' })),
    h('div.list', d.staff.map((m) => h('div.item.shop-person', h('span', h('b', m.name), h('small', role(m.title), m.joined_at ? '' : ' · ' + t('has not answered yet', 'aún no responde'), m.tips ? ' · ' + t('gets tips', 'recibe propinas') : ''), m.scopes.includes('treasury') || !m.scopes.includes('sell') ? '' : h('small', t(`Returns up to ${money(m.refund_each ?? 0)} each, ${money(m.refund_day ?? 0)} a day`, `Devuelve hasta ${money(m.refund_each ?? 0)} cada vez, ${money(m.refund_day ?? 0)} al día`))), m.person !== me ? [btn(t('Change', 'Cambiar'), () => invite(m), { kind: 'small', 'aria-label': t(`Change ${m.name}`, `Cambiar a ${m.name}`) }), btn(t('Remove', 'Quitar'), () => remove(m), { kind: 'small', 'aria-label': t(`Remove ${m.name}`, `Quitar a ${m.name}`) })] : tag(t('You', 'Tú'))))),
    h('p.muted', t('Each location has its own people. Someone here cannot see your other locations.', 'Cada local tiene su propio personal. Quien trabaja aquí no puede ver tus otros locales.'))
  );
}

/* ---------- the day ---------- */
const times = (n) => (n === 1 ? t('1 sale', '1 venta') : t(`${n} sales`, `${n} ventas`));
async function report(d, { day: on }) {
  const r = await view('shop.day', on ? { day: on } : {}, d.id);
  const get = (k) => r.checks.find((c) => c.key === k).records;
  const ok = !r.difference && r.checks.every((c) => c.records === c.journal);
  const takeOut = () => sheet(t('Take money out', 'Retirar dinero'), (close, op = crypto.randomUUID()) => form([h('p', t(`The shop has ${money(d.money.available)}. It goes to your own balance.`, `La tienda tiene ${money(d.money.available)}. Pasa a tu propio saldo.`)), field('amount', t('How much', 'Cuánto'), { type: 'money', required: true }), field('note', t('Note', 'Nota'), { maxlength: 120 })], t('Move it to me', 'Pasarlo a mí'), async (f) => (await run(d, 'shop.take_out', f, op), close(), refresh())));
  const row = (label, n, cls = '') => h('div', { class: cls }, h('dt', label), h('dd.num', money(n)));
  return page(
    day(r.day),
    h('p.shop-back.shop-noprint', link(d.name, at(d), { ic: 'arrow-left' })),
    dayPick(d, 'day', r),
    h('dl.shop-bill', row(t('Money at the start', 'Dinero al empezar'), r.opening), row(t('Sales', 'Ventas'), get('sales')), row(t('Returned to buyers', 'Devuelto a compradores'), get('refunds')), row(t('Taken out', 'Retirado'), get('taken')), r.otherTotal || r.other.length ? row(t('Other movements', 'Otros movimientos'), r.otherTotal) : '', row(t('Money at the end', 'Dinero al terminar'), r.closing, 'sum')),
    h('p', { class: ok ? 'note' : 'note bad', role: 'status' }, icon(ok ? 'circle-check' : 'triangle-alert'), h('span', ok ? t('These records match the money record to the cent.', 'Estos registros coinciden al centavo con el registro del dinero.') : t(`These records are off by ${money(Math.abs(r.difference))}. Do not close the books. Ask for help.`, `Hay una diferencia de ${money(Math.abs(r.difference))}. No cierres las cuentas. Pide ayuda.`))),
    r.kinds.length ? section(t('Where it came from', 'De dónde vino'), h('dl.facts', r.kinds.map((k) => h('div', h('dt', KIND()[k.kind]), h('dd.num', `${money(k.amount)} · ${times(k.n)}`))))) : '',
    section(t('Inside those sales', 'Dentro de esas ventas'), facts([[t(`${common(r.tax.label)}, as you entered it`, `${common(r.tax.label)}, como lo escribiste`), money(r.tax.sold)], r.tax.returned ? [t(`${common(r.tax.label)} returned`, `${common(r.tax.label)} devuelto`), money(r.tax.returned)] : null, [t('Discounts given', 'Descuentos dados'), money(r.discounts)]])),
    r.tips.length ? section(t('Tips, not counted as sales', 'Propinas, no cuentan como ventas'), h('p.muted', t('They went straight to each person.', 'Fueron directo a cada persona.')), facts(r.tips.map((x) => [x.name, money(x.amount)]))) : '',
    r.people.length ? section(t('Who sold', 'Quién vendió'), facts(r.people.map((p) => [p.name, `${money(p.amount)} · ${times(p.n)}`]))) : '',
    r.shifts.length ? section(t('Drawers', 'Cajas'), h('div.list', r.shifts.map((x) => h('details', h('summary', h('span', x.name), ' ', x.state === 'open' ? tag(t('Open', 'Abierta'), 'warm') : variance(x.variance)), shiftBox(x))))) : '',
    r.open ? h('p.muted', t(`${money(r.open)} more is set aside in open orders. It is not yours yet, so it is not in this report.`, `Hay ${money(r.open)} más apartados en pedidos abiertos. Aún no son tuyos, así que no están en este reporte.`)) : '',
    h('div.actions.menu.shop-noprint', btn(t('Take money out', 'Retirar dinero'), takeOut, { ic: 'hand-coins' }), btn(t('Print', 'Imprimir'), () => print(), { ic: 'printer' }))
  );
}

/* ---------- hours and rules ---------- */
function settings(d) {
  const s = d.settings;
  const names = state.lang === 'es' ? ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'] : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const time = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const mark = (v) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
  const hours = h('div', { hidden: !s.hours.length }, names.map((n, i) => {
    const x = s.hours[i] ?? { open: 540, close: 1080, off: false };
    return h('fieldset.shop-hours', h('legend', n), h('label.check', h('input', { type: 'checkbox', checked: !x.off, 'data-day': 'on' }), h('span', t('Open', 'Abierto'))), h('input', { type: 'time', value: time(x.open), 'data-day': 'open', 'aria-label': t(`${n}, opens`, `${n}, abre`) }), h('input', { type: 'time', value: time(x.close), 'data-day': 'close', 'aria-label': t(`${n}, closes`, `${n}, cierra`) }));
  }));
  const fixed = field('fixed', t('I keep fixed hours', 'Tengo horario fijo'), { type: 'check', value: !!s.hours.length, onchange: (e) => (hours.hidden = !e.target.checked), hint: t('Off means you are open until you pause.', 'Si está apagado, abres hasta que pauses.') });
  const shut = async () => {
    if (!(await confirm(t('Close this shop for good?', '¿Cerrar esta tienda definitivamente?'), [t('It stops selling and cannot be opened again.', 'Deja de vender y no se puede volver a abrir.'), t('Records, refunds and your money stay reachable.', 'Los registros, las devoluciones y tu dinero siguen disponibles.')], t('Close it for good', 'Cerrarla'), { kind: 'danger' }))) return;
    await run(d, 'shop.close', {});
    go(at(d));
  };
  return page(
    t('Hours and rules', 'Horario y reglas'),
    back(d),
    form(
      [
        field('spot', t('Where people find you', 'Dónde te encuentran'), { required: true, value: s.spot, maxlength: 120 }),
        fixed,
        hours,
        h('div.two', field('acceptMin', t('Minutes to answer an order', 'Minutos para responder un pedido'), { type: 'number', min: 2, max: 240, value: s.acceptMin, required: true, hint: t('After that the buyer gets everything back.', 'Después, quien compra recupera todo.') }), field('holdMin', t('Minutes you hold a ready order', 'Minutos que guardas un pedido listo'), { type: 'number', min: 10, max: 1440, value: s.holdMin, required: true })),
        h('div.two', field('keepPct', t('Kept if not collected, %', 'Se retiene si no recogen, %'), { type: 'number', min: 0, max: 50, value: s.keepPct, required: true, hint: t('Only for a ready order. Buyers see the amount first.', 'Solo si el pedido está listo. Quien compra ve el monto antes.') }), field('minOrder', t('Smallest order', 'Pedido mínimo'), { type: 'money', value: s.minOrder || undefined })),
        h('div.two', field('taxLabel', t('Name of the tax', 'Nombre del impuesto'), { value: s.taxLabel, required: true, maxlength: 30 }), field('variance', t('Cash gap limit', 'Límite de diferencia'), { type: 'money', value: s.variance, required: true, hint: t('Over this, a second person must sign.', 'Si se pasa, debe firmar otra persona.') })),
      ],
      t('Save', 'Guardar'),
      async ({ fixed: on, ...f }) => {
        const week = on ? [...hours.children].map((el) => ({ open: mark(el.querySelector('[data-day=open]').value), close: mark(el.querySelector('[data-day=close]').value) || 1440, off: !el.querySelector('[data-day=on]').checked })) : [];
        await run(d, 'shop.settings', { ...f, minOrder: f.minOrder ?? 0, hours: week });
        state.dirty = false;
        toast(t('Saved. Orders already placed keep their old rules.', 'Guardado. Los pedidos ya hechos conservan sus reglas.'));
        refresh();
      }
    ),
    s.hours.length ? h('p.muted', t(`Now: ${hoursText(s.hours[new Date(d.now).getDay()])} today. Orders are answered in ${mins(s.acceptMin)}.`, `Ahora: hoy ${hoursText(s.hours[new Date(d.now).getDay()])}. Los pedidos se responden en ${mins(s.acceptMin)}.`)) : '',
    h('div.actions.menu', can(d, 'treasury') && link(t('Add another location', 'Agregar otro local'), `counter/new?from=${d.id}`, { ic: 'store', kind: '' }), can(d, 'treasury') && d.state === 'on' && btn(t('Close this shop for good', 'Cerrar definitivamente'), shut, { kind: 'danger' }))
  );
}

const PAGES = { orders: (d, q, x) => (x ? order(d, x) : orders(d, q)), till, menu, sales: (d, q, x) => (x ? sale(d, x) : sales(d, q)), drawer, bills: (d, q, x) => (x === 'new' ? newBill(d) : x ? oneBill(d, x) : bills(d)), team, day: report, settings };
async function counter({ id, more = [], ...query }) {
  if (!id) return yours();
  if (id === 'new') return setup(query);
  // The till keeps its code on screen without a connection. Everything else needs the server to answer.
  const d = await view('shop.desk', {}, id).catch((e) => {
    if (e.code === 'NETWORK' && more[0] === 'till' && more[1]) return null;
    throw e;
  });
  if (!d) return till({ id }, query, more[1]);
  return PAGES[more[0]] ? PAGES[more[0]](d, query, more[1]) : desk(d);
}
export const routes = { counter: { run: counter } };
