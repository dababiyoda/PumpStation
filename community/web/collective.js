import qrcode from '/qr.js';

const hour = 3_600_000;
const copy = (ctx, value) => ctx.esc(String(value));
const participants = (s) => Object.keys(s.people).filter((id) => id !== 'sam');

function name(ctx, id) {
  return copy(ctx, ctx.s.people[id]);
}

function options(ctx, ids) {
  return ids.map((id) => `<option value="${id}">${name(ctx, id)}</option>`).join('');
}

function date(ctx, ms) {
  return new Date(ms).toLocaleString(ctx.t('en-US', 'es-CO'), {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function action(type, id, label, primary = false) {
  return `<button type="button" class="btn${primary ? ' primary' : ''}" data-action="${type}" data-ref="${id}">${label}</button>`;
}

function amount(ctx, key = 'amount', max = 1_000_000) {
  return `<label>${ctx.t(key === 'price' ? 'Per seat ($)' : 'Amount ($)', key === 'price' ? 'Por cupo ($)' : 'Monto ($)')}
    <input type="number" inputmode="decimal" name="${key}" step="0.01" min="0.01" required
      max="${Math.min(max, 1_000_000) / 100}" placeholder="0.00"></label>`;
}

function title(label, placeholder) {
  return `<label>${label}<input name="title" maxlength="80" required placeholder="${placeholder}"></label>`;
}

function fold(ctx, summary, body) {
  return `<details class="col-fold"><summary>${summary}${ctx.icon('chevron-down')}</summary>${body}</details>`;
}

function layout(ctx, heading, subtitle, contents) {
  const { s, t } = ctx;
  return `<section class="collective stack"><div class="col-head">
    <h1>${heading}</h1><p class="muted">${subtitle}</p></div>
    ${
      s.actor === 'sam'
        ? `<div class="panel">${t(
            'Switch to a member to use this page. Sam handles disputes only.',
            'Cambia a un perfil de miembro. Sam solo revisa disputas.'
          )}</div>`
        : contents
    }
    </section>`;
}

function vote(ctx, g, p) {
  const { s, t, money, icon } = ctx;
  const yes = Object.values(p.votes).filter(Boolean).length;
  const open = p.status === 'open';
  const expired = Date.now() >= p.expires;
  const status = {
    paid: t('Paid', 'Pagado'),
    rejected: t('Rejected', 'Rechazado'),
    expired: t('Expired', 'Vencido'),
    open: expired ? t('Expired', 'Vencido') : t('Voting', 'En votación'),
  };
  let controls = '';
  if (open && expired) {
    controls = action('group.expire', p.id, t('Close vote', 'Cerrar votación'));
  } else if (open && !p.eligible.includes(s.actor)) {
    controls = t(
      'Only original members other than the recipient can vote.',
      'Solo votan los miembros que ya estaban al proponer el pago, salvo quien lo recibe.'
    );
  } else if (open && Object.hasOwn(p.votes, s.actor)) {
    controls = t(
      'You voted. Waiting for the other members.',
      'Ya votaste. Faltan los demás miembros.'
    );
  } else if (open) {
    controls = `<p>${t(
      'A majority releases the payment immediately. Votes are final.',
      'Al alcanzar la mayoría se paga de inmediato. Los votos son definitivos.'
    )}</p>
      <div class="row">${action('group.yes', p.id, icon('check') + t('Approve', 'Aprobar'), true)}
      ${action('group.no', p.id, t('Reject', 'Rechazar'))}</div>`;
  }
  return `<div class="col-vote col-fields">
    <div class="spread"><strong>${copy(ctx, p.title)}</strong><span class="tag">${status[p.status]}</span></div>
    <div>${money(p.amount)} → ${name(ctx, p.recipient)}</div>
    <div class="muted">${yes}/${p.threshold} ${t('approvals needed', 'aprobaciones necesarias')}
      ${open ? ' · ' + date(ctx, p.expires) : ''}</div>
    ${controls}</div>`;
}

function community(ctx, g) {
  const { s, t, icon, money } = ctx;
  const joined = g.members.includes(s.actor);
  const manager = g.owner === s.actor;
  const members = g.members.map((id) => name(ctx, id)).join(' · ');
  const heading = `<div class="row"><span class="col-emblem">${icon('users')}</span>
    <div><h2>${copy(ctx, g.id === 'c1' ? t(g.title, 'Vecinos de Seminole Heights') : g.title)}</h2><p class="muted">${members}</p></div></div>`;
  if (!joined)
    return `<article class="panel stack"><div class="eyebrow">${t('Invitation from', 'Invitación de')} ${name(ctx, g.owner)}</div>
    ${heading}<p>${t(
      'Join the conversation and vote on shared expenses. Joining is free.',
      'Participa en el chat y vota sobre los gastos compartidos. Entrar es gratis.'
    )}</p>
    <div>${action('group.join', g.id, t('Join group', 'Unirme al grupo'), true)}</div></article>`;
  const possible = participants(s).filter(
    (id) => !g.members.includes(id) && !g.invited.includes(id)
  );
  const recipients = participants(s).filter((id) => g.members.filter((m) => m !== id).length >= 2);
  const drafting =
    g.balance > 0 && recipients.length && !g.proposals.some((p) => p.status === 'open');
  const invite =
    manager && possible.length
      ? fold(
          ctx,
          t('Invite a member', 'Invitar a alguien'),
          `<form data-op="group.invite" class="col-fields"><label>${t('Member', 'Miembro')}
      <select name="user">${options(ctx, possible)}</select></label>
      <button class="btn">${t('Send local invite', 'Invitar en la demo')}</button></form>`
        )
      : '';
  const contribution =
    g.members.length >= 2
      ? fold(
          ctx,
          t('Add to the pool', 'Aportar al fondo'),
          `<form data-op="group.contribute" class="col-fields">
      ${amount(ctx)}<p class="muted">${t(
        'This contribution stays in the group. Members vote on how to use it.',
        'Este aporte se queda en el grupo. Los miembros deciden cómo usarlo.'
      )}</p>
      <button class="btn primary">${t('Confirm contribution', 'Confirmar aporte')}</button></form>`
        )
      : `<p class="muted">${t('A second member must join before funding.', 'Se necesita otro miembro para empezar a aportar.')}</p>`;
  const proposal = drafting
    ? fold(
        ctx,
        t('Propose a payment', 'Proponer un pago'),
        `<form data-op="group.propose" class="col-fields">
      ${title(t('Purpose', 'Motivo'), t('Rent market tables', 'Alquiler de mesas'))}
      <label>${t('Pay to', 'Pagar a')}<select name="recipient">${options(ctx, recipients)}</select></label>
      ${amount(ctx, 'amount', g.balance)}
      <p class="muted">${t(
        '24 hours to vote. A majority of eligible members, at least two, must approve. The recipient cannot vote.',
        'Hay 24 horas para votar. Se requiere una mayoría de al menos dos. Quien recibe el pago no vota.'
      )}</p>
      <button class="btn primary">${t('Start vote', 'Abrir votación')}</button></form>`
      )
    : '';
  return `<article class="panel stack" data-group="${g.id}">
    ${heading}<div class="col-pair">
      <div class="col-fields">
        <div class="col-pool"><span class="eyebrow">${t('Group balance', 'Saldo del grupo')}</span>
          <strong>${money(g.balance)}</strong></div>
        ${contribution}${proposal}${invite}
        ${manager && g.invited.length ? `<p class="muted">${t('Invited', 'Con invitación')} · ${g.invited.map((id) => name(ctx, id)).join(', ')}</p>` : ''}
      </div>
      <div class="col-fields"><h3>${t('Group chat', 'Chat del grupo')}</h3>
        <div class="col-chat">${
          g.chat
            .map(
              (m, i) => `<div><strong>${name(ctx, m.author)}</strong>
          <p>${copy(ctx, g.id === 'c1' && i === 0 ? t(m.text, '¿Alquilamos mesas para el mercado del fin de semana?') : m.text)}</p></div>`
            )
            .join('') ||
          `<p class="muted">${t('What do you need together?', '¿Qué necesitan como grupo?')}</p>`
        }</div>
        <form data-op="group.chat" class="row"><input name="text" required maxlength="500"
          aria-label="${t('Message', 'Mensaje')}" placeholder="${t('Write a message', 'Escribe un mensaje')}">
          <button class="btn primary" aria-label="${t('Send', 'Enviar')}">${icon('send')}</button></form>
      </div>
    </div>
    ${[...g.proposals]
      .reverse()
      .map((p) => vote(ctx, g, p))
      .join('')}
  </article>`;
}

function groups(ctx) {
  const { s, t, icon } = ctx;
  const create = fold(
    ctx,
    icon('plus') + t('Create a group', 'Crear un grupo'),
    `<form class="col-fields" data-op="group.create">
      ${title(t('Group name', 'Nombre del grupo'), t('Weekend crew', 'Equipo del fin de semana'))}
      <button class="btn primary">${t('Create group', 'Crear grupo')}</button></form>`
  );
  return layout(
    ctx,
    t('Groups', 'Grupos'),
    t('Pool funds, talk it over and vote together.', 'Reúnan fondos, conversen y voten en grupo.'),
    create +
      [...s.groups]
        .reverse()
        .map((g) => community(ctx, g))
        .join('')
  );
}

// The host matches the active reference. A scanner shift additionally needs
// the fresh short-lived PIN. Only the holder sees it in the app.
function code(event, pass) {
  return [event.id.slice(1), pass.id.split('-').at(-1), pass.presentation].join('-');
}

function qr(value) {
  const image = qrcode(0, 'M');
  image.addData(value, 'Alphanumeric');
  image.make();
  return image.createSvgTag({ cellSize: 4, scalable: true });
}

function ticket(ctx, e, now) {
  const { s, t, money, icon } = ctx;
  const pass = e.passes[0];
  const open = now >= e.starts - hour && now < e.starts + 4 * hour;
  const ended = now >= e.starts + 4 * hour;
  const refund = action(
    'event.refund',
    e.id,
    t('Refund original buyer', 'Reembolsar al comprador') + ' · ' + money(e.price),
    true
  );
  if (e.given)
    return `<div class="col-fields">
    <b>${t('Gift accepted by ', 'Regalo aceptado por ')}${name(ctx, e.given.holder)}</b>
    ${
      e.given.status === 'refunded'
        ? t('Refunded to you', 'Reembolso recibido')
        : e.given.status === 'used'
          ? t('Payment complete', 'Pago realizado')
          : ended
            ? refund
            : t('Any refund comes back to you.', 'Todo reembolso vuelve a ti.')
    }</div>`;
  if (e.gift && now < e.gift.expires)
    return `<div class="col-fields">
    <b>${t('Free pass from ', 'Pase de regalo de ')}${name(ctx, e.gift.from)}</b>
    <small>${t('No resale or further transfers. Refunds go to the original buyer. Accept by ', 'Sin reventa ni más traspasos. Los reembolsos van al comprador. Acepta antes de ')}${date(ctx, e.gift.expires)}</small>
    ${action('event.accept', e.gift.id, t('Accept gift', 'Aceptar regalo'), true)}
    ${action('event.decline', e.gift.id, t('Decline', 'Rechazar'))}</div>`;
  if (pass?.offer && now < pass.offer.expires)
    return `<div class="col-fields">
    <b>${t('Waiting for ', 'Esperando a ')}${name(ctx, pass.offer.user)} · ${date(ctx, pass.offer.expires)}</b>
    ${action('event.withdraw', pass.offer.id, t('Withdraw gift', 'Retirar regalo'))}</div>`;
  if (pass?.status === 'used') return `<strong>${t('Checked in', 'Ingreso registrado')}</strong>`;
  if (pass?.status === 'refunded')
    return `<strong>${t('Original buyer refunded', 'Reembolso al comprador')} · ${money(e.price)}</strong>`;
  if (e.status === 'cancelled') return t('Cancelled', 'Cancelado');
  if (!pass && ended) return t('Event ended', 'Evento terminado');
  if (!pass && e.sold >= e.capacity) return t('Sold out', 'Agotado');
  if (!pass)
    return `<div class="col-fields">
    <p class="muted">${t(
      'Funds stay on hold until entry. One free gift before the start. Unused passes refund the buyer on request.',
      'Fondos reservados hasta el ingreso. Un regalo antes del inicio. Pide el reembolso de pases sin usar para el comprador.'
    )}</p>
    ${
      s.me.balance < e.price
        ? t('Insufficient balance', 'Saldo insuficiente')
        : action('event.buy', e.id, t('Reserve for ', 'Reservar por ') + money(e.price), true)
    }</div>`;
  if (ended) return refund;
  if (!open)
    return `<strong>${t('Reserved. Show your pass from', 'Reserva lista. Muestra tu pase desde')} ${date(ctx, e.starts - hour)}</strong>`;
  if (pass.status === 'presented' && pass.until > now) {
    const value = code(e, pass) + (pass.pin ? '-' + pass.pin : '');
    return `<div class="col-pass"><div class="col-qr" aria-hidden="true">${qr(value)}</div>
      <div class="col-fields"><span class="eyebrow">${t('Show at the door', 'Muestra al entrar')}</span>
      <b>${value}</b><small>${t('Valid until', 'Válido hasta')} ${date(ctx, pass.until)}</small>
      ${action('event.present', e.id, t('Replace code', 'Cambiar código'))}</div></div>`;
  }
  return action(
    'event.present',
    e.id,
    icon('qr-code') + t('Show entry pass', 'Mostrar pase de entrada'),
    true
  );
}

function sharePass(ctx, e, now) {
  const { s, t } = ctx;
  const p = e.passes[0];
  if (
    !p ||
    p.transferred ||
    !['valid', 'presented'].includes(p.status) ||
    now >= e.starts ||
    now < p.offer?.expires
  )
    return '';
  return fold(
    ctx,
    t('Give my pass to a friend', 'Regalar mi pase'),
    `
    <form class="col-fields" data-op="event.gift">
    <label>${t('Guest', 'Invitado')}<select name="user">${options(
      ctx,
      participants(s).filter((x) => x !== e.owner && x !== s.actor)
    )}</select></label>
    <small>${t(
      'Free, once only. Your code stops working. After acceptance you cannot take the pass back. Refunds return to you.',
      'Gratis y una sola vez. Tu código deja de funcionar. Al aceptar, el pase cambia de dueño sin vuelta atrás. Tú recibes el reembolso.'
    )}</small>
    <button class="btn">${t('Offer pass', 'Ofrecer pase')}</button></form>`
  );
}

function scanner(ctx, e, shift) {
  const { t } = ctx;
  return `<form class="col-fields" data-op="${shift ? 'event.scan' : 'event.checkin'}">
    ${shift ? `<input type="hidden" name="shift" value="${shift.id}">` : ''}
    <label>${t('Type the code or use a USB scanner', 'Escribe el código o usa un lector USB')}
    <input name="code" autocomplete="off" placeholder="1-1-1-12345678" required></label>
    <button class="btn primary">${t('Admit guest · pay host ', 'Dar ingreso · pagar al anfitrión ')}${ctx.money(e.price)}</button>
  </form>`;
}

function door(ctx, e, now) {
  const { t, money } = ctx;
  if (e.status === 'cancelled')
    return t('Cancelled · all holds returned', 'Cancelado · reservas reembolsadas');
  const used = e.passes.filter((p) => p.status === 'used');
  const open = now >= e.starts - hour && now < e.starts + 4 * hour;
  return `<div class="col-fields"><strong>${used.length} ${t('admitted', used.length === 1 ? 'ingreso' : 'ingresos')} · ${money(used.length * e.price)} ${t('received', 'recibidos')}</strong>
    ${
      open
        ? scanner(ctx, e) + inviteStaff(ctx, e.id)
        : `<p class="muted">${
            now < e.starts
              ? t('Check-in opens ', 'El ingreso abre ') + date(ctx, e.starts - hour)
              : t('Admission ended', 'Ingreso cerrado')
          }</p>`
    }
    ${
      now < e.starts && !used.length
        ? fold(
            ctx,
            t('Cancel event', 'Cancelar evento'),
            action(
              'event.cancel',
              e.id,
              t('Confirm cancellation and refund all', 'Confirmar y reembolsar a todos')
            )
          )
        : ''
    }
  </div>`;
}

function eventCard(ctx, e) {
  const { s, t, icon, money } = ctx;
  const host = e.owner === s.actor;
  const now = Date.now();
  const heading =
    e.id === 'e1'
      ? t(e.title, 'Cena con el chef frente al río')
      : e.id === 'e2'
        ? t(e.title, 'Taller de carritos de café')
        : e.title;
  const kind = e.id === 'e1' ? 'utensils' : e.id === 'e2' ? 'coffee' : 'ticket';
  return `<article class="panel col-event" data-event="${e.id}">
    <div class="col-poster">${icon(kind)}<span class="tag">${host ? t('Hosting', 'Organizas') : name(ctx, e.owner)}</span></div>
    <div class="stack col-body">
      <div><div class="eyebrow">${date(ctx, e.starts)}</div><h2>${copy(ctx, heading)}</h2>
      <p class="muted">${copy(ctx, e.place)}</p></div>
      <div class="spread"><strong>${money(e.price)}</strong>
        <span>${e.sold} / ${e.capacity} ${t('reserved', 'cupos reservados')}</span></div>
      ${host ? door(ctx, e, now) : ticket(ctx, e, now) + sharePass(ctx, e, now)}
      ${e.status === 'open' ? staff(ctx, e.id, e) : ''}
    </div>
  </article>`;
}

function events(ctx) {
  const { s, t, icon } = ctx;
  const create = fold(
    ctx,
    icon('plus') + t('Host an event', 'Organizar un evento'),
    `<form class="col-fields" data-op="event.create">
      <div class="col-pair">${title(t('Event name', 'Nombre del evento'), t('Community dinner', 'Cena comunitaria'))}
        <label>${t('Place', 'Lugar')}<input name="place" maxlength="100" required></label></div>
      <div class="col-pair"><label>${t('Seats', 'Cupos')}<input type="number" name="capacity" min="1" max="100" required value="10"></label>
      ${amount(ctx, 'price')}</div>
      <label>${t('Start in your local time', 'Inicio en tu hora local')}<input type="datetime-local" name="starts" required></label>
      <p class="muted">${t(
        'Check-in runs from one hour before to four hours after the start. You collect only when a guest enters.',
        'El ingreso abre una hora antes y cierra cuatro horas después del inicio. Recibes el pago al registrar cada ingreso.'
      )}</p>
      <button class="btn primary">${t('List event', 'Publicar evento')}</button></form>`
  );
  const sorted = [...s.events].sort((a, b) => b.created - a.created);
  return layout(
    ctx,
    t('Events', 'Eventos'),
    t(
      'One pass per person. A host or authorized door helper checks you in.',
      'Un pase por persona. El anfitrión o su asistente autorizado registra tu ingreso.'
    ),
    create + `<div class="col-events">${sorted.map((e) => eventCard(ctx, e)).join('')}</div>`
  );
}

function inviteStaff(ctx, scope) {
  const { s, t } = ctx;
  const users = participants(s).filter(
    (id) =>
      id !== s.actor &&
      !s.shifts.some(
        (x) => x.user === id && x.owner === s.actor && x.scope === scope && x.expires > Date.now()
      )
  );
  if (!users.length) return '';
  const door = scope !== 'checkout';
  return fold(
    ctx,
    door
      ? t('Invite a door helper', 'Invitar ayudante al ingreso')
      : t('Invite a clerk', 'Invitar cajero'),
    `<form class="col-fields" data-op="pos.invite">
    <input type="hidden" name="scope" value="${scope}">
    <label>${t('Helper', 'Ayudante')}<select name="user">${options(ctx, users)}</select></label>
    <small>${
      door
        ? t(
            'One event, up to one hour. Admit only.',
            'Un evento, hasta una hora. Solo registrar entradas.'
          )
        : t(
            'One hour. Request up to $100 in total. Only you can refund.',
            'Una hora. Solicitudes por un máximo total de $100. Solo tú puedes reembolsar.'
          )
    }</small>
    <button class="btn">${t('Send invitation', 'Enviar invitación')}</button></form>`
  );
}

function staff(ctx, scope, e) {
  const { s, t, money } = ctx;
  return s.shifts
    .filter((x) => x.scope === scope && x.expires > Date.now())
    .map((x) => {
      const worker = x.user === s.actor;
      const invited = x.status === 'invited';
      const close = invited && worker ? t('Decline', 'Rechazar') : t('End shift', 'Cerrar turno');
      const own = s.requests.filter((r) => r.shift === x.id);
      const net = own.reduce((total, r) => total + (r.status === 'paid' ? r.amount : 0), 0);
      return `<div class="col-vote col-fields">
      <b>${invited ? t('Invitation', 'Invitación') : t('Active shift', 'Turno activo')} · ${name(ctx, worker ? x.owner : x.user)}</b>
      <small>${e ? t('Admission only', 'Solo ingreso') : t('Requests only · remaining ', 'Solo solicitudes · disponible ') + money(x.remaining)} · ${date(ctx, x.expires)}</small>
      ${!invited && !e ? `<small>${t('Net received by merchant', 'Neto del comercio')} · ${money(net)} · ${t('Closing cancels pending requests.', 'Cerrar anula las solicitudes pendientes.')}</small>` : ''}
      ${
        worker
          ? invited
            ? action('pos.accept', x.id, t('Accept shift', 'Aceptar turno'), true)
            : e
              ? scanner(ctx, e, x)
              : x.remaining
                ? orderForm(ctx, x)
                : ''
          : ''
      }
      ${action('pos.close', x.id, close)}
    </div>`;
    })
    .join('');
}

function request(ctx, r) {
  const { s, t, money } = ctx;
  const seller = r.owner === s.actor;
  const pending = r.status === 'open' && r.expires > Date.now();
  const label = {
    paid: t('Paid', 'Pagado'),
    refunded: t('Refunded', 'Reembolsado'),
    cancelled: t('Cancelled', 'Cancelado'),
    open: pending ? t('Until ', 'Hasta ') + date(ctx, r.expires) : t('Expired', 'Vencido'),
  };
  return `<div class="col-request col-fields"><div class="spread"><strong>${copy(ctx, r.id === 'r1' ? t(r.title, 'Café con leche y arepa') : r.title)}</strong>
      <strong>${money(r.amount)}</strong></div>
    <p class="muted">${seller ? t('To ', 'Para ') + name(ctx, r.payer) : t('From ', 'De ') + name(ctx, r.owner)} · ${label[r.status]}</p>
    ${r.clerk ? `<small>${t('Clerk', 'Cajero')} · ${name(ctx, r.clerk)}</small>` : ''}
    ${
      seller && r.status === 'paid'
        ? fold(
            ctx,
            t('Refund', 'Reembolso'),
            action(
              'pos.refund',
              r.id,
              t('Return ', 'Devolver ') + money(r.amount) + t(' to ', ' a ') + name(ctx, r.payer)
            )
          )
        : ''
    }
    ${
      pending && s.actor !== r.payer
        ? fold(
            ctx,
            t('Show checkout code', 'Mostrar código de pago'),
            `<div class="col-qr">${qr(r.id.toUpperCase())}</div><strong>${r.id.toUpperCase()}</strong>`
          )
        : ''
    }
    ${
      pending && s.actor !== r.clerk
        ? seller
          ? action('pos.cancel', r.id, t('Cancel request', 'Cancelar solicitud'))
          : action(
              'pos.pay',
              r.id,
              t('Pay ', 'Pagar a ') + name(ctx, r.owner) + ' · ' + money(r.amount),
              true
            )
        : ''
    }</div>`;
}

function orderForm(ctx, shift) {
  const { s, t } = ctx;
  return `<form class="col-fields" data-op="${shift ? 'pos.request' : 'pos.create'}">
      ${shift ? `<input type="hidden" name="id" value="${shift.id}">` : ''}
      ${title(t('Item or service', 'Producto o servicio'), t('Coffee and pastry', 'Café y pan'))}
      ${amount(ctx, 'amount', shift?.remaining)}
      <label>${t('Customer', 'Cliente')}<select name="payer">${options(
        ctx,
        participants(s).filter((id) => id !== s.actor && id !== shift?.owner)
      )}</select></label>
      <p class="muted">${t(
        'Valid up to one hour. The customer confirms the amount.',
        'Válida hasta una hora. El cliente confirma el monto.'
      )}</p>
      <button class="btn primary">${shift ? t('Request for ', 'Solicitar para ') + name(ctx, shift.owner) : t('Create request', 'Crear solicitud')}</button>
    </form>`;
}

function merchant(ctx) {
  const { s, t, icon, money } = ctx;
  const sales = s.requests.filter((r) => r.owner === s.actor);
  const total = (status) =>
    sales.filter((r) => r.status === status).reduce((sum, r) => sum + r.amount, 0);
  const create = `<div class="panel stack"><div class="row"><span class="col-emblem">${icon('store')}</span>
      <h2>${t('Request payment', 'Solicitar pago')}</h2></div>
      ${orderForm(ctx)}${inviteStaff(ctx, 'checkout')}${staff(ctx, 'checkout')}
      <small>${t('Net sales', 'Ventas netas')} · ${money(total('paid'))} · ${t('Refunds', 'Reembolsos')} · ${money(total('refunded'))}</small>
    </div>`;
  const entries = [...s.requests]
    .reverse()
    .map((r) => request(ctx, r))
    .join('');
  return layout(
    ctx,
    t('Checkout', 'Punto de venta'),
    t(
      'Sell in person with a one-time payment request.',
      'Vende en persona con una solicitud de pago de un solo uso.'
    ),
    `<div class="col-pair">${create}<div class="panel stack"><h2>${t('Requests', 'Solicitudes')}</h2>
      <form class="row" data-op="lookup"><label>${t('Scan or enter request', 'Escanea o escribe la solicitud')}<input name="code" placeholder="R1" required></label>
      <button class="btn">${t('Review', 'Revisar')}</button></form>
      ${entries || `<p class="muted">${t('No requests yet.', 'Todavía no hay solicitudes.')}</p>`}</div></div>`
  );
}

export function collective(ctx) {
  return { groups, events, merchant }[ctx.route](ctx);
}

export function bindCollective({ s, act, t, toast }) {
  const root = document.querySelector('.collective');
  if (!root) return;
  for (const panel of root.querySelectorAll('.col-chat')) panel.scrollTop = panel.scrollHeight;
  for (const button of root.querySelectorAll('[data-action]')) {
    button.addEventListener('click', async () => {
      const { action: type, ref: id } = button.dataset;
      const vote = ['group.yes', 'group.no'].includes(type);
      const command =
        vote || type === 'group.expire'
          ? {
              type: vote ? 'group.vote' : type,
              id: button.closest('[data-group]').dataset.group,
              proposal: id,
              ...(vote ? { yes: type === 'group.yes' } : {}),
            }
          : { type, id };
      if (['event.accept', 'event.withdraw', 'event.decline'].includes(type)) {
        command.offer = id;
        command.id = button.closest('[data-event]').dataset.event;
      }
      button.disabled = true;
      try {
        await act(command);
      } finally {
        button.disabled = false;
      }
    });
  }
  for (const form of root.querySelectorAll('form[data-op]')) {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const c = { type: form.dataset.op, ...Object.fromEntries(new FormData(form)) };
      const group = form.closest('[data-group]');
      if (group) c.id = group.dataset.group;
      if (c.type === 'event.gift') c.id = form.closest('[data-event]').dataset.event;
      if (c.type === 'lookup') {
        const r = s.requests.find(
          (x) =>
            x.payer === s.actor &&
            x.id === c.code.trim().toLowerCase() &&
            x.status === 'open' &&
            Date.now() < x.expires
        );
        if (!r)
          return toast(
            t('No open request for you.', 'No tienes una solicitud activa con ese código.')
          );
        const target = root.querySelector(`[data-action="pos.pay"][data-ref="${r.id}"]`);
        target?.scrollIntoView({ block: 'center' });
        target?.focus();
        return;
      }
      if (c.type === 'event.checkin' || c.type === 'event.scan') {
        const id = form.closest('[data-event]').dataset.event;
        const [event, ticket, presentation, pin, ...extra] = c.code.trim().split('-');
        if (
          'e' + event !== id ||
          !/^\d+$/.test(ticket) ||
          !/^\d+$/.test(presentation) ||
          extra.length ||
          (c.type === 'event.scan' && !/^\d{8}$/.test(pin))
        )
          return toast(t('Ask the guest for a fresh code.', 'Pide al invitado un código nuevo.'));
        delete c.code;
        Object.assign(c, { id, pass: id + '-pass-' + ticket, presentation: Number(presentation) });
        if (c.type === 'event.scan') c.pin = pin;
      }
      for (const key of ['price', 'amount'])
        if (key in c) c[key] = Math.round(Number(c[key]) * 100);
      if ('capacity' in c) c.capacity = Number(c.capacity);
      if ('starts' in c) c.starts = new Date(c.starts).getTime();
      const submit = form.querySelector('button');
      submit.disabled = true;
      try {
        if (await act(c)) {
          form.reset();
          if (['event.scan', 'event.checkin'].includes(c.type))
            toast(t('Guest admitted', 'Ingreso registrado'));
        }
      } finally {
        submit.disabled = false;
      }
    });
  }
}
