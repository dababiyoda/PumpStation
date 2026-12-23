import { A } from '../core/agreement.mjs';
import { FEED, coarse } from '../core/feed.mjs';
import { AT, B, E, HEX, I, ID, LANG, Opt, S, T } from '../core/fields.mjs';
import { P } from '../core/identity.mjs';
import { register } from '../core/money.mjs';
import { settle } from '../core/settle.mjs';
import { when } from '../core/shared.mjs';
import { DAY, HOUR, MIN, id, need } from '../core/util.mjs';
import { PLACE, begin, deal, endEs, paidTo, priceDigest, tellBuyer, usd } from './shop/base.mjs';

/**
 * Lending a thing for money. The price and the deposit are two separate agreements. The price is paid when the
 * renter has it. The deposit never belongs to the owner: it goes back by itself unless a claim is shown and
 * either accepted by the renter or decided by an independent person.
 */
register({ fee: ['From a deposit, as agreed', 'De un depósito, según lo acordado'] });

const UNIT = { hour: HOUR, day: DAY };
const CLAIM = 48 * HOUR;
const GRACE = 30 * MIN;
const BUSY = "('booked','out')";
const BOOKING = { booking: ID };
const PROOF = { note: T(3, 1000), blob: Opt(ID) };
const item = (db, x) => db.get('SELECT * FROM rent_items WHERE id=?', x);
const units = (r, from, to) => Math.ceil((to - from) / UNIT[r.per]);
const named = (ctx, who) => P.card(ctx.db, who).name;
const word = (r, n, es) => (es ? { hour: n === 1 ? 'hora' : 'horas', day: n === 1 ? 'día' : 'días' } : { hour: n === 1 ? 'hour' : 'hours', day: n === 1 ? 'day' : 'days' })[r.per];
/** A list shows a price with no room for its unit, so the title carries it: "$15" alone could be an hour, a day or the thing itself. */
const listed = (r) => {
  const as = (es) => ({ title: `${r.title}, ${es ? 'por' : 'per'} ${word(r, 1, es)}`, scope: r.about });
  return { ...as(r.lang === 'es'), other: { ...as(r.lang !== 'es'), machine: false } };
};

/** Nothing can be promised twice. A thing still out past its time stays busy until it is back. */
function clash(db, r, from, to, now) {
  return (
    db.get(`SELECT id FROM rent_bookings WHERE item=? AND state IN ${BUSY} AND from_at<? AND (CASE WHEN state='out' THEN MAX(to_at,?) ELSE to_at END)>? LIMIT 1`, r.id, to, now, from) ??
    db.get('SELECT id FROM rent_blocks WHERE item=? AND ended_at IS NULL AND from_at<? AND to_at>? LIMIT 1', r.id, to, from) ??
    null
  );
}
/** Everything the renter would agree to, computed one way for the page and for the booking. */
function quote(ctx, r, f) {
  const n = units(r, f.from, f.to);
  const price = n * r.price;
  const free = Math.min(f.from, Math.max(f.from - r.cancel_hours * HOUR, ctx.now + 15 * MIN));
  const q = { units: n, per: r.per, each: r.price, price, deposit: r.deposit, lateFee: r.late_fee, total: price + r.deposit, freeUntil: free, cancelPays: Math.min(price, r.price) };
  // The free-cancel time moves with the clock when a booking is close, so the digest binds the rule, not the minute.
  const { freeUntil, ...bound } = q;
  void freeUntil;
  return { ...q, digest: priceDigest('rent', { item: r.id, owner: r.owner, title: r.title, about: r.about, from: f.from, to: f.to, cancelHours: r.cancel_hours, ...bound }) };
}
function load(ctx, x, side, states) {
  ctx.settleDue(x);
  const b = ctx.db.get('SELECT * FROM rent_bookings WHERE id=?', x);
  need(b && [].concat(side).some((s) => b[s] === ctx.actor), 'NOT_FOUND', 'That booking was not found.', 'No se encontró esa reserva.', { status: 404 });
  ctx.emit({ booking: x });
  for (const y of [b.rental_id, b.deposit_id]) if (y) ctx.settleDue(y);
  const at = [b.rental_id, b.deposit_id].filter(Boolean).map((y) => A.get(ctx.db, y));
  if (at.some((a) => ['review', 'decided'].includes(a.state))) ctx.fail('REVIEW', 'An independent person is deciding this. The money stays set aside until then.', 'Una persona independiente está decidiendo esto. El dinero sigue apartado hasta entonces.', { commit: true });
  const now = ctx.db.get('SELECT * FROM rent_bookings WHERE id=?', x);
  if (!states.includes(now.state)) ctx.fail('STATE', 'That step is no longer open for this booking.', 'Ese paso ya no está disponible para esta reserva.', { commit: true, detail: { state: now.state } });
  return [now, item(ctx.db, now.item), at[0], at[1] ?? null];
}
const set = (ctx, b, patch) => {
  const keys = Object.keys(patch);
  ctx.db.run(`UPDATE rent_bookings SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`, ...keys.map((k) => patch[k]), b.id);
  Object.assign(b, patch);
};
/** What it looked like, written down by one side while both can still see it. */
const condition = (ctx, b, moment, f) => {
  const a = A.get(ctx.db, b.deposit_id ?? b.rental_id);
  const e = A.evidence(ctx, a, { kind: 'statement', type: f.blob ? 'photo' : 'note', text: f.note, blob: f.blob });
  ctx.db.run('INSERT INTO rent_condition VALUES(?,?,?)', e, b.id, moment);
};
/** The whole deposit, or what is left of it, back where it came from. */
function depositBack(ctx, b, key = 'deposit') {
  if (!b.deposit_id) return 0;
  const left = settle.left(ctx.db, b.deposit_id);
  settle.release(ctx, { source: b.deposit_id, to: b.renter, amount: left, kind: 'deposit-return', key });
  A.close(ctx, A.get(ctx.db, b.deposit_id), 'returned');
  return left;
}
function done(ctx, b, state = 'done') {
  ctx.untimer(b.id);
  set(ctx, b, { state, ended_at: ctx.now });
  ctx.touch(...P.humans(ctx.db, b.owner), ...P.humans(ctx.db, b.renter));
}
/** What being late costs under the terms, from the earliest moment anyone said it was back. */
const lateFee = (r, b, at) => {
  const over = at - b.to_at - GRACE;
  return over > 0 ? Math.min(b.deposit, Math.ceil(over / UNIT[r.per]) * b.late_fee) : 0;
};

