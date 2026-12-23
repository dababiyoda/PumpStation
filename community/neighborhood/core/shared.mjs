/**
 * Rules the server and the phone both run. No imports, so the browser can recompute exactly what it is
 * about to approve instead of trusting the server's summary of it.
 */

/** Canonical JSON: sorted keys, integers only, no undefined. One value has exactly one encoding. */
export function canon(x) {
  if (x === null || typeof x === 'boolean') return JSON.stringify(x);
  if (typeof x === 'string') return JSON.stringify(x.normalize('NFC'));
  if (typeof x === 'number') {
    if (!Number.isSafeInteger(x)) throw new TypeError('canonical JSON carries integers only');
    return String(Object.is(x, -0) ? 0 : x);
  }
  if (Array.isArray(x)) return '[' + x.map(canon).join(',') + ']';
  if (typeof x === 'object')
    return (
      '{' +
      Object.keys(x)
        .filter((k) => x[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canon(x[k]))
        .join(',') +
      '}'
    );
  throw new TypeError('not canonical: ' + typeof x);
}

/** Split an integer total by integer weights. Largest remainder, ties to the earlier entry; sums exactly. */
export function apportion(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(total) || total < 0 || sum <= 0 || weights.some((w) => !Number.isSafeInteger(w) || w < 0))
    throw new RangeError('apportion needs a non-negative total and positive integer weights');
  const T = BigInt(total);
  const S = BigInt(sum);
  const parts = weights.map((w, i) => ({ i, q: (T * BigInt(w)) / S, r: (T * BigInt(w)) % S }));
  let left = T - parts.reduce((a, p) => a + p.q, 0n);
  for (const p of [...parts].sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1))) {
    if (left === 0n) break;
    p.q += 1n;
    left -= 1n;
  }
  return parts.map((p) => Number(p.q));
}

