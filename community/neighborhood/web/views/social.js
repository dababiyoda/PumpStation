import { EVIDENCE } from '/shared.mjs';
import { PLACES, act, avatar, btn, confirm, empty, facts, far, field, form, go, h, icon, link, message, money, page, refresh, section, sheet, state, t, tag, toast, until, view, when, who } from '../kit.js';
import { dealExtras, termsForm } from './deals.js';
import { deskPanels } from './desk.js';
import { ICON, KIND, REACH, TOGETHER, TRADE, WORK, card, micro, offerExtras, offerTop, onTellMe, postLink, self } from './near.js';
import { cards, chatActions, profileActions, profileParts } from './slots.js';

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const WRITTEN = () => ({ en: t('Written in English', 'Escrito en inglés'), es: t('Written in Spanish', 'Escrito en español') });
/** Words someone wrote, marked with their language so a screen reader pronounces them and a reader knows why. */
const said = (text, lang, cls = '') => [h('p.body', { lang, class: cls }, text), lang && lang !== state.lang && WRITTEN()[lang] ? h('small.social-lang', icon('languages'), WRITTEN()[lang]) : ''];
const row = (ic, label, sub, ...end) => h('div.item', icon(ic), h('span', label, sub ? h('small', sub) : ''), ...end);
const month = (at) => new Intl.DateTimeFormat(state.lang, { month: 'long', year: 'numeric' }).format(at);
const person = (c) => 'person/' + c.handle;
const warnings = (list) => list.map((w) => h('p.note.social-warn', icon('triangle-alert'), h('span', t(w.en, w.es))));

/* ---------- report and block: the same two actions everywhere ---------- */
const REASONS = () => ({
  scam: t('It looks like a scam', 'Parece una estafa'),
  'pay-first': t('It asks me to pay first', 'Me pide pagar primero'),
  outside: t('It wants payment outside the app', 'Quiere que pague por fuera de la app'),
  unsafe: t('The work or the place is not safe', 'El trabajo o el lugar no es seguro'),
  exclude: t('It leaves people out for who they are', 'Excluye a personas por ser quienes son'),
  harassment: t('Insults, threats or insisting', 'Insultos, amenazas o insistencia'),
  fake: t('It is not real, or not theirs', 'No es real o no es suyo'),
  spam: t('The same thing again and again', 'Lo mismo una y otra vez'),
  other: t('Something else', 'Otra cosa'),
});
const report = (subject, title, { block } = {}) =>
  sheet(title, (close) =>
    form(
      [
        h('p', t('A person reads it, usually within two days. Reports are never counted as votes, and nobody is told who sent one.', 'Lo lee una persona, normalmente en dos días. Los reportes no se cuentan como votos y nadie sabe quién los envió.')),
        field('reason', t('What is wrong?', '¿Qué pasa?'), { options: Object.entries(REASONS()) }),
        field('note', t('What should they know? (optional)', '¿Qué debe saber? (opcional)'), { type: 'area', maxlength: 1000 }),
        block ? field('block', t(`Also block ${block}`, `También bloquear a ${block}`), { type: 'check' }) : '',
      ],
      t('Send to a person', 'Enviar a una persona'),
      async (f) => {
        const r = await act('safety.report', { subject, ...f });
        close();
        toast(r.again ? t('You already reported this. It is waiting for a person.', 'Ya lo habías reportado. Está esperando a una persona.') : t(`Sent. A person looks before ${when(r.lookBefore)}.`, `Enviado. Una persona lo revisa antes de ${when(r.lookBefore)}.`));
        refresh();
      }
    )
  );
/** A small button beside someone's words. */
const flag = (id, title, text, by) => (state.me?.signedIn ? h('button.social-flag', { type: 'button', onclick: () => report(id, title, { block: by?.name }), 'aria-label': `${title}: “${text.slice(0, 40)}”` }, icon('flag')) : '');
async function block(c) {
  const yes = await confirm(
    t(`Block ${c.name}?`, `¿Bloquear a ${c.name}?`),
    [
      t('They cannot write to you, take your posts or invite you. You will not see each other’s posts.', 'No podrá escribirte, tomar tus publicaciones ni invitarte. No verán las publicaciones del otro.'),
      t('They are not told.', 'No se le avisa.'),
      t('A deal you already have goes on as agreed, with its messages, proof and payment.', 'Un trato que ya tengan sigue como se acordó, con sus mensajes, pruebas y pago.'),
    ],
    t('Block', 'Bloquear'),
    { kind: 'danger' }
  );
  if (!yes) return;
  const { deals } = await act('person.block', { who: c.id });
  toast(t('Blocked. They were not told.', 'Bloqueo activado. No se le avisó.'));
  if (deals.length) await sheet(t('Still open between you', 'Aún pendiente entre ustedes'), [h('p', t('Nothing here changed. Finish them, or decline what has not started.', 'Aquí no cambió nada. Termínalos o rechaza lo que no ha empezado.')), h('div.list', deals.map((d) => h('a.item', { href: '#deal/' + d.id }, icon('handshake'), h('span', d.title, h('small', d.state === 'proposed' ? t('Waiting for a yes', 'Falta un sí') : t('Under way', 'En curso'))), icon('chevron-right'))))]);
  refresh();
}
const unblock = async (c) => (await act('person.unblock', { who: c.id }), toast(t('Unblocked.', 'Bloqueo quitado.')), refresh());