const commands = {
  'rent.list': {
    scope: 'work',
    org: 'sell',
    fields: { title: S(3, 100), about: T(3, 1200), price: I(1, 100_000_000), per: E('hour', 'day'), deposit: Opt(I(0, 100_000_000), 0), lateFee: Opt(I(0, 100_000_000), 0), cancelHours: Opt(I(0, 336), 24), spot: Opt(S(0, 200), ''), lang: Opt(LANG, 'en'), area: Opt(S(0, 60), ''), at: PLACE, days: Opt(I(1, 90), 60) },
    run(ctx, f) {
      need(ctx.db.val("SELECT COUNT(*) FROM rent_items WHERE owner=? AND state='on'", ctx.actor) < 50, 'LIMIT', 'You can have 50 things to rent at once.', 'Puedes tener 50 cosas en alquiler a la vez.');
      need(!f.lateFee || f.deposit, 'INPUT', 'A late charge comes out of the deposit, so ask for a deposit too.', 'El cargo por demora sale del depósito, así que pide también un depósito.', { status: 400 });
      const r = id('rn');
      const until = ctx.now + f.days * DAY;
      ctx.db.run("INSERT INTO rent_items(id,owner,person,title,about,price,per,deposit,late_fee,cancel_hours,spot,lang,area,state,at,until) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'on',?,?)", r, ctx.actor, ctx.person, f.title, f.about, f.price, f.per, f.deposit, f.lateFee, f.cancelHours, f.spot, f.lang, f.area, ctx.now, until);
      FEED.publish(ctx, { ref: r, kind: 'rental', by: ctx.actor, title: listed(f).title, body: f.about, lang: f.lang, other: listed(f).other, asset: 'USD', amount: f.price, lat: coarse(f.at.lat / 1e6), lon: coarse(f.at.lon / 1e6), area: f.area, expiresAt: until, econ: { payer: 'the-customer', beneficiary: ctx.actor, value: f.price, source: 'set-aside-when-booked', agreement: 'ps.terms.v1', proof: 'note', deadline: until, remedy: 'independent-review-and-appeal' } });
      ctx.emit({ item: r });
      return { item: r };
    },
  },
  /** New prices are for new bookings. Whoever already booked keeps exactly what they agreed to. */
  'rent.edit': {
    scope: 'work',
    org: 'sell',
    fields: { item: ID, about: Opt(T(3, 1200)), price: Opt(I(1, 100_000_000)), deposit: Opt(I(0, 100_000_000)), lateFee: Opt(I(0, 100_000_000)), spot: Opt(S(0, 200)) },
    run(ctx, f) {
      const r = item(ctx.db, f.item);
      need(r?.owner === ctx.actor && r.state === 'on', 'NOT_FOUND', 'That item was not found.', 'No se encontró ese artículo.', { status: 404 });
      const next = { about: f.about ?? r.about, price: f.price ?? r.price, deposit: f.deposit ?? r.deposit, late_fee: f.lateFee ?? r.late_fee, spot: f.spot ?? r.spot };
      need(!next.late_fee || next.deposit, 'INPUT', 'A late charge comes out of the deposit, so ask for a deposit too.', 'El cargo por demora sale del depósito, así que pide también un depósito.', { status: 400 });
      ctx.db.run('UPDATE rent_items SET about=?,price=?,deposit=?,late_fee=?,spot=? WHERE id=?', next.about, next.price, next.deposit, next.late_fee, next.spot, r.id);
      FEED.update(ctx, r.id, { body: next.about, other: JSON.stringify(listed({ ...r, ...next }).other), amount: next.price, econ: JSON.stringify({ ...JSON.parse(FEED.get(ctx.db, r.id).econ), value: next.price }) });
      return { item: r.id };
    },
  },
  'rent.close': {
    scope: 'exit',
    safe: true,
    org: 'sell',
    fields: { item: ID },
    run(ctx, f) {
      const r = item(ctx.db, f.item);
      need(r?.owner === ctx.actor && r.state === 'on', 'NOT_FOUND', 'That item was not found.', 'No se encontró ese artículo.', { status: 404 });
      ctx.db.run("UPDATE rent_items SET state='off' WHERE id=?", r.id);
      FEED.close(ctx, r.id);
      return { item: r.id, stillBooked: ctx.db.val(`SELECT COUNT(*) FROM rent_bookings WHERE item=? AND state IN ${BUSY}`, r.id) };
    },
  },
  /** Days the owner needs it. The same calendar refuses a booking and refuses a block over a booking. */
  'rent.block': {
    scope: 'work',
    org: 'sell',
    fields: { item: ID, from: AT, to: AT },
    run(ctx, f) {
      const r = item(ctx.db, f.item);
      need(r?.owner === ctx.actor, 'NOT_FOUND', 'That item was not found.', 'No se encontró ese artículo.', { status: 404 });
      need(f.to > f.from && f.to > ctx.now && f.to <= ctx.now + 365 * DAY, 'INPUT', 'Check the dates.', 'Revisa las fechas.', { status: 400 });
      need(!clash(ctx.db, r, f.from, f.to, ctx.now), 'BOOKED', 'Someone already booked part of that time.', 'Alguien ya reservó parte de ese tiempo.');
      const x = id('rb');
      ctx.db.run('INSERT INTO rent_blocks VALUES(?,?,?,?,NULL)', x, r.id, f.from, f.to);
      ctx.touch('*');
      return { block: x };
    },
  },
  'rent.unblock': {
    scope: 'work',
    org: 'sell',
    fields: { block: ID },
    run(ctx, f) {
      need(ctx.db.run('UPDATE rent_blocks SET ended_at=? WHERE id=? AND ended_at IS NULL AND item IN (SELECT id FROM rent_items WHERE owner=?)', ctx.now, f.block, ctx.actor).changes, 'NOT_FOUND', 'Those dates are not blocked.', 'Esas fechas no están bloqueadas.', { status: 404 });
      ctx.touch('*');
      return { block: f.block };
    },
  },
  'rent.book': {
    scope: 'money',
    org: 'hire',
    fields: { item: ID, from: AT, to: AT, digest: HEX },
    run(ctx, f) {
      const r = item(ctx.db, f.item);
      need(r?.state === 'on' && ctx.now < r.until, 'NOT_FOUND', 'This is not for rent right now.', 'Esto no se alquila en este momento.', { status: 404 });
      ctx.emit({ item: r.id });
      need(r.owner !== ctx.actor && !P.humans(ctx.db, r.owner).includes(ctx.person), 'SAME_PARTY', 'This is your own item.', 'Este artículo es tuyo.', { status: 400 });
      need(!ctx.hook('contact.blocked', ctx.actor, r.owner).some(Boolean), 'NOT_ALLOWED', 'You cannot rent from this person.', 'No puedes alquilarle a esta persona.', { status: 403 });
      need(f.from >= ctx.now && f.to - f.from >= HOUR && f.to <= ctx.now + 180 * DAY && f.to - f.from <= 60 * DAY, 'INPUT', 'Choose a start and an end in the next 180 days, up to 60 days long.', 'Elige inicio y fin en los próximos 180 días, por 60 días como máximo.', { status: 400 });
      need(!clash(ctx.db, r, f.from, f.to, ctx.now), 'BOOKED', 'Someone else has it for part of that time. Your money did not move.', 'Otra persona lo tiene en parte de ese tiempo. Tu dinero no se movió.');
      need(ctx.db.val(`SELECT COUNT(*) FROM rent_bookings WHERE item=? AND renter=? AND state IN ${BUSY}`, r.id, ctx.actor) < 3, 'LIMIT', 'You already have three bookings for this. Finish or cancel one first.', 'Ya tienes tres reservas de esto. Termina o cancela una primero.');
      const q = quote(ctx, r, f);
      need(q.digest === f.digest, 'STALE', `The owner changed the price or the terms. It is ${usd(q.total)[0]} now, deposit included. Your money did not move.`, `La persona dueña cambió el precio o las condiciones. Ahora son ${usd(q.total)[1]}, con depósito. Tu dinero no se movió.`, { detail: { total: q.total } });
      const x = id('bk');
      const sides = [{ who: ctx.actor, basis: 'direct', person: ctx.person }, { who: r.owner, basis: 'offer', person: r.person }];
      const [span, lapso] = [`${when(f.from)} to ${when(f.to)}`, `${when(f.from, 'es')} a ${when(f.to, 'es')}`];
      const startBy = Math.min(f.from + DAY, f.to);
      ctx.hook('money.commit', ctx.actor, 'USD', q.total);
      const make = (kind, t) => {
        const a = A.create(ctx, { kind, t, source: x, consents: sides });
        settle.reserve(ctx, { source: a.id, payer: ctx.actor, asset: 'USD', amount: t.amount });
        begin(ctx, a);
        return a.id;
      };
      const rental = make('rental', deal(ctx, { kind: 'rental', lang: r.lang, title: r.title, scope: `${r.about}\n${span}`, doneWhen: 'You have it and wrote down its condition.', other: { title: r.title, scope: `${r.about}\n${lapso}`, doneWhen: 'Lo tienes y anotaste en qué estado está.', machine: false }, amount: q.price, startAt: f.from, dueAt: startBy, cancelFreeUntil: q.freeUntil, lateCancelPay: q.cancelPays, from: f.from, to: f.to }, { payer: ctx.actor, performer: r.owner, payees: [{ who: r.owner, amount: q.price }] }));
      const dep = q.deposit
        ? make('deposit', deal(ctx, { kind: 'deposit', lang: r.lang, title: `Deposit: ${r.title}`, scope: `This is held, not paid. It goes back when the item does. The owner can ask for part of it only for damage, a missing item, or being late${q.lateFee ? ` (${usd(q.lateFee)[0]} for each ${word(r, 1)} started)` : ''}, never more than the deposit.`, doneWhen: 'The item is back, or 48 hours passed without a claim.', other: { title: `Depósito: ${r.title}`, scope: `Esto se aparta, no se paga. Vuelve cuando el artículo vuelve. Solo se puede pedir una parte por daño, falta del artículo o demora${q.lateFee ? ` (${usd(q.lateFee)[1]} por cada ${word(r, 1, true)} empezado)` : ''}, nunca más que el depósito.`, doneWhen: 'El artículo volvió, o pasaron 48 horas sin reclamo.', machine: false }, amount: q.deposit, startAt: f.from, dueAt: f.to + CLAIM }, { payer: ctx.actor, performer: r.owner, payees: [{ who: r.owner, amount: q.deposit, kind: 'fee' }] }))
        : null;
      ctx.db.run("INSERT INTO rent_bookings(id,item,owner,renter,rental_id,deposit_id,from_at,to_at,price,deposit,late_fee,cancel_pays,free_until,state,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'booked',?)", x, r.id, r.owner, ctx.actor, rental, dep, f.from, f.to, q.price, q.deposit, q.lateFee, q.cancelPays, q.freeUntil, ctx.now);
      ctx.timer(x, 'rent.start', startBy);
      tellBuyer(ctx, r.owner, x, `${named(ctx, ctx.actor)} booked ${r.title}, ${span}. ${usd(q.price)[0]} is set aside for you.`, `${named(ctx, ctx.actor)} reservó ${r.title}, ${lapso}. Hay ${usd(q.price)[1]} apartados para ti.`, 'rent');
      ctx.touch('*');
      return { booking: x, held: q.total, freeUntil: q.freeUntil };
    },
  },
  /** Before pickup only. An owner who cancels returns everything. `pays` is what the renter was shown. */
  'rent.cancel': {
    scope: 'exit',
    safe: true,
    org: ['hire', 'sell'],
    fields: { ...BOOKING, pays: Opt(I(0), 0), why: Opt(S(0, 200), '') },
    run(ctx, f) {
      const [b, r, a] = load(ctx, f.booking, ['renter', 'owner'], ['booked']);
      need(a.state === 'active' || ctx.actor === b.owner, 'STATE', 'The owner says you already have it. Say you do, or ask an independent person to decide.', 'La persona dueña dice que ya lo tienes. Confírmalo o pide que decida una persona independiente.');
      const pays = cancelCost(ctx, b, ctx.actor);
      need(f.pays === pays, 'KEEP', pays ? `Free cancelling ended ${when(b.free_until)}. The owner keeps ${usd(pays)[0]}, as shown when you booked.` : 'You can cancel this for free.', pays ? `La cancelación gratis terminó ${endEs(b.free_until)}. La persona dueña se queda con ${usd(pays)[1]}, como se indicó al reservar.` : 'Puedes cancelar gratis.', { detail: { pays } });
      if (pays) A.pay(ctx, a, [{ who: b.owner, amount: pays }], 'late');
      const back = settle.left(ctx.db, a.id);
      settle.refund(ctx, a.id, 'cancelled');
      A.close(ctx, a, 'cancelled');
      const dep = depositBack(ctx, b);
      done(ctx, b, 'cancelled');
      const other = ctx.actor === b.owner ? b.renter : b.owner;
      tellBuyer(ctx, other, b.id, `${named(ctx, ctx.actor)} cancelled ${r.title}, ${when(b.from_at)}.${other === b.renter ? ` All ${usd(back + dep)[0]} is back with you.` : ''}`, `${named(ctx, ctx.actor)} canceló ${r.title}, ${endEs(b.from_at)}.${other === b.renter ? ` Tus ${usd(back + dep)[1]} volvieron a ti.` : ''}`, 'rent');
      return { booking: b.id, returned: back + dep, paid: pays };
    },
  },
  /** Either side can write down the condition, before handing over and when it comes back. */
  'rent.note': {
    scope: 'work',
    org: ['hire', 'sell'],
    fields: { ...BOOKING, moment: E('pickup', 'return'), ...PROOF },
    run(ctx, f) {
      const [b] = load(ctx, f.booking, ['renter', 'owner'], ['booked', 'out']);
      need((f.moment === 'pickup') === (b.state === 'booked') || (b.state === 'out' && ctx.now < b.out_at + 2 * HOUR), 'STATE', 'Pickup notes close two hours after pickup, so nobody can change the story later.', 'Las notas de entrega se cierran dos horas después, para que nadie cambie la historia luego.');
      condition(ctx, b, f.moment, f);
      ctx.touch(...P.humans(ctx.db, b.owner), ...P.humans(ctx.db, b.renter));
      return { booking: b.id };
    },
  },
  /** The renter has it and wrote what it looks like. This is what pays the owner the price. */
  'rent.got': {
    scope: 'money',
    safe: true,
    org: 'hire',
    fields: { ...BOOKING, ...PROOF },
    run(ctx, f) {
      const [b, r, a] = load(ctx, f.booking, 'renter', ['booked']);
      need(ctx.now >= b.from_at - DAY, 'EARLY', `This starts ${when(b.from_at)}.`, `Esto empieza ${endEs(b.from_at)}.`);
      condition(ctx, b, 'pickup', f);
      A.pay(ctx, a, [{ who: b.owner, amount: b.price }], 'rental');
      A.close(ctx, a, 'paid', { paid: [{ who: b.owner, amount: b.price }] });
      set(ctx, b, { state: 'out', out_at: ctx.now });
      ctx.untimer(b.id);
      ctx.timer(b.id, 'rent.due', b.to_at);
      tellBuyer(ctx, b.owner, b.id, `${named(ctx, b.renter)} has ${r.title}. ${usd(b.price)[0]} is yours.${b.deposit ? ` The ${usd(b.deposit)[0]} deposit stays set aside.` : ''}`, `${named(ctx, b.renter)} ya tiene ${r.title}. ${usd(b.price)[1]} son tuyos.${b.deposit ? ` El depósito de ${usd(b.deposit)[1]} sigue apartado.` : ''}`, 'rent');
      return { booking: b.id, state: 'out', paid: b.price };
    },
  },
  /** The renter left with it and did not say so. This asks them, and an independent person decides if they stay silent. */
  'rent.handed': {
    scope: 'work',
    org: 'sell',
    fields: { ...BOOKING, ...PROOF },
    run(ctx, f) {
      const [b, r, a] = load(ctx, f.booking, 'owner', ['booked']);
      need(a.state === 'active', 'STATE', 'You already recorded this.', 'Ya lo registraste.');
      need(ctx.now >= b.from_at - DAY, 'EARLY', `This starts ${when(b.from_at)}.`, `Esto empieza ${endEs(b.from_at)}.`);
      condition(ctx, b, 'pickup', f);
      A.evidence(ctx, a, { kind: 'proof', text: f.note });
      const by = ctx.now + CLAIM;
      A.set(ctx, a, { state: 'submitted', submitted_at: ctx.now, deadline: by });
      ctx.untimer(a.id);
      ctx.timer(a.id, 'agreement.review', by);
      ctx.untimer(b.id);
      tellBuyer(ctx, b.renter, b.id, `The owner says you have ${r.title}. Say yes, or say what is wrong, before ${when(by)}.`, `La persona dueña dice que ya tienes ${r.title}. Confirma o di qué está mal antes de ${endEs(by)}.`, 'rent');
      return { booking: b.id, answerBy: by };
    },
  },
  /** The renter says it is back. From here the owner has 48 hours, whether they answer or not. */
  'rent.back': {
    scope: 'work',
    safe: true,
    org: 'hire',
    fields: { ...BOOKING, ...PROOF },
    run(ctx, f) {
      const [b, r] = load(ctx, f.booking, 'renter', ['out']);
      need(!b.back_at, 'STATE', 'You already said it is back.', 'Ya dijiste que lo devolviste.');
      condition(ctx, b, 'return', f);
      const by = ctx.now + CLAIM;
      set(ctx, b, { back_at: ctx.now });
      ctx.untimer(b.id);
      ctx.timer(b.id, 'rent.free', by);
      tellBuyer(ctx, b.owner, b.id, `${named(ctx, b.renter)} says ${r.title} is back. Check it. Without a claim before ${when(by)}, the deposit returns by itself.`, `${named(ctx, b.renter)} dice que devolvió ${r.title}. Revísalo. Sin un reclamo antes de ${when(by, 'es')}, el depósito vuelve solo.`, 'rent');
      return { booking: b.id, freeAt: by };
    },
  },
  /** The owner checks it in. Nothing asked for means the whole deposit goes back in the same step. */
  'rent.received': {
    scope: 'work',
    safe: true,
    org: 'sell',
    fields: { ...BOOKING, back: Opt(B, true), late: Opt(B, false), amount: Opt(I(0), 0), ...PROOF },
    run(ctx, f) {
      const [b, r, , d] = load(ctx, f.booking, 'owner', ['out']);
      need(f.back || ctx.now > b.to_at + GRACE, 'EARLY', `It is due back ${when(b.to_at)}. You can say it is missing after that.`, `Debe volver ${endEs(b.to_at)}. Después de esa hora puedes decir que falta.`);
      const at = b.back_at ?? ctx.now;
      const fee = f.late ? lateFee(r, b, at) : 0;
      const ask = fee + f.amount;
      need(!f.late || fee, 'INPUT', b.late_fee ? 'It was not late.' : 'This booking has no late charge.', b.late_fee ? 'No llegó tarde.' : 'Esta reserva no tiene cargo por demora.', { status: 400 });
      need(ask <= b.deposit, 'LIMIT', `You can ask for at most the deposit, ${usd(b.deposit)[0]}.`, `Puedes pedir como máximo el depósito, ${usd(b.deposit)[1]}.`, { status: 400 });
      need(!f.amount || f.blob || f.note.length >= 40, 'EVIDENCE', 'Show what happened. Add a photo, or describe exactly what is wrong and how it was before.', 'Muestra qué pasó. Agrega una foto o describe exactamente qué está mal y cómo estaba antes.', { status: 400 });
      condition(ctx, b, 'return', f);
      set(ctx, b, { back_at: f.back ? at : null, claim: ask, claim_late: fee, claim_why: ask ? f.note : null });
      if (!ask) {
        const back = depositBack(ctx, b);
        done(ctx, b);
        tellBuyer(ctx, b.renter, b.id, `${r.title} is checked in.${back ? ` Your ${usd(back)[0]} deposit is back with you.` : ''}`, `${r.title} fue recibido.${back ? ` Tu depósito de ${usd(back)[1]} volvió a ti.` : ''}`, 'rent');
        return { booking: b.id, state: 'done', returned: back };
      }
      const rest = b.deposit - ask;
      if (rest) settle.release(ctx, { source: d.id, to: b.renter, amount: rest, kind: 'deposit-return', key: 'unclaimed' });
      A.evidence(ctx, d, { kind: 'proof', type: f.blob ? 'photo' : 'note', text: f.note, blob: f.blob });
      const by = ctx.now + CLAIM;
      A.set(ctx, d, { state: 'submitted', submitted_at: ctx.now, deadline: by });
      ctx.untimer(d.id);
      ctx.timer(d.id, 'agreement.review', by);
      ctx.untimer(b.id);
      set(ctx, b, { state: 'claimed' });
      tellBuyer(ctx, b.renter, b.id, `The owner asks for ${usd(ask)[0]} of your deposit: ${f.note.slice(0, 120)}${rest ? ` The other ${usd(rest)[0]} is back with you.` : ''} Agree, or say why not, before ${when(by)}.`, `La persona dueña pide ${usd(ask)[1]} de tu depósito: ${f.note.slice(0, 120)}${rest ? ` Los otros ${usd(rest)[1]} volvieron a ti.` : ''} Acepta o explica por qué no antes de ${endEs(by)}.`, 'rent');
      return { booking: b.id, state: 'claimed', asked: ask, returned: rest, answerBy: by };
    },
  },
  'rent.agree': {
    scope: 'money',
    safe: true,
    org: 'hire',
    fields: { ...BOOKING, amount: I(1) },
    run(ctx, f) {
      const [b, r, , d] = load(ctx, f.booking, 'renter', ['claimed']);
      need(f.amount === b.claim, 'STALE', `The owner asks for ${usd(b.claim)[0]}. Look again.`, `La persona dueña pide ${usd(b.claim)[1]}. Míralo otra vez.`);
      A.pay(ctx, d, [{ who: b.owner, amount: b.claim, kind: 'fee' }], 'claim');
      A.close(ctx, d, 'paid', { paid: [{ who: b.owner, amount: b.claim }] });
      tellBuyer(ctx, b.owner, b.id, `${named(ctx, b.renter)} agreed to ${usd(b.claim)[0]} for ${r.title}.`, `${named(ctx, b.renter)} aceptó ${usd(b.claim)[1]} por ${r.title}.`, 'rent');
      return { booking: b.id, state: 'done', paid: b.claim };
    },
  },
  /** The money stays where it is and an independent person decides. Saying nothing leads to the same place. */
  'rent.object': {
    scope: 'exit',
    safe: true,
    org: 'hire',
    fields: { ...BOOKING, reason: T(10, 1000), blob: Opt(ID) },
    run(ctx, f) {
      const [b, , , d] = load(ctx, f.booking, 'renter', ['claimed']);
      A.evidence(ctx, d, { kind: 'statement', type: f.blob ? 'photo' : 'note', text: f.reason, blob: f.blob });
      return { booking: b.id, case: A.openCase(ctx, d, ctx.actor, f.reason.slice(0, 200)), held: b.claim };
    },
  },
};
/** Free for the owner always, for the renter in time, and for the renter whenever the last person still has it. */
function cancelCost(ctx, b, who) {
  const stuck = ctx.db.get("SELECT 1 FROM rent_bookings WHERE item=? AND state='out' AND id<>?", b.item, b.id);
  return who === b.owner || ctx.now < b.free_until || (stuck && ctx.now >= b.from_at) ? 0 : b.cancel_pays;
}

