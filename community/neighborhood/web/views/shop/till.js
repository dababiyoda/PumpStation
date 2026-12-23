import { act, btn, confirm, empty, field, form, go, h, icon, link, money, page, refresh, section, state, t, tag, toast, until, view, when } from '../../kit.js';
import { bill, choose, common, lines, local, qr, qty, say, share, tab, url } from './bits.js';

/**
 * The seller's side of paying at the counter. There is no card reader: this page stands in for one and says so.
 * QR, link, tag and typed code all open the same request, and none of them can pay. Only the buyer's own button can.
 */
const at = (d, more) => `counter/${d.id}/till${more ? '/' + more : ''}`;
/** The link and the six numbers are shown once by the server, so this phone keeps them until the request ends. */
const kept = {
  get: (id) => JSON.parse(sessionStorage['till.' + id] ?? 'null'),
  set: (id, x) => (sessionStorage['till.' + id] = JSON.stringify(x)),
  drop: (id) => sessionStorage.removeItem('till.' + id),
};
const STATE = () => ({ open: [t('Waiting', 'Esperando'), 'warm'], paid: [t('Paid', 'Pagado'), 'good'], cancelled: [t('Taken back', 'Retirado'), ''], expired: [t('Ran out of time', 'Venció'), ''] });

export async function till(d, query, id) {
  if (id) return waiting(d, id);
  const { charges } = await view('shop.charges', {}, d.id);
  const sellable = d.items.filter((i) => i.open);
  const mode = ['items', 'open'].includes(query.by) && (query.by === 'open' || sellable.length) ? query.by : 'amount';
  const by = (m, label) => tab(label, at(d) + (m === 'amount' ? '' : '?by=' + m), mode === m);
  const cart = [];
  const chosen = h('div', { 'aria-live': 'polite' });
  const draw = () => {
    const total = cart.reduce((a, l) => a + l.qty * l.each, 0);
    chosen.replaceChildren(...cart.map((l) => {
      const n = qty(l.qty, 0);
      n.node.addEventListener('change', () => ((l.qty = n.get()), l.qty || cart.splice(cart.indexOf(l), 1), draw()));
      return h('div.item', h('span', l.name, l.picks && h('small', l.picks), h('small', money(l.each))), n.node);
    }), total ? h('p.total', t(`${money(total)} before member prices and discounts`, `${money(total)} antes de precios de miembro y descuentos`)) : '');
  };
  const pick = (i) =>
    h('button.start.shop-pick', { type: 'button', onclick: async () => {
      const x = i.options.length ? await choose(i, t('Add it', 'Agregar')) : { qty: 1, options: [] };
      if (!x) return;
      const of = x.options.map((o) => i.options[Number(o.split('.')[0])].choices[Number(o.split('.')[1])]);
      const same = cart.find((l) => l.item === i.id && String(l.options) === String(x.options));
      if (same) same.qty = Math.min(99, same.qty + x.qty);
      else cart.push({ item: i.id, ...x, name: say(i.name, i.other?.name), picks: of.map(local).join(', '), each: i.price + i.tax + of.reduce((a, c) => a + c.extra, 0) });
      state.dirty = true;
      draw();
    } }, h('b', say(i.name, i.other?.name)), h('small', money(i.price + i.tax), i.left ? ' · ' + t(`${i.left} left`, `quedan ${i.left}`) : ''));
  const ask = form(
    [
      mode === 'amount' ? h('div.shop-amount', field('amount', t('Amount', 'Monto'), { type: 'money', required: true, enterkeyhint: 'next' })) : mode === 'items' ? [h('div.starts.shop-picks', sellable.map(pick)), chosen] : h('p', t('The buyer types the amount, for example for a donation jar or a price you agreed out loud.', 'Quien paga escribe el monto, por ejemplo para una alcancía o un precio acordado de palabra.')),
      field('reason', t('What it is for', 'Por qué concepto'), { required: true, maxlength: 80, value: mode === 'items' ? t('At the counter', 'En el mostrador') : undefined, placeholder: t('2 tacos', '2 tacos'), hint: t('The buyer reads this before paying.', 'Quien paga lo lee antes de pagar.') }),
      field('tips', t('Let them add a tip', 'Permitir propina'), { type: 'check', value: true, hint: t('It starts at none. It goes to the person they choose, never into sales.', 'Empieza sin propina. Va a la persona que elijan, nunca a las ventas.') }),
      h(
        'details',
        h('summary', t('Tax, discount, one person, time limit', 'Impuesto, descuento, una persona, tiempo')),
        mode === 'amount' ? h('div.two', field('tax', common(d.taxLabel), { type: 'money', hint: t('Shown as its own line, added to the amount. You enter it.', 'Se muestra aparte y se suma al monto. Lo escribes tú.') }), field('off', t('Discount', 'Descuento'), { type: 'money' }), field('offName', t('Name of the discount', 'Nombre del descuento'), { maxlength: 40 })) : '',
        field('to', t('Only this person can pay it', 'Solo esta persona puede pagarlo'), { autocapitalize: 'none', placeholder: '@username', hint: t('Leave it empty and the first person who confirms pays it.', 'Si lo dejas vacío, lo paga la primera persona que confirme.') }),
        field('minutes', t('Good for', 'Sirve por'), { options: [2, 5, 10, 30, 60].map((m) => [m, t(`${m} minutes`, `${m} minutos`)]), value: 10, 'data-int': 1 })
      ),
    ],
    mode === 'amount' ? t('Show the code', 'Mostrar el código') : t('Show the code to pay', 'Mostrar el código para pagar'),
    async ({ off, offName, ...f }) => {
      if (mode === 'items' && !cart.length) throw Object.assign(new Error('Choose at least one item.'), { es: 'Elige al menos un producto.' });
      const input = { ...f, ...(off && { off: { name: offName ?? t('Discount', 'Descuento'), amount: off } }), ...(mode === 'items' && { lines: cart.map(({ item, qty, options }) => ({ item, qty, options })) }) };
      const r = await act('shop.charge', input, { as: d.id });
      kept.set(r.charge, { key: r.key, code: r.code, until: r.until, reason: f.reason, amount: f.amount ? f.amount + (f.tax ?? 0) - (off ?? 0) : null });
      state.dirty = false;
      go(at(d, r.charge));
    },
    { kind: 'primary wide' }
  );
  return page(
    t('Take a payment', 'Cobrar'),
    h('p.shop-back', link(d.name, `counter/${d.id}`, { ic: 'arrow-left' })),
    h('div.chips', by('amount', t('Amount', 'Monto')), sellable.length ? by('items', t('Items', 'Productos')) : '', by('open', t('They type it', 'Lo escribe quien paga'))),
    ask,
    d.shift ? '' : h('div', h('p.muted', t('Your shift is not open. You can still charge, but it will not be counted in a drawer.', 'Tu turno no está abierto. Puedes cobrar, pero no se contará en una caja.')), link(t('Open my shift', 'Abrir mi turno'), `counter/${d.id}/drawer`)),
    charges.length ? section(t('Your last ones', 'Tus últimos cobros'), h('div.list', charges.map((c) => h('a.item', { href: c.sale ? `#counter/${d.id}/sales/${c.sale}` : '#' + at(d, c.id) }, h('span', c.reason, h('small', when(c.at))), c.paid ? h('b.num', money(c.paid)) : '', tag(...STATE()[c.state]))))) : ''
  );
}

