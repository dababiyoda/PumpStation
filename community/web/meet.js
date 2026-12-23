import qrcode from '/qr.js';

export function meetingPanel(g, { s, esc, t, icon }) {
  const owner = g.owner === s.actor;
  if (g.miles === null || (!owner && g.worker !== s.actor)) return '';
  const record = s.meetings[g.id];
  if (record?.status === 'confirmed')
    return `<small>${icon('handshake')} ${t('Both profiles checked in', 'Ambos perfiles confirmaron el encuentro')}</small>`;
  if (g.status !== 'claimed' || Date.now() >= g.deadline) return '';
  let controls = '';
  if (!owner) {
    controls = `<form id="confirm-meet" class="stack">
      <label>${t('Code from poster', 'Código del anunciante')}
      <input name="code" required maxlength="22" minlength="22" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
      <button class="btn">${t('Confirm meeting', 'Confirmar encuentro')}</button>
    </form>`;
  } else if (record?.code) {
    const qr = qrcode(0, 'M');
    qr.addData(record.code, 'Byte');
    qr.make();
    controls = `<div class="stack">
      <div class="share-code">${qr.createSvgTag({ cellSize: 4, scalable: true })}</div>
      <code class="meet-code">${esc(record.code)}</code>
      <small>${t('Share only with the worker. Expires at ', 'Muéstralo solo a quien hace el trabajo. Vence a las ')}${new Date(record.expires).toLocaleTimeString()}</small>
      <button class="btn" data-meet="revoke">${t('Revoke code', 'Revocar código')}</button></div>`;
  } else {
    controls = `<button class="btn" data-meet="issue">${t('Create 5-minute code', 'Crear código de 5 minutos')}</button>`;
  }
  return `<details id="meeting" ${record?.status === 'pending' ? 'open' : ''}><summary>${icon('handshake')} ${t('Optional meeting check-in', 'Confirmación de encuentro opcional')}</summary>
    <div class="stack"><small>${t('Use the code together. Neither payment nor proof of physical presence. No GPS.', 'Usen el código juntos. No libera pagos ni comprueba la ubicación. Sin GPS.')}</small>${controls}</div></details>`;
}

export function bindMeeting(sheet, id, act) {
  const button = sheet.querySelector('[data-meet]');
  if (button) button.onclick = () => act({ type: 'meet.' + button.dataset.meet, id });
  const form = sheet.querySelector('#confirm-meet');
  if (form)
    form.onsubmit = (e) => {
      e.preventDefault();
      act({ type: 'meet.confirm', id, code: form.elements.code.value.trim() });
    };
}
