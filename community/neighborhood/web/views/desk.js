import { act, btn, empty, field, form, h, icon, money, page, refresh, section, sheet, state, t, tag, toast, until, view, when } from '../kit.js';
import { termLines } from './near.js';

/** Operator panels come from the operations module. This page only appears for accounts the local console named. */
export const deskPanels = [];
async function desk() {
  const { roles } = state.me;
  const parts = [];
  if (roles.includes('reviewer')) {
    const { list } = await view('cases', {}, null);
    parts.push(section(t('Cases', 'Casos'), list.length ? h('div.list', list.map((c) => h('div.item', icon('scale'), h('span', t(`${money(c.held, c.asset)} held · round ${c.round}`, `${money(c.held, c.asset)} retenidos · ronda ${c.round}`), h('small', `${c.reason} · ${t('open since ', 'abierto ')}${until(c.opened_at)}`)), c.conflict ? tag(t('You have a connection', 'Tienes relación'), 'bad') : c.mine ? btn(t('Open', 'Abrir'), () => hear(c.agreement), { kind: 'small primary' }) : btn(t('Take it', 'Tomarlo'), async () => (await act('case.take', { agreement: c.agreement }, { as: null }), hear(c.agreement)), { kind: 'small' })))) : empty('scale', t('No cases waiting', 'No hay casos pendientes'))));
  }
  for (const p of deskPanels) parts.push(await p(roles));
  return page(t('Desk', 'Mesa'), ...parts);
}
async function hear(id) {
  const a = await view('agreement', { agreement: id }, null);
  const photos = a.evidence.map((e) => {
    const box = h('div');
    if (e.blob) view('photo', { blob: e.blob }, null).then((p) => box.append(h('img.shot', { src: `data:${p.mime};base64,${p.data}`, alt: '' })), () => {});
    return h('li', h('small', `${e.byName} · ${when(e.at)}${e.late ? ' · ' + t('late', 'tarde') : ''}`), h('p', e.text), box);
  });
  const before = a.cases.filter((c) => c.awards);
  await sheet(a.terms.title, (close) => [
    h('p.note', icon('eye'), t('Both sides can see that you opened this. Judge only the agreed terms and what is recorded.', 'Ambas partes ven que lo abriste. Juzga solo lo acordado y lo registrado.')),
    termLines(a.terms, a.names, null),
    h('h3', t('Record', 'Registro')),
    h('ul.evidence', photos),
    before.length ? [h('h3', t('Earlier decision', 'Decisión anterior')), before.map((c) => h('p', c.explanation))] : '',
    form(
      [...a.terms.payees.map((p) => field('w_' + p.who, t(`To ${a.names[p.who]}`, `Para ${a.names[p.who]}`), { type: 'money', value: 0, required: true, hint: t(`Agreed share ${money(p.amount, a.asset)}. ${money(a.held, a.asset)} is held in total; the rest returns to ${a.names[a.payer]}.`, `Parte acordada ${money(p.amount, a.asset)}. Hay ${money(a.held, a.asset)} retenidos; el resto vuelve a ${a.names[a.payer]}.`) })), field('explanation', t('Why, in words both of them will read', 'Por qué, en palabras que ambos leerán'), { type: 'area', rows: 4, required: true, minlength: 20 })],
      t('Decide', 'Decidir'),
      async (f) => {
        await act('case.decide', { agreement: id, awards: a.terms.payees.map((p) => ({ who: p.who, amount: f['w_' + p.who] ?? 0 })), explanation: f.explanation }, { as: null });
        close();
        toast(t('Decided. They can appeal for 72 hours.', 'Decidido. Pueden apelar durante 72 horas.'));
        refresh();
      },
      { more: btn(t('Pass it on', 'Pasar el caso'), async () => (await act('case.pass', { agreement: id, why: 'passed on' }, { as: null }), close(), refresh())) }
    ),
  ], { wide: true });
}
export default { routes: { desk: { run: desk } } };
