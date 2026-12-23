import qrcode from '/qr.js';

const current = (d) => d.versions.at(-1);
const when = (time, t) =>
  new Date(time).toLocaleString(t('en-US', 'es-CO'), {
    dateStyle: 'short',
    timeStyle: 'short',
  });

export function startDeal(ctx, counterpartyId, d = null, byCode = false) {
  const { s, t, esc, show, act, go } = ctx;
  const v = d && current(d);
  const options = Object.keys(s.people).filter((id) => id !== 'sam' && id !== s.actor);
  const other = d ? d.members.find((id) => id !== s.actor) : counterpartyId;
  const pay = (v?.payer ?? s.actor) === s.actor;
  show(`<form class="stack" id="deal-editor">
    <h2>${d ? t('Change the terms', 'Cambiar las condiciones') : t('Make a deal', 'Hacer un trato')}</h2>
    <label>${t('With whom?', '¿Con quién?')}
      <select name="other" required ${d ? 'disabled' : ''}>
        <option value="">${t('Choose a person', 'Elige una persona')}</option>
        ${options.map((id) => `<option value="${esc(id)}" ${id === other ? 'selected' : ''}>${esc(s.people[id])}</option>`).join('')}
      </select>
    </label>
    <label>${t('Who pays?', '¿Quién paga?')}<select name="payer">
      <option value="me" ${pay ? 'selected' : ''}>${t('I pay', 'Yo pago')}</option>
      <option value="them" ${!pay ? 'selected' : ''}>${t('I provide the item or service', 'Yo entrego el artículo o servicio')}</option>
    </select></label>
    <label>${t('What did you agree to?', '¿Qué acordaron?')}
      <input name="title" value="${esc(v?.title)}" required minlength="3" maxlength="90" placeholder="${t('Move the couch for $75', 'Mover el sofá por $75')}">
    </label>
    <label>${t('How will you know it’s done?', '¿Cómo sabrán que está listo?')}
      <input name="detail" value="${esc(v?.detail)}" required minlength="3" maxlength="700" placeholder="${t('Confirm handoff in the lobby', 'Confirmar entrega en el vestíbulo')}">
    </label>
    <div class="row">
      <label>${t('Total (USD)', 'Total (USD)')}<input type="number" min="0" max="500" step="0.01" name="amount" value="${v ? v.amount / 100 : ''}" required></label>
      <label>${t('Minutes', 'Minutos')}<input type="number" min="5" max="1440" name="minutes" value="${v?.minutes ?? 60}" required></label>
    </div>
    <label class="row"><input type="checkbox" name="remote" ${v?.remote ? 'checked' : ''}>${t('Remote', 'En línea')}</label>
    <small>${t('No funds move yet. The amount field governs. Enter 0 for a record only. Each change requires both people to confirm again.', 'Aún no se mueve dinero. Rige el campo de total. Ingresa 0 para solo dejar constancia. Cada cambio requiere otra confirmación de ambos.')}</small>
    <button class="btn primary">${d ? t('Propose changes', 'Proponer cambios') : byCode ? t('Create private code', 'Crear código privado') : t('Send proposal', 'Enviar propuesta')}</button>
  </form>`);
  const f = document.querySelector('#deal-editor');
  const el = f.elements;
  // Suggest an unambiguous amount once. The numeric field always governs.
  el.title.onchange = () => {
    const amounts = [...el.title.value.matchAll(/\$\s*(\d+(?:[.,]\d{1,2})?)(?![\d,.])/g)];
    if (!el.amount.value && amounts.length === 1) el.amount.value = amounts[0][1].replace(',', '.');
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const cmd = d
      ? { type: 'deal.edit', id: d.id, digest: v.digest }
      : { type: 'deal.propose', other: el.other.value, byCode };
    if (
      await act({
        ...cmd,
        payer: el.payer.value === 'me' ? s.actor : el.other.value,
        title: el.title.value,
        detail: el.detail.value,
        amount: Math.round(el.amount.valueAsNumber * 100),
        minutes: el.minutes.valueAsNumber,
        remote: el.remote.checked,
      })
    )
      go('deals');
  };
}

function pair(d, { t, esc }) {
  const qr = qrcode(0, 'M');
  qr.addData(d.code, 'Byte');
  qr.make();
  return `<div class="well stack"><div class="share-code">${qr.createSvgTag({ cellSize: 4, scalable: true })}</div>
    <code class="meet-code">${esc(d.code)}</code>
    <small>${t('Scan with a QR reader or copy this code. Only the chosen person can open it. Expires', 'Escanea con un lector QR o copia este código. Solo la persona elegida puede abrirlo. Vence')} ${when(d.codeExpires, t)}</small></div>`;
}

