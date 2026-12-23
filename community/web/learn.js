// All calculator data stays in page memory. The only optional tab storage
// is a short-lived choice and two flags for a synthetic participant.
const choices = [
  ['local', 'map-pin', 'Find nearby work', 'Buscar trabajo cerca'],
  ['remote', 'laptop', 'Work online', 'Trabajar en línea'],
  ['groups', 'users', 'Join a group', 'Unirme a un grupo'],
  ['merchant', 'store', 'Sell in person', 'Vender en persona'],
  ['post', 'plus', 'Hire a neighbor', 'Contratar a alguien'],
  ['wallet', 'wallet', 'Set money aside', 'Separar ahorros'],
];
const roles = ['maya', 'nico', 'lea'];
const key = (actor) => 'ps.lesson.v1.' + actor;
const duration = 30 * 60_000;
const isWork = (lane) => ['local', 'remote'].includes(lane);
const validLane = (lane) => choices.some(([id]) => id === lane);
const tab = () => {
  try {
    return globalThis.sessionStorage;
  } catch {
    return null;
  }
};
const examples = ['300', '60', '8'];
const plans = new Map();

function cents(input) {
  const match = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(String(input).trim());
  return match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : NaN;
}

export function plan(goal, saved, weeks) {
  const target = cents(goal),
    existing = cents(saved);
  if (!(target > 0) || !(existing >= 0) || !/^[1-9]\d{0,2}$/.test(weeks) || weeks > 104) return null;
  const gap = Math.max(0, target - existing);
  return { gap, weekly: Math.ceil(gap / Number(weeks)) };
}

export function withdraw(actor, storage = tab()) {
  if (!roles.includes(actor) || !storage) return false;
  try {
    storage.removeItem(key(actor));
    return true;
  } catch {
    return false;
  }
}