const timers = {
  /** Nobody said it was picked up. Without a word from either side, nothing is owed. */
  'rent.start'(ctx, ref) {
    const b = ctx.db.get('SELECT * FROM rent_bookings WHERE id=?', ref);
    const a = b && A.get(ctx.db, b.rental_id);
    if (b?.state !== 'booked' || a.state !== 'active' || (b.deposit_id && A.get(ctx.db, b.deposit_id).state !== 'active')) return;
    settle.refund(ctx, a.id, 'lapsed');
    A.close(ctx, a, 'lapsed');
    depositBack(ctx, b);
    done(ctx, b, 'cancelled');
    for (const who of [b.owner, b.renter]) tellBuyer(ctx, who, b.id, 'Nobody said it was picked up, so the booking ended. All the money went back to the renter.', 'Nadie dijo que se recogió, así que la reserva terminó. Todo el dinero volvió a quien alquilaba.', 'rent');
  },
  'rent.due'(ctx, ref) {
    const b = ctx.db.get('SELECT * FROM rent_bookings WHERE id=?', ref);
    if (b?.state !== 'out') return;
    const r = item(ctx.db, b.item);
    const by = b.to_at + CLAIM;
    ctx.timer(b.id, 'rent.free', by);
    tellBuyer(ctx, b.renter, b.id, `${r.title} is due back now.${b.late_fee ? ` After 30 minutes, each ${word(r, 1)} started can cost ${usd(b.late_fee)[0]} from the deposit.` : ''}`, `Es hora de devolver ${r.title}.${b.late_fee ? ` Después de 30 minutos, cada ${word(r, 1, true)} empezado puede costar ${usd(b.late_fee)[1]} del depósito.` : ''}`, 'rent');
    tellBuyer(ctx, b.owner, b.id, `${r.title} is due back. Say how it came back before ${when(by)}, or the deposit returns by itself.`, `Debe volver ${r.title}. Di cómo volvió antes de ${when(by, 'es')}, o el depósito vuelve solo.`, 'rent');
  },
  'rent.free'(ctx, ref) {
    const b = ctx.db.get('SELECT * FROM rent_bookings WHERE id=?', ref);
    if (b?.state !== 'out' || (b.deposit_id && A.get(ctx.db, b.deposit_id).state !== 'active')) return;
    const back = depositBack(ctx, b);
    done(ctx, b);
    for (const who of [b.owner, b.renter]) tellBuyer(ctx, who, b.id, back ? `No claim was made in time. The ${usd(back)[0]} deposit went back to the renter.` : 'This rental is finished.', back ? `Nadie reclamó a tiempo. El depósito de ${usd(back)[1]} volvió a quien alquiló.` : 'Este alquiler terminó.', 'rent');
  },
};