function card(d, ctx) {
  const { s, t, esc, money } = ctx;
  const v = current(d);
  const name = (id) => esc(s.people[id]);
  const other = d.members.find((id) => id !== s.actor);
  const providerReady = v.approvals.length === 1;
  const open = d.status === 'open';
  const expired =
    (open || d.status === 'invited') && Date.now() >= (open ? d.expires : d.codeExpires);
  const gig = s.gigs.find((g) => g.id === d.gig);
  const status = expired
    ? t('Expired', 'Vencido')
    : d.status === 'declined'
      ? t('Declined', 'Rechazado')
      : d.status === 'recorded'
        ? t('Recorded', 'Registrado')
        : gig?.status === 'paid'
          ? t('Paid', 'Pagado')
          : gig?.status === 'refunded'
            ? t('Refunded', 'Devuelto')
            : gig
              ? t('Funds held', 'Saldo reservado')
              : t('No funds held', 'Sin reserva');
  const button = (action, label, css = 'btn') =>
    `<button class="${css}" data-deal-action="${action}">${label}</button>`;
  const next = providerReady ? v.payer : v.worker;
  const prompt =
    providerReady && v.amount
      ? t('Confirm & hold ', 'Confirmar y reservar ') + money(v.amount)
      : t('Accept version ', 'Aceptar versión ') + v.number;
  return `<article class="panel stack" data-deal="${esc(d.id)}">
    <div class="spread wrap"><span class="eyebrow">${name(other)} · v${v.number}</span><span class="tag">${status}</span></div>
    <h2>${esc(v.title)}</h2>
    <div class="well stack">
      <div class="spread wrap"><b>${name(v.payer)} → ${name(v.worker)}</b><strong>${money(v.amount)} USD</strong></div>
      <b>${v.remote ? t('Remote', 'En línea') : t('Local', 'En persona')} · ${v.minutes} min</b>
      <p>${esc(v.detail)}</p>
      <small>${t('Original wording and displayed total govern. No fees.', 'Rigen el texto original y el total mostrado. Sin comisiones.')}</small>
      <small>${
        v.amount
          ? t(
              'Provider accepts first. Payer reserves the full amount. Submit a work note within ',
              'Quien entrega acepta primero. Quien paga reserva el total. Envía evidencia en '
            ) +
            (v.minutes + 60) +
            t(
              ' min of funding. Payer has 24h to approve. Provider cancellation refunds the payer. Delays or disputes go to review for payment or refund.',
              ' min desde la reserva. Hay 24 h para aprobar. Si quien entrega cancela, se devuelve el pago. Retrasos o disputas pasan a revisión para pagar o reembolsar.'
            )
          : t(
              'Record only. No hold, payout or financial review.',
              'Solo constancia. Sin reserva, pago ni revisión financiera.'
            )
      }</small>
    </div>
    ${!expired && d.code ? pair(d, ctx) : ''}
    ${
      !expired && open
        ? `<small>${t('Waiting for', 'Esperando a')} ${name(next)} · ${t('Ends', 'Vence')} ${when(d.expires, t)}</small>
      <div class="row wrap">
        ${next === s.actor ? button('accept', prompt, 'btn primary') : ''}
        ${button('edit', t('Propose changes', 'Proponer cambios'))}
        ${button('decline', t('Decline', 'Rechazar'), 'text')}
      </div>`
        : ''
    }
    ${d.code && !expired ? button('decline', t('Revoke invitation', 'Revocar invitación')) : ''}
    ${gig ? `<button class="btn primary" data-gig="${esc(gig.id)}">${t('Open work & review', 'Ver trabajo y revisión')}</button>` : ''}
    ${d.messages.map((m) => `<p><b>${name(m.actor)}</b> · v${m.version} · ${esc(m.text)}</p>`).join('')}
    ${!expired && open ? `<form class="row"><label>${t('Private message · terms stay the same', 'Mensaje privado · sin cambiar las condiciones')}<input name="message" maxlength="360" required></label><button class="btn">${t('Send', 'Enviar')}</button></form>` : ''}
    <details><summary>${t('Agreement history', 'Historial del acuerdo')}</summary>
      ${d.versions
        .map(
          (
            version
          ) => `<p>v${version.number} · ${name(version.proposer)} · ${esc(version.title)} · ${money(version.amount)} · ${esc(version.detail)}</p>
        ${version.approvals.map((a) => `<small>${name(a.actor)} · ${when(a.time, t)}</small>`).join(' · ')}`
        )
        .join('')}
      <code>${v.digest}</code>
      ${
        v.approvals.length
          ? `<small class="sub">${t('Exports include both account IDs. Full terms also include your description. Copies cannot be recalled.', 'La descarga incluye ambos identificadores. El texto completo incluye la descripción. No se pueden retirar las copias.')}</small>
        <div class="row wrap">${button('export', t('Receipts only', 'Solo recibos'))}${button('full', t('With terms', 'Con condiciones'))}</div>`
          : ''
      }
    </details>
  </article>`;
}

