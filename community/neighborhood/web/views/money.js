import { act, btn, empty, field, form, h, icon, money, page, refresh, section, sheet, t, toast, view, when } from '../kit.js';

/** Other modules add buttons (send, request, split, charge) and panels (transfers, funds). */
export const moneyActions = [];
export const moneyPanels = [];
async function purse() {
  const m = await view('money');
  const assets = Object.keys(m.balances);
  if (!assets.includes('USD')) m.balances.USD = { available: 0, savings: 0, hold: 0 };
  const add = () => sheet(t('Add test money', 'Agregar dinero de prueba'), (close) => form([h('p', t('This is practice money. It is not a real deposit, it cannot be withdrawn, and it never counts as something you earned.', 'Es dinero de práctica. No es un depósito real, no se puede retirar y nunca cuenta como ganancia.')), field('amount', t('Amount', 'Monto'), { type: 'money', value: 24000, required: true })], t('Add', 'Agregar'), async (f) => (await act('money.test_deposit', f), close(), refresh())));
  const save = (dir) => sheet(dir === 'in' ? t('Set some aside for yourself', 'Ahorra una parte') : t('Use your savings', 'Usar tus ahorros'), (close) => form([field('amount', t('Amount', 'Monto'), { type: 'money', required: true })], dir === 'in' ? t('Save', 'Ahorrar') : t('Move back', 'Regresar'), async (f) => (await act('money.save', { ...f, direction: dir }), close(), refresh())));
  const usd = m.balances.USD;
  const earned = m.earned.find((e) => e.asset === 'USD');
  return page(
    t('Money', 'Dinero'),
    h('div.purse', h('p', t('Yours to use now', 'Disponible ahora')), h('b', money(usd.available)), h('p.test', t('Practice money. Nothing here touches a bank.', 'Dinero de práctica. Nada aquí toca un banco.')), h('dl', h('div', h('dt', t('Savings', 'Ahorros')), h('dd', money(usd.savings))), h('div', h('dt', t('Set aside for deals', 'Apartado en tratos')), h('dd', money(usd.hold))), h('div', h('dt', t('Earned here', 'Ganado aquí')), h('dd', money(earned?.n ?? 0))))),
    h('div.actions', ...moneyActions.map((f) => f(m)), usd.available ? btn(t('Save', 'Ahorrar'), () => save('in'), { ic: 'piggy-bank' }) : '', usd.savings ? btn(t('Use savings', 'Usar ahorros'), () => save('out')) : '', btn(t('Add test money', 'Agregar dinero de prueba'), add, { ic: 'plus' })),
    assets.filter((a) => a !== 'USD').map((a) => h('p.note', icon('coins'), t(`Also ${money(m.balances[a].available, a)} available.`, `También ${money(m.balances[a].available, a)} disponibles.`))),
    ...(await Promise.all(moneyPanels.map((f) => f(m)))),
    m.holds.length ? section(t('What your set-aside money is for', 'Para qué está apartado tu dinero'), h('div.list', m.holds.map((x) => h(x.ref.startsWith('ag_') || x.ref.startsWith('of_') ? 'a.item' : 'div.item', { href: x.ref.startsWith('ag_') ? '#deal/' + x.ref : x.ref.startsWith('of_') ? '#offer/' + x.ref : null }, icon('lock'), h('span', x.title), h('b.num', money(x.balance, x.asset)))))) : '',
    section(t('What happened', 'Movimientos'), m.lines.length ? h('div.list', m.lines.map((l) => h('div.item', icon(l.amount > 0 ? 'arrow-down-left' : 'arrow-up-right'), h('span', l.title ?? t(l.en, l.es), h('small', [l.title && t(l.en, l.es), l.bucket === 'savings' && t('savings', 'ahorros'), when(l.at)].filter(Boolean).join(' · '))), h('b.num', { class: l.amount > 0 ? 'in' : '' }, (l.amount > 0 ? '+' : '−') + money(Math.abs(l.amount), l.asset))))) : empty('receipt-text', t('No money has moved yet', 'Aún no se ha movido dinero')))
  );
}
void toast;
export default { routes: { money: { run: purse } } };
