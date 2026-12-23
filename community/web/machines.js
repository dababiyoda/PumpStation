// The simulator's signing handle lives only in this tab. The operator's session
// must also authenticate each instruction. Losing the tab never strands a hold.
let device;
const encode = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

function eligible(s) {
  return [0, 1].filter(
    (slot) =>
      !s.gigs.some(
        (g) =>
          g.machine?.kind === 'favor' &&
          g.machine.slot === slot &&
          Date.now() - g.created < 86400000
      )
  );
}

export function machines({ s, icon, t, esc, money }) {
  const { operator, permit: p, policy, available } = s.machines;
  const ops = operator === s.actor;
  const online = p?.policy === policy && Date.now() < p.until;
  const local = online && device?.key === p.key && ops;
  const slots = eligible(s);
  const delivery =
    p && s.gigs.find((g) => g.machine?.grant === p.id && g.machine.kind === 'delivery');
  const inTransit = delivery?.status === 'claimed';
  const button = (action, title, primary = false) =>
    `<button class="btn${primary ? ' primary' : ''}" data-machine="${action}">${title}</button>`;
  const stop =
    p && ops
      ? `
    <small>${t('Stop closes open offers and refunds an unreported delivery. Accepted favors and disputes stay protected.', 'Al detener, se cierran ofertas abiertas y se reembolsa la entrega sin informe. Se protegen trabajos aceptados y reclamos.')}</small>
    ${button('stop', t('Stop robot', 'Detener robot'))}`
      : '';
  const conditions = `<p>${t(
    'One prepaid lunch from the market to its pickup desk. 15 min · $8 held · No fees. Cancel before the report. Check the simulated arrival yourself before paying.',
    'Un almuerzo prepagado del mercado al mostrador. 15 min · $8 reservados · Sin comisiones. Cancela antes del informe. Revisa la llegada simulada antes de pagar.'
  )}</p>`;
  let controls = '';
  if (!ops) {
    if (inTransit)
      controls = `<h2>${t('On the way', 'En camino')}</h2>${button('cancel', t('Cancel and refund $8', 'Cancelar y recuperar $8'))}`;
    else if (delivery)
      controls = `<p>${t('Check the delivery record in My gigs.', 'Revisa la entrega en Mis trabajos.')}</p>`;
    else if (online && available && Date.now() + 900000 <= p.until)
      controls = button('hire', t('Hire for ', 'Contratar por ') + money(800), true);
    else
      controls = `<small>${t('No open delivery slots. Nico can start a new shift.', 'No hay turnos disponibles. Nico puede iniciar otro turno.')}</small>`;
  } else if (!p) {
    controls = `<h2>${t('Start a 30-minute shift', 'Iniciar turno de 30 minutos')}</h2>
      <p>${t('Allow one simulated delivery and up to two $5 requests in 24 hours. Each post needs your confirmation. Keep this tab open to sign reports.', 'Permite una entrega simulada y hasta dos pedidos de $5 en 24 horas. Confirma cada publicación. Mantén esta pestaña abierta para firmar informes.')}</p>
      ${button('enable', t('Enable robot', 'Activar robot'), true)}`;
  } else if (!local) {
    controls = `<p>${
      online
        ? t(
            'This tab has no robot key. Use the original tab or stop the robot.',
            'Esta pestaña no tiene la clave. Vuelve a la pestaña original o detén el robot.'
          )
        : t(
            'Shift ended. Stop the robot to release open holds.',
            'Terminó el turno. Detén el robot para liberar las reservas abiertas.'
          )
    }</p>`;
  } else {
    const labels = [
      t('Pickup hours', 'Horario de recogida'),
      t('Stall number', 'Número de puesto'),
    ];
    controls = `${
      inTransit
        ? `<div class="well stack">
      <h2>${t('Delivery in progress', 'Entrega en curso')}</h2>
      <small>${t('Simulate arrival or failure. The customer checks your report.', 'Simula la llegada o un fallo. El cliente revisa tu informe.')}</small>
      ${button('report', t('Report delivery', 'Informar entrega'), true)}
      ${button('fail', t('Report failure and refund', 'Informar fallo y reembolsar'))}</div>`
        : ''
    }
      <h2>${t('Ask a neighbor', 'Pide ayuda a un vecino')}</h2>
      ${
        slots.length
          ? `<p>${t('Read a public sign from the sidewalk. A work note is required. Each post holds $5 from your balance.', 'Leer un letrero público desde la acera. Se requiere una nota. Cada pedido reserva $5 de tu saldo.')}</p>
      <strong>${slots.map((i) => labels[i]).join(' · ')}</strong>
      <div class="row wrap">${button('one', t('Post a $5 favor', 'Publicar un favor de $5'), true)}
      ${slots.length > 1 ? button('both', t('Post two favors · $10', 'Publicar dos favores · $10')) : ''}</div>`
          : `<small>${t('Both favors were posted in the last 24 hours.', 'Se publicaron los dos favores en las últimas 24 horas.')}</small>`
      }`;
  }
  return `<div class="stack">
    <div class="spread"><h1>${t('Robot courier', 'Robot de reparto')}</h1><span class="tag">${t('Simulator', 'Simulador')}</span></div>
    <section class="panel stack">
    <div class="row"><div class="tile delivery">${icon('bot')}</div>
    <div><h2>Parcel 7</h2><small>Hyde Park · ${t('Operator', 'Operador')} ${esc(s.people[operator])}</small></div></div>
    <small>${t('Local simulation only. No physical device or delivery service is connected.', 'Solo simulación local. No hay dispositivo físico ni servicio de entregas conectado.')}</small>
    ${conditions}
    ${online ? `<small>${t('Shift ends', 'Fin del turno')} · ${new Date(p.until).toLocaleTimeString()}</small>` : ''}
    ${controls}
    <div class="row wrap"><button class="btn" data-route="work">${t('My gigs & disputes', 'Mis trabajos y reclamos')}</button>
    <button class="text" data-route="feed">${t('See nearby work', 'Ver trabajos cercanos')}</button></div>
    ${stop}</section></div>`;
}

