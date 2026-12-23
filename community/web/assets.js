const pending = (p) => ['voting', 'inspection', 'confirming'].includes(p.status);
function project(p, { t, s, esc, money }) {
  const buyer = p.eligible.includes(s.actor);
  const name = (id) => esc(s.people[id]);
  const item = s.equipment[p.item];
  const labels = {
    voting: t('Vote & reserve', 'Votar y reservar'),
    inspection: t('Waiting for seller', 'Esperando al vendedor'),
    confirming: t('Inspect before paying', 'Revisar antes de pagar'),
    purchased: t('Shared access', 'Acceso compartido'),
    cancelled: t('Cancelled', 'Cancelado'),
    expired: t('Expired', 'Vencido'),
  };
  const owns = (map, id) => Object.hasOwn(map, id);
  const button = (op, label, cls = 'btn primary') =>
    `<button class="${cls}" data-equipment="${op}">${label}</button>`;
  const actions = [];
  if (pending(p)) {
    if (p.expires <= Date.now())
      actions.push(button('expire', t('Return all holds', 'Devolver todas las reservas')));
    else {
      if (buyer && p.status === 'voting' && !owns(p.pledges, s.actor))
        actions.push(
          button('pledge', t('Vote yes & hold ', 'Votar sí y reservar ') + money(p.share))
        );
      if (!buyer && p.status === 'inspection')
        actions.push(button('show', t('Present for inspection', 'Presentar para revisión')));
      if (buyer && p.status === 'confirming' && !owns(p.confirmed, s.actor))
        actions.push(
          button('confirm', t('I inspected it · approve purchase', 'Lo revisé · aprobar compra'))
        );
      actions.push(
        button('withdraw', t('Decline & refund everyone', 'Rechazar y devolver a todos'), 'btn')
      );
    }
  } else if (buyer && p.status === 'purchased') {
    if (!p.inUse) actions.push(button('borrow', t('Check out item', 'Retirar artículo')));
    else if (p.inUse === s.actor)
      actions.push(button('return', t('Return item', 'Devolver artículo')));
  }
  const date = new Date(p.expires).toLocaleString(t('en-US', 'es-CO'), {
    dateStyle: 'short',
    timeStyle: 'short',
  });
  return `<article class="panel stack" data-project="${p.id}">
    <div class="spread wrap"><span class="eyebrow">${labels[p.status]}</span><strong>${money(p.total)}</strong></div>
    <h2>${t(item.en, item.es)}</h2>
    <div>${t('Seller', 'Vendedor')} · ${name(p.seller)}<small class="sub">${t('Excluded from voting and access', 'Sin voto ni derecho de uso')}</small></div>
    <div class="well stack">
      ${p.eligible.map((id) => `<div class="spread wrap"><b>${name(id)}</b><span>${money(p.share)} · ${p.refunded?.includes(id) ? t('Returned', 'Devuelto') : p.status === 'purchased' ? t('Paid', 'Pagado') : owns(p.confirmed, id) ? t('Inspected', 'Revisado') : owns(p.pledges, id) ? t('Held', 'Reservado') : p.refunded ? t('No charge', 'Sin cobro') : t('Pending', 'Pendiente')}</span></div>`).join('')}
      ${pending(p) ? `<small>${t('Deadline', 'Plazo')} · ${date}</small>` : ''}
    </div>
    ${pending(p) ? `<small>${t('Everyone reserves their own share. Only then does the seller see the buyer list and present the item. Payment requires a second approval from every buyer. Before payment, anyone here may end the proposal for a full refund.', 'Cada comprador reserva su parte. Solo entonces el vendedor ve la lista de compradores y presenta el artículo. Para pagar, cada comprador debe volver a aprobar. Antes del pago cualquiera puede cancelar y todos recuperan su dinero.')}</small>` : ''}
    ${
      buyer && p.status === 'purchased'
        ? `<b>${p.inUse ? t('In use by ', 'En uso por ') + name(p.inUse) : t('Available to borrow', 'Disponible para retirar')}</b>
      <details><summary>${t('Access records', 'Registros de acceso')} · ${p.rights.length}</summary>${p.rights.map((r, i) => `<p>${i + 1}. ${name(r.holder)} · ${t('Shared use', 'Uso compartido')}</p><code>${r.id}</code>`).join('')}</details>`
        : ''
    }
    <div class="row wrap">${actions.join('')}</div>
    <details><summary>${t('Terms and record', 'Acuerdo y registro')}</summary>
      <code>${esc(p.charter)}</code><p>${t('Signed reference', 'Referencia firmada')}</p><code>${p.id}</code>
      ${p.log.map((e) => `<p>${name(e.actor)} · ${esc(e.action)} · ${new Date(e.time).toLocaleString()}</p>`).join('')}
    </details>
  </article>`;
}

