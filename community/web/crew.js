const day = 86400000;

function editor({ s, esc, t, money, icon }) {
  const options = Object.keys(s.people).filter((id) => id !== 'sam' && id !== s.actor);
  const person = (id) => esc(s.people[id]);
  return `<details id="crew-new" class="panel">
    <summary>${icon('user-plus')} ${t('Start a crew job', 'Crear trabajo en equipo')}</summary>
    <form class="stack" id="crew-offer">
      <label>${t('Job title', 'Nombre del trabajo')}<input name="title" required maxlength="90" minlength="3" value="${t('Prepare the market table', 'Preparar la mesa del mercado')}"></label>
      <label>${t('Who pays?', '¿Quién paga?')}<select name="owner">${options.map((id) => `<option value="${esc(id)}">${person(id)}</option>`).join('')}</select></label>
      <label>${t('Your task', 'Tu tarea')}<input name="mine" required maxlength="300" minlength="3" value="${t('Arrange the flowers', 'Organizar las flores')}"></label>
      <label>${t('Your pay ($)', 'Tu pago ($)')}<input type="number" name="first" min=".01" max="499.99" step=".01" value="45" required></label>
      <label><span id="crew-partner">${person(options[1])}</span> · ${t('Second task', 'Segunda tarea')}<input name="other" required maxlength="300" minlength="3" value="${t('Set out the price signs', 'Colocar los letreros de precios')}"></label>
      <label>${t('Teammate pay ($)', 'Pago de tu colega ($)')}<input type="number" name="second" min=".01" max="499.99" step=".01" value="35" required></label>
      <strong><output id="crew-total">${money(8000)}</output> · ${t('Total · $500 maximum', 'Total · Máximo $500')}</strong>
      <small>${t('Your proposal confirms your share. Your teammate must agree before the customer can reserve both payments. Each person has 2 hours after funding to send a work note. Late work or payment goes to review.', 'Al proponer aceptas tu parte. Tu colega debe aceptar antes de que el cliente reserve ambos pagos. Cada persona tiene 2 horas desde la reserva para enviar una nota. Los retrasos pasan a revisión.')}</small>
      <button class="btn primary">${t('Agree and invite', 'Aceptar e invitar')}</button>
    </form>
  </details>`;
}

function card(c, { s, esc, t, money, icon }) {
  const payer = c.owner === s.actor;
  const reviewer = s.actor === 'sam';
  const date = (ms) =>
    new Date(ms).toLocaleString(t('en-US', 'es-CO'), { dateStyle: 'short', timeStyle: 'short' });
  const total = money(c.shares.reduce((sum, x) => sum + x.amount, 0));
  const op = (name, member = '') => `data-crew="${name}" data-member="${esc(member)}"`;
  const button = (name, title, member, primary = false) =>
    `<button class="btn${primary ? ' primary' : ''}" ${op(name, member)}>${title}</button>`;
  const form = (name, r, label, extra = '') => `<form class="stack" ${op(name, r.member)}>
    <label>${label}<input name="text" required minlength="3" maxlength="700"></label>
    ${extra || `<button class="btn">${label}</button>`}
  </form>`;
  const status = {
    pending: t('Awaiting consent', 'Falta aceptación'),
    active: t('Funded', 'Con reserva'),
    closed: t('Closed', 'Cerrado'),
    declined: t('Declined', 'Rechazado'),
    expired: t('Expired', 'Vencido'),
    claimed: t('In progress', 'En curso'),
    submitted: t('Awaiting payment', 'Por pagar'),
    disputed: t('In review', 'En revisión'),
    paid: t('Paid', 'Pagado'),
    refunded: t('Refunded', 'Devuelto'),
  };
  const row = (r) => {
    const mine = r.member === s.actor;
    const text =
      r.status === 'invited'
        ? r.acceptedAt !== null
          ? t('Agreed', 'Aceptó')
          : t('Invited', 'Con invitación')
        : status[r.status];
    let controls = '';
    if (c.status === 'active' && (payer || mine || reviewer)) {
      const late = r.deadline !== null && Date.now() >= r.deadline;
      if (mine && !r.proof && ['claimed', 'disputed'].includes(r.status))
        controls += form('submit', r, t('Submit work note', 'Enviar nota de trabajo'));
      if (late) controls += button('expire', t('Send to review', 'Enviar a revisión'), r.member);
      if (payer && r.status === 'submitted' && !late)
        controls += button('pay', t('Pay ', 'Pagar ') + money(r.amount), r.member, true);
      if (['claimed', 'submitted'].includes(r.status))
        controls += `<details><summary>${t('Problem with this share?', '¿Problema con esta parte?')}</summary>${form('dispute', r, t('Request review', 'Pedir revisión'))}</details>`;
      if (r.status === 'disputed') {
        if (r.reviewStarted && Date.now() >= r.reviewStarted + day)
          controls += `<b>${t('Review overdue. Funds still held.', 'Revisión atrasada. Fondos aún reservados.')}</b>`;
        if (reviewer)
          controls += form(
            'resolve',
            r,
            t('Reason for decision', 'Motivo de la decisión'),
            `<div class="row wrap">
            ${r.proof ? `<button class="btn primary" value="pay">${t('Pay worker', 'Pagar')}</button>` : ''}
            <button class="btn" value="refund">${t('Refund customer', 'Reembolsar al cliente')}</button>
          </div>`
          );
        else if (!r.appeals.some((a) => a.by === s.actor))
          controls += form('appeal', r, t('Add a statement', 'Agregar declaración'));
      }
    }
    return `<section class="well stack">
      <div class="spread wrap"><b>${esc(s.people[r.member])} · ${money(r.amount)}</b><span class="tag">${text}</span></div>
      <p>${esc(r.detail)}</p>
      ${r.deadline !== null && c.status === 'active' ? `<small>${t('Due by', 'Plazo')} ${date(r.deadline)}</small>` : ''}
      ${r.proof ? `<p>${t('Work note', 'Nota')} · ${esc(r.proof)}</p>` : ''}
      ${r.reason ? `<p>${t('Case', 'Caso')} · ${esc(r.reason)}</p>` : ''}
      ${(r.appeals ?? []).map((a) => `<p>${esc(s.people[a.by])} · ${esc(a.text)}</p>`).join('')}
      ${r.resolution ? `<p>${t('Decision', 'Decisión')} · ${esc(r.resolution)}</p>` : ''}
      ${controls}
    </section>`;
  };
  let actions = '';
  if (c.status === 'pending') {
    const mine = c.shares.find((r) => r.member === s.actor);
    if (Date.now() >= c.expires)
      actions = button(
        'expire',
        t('Close expired offer', 'Cerrar oferta vencida'),
        c.shares[0].member
      );
    else {
      actions = `<small>${t('Offer ends', 'La oferta vence')} ${date(c.expires)}</small>`;
      if (mine?.acceptedAt === null)
        actions += button('accept', t('Agree to split', 'Aceptar reparto'), '', true);
      if (payer && c.shares.every((r) => r.acceptedAt !== null))
        actions += button('fund', t('Reserve ', 'Reservar ') + total, '', true);
      actions += button('decline', t('Decline or withdraw', 'Rechazar o retirar'));
    }
  }
  return `<article class="panel stack" data-crew-id="${esc(c.id)}">
    <span class="eyebrow">${icon('users')} ${esc(c.id)} · ${status[c.status]}</span>
    <h2>${esc(c.title)}</h2>
    <p>${t('Customer', 'Cliente')} · ${esc(s.people[c.owner])} ${reviewer ? '' : ' · ' + total}</p>
    <small>${t('Two hours to submit a work note after funding. Review each note within 24 hours. Late or disputed shares stay held for an independent decision.', 'Dos horas para enviar la nota tras la reserva. Revisa cada nota en 24 horas. Las partes atrasadas o en disputa quedan reservadas hasta una decisión independiente.')}</small>
    ${c.shares.map(row).join('')}
    ${actions}
    <details><summary>${t('Agreement fingerprint', 'Huella del acuerdo')}</summary><code>${esc(c.digest)}</code></details>
  </article>`;
}