export function bindMachines({ s, act, toast, t }) {
  const { permit: p, policy } = s.machines;
  const mission =
    p && s.gigs.find((g) => g.machine?.grant === p.id && g.machine.kind === 'delivery');
  for (const btn of document.querySelectorAll('[data-machine]')) {
    btn.onclick = async () => {
      const op = btn.dataset.machine;
      btn.disabled = true;
      try {
        if (op === 'enable') {
          const pair = await crypto.subtle.generateKey(
            { name: 'ECDSA', namedCurve: 'P-256' },
            false,
            ['sign', 'verify']
          );
          if (!btn.isConnected) return;
          const key = encode(await crypto.subtle.exportKey('spki', pair.publicKey));
          if (!btn.isConnected) return;
          const grant = JSON.stringify(['ps.parcel.enroll.v1', s.actor, policy, key]);
          const proof = encode(
            await crypto.subtle.sign(
              { name: 'ECDSA', hash: 'SHA-256' },
              pair.privateKey,
              new TextEncoder().encode(grant)
            )
          );
          if (!btn.isConnected) return;
          device = { key, privateKey: pair.privateKey };
          await act({ type: 'machine.enable', key, policy, proof });
          return;
        }
        const command = { type: 'machine.' + op, id: p.id };
        let payload;
        if (op === 'hire') command.policy = policy;
        if (op === 'cancel') command.gig = mission.id;
        if (op === 'one' || op === 'both') {
          command.type = 'machine.favors';
          command.slots = eligible(s).slice(0, op === 'one' ? 1 : 2);
          payload = command.slots;
        }
        if (op === 'report' || op === 'fail') {
          command.gig = mission.id;
          payload = [mission.id, mission.terms];
        }
        if (payload) {
          const msg = JSON.stringify([
            'ps.parcel.v1',
            p.id,
            p.policy,
            p.start,
            p.until,
            command.type,
            payload,
          ]);
          command.signature = encode(
            await crypto.subtle.sign(
              { name: 'ECDSA', hash: 'SHA-256' },
              device.privateKey,
              new TextEncoder().encode(msg)
            )
          );
          if (!btn.isConnected) return;
        }
        if (await act(command)) {
          if (op === 'stop') device = null;
          if (command.slots) toast(t('Published in the live feed', 'Publicado en el muro local'));
        }
      } catch {
        toast(
          t('Check the robot key and try again.', 'Revisa la clave del robot e intenta de nuevo.')
        );
      } finally {
        btn.disabled = false;
      }
    };
  }
}
