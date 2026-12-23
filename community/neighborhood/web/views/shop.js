import { go, h, icon, link, t, view } from '../kit.js';
import { dealExtras } from './deals.js';
import { opener, self } from './near.js';
import { routes as buy } from './shop/buy.js';
import { routes as counter } from './shop/sell.js';
import { lend, routes as trade, sell } from './shop/trade.js';

/** Shops, checkout, used goods and rentals. Everything a person sells or buys here ends in the same money rules. */
opener('it', (x) => 'shop/' + x.by);
opener('us', (x) => 'used/' + x.ref);
opener('rn', (x) => 'rent/' + x.ref);

/** A purchase has its own page with its own steps. The general deal page is kept for when someone independent decides. */
const HOME = {
  order: (a, mine) => (mine ? 'order/' + a.id : `counter/${a.performer}/orders/${a.id}`),
  checkout: (a, mine) => (mine ? 'receipt/' + a.id : `counter/${a.performer}/sales/${a.id}`),
  sale: (a) => a.source.startsWith('us_') && 'trade/' + a.id,
  rental: (a) => 'booking/' + a.source,
  deposit: (a) => 'booking/' + a.source,
};
dealExtras.push((a) => {
  const to = HOME[a.terms.kind]?.(a, a.payer === self());
  if (!to) return '';
  if (!['review', 'decided'].includes(a.state)) location.replace('#' + to);
  return h('p.note', icon('shopping-bag'), link(t('Open the purchase', 'Abrir la compra'), to));
});

export default {
  routes: { ...buy, ...counter, ...trade },
  create: [
    { group: 'trade', icon: 'store', en: 'Open a shop', es: 'Abrir una tienda', hint: ['A cart and one phone, or several locations with staff.', 'Un carrito y un teléfono, o varios locales con personal.'], open: async () => go((await view('shop.yours', {}, null).then((y) => y.shops.length + y.invited.length)) ? 'counter' : 'counter/new') },
    { group: 'trade', icon: 'shopping-bag', en: 'Order from a shop', es: 'Pedir en una tienda', hint: ['Order ahead and collect.', 'Pide antes y recoge.'], open: 'shops' },
    { group: 'trade', icon: 'keyboard', en: 'Pay with a code', es: 'Pagar con un código', hint: ['Six numbers from the seller’s screen.', 'Seis números de la pantalla de quien vende.'], open: 'pay-at' },
    { group: 'trade', icon: 'tag', en: 'Sell something you own', es: 'Vender algo tuyo', hint: ['The buyer looks first. Then you are paid.', 'Quien compra lo ve primero. Luego cobras.'], open: sell },
    { group: 'trade', icon: 'key-round', en: 'Rent something out', es: 'Alquilar algo tuyo', hint: ['With a calendar and a deposit held apart.', 'Con calendario y un depósito aparte.'], open: lend },
  ],
  you: [
    { icon: 'shopping-bag', en: 'Things you bought', es: 'Lo que compraste', to: 'bought', kind: 'bought' },
    { icon: 'store', en: 'Your shops', es: 'Tus tiendas', to: 'counter', kind: 'shop' },
    { icon: 'key-round', en: 'Rentals and things you sell', es: 'Alquileres y cosas en venta', to: 'things', kind: 'rent' },
  ],
};