export function deals(ctx) {
  const { s, t, icon } = ctx;
  return `<div class="stack">
    <div class="spread wrap"><h1>${t('Agreements', 'Acuerdos')}</h1>
      <button class="btn primary" id="make-deal">${icon('handshake')}${t('Make a deal', 'Hacer un trato')}</button></div>
    <div class="panel stack">
      <h3>${t('Meeting in person?', '¿Están en persona?')}</h3>
      <p>${t('Share a private code or open one you received. A code never authorizes payment.', 'Comparte un código privado o abre el que recibiste. El código nunca autoriza pagos.')}</p>
      <div class="row wrap"><button class="btn" id="invite-deal">${icon('qr-code')}${t('Invite by code', 'Invitar con código')}</button>
      <button class="btn" id="join-deal">${t('Enter code', 'Ingresar código')}</button></div>
    </div>
    ${s.deals.map((d) => card(d, ctx)).join('')}
  </div>`;
}

function join({ show, t, act, go }) {
  const nfc = 'NDEFReader' in window && window.isSecureContext;
  show(`<form class="stack" id="pair-deal">
    <label>${t('Invitation code', 'Código de invitación')}<input name="code" minlength="22" maxlength="22" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>
    ${nfc ? `<button type="button" class="btn" id="read-tag">${t('Read NFC tag', 'Leer etiqueta NFC')}</button>` : `<small>${t('NFC unavailable. Paste the QR text or type the code.', 'NFC no disponible. Pega el texto del QR o escribe el código.')}</small>`}
    <button class="btn primary">${t('Review invitation', 'Revisar invitación')}</button>
  </form>`);
  const f = document.querySelector('#pair-deal');
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (await act({ type: 'deal.join', code: f.elements.code.value.trim() })) go('deals');
  };
  if (!nfc) return;
  // Only read an explicitly presented text tag. No write, URL or automatic action.
  const button = document.querySelector('#read-tag');
  button.onclick = async () => {
    const ctrl = new AbortController();
    const stop = () => ctrl.abort();
    const fail = () => {
      stop();
      button.textContent = t('Read failed. Enter the code.', 'Error. Ingresa el código.');
    };
    button.disabled = true;
    f.closest('dialog').addEventListener('close', stop, { once: true });
    try {
      const reader = new NDEFReader();
      reader.onreadingerror = fail;
      reader.onreading = ({ message }) => {
        const record = message.records[0];
        if (message.records.length !== 1 || record.recordType !== 'text' || !record.data)
          return fail();
        const code = new TextDecoder().decode(record.data);
        if (!/^[A-Za-z0-9_-]{22}$/.test(code)) return fail();
        f.elements.code.value = code;
        stop();
      };
      await reader.scan({ signal: ctrl.signal });
    } catch {
      fail();
    }
  };
}

function download(s, d, full) {
  const receipts = s.receipts.filter(
    (r) => r.type === 'deal.accept' && r.ref === current(d).digest
  );
  const packet = { receipts, ...(full ? { commitment: d.commitment } : {}) };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(packet, null, 2)], { type: 'application/json' })
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = d.id + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function bindDeals(ctx) {
  const { s, act } = ctx;
  document.querySelector('#make-deal').onclick = () => startDeal(ctx);
  document.querySelector('#invite-deal').onclick = () => startDeal(ctx, null, null, true);
  document.querySelector('#join-deal').onclick = () => join(ctx);
  document.querySelectorAll('[data-deal]').forEach((el) => {
    const d = s.deals.find((x) => x.id === el.dataset.deal);
    const cmd = (op) => ({ type: 'deal.' + op, id: d.id, digest: current(d).digest });
    el.querySelectorAll('[data-deal-action]').forEach((button) => {
      button.onclick = () => {
        const op = button.dataset.dealAction;
        if (op === 'edit') return startDeal(ctx, null, d);
        if (['export', 'full'].includes(op)) return download(s, d, op === 'full');
        return act(cmd(op));
      };
    });
    const f = el.querySelector('form');
    if (f)
      f.onsubmit = async (e) => {
        e.preventDefault();
        await act({ ...cmd('message'), text: f.elements.message.value });
      };
  });
}
