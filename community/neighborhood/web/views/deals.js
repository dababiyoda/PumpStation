import { act, btn, canon, confirm, empty, field, form, go, h, icon, link, money, page, photo, refresh, section, sha256, sheet, state, t, tag, toast, until, view, when, who, words } from '../kit.js';
import { lowData, self, termLines } from './near.js';

export const STATE = () => ({ proposed: [t('Waiting for a yes', 'Falta un sí'), 'warm'], active: [t('Under way', 'En curso'), 'good'], submitted: [t('Proof sent', 'Prueba enviada'), 'warm'], missed: [t('Marked not done', 'Marcado sin hacer'), 'bad'], review: [t('Independent review', 'Revisión independiente'), 'warm'], decided: [t('Decided', 'Decidido'), 'warm'], paid: [t('Paid', 'Pagado'), 'good'], cancelled: [t('Cancelled', 'Cancelado'), ''], declined: [t('Declined', 'Rechazado'), ''], lapsed: [t('Money returned', 'Dinero devuelto'), ''], refunded: [t('Returned', 'Devuelto'), ''] });
export const stateTag = (a) => {
  const [label, kind] = STATE()[a.state === 'closed' ? a.outcome : a.state] ?? [a.state, ''];
  return tag(label, kind);
};
const row = (a) => {
  const mine = a.role === 'payer';
  return h('a.item', { href: '#deal/' + a.id }, icon(mine ? 'arrow-up-right' : 'arrow-down-left'), h('span', a.title, h('small', [mine ? a.performerCard?.name : a.payerCard?.name, a.state === 'active' ? t('due ', 'vence ') + until(a.due_at) : a.deadline ? t('answer ', 'responder ') + until(a.deadline) : null].filter(Boolean).join(' · '))), a.amount ? h('b.num', money(a.amount, a.asset)) : '', stateTag(a));
};
async function list() {
  const [{ list: all }, mine] = await Promise.all([view('agreements'), view('my.offers')]);
  const need = all.filter((a) => (a.state === 'submitted' && a.role === 'payer') || a.state === 'decided' || a.state === 'missed' || a.state === 'proposed');
  const open = all.filter((a) => a.state !== 'closed' && !need.includes(a));
  const past = all.filter((a) => a.state === 'closed');
  const offers = mine.list.filter((o) => o.state !== 'closed');
  if (!all.length && !offers.length && !mine.applied.length) return page(t('Deals', 'Tratos'), empty('handshake', t('Your first one starts nearby', 'El primero empieza cerca'), t('Take a job, book someone, or make a deal with a person in front of you.', 'Toma un trabajo, reserva a alguien o haz un trato con la persona que tienes enfrente.'), link(t('See what is near', 'Ver qué hay cerca'), 'near', { kind: 'primary' }), link(t('Make a deal', 'Hacer un trato'), 'create')));
  const part = (name, xs) => (xs.length ? section(name, h('div.list', xs)) : '');
  return page(t('Deals', 'Tratos'), part(t('Waiting for you', 'Te toca a ti'), need.map(row)), part(t('Under way', 'En curso'), open.map(row)), part(t('Your posts', 'Tus publicaciones'), offers.map((o) => h('a.item', { href: '#offer/' + o.id }, icon('megaphone'), h('span', o.title, h('small', t(`${o.taken} of ${o.slots} taken`, `${o.taken} de ${o.slots} tomados`) + (o.waiting ? t(` · ${o.waiting} waiting for your answer`, ` · ${o.waiting} esperan tu respuesta`) : ''))), h('b.num', money(o.amount, o.asset))))), part(t('Applied', 'Postulaciones'), mine.applied.map((p) => h('a.item', { href: '#offer/' + p.offer }, icon('hourglass'), h('span', p.title), tag(p.state === 'standby' ? t('On standby', 'En espera') : t('Waiting', 'Esperando'))))), part(t('Finished', 'Terminados'), past.map(row)));
}

