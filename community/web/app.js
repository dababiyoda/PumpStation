import { meetingPanel, bindMeeting } from './meet.js';
import { learn, bindLearn, onPaid } from './learn.js';
import { collective, bindCollective } from './collective.js';
import { games, bindGames } from './games.js';

const $ = (q) => document.querySelector(q);
const app = $('#app'),
  sheet = $('#sheet');
const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (k) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[k]
  );
let es =
  localStorage.language === 'es' || (!localStorage.language && navigator.language.startsWith('es'));
const t = (a, b) => (es ? b : a);
const icon = (name) => `<i data-lucide="${name}" aria-hidden="true"></i>`;
const icons = () => lucide.createIcons({ attrs: { 'stroke-width': 1.8 } });
const money = (c) =>
  '$' +
  (c / 100).toLocaleString('en-US', {
    minimumFractionDigits: c % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  });
const date = (x) =>
  new Date(x).toLocaleString(es ? 'es-CO' : 'en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
const age = (x) => {
  const n = Math.max(0, Math.floor((Date.now() - x) / 60000));
  return n === 0
    ? t('Just now', 'Ahora')
    : n < 60
      ? n + ' min'
      : n < 1440
        ? Math.floor(n / 60) + ' h'
        : Math.floor(n / 1440) + ' d';
};
let s,
  grant,
  signing,
  busy = false,
  tab = 'near',
  radius = 3,
  search = '',
  activeGig = '',
  timer;
let route = location.hash.slice(1) || 'feed';
let alerts = sessionStorage.alerts === 'true';
const locales = ['feed', 'work', 'groups', 'events', 'merchant', 'games', 'wallet', 'learn'];
function toast(msg) {
  clearTimeout(timer);
  const out = $('#toast');
  out.textContent = msg;
  out.hidden = false;
  timer = setTimeout(() => (out.hidden = true), 4300);
}
async function post(path, body) {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await r.json();
  if (!r.ok) throw Object.assign(new Error(result.error), { status: r.status });
  return result;
}
async function request(path, data = {}) {
  const token = grant.token;
  const bytes = new TextEncoder().encode(
    JSON.stringify(['ps.demo.v1', location.host, path, token, data])
  );
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signing.privateKey, bytes);
  return post(path, { token, data, signature: btoa(String.fromCharCode(...new Uint8Array(sig))) });
}
async function selectRole(actor) {
  if (busy) return;
  busy = true;
  try {
    if (grant) await request('/revoke').catch(() => {});
    signing = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
      'sign',
      'verify',
    ]);
    grant = await post('/demo', {
      actor,
      publicKey: await crypto.subtle.exportKey('jwk', signing.publicKey),
    });
    sessionStorage.role = actor;
    s = await request('/read');
    if (s.fingerprint !== grant.fingerprint) throw new Error('Issuer mismatch');
    if (actor === 'sam' || route === 'work') route = 'work';
    search = '';
    tab = 'near';
    close();
    render();
    history.replaceState(null, '', '#' + route);
  } catch (e) {
    app.innerHTML = `<main>${esc(e.message)} <a href="/">${t('Restart', 'Reiniciar')}</a></main>`;
  } finally {
    busy = false;
  }
}
function err(e) {
  if (e.status === 401) {
    close();
    app.innerHTML = `<main>${t('Session expired.', 'Sesión vencida.')} <a href="/">${t('Restart', 'Reiniciar')}</a></main>`;
    return;
  }
  const msg =
    e.status === 409
      ? t(
          'The listing changed. Check the latest version.',
          'La publicación cambió. Revisa la versión actual.'
        )
      : e.message;
  if (sheet.open) {
    const notice = sheet.querySelector('[role=alert]');
    if (notice) notice.textContent = msg;
  } else toast(msg);
}
async function act(command) {
  if (busy) return false;
  busy = true;
  try {
    const data = { version: s.version, key: crypto.randomUUID(), command };
    try {
      await request('/act', data);
    } catch (e) {
      if (e.status) throw e;
      await request('/act', data);
    }
    s = await request('/read');
    render();
    if (activeGig) showGig(activeGig);
    return true;
  } catch (e) {
    if (e.status === 409) {
      s = await request('/read');
      render();
      if (activeGig) showGig(activeGig);
    }
    err(e);
    return false;
  } finally {
    busy = false;
  }
}
function close() {
  activeGig = '';
  sheet.close();
}
function show(html) {
  sheet.innerHTML = `<div class="spread"><span class="eyebrow">PumpStation · ${t('Practice', 'Práctica')}</span><button class="plain" data-close aria-label="${t('Close', 'Cerrar')}">${icon('x')}</button></div><div role="alert"></div>${html}`;
  if (!sheet.open) sheet.showModal();
  icons();
}
sheet.addEventListener('cancel', () => (activeGig = ''));
function go(next) {
  close();
  if (next === 'post') return postGig();
  route = locales.includes(next) ? next : 'feed';
  if (s.actor === 'sam') route = 'work';
  if (location.hash !== '#' + route) history.pushState(null, '', '#' + route);
  render();
  window.scrollTo(0, 0);
}
window.onpopstate = () => {
  route = location.hash.slice(1) || 'feed';
  close();
  if (s) render();
};
function navigate(lane) {
  if (['local', 'remote'].includes(lane)) {
    tab = lane === 'local' ? 'near' : 'remote';
    search = '';
    go('feed');
  } else go(lane);
}
function ctx() {
  return { route, t, go, refresh: render, navigate, s, icon, money, esc, act, toast };
}
const initials = (id) =>
  s.people[id]
    .split(' ')
    .map((x) => x[0])
    .join('');