export function assets(ctx) {
  const { s, t, esc, money, icon } = ctx;
  const groups = s.groups.filter((g) => g.members.includes(s.actor) && g.members.length >= 2);
  return `<section class="stack">
    <div class="spread wrap"><h1>${t('Shared equipment', 'Equipo compartido')}</h1><button class="btn" data-route="groups">${icon('users')}${t('Groups', 'Grupos')}</button></div>
    <div class="panel stack">
      <h2>${t('Buy a tool together', 'Comprar una herramienta en grupo')}</h2>
      <p>${t('One private use pass per buyer, one borrower at a time. Simulation only. No resale, cash value, profits or legal title.', 'Un pase privado por comprador. Solo una persona puede usarlo a la vez. Simulación sin reventa, valor monetario, ganancias ni título legal.')}</p>
      ${
        groups.length
          ? `<form class="stack" id="buy-together">
        <label>${t('Group', 'Grupo')}<select name="group">${groups.map((g) => `<option value="${esc(g.id)}">${esc(g.title)}</option>`).join('')}</select></label>
        <label>${t('Equipment', 'Equipo')}<select name="equipment">${Object.entries(s.equipment)
          .map(([id, x]) => `<option value="${id}">${t(x.en, x.es)} · ${money(x.price)}</option>`)
          .join('')}</select></label>
        <label>${t('Seller', 'Vendedor')}<select name="seller" required></select></label>
        <small id="preview-equipment" aria-live="polite"></small>
        <button class="btn primary">${t('Propose purchase', 'Proponer compra')}</button>
      </form>`
          : `<small>${t('Join a group with at least two buyers to propose a purchase.', 'Únete a un grupo con al menos dos compradores para proponer una compra.')}</small>`
      }
    </div>
    ${s.assets.map((p) => project(p, ctx)).join('')}
  </section>`;
}

export function bindAssets({ s, t, act, esc, money }) {
  const f = document.querySelector('#buy-together');
  if (f) {
    const el = f.elements;
    const group = () => s.groups.find((g) => g.id === el.group.value);
    const preview = () => {
      const buyers = group().members.filter((id) => id !== el.seller.value);
      const amount = s.equipment[el.equipment.value].price / buyers.length;
      document.querySelector('#preview-equipment').textContent =
        buyers.map((id) => s.people[id]).join(' + ') +
        ' · ' +
        money(amount) +
        t(' each. No charge to propose.', ' por persona. Proponer no cuesta.');
    };
    el.group.onchange = () => {
      el.seller.innerHTML = Object.keys(s.people)
        .filter(
          (id) =>
            id !== s.actor && id !== 'sam' && group().members.filter((x) => x !== id).length >= 2
        )
        .map((id) => `<option value="${esc(id)}">${esc(s.people[id])}</option>`)
        .join('');
      preview();
    };
    el.seller.onchange = el.equipment.onchange = preview;
    el.group.onchange();
    f.onsubmit = (e) => {
      e.preventDefault();
      act({
        type: 'asset.propose',
        group: el.group.value,
        item: el.equipment.value,
        seller: el.seller.value,
      });
    };
  }
  document.querySelectorAll('[data-equipment]').forEach((b) => {
    b.onclick = () =>
      act({
        type: 'asset.' + b.dataset.equipment,
        id: b.closest('[data-project]').dataset.project,
      });
  });
}