/** Slots other modules fill: a receipt, a message thread, a crew editor, a tip, a safety report. */
export const dealExtras = [];
export async function proofSheet(a, { statement } = {}) {
  let pic = null;
  const shot = h('img.shot', { hidden: true, alt: t('Your photo', 'Tu foto') });
  const file = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: async (e) => {
    if (!e.target.files[0]) return;
    pic = await photo(e.target.files[0]).catch((x) => toast(x.message, 'bad'));
    if (pic) (shot.src = pic.url), (shot.hidden = false);
  } });
  return sheet(statement ? t('Add to the record', 'Agregar al registro') : t('Show it is done', 'Demuestra que terminaste'), (close) =>
    form([h('p', statement ? t('Everyone in this deal and the reviewer will see it.', 'Lo verán las partes y quien revise.') : [t('What counts: ', 'Lo que cuenta: '), h('b', words(a.terms).doneWhen)]), field('note', t('In your words', 'Con tus palabras'), { type: 'area', required: a.terms.evidence !== 'photo' }), shot, file, btn(t('Add a photo', 'Agregar foto'), () => file.click(), { ic: 'camera' }), h('p.muted', t('Location and camera data are removed. Avoid faces, addresses and documents.', 'Se quitan la ubicación y los datos de la cámara. Evita rostros, direcciones y documentos.'))], t('Send', 'Enviar'), async (f) => {
      const blob = pic && (await act('evidence.photo', { agreement: a.id, mime: pic.mime, data: pic.data })).blob;
      const r = statement ? await act('agreement.state', { agreement: a.id, note: f.note, ...(blob && { blob }) }) : await act('agreement.submit', { agreement: a.id, note: f.note ?? '', ...(blob && { blob }) });
      close(r);
      toast(statement ? t('Added.', 'Agregado.') : t(`Sent. They have until ${when(r.reviewBefore)} to answer.`, `Enviado. Tienen hasta ${when(r.reviewBefore)} para responder.`));
      refresh();
    })
  );
}
const evidenceItem = (e) => {
  const img = h('div');
  const load = () => view('photo', { blob: e.blob }).then((p) => img.replaceChildren(h('img.shot', { src: `data:${p.mime};base64,${p.data}`, alt: t('Photo evidence', 'Foto de prueba') })), () => {});
  if (e.blob) lowData() ? img.append(btn(t('Show the photo', 'Ver la foto'), load, { ic: 'image', kind: 'small' })) : load();
  return h('li', h('small', `${e.byName} · ${when(e.at)}`, e.late ? ' · ' + t('late', 'tarde') : ''), h('p', { class: e.kind }, e.kind === 'fix' ? t('Asked for a fix: ', 'Pidió un arreglo: ') : '', e.text), img);
};
/** Accept only the terms this phone hashed itself. If the server's digest differs, nothing is signed. */
export async function acceptTerms(a, terms, digest, { fund } = {}) {
  if ((await sha256('ps.terms.v1\n' + canon(terms))) !== digest) throw Object.assign(new Error('The terms shown do not match what you would be accepting. Nothing was agreed.'), { es: 'Los términos mostrados no coinciden con lo que aceptarías. No se acordó nada.' });
  const paying = terms.payer === self() && terms.funding === 'reserved';
  const yes = await confirm(t('Agree to this?', '¿Aceptar esto?'), [paying && fund ? t(`${money(terms.amount, terms.asset)} leaves your available money and is set aside now.`, `${money(terms.amount, terms.asset)} salen de tu dinero disponible y se apartan ahora.`) : terms.funding === 'unfunded' ? t('No money is set aside. This is a promise, not a guarantee.', 'No hay dinero apartado. Es una promesa, no una garantía.') : terms.funding === 'none' ? t('No money is part of this.', 'Esto no incluye dinero.') : t('You accept these exact terms. Any change needs your yes again.', 'Aceptas estos términos exactos. Cualquier cambio requiere tu sí otra vez.'), t(`Done when: ${words(terms).doneWhen}`, `Termina cuando: ${words(terms).doneWhen}`)], paying && fund ? t('Agree and set aside', 'Aceptar y apartar') : t('I agree', 'Acepto'));
  if (!yes) return false;
  const r = await act('agreement.accept', { agreement: a.id, digest, ...(paying && fund && { fund: true }) });
  toast(r.active ? t('Everyone agreed. It has started.', 'Todos aceptaron. Ya empezó.') : r.waiting === 'funds' ? t('Accepted. Now set aside the extra money.', 'Aceptado. Ahora aparta el dinero adicional.') : t('You agreed. Waiting for the other side.', 'Aceptaste. Falta la otra parte.'));
  refresh();
  return true;
}
/** Edit terms: a message changes nothing, this does, and only after everyone agrees. */
export const termsForm = (terms, submit, send, { amount = true } = {}) =>
  form([field('title', t('What is it?', '¿Qué es?'), { value: terms.title, required: true, maxlength: 100 }), field('scope', t('Details', 'Detalles'), { type: 'area', value: terms.scope, required: true }), field('doneWhen', t('Done when', 'Termina cuando'), { type: 'area', rows: 2, value: terms.doneWhen, required: true }), amount && terms.funding !== 'none' ? field('amount', t('Amount', 'Monto'), { type: 'money', value: terms.amount, required: true }) : '', field('dueAt', t('Finish by', 'Terminar antes de'), { type: 'when', value: terms.dueAt, required: true })], submit, async (f) => {
    const { v, payer, performer, payees, sponsor, other, ...base } = terms;
    void [v, payer, performer, payees, sponsor];
    const same = f.title === terms.title && f.scope === terms.scope && f.doneWhen === terms.doneWhen;
    if (base.startAt && base.startAt >= f.dueAt) delete base.startAt;
    if (base.cancelFreeUntil && base.cancelFreeUntil > f.dueAt) delete base.cancelFreeUntil;
    await send({ ...base, ...f, ...(same && other && { other }) });
  });