const portrait = (id) => `<span class="avatar ${id}">${initials(id)}</span>`;
const button = (action, label, symbol, cls = 'btn') =>
  `<button class="${cls}" data-action="${action}">${symbol ? icon(symbol) : ''}${label}</button>`;
function render() {
  document.documentElement.lang = es ? 'es' : 'en';
  if (!locales.includes(route) || s.actor === 'sam') route = s.actor === 'sam' ? 'work' : 'feed';
  onPaid(s);
  const nav = [
    ['feed', 'radio', t('Live feed', 'En vivo')],
    [
      'work',
      'briefcase-business',
      s.actor === 'sam' ? t('Review', 'Revisión') : t('My gigs', 'Mis trabajos'),
    ],
    ['groups', 'users-round', t('Groups', 'Grupos')],
    ['events', 'ticket', t('Events', 'Eventos')],
    ['merchant', 'store', t('Checkout', 'Cobros')],
    ['games', 'trophy', t('Games', 'Juegos')],
    ['wallet', 'wallet', t('Wallet', 'Billetera')],
    ['learn', 'book-open', t('FIRE guide', 'Guía FIRE')],
  ];
  const more = () =>
    show(
      '<h2>' +
        t('Explore', 'Explorar') +
        '</h2>' +
        nav
          .map(
            ([key, i, label]) =>
              '<button class="line row" data-route="' + key + '">' + icon(i) + label + '</button>'
          )
          .join('')
    );
  const main = {
    feed,
    work,
    wallet,
    learn: () => learn(ctx()),
    groups: () => collective(ctx()),
    merchant: () => collective(ctx()),
    events: () => collective(ctx()),
    games: () => games(ctx()),
  };
  app.innerHTML = `<header><div class="bar">
    <a href="#feed" class="wordmark" data-route="feed"><span class="mark"><svg width="26" height="26" viewBox="0 0 30 30" fill="none"><path d="M3 16h5l4-11 6 20 4-11h5" stroke="white" stroke-width="3.7" stroke-linejoin="round" stroke-linecap="round"/></svg></span>PumpStation</a>
    <div class="row"><span class="demo">${t('Simulated funds', 'Saldo simulado')}</span>
    ${button('language', es ? 'EN' : 'ES', null, 'plain lang')}
    <button class="user row" data-action="roles" aria-label="${t('Switch demo role', 'Cambiar perfil de prueba')}">${portrait(s.actor)}<b>${s.me.name}</b>${icon('chevron-down')}</button></div>
  </div></header>
  <div class="layout"><aside><nav>${nav
    .filter(([key]) => s.actor !== 'sam' || key === 'work')
    .map(
      ([key, i, label]) =>
        `<a href="#${key}" data-route="${key}" ${route === key ? 'aria-current="page"' : ''}>${icon(i)}${label}</a>`
    )
    .join(
      ''
    )}${s.actor !== 'sam' ? '<button id="explore">' + icon('menu') + t('More', 'Más') + '</button>' : ''}</nav>
    ${s.actor !== 'sam' ? `<div class="balance"><small>${t('Available', 'Disponible')}</small><strong>${money(s.me.balance)}</strong><button class="text" data-route="wallet">${t('Open wallet', 'Ver billetera')} ${icon('arrow-up-right')}</button></div>` : ''}
    <button class="rolelink" data-action="roles">${icon('repeat-2')} ${t('Switch demo role', 'Cambiar perfil')}</button>
    </aside><main>${main[route]()}</main></div>`;
  if ($('#explore')) $('#explore').onclick = more;
  if (route === 'learn') bindLearn(ctx());
  if (['groups', 'events', 'merchant'].includes(route)) bindCollective(ctx());
  if (route === 'games') bindGames(ctx());
  if (route === 'feed') bindFeed();
  icons();
}
const title = (g) => esc(es ? g.titleEs : g.title);
const desc = (g) => esc(es ? g.detailEs : g.detail);
const category = {
  event: 'flower-2',
  garden: 'sprout',
  photo: 'camera',
  remote: 'laptop',
  delivery: 'bike',
  moving: 'armchair',
};
const status = (g) =>
  ({
    open: t('Funded', 'Con fondos'),
    draft: t('Needs funding', 'Sin fondos'),
    claimed: t('In progress', 'En curso'),
    submitted: t('Review due', 'Por revisar'),
    paid: t('Paid', 'Pagado'),
    refunded: t('Refunded', 'Devuelto'),
    disputed: t('In dispute', 'En disputa'),
    cancelled: t('Cancelled', 'Cancelado'),
  })[g.status];