export function crew(ctx) {
  const { s, t } = ctx;
  const reviewer = s.actor === 'sam';
  return `<div class="stack">
    <h1>${reviewer ? t('Crew reviews', 'Revisión de equipos') : t('Crew jobs', 'Trabajos en equipo')}</h1>
    ${reviewer ? '' : editor(ctx)}
    ${s.crews.map((c) => card(c, ctx)).join('') || `<div class="panel muted">${reviewer ? t('No crew disputes.', 'No hay disputas.') : t('Invite a teammate. Agree on the split before starting.', 'Invita a un colega. Acuerden el reparto antes de comenzar.')}</div>`}
  </div>`;
}

export function bindCrew({ s, act, money, t }) {
  const form = document.querySelector('#crew-offer');
  if (form) {
    const el = form.elements;
    const partner = () =>
      Object.keys(s.people).find((id) => ![s.actor, 'sam', el.owner.value].includes(id));
    const cents = (field) => Math.round(field.valueAsNumber * 100);
    form.oninput = () => {
      document.querySelector('#crew-partner').textContent = s.people[partner()];
      const amount = cents(el.first) + cents(el.second);
      document.querySelector('#crew-total').value = Number.isSafeInteger(amount)
        ? money(amount)
        : '—';
      el.second.setCustomValidity(
        amount > 50000 ? t('Maximum $500 total', 'Máximo $500 en total') : ''
      );
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      act({
        type: 'crew.offer',
        title: el.title.value,
        owner: el.owner.value,
        shares: [
          { member: s.actor, detail: el.mine.value, amount: cents(el.first) },
          { member: partner(), detail: el.other.value, amount: cents(el.second) },
        ],
      });
    };
  }
  for (const el of document.querySelectorAll('[data-crew]')) {
    const { crew: op, member } = el.dataset;
    const id = el.closest('[data-crew-id]').dataset.crewId;
    const c = s.crews.find((x) => x.id === id);
    const command = { type: 'crew.' + op, id, ...(member ? { member } : { digest: c.digest }) };
    if (el.tagName === 'FORM')
      el.onsubmit = (e) => {
        e.preventDefault();
        act({
          ...command,
          text: el.elements.text.value,
          ...(op === 'resolve' && { pay: e.submitter?.value === 'pay' }),
        });
      };
    else el.onclick = () => act(command);
  }
}