/* ---------- conversations ---------- */
let voice;
/** One region that outlives every redraw, so a new message is read aloud once and nothing else is. */
function announce(text) {
  voice ??= document.body.appendChild(h('div.social-voice', { 'aria-live': 'polite' }));
  voice.textContent = text;
}
const drafts = {
  key: (id) => `draft.${self()}.${id}`,
  get: (id) => sessionStorage.getItem(drafts.key(id)) ?? '',
  set: (id, text) => (text ? sessionStorage.setItem(drafts.key(id), text) : sessionStorage.removeItem(drafts.key(id))),
};
async function chats() {
  const c = await view('chats');
  const line = (x) => h('a.item.social-chat', { href: '#chat/' + x.card.handle, class: x.unread ? 'new' : '' }, avatar(x.card), h('span', h('b', x.card.name), h('small', x.last.mine ? t('You: ', 'Tú: ') : '', (state.lang === 'es' && x.last.es) || x.last.text || t('Not shown', 'No se muestra'))), h('span.social-when', h('small', until(x.last.at, c.now)), x.unread ? tag(t(`${x.unread} new`, `${x.unread} ${x.unread === 1 ? 'nuevo' : 'nuevos'}`), 'hot') : x.blocked ? tag(t('Blocked', 'Bloqueado')) : x.state === 'request' ? tag(t('Waiting', 'En espera')) : ''));
  return page(
    t('Messages', 'Mensajes'),
    c.requests.length ? section(t('New people who wrote to you', 'Personas nuevas que te escribieron'), h('p.muted', t('Open one to read it. They are not told that you read it.', 'Abre uno para leerlo. Nadie les avisa que lo leíste.')), h('div.list', c.requests.map(line))) : '',
    c.list.length ? h('div.list', c.list.map(line)) : c.requests.length ? '' : empty('message-circle', t('No messages yet', 'Aún no hay mensajes'), t('Open a post or a person and choose Message. Deals are never changed by a message.', 'Abre una publicación o a una persona y elige Mensaje. Un mensaje nunca cambia un trato.'), link(t('Look near you', 'Mirar cerca'), 'near')),
    c.setAside ? h('p.muted', t(`${c.setAside} set aside. They were not told.`, `${c.setAside} apartados. No se les avisó.`)) : '',
    h('p.foot', link(t('Who can write to you', 'Quién puede escribirte'), 'safety', { ic: 'shield' }))
  );
}
let open = null;
/** The conversation on screen is updated in place: typing, focus and the reading position are never lost. */
async function chat({ id, about }) {
  const key = [self(), id, state.lang].join();
  const c = await view('chat', { with: id });
  if (open?.key !== key || !open.node.isConnected) open = conversation(key, c, about);
  open.update(c);
  return open.node;
}
function conversation(key, first, about) {
  const shown = new Map();
  const waiting = [];
  let c = first;
  let seen = 0;
  const top = h('div.social-top');
  const list = h('ol.social-lines', { 'aria-label': t('Messages', 'Mensajes') });
  const box = h('textarea', { rows: 2, 'aria-label': t(`Message to ${first.card.name}`, `Mensaje para ${first.card.name}`), value: drafts.get(first.card.id), oninput: () => drafts.set(first.card.id, box.value), onkeydown: (e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && send.click() });
  const topic = h('select', { 'aria-label': t('What it is about', 'De qué se trata') });
  const hint = h('p.muted');
  const say = async () => {
    const text = box.value.trim();
    if (!text) return box.focus();
    const sent = () => ((box.value = ''), drafts.set(first.card.id, ''), box.focus());
    try {
      const r = await act('chat.say', { to: c.card.id, text, ...(topic.value && { about: topic.value }) });
      if (r.waiting) toast(t('Sent. You can write again when they answer.', 'Enviado. Puedes volver a escribir cuando responda.'));
    } catch (e) {
      // Without a code it is already stored on this phone and will go once. Keeping the words would send them twice.
      if (e.code) throw e;
      waiting.push({ text, el: list.appendChild(h('li.mine', h('div.social-line', h('p.body', text)), h('small', icon('clock'), ' ', t('Waiting for a signal', 'Esperando señal')))) });
      toast(message(e), 'bad');
      return sent();
    }
    sent();
    refresh();
  };
  const send = btn(t('Send', 'Enviar'), say, { kind: 'primary', ic: 'send' });
  const start = h('button.x', { type: 'button', 'aria-label': t('Start something together', 'Empezar algo juntos'), onclick: () => together(c.card) }, icon('plus'));
  const composer = h('div.social-say', hint, topic, h('div', start, box, send));
  const older = btn(t('Earlier messages', 'Mensajes anteriores'), async () => {
    const past = await view('chat', { with: first.card.id, before: Math.min(...shown.keys()) });
    const y = document.documentElement.scrollHeight - scrollY;
    list.prepend(...past.messages.map(place));
    scrollTo(0, document.documentElement.scrollHeight - y);
    older.hidden = !past.more;
  }, { kind: 'small' });
  const place = (m) => {
    const el = bubble(m, c);
    shown.set(m.seq, { el, sig: JSON.stringify(m) });
    return el;
  };
  older.hidden = !first.more;
  const node = h('div.page.social-page', top, older, list, composer);
  return {
    key,
    node,
    update(next) {
      const before = c;
      c = next;
      const low = innerHeight + scrollY >= document.documentElement.scrollHeight - 160;
      const fresh = [];
      for (const m of c.messages) {
        const was = shown.get(m.seq);
        if (was?.sig === JSON.stringify(m)) continue;
        const el = place(m);
        const mine = m.mine ? waiting.findIndex((x) => x.text === m.text) : -1;
        if (mine >= 0) waiting.splice(mine, 1)[0].el.remove();
        if (was) was.el.replaceWith(el);
        else {
          list.append(el);
          fresh.push(m);
        }
      }
      if (before !== c && fresh.some((m) => !m.mine)) announce(fresh.filter((m) => !m.mine).map((m) => `${c.card.name}: ${(state.lang === 'es' && m.es) || m.text}`).join('. '));
      head(top, c);
      const live = c.deals.filter((d) => d.state !== 'closed');
      const free = ['open', 'first'].includes(c.may);
      const now = topic.value || about || '';
      const choices = [...(free ? [['', t('Just a message', 'Solo un mensaje')]] : []), ...(free && about && !about.startsWith('ag_') ? [[about, t('About the post you came from', 'Sobre la publicación que estabas viendo')]] : []), ...live.map((d) => [d.id, t(`About the deal: ${d.title}`, `Sobre el trato: ${d.title}`)])];
      topic.replaceChildren(...choices.map(([v, l]) => h('option', { value: v, selected: v === now }, l)));
      topic.hidden = choices.length < 2;
      composer.hidden = !choices.length;
      start.hidden = c.may !== 'open' || (c.state === 'request' && !c.asked) || !chatActions.length;
      hint.textContent = c.may === 'first' ? t('First message: up to 400 characters and no links. They decide if they want to talk.', 'Primer mensaje: hasta 400 caracteres y sin enlaces. La otra persona decide si quiere hablar.') : !free && live.length ? t('You can still write about the deal you have together.', 'Aún puedes escribir sobre el trato que tienen.') : '';
      hint.hidden = !hint.textContent;
      if (c.may === 'first') box.setAttribute('maxlength', 400);
      else box.removeAttribute('maxlength');
      if (fresh.length && (before === c || low || fresh.at(-1).mine)) requestAnimationFrame(() => scrollTo(0, document.documentElement.scrollHeight));
      if (c.last > Math.max(c.seen, seen) && !document.hidden) {
        seen = c.last;
        act('chat.seen', { with: c.card.id, upTo: c.last }).then(refresh, () => {});
      }
    },
  };
}
const together = (c) => sheet(t('Start something together', 'Empezar algo juntos'), (close) => h('div.list', chatActions.map((a) => h('button.item', { type: 'button', onclick: () => (close(), Promise.resolve(a.run({ person: c, thread: null })).catch((e) => toast(message(e), 'bad'))) }, icon(a.icon), h('span', t(a.en, a.es)), icon('chevron-right')))));
function head(top, c) {
  const n = c.card.name;
  const menu = () =>
    sheet(n, (close) => {
      const then = (fn) => () => (close(), fn());
      return [
        h('div.list', [
          h('button.item', { type: 'button', onclick: then(() => go(person(c.card))) }, icon('user'), h('span', t('See their page', 'Ver su página'))),
          h('button.item', { type: 'button', onclick: then(() => report(c.card.id, t(`Report ${n}`, `Reportar a ${n}`), { block: c.blocked ? null : n })) }, icon('flag'), h('span', t('Report', 'Reportar'))),
          h('button.item', { type: 'button', onclick: then(() => (c.blocked ? unblock(c.card) : block(c.card)).catch((e) => toast(message(e), 'bad'))) }, icon('ban'), h('span', c.blocked ? t('Unblock', 'Quitar bloqueo') : t('Block', 'Bloquear'))),
        ]),
      ];
    });
  const request = c.state === 'request' && !c.asked && !c.blocked;
  const parts = [
    h('header.social-head', h('a', { href: '#' + person(c.card) }, avatar(c.card), h('span', h('h1', n), h('small', c.card.sponsor ? t(`Software run by ${c.card.sponsor}`, `Software de ${c.card.sponsor}`) : '@' + c.card.handle))), h('button.x', { type: 'button', onclick: menu, 'aria-label': t('More: report or block', 'Más: reportar o bloquear') }, icon('ellipsis'))),
    c.deals.some((d) => d.state !== 'closed') ? h('div.social-deals', c.deals.filter((d) => d.state !== 'closed').map((d) => link(`${d.title}${d.amount ? ' · ' + money(d.amount, d.asset) : ''}`, 'deal/' + d.id, { ic: 'handshake', kind: 'small' }))) : '',
    c.blocked ? h('div.note', icon('ban'), h('span', t(`You blocked ${n}. They were not told.`, `Bloqueaste a ${n}. No se le avisó.`)), btn(t('Unblock', 'Quitar bloqueo'), () => unblock(c.card), { kind: 'small' })) : c.say ? h('p.note', icon('info'), h('span', t(c.say.en, c.say.es))) : '',
    request ? h('div.panel', h('p', t(`You have not talked with ${n} before. Answer, or set it aside. They are not told if you do.`, `No habías hablado con ${n}. Responde o apártalo. No se le avisa si lo apartas.`)), h('div.actions', btn(t('Let them write', 'Dejar que escriba'), async () => (await act('chat.answer', { with: c.card.id, yes: true }), refresh()), { kind: 'small primary' }), btn(t('Set aside', 'Apartar'), async () => (await act('chat.answer', { with: c.card.id, yes: false }), go('chats')), { kind: 'small' }), btn(t('Report', 'Reportar'), () => report(c.card.id, t(`Report ${n}`, `Reportar a ${n}`), { block: n }), { kind: 'small text' }))) : '',
  ];
  const sig = JSON.stringify([c.card, c.may, c.state, c.blocked, c.say, c.deals]);
  if (top.dataset.sig === sig) return;
  top.dataset.sig = sig;
  top.replaceChildren(...parts.filter(Boolean));
}
function bubble(m, c) {
  const stamp = h('small', m.mine ? (m.by ?? t('You', 'Tú')) : c.card.name, ' · ', h('time', { datetime: new Date(m.at).toISOString() }, when(m.at)));
  const about = m.about && m.kind === 'text' ? h('a.social-about', { href: '#' + (m.about.startsWith('ag_') ? 'deal/' + m.about : postLink({ ref: m.about })) }, icon(m.about.startsWith('ag_') ? 'handshake' : 'link'), c.deals.find((d) => d.id === m.about)?.title ?? t('About a post', 'Sobre una publicación')) : '';
  if (m.kind === 'card') return h('li', { class: m.mine ? 'mine' : '' }, h('div.social-card', cards[m.card]?.(m) ?? [h('p', (state.lang === 'es' && m.es) || m.text), link(t('Open it', 'Abrir'), m.about.startsWith('ag_') ? 'deal/' + m.about : postLink({ ref: m.about }), { kind: 'small' })]), stamp);
  return h(
    'li',
    { class: m.mine ? 'mine' : '' },
    h('div.social-line', about, m.held ? h('p.muted', icon('eye-off'), ' ', t('Not shown. A reviewer limited this message.', 'No se muestra. Una persona limitó este mensaje.')) : said(m.text, m.lang)),
    h('span.social-meta', stamp, m.mine || m.held ? '' : flag(m.id, t('Report this message', 'Reportar este mensaje'), m.text, c.blocked ? null : c.card)),
    ...warnings(m.warn)
  );
}

/* ---------- people ---------- */
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function counted(r, mode) {
  const did = mode === 'did';
  const n = r.count;
  const kinds = Object.entries(r.kinds).map(([k, v]) => `${KIND()[k] ?? k} ${v}`).join(' · ');
  const proof = Object.entries(r.proof).map(([k, v]) => `${EVIDENCE[k]?.[state.lang] ?? t('no proof was asked for', 'no se pidió prueba')} (${v})`).join(', ');
  return h(
    'div.panel',
    h('p.lead', h('b', String(n)), ' ', did ? t(n === 1 ? 'deal done and approved' : 'deals done and approved', n === 1 ? 'trato hecho y aprobado' : 'tratos hechos y aprobados') : t(n === 1 ? 'deal paid for' : 'deals paid for', n === 1 ? 'trato pagado' : 'tratos pagados')),
    facts([
      [did ? t('For', 'Para') : t('With', 'Con'), count(r.people, t('person', 'persona'), t('different people', 'personas distintas'))],
      [t('Came back for more', 'Volvieron'), t(`${r.back} of ${r.people}`, `${r.back} de ${r.people}`)],
      [t('Money set aside first', 'Dinero apartado antes'), t(`${r.held} of ${n}`, `${r.held} de ${n}`)],
      n ? [t('How it was shown', 'Cómo se demostró'), proof] : null,
      r.decided ? [t('Decided by a reviewer', 'Decididos por revisión'), String(r.decided)] : null,
      kinds ? [t('What', 'Qué'), kinds] : null,
    ])
  );
}
async function profile({ id }) {
  const p = await view('profile', { who: id === 'me' ? self() : id });
  const c = p.card;
  const { did, paid } = p.record;
  const none = !did.count && !paid.count && !did.decided && !paid.decided;
  const you = p.you;
  const what = { agent: t('Software agent', 'Agente de software'), device: t('Machine', 'Máquina'), org: t('Business or group', 'Negocio o grupo'), household: t('Household', 'Hogar'), group: t('Group', 'Grupo') }[c.kind];
  const extra = await Promise.all(profileParts.map((f) => f(p)));
  const acts = profileActions.filter((a) => !a.when || a.when(c));
  return page(
    c.name,
    h('div.me', avatar(c), h('div', h('p', ['@' + c.handle, c.area].filter(Boolean).join(' · ')), h('p.muted', [what, c.sponsor && t(`run by ${c.sponsor}, who answers for it`, `a cargo de ${c.sponsor}, que responde por él`), t(`here since ${month(p.since)}`, `aquí desde ${month(p.since)}`)].filter(Boolean).join(' · ')))),
    p.about ? said(p.about, p.lang) : '',
    you?.self ? h('p.note', icon('eye'), h('span', t('This is what everyone sees, exactly.', 'Esto es exactamente lo que ven todos.')), link(t('Edit in You', 'Editar en Tú'), 'you', { kind: 'small' })) : '',
    you?.blocked ? h('div.note', icon('ban'), h('span', t('You blocked them. They were not told.', 'Tienes bloqueada esta cuenta. No se le avisó.')), btn(t('Unblock', 'Quitar bloqueo'), () => unblock(c), { kind: 'small' })) : '',
    you?.self ? '' : h('div.dock', btn(t('Message', 'Mensaje'), () => go(you ? 'chat/' + c.handle : 'enter'), { ic: 'message-circle', kind: 'primary' }), you && !you.blocked ? btn(you.follows ? t('Following', 'Siguiendo') : t('Follow', 'Seguir'), async () => (await act('person.follow', { who: c.id, on: !you.follows }), refresh()), { ic: you.follows ? 'user-check' : 'user-plus', 'aria-pressed': String(you.follows) }) : '', ...(you ? acts.map((a) => btn(t(a.en, a.es), () => a.run(c), { ic: a.icon })) : [])),
    section(
      t('What they have finished', 'Lo que ha terminado'),
      none ? h('p.note', icon('sprout'), h('span', t('New here. No finished deals yet.', 'Cuenta nueva. Todavía no hay tratos terminados.'))) : [did.count || did.decided ? counted(did, 'did') : '', paid.count || paid.decided ? counted(paid, 'paid') : ''],
      h('details', h('summary', t('How this is counted', 'Cómo se cuenta')), h('p.muted', t('Only deals both sides agreed to here and that were approved by the person who pays, or decided by a reviewer. Deals with their own businesses are left out. Amounts are never shown, and there is no score.', 'Solo tratos que ambas partes aceptaron aquí y que aprobó quien paga o decidió quien revisa. No cuentan los tratos con sus propios negocios. Nunca se muestran montos y no hay puntaje.')))
    ),
    p.recommendations.length ? section(t('Recommended by people they worked with', 'Recomendaciones de personas con quienes trabajó'), h('ul.evidence', p.recommendations.map((r) => words(r, you?.self)))) : '',
    p.posts.length ? section(t('Open now', 'Abierto ahora'), h('div.list', p.posts.map((x) => h('a.item', { href: '#' + postLink(x) }, icon(ICON[x.kind]), h('span', x.title, h('small', [KIND()[x.kind], x.remote ? t('Anywhere', 'Desde cualquier lugar') : x.area].join(' · '))), h('b.num', x.amount ? money(x.amount, x.asset) : t('Free', 'Gratis')))))) : '',
    ...extra,
    you && !you.self ? h('div.actions.menu', btn(t('Report', 'Reportar'), () => report(c.id, t(`Report ${c.name}`, `Reportar a ${c.name}`), { block: you.blocked ? null : c.name }), { ic: 'flag', kind: 'text' }), you.blocked ? '' : btn(t('Block', 'Bloquear'), () => block(c), { ic: 'ban', kind: 'text' })) : ''
  );
}
const words = (r, about) =>
  h(
    'li',
    said(r.text, r.lang),
    h('small', h('a.social-link', { href: '#' + person(r.by) }, r.by.name), ` · ${KIND()[r.kind] ?? t('Deal', 'Trato')} · ${until(r.at)}${r.editedAt ? t(' · changed ', ' · cambiada ') + until(r.editedAt) : ''}`),
    r.reply ? h('p.social-reply', icon('reply'), ' ', r.reply, r.editedAt > r.repliedAt ? h('small', ' ' + t('Written before the last change.', 'Escrita antes del último cambio.')) : '') : '',
    r.mine ? '' : h('div.social-act', about ? btn(r.reply ? t('Change your reply', 'Cambiar tu respuesta') : t('Reply', 'Responder'), () => reply(r), { kind: 'small' }) : '', flag(r.id, t('Report these words', 'Reportar estas palabras'), r.text, about ? r.by : null))
  );
const reply = (r) => sheet(t('Reply in public', 'Responder en público'), (close) => form([h('p.body', `“${r.text}”`), field('text', t('Your reply', 'Tu respuesta'), { type: 'area', value: r.reply, required: true, maxlength: 400 })], t('Publish', 'Publicar'), async (f) => (await act('recommend.reply', { recommendation: r.id, text: f.text }), close(), refresh())));

async function people() {
  const [p, s] = await Promise.all([view('people'), view('saved', {}, null)]);
  const line = (c, sub, ...end) => h('div.item', h('a.social-who', { href: '#' + person(c) }, who(c, sub)), ...end);
  return page(
    t('People and saved posts', 'Personas y guardados'),
    section(t('You finished something with', 'Terminaste algo con'), p.dealt.length ? h('div.list', p.dealt.map((c) => line(c, t(`${count(c.deals, 'deal', 'deals')} together`, `${count(c.deals, 'trato', 'tratos')} juntos`), btn(t('Again', 'Otra vez'), () => again(c.last), { ic: 'repeat', kind: 'small', 'aria-label': t(`Do it again with ${c.name}`, `Hacerlo otra vez con ${c.name}`) })))) : h('p.muted', t('People you finish a deal with appear here, so you can work together again in two taps.', 'Aquí aparecen las personas con quienes terminas un trato, para volver a trabajar en dos toques.'))),
    section(t('You follow', 'Sigues a'), p.following.length ? h('div.list', p.following.map((c) => line(c, c.open ? t(`${c.open} open now`, `${c.open} ${c.open === 1 ? 'abierta' : 'abiertas'} ahora`) : t('Nothing open now', 'Nada abierto ahora')))) : h('p.muted', t('Following is private. They are not told and nobody sees a number.', 'Seguir es privado. No se le avisa a nadie y nadie ve un número.'))),
    section(t('Saved posts', 'Publicaciones guardadas'), s.list.length ? h('div.posts', s.list.map((x) => h('div.social-saved', card(x), x.state !== 'open' || x.expires_at <= s.now ? tag(x.state === 'filled' ? t('Filled', 'Ya se llenó') : t('Closed', 'Ya cerró')) : ''))) : h('p.muted', t('Save a post to find it here, even after it fills.', 'Guarda una publicación para encontrarla aquí, aunque se llene.')))
  );
}
/** Offer the same deal again: same words, same pay, same weekday and hour, next time it comes around. */
async function again(id) {
  const a = await view('agreement', { agreement: id });
  const pay = a.payer === self();
  const other = pay ? a.performer : a.payer;
  const WEEK = 7 * 86_400_000;
  const from = a.terms.startAt ?? a.terms.dueAt;
  const shift = Math.max(1, Math.ceil((Date.now() + 3_600_000 - from) / WEEK)) * WEEK;
  const moved = Object.fromEntries(['startAt', 'dueAt', 'cancelFreeUntil'].filter((k) => a.terms[k]).map((k) => [k, a.terms[k] + shift]));
  const funded = pay && a.terms.funding === 'reserved';
  return sheet(t(`Again with ${a.names[other]}`, `Otra vez con ${a.names[other]}`), (close) => [
    h('p.muted', t('These are your last terms, moved to the next time. Change what you need. Nothing starts until you both agree.', 'Son sus últimos términos, para la próxima vez. Cambia lo que necesites. Nada empieza hasta que ambos acepten.'), moved.startAt ? ' ' + t(`Starts ${when(moved.startAt)}.`, `Empieza ${when(moved.startAt)}.`) : ''),
    funded ? h('p.note', icon('lock'), h('span', t('The pay is set aside from your available money when you send this. It comes back if they say no.', 'El pago se aparta de tu dinero disponible al enviar. Vuelve si la otra persona dice que no.'))) : '',
    termsForm({ ...a.terms, ...moved }, funded ? t('Set aside the pay and send', 'Apartar el pago y enviar') : t('Send', 'Enviar'), async (terms) => {
      const r = await act('agreement.propose', { to: other, i: pay ? 'pay' : 'do', again: id, terms, ...(funded && { fund: true }) });
      close();
      go('deal/' + r.agreement);
    }),
  ], { wide: true });
}

/* ---------- on every post ---------- */
const asked = new WeakMap();
const around = (o) => asked.get(o) ?? asked.set(o, view('post.about', { ref: o.id })).get(o);
offerTop.push(async (o) => {
  const p = await around(o);
  o.paused = !!p.held;
  return [
    p.held ? h('p.note.bad', icon('shield-alert'), h('span', p.own ? t(`Not shown to others right now. ${p.held.auto ? 'It seems to ask the worker to pay first. Change those words and it shows at once.' : 'A person limited it.'} It ends ${until(p.held.until)} at the latest.`, `Por ahora no se muestra a otras personas. ${p.held.auto ? 'Parece pedir que quien trabaja pague primero. Cambia esas palabras y aparece enseguida.' : 'Una persona la limitó.'} Termina a más tardar ${until(p.held.until)}.`) : t('This post is being checked. You cannot take it until that ends.', 'Se está revisando esta publicación. No se puede tomar hasta que termine.')), p.own ? link(t('See why and answer', 'Ver el motivo y responder'), 'safety', { kind: 'small' }) : '') : '',
    ...(p.own ? [] : warnings(p.warn)),
  ];
});
offerExtras.push(async (o) => {
  const p = await around(o);
  const signed = state.me?.signedIn;
  const need = (fn) => () => (signed ? fn() : go('enter'));
  const [reach, why] = await Promise.all([p.own ? view('alert.reach', { ref: o.id }) : null, signed && !p.own ? view('alert.why', { ref: o.id }, null) : null]);
  const asks = p.questions.length;
  return [
    h(
      'div.actions.menu',
      btn(t('Share', 'Compartir'), () => share(p.title, postLink({ ref: o.id })), { ic: 'share-2', kind: 'small' }),
      p.own ? '' : btn(p.saved ? t('Saved', 'Guardada') : t('Save', 'Guardar'), need(async () => (await act('post.save', { ref: o.id, on: !p.saved }, { as: null }), refresh())), { ic: p.saved ? 'bookmark-check' : 'bookmark', kind: 'small', 'aria-pressed': String(p.saved) }),
      p.own ? '' : btn(t('Message', 'Mensaje'), need(() => go(`chat/${p.by.handle}?about=${o.id}`)), { ic: 'message-circle', kind: 'small', 'aria-label': t(`Message ${p.by.name} in private`, `Escribir en privado a ${p.by.name}`) }),
      p.open ? btn(t('Invite someone', 'Invitar a alguien'), need(() => invite(o.id)), { ic: 'user-plus', kind: 'small' }) : '',
      p.own ? '' : btn(t('Report', 'Reportar'), need(() => report(o.id, t('Report this post', 'Reportar esta publicación'), { block: p.by.name })), { ic: 'flag', kind: 'small text' })
    ),
    reach?.sent && !p.held
      ? section(
          t('Who was told', 'A quién se avisó'),
          h('p', icon('bell-ring'), ' ', reach.told ? t(`${reach.told} people who asked for posts like this were told.`, `Se avisó a ${reach.told} personas que pidieron publicaciones así.`) : reach.state === 'running' ? t('Alerts are going out now.', 'Los avisos están saliendo ahora.') : t('Fewer than 5 people who asked for posts like this were told. It is in the list for everyone.', 'Se avisó a menos de 5 personas que pidieron publicaciones así. Está en la lista para todos.')),
          h('details', h('summary', t('Everyone who has alerts on', 'Todas las personas con avisos activados')), facts([[t('Told', 'Avisadas'), reach.told], [t('Waiting for quiet hours to end', 'Esperan a que termine su horario de silencio'), reach.waiting], [t('Too far away', 'Muy lejos'), reach.tooFar], [t('Asked for something else', 'Pidieron otra cosa'), reach.notAsked], [t('Other reasons', 'Otros motivos'), reach.other]].map(([k, n]) => [k, n ?? t('Fewer than 5', 'Menos de 5')])), h('p.muted', t('You see numbers, never names, and small numbers are not exact so nobody can be found by them.', 'Ves números, nunca nombres, y los números pequeños no son exactos para que nadie pueda ser identificado.')))
        )
      : '',
    section(
      t('Questions', 'Preguntas'),
      h('p.muted', t('Everyone can read these. They never change the deal.', 'Todos pueden leerlas. Nunca cambian el trato.')),
      asks ? h('ul.evidence', p.questions.map((q) => h('li', said(q.text, q.lang), h('small', h('a.social-link', { href: '#' + person(q.by) }, q.by.name), ' · ', until(q.at)), q.answer ? h('p.social-reply', icon('reply'), ' ', h('b', p.by.name + ': '), q.answer) : '', ...warnings(q.warn), h('div.social-act', p.own ? btn(q.answer ? t('Change the answer', 'Cambiar la respuesta') : t('Answer', 'Responder'), () => answer(q), { kind: 'small' }) : '', q.mine ? btn(t('Take it back', 'Retirar'), async () => (await act('post.unask', { question: q.id }), refresh()), { kind: 'small text' }) : flag(q.id, t('Report this question', 'Reportar esta pregunta'), q.text, q.by))))) : '',
      !p.own && p.open ? h('div.actions', btn(t('Ask a public question', 'Hacer una pregunta pública'), need(() => ask(o.id)), { ic: 'message-circle-question-mark', kind: 'small' })) : ''
    ),
    why && !['none', 'late', 'unpaid'].includes(why.reason) ? h('p.muted', icon('bell'), ' ', t('Your alerts: ', 'Tus avisos: '), t(why.why.en, why.why.es), ' ', link(t('Change', 'Cambiar'), 'alerts', { kind: 'text small' })) : '',
  ];
});
const ask = (ref) => sheet(t('Ask in public', 'Preguntar en público'), (close) => form([field('text', t('Your question', 'Tu pregunta'), { type: 'area', required: true, maxlength: 300, hint: t('Everyone who opens this post can read it. Leave out phone numbers and addresses.', 'La puede leer quien abra la publicación. No pongas teléfonos ni direcciones.') })], t('Publish the question', 'Publicar la pregunta'), async (f) => (await act('post.ask', { ref, text: f.text }), close(), refresh())));
const answer = (q) => sheet(t('Answer in public', 'Responder en público'), (close) => form([h('p.body', `“${q.text}”`), field('text', t('Your answer', 'Tu respuesta'), { type: 'area', required: true, value: q.answer, maxlength: 500 })], t('Publish the answer', 'Publicar la respuesta'), async (f) => (await act('post.answer', { question: q.id, text: f.text }), close(), refresh())));
async function share(title, to) {
  const url = `${location.origin}/#${to}`;
  if (navigator.share) return navigator.share({ title, url }).catch((e) => e.name === 'AbortError' || showLink(url));
  await navigator.clipboard.writeText(url).then(() => toast(t('Link copied. It opens without an account.', 'Enlace copiado. Se abre sin cuenta.')), () => showLink(url));
}
const showLink = (url) => {
  const f = field('url', t('Copy this link', 'Copia este enlace'), { value: url, readonly: true, hint: t('It opens without an account.', 'Se abre sin cuenta.') });
  const done = sheet(t('Share', 'Compartir'), f);
  f.querySelector('input').select();
  return done;
};
async function invite(ref) {
  const { following, dealt } = await view('people');
  const known = [...new Map([...dealt, ...following].map((c) => [c.id, c])).values()];
  const send = async (to, close) => {
    await act('post.invite', { ref, who: to });
    close();
    toast(t('Sent. It is in your messages.', 'Enviado. Está en tus mensajes.'));
  };
  return sheet(t('Who should see this?', '¿A quién se lo envías?'), (close) => [
    known.length ? h('div.list', known.map((c) => h('div.item', who(c), btn(t('Send', 'Enviar'), () => send(c.id, close), { kind: 'small', 'aria-label': t(`Send to ${c.name}`, `Enviar a ${c.name}`) })))) : '',
    form([field('who', t('Or type a name like @maya', 'O escribe un nombre como @maya'), { required: true, autocapitalize: 'none', autocomplete: 'off' })], t('Send', 'Enviar'), (f) => send('@' + f.who.replace(/^@/, '').toLowerCase(), close)),
  ]);
}
/** From someone's page or conversation: pick one of your own open posts and send it to them. */
async function inviteTo(c) {
  const { posts } = await view('profile', { who: self() });
  if (!posts.length) return void toast(t('You have nothing open to invite them to.', 'No tienes nada abierto para invitar.'));
  await sheet(t(`Invite ${c.name} to`, `Invitar a ${c.name} a`), (close) => h('div.list', posts.map((x) => h('div.item', icon(ICON[x.kind]), h('span', x.title, h('small', x.amount ? money(x.amount, x.asset) : t('Free', 'Gratis'))), btn(t('Send', 'Enviar'), async () => (await act('post.invite', { ref: x.ref, who: c.id }), close(), toast(t('Sent.', 'Enviado.')), refresh()), { kind: 'small', 'aria-label': t(`Send “${x.title}”`, `Enviar «${x.title}»`) })))));
}
chatActions.push({ icon: 'mail', en: 'Invite to one of your posts', es: 'Invitar a una de tus publicaciones', run: ({ person: c }) => inviteTo(c) });
profileActions.push({ icon: 'mail', en: 'Invite', es: 'Invitar', run: inviteTo });

/* ---------- on every deal ---------- */
dealExtras.push(async (a) => {
  const w = await view('deal.words', { agreement: a.id }).catch(() => null);
  if (!w?.other) return null;
  const n = w.other.name;
  const write = () =>
    sheet(t(`Recommend ${n}`, `Recomendar a ${n}`), (close) =>
      form([h('p.muted', t('Say what went well and for what kind of work. It shows on their page with your name, and they can reply.', 'Di qué salió bien y en qué tipo de trabajo. Aparece en su página con tu nombre y puede responder.')), field('text', t('Your words', 'Tus palabras'), { type: 'area', required: true, value: w.mine?.text, maxlength: 600 })], t('Publish', 'Publicar'), async (f) => (await act('recommend.write', { agreement: a.id, text: f.text }), close(), refresh()), {
        more: w.mine ? btn(t('Take it down', 'Retirarla'), async () => (await act('recommend.remove', { recommendation: w.mine.id }), close(), refresh()), { kind: 'danger' }) : '',
      })
    );
  return section(
    t(`You and ${n}`, `Tú y ${n}`),
    w.mine ? h('div.evidence', h('div.panel', h('small', t('You wrote', 'Escribiste')), h('p.body', w.mine.text), w.mine.reply ? h('p.social-reply', icon('reply'), ' ', w.mine.reply) : '')) : '',
    w.theirs ? h('div.panel', h('small', t(`${n} wrote about you`, `${n} escribió sobre ti`)), h('p.body', w.theirs.text), w.theirs.reply ? h('p.social-reply', icon('reply'), ' ', w.theirs.reply) : '', btn(w.theirs.reply ? t('Change your reply', 'Cambiar tu respuesta') : t('Reply', 'Responder'), () => reply(w.theirs), { kind: 'small' })) : '',
    h(
      'div.actions',
      w.done ? btn(t('Do it again', 'Hacerlo otra vez'), () => again(a.id), { ic: 'repeat', kind: 'primary' }) : '',
      w.done && w.apart ? btn(w.mine ? t('Change what you wrote', 'Cambiar lo que escribiste') : t('Recommend', 'Recomendar'), write, { ic: 'quote' }) : '',
      btn(t('Message', 'Mensaje'), () => go(`chat/${w.other.handle}?about=${a.id}`), { ic: 'message-circle', 'aria-label': t(`Message ${n}`, `Escribir a ${n}`) })
    )
  );
});

/* ---------- alerts ---------- */
const GROUPS = () => [['work', WORK, t('Work', 'Trabajo')], ['trade', TRADE, t('Buy and rent', 'Comprar y alquilar')], ['together', TOGETHER, t('Do together', 'Hacer juntos')]];
const kindsOf = (s) => GROUPS().filter(([, list]) => list.some((k) => s.kinds.includes(k))).map(([, , l]) => l).join(', ') || t('Anything', 'Todo');
const whereOf = (s) => (s.reach === 'remote' ? t('Remote only', 'Solo remoto') : s.reach === 'all' ? t('Everywhere', 'Todas partes') : `${s.place} · ${far(s.within)}${s.remote ? t(' and remote', ' y remoto') : ''}`);
const clock = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const minutes = (x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5));
/** One sheet for a new alert, a changed one, and "tell me about posts like what I am looking at". */
function alertSheet(s) {
  const spots = [...(s.at && !PLACES.some(([n]) => n === s.place) ? [[s.place, s.at.lat / 1e6, s.at.lon / 1e6]] : []), ...PLACES];
  return sheet(s.id ? t('Change this alert', 'Cambiar este aviso') : t('Tell me when something appears', 'Avísame cuando aparezca algo'), (close) => {
    const reach = field('within', t('How far', 'Qué tan lejos'), { options: [...REACH().map(([m, name]) => [m, m ? `${name} · ${far(m)}` : name]), ['remote', t('Remote only', 'Solo remoto')]], value: s.reach === 'remote' ? 'remote' : s.reach === 'all' ? 0 : s.within });
    const where = h('div.two', field('place', t('Around', 'Alrededor de'), { options: spots.map(([n]) => [n, n]), value: s.place }));
    const also = field('remote', t('Also remote work', 'También trabajo remoto'), { type: 'check', value: s.remote });
    const near = () => !['0', 'remote'].includes(reach.querySelector('select').value);
    const show = () => ((where.hidden = !near()), (also.hidden = !near()));
    reach.addEventListener('change', show);
    show();
    return form(
      [
        reach,
        where,
        h('fieldset', h('legend', t('What', 'Qué')), GROUPS().map(([key, list, label]) => field('k_' + key, label, { type: 'check', value: !s.kinds.length || list.some((k) => s.kinds.includes(k)) }))),
        also,
        field('min', t('Pays at least (optional)', 'Paga al menos (opcional)'), { type: 'money', value: s.min || undefined }),
        field('following', t('Only from people I follow', 'Solo de personas que sigo'), { type: 'check', value: s.following }),
        h('p.muted', t('Only you can see this. The place is rounded to about a kilometer. You are told once per post, only when the money is already set aside.', 'Solo tú ves esto. El lugar se redondea a un kilómetro. Te avisamos una vez por publicación y solo cuando el dinero ya está apartado.')),
      ],
      s.id ? t('Save', 'Guardar') : t('Turn on', 'Activar'),
      async (v) => {
        const picked = GROUPS().filter(([k]) => v['k_' + k]);
        const [name, lat, lon] = spots.find(([n]) => n === v.place) ?? PLACES[0];
        const how = v.within === 'remote' ? 'remote' : v.within === '0' ? 'all' : 'near';
        const next = { kinds: picked.length === GROUPS().length ? [] : picked.flatMap(([, l]) => l), reach: how, place: how === 'near' ? name : '', within: how === 'near' ? Number(v.within) : 5000, remote: v.remote };
        await act('alert.save', { ...(s.id && { search: s.id }), ...next, name: [kindsOf(next), whereOf(next)].join(' · ').slice(0, 40), ...(how === 'near' && { at: micro({ lat, lon }) }), min: v.min ?? 0, following: v.following, on: true, tz: zone() }, { as: null });
        close();
        toast(t('On. You can see every decision in Alerts.', 'Activado. Puedes ver cada decisión en Avisos.'));
        refresh();
      },
      { more: s.id ? btn(t('Remove', 'Quitar'), async () => (await act('alert.drop', { search: s.id }, { as: null }), close(), toast(t('Removed. You will not hear about these.', 'Quitado. Ya no recibirás estos avisos.')), refresh()), { kind: 'danger' }) : '' }
    );
  });
}
const fresh = () => ({ place: 'Ybor City', within: 5000, reach: 'near', remote: false, kinds: WORK, min: 0, following: false });
onTellMe((near) => alertSheet({ ...fresh(), kinds: near.kinds, reach: near.where === 'remote' ? 'remote' : near.place && near.within ? 'near' : 'all', within: near.within || 5000, ...(near.place && { place: near.place.name, at: micro(near.place) }) }));
const TOLD = { told: ['bell-ring', 'Told', 'Avisado', 'good'], waiting: ['moon', 'Waiting', 'En espera', 'warm'], filled: ['circle-check', 'Filled', 'Ya se llenó', ''], closed: ['circle-x', 'Closed', 'Ya cerró', ''], held: ['shield-alert', 'Being checked', 'En revisión', 'warm'], none: ['bell-off', 'Not told', 'Sin aviso', ''] };
async function alerts() {
  const a = await view('alerts', {}, null);
  const { quietFrom: from, quietTo: to, tz, cap } = a.settings;
  const flip = async (s) => (await act('alert.save', { search: s.id, name: s.name, place: s.place, ...(s.at && { at: s.at }), reach: s.reach, within: s.within, remote: s.remote, kinds: s.kinds, min: s.min, asset: s.asset, following: s.following, on: !s.on }, { as: null }), refresh());
  const { area = 0, kind = 0, pay = 0, following = 0 } = a.skipped;
  const missed = [area && t(`${area} outside your area`, `${area} fuera de tu zona`), kind && t(`${kind} of another kind`, `${kind} de otro tipo`), pay && t(`${pay} paying less than your minimum`, `${pay} que pagan menos que tu mínimo`), following && t(`${following} from people you do not follow`, `${following} de personas que no sigues`)].filter(Boolean);
  return page(
    t('Alerts', 'Avisos'),
    a.searches.length
      ? h('div.list', a.searches.map((s) => h('div.item.social-alert', icon(s.on ? 'bell-ring' : 'bell-off'), h('span', h('b', kindsOf(s)), h('small', [whereOf(s), s.min ? t(`from ${money(s.min, s.asset)}`, `desde ${money(s.min, s.asset)}`) : '', s.following ? t('only people you follow', 'solo a quienes sigues') : ''].filter(Boolean).join(' · '))), btn(s.on ? t('On', 'Activo') : t('Off', 'Apagado'), () => flip(s), { kind: 'small', 'aria-pressed': String(s.on), 'aria-label': t(`Alert ${kindsOf(s)}, ${whereOf(s)}`, `Aviso ${kindsOf(s)}, ${whereOf(s)}`) }), h('button.x', { type: 'button', 'aria-label': t(`Change ${kindsOf(s)}, ${whereOf(s)}`, `Cambiar ${kindsOf(s)}, ${whereOf(s)}`), onclick: () => alertSheet(s) }, icon('pencil')))))
      : empty('bell-plus', t('Hear about paid work near you', 'Entérate del trabajo pagado cerca'), t('Choose an area and what you want. You are told once per post, only when the money is set aside, and never about a spot that is taken.', 'Elige una zona y qué buscas. Te avisamos una vez por publicación, solo con el dinero apartado y nunca de un lugar ya tomado.')),
    h('div.dock', btn(a.searches.length ? t('Add another', 'Agregar otro') : t('Set up an alert', 'Crear un aviso'), () => alertSheet(fresh()), { kind: a.searches.length ? '' : 'primary', ic: 'bell-plus' })),
    h(
      'details.social-quiet',
      h('summary', from === to ? t(`No quiet hours. Up to ${cap} a day.`, `Sin horario de silencio. Hasta ${cap} al día.`) : t(`Quiet from ${clock(from)} to ${clock(to)}. Up to ${cap} a day.`, `Silencio de ${clock(from)} a ${clock(to)}. Hasta ${cap} al día.`)),
      form([h('div.two', field('from', t('Quiet from', 'Silencio desde'), { type: 'time', value: clock(from), required: true }), field('to', t('Until', 'Hasta'), { type: 'time', value: clock(to), required: true })), field('cap', t('Most alerts in a day', 'Máximo de avisos al día'), { type: 'number', value: cap, min: 1, max: 50, required: true }), field('tz', t('Time zone', 'Zona horaria'), { options: [...new Set([zone(), tz])].map((z) => [z, z.replaceAll('_', ' ')]), value: tz }), h('p.muted', t('The same time in both means no quiet hours. What matched while it was quiet arrives together when it ends, if it is still open.', 'La misma hora en ambas significa sin silencio. Lo que coincidió en ese horario llega junto al terminar, si sigue abierto.'))], t('Save', 'Guardar'), async (v) => {
        await act('alert.settings', { quietFrom: minutes(v.from), quietTo: minutes(v.to), tz: v.tz, cap: v.cap }, { as: null });
        toast(t('Saved.', 'Guardado.'));
        state.dirty = false;
        refresh();
      })
    ),
    a.searches.length || a.log.length
      ? section(
          t('Every post, and what happened', 'Cada publicación y qué pasó'),
          h('p.muted', t(`${a.today} of ${cap} alerts today.`, `${a.today} de ${cap} avisos hoy.`), a.quietUntil ? ' ' + t(`Quiet until ${when(a.quietUntil)}.`, `En silencio hasta ${when(a.quietUntil)}.`) : ''),
          a.asks.map((x) => h('div.note', icon('circle-check'), h('span', t(`${count(x.posts, 'post was', 'posts were')} not sent because you have not said yes to this: ${x.en}.`, `No te avisamos de ${count(x.posts, 'publicación', 'publicaciones')} porque no has dicho que sí a esto: ${x.es}.`)), btn(t('Yes, that is true', 'Sí, es verdad'), async () => (await act('me.attest', { key: x.key, yes: true }, { as: null }), toast(t('Done. You hear about the next ones.', 'Listo. Te avisaremos de las próximas.')), refresh()), { kind: 'small' }))),
          a.log.length ? h('div.list', a.log.map((l) => h('a.item', { href: '#' + postLink(l.post) }, icon(TOLD[l.state][0]), h('span', l.post.title + (l.post.amount ? ` · ${money(l.post.amount, l.post.asset)}` : ''), h('small', t(l.why.en, l.why.es), l.until && l.state === 'waiting' ? ' ' + when(l.until) + '.' : '', l.also ? ' ' + t(`${l.also + 1} of your alerts matched. You were told once.`, `Coincidieron ${l.also + 1} de tus avisos. Te avisamos una sola vez.`) : '')), tag(t(TOLD[l.state][1], TOLD[l.state][2]), TOLD[l.state][3])))) : h('p.muted', t('Nothing has matched yet.', 'Todavía no coincide nada.')),
          missed.length ? h('p.note', icon('bell-off'), h('span', t(`Not sent this week: ${missed.join(', ')}.`, `No enviados esta semana: ${missed.join(', ')}.`))) : ''
        )
      : ''
  );
}