/** What this phone can really do with a tag. It is asked, never assumed. */
function nfc(link) {
  const out = h('p.muted', { role: 'status' });
  if (!('NDEFReader' in window)) return h('p.muted', icon('nfc'), ' ', t('Checked: this phone and browser cannot use tap tags from a web page. The QR, the link and the six numbers do exactly the same thing.', 'Comprobado: este teléfono y navegador no pueden usar etiquetas de toque desde una página. El QR, el enlace y los seis números hacen exactamente lo mismo.'));
  return h('div', btn(t('Put it on a tap tag', 'Grabar en una etiqueta'), async () => {
    out.textContent = t('Hold the tag to the back of this phone.', 'Acerca la etiqueta a la parte de atrás del teléfono.');
    try {
      await new window.NDEFReader().write({ records: [{ recordType: 'url', data: link }] }, { signal: AbortSignal.timeout(20000) });
      out.textContent = t('The tag opens this one request until it runs out. It cannot pay by itself.', 'La etiqueta abre solo esta solicitud hasta que venza. No puede pagar por sí sola.');
    } catch {
      out.textContent = t('The tag did not work. Use the QR or the six numbers.', 'La etiqueta no funcionó. Usa el QR o los seis números.');
    }
  }, { ic: 'nfc' }), out);
}
const wake = (at) => {
  const mark = h('span', { hidden: true });
  setTimeout(() => mark.isConnected && refresh(), Math.max(500, Math.min(at - Date.now() + 500, 3600000)));
  return mark;
};
async function waiting(d, id) {
  const mine = kept.get(id);
  const c = await view('shop.charge', { charge: id }, d.id).catch((e) => {
    if (e.code === 'NETWORK' && mine) return { offline: true, state: 'open', reason: mine.reason, until: mine.until };
    throw e;
  });
  const again = h('div.dock', link(t('Next customer', 'Siguiente cliente'), at(d), { kind: 'primary wide' }));
  const simulated = h('p.muted.shop-sim', icon('smartphone-nfc'), ' ', t('Simulated terminal. No card reader or bank is connected. Practice money.', 'Terminal simulada. No hay lector de tarjetas ni banco conectado. Dinero de práctica.'));
  if (c.state !== 'open') {
    kept.drop(id);
    const paid = c.state === 'paid';
    return page(
      paid ? t('Paid', 'Pagado') : STATE()[c.state][0],
      paid ? h('div.pay.shop-paid', { role: 'status' }, icon('circle-check'), h('b', money(c.paid)), h('span', t(`From ${c.paidBy}`, `De ${c.paidBy}`)), h('small', c.reason), c.tip ? h('small', t(`${money(c.tip)} of it is a tip and is not a sale.`, `${money(c.tip)} es propina y no cuenta como venta.`)) : '') : empty('clock', t('Nobody was charged', 'No se cobró a nadie'), c.reason),
      again,
      paid ? link(t('Receipt and refunds', 'Recibo y devoluciones'), `counter/${d.id}/sales/${c.sale}`, { ic: 'receipt-text' }) : '',
      simulated
    );
  }
  const total = c.bill?.total ?? mine?.amount;
  const address = mine && url('pay-at?k=' + mine.key);
  const stop = async () => {
    if (!(await confirm(t('Take this back?', '¿Retirar este cobro?'), t('The code stops working. Nobody is charged.', 'El código deja de servir. No se cobra a nadie.'), t('Take it back', 'Retirarlo')))) return;
    await act('shop.charge_cancel', { charge: id }, { as: d.id }).catch((e) => toast(say(e.message, e.es), 'bad'));
    refresh();
  };
  return page(
    total ? money(total) : t('They type the amount', 'Quien paga escribe el monto'),
    h('p.by', h('span', c.reason), c.named ? tag(t(`Only ${c.named}`, `Solo ${c.named}`), '', 'user-round') : ''),
    c.offline
      ? h('p.note.bad', { role: 'alert' }, icon('wifi-off'), h('span', t('You are offline, so this phone cannot know if it was paid. Treat it as not paid.', 'Sin conexión, este teléfono no puede saber si se pagó. Considéralo no pagado.')), btn(t('Check again', 'Revisar otra vez'), refresh, { kind: 'small' }))
      : h('p.note', { role: 'status' }, icon('clock'), h('span', t('Not paid yet. This page changes by itself when it is.', 'Aún no está pagado. Esta página cambia sola cuando se pague.'), h('br'), t(`The code stops working ${until(c.until)}.`, `El código deja de servir ${until(c.until)}.`))),
    mine
      ? [
          h('div.shop-code', qr(address, t('QR code that opens this payment', 'Código QR que abre este cobro')), h('div', h('p.muted', t('Or type these numbers in Pay with a code', 'O escribe estos números en Pagar con un código')), h('p.shop-digits', { 'aria-label': mine.code.split('').join(' ') }, mine.code.slice(0, 3), h('i'), mine.code.slice(3)))),
          h('div.actions', btn(t('Share the link', 'Compartir enlace'), () => share(c.reason, address), { ic: 'share-2' })),
          nfc(address),
        ]
      : h('p.note', t('The code was shown on the phone that made it and is not kept anywhere else. Take this one back and make a new one here.', 'El código se mostró en el teléfono que lo creó y no se guarda en otro lugar. Retira este y crea uno nuevo aquí.')),
    c.bill && (c.bill.lines.length > 1 || c.bill.lines[0].item || c.bill.tax || c.bill.discounts.length) ? section(t('What it comes to', 'Lo que suma'), c.bill.lines[0].item ? lines(c.bill.lines) : '', bill(c.bill)) : '',
    c.offline ? '' : h('div.actions.menu', btn(t('Take it back', 'Retirarlo'), stop, { ic: 'x' })),
    simulated,
    wake(c.until)
  );
}