function card(g) {
  const saved = s.saved.includes(g.id);
  return `<article class="gig panel">
  <div class="spread"><div class="row">${portrait(g.owner)}<div><b>${s.people[g.owner]}</b> ${g.agent ? `<span class="agent">${icon('bot')} ${t('Assisted', 'Asistido')}</span>` : ''}<small class="sub">${age(g.fundedAt || g.created)} · ${g.miles === null ? t('Remote', 'En línea') : esc(g.area) + ' · ' + g.miles + ' mi'}</small></div></div>
  <div class="row"><span class="tag">${icon(g.status === 'open' ? 'shield-check' : 'circle-dot')} ${status(g)}</span>
  ${g.status === 'open' ? `<button class="plain ${saved ? 'saved' : ''}" data-save="${g.id}" aria-pressed="${saved}" aria-label="${t('Save gig', 'Guardar trabajo')}">${icon('bookmark')}</button>` : ''}</div></div>
  <div class="offer"><span class="tile ${g.category}">${icon(category[g.category])}</span>
   <div class="summary"><button class="heading" data-gig="${g.id}">${title(g)}</button><span class="sub">${g.minutes} min · ${t('Fixed pay', 'Pago fijo')}</span></div>
   <strong>${money(g.amount)}</strong></div>
  <div class="spread foot"><button class="plain" data-gig="${g.id}">${icon('message-circle')} ${g.comments.length || ''} ${t('Discussion', 'Conversación')}</button>
  <button class="text" data-gig="${g.id}">${t('View gig', 'Ver trabajo')} ${icon('arrow-right')}</button></div></article>`;
}
function visible() {
  const q = search.trim().toLowerCase();
  return s.gigs
    .filter(
      (g) =>
        g.status === 'open' &&
        g.expires > Date.now() &&
        (tab === 'saved'
          ? s.saved.includes(g.id)
          : tab === 'remote'
            ? g.miles === null
            : tab === 'all' || (g.miles !== null && g.miles <= [1, 3, 5, 10, 500][radius])) &&
        [g.title, g.titleEs, g.detail, g.detailEs, g.area, s.people[g.owner]]
          .join(' ')
          .toLowerCase()
          .includes(q)
    )
    .sort((a, b) => (b.fundedAt || b.created) - (a.fundedAt || a.created));
}
const empty = (msg) => `<div class="panel muted">${msg}</div>`;
function feed() {
  return `<section class="hero"><span class="eyebrow">${icon('map-pin')} Tampa, FL</span>
    <h1>${t('In your neighborhood', 'En tu comunidad')}</h1>
    <p>${t('Find paid work or get a hand nearby.', 'Encuentra trabajo o pide ayuda cerca de ti.')}</p>
    ${button('post', t('Post a gig', 'Publicar trabajo'), 'plus', 'btn primary')}</section>
    <div class="toolbar spread"><div class="tabs">${[
      ['near', t('Nearby', 'Cerca')],
      ['all', t('Global', 'Global')],
      ['remote', t('Remote', 'En línea')],
      ['saved', t('Saved', 'Guardados')],
    ]
      .map(([key, name]) => `<button data-tab="${key}" aria-pressed="${tab === key}">${name}</button>`)
      .join('')}</div>
    <label class="search">${icon('search')}<input id="query" placeholder="${t('Search gigs', 'Buscar')}" type="search" aria-label="${t('Search gigs', 'Buscar')}" value="${esc(search)}"></label></div>
    <div class="feed-grid"><section><div class="spread count"><b id="count"></b><span class="muted">${t('Newest first', 'Más recientes')}</span></div><div class="stack" id="cards"></div></section>
    <div class="stack side"><section class="panel stack"><div class="spread"><b>${t('Local range', 'Distancia')}</b><span class="tag" id="range"></span></div>
    <input type="range" min="0" max="4" step="1" value="${radius}" id="radius" aria-label="${t('Radius', 'Radio')}">
    <div class="spread"><small>1 mi</small><small>500 mi</small></div>
    <button class="plain alert" data-action="alert" aria-pressed="${alerts}">${icon(alerts ? 'bell-ring' : 'bell')} ${t('Nearby alerts', 'Alertas locales')}<span class="toggle"></span></button>
    <small>${t('While this tab is open. Distances are simulated.', 'Mientras esta pestaña esté abierta. Distancias simuladas.')}</small></section>
    <section class="panel lesson"><span class="eyebrow">UNIIMENTE · FIRE</span><h3>${t('Plan your first savings goal', 'Planea tu primera meta de ahorro')}</h3><button class="text" data-route="learn">${t('Open guide', 'Ver guía')} ${icon('arrow-right')}</button></section>
    <button class="panel spread" data-route="events"><span class="row">${icon('ticket')} ${t('Local events', 'Eventos locales')}</span>${icon('chevron-right')}</button></div></div>`;
}
function bindFeed() {
  function update() {
    const items = visible();
    $('#count').textContent =
      items.length + ' ' + (items.length === 1 ? t('gig', 'trabajo') : t('gigs', 'trabajos'));
    $('#range').textContent = [1, 3, 5, 10, 500][radius] + ' mi';
    $('#cards').innerHTML =
      items.map(card).join('') ||
      empty(
        t(
          'No matches. Try Global or change your search.',
          'Sin resultados. Prueba Global o cambia tu búsqueda.'
        )
      );
    icons();
  }
  $('#radius').oninput = (e) => {
    radius = Number(e.target.value);
    tab = 'near';
    document
      .querySelectorAll('[data-tab]')
      .forEach((el) => el.setAttribute('aria-pressed', el.dataset.tab === tab));
    update();
  };
  $('#query').oninput = (e) => {
    search = e.target.value;
    update();
  };
  update();
}
function work() {
  const reviewer = s.actor === 'sam';
  const items = s.gigs.filter((g) =>
    reviewer ? g.status === 'disputed' : g.owner === s.actor || g.worker === s.actor
  );
  return `<div class="stack"><div class="spread"><h1>${reviewer ? t('Disputes', 'Disputas') : t('My gigs', 'Mis trabajos')}</h1>
  ${reviewer ? '' : button('post', t('Post a gig', 'Publicar trabajo'), 'plus', 'btn primary')}</div>
  ${items.map(card).join('') || empty(t('Nothing here yet. Check the live feed or switch demo role.', 'Aún no hay nada. Explora trabajos o cambia de perfil.'))}</div>`;
}