function save(actor, data, storage) {
  try {
    storage.setItem(key(actor), JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function readChoice(actor, storage = tab(), now = Date.now()) {
  if (!roles.includes(actor) || !storage) return null;
  try {
    const raw = storage.getItem(key(actor));
    if (raw === null) return null;
    const p = JSON.parse(raw);
    if (
      p &&
      validLane(p.lane) &&
      Number.isSafeInteger(p.since) &&
      p.since <= now &&
      now - p.since < duration &&
      typeof p.feedback === 'boolean' &&
      typeof p.done === 'boolean' &&
      (!p.feedback || isWork(p.lane)) &&
      (!p.done || p.feedback) &&
      Object.keys(p).length === 4
    )
      return p;
  } catch {
    /* Malformed or unavailable preferences cannot grant consent. */
  }
  withdraw(actor, storage);
  return null;
}

export function consent(actor, lane, accepted, feedback, storage = tab(), now = Date.now()) {
  if (
    !roles.includes(actor) ||
    !validLane(lane) ||
    accepted !== true ||
    typeof feedback !== 'boolean' ||
    (feedback && !isWork(lane)) ||
    readChoice(actor, storage, now)
  )
    return false;
  return save(actor, { lane, since: now, feedback, done: false }, storage);
}

// The server verifies signatures before projection. A receipt counts only
// for a subsequent, directly approved job in the chosen work lane. Never
// copy receipt details, balances or worker evidence into lesson storage.
export function onPaid(s, storage = tab(), now = Date.now()) {
  const p = readChoice(s.actor, storage, now);
  if (!p?.feedback || p.done) return false;
  const found = s.gigs.some(
    (g) =>
      g.worker === s.actor &&
      g.status === 'paid' &&
      (g.miles === null) === (p.lane === 'remote') &&
      !g.reviewedBy &&
      !g.reason &&
      g.claimedAt > p.since &&
      g.closedAt >= g.claimedAt &&
      g.closedAt <= now &&
      s.receipts?.some(
        (r) =>
          r.type === 'gig.approve' &&
          r.actor === g.owner &&
          r.subject === s.actor &&
          r.ref === g.id &&
          r.amount === g.amount &&
          r.time === g.closedAt &&
          Boolean(r.signature)
      )
  );
  return found && save(s.actor, { ...p, done: true }, storage);
}

export function tally(storage = tab(), now = Date.now()) {
  return roles.filter((role) => readChoice(role, storage, now)?.done).length;
}

function result({ t, money }, inputs) {
  const value = plan(...inputs);
  if (!value)
    return t(
      'Use positive goals, nonnegative savings and 1–104 whole weeks. No thousands separators.',
      'Usa una meta positiva, ahorros desde cero y de 1 a 104 semanas enteras. Sin separador de miles.'
    );
  if (!value.gap)
    return t('Goal reached. No additional savings needed.', 'Meta cumplida. Ya tienes lo necesario.');
  return `<strong>${money(value.weekly)} ${t('a week', 'por semana')}</strong>
    <span>${money(value.gap)} ${t('left to save', 'por ahorrar')}</span>`;
}

function nextStep({ t, s, icon }, p) {
  if (s.actor === 'sam') return '';
  if (p) {
    const [, symbol, en, es] = choices.find(([id]) => id === p.lane);
    return `<section class="panel stack">
      <h2>${t('Your next step', 'Tu siguiente paso')}</h2>
      <div class="row">${icon(symbol)} <strong>${t(en, es)}</strong></div>
      <p>${
        p.feedback
          ? t('First gigs counted in this tab', 'Primeros trabajos contados en esta pestaña') +
            ' · ' +
            tally()
          : t('Outcome counting is off.', 'El conteo de resultados está desactivado.')
      }</p>
      <p class="muted">${t(
        'This choice expires after 30 minutes. Clearing it removes your contribution to this count. Your gigs and receipts stay in PumpStation.',
        'Tu elección vence a los 30 minutos. Al borrarla, se elimina tu aporte al conteo. Tus trabajos y recibos siguen en PumpStation.'
      )}</p>
      <div class="row"><button class="btn primary" id="lf-open">${t('Continue', 'Continuar')}</button>
      <button class="btn" id="lf-forget">${t('Withdraw consent', 'Retirar permiso')}</button></div>
      <p role="status" id="lf-status"></p></section>`;
  }
  return `<section class="panel stack">
    <h2>${t('What would help you next?', '¿Qué te ayudaría ahora?')}</h2>
    <p class="muted">${t(
      'This UNIIMENTE lesson by DALEOBANKS and PumpStation belong to the same project. You can use either independently.',
      'Esta guía de UNIIMENTE por DALEOBANKS y PumpStation son parte del mismo proyecto. Puedes usar cada uno por separado.'
    )}</p>
    <div class="lf-paths" role="radiogroup" aria-label="${t('Next step', 'Siguiente paso')}">
      ${choices
        .map(
          ([lane, symbol, en, es]) => `<label><input type="radio" name="lf-route" value="${lane}">
        ${icon(symbol)}${t(en, es)}</label>`
        )
        .join('')}
    </div>
    <label class="lf-option"><input type="checkbox" id="lf-allow">${t(
      'Use only my choice to open PumpStation. Remember it in this tab for 30 minutes. My amounts stay private.',
      'Usar solo mi elección para abrir PumpStation y recordarla en esta pestaña por 30 minutos. Mis cifras son privadas.'
    )}</label>
    <label class="lf-option" id="lf-extra" hidden><input type="checkbox" id="lf-feedback">${t(
      'Optional. Count my first new gig approved by the poster in this category to tailor the lesson. The count stays in this tab.',
      'Opcional. Contar mi primer trabajo nuevo aprobado directamente en esta categoría para adaptar la guía. El conteo queda en esta pestaña.'
    )}</label>
    <div class="row"><button class="btn primary" id="lf-next" disabled>${t('Open PumpStation', 'Abrir PumpStation')}</button>
    <button class="btn" id="lf-decline">${t('Just learn', 'Solo aprender')}</button></div>
    <p role="status" id="lf-status"></p></section>`;
}

export function learn(ctx) {
  const { t, s, esc, icon } = ctx;
  const p = readChoice(s.actor);
  const values = plans.get(s.actor) ?? examples;
  return `<div class="lf stack">
    <section class="lf-head">
      <span class="eyebrow">UNIIMENTE &nbsp; / &nbsp; DALEOBANKS &nbsp; / &nbsp; FIRE</span>
      <h1>${t('Build a small cushion', 'Crea un ahorro de respaldo')}</h1>
      <p>${t(
        'FIRE means financial independence and early retirement. Start with a smaller question. How much would cover a week between jobs?',
        'FIRE significa independencia financiera y jubilación anticipada. Empieza con algo concreto. ¿Cuánto necesitas para pasar una semana entre trabajos?'
      )}</p>
    </section>
    <div class="lf-grid">
      <section class="panel stack">
        <h2>${t('Your savings target', 'Tu meta de ahorro')}</h2>
        <div class="lf-inputs">${[
          t('Goal ($)', 'Meta ($)'),
          t('Saved ($)', 'Ahorro ($)'),
          t('Weeks', 'Semanas'),
        ]
          .map(
            (label, i) =>
              `<label>${label}<input inputmode="${i === 2 ? 'numeric' : 'decimal'}" autocomplete="off" maxlength="9" value="${esc(values[i])}"></label>`
          )
          .join('')}</div>
        <output class="lf-result" aria-live="polite">${result(ctx, values)}</output>
        <div class="row"><p class="muted">${t('Example amounts. Edits disappear on reload.', 'Cifras de ejemplo. Los cambios se borran al recargar.')}</p>
        <button id="lf-clear" class="btn">${t('Reset', 'Reiniciar')}</button></div>
      </section>
      <section class="panel stack lf-story">
        <span class="eyebrow">${t('A worked example', 'Ejemplo práctico')}</span>
        <h2>${
          p?.done
            ? t('Your first gig cleared', 'Se aprobó tu primer trabajo')
            : t('What stays with you?', '¿Cuánto te queda?')
        }</h2>
        <p>${t(
          'Imagine a $65 gig. Subtract $6 for the bus and $4 for supplies. That leaves $55 before taxes.',
          'Imagina un trabajo de $65. Resta $6 de bus y $4 de materiales. Quedan $55 antes de impuestos.'
        )}</p>
        <p>${t(
          'If you can set aside $15 after essentials, four similar gigs add up to $60 in savings.',
          'Si puedes separar $15 después de cubrir lo básico, cuatro trabajos similares suman $60 de ahorro.'
        )}</p>
        ${
          p?.done
            ? `<button class="btn" id="lf-save">${icon('wallet')}${t('Try saving in Wallet', 'Practica en la billetera')}</button>`
            : `<p class="muted">${t('Compare the time, travel and supplies before you accept.', 'Revisa el tiempo, el transporte y los materiales antes de aceptar.')}</p>`
        }
      </section>
    </div>
    ${nextStep(ctx, p)}
  </div>`;
}

export function bindLearn(ctx) {
  const root = document.querySelector('.lf');
  if (!root) return;
  const { t, s, navigate, refresh } = ctx;
  const el = (id) => root.querySelector('#lf-' + id);
  const inputs = [...root.querySelectorAll('.lf-inputs input')];
  function update() {
    const values = inputs.map((i) => i.value);
    plans.set(s.actor, values);
    root.querySelector('output').innerHTML = result(ctx, values);
  }
  for (const input of inputs) input.oninput = update;
  el('clear').onclick = () => {
    inputs.forEach((input, i) => (input.value = examples[i]));
    update();
  };
  const unavailable = () =>
    (el('status').textContent = t(
      'Tab storage unavailable. Browse directly instead.',
      'No hay almacenamiento disponible. Puedes explorar directamente.'
    ));
  if (el('forget')) {
    el('forget').onclick = () => (withdraw(s.actor) ? refresh() : unavailable());
    el('open').onclick = () => {
      const choice = readChoice(s.actor);
      choice ? navigate(choice.lane) : refresh();
    };
    if (el('save')) el('save').onclick = () => navigate('wallet');
  }
  if (!el('next')) return;
  const lane = () => root.querySelector('input[name="lf-route"]:checked')?.value;
  function check() {
    el('extra').hidden = !isWork(lane());
    if (el('extra').hidden) el('feedback').checked = false;
    el('next').disabled = !lane() || !el('allow').checked;
    el('status').textContent = '';
  }
  for (const radio of root.querySelectorAll('input[name="lf-route"]')) radio.onchange = check;
  el('allow').onchange = check;
  el('next').onclick = () => {
    if (consent(s.actor, lane(), el('allow').checked, el('feedback').checked)) navigate(lane());
    else unavailable();
  };
  el('decline').onclick = () => {
    for (const input of root.querySelectorAll('input[type=radio], input[type=checkbox]'))
      input.checked = false;
    check();
    el('status').textContent = t(
      'No choice shared. Keep using the calculator here.',
      'No compartiste nada. Puedes seguir usando la calculadora.'
    );
  };
}