/* ---------- safety: what happened to your things, and what became of your reports ---------- */
const THING = () => ({ post: t('Your post', 'Tu publicación'), message: t('Your message', 'Tu mensaje'), person: t('Your account', 'Tu cuenta'), question: t('Your question', 'Tu pregunta'), recommendation: t('Your recommendation', 'Tu recomendación') });
const appeal = (c) => sheet(t('Ask another person to look', 'Pedir que lo vea otra persona'), (close) => form([h('p', t('Someone who has not seen it before decides within three days. It can only get better for you. If nobody answers in time, the limit ends.', 'Decide en tres días alguien que no lo ha visto. Solo puede mejorar para ti. Si nadie responde a tiempo, el límite termina.')), field('note', t('What did they miss?', '¿Qué no tuvieron en cuenta?'), { type: 'area', required: true, minlength: 10, maxlength: 1000 })], t('Ask again', 'Pedir otra revisión'), async (f) => (await act('safety.appeal', { case: c.id, note: f.note }), close(), refresh())));
async function safety() {
  const [s, b, { writes }] = await Promise.all([view('safety.mine'), view('blocked'), view('chats')]);
  const status = (c) => (c.held ? [t(`Limited until ${when(c.until)}`, `Con límite hasta ${when(c.until)}`), 'bad'] : c.state === 'appealed' ? [t('Being looked at again', 'En nueva revisión'), 'warm'] : c.outcome === 'warn' ? [t('A note, no limit', 'Una observación, sin límite'), 'warm'] : [t('No limit', 'Sin límite'), 'good']);
  return page(
    t('Safety', 'Seguridad'),
    section(t('Who can write to you first', 'Quién puede escribirte primero'), h('div.chips.social-wrap', [['anyone', t('Anyone, one message', 'Cualquiera, un mensaje')], ['known', t('Only people I have a deal with', 'Solo personas con quienes tengo un trato')]].map(([v, l]) => h('button.chip', { type: 'button', 'aria-pressed': String(writes === v), onclick: () => act('chat.settings', { writes: v }).then(refresh, (e) => toast(message(e), 'bad')) }, l)))),
    s.about.length ? section(t('Reviews of your things', 'Revisiones de lo tuyo'), s.about.map((c) => h('div.panel', h('div.by', h('b', THING()[c.kind], c.kind === 'post' ? `: ${c.title}` : ''), tag(...status(c))), h('p', c.why || (c.auto ? t('Its words seemed to ask the worker to pay first. This limit is automatic, lasts a day at most, and ends as soon as you change the words. A person is also looking.', 'Sus palabras parecían pedir que quien trabaja pague primero. Este límite es automático, dura un día como máximo y termina en cuanto cambies las palabras. Una persona también lo revisa.') : '')), c.kind === 'post' && c.held ? link(t('Open the post', 'Abrir la publicación'), postLink({ ref: c.subject }), { kind: 'small' }) : '', c.appealBefore > s.now ? h('div.actions', btn(t('Ask another person', 'Pedir otra revisión'), () => appeal(c), { kind: 'small primary' }), h('small', t(`Until ${when(c.appealBefore)}`, `Hasta ${when(c.appealBefore)}`))) : c.state === 'appealed' ? h('p.muted', t(`An answer comes before ${when(c.dueAt)}. If not, the limit ends.`, `La respuesta llega antes de ${when(c.dueAt)}. Si no, el límite termina.`)) : ''))) : '',
    section(t('What you reported', 'Lo que reportaste'), s.made.length ? h('div.list', s.made.map((r) => row('flag', REASONS()[r.reason], r.done ? (r.acted ? t('A person looked and acted.', 'Una persona lo revisó y tomó medidas.') : t('A person looked and found nothing to limit.', 'Una persona lo revisó y no encontró nada que limitar.')) : t(`A person looks before ${when(r.dueAt)}.`, `Una persona lo revisa antes de ${when(r.dueAt)}.`), tag(r.done ? t('Answered', 'Respondido') : t('Waiting', 'En espera'), r.done ? 'good' : '')))) : h('p.muted', t('Every post, person and message has a Report button. A person reads each one.', 'Cada publicación, persona y mensaje tiene un botón de Reportar. Una persona lee cada reporte.'))),
    section(t('Blocked', 'Bloqueados'), b.list.length ? h('div.list', b.list.map((x) => h('div.item', who(x.card), btn(t('Unblock', 'Quitar bloqueo'), () => unblock(x.card), { kind: 'small', 'aria-label': t(`Unblock ${x.card.name}`, `Quitar el bloqueo a ${x.card.name}`) })))) : h('p.muted', t('Nobody.', 'Nadie.')))
  );
}