function showGig(id) {
  const g = s.gigs.find((g) => g.id === id);
  if (!g) return close();
  activeGig = id;
  const owner = g.owner === s.actor,
    worker = g.worker === s.actor,
    review = s.actor === 'sam';
  const open = g.status === 'open',
    draft = g.status === 'draft',
    claimed = g.status === 'claimed',
    submitted = g.status === 'submitted',
    disputed = g.status === 'disputed';
  const expired = (open || draft) && Date.now() >= g.expires;
  const action = (name, label, style = 'btn primary') =>
    `<button class="${style}" data-do="${name}">${label}</button>`;
  const form = (name, label, example, more = '') => `<form data-form="${name}" class="stack">
    <label>${label}<input name="text" placeholder="${example}" minlength="${name === 'comment' ? 1 : 3}" maxlength="${name === 'comment' ? 360 : 700}" required></label>
    ${more || `<button class="btn ${name === 'submit' ? 'primary' : ''}">${label}</button>`}</form>`;
  const who = (id) => s.people[id].split(' ')[0];
  const next =
    claimed && !worker
      ? g.worker
      : submitted && !owner
        ? g.owner
        : disputed && !review
          ? 'sam'
          : g.status === 'paid' && owner
            ? g.worker
            : '';
  show(`<section class="stack">
    <h2>${title(g)}</h2><div class="spread"><div class="row">${portrait(g.owner)} ${s.people[g.owner]}</div><span class="tag">${status(g)}</span></div>
    <p>${desc(g)}</p>
    <div class="well stack">
    <div class="spread"><b>${g.minutes} min · ${g.miles === null ? t('Remote', 'En línea') : esc(g.area)}</b><strong>${money(g.amount)}</strong></div>
    <small>${t('No fees. Funds are held until approval or review. Late work can be disputed.', 'Sin comisiones. Los fondos se reservan hasta la aprobación o revisión. Las demoras pueden ir a revisión.')}</small>
    ${g.agent ? `<small>${t('Agent draft · Funding requires the poster’s approval.', 'Borrador de agente · Requiere aprobación del anunciante.')}</small>` : ''}
    ${open || draft ? `<small>${t('Offer ends', 'Vence')} ${date(g.expires)} · ${t('Finish within', 'Termina en')} ${g.minutes + 60} min · ${t('Review within 24h', 'Revisión en 24 h')}</small>` : ''}
    ${g.deadline ? `<small>${t('Due before', 'Antes de')} ${date(g.deadline)}</small>` : ''}
    </div>
    ${meetingPanel(g, ctx())}
    ${g.proof ? `<p><b>${t('Work note', 'Evidencia')}</b> · ${esc(g.proof)}</p>` : ''}
    ${g.reason ? `<p><b>${t('Case', 'Caso')}</b> · ${esc(g.reason)}</p>` : ''}
    ${g.resolution ? `<p><b>${t('Decision', 'Decisión')}</b> · ${esc(g.resolution)}</p>` : ''}
    ${open && !owner && !expired ? action('claim', t('Accept for ', 'Aceptar por ') + money(g.amount)) : ''}
    ${draft && owner && !expired ? action('fund', t('Fund and publish · ', 'Reservar y publicar · ') + money(g.amount)) : ''}
    ${(claimed || disputed) && worker && !g.proof ? form('submit', t('Submit work note', 'Enviar evidencia'), t('Describe what you finished', 'Cuenta qué terminaste')) : ''}
    ${submitted && owner ? action('approve', t('Approve and pay ', 'Aprobar y pagar ') + money(g.amount)) : ''}
    ${next ? button('switch-' + next, t('Try as ', 'Probar como ') + who(next), 'repeat-2') : ''}
    ${((open || draft) && owner) || (claimed && worker) ? action('cancel', t('Cancel and close gig', 'Cancelar y cerrar trabajo'), 'btn') : ''}
    ${expired || (g.deadline && g.deadline <= Date.now()) ? action('expire', expired ? t('Close expired offer', 'Cerrar oferta vencida') : t('Send to review', 'Enviar a revisión'), 'btn') : ''}
    ${(claimed || submitted) && (owner || worker) ? `<details><summary>${t('Report a problem', 'Reportar un problema')}</summary>${form('dispute', t('Request review', 'Solicitar revisión'), t('What went wrong?', '¿Qué pasó?'))}</details>` : ''}
    ${disputed && review ? form('resolve', t('Explain your decision', 'Explica tu decisión'), t('Reason for decision', 'Motivo'), `<div class="row">${g.proof ? `<button value="pay" class="btn primary">${t('Pay worker', 'Pagar')}</button>` : ''}<button value="refund" class="btn">${t('Refund poster', 'Devolver fondos')}</button></div>`) : ''}
    ${g.status === 'paid' && worker ? `<button class="btn primary" data-route="wallet">${t('View receipt in wallet', 'Ver recibo en billetera')}</button>` : ''}
    ${g.comments.map((c) => `<p><b>${s.people[c.actor]}</b> · ${esc(c.text)}</p>`).join('')}
    ${(open && !expired) || ((owner || worker) && (claimed || submitted)) ? form('comment', t('Add public comment', 'Comentar en público'), t('Leave out personal details', 'Evita datos personales')) : ''}
    <details><summary>${t('Agreement fingerprint', 'Huella del acuerdo')}</summary><code>${g.terms}</code></details>
  </section>`);
  bindMeeting(sheet, id, act);
  sheet.querySelectorAll('[data-do]').forEach(
    (el) =>
      (el.onclick = async () => {
        const op = el.dataset.do;
        const ok = await act({ type: 'gig.' + op, id, ...(op === 'claim' ? { terms: g.terms } : {}) });
        if (ok && op === 'approve') {
          const now = s.gigs.find((x) => x.id === id)?.status;
          toast(
            now === 'paid'
              ? t('Payment recorded', 'Pago registrado')
              : t(
                  'The review deadline passed. The money is still held and Sam will review it.',
                  'El plazo de revisión venció. El dinero sigue reservado y Sam lo revisará.'
                )
          );
        }
      })
  );
  sheet.querySelectorAll('form[data-form]').forEach(
    (f) =>
      (f.onsubmit = async (e) => {
        e.preventDefault();
        await act({
          type: 'gig.' + f.dataset.form,
          id,
          text: f.elements.text.value,
          ...(f.dataset.form === 'resolve' ? { pay: e.submitter.value === 'pay' } : {}),
        });
      })
  );
}
function postGig() {
  if (s.actor === 'sam') return;
  show(`<form id="new" class="stack"><h2>${t('Post a gig', 'Publicar trabajo')}</h2>
    <label>${t('Title', 'Título')}<input name="title" minlength="3" maxlength="90" required></label>
    <label>${t('What counts as done?', '¿Qué se debe entregar?')}<input name="detail" minlength="3" maxlength="700" required></label>
    <div class="row"><label>${t('Pay ($)', 'Pago ($)')}<input name="pay" type="number" min=".01" max="500" step=".01" required></label>
    <label>${t('Minutes', 'Minutos')}<input name="minutes" type="number" min="5" max="1440" value="60" required></label></div>
    <label class="row"><input type="checkbox" name="remote">${t('Online work', 'Trabajo en línea')}</label>
    <div class="row" id="local"><label>${t('Neighborhood', 'Barrio')}<input name="area" value="Tampa" minlength="2" maxlength="80" required></label><label>${t('Demo miles', 'Millas de prueba')}<input type="number" name="miles" min="0" max="500" step=".1" value="1" required></label></div>
    <label class="row"><input type="checkbox" name="agent">${t('Stage an agent draft (up to $100)', 'Guardar borrador de agente (máx. $100)')}</label>
    <small>${t('Posting reserves the full amount for 24h. Drafts need separate approval. Use fictional details.', 'Se reserva el pago por 24 h. Aprueba los borradores por separado. Usa datos ficticios.')}</small>
    <button class="btn primary" id="publish">${t('Reserve and publish', 'Reservar y publicar')}</button></form>`);
  const f = $('#new'),
    el = f.elements;
  el.remote.onchange = () => {
    $('#local').hidden = el.miles.disabled = el.area.disabled = el.remote.checked;
  };
  el.agent.onchange = () => {
    $('#publish').textContent = el.agent.checked
      ? t('Save draft', 'Guardar borrador')
      : t('Reserve and publish', 'Reservar y publicar');
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (
      await act({
        type: 'gig.post',
        title: el.title.value,
        detail: el.detail.value,
        amount: Math.round(el.pay.value * 100),
        area: el.remote.checked ? 'Online' : el.area.value,
        miles: el.remote.checked ? null : Number(el.miles.value),
        minutes: Number(el.minutes.value),
        agent: el.agent.checked,
      })
    )
      go('work');
  };
}
const receipts = () =>
  s.receipts.filter((r) => r.amount || r.type === 'gig.claim' || r.type === 'event.checkin').reverse();