function closed(ctx, a, t, { outcome }) {
  const b = ctx.db.get("SELECT * FROM rent_bookings WHERE (rental_id=? OR deposit_id=?) AND ended_at IS NULL", a.id, a.id);
  if (!b) return;
  if (a.id === b.deposit_id && (outcome === 'decided' || b.state === 'claimed')) {
    // A decision about the deposit before pickup also ends the booking, so the price cannot be left hanging.
    const p = A.get(ctx.db, b.rental_id);
    if (['active', 'submitted'].includes(p.state)) {
      settle.refund(ctx, p.id, 'ended');
      A.close(ctx, p, 'cancelled');
    }
    if (!['review', 'decided'].includes(A.get(ctx.db, b.rental_id).state)) done(ctx, b);
  }
  if (a.id === b.rental_id && outcome === 'decided') {
    // Paid means the reviewer found that it was handed over, so it still has to come back.
    if (paidTo(ctx.db, a.id, b.owner)) {
      set(ctx, b, { state: 'out', out_at: ctx.now });
      ctx.timer(b.id, 'rent.due', Math.max(b.to_at, ctx.now));
    } else {
      if (b.deposit_id && A.get(ctx.db, b.deposit_id).state === 'active') depositBack(ctx, b);
      if (!b.deposit_id || A.get(ctx.db, b.deposit_id).state === 'closed') done(ctx, b, 'cancelled');
    }
  }
}

