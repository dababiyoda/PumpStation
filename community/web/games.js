import { Chess } from '/chess.js';
let active, from;
const pieces = { w: '♙♘♗♖♕♔', b: '♟♞♝♜♛♚' };
const turn = (m, board) => (board.turn() === 'w' ? m.white : m.black);
function chessTiles(board, black, myTurn, source, attr) {
  const legal =
    myTurn && source ? board.moves({ square: source, verbose: true }).map((x) => x.to) : [];
  let tiles = '';
  for (let i = 0; i < 64; i++) {
    const n = black ? 63 - i : i;
    const square = 'abcdefgh'[n % 8] + (8 - Math.floor(n / 8)),
      p = board.get(square);
    tiles += `<button class="${((n % 8) + Math.floor(n / 8)) % 2 ? 'dark' : ''} ${square === source ? 'selected' : legal.includes(square) ? 'legal' : ''}" aria-label="${square} ${p ? p.color + p.type : ''}" data-${attr}="${square}" ${myTurn ? '' : 'disabled'}>${p ? pieces[p.color]['pnbrqk'.indexOf(p.type)] + '\uFE0E' : ''}</button>`;
  }
  return tiles;
}
export function games(ctx) {
  const { s, t, money, icon } = ctx;
  const m = s.matches.find((x) => x.id === active);
  let play = '';
  if (m) {
    const board = new Chess(m.fen),
      current = turn(m, board);
    const label = (id) =>
      s.people[id] || (id ? t('Computer', 'Computador') : t('Open seat', 'Cupo libre'));
    const myTurn =
      current === s.actor && m.white && m.black && !m.finished && m.expires > Date.now();
    const tiles = chessTiles(board, s.actor === m.black, myTurn, from, 'square');
    play = `<div class="panel stack"><div class="spread"><b>${label(m.white)} vs. ${label(m.black)}</b><button class="plain" id="exitgame" aria-label="${t('Close', 'Cerrar')}">${icon('x')}</button></div>
      <div class="board">${tiles}</div><p>${m.finished ? (m.winner ? t('Winner · ', 'Ganó · ') + label(m.winner) : t('Prize returned', 'Premio devuelto')) : !m.white || !m.black ? t('Waiting for a player.', 'Esperando rival.') : myTurn ? t('Your turn', 'Tu turno') : t('Turn · ', 'Turno · ') + label(current)}</p>
      <small>${m.moves.slice(-12).join(' ')} · ${t('Pawns promote to queens.', 'Los peones se convierten en damas.')}</small></div>`;
  }
  return `<section class="stack">${inbox(ctx)}<h2>${t('Community chess', 'Ajedrez comunitario')}</h2>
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

export function bindGames(ctx) {
  bindInbox(ctx);
  const { s, act, refresh } = ctx;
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

// Friend cards share the signed command channel with sponsored games, never the prize.
const titles = (t) => ({
  pulse: t('Pulse · Race to 7', 'Pulso · Llega a 7'),
  chess: t('Chess', 'Ajedrez'),
  trivia: t('Community trivia', 'Trivia local'),
});
const options = (choices, exclude) =>
  Object.entries(choices)
    .filter(([key]) => key !== exclude)
    .map(([key, value]) => `<option value="${key}">${value}</option>`)
    .join('');
const cmd = (key, label, primary = false) =>
  `<button class="btn${primary ? ' primary' : ''}" data-challenge="${key}">${label}</button>`;
const live = (m) => ['playing', 'invited'].includes(m.status) && Date.now() < m.expires;
const sources = new Map();
function inbox(ctx) {
  const { s, t, icon, esc } = ctx;
  const friends = Object.fromEntries(
    Object.entries(s.people)
      .filter(([id]) => id !== s.actor && id !== 'sam')
      .map(([id, name]) => [id, esc(name)])
  );
  const cards = s.challenges || [];
  const history = cards.filter((m) => !live(m));
  return `<div class="spread wrap"><h1>${t('Play with a friend', 'Juega con amigos')}</h1>
    <span class="tag">${icon('lock-keyhole')}${t('Private · Free', 'Privado · Gratis')}</span></div>
    ${cards
      .filter(live)
      .map((m) => card(ctx, m))
      .join('')}
    ${
      s.gamePaused
        ? `<div class="panel stack">${t('Invitations paused', 'Invitaciones en pausa')}${cmd('resume', t('Resume invitations', 'Reanudar invitaciones'))}</div>`
        : `<form id="challenge-form" class="panel stack">
        <div class="row"><label>${t('Friend', 'Amigo')}<select name="to">${options(friends)}</select></label>
        <label>${t('Game', 'Juego')}<select name="game">${options(titles(t))}</select></label></div>
        <label>${t('Message (optional)', 'Mensaje (opcional)')}<input name="text" maxlength="160" placeholder="${t('Got a minute?', '¿Tienes un minuto?')}"></label>
        <div class="spread wrap"><small>${t('24 h to accept · 24 h to play', '24 h para aceptar · 24 h para jugar')}</small>
        <button class="btn primary">${icon('send')}${t('Send challenge', 'Enviar reto')}</button></div>
      </form>`
    }
    ${history
      .slice(0, 1)
      .map((m) => card(ctx, m))
      .join('')}
    ${
      history.length > 1
        ? `<details><summary>${t('Earlier games', 'Partidas anteriores')}</summary><div class="stack">${history
            .slice(1)
            .map((m) => card(ctx, m))
            .join('')}</div></details>`
        : ''
    }
    ${
      s.gamePaused
        ? ''
        : `<details><summary>${t('Manage invitations', 'Administrar invitaciones')}</summary>
      <div class="stack"><small>${t('Pause private invites and close all your open friend games. You can resume invitations anytime.', 'Pausa las invitaciones privadas y cierra tus partidas con amigos. Puedes volver a recibir invitaciones cuando quieras.')}</small>
      ${cmd('pause', t('Close games and pause', 'Cerrar partidas y pausar'))}</div></details>`
    }`;
}
function boardFor({ s, t }, m, mine) {
  const disabled = mine ? '' : 'disabled';
  if (m.game === 'pulse') {
    const score = m.position?.score || 0;
    const dots = m.steps.map((n, i) => `<i class="p${i % 2}"></i>`.repeat(n)).join('');
    return `<div class="pulse-track" aria-hidden="true">${dots}${'<i></i>'.repeat(7 - score)}</div>
      <div class="spread wrap"><strong>${score} / 7</strong><div class="row">${[1, 2, 3]
        .map(
          (n) =>
            `<button class="btn" data-step="${n}" ${score + n > 7 ? 'disabled' : disabled}>+${n}</button>`
        )
        .join('')}</div></div>`;
  }
  if (m.game === 'chess') {
    const board = m.position ? new Chess(m.position.fen) : new Chess();
    return `<div class="board">${chessTiles(board, s.actor === m.to, mine, sources.get(m.id), 'tile')}</div>`;
  }
  const [question, ...answers] = [
    [t('Which city is in Florida?', '¿Qué ciudad está en Florida?'), 'Austin', 'Seattle', 'Tampa'],
    [
      t('Which item measures temperature?', '¿Qué mide la temperatura?'),
      t('Thermometer', 'Termómetro'),
      t('Clock', 'Reloj'),
      t('Scale', 'Balanza'),
    ],
    [t('Which city is in Colombia?', '¿Qué ciudad está en Colombia?'), 'Lima', 'Cali', 'Quito'],
    [
      t('Which tool measures length?', '¿Qué mide la longitud?'),
      t('Ruler', 'Regla'),
      t('Compass', 'Brújula'),
      t('Timer', 'Temporizador'),
    ],
  ][m.steps.length];
  return `<p>${m.steps.length + 1}/4 · ${question}</p>
    <div class="row wrap">${answers.map((answer, i) => `<button class="btn" data-step="${i}" ${disabled}>${answer}</button>`).join('')}</div>`;
}

function card(ctx, m) {
  const { s, t, esc } = ctx;
  const name = (id) => esc(s.people[id]);
  const rules = {
    pulse: t(
      'Add 1, 2 or 3 lights to the shared trail. Light the seventh to win.',
      'Enciende 1, 2 o 3 luces del camino compartido. Gana quien encienda la séptima.'
    ),
    trivia: t(
      'Two questions each. Get the most correct answers to win.',
      'Dos preguntas por persona. Gana quien tenga más aciertos.'
    ),
    chess: t(
      'Pawns promote to queens. Draw after 400 turns without checkmate.',
      'Los peones se convierten en damas. Empate a los 400 turnos sin jaque mate.'
    ),
  };
  const recipient = m.to === s.actor;
  const partner = recipient ? m.from : m.to;
  let content;
  if (!live(m)) {
    const winner = m.position?.winner;
    const status =
      {
        finished: winner ? t('Winner · ', 'Ganó · ') + name(winner) : t('Draw', 'Empate'),
        declined: t('Declined', 'Rechazado'),
        left: t('Closed', 'Cerrado'),
      }[m.status] || t('Time is up', 'Tiempo agotado');
    const receipt =
      m.outcome && s.receipts.find((r) => r.type === 'challenge.move' && r.ref === m.outcome);
    const again =
      m.outcome &&
      !s.gamePaused &&
      !s.challenges.some(
        (x) => x.previous === m.id || (live(x) && [x.from, x.to].includes(partner))
      );
    content = `<div class="spread wrap"><b>${status}</b>
      ${receipt ? `<button class="text" data-receipt="${receipt.version}">${t('Verify result receipt', 'Verificar recibo del resultado')}</button>` : ''}
      ${again ? cmd('rematch', t('Rematch', 'Revancha'), true) : ''}</div>`;
    if (m.outcome)
      content += `<small>${t('Moves', 'Jugadas')} · ${esc(m.steps.join(' · '))}${m.game === 'trivia' ? ' / ' + m.position.score.join('–') : ''}</small>`;
  } else {
    const expires = new Date(m.expires).toLocaleString(t('en-US', 'es-CO'), {
      dateStyle: 'short',
      timeStyle: 'short',
    });
    const controls = cmd('leave', t('Leave', 'Salir'));
    if (m.status === 'invited') {
      content = recipient
        ? `<div class="row wrap">${cmd('accept', t('Accept', 'Aceptar'), true)}
        ${cmd('decline', t('Decline', 'Rechazar'))}</div>
        ${
          m.revision >= 6
            ? ''
            : `<div class="row"><select aria-label="${t('Different game', 'Otro juego')}">${options(titles(t), m.game)}</select>
          ${cmd('counter', t('Suggest instead', 'Proponer'))}</div>`
        }`
        : `<div class="spread wrap">${t('Waiting for a reply', 'Esperando respuesta')}${controls}</div>`;
      content = `<p>${rules[m.game]} ${name(m.from)} ${t('goes first.', 'empieza.')}</p>` + content;
    } else {
      const player = m.steps.length % 2 ? m.to : m.from;
      const mine = player === s.actor;
      content = `<div class="spread wrap"><b>${mine ? t('Your turn', 'Tu turno') : t('Turn · ', 'Turno · ') + name(player)}</b>${controls}</div>
        <small>${rules[m.game]}</small>${boardFor(ctx, m, mine)}`;
    }
    content += `<small>${t('Closes', 'Cierra')} · ${expires}</small>`;
  }
  return `<article class="panel stack challenge" data-card="${m.id}">
    <div class="spread wrap"><h3>${titles(t)[m.game]}</h3><b>${name(partner)}</b></div>
    ${
      m.messages.length
        ? `<div class="pulse-chat">${m.messages
            .map((x) => `<p><b>${name(x.actor)}</b> ${esc(x.text)}</p>`)
            .join('')}</div>`
        : ''
    }
    ${content}
    ${live(m) && m.messages.length < 30 ? `<form class="row"><input aria-label="${t('Message', 'Mensaje')}" name="text" maxlength="160" placeholder="${t('Reply…', 'Responder…')}" required><button class="btn">${t('Send', 'Enviar')}</button></form>` : ''}
  </article>`;
}

function bindInbox({ s, act, refresh }) {
  document.querySelectorAll('.pulse-chat').forEach((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const form = document.querySelector('#challenge-form');
  if (form)
    form.onsubmit = (event) => {
      event.preventDefault();
      act({ type: 'challenge.invite', ...Object.fromEntries(new FormData(form)) });
    };
  document.querySelectorAll('[data-challenge], [data-step], [data-tile]').forEach((el) => {
    el.onclick = () => {
      const { challenge, step, tile } = el.dataset;
      const card = el.closest('[data-card]');
      if (!card) return act({ type: 'challenge.' + challenge });
      const id = card.dataset.card;
      const m = s.challenges.find((x) => x.id === id);
      const data = { id, terms: m.terms };
      if (challenge) {
        if (challenge === 'counter') data.game = card.querySelector('select').value;
        return act({ type: 'challenge.' + challenge, ...data });
      }
      const action = { type: 'challenge.move', ...data, ply: m.steps.length, step: Number(step) };
      if (tile) {
        const board = m.position ? new Chess(m.position.fen) : new Chess();
        const start = sources.get(id);
        if (!start || !board.moves({ square: start, verbose: true }).some((x) => x.to === tile)) {
          sources.set(id, board.get(tile)?.color === board.turn() && tile !== start ? tile : null);
          return refresh();
        }
        sources.delete(id);
        action.step = start + tile;
      }
      act(action);
    };
  });
  document.querySelectorAll('[data-card] form').forEach((form) => {
    form.onsubmit = (event) => {
      event.preventDefault();
      const id = form.closest('[data-card]').dataset.card;
      const { terms } = s.challenges.find((x) => x.id === id);
      act({ type: 'challenge.say', id, terms, text: form.elements.text.value });
    };
  });
}