async function deal({ id }) {
  const a = await view('agreement', { agreement: id });
  const me = self();
  const tm = words(a.terms);
  const payer = a.role === 'payer';
  const performer = a.performer === me;
  const agreed = (n) => a.consents.filter((c) => c.n === n).map((c) => c.who);
  const waitingFor = (n, terms) => [...new Set([terms.payer, terms.performer, ...terms.payees.map((p) => p.who)])].filter((w) => w && !agreed(n).includes(w));
  const yes = (n) => agreed(n).includes(me);
  const latest = a.evidence.filter((e) => e.kind === 'proof').at(-1);
  const c = a.cases.at(-1);
  const can = (s) => a.steps.includes(s);
  const share = a.terms.payees.length > 1 && a.terms.payees.find((p) => p.who === me);
  const reason = (title, label, send, more = []) => sheet(title, (close) => form([...more, field('reason', t('What happened?', '¿Qué pasó?'), { type: 'area', required: true, minlength: 10 })], label, async (f) => (await send(f), close(), refresh())));
  const approve = async () => {
    const pays = a.terms.funding === 'reserved';
    if (await confirm(pays ? t(`Pay ${money(a.held, a.asset)}?`, `¿Pagar ${money(a.held, a.asset)}?`) : t('Mark it done?', '¿Marcar como hecho?'), pays ? [t(`${money(a.held, a.asset)} goes to ${a.terms.payees.map((p) => a.names[p.who]).join(', ')} now. This cannot be undone.`, `${money(a.held, a.asset)} van ahora a ${a.terms.payees.map((p) => a.names[p.who]).join(', ')}. No se puede deshacer.`)] : t('Both of you get a receipt.', 'Ambos reciben un recibo.'), pays ? t('Approve and pay', 'Aprobar y pagar') : t('Yes, done', 'Sí, hecho'))) {
      await act('agreement.approve', { agreement: id, evidence: latest.id }).catch((e) => (refresh(), Promise.reject(e)));
      toast(t('Approved.', 'Aprobado.'));
      refresh();
    }
  };
  const place = async () => {
    const { place: p } = await act('work.place', { agreement: id });
    await sheet(t('Where to go', 'A dónde ir'), [h('p.lead', p.address || t('No exact address was given. Ask before you travel.', 'No se dio una dirección exacta. Pregunta antes de ir.')), p.note && h('p', p.note), p.contact && h('p', p.contact), h('p.muted', t('The other side can see that you looked.', 'La otra parte puede ver que lo miraste.'))]);
  };
  const amend = () => sheet(t('Propose a change', 'Proponer un cambio'), (close) => [h('p.muted', t('The current terms keep applying until everyone says yes.', 'Los términos actuales siguen vigentes hasta que todos acepten.')), termsForm(a.terms, t('Send the change', 'Enviar el cambio'), async (terms) => (await act(a.state === 'proposed' ? 'agreement.revise' : 'agreement.amend', { agreement: id, base: a.digest, terms }), close(), refresh()))]);
  const actions = [];
  if (a.state === 'proposed') {
    if (!yes(a.version)) actions.push(btn(payer && a.terms.funding === 'reserved' ? t('Agree and set aside the money', 'Aceptar y apartar el dinero') : t('I agree', 'Acepto'), () => acceptTerms(a, a.terms, a.digest, { fund: true }), { kind: 'primary wide' }));
    else if (payer && a.terms.funding === 'reserved' && a.held < a.amount) actions.push(btn(t(`Set aside ${money(a.amount, a.asset)}`, `Apartar ${money(a.amount, a.asset)}`), async () => (await act('agreement.fund', { agreement: id, digest: a.digest }), refresh()), { kind: 'primary wide' }));
    actions.push(btn(t('Change something', 'Cambiar algo'), amend), btn(t('No thanks', 'No, gracias'), async () => (await act('agreement.decline', { agreement: id }), refresh())));
  }
  if (['active', 'missed'].includes(a.state) && performer) actions.push(btn(t('It is done', 'Ya terminé'), () => proofSheet(a), { kind: 'primary wide', ic: 'check' }));
  if (a.state === 'submitted' && payer) actions.push(btn(a.terms.funding === 'reserved' ? t(`Approve and pay ${money(a.held, a.asset)}`, `Aprobar y pagar ${money(a.held, a.asset)}`) : t('Confirm it is done', 'Confirmar que se hizo'), approve, { kind: 'primary wide' }), a.fixes < 2 ? btn(t('Ask for a fix', 'Pedir un arreglo'), () => sheet(t('What needs fixing?', '¿Qué hay que arreglar?'), (close) => form([field('what', t('Be specific', 'Sé específico'), { type: 'area', required: true }), field('hours', t('Extra hours', 'Horas adicionales'), { type: 'number', value: 24, min: 1, max: 168 })], t('Ask', 'Pedir'), async (f) => (await act('agreement.fix', { agreement: id, ...f }), close(), refresh())))) : '');
  if (a.state === 'submitted' && performer) actions.push(btn(t('Add more proof', 'Agregar más prueba'), () => proofSheet(a)));
  if (a.state === 'active' && payer && a.now >= a.due_at) actions.push(btn(t('It was not done', 'No se hizo'), async () => (await act('agreement.missed', { agreement: id }), refresh())));
  if (a.state === 'missed' && !payer) actions.push(btn(t('I object', 'No estoy de acuerdo'), () => reason(t('Tell a reviewer what happened', 'Cuéntale a quien revisa'), t('Ask for review', 'Pedir revisión'), (f) => act('agreement.contest', { agreement: id, reason: f.reason }))));
  if (['review'].includes(a.state)) actions.push(btn(t('Add what they should know', 'Agregar lo que deba saber'), () => proofSheet(a, { statement: true })));
  if (a.state === 'decided' && !a.accepted.includes(me)) actions.push(btn(t('Accept the decision', 'Aceptar la decisión'), async () => (await act('agreement.settle', { agreement: id, round: a.round }), refresh()), { kind: 'primary' }), a.round < 2 ? btn(t('Appeal to someone else', 'Apelar ante otra persona'), () => reason(t('Why should someone else look?', '¿Por qué debe verlo otra persona?'), t('Appeal', 'Apelar'), (f) => act('agreement.appeal', { agreement: id, reason: f.reason }))) : '');
  const menu = [
    a.source.startsWith('of_') && ['active', 'submitted'].includes(a.state) && !payer && btn(t('Exact place', 'Lugar exacto'), place, { ic: 'map-pin' }),
    can('agreement.amend') && !a.amendment && btn(t('Propose a change', 'Proponer un cambio'), amend, { ic: 'pencil' }),
    can('agreement.dispute') && btn(t('Something is wrong', 'Algo está mal'), () => reason(t('Ask an independent person', 'Pedir ayuda independiente'), t('Send for review', 'Enviar a revisión'), (f) => act('agreement.dispute', { agreement: id, reason: f.reason, ...(f.undisputed && { undisputed: f.undisputed }) }), payer && a.held ? [field('undisputed', t('Pay this part now (optional)', 'Pagar esta parte ahora (opcional)'), { type: 'money', hint: t('Anything you agree is owed. Only the rest is held.', 'Lo que reconoces que debes. Solo se retiene el resto.') })] : []), { ic: 'scale' }),
    share && ['active', 'submitted'].includes(a.state) && btn(t('My share is wrong', 'Mi parte está mal'), () => reason(t('Hold only your share', 'Retener solo tu parte'), t('Ask for review', 'Pedir revisión'), (f) => act('agreement.contest_share', { agreement: id, reason: f.reason })), { ic: 'users' }),
    can('agreement.cancel') && (payer || performer) && btn(performer ? t('Step away', 'Retirarme') : t('Cancel', 'Cancelar'), async () => {
      const free = performer || !a.terms.lateCancelPay || (a.terms.cancelFreeUntil && Date.now() < a.terms.cancelFreeUntil) || a.terms.funding !== 'reserved';
      if (await confirm(performer ? t('Step away from this?', '¿Retirarte?') : t('Cancel this?', '¿Cancelar?'), free ? t('Nothing is charged.', 'No se cobra nada.') : t(`${money(a.terms.lateCancelPay, a.asset)} is still paid, as you both agreed. The rest comes back to you.`, `Igual se pagan ${money(a.terms.lateCancelPay, a.asset)}, como acordaron. El resto vuelve a ti.`), performer ? t('Step away', 'Retirarme') : t('Cancel it', 'Cancelar'), { kind: 'danger' })) (await act('agreement.cancel', { agreement: id }), refresh());
    }, { ic: 'x' }),
  ].filter(Boolean);
  const next = { proposed: waitingFor(a.version, a.terms).includes(me) ? t('Read it, then say yes, change it or decline.', 'Léelo y acepta, cambia o rechaza.') : t(`Waiting for ${waitingFor(a.version, a.terms).map((w) => a.names[w]).join(', ') || t('the money', 'el dinero')}.`, `Falta ${waitingFor(a.version, a.terms).map((w) => a.names[w]).join(', ') || 'el dinero'}.`), active: performer ? t(`Finish ${until(a.due_at)}, then show it is done.`, `Termina ${until(a.due_at)} y demuestra que lo hiciste.`) : t(`${a.names[a.performer]} finishes ${until(a.due_at)}.`, `${a.names[a.performer]} termina ${until(a.due_at)}.`), submitted: payer ? t(`Answer ${until(a.deadline)}. If you do not, an independent person decides.`, `Responde ${until(a.deadline)}. Si no, decide una persona independiente.`) : t(`${a.names[a.payer]} answers ${until(a.deadline)}. Silence never takes your pay.`, `${a.names[a.payer]} responde ${until(a.deadline)}. El silencio nunca te quita el pago.`), missed: t(`Objections close ${until(a.deadline)}. The money is still set aside.`, `Se puede objetar hasta ${until(a.deadline)}. El dinero sigue apartado.`), review: c?.reviewer ? t(`A reviewer who knows neither of you is reading it. Decision ${until(a.deadline)}.`, `Una persona que no los conoce lo está revisando. Decisión ${until(a.deadline)}.`) : t('Finding a reviewer who knows neither of you. The money stays set aside.', 'Buscamos a alguien que no conozca a ninguno. El dinero sigue apartado.'), decided: t(`Appeals close ${until(a.deadline)}.`, `Se puede apelar hasta ${until(a.deadline)}.`), closed: a.outcome === 'paid' ? t('Finished. Both of you have a receipt.', 'Terminado. Ambos tienen recibo.') : t('This is over.', 'Esto terminó.') }[a.state];
  const cards = Object.fromEntries(a.parties.map((p) => [p.who, p.card]));
  return page(
    tm.title,
    h('div.pay', stateTag(a), a.amount ? h('b', money(a.amount, a.asset)) : h('b', t('No money', 'Sin dinero')), h('span', a.held ? [icon('lock'), t(`${money(a.held, a.asset)} set aside`, `${money(a.held, a.asset)} apartados`)] : a.terms.funding === 'unfunded' ? [icon('triangle-alert'), t('Not funded. A promise only.', 'Sin fondos. Solo una promesa.')] : ''), h('small', next)),
    h('div.dock', actions),
    a.amendment ? section(t('A change is waiting', 'Hay un cambio pendiente'), h('div.panel', h('p', t(`${a.names[a.amendment.by]} proposed new terms. The current ones apply until everyone agrees.`, `${a.names[a.amendment.by]} propuso nuevos términos. Los actuales aplican hasta que todos acepten.`)), diff(a.terms, a.amendment.terms), h('div.actions', !yes(a.amendment.n) ? btn(t('Accept the change', 'Aceptar el cambio'), () => acceptTerms(a, a.amendment.terms, a.amendment.digest), { kind: 'primary' }) : payer && a.amendment.terms.amount > a.held && a.terms.funding === 'reserved' ? btn(t(`Set aside ${money(a.amendment.terms.amount - a.held, a.asset)} more`, `Apartar ${money(a.amendment.terms.amount - a.held, a.asset)} más`), async () => (await act('agreement.fund', { agreement: id, digest: a.amendment.digest }), refresh()), { kind: 'primary' }) : tag(t('You accepted', 'Aceptaste'), 'good'), btn(t('Decline', 'Rechazar'), async () => (await act('agreement.decline', { agreement: id }), refresh()))))) : '',
    c?.awards ? section(t('The decision', 'La decisión'), h('div.panel', h('p', c.explanation), h('dl.facts', c.awards.map((w) => h('div', h('dt', a.names[w.who]), h('dd', money(w.amount, a.asset)))), h('div', h('dt', t(`Back to ${a.names[a.payer]}`, `Vuelve a ${a.names[a.payer]}`)), h('dd', money(c.held - c.awards.reduce((x, w) => x + w.amount, 0), a.asset)))))) : '',
    section(t('People', 'Personas'), h('div.list', a.parties.filter((p) => p.role !== 'watcher').map((p) => h('div.item', who(cards[p.who], `${{ payer: t('Pays', 'Paga'), performer: t('Does it', 'Lo hace'), payee: t('Gets a share', 'Recibe una parte'), sponsor: t('Backs it', 'Respalda') }[p.role]}${p.who === me ? ' · ' + t('you', 'tú') : ''}`), agreed(a.version).includes(p.who) ? tag(t('Agreed', 'Aceptó'), 'good', 'check') : tag(t('Not yet', 'Aún no')))))),
    section(t('What was agreed', 'Lo acordado'), tm.translated ? h('p.note', icon('languages'), t('You are reading a translation. The original wording decides.', 'Lees una traducción. Vale el texto original.')) : '', h('p.body', tm.scope), termLines({ ...a.terms, doneWhen: tm.doneWhen }, a.names), h('details', h('summary', t('Exact record', 'Registro exacto')), h('p.mono', a.digest), h('p.muted', t(`Version ${a.version}. This fingerprint is computed on your phone from the terms above.`, `Versión ${a.version}. Tu teléfono calcula esta huella a partir de los términos.`)))),
    a.evidence.length ? section(t('Proof and statements', 'Pruebas y declaraciones'), h('ul.evidence', a.evidence.map(evidenceItem))) : '',
    a.obligations.length ? section(t('Money moved', 'Dinero movido'), h('div.list', a.obligations.map((o) => h('div.item', icon(o.kind === 'pay' ? 'circle-check' : 'undo-2'), h('span', o.kind === 'pay' ? t(`Paid to ${a.names[o.payee]}`, `Pagado a ${a.names[o.payee]}`) : t(`Returned to ${a.names[o.payee]}`, `Devuelto a ${a.names[o.payee]}`), h('small', o.state === 'settled' ? when(o.settled_at) : t('On its way', 'En camino'))), h('b.num', money(o.amount, o.asset)))))) : '',
    ...(await Promise.all(dealExtras.map((f) => f(a, { me, cards })))),
    menu.length ? h('div.actions.menu', menu) : ''
  );
}
const diff = (was, now) => h('dl.facts', ['title', 'scope', 'doneWhen', 'amount', 'dueAt'].filter((k) => canon(was[k] ?? null) !== canon(now[k] ?? null)).map((k) => h('div', h('dt', { title: t('What', 'Qué'), scope: t('Details', 'Detalles'), doneWhen: t('Done when', 'Termina cuando'), amount: t('Amount', 'Monto'), dueAt: t('Finish by', 'Terminar antes de') }[k]), h('dd', h('s', show(k, was[k], was)), ' ', h('b', show(k, now[k], now))))));
const show = (k, v, x) => (k === 'amount' ? money(v, x.asset) : k === 'dueAt' ? when(v) : v);
void go;
void state;
export default { routes: { deals: { run: list }, deal: { run: deal } } };