const actions = () => ({
  'gig.claim': t('Gig accepted', 'Trabajo aceptado'),
  'gig.approve': t('Work paid', 'Trabajo pagado'),
  'gig.post': t('Budget held', 'Fondos reservados'),
  'gig.cancel': t('Gig cancelled', 'Trabajo cancelado'),
  'gig.resolve': t('Case closed', 'Caso cerrado'),
  'gig.expire': t('Offer expired', 'Oferta vencida'),
  'group.contribute': t('Contribution', 'Aporte'),
  'group.vote': t('Group payment', 'Pago de grupo'),
  'pos.pay': t('Checkout', 'Cobro'),
  'event.buy': t('Pass reserved', 'Entrada reservada'),
  'event.checkin': t('Admission', 'Entrada usada'),
  'event.cancel': t('Event cancelled', 'Evento cancelado'),
  'event.refund': t('Ticket refund', 'Reembolso'),
  'play.host': t('Prize held', 'Premio reservado'),
  'play.move': t('Game over', 'Partida terminada'),
  'play.expire': t('Game expired', 'Partida vencida'),
  'save.deposit': t('Set aside', 'Ahorro'),
  'save.withdraw': t('Released savings', 'Ahorro liberado'),
});
function wallet() {
  return `<section class="stack"><h1>${t('Wallet', 'Billetera')}</h1>
    <div class="panel stack"><div class="spread totals">${[
      [t('Available', 'Disponible'), s.me.balance],
      [t('Earned on gigs', 'Ganado en trabajos'), s.earned],
      [t('Set aside', 'Ahorrado'), s.me.savings],
    ]
      .map(([k, v]) => `<div><small>${k}</small><strong>${money(v)}</strong></div>`)
      .join('')}</div>
    <div class="row wrap">${button('reserve', t('Set aside', 'Ahorrar'), 'piggy-bank', 'btn primary')}${s.me.savings ? button('withdraw', t('Move back', 'Devolver'), 'undo-2') : ''}<button class="btn" data-route="merchant">${icon('qr-code')} ${t('Pay or request', 'Pagar o cobrar')}</button></div>
    <small>${t('Practice balances only. No deposits, cash-outs or fees.', 'Solo simulación. Sin depósitos, retiros ni comisiones.')}</small></div>
    <h2>${t('Signed receipts', 'Recibos firmados')}</h2>
    <div class="panel">${
      receipts()
        .map(
          (r) =>
            `<button class="line spread" data-receipt="${r.version}"><span>${actions()[r.type] || esc(r.type)}<small class="sub">${date(r.time)} · ${esc(r.ref)}</small></span><span class="row">${r.amount ? money(r.amount) : ''}${icon('chevron-right')}</span></button>`
        )
        .join('') ||
      t('Your first transaction will appear here.', 'Aquí aparecerá tu primera transacción.')
    }</div>
    <details><summary>${t('Local issuer fingerprint', 'Huella del emisor local')}</summary><code>${s.fingerprint}</code></details></section>`;
}
async function verify(r) {
  try {
    const decode = (x) =>
      Uint8Array.from(atob(x.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
    const der = decode(r.publicKey);
    const hex = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', der)), (v) =>
      v.toString(16).padStart(2, '0')
    ).join('');
    if (hex !== grant.fingerprint || r.fingerprint !== hex) return false;
    const key = await crypto.subtle.importKey('spki', der, 'Ed25519', false, ['verify']);
    const { signature, ...body } = r;
    const data = new TextEncoder().encode(JSON.stringify(body, Object.keys(body).sort()));
    return await crypto.subtle.verify('Ed25519', key, decode(signature), data);
  } catch {
    return false;
  }
}
async function receipt(version) {
  const r = s.receipts.find((x) => x.version === version);
  if (!r) return;
  const valid = await verify(r);
  const eligible =
    valid &&
    r.subject === s.actor &&
    (r.type === 'gig.approve' ||
      (r.type === 'event.buy' &&
        s.events.some(
          (e) =>
            e.status === 'open' &&
            e.passes.some(
              (p) =>
                p.id === r.ref &&
                p.status !== 'refunded' &&
                (p.status === 'used' || Date.now() < e.starts + 14400000)
            )
        )));
  show(`<div class="stack"><h2>${actions()[r.type] || esc(r.type)} ${r.amount ? money(r.amount) : ''}</h2>
   <p>${valid ? t('Signature verified on this device', 'Firma verificada en este dispositivo') : t('Unable to verify', 'No se pudo verificar')} · Ed25519</p>
   <small>${t('Local record only. This cannot prove real work or payment.', 'Registro local. No demuestra trabajo o pago real.')}</small>
   <code>${esc(r.signature)}</code><button class="btn" id="export">${icon('download')} ${t('Export receipt', 'Exportar recibo')}</button>
   ${eligible ? `<button class="btn primary" id="attest">${t('Test NFT in local Ethereum VM', 'Probar NFT en Ethereum local')}</button><p id="result"></p>` : ''}</div>`);
  $('#export').onclick = () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' })
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'receipt-' + version + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  if (eligible)
    $('#attest').onclick = async (e) => {
      const out = $('#result');
      e.target.disabled = true;
      out.textContent = t('Running locally…', 'Ejecutando…');
      try {
        const value = await request('/attest', { version });
        out.textContent =
          t('Temporary ERC-721 · ', 'ERC-721 temporal · ') +
          (value.status === 'issued' ? t('issued', 'emitido') : t('used', 'usado')) +
          ' · ' +
          value.tokenId;
      } catch (ex) {
        out.textContent = ex.message;
      } finally {
        e.target.disabled = false;
      }
    };
}
function reserve(withdraw) {
  const label = withdraw ? t('Move back', 'Devolver') : t('Set aside', 'Ahorrar');
  show(
    `<form id="save" class="stack"><h2>${label}</h2><label>${t('Practice amount ($)', 'Valor de prueba ($)')}<input name="amount" type="number" step=".01" min=".01" max="${(withdraw ? s.me.savings : s.me.balance) / 100}" required></label><button class="btn primary">${label}</button></form>`
  );
  $('#save').onsubmit = async (e) => {
    e.preventDefault();
    if (
      await act({
        type: withdraw ? 'save.withdraw' : 'save.deposit',
        amount: Math.round(e.target.elements.amount.value * 100),
      })
    )
      close();
  };
}
function roles() {
  show(`<h2>${t('Switch demo role', 'Cambiar perfil de prueba')}</h2><p>${t('Try both sides of the same transaction. All profiles are fictional.', 'Prueba ambos lados de la transacción. Todos los perfiles son ficticios.')}</p>
    ${Object.entries(s.people)
      .map(
        ([id, name]) =>
          `<button class="line spread" data-action="switch-${id}"><span class="row">${portrait(id)} ${name}</span><small>${{ maya: t('Worker', 'Trabajadora'), nico: t('Poster', 'Anunciante'), lea: t('Host', 'Anfitriona'), sam: t('Reviewer', 'Revisor') }[id]}</small></button>`
      )
      .join('')}`);
}
document.addEventListener('click', async (e) => {
  const el = e.target.closest('a,button');
  if (!el) return;
  const d = el.dataset;
  if ('close' in d) return close();
  if (d.route) {
    e.preventDefault();
    return go(d.route);
  }
  if (d.gig) return showGig(d.gig);
  if (d.save) return act({ type: 'gig.save', id: d.save });
  if (d.tab) {
    tab = d.tab;
    render();
    return;
  }
  if (d.receipt) return receipt(Number(d.receipt));
  if (d.action?.startsWith('switch-')) {
    const id = d.action.slice(7),
      gig = activeGig;
    if (gig) route = 'work';
    await selectRole(id);
    if (gig && s?.actor === id && s.gigs.some((g) => g.id === gig)) showGig(gig);
    return;
  }
  switch (d.action) {
    case 'language':
      es = !es;
      localStorage.language = es ? 'es' : 'en';
      render();
      break;
    case 'alert':
      alerts = !alerts;
      sessionStorage.alerts = String(alerts);
      render();
      break;
    case 'roles':
      roles();
      break;
    case 'reserve':
      reserve(false);
      break;
    case 'withdraw':
      reserve(true);
      break;
    case 'post':
      postGig();
      break;
  }
});
setInterval(async () => {
  if (
    !s ||
    busy ||
    sheet.open ||
    document.hidden ||
    !['feed', 'games', 'work'].includes(route) ||
    document.activeElement.matches('input,textarea,select')
  )
    return;
  const prior = s;
  try {
    const next = await request('/read', { since: s.version });
    if (s !== prior || busy || sheet.open || next.version <= s.version) return;
    if (
      alerts &&
      next.gigs.some(
        (g) =>
          g.status === 'open' &&
          g.miles !== null &&
          g.miles <= [1, 3, 5, 10, 500][radius] &&
          !s.gigs.some((old) => old.id === g.id && old.status === 'open')
      )
    )
      toast(t('A new funded gig nearby', 'Nuevo trabajo con fondos cerca de ti'));
    s = next;
    render();
  } catch (e) {
    if (e.status === 401) err(e);
  }
}, 5000);
selectRole(
  Object.hasOwn({ maya: 1, lea: 1, nico: 1, sam: 1 }, sessionStorage.role) ? sessionStorage.role : 'maya'
);
