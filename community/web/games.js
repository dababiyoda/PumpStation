import { Chess } from '/chess.js';
let active, from;
const pieces = { w: '♙♘♗♖♕♔', b: '♟♞♝♜♛♚' };
const turn = (m, board) => (board.turn() === 'w' ? m.white : m.black);
export function games({ s, t, money, icon }) {
  const m = s.matches.find((x) => x.id === active);
  let play = '';
  if (m) {
    const board = new Chess(m.fen),
      current = turn(m, board);
    const label = (id) =>
      s.people[id] || (id ? t('Computer', 'Computador') : t('Open seat', 'Cupo libre'));
    const myTurn = current === s.actor && m.white && m.black && !m.finished && m.expires > Date.now();
    const legal = myTurn && from ? board.moves({ square: from, verbose: true }).map((x) => x.to) : [];
    let tiles = '';
    for (let i = 0; i < 64; i++) {
      const n = s.actor === m.black ? 63 - i : i;
      const square = 'abcdefgh'[n % 8] + (8 - Math.floor(n / 8)),
        p = board.get(square);
      tiles += `<button class="${((n % 8) + Math.floor(n / 8)) % 2 ? 'dark' : ''} ${square === from ? 'selected' : legal.includes(square) ? 'legal' : ''}" aria-label="${square} ${p ? p.color + p.type : ''}" data-square="${square}" ${myTurn ? '' : 'disabled'}>${p ? pieces[p.color]['pnbrqk'.indexOf(p.type)] + '\uFE0E' : ''}</button>`;
    }
    play = `<div class="panel stack"><div class="spread"><b>${label(m.white)} vs. ${label(m.black)}</b><button class="plain" id="exitgame" aria-label="${t('Close', 'Cerrar')}">${icon('x')}</button></div>
      <div class="board">${tiles}</div><p>${m.finished ? (m.winner ? t('Winner · ', 'Ganó · ') + label(m.winner) : t('Prize returned', 'Premio devuelto')) : !m.white || !m.black ? t('Waiting for a player. Switch demo role to join.', 'Esperando rival. Cambia de perfil para unirte.') : myTurn ? t('Your turn', 'Tu turno') : t('Turn · ', 'Turno · ') + label(current)}</p>
      <small>${m.moves.slice(-12).join(' ')} · ${t('Pawns promote to queens.', 'Los peones se convierten en damas.')}</small></div>`;
  }
  return `<section class="stack"><h1>${t('Community chess', 'Ajedrez comunitario')}</h1>
    <p class="muted">${t('Free entry. Hosts fund the practice prize. A draw, computer win or timeout returns it to the host. Games close after 24 hours.', 'Entrada gratis. El anfitrión reserva el premio simulado. Si hay empate, gana el computador o pasan 24 horas, el premio vuelve al anfitrión.')}</p>
    ${play}
    ${s.matches
      .map((g) => {
        const expired = g.expires <= Date.now() && !g.finished;
        const join =
          !g.finished &&
          !expired &&
          ![g.owner, g.white, g.black].includes(s.actor) &&
          (!g.white || !g.black);
        return `<div class="panel spread wrap"><div><b>${g.mode === 'computer' ? t('Play the computer', 'Contra el computador') : t('Two neighbors', 'Dos vecinos')} · ${money(g.prize)}</b><small class="sub">${t('Hosted by ', 'Organiza ')}${s.people[g.owner]}</small></div>
      <button data-match="${g.id}" data-op="${expired ? 'expire' : join ? 'join' : 'open'}" class="btn ${join ? 'primary' : ''}">${expired ? t('Return prize', 'Devolver premio') : join ? t('Join free', 'Jugar gratis') : t('View board', 'Ver tablero')}</button></div>`;
      })
      .join('')}
    <form id="hostgame" class="panel stack"><h2>${t('Sponsor a game', 'Patrocinar una partida')}</h2>
    <div class="row"><label>${t('Format', 'Formato')}<select name="mode"><option value="friend">${t('Two players', 'Dos personas')}</option><option value="computer">${t('Computer', 'Computador')}</option></select></label>
    <label>${t('Practice prize ($)', 'Premio simulado ($)')}<input type="number" min=".01" max="100" value="10" step=".01" name="prize" required></label></div>
    <button class="btn">${t('Reserve prize and host', 'Reservar premio y crear partida')}</button></form></section>`;
}

export function bindGames({ s, act, refresh }) {
  const host = document.querySelector('#hostgame');
  host.onsubmit = (e) => {
    e.preventDefault();
    act({
      type: 'play.host',
      mode: host.elements.mode.value,
      prize: Math.round(host.elements.prize.value * 100),
    });
  };
  document.querySelectorAll('[data-match]').forEach(
    (el) =>
      (el.onclick = async () => {
        const { op, match } = el.dataset;
        from = null;
        active = match;
        if (op === 'open') refresh();
        else await act({ type: 'play.' + op, id: match });
      })
  );
  const m = s.matches.find((x) => x.id === active);
  if (!m) return;
  document.querySelector('#exitgame').onclick = () => {
    active = null;
    from = null;
    refresh();
  };
  document.querySelectorAll('[data-square]').forEach(
    (el) =>
      (el.onclick = async () => {
        const to = el.dataset.square;
        const board = new Chess(m.fen);
        if (from && board.moves({ square: from, verbose: true }).some((x) => x.to === to)) {
          const start = from;
          from = null;
          await act({ type: 'play.move', id: m.id, from: start, to });
        } else {
          from = board.get(to)?.color === board.turn() && to !== from ? to : null;
          refresh();
        }
      })
  );
}