const views = {
  /** The calendar shows when it is taken, never by whom. */
  'rent.item': {
    who: 'anyone',
    fields: { item: ID, from: Opt(AT), to: Opt(AT) },
    run(ctx, f) {
      const r = item(ctx.db, f.item);
      need(r, 'NOT_FOUND', 'That item does not exist.', 'Ese artículo no existe.', { status: 404 });
      const mine = r.owner === ctx.actor;
      const { spot, person, ...open } = r;
      void person;
      const asked = f.from && f.to && f.to > f.from && f.from >= ctx.now - MIN;
      return {
        ...open, mine, now: ctx.now, on: r.state === 'on' && ctx.now < r.until, ownerCard: P.card(ctx.db, r.owner), hasPhoto: !!ctx.db.get('SELECT 1 FROM blobs WHERE ref=?', r.id),
        busy: [...ctx.db.all(`SELECT from_at,CASE WHEN state='out' THEN MAX(to_at,?) ELSE to_at END AS to_at FROM rent_bookings WHERE item=? AND state IN ${BUSY} AND (state='out' OR to_at>?)`, ctx.now, r.id, ctx.now), ...ctx.db.all('SELECT from_at,to_at FROM rent_blocks WHERE item=? AND ended_at IS NULL AND to_at>?', r.id, ctx.now)].sort((a, b) => a.from_at - b.from_at),
        quote: asked ? { ...quote(ctx, r, f), free: !clash(ctx.db, r, f.from, f.to, ctx.now) } : null,
        ...(mine && { spot, blocks: ctx.db.all('SELECT id,from_at,to_at FROM rent_blocks WHERE item=? AND ended_at IS NULL AND to_at>? ORDER BY from_at', r.id, ctx.now), bookings: ctx.db.all('SELECT id,renter,from_at,to_at,state FROM rent_bookings WHERE item=? ORDER BY from_at DESC LIMIT 40', r.id).map((b) => ({ ...b, renterName: named(ctx, b.renter) })) }),
      };
    },
  },
  'rent.booking': {
    fields: BOOKING,
    run(ctx, f) {
      const b = ctx.db.get('SELECT * FROM rent_bookings WHERE id=?', f.booking);
      need(b && [b.owner, b.renter].includes(ctx.actor), 'NOT_FOUND', 'That booking was not found.', 'No se encontró esa reserva.', { status: 404 });
      const r = item(ctx.db, b.item);
      const d = b.deposit_id && A.get(ctx.db, b.deposit_id);
      const p = A.get(ctx.db, b.rental_id);
      const paid = d ? paidTo(ctx.db, d.id, b.owner, 'fee') + paidTo(ctx.db, d.id, b.owner) : 0;
      return {
        ...b, now: ctx.now, title: r.title, about: r.about, per: r.per, spot: b.renter === ctx.actor || b.owner === ctx.actor ? r.spot : '', renting: b.renter === ctx.actor, other: P.card(ctx.db, b.renter === ctx.actor ? b.owner : b.renter), hasPhoto: !!ctx.db.get('SELECT 1 FROM blobs WHERE ref=?', r.id),
        cancelNow: b.state === 'booked' ? cancelCost(ctx, b, ctx.actor) : 0,
        lateNow: b.state === 'out' ? lateFee(r, b, b.back_at ?? ctx.now) : 0,
        heldPrice: settle.left(ctx.db, b.rental_id), heldDeposit: d ? settle.left(ctx.db, d.id) : 0, keptFromDeposit: paid,
        review: [p, d].filter((a) => a && ['review', 'decided'].includes(a.state)).map((a) => a.id)[0] ?? null,
        answerBy: [p, d].find((a) => a?.state === 'submitted')?.deadline ?? null, handed: p.state === 'submitted', freeAt: ctx.db.val("SELECT at FROM timers WHERE ref=? AND kind='rent.free'", b.id) ?? null,
        condition: ctx.db.all('SELECT e.id,e.by,e.text,e.blob,e.at,c.moment FROM rent_condition c JOIN evidence e ON e.id=c.evidence WHERE c.booking=? ORDER BY e.at', b.id).map((e) => ({ ...e, byName: named(ctx, e.by) })),
      };
    },
  },
  'rent.mine': {
    fields: {},
    run(ctx) {
      const { db, actor } = ctx;
      return {
        now: ctx.now,
        items: db.all("SELECT id,title,price,per,state FROM rent_items WHERE owner=? ORDER BY state DESC,at DESC", actor),
        bookings: db.all('SELECT b.id,b.renter,b.from_at,b.to_at,b.state,b.price,b.deposit,r.title FROM rent_bookings b JOIN rent_items r ON r.id=b.item WHERE b.renter=? OR b.owner=? ORDER BY b.ended_at IS NOT NULL,b.from_at LIMIT 60', actor, actor).map((b) => ({ ...b, renting: b.renter === actor, renter: undefined })),
      };
    },
  },
};