export const SCALE = { USD: 2, COP: 2, PLAY: 0 };
export function money(amount, asset = 'USD', lang = 'en') {
  const scale = SCALE[asset] ?? 0;
  const n = amount / 10 ** scale;
  const whole = amount % 10 ** scale === 0;
  if (asset === 'PLAY') return `${n.toLocaleString(lang)} ${lang === 'es' ? 'fichas' : 'chips'}`;
  return new Intl.NumberFormat(lang === 'es' ? 'es-CO' : 'en-US', { style: 'currency', currency: asset, currencyDisplay: asset === 'USD' && lang === 'en' ? 'symbol' : 'code', minimumFractionDigits: whole ? 0 : scale, maximumFractionDigits: scale }).format(n);
}
export const when = (at, lang = 'en', tz = 'America/New_York') =>
  new Intl.DateTimeFormat(lang === 'es' ? 'es-CO' : 'en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(at);

/** Meters between two points. Good to a fraction of a percent at city distances. */
export function meters(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const EVIDENCE = {
  note: { en: 'a short written note', es: 'una nota breve' },
  photo: { en: 'a photo and a note', es: 'una foto y una nota' },
  both: { en: 'both of you confirming it is done', es: 'la confirmación de ambas partes' },
  code: { en: 'a one-time code shown by the other person', es: 'un código de un solo uso que muestra la otra persona' },
  telemetry: { en: 'a machine report checked by a person', es: 'un informe de la máquina revisado por una persona' },
};

/**
 * What an agreement means, in ordinary sentences, derived only from its structured terms. The same function
 * produces both languages, so neither party reads a different deal.
 */
export function explain(t, lang = 'en', names = {}, tz) {
  const es = lang === 'es';
  const $ = (n) => money(n, t.asset, lang);
  const who = (id) => names[id] ?? id;
  const list = (xs) => new Intl.ListFormat(es ? 'es' : 'en').format(xs);
  const lines = [];
  const add = (key, en, sp) => lines.push({ key, text: es ? sp : en });
  if (t.funding === 'none') add('pay', 'No money is part of this agreement.', 'Este acuerdo no incluye dinero.');
  else {
    const split = t.payees.length > 1 ? ' ' + list(t.payees.map((p) => `${who(p.who)} ${$(p.amount)}`)) + '.' : '';
    const to = t.payees.length > 1 ? (es ? 'el grupo' : 'the group') : t.payees[0]?.who ? who(t.payees[0].who) : es ? 'quien haga el trabajo' : 'the person who does it';
    add('pay', `${who(t.payer)} pays ${to} ${$(t.amount)}.${split}`, `${who(t.payer)} paga ${$(t.amount)} a ${to}.${split}`);
    if (t.deposit) add('deposit', `${$(t.deposit)} of that is a deposit. It comes back when the item is returned as agreed.`, `${$(t.deposit)} de esa suma es un depósito. Se devuelve cuando el artículo regresa según lo acordado.`);
    add('fee', t.fee ? `Platform fee: ${$(t.fee)}, paid by ${who(t.payer)}. It cannot change after you agree.` : 'Platform fee: $0. It cannot change after you agree.', t.fee ? `Comisión: ${$(t.fee)}, la paga ${who(t.payer)}. No puede cambiar después de aceptar.` : 'Comisión de la plataforma: $0. No puede cambiar después de aceptar.');
    if (t.funding === 'reserved') add('funding', 'The money is set aside before work starts. Neither side can take it alone.', 'El dinero se aparta antes de empezar. Ninguna parte puede tomarlo por su cuenta.');
    else add('funding', 'Not funded. No money is set aside, so payment is a promise and PumpStation does not guarantee it.', 'Sin fondos. No hay dinero apartado: el pago es una promesa y PumpStation no lo garantiza.');
  }
  add('done', `Done when: ${t.doneWhen}`, `Termina cuando: ${t.doneWhen}`);
  add('proof', `Proof: ${EVIDENCE[t.evidence].en}.`, `Prueba: ${EVIDENCE[t.evidence].es}.`);
  if (t.startAt) add('start', `Starts ${when(t.startAt, 'en', tz)}.`, `Empieza: ${when(t.startAt, 'es', tz)}.`);
  add('due', `Finish before ${when(t.dueAt, 'en', tz)}.`, `Terminar antes de: ${when(t.dueAt, 'es', tz)}.`);
  add('review', `After proof is sent, there are ${t.reviewHours} hours to approve, ask for a fix or object. If nobody answers in time, the money stays held and an independent person decides.`, `Al enviar la prueba hay ${t.reviewHours} horas para aprobar, pedir un arreglo u objetar. Si nadie responde a tiempo, el dinero sigue apartado y decide una persona independiente.`);
  if (t.funding !== 'none')
    add(
      'cancel',
      t.cancelFreeUntil ? `Either side can cancel for free before ${when(t.cancelFreeUntil, 'en', tz)}. After that, if ${who(t.payer)} cancels, ${$(t.lateCancelPay)} is still paid.` : `If ${who(t.payer)} cancels after you agree, ${$(t.lateCancelPay)} is still paid. The other side can step away before sending proof and nothing is charged.`,
      t.cancelFreeUntil ? `Cualquiera puede cancelar gratis antes de: ${when(t.cancelFreeUntil, 'es', tz)}. Después, si cancela ${who(t.payer)}, igual se pagan ${$(t.lateCancelPay)}.` : `Si ${who(t.payer)} cancela después de aceptar, igual se pagan ${$(t.lateCancelPay)}. La otra parte puede retirarse antes de enviar la prueba sin costo.`
    );
  add('remedy', 'If you disagree, an independent reviewer who knows neither of you decides, and either side can appeal once to someone else.', 'Si no están de acuerdo, decide una persona independiente que no conoce a ninguno, y cualquiera puede apelar una vez ante otra persona.');
  add('governs', `The ${t.lang === 'es' ? 'Spanish' : 'English'} wording above “Done when” decides if translations differ.`, `Si las traducciones difieren, vale el texto en ${t.lang === 'es' ? 'español' : 'inglés'} de «Termina cuando».`);
  return lines;
}