/* ---------- the reviewer's side ---------- */
deskPanels.push(async (roles) => {
  if (!roles.includes('reviewer')) return null;
  const { list, now } = await view('safety.queue', {}, null);
  const what = { post: t('Post', 'Publicación'), message: t('Private message', 'Mensaje privado'), person: t('Account', 'Cuenta'), question: t('Public question', 'Pregunta pública'), recommendation: t('Recommendation', 'Recomendación') };
  const line = (c) => [c.round === 2 ? t('Asked again', 'Segunda revisión') : '', c.source === 'words' ? t('Found by its words', 'Detectado por sus palabras') : '', c.reports ? t(`${count(c.reports, 'report', 'reports')}, ${c.newAccounts} from new accounts, ${c.dealtWithThem} from people who had a deal with them`, `${count(c.reports, 'reporte', 'reportes')}, ${c.newAccounts} de cuentas nuevas, ${c.dealtWithThem} de personas que tuvieron un trato`) : '', c.held ? t('limited now', 'con límite ahora') : '', c.dueAt > now ? t(`answer ${until(c.dueAt)}`, `responder ${until(c.dueAt)}`) : t('late', 'con retraso')].filter(Boolean).join(' · ');
  return section(
    t('Reports and appeals', 'Reportes y apelaciones'),
    list.length
      ? h('div.list', list.map((c) => h('div.item', icon({ message: 'message-circle', person: 'user', question: 'message-circle-question-mark', recommendation: 'quote' }[c.kind] ?? 'megaphone'), h('span', what[c.kind], h('small', line(c))), c.conflict ? tag(t('Someone else must', 'Debe verlo otra persona')) : c.taken && !c.mine ? tag(t('Taken', 'Tomado')) : btn(c.mine ? t('Open', 'Abrir') : t('Take it', 'Tomarlo'), async () => (await act('safety.take', { case: c.id }, { as: null }), judge(c.id)), { kind: 'small primary' }))))
      : h('p.muted', t('Nothing is waiting.', 'No hay nada pendiente.'))
  );
});
async function judge(id) {
  const c = await view('safety.case', { case: id }, null);
  const ANSWERS = [['nothing', t('Nothing to limit', 'Nada que limitar')], ['warn', t('Tell them, without a limit', 'Avisar, sin límite')], ['hold', t('Limit it for a while', 'Limitar por un tiempo')]];
  const allowed = c.firstAnswer ? ANSWERS.slice(0, ANSWERS.findIndex(([k]) => k === c.firstAnswer.outcome) + 1) : ANSWERS;
  await sheet(t('Look at this', 'Revisar esto'), (close) => [
    h('p.note', icon('eye'), h('span', t('They can see that you opened it. The number of reports is not a reason. Judge the words and what is recorded.', 'La persona puede ver que lo abriste. La cantidad de reportes no es un motivo. Juzga las palabras y lo registrado.'))),
    h('div.by', who(c.owner), link(t('Their page', 'Su página'), person(c.owner), { kind: 'small' })),
    c.context.length ? h('ul.evidence', c.context.map((m) => h('li', { class: m.id === c.subject ? 'social-subject' : '' }, h('small', `${m.mine ? c.owner.name : t('The other person', 'La otra persona')} · ${when(m.at)}${m.id === c.subject ? ' · ' + t('reported', 'reportado') : ''}`), h('p.body', m.text)))) : h('p.body.panel', c.words),
    c.patterns.length ? [h('h3', t('Patterns in the words', 'Patrones en las palabras')), warnings(c.patterns)] : '',
    c.reports ? [h('h3', t('What people said', 'Lo que dijeron')), h('ul.plain', Object.entries(c.reasons).map(([k, n]) => h('li', `${REASONS()[k]} (${n})`))), c.notes.length ? h('ul.evidence', c.notes.map((n) => h('li', n.note))) : ''] : '',
    c.firstAnswer ? [h('h3', t('First answer', 'Primera respuesta')), h('p', `${ANSWERS.find(([k]) => k === c.firstAnswer.outcome)[1]}. ${c.firstAnswer.why}`), h('h3', t('What they ask you to see', 'Lo que piden que veas')), h('p.body.panel', c.appeal)] : '',
    form(
      [field('outcome', t('Your answer', 'Tu respuesta'), { options: allowed }), c.firstAnswer ? '' : field('days', t('If limited, for how many days', 'Si limitas, por cuántos días'), { type: 'number', value: 7, min: 1, max: 30 }), field('why', t('Why, in words they will read', 'Por qué, en palabras que va a leer'), { type: 'area', rows: 4, required: true, minlength: 15, maxlength: 600 })],
      t('Answer', 'Responder'),
      async (f) => {
        await act('safety.decide', { case: id, ...f }, { as: null });
        close();
        toast(t('Answered. They were told why.', 'Respondido. Se le explicó el motivo.'));
        refresh();
      },
      { more: btn(t('Pass it on', 'Pasar a otra persona'), async () => (await act('safety.pass', { case: id }, { as: null }), close(), refresh())) }
    ),
  ], { wide: true });
}

export default {
  routes: { chats: { run: chats }, chat: { run: chat }, person: { public: true, run: profile }, people: { run: people }, alerts: { run: alerts }, safety: { run: safety } },
  you: [
    { icon: 'message-circle', en: 'Messages', es: 'Mensajes', to: 'chats', kind: 'message' },
    { icon: 'bell-ring', en: 'Alerts for new posts', es: 'Avisos de publicaciones nuevas', to: 'alerts', kind: 'alert' },
    { icon: 'users', en: 'People and saved posts', es: 'Personas y guardados', to: 'people' },
    { icon: 'eye', en: 'Your page, as others see it', es: 'Tu página, como la ven los demás', to: 'person/me' },
    { icon: 'shield-alert', en: 'Safety, blocks and reports', es: 'Seguridad, bloqueos y reportes', to: 'safety', kind: 'safety' },
  ],
};