function audits(db) {
  const bad = [];
  for (const x of db.all("SELECT a.id FROM rent_bookings a JOIN rent_bookings b ON a.item=b.item AND a.id<b.id AND a.from_at<b.to_at AND b.from_at<a.to_at WHERE a.state IN ('booked','out') AND b.state IN ('booked','out')")) bad.push({ check: 'booked-twice', id: x.id });
  for (const b of db.all('SELECT * FROM rent_bookings')) {
    const held = (x) => (x ? settle.left(db, x) : 0);
    const want = { booked: [b.price, b.deposit], out: [0, b.deposit], claimed: [0, b.claim] }[b.state] ?? [0, 0];
    if (held(b.rental_id) !== want[0] || held(b.deposit_id) !== want[1]) bad.push({ check: 'rental-money-held', id: b.id });
    if (b.deposit_id && paidTo(db, b.deposit_id, b.owner, 'fee') + paidTo(db, b.deposit_id, b.owner) > (b.claim ?? 0) && b.state === 'done' && b.claim !== null) bad.push({ check: 'more-than-was-claimed', id: b.id });
  }
  return bad;
}

export default {
  name: 'rent',
  migrations: [{ id: 'rent-001', sql: `
CREATE TABLE rent_items(id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES principals(id), person TEXT NOT NULL, title TEXT NOT NULL, about TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>0), per TEXT NOT NULL CHECK(per IN ('hour','day')), deposit INTEGER NOT NULL CHECK(deposit>=0), late_fee INTEGER NOT NULL CHECK(late_fee>=0), cancel_hours INTEGER NOT NULL, spot TEXT NOT NULL, lang TEXT NOT NULL, area TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('on','off')), at INTEGER NOT NULL, until INTEGER NOT NULL) STRICT;
CREATE INDEX rent_items_owner ON rent_items(owner);
CREATE TABLE rent_blocks(id TEXT PRIMARY KEY, item TEXT NOT NULL REFERENCES rent_items(id), from_at INTEGER NOT NULL, to_at INTEGER NOT NULL, ended_at INTEGER, CHECK(to_at>from_at)) STRICT;
CREATE INDEX rent_blocks_item ON rent_blocks(item);
CREATE TABLE rent_bookings(id TEXT PRIMARY KEY, item TEXT NOT NULL REFERENCES rent_items(id), owner TEXT NOT NULL, renter TEXT NOT NULL, rental_id TEXT NOT NULL UNIQUE REFERENCES agreements(id), deposit_id TEXT UNIQUE REFERENCES agreements(id), from_at INTEGER NOT NULL, to_at INTEGER NOT NULL, price INTEGER NOT NULL CHECK(price>0), deposit INTEGER NOT NULL CHECK(deposit>=0), late_fee INTEGER NOT NULL, cancel_pays INTEGER NOT NULL, free_until INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('booked','out','claimed','done','cancelled')), out_at INTEGER, back_at INTEGER, claim INTEGER CHECK(claim IS NULL OR claim BETWEEN 0 AND deposit), claim_late INTEGER, claim_why TEXT, at INTEGER NOT NULL, ended_at INTEGER, CHECK(to_at>from_at), CHECK((ended_at IS NOT NULL)=(state IN ('done','cancelled')))) STRICT;
CREATE INDEX rent_bookings_item ON rent_bookings(item,state,from_at);
CREATE INDEX rent_bookings_renter ON rent_bookings(renter);
CREATE INDEX rent_bookings_owner ON rent_bookings(owner);
CREATE TABLE rent_condition(evidence TEXT PRIMARY KEY, booking TEXT NOT NULL REFERENCES rent_bookings(id), moment TEXT NOT NULL CHECK(moment IN ('pickup','return'))) STRICT;
CREATE INDEX rent_condition_booking ON rent_condition(booking);
` }],
  commands,
  views,
  timers,
  audits: [audits],
  hooks: {
    'agreement.closed': closed,
    'me.export': (ctx, person) => ({ rentals: { items: ctx.db.all('SELECT id,title,about,price,per,deposit,state,at FROM rent_items WHERE owner=?', person), bookings: ctx.db.all('SELECT id,item,from_at,to_at,price,deposit,state,claim,claim_why,at,ended_at FROM rent_bookings WHERE renter=? OR owner=?', person, person) } }),
  },
  capabilities: [{ id: 'rent.book', version: 1, en: 'Rent a thing with a calendar and a deposit held apart', es: 'Alquilar algo con calendario y un depósito apartado', status: 'simulated', command: 'rent.book', gate: 'A licensed provider that can hold a deposit, and local rental, insurance and safety rules checked for the kind of item.', proof: 'test/accept/rent.test.mjs' }],
};
