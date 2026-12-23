import assert from 'node:assert/strict';
import test from 'node:test';
import { DAY, HOUR, YBOR, refused, town } from '../town.mjs';

const clean = (w) => assert.deepEqual(w.engine.audit().problems, []);
const money = async (p) => (await p.view('money')).balances.USD?.available ?? 0;
const PHOTO = { mime: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' };
const notes = async (p) => (await p.view('notices')).list.map((n) => n.en);

/* ---------- something used, from one neighbor to another ---------- */
const BIKE = { title: 'Blue bike', about: 'Seven gears, new tires, a scratch on the frame.', condition: 'good', price: 12000, area: 'Ybor City', at: YBOR };
async function buy(buyer, listing, amount, meetBy) {
  const v = await buyer.view('used.item', { listing, amount });
  return { digest: v.digest, send: () => buyer.do('used.buy', { listing, amount: v.amount, meetBy, digest: v.digest }) };
}

test('a used bike is paid for only after the buyer has seen it and said yes', async (t) => {
  const w = await town(t);
  const [ana, ben, eve] = [await w.phone('ana'), await w.phone('ben', 'Ben', { usd: 20000 }), await w.phone('eve', 'Eve', { usd: 20000 })];
  const { listing } = await ana.do('used.list', BIKE);
  await ana.do('shop.photo', { ref: listing, ...PHOTO });
  assert.equal((await ben.view('used.item', { listing })).hasPhoto, true);
  await assert.rejects(eve.do('shop.photo', { ref: listing, ...PHOTO }), refused('NOT_FOUND'));
  const meet = w.clock.at + 5 * HOUR;
  await assert.rejects((await buy(ana, listing, 12000, meet)).send(), refused('SAME_PARTY'));

  const { deal, held } = await (await buy(ben, listing, 12000, meet)).send();
  assert.equal(held, 12000);
  assert.equal(await money(ana), 0);
  assert.deepEqual((await eve.view('feed', { kinds: ['sale'] })).list, []);
  await ana.do('used.spot', { deal, spot: 'Centro Ybor, by the fountain' });
  assert.equal((await ben.view('used.deal', { deal })).spot, 'Centro Ybor, by the fountain');
  assert.equal((await eve.view('used.item', { listing })).spot, undefined);
  await assert.rejects(eve.view('used.deal', { deal }), refused('NOT_FOUND'));

  // Ben looks at it and does not want it. Everything returns and the bike is up again, with no reason owed.
  assert.equal((await ben.do('used.refuse', { deal, why: 'The brakes do not work' })).returned, 12000);
  assert.equal(await money(ben), 20000);
  assert.equal((await eve.view('feed', { kinds: ['sale'] })).list[0].ref, listing);

  const { deal: two } = await (await buy(eve, listing, 12000, meet)).send();
  await assert.rejects(ana.do('used.take', { deal: two }), refused('NOT_FOUND'));
  await eve.do('used.take', { deal: two });
  assert.deepEqual([await money(ana), await money(eve)], [12000, 8000]);
  await assert.rejects(eve.do('used.refuse', { deal: two }), refused('STATE'));
  assert.equal((await ben.view('used.item', { listing })).state, 'sold');
  clean(w);
});

test('two people buy the same bike at once, offers wait for a yes, and silence returns the money', async (t) => {
  const w = await town(t);
  const [ana, ben, eve, lou] = [await w.phone('ana'), await w.phone('ben', 'Ben', { usd: 20000 }), await w.phone('eve', 'Eve', { usd: 20000 }), await w.phone('lou', 'Lou', { usd: 20000 })];
  const { listing } = await ana.do('used.list', BIKE);
  const meet = w.clock.at + 2 * DAY;
  const low = await (await buy(lou, listing, 9000, meet)).send();
  assert.equal(low.state, 'offered');
  const tries = await Promise.all([ben, eve].map((p) => buy(p, listing, 12000, meet)));
  const done = await Promise.allSettled(tries.map((x) => x.send()));
  assert.deepEqual(done.map((d) => d.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(done.find((d) => d.status === 'rejected').reason.code, 'TAKEN');
  assert.equal((await money(ben)) + (await money(eve)), 28000);
  assert.equal(await money(lou), 20000, 'the lower offer is returned in the same step');

  // The seller never shows up. Nobody says it changed hands, so the money goes home and the bike is up again.
  await w.wait(3 * DAY + HOUR);
  assert.equal((await money(ben)) + (await money(eve)), 40000);
  assert.equal((await lou.view('used.item', { listing })).state, 'open');

  const { deal: slow } = await (await buy(lou, listing, 9000, w.clock.at + 3 * DAY)).send();
  await w.wait(DAY);
  assert.equal((await lou.view('used.deal', { deal: slow })).state, 'returned');
  const { deal } = await (await buy(lou, listing, 9500, w.clock.at + DAY)).send();
  const v = await ana.view('used.deal', { deal });
  await ana.do('used.answer', { deal, yes: true, digest: v.digest });
  await lou.do('used.take', { deal });
  assert.equal(await money(ana), 9500);
  clean(w);
});

test('an edited listing cannot be sold under the old description, and a sale cannot be relabelled as a gift', async (t) => {
  const w = await town(t);
  const [ana, ben, mina] = [await w.phone('ana'), await w.phone('ben', 'Ben', { usd: 20000 }), await w.phone('mina')];
  w.role(mina.person, 'reviewer');
  const { listing } = await ana.do('used.list', BIKE);
  const meet = w.clock.at + 5 * HOUR;
  const old = await buy(ben, listing, 12000, meet);
  await ana.do('used.edit', { listing, about: 'Seven gears, new tires. The frame is cracked.' });
  await assert.rejects(old.send(), refused('STALE'));
  const { deal } = await (await buy(ben, listing, 12000, meet)).send();

  const terms = { kind: 'gift', title: 'Just a gift', scope: 'A gift between friends for the bike', doneWhen: 'You have it', evidence: 'note', amount: 12000, funding: 'unfunded', dueAt: w.clock.at + DAY, reviewHours: 24 };
  for (const [who, to, i] of [[ana, '@ben', 'do'], [ben, '@ana', 'pay']])
    await assert.rejects(who.do('agreement.propose', { to, i, terms }), (e) => refused('PROTECTED')(e) && e.detail.ref === deal);
  for (const [name, input] of [['agreement.amend', { base: 'a'.repeat(64), terms: { ...terms, funding: 'reserved', amount: 1 } }], ['agreement.submit', { note: 'Delivered' }], ['agreement.cancel', {}]])
    await assert.rejects(ana.do(name, { agreement: deal, ...input }), refused('OWN_PAGE'));
  await ben.do('used.refuse', { deal });
  await assert.rejects(ben.do('agreement.propose', { to: '@ana', i: 'pay', terms }), refused('PROTECTED'), 'refusing the protected sale does not open the door either');

  // Ana says Ben has it. Ben says nothing. That is a question for an independent person, never a payment.
  const { deal: two } = await (await buy(ben, listing, 12000, meet)).send();
  await ana.do('used.handed', { deal: two, note: 'He rode it away after we met' });
  await w.wait(48 * HOUR);
  assert.equal(await money(ana), 0);
  assert.equal((await ben.view('used.deal', { deal: two })).agreement, 'review');
  await assert.rejects(ana.do('used.cancel', { deal: two }), refused('REVIEW'));
  await ben.do('agreement.state', { agreement: two, note: 'I never met her that day.' });
  await mina.do('case.take', { agreement: two });
  await mina.do('case.decide', { agreement: two, awards: [], explanation: 'Nothing shows that the bike changed hands.' });
  await w.wait(73 * HOUR);
  assert.equal(await money(ben), 20000);
  assert.equal((await ben.view('used.item', { listing })).state, 'closed');
  clean(w);
});

test('a plain promise cannot stand in for a sale, whatever the deal is called at first', async (t) => {
  const w = await town(t);
  const [ana, ben] = [await w.phone('ana'), await w.phone('ben', 'Ben', { usd: 20000 })];
  const terms = { kind: 'sale', title: 'Blue bike', scope: 'The blue bike we talked about', doneWhen: 'Ben has the bike', evidence: 'note', amount: 12000, dueAt: w.clock.at + DAY, reviewHours: 24 };
  await assert.rejects(ana.do('agreement.propose', { to: '@ben', i: 'do', terms: { ...terms, funding: 'unfunded' } }), refused('PROTECTED'));
  const { agreement, digest } = await ana.do('agreement.propose', { to: '@ben', i: 'do', terms });
  await assert.rejects(ana.do('agreement.revise', { agreement, base: digest, terms: { ...terms, funding: 'unfunded' } }), refused('PROTECTED'));
  await assert.rejects(ana.do('agreement.revise', { agreement, base: digest, terms: { ...terms, kind: 'gift', funding: 'none', amount: 0 } }), refused('PROTECTED'));
  // The same deal with its protection works like any other deal.
  await ben.do('agreement.accept', { agreement, digest, fund: true });
  assert.equal(await money(ben), 8000);
  clean(w);
});

/* ---------- lending something ---------- */
const DRILL = { title: 'Hammer drill', about: 'With three bits and a case.', price: 1500, per: 'day', deposit: 6000, lateFee: 1000, cancelHours: 24, spot: '1901 N 13th St, ring twice', area: 'Ybor City', at: YBOR };
const OK = { note: 'Works, case and three bits inside' };
async function book(renter, item, from, to) {
  const { quote } = await renter.view('rent.item', { item, from, to });
  return { quote, send: () => renter.do('rent.book', { item, from, to, digest: quote.digest }) };
}
async function lent(w, more = {}) {
  const [ana, ben] = [await w.phone('ana'), await w.phone('ben', 'Ben', { usd: 30000 })];
  const { item } = await ana.do('rent.list', { ...DRILL, ...more });
  const from = w.clock.at + 2 * HOUR;
  const to = from + 2 * DAY;
  const { booking } = await (await book(ben, item, from, to)).send();
  w.skip(2 * HOUR);
  await ben.do('rent.got', { booking, ...OK });
  return { ana, ben, item, booking, from, to };
}

test('a drill is rented, comes back, and the deposit goes home in the same step', async (t) => {
  const w = await town(t);
  const [ana, ben, eve] = [await w.phone('ana'), await w.phone('ben', 'Ben', { usd: 30000, lang: 'es' }), await w.phone('eve', 'Eve', { usd: 30000 })];
  const { item } = await ana.do('rent.list', DRILL);
  const from = w.clock.at + 3 * DAY;
  const { quote, send } = await book(ben, item, from, from + 2 * DAY);
  assert.deepEqual([quote.price, quote.deposit, quote.total, quote.free], [3000, 6000, 9000, true]);
  const { booking } = await send();
  assert.equal(await money(ben), 21000);
  assert.equal(await money(ana), 0);
  // The exact address is for the person who booked. A stranger sees when it is taken and not by whom.
  assert.equal((await ben.view('rent.booking', { booking })).spot, DRILL.spot);
  const seen = await eve.view('rent.item', { item });
  assert.equal(seen.spot, undefined);
  assert.deepEqual(seen.busy, [{ from_at: from, to_at: from + 2 * DAY }]);
  assert.ok(!JSON.stringify(seen).includes(ben.person));
  await assert.rejects(eve.view('rent.booking', { booking }), refused('NOT_FOUND'));

  await assert.rejects(ben.do('rent.got', { booking, ...OK }), refused('EARLY'));
  w.skip(3 * DAY);
  const { blob } = await ben.do('evidence.photo', { agreement: (await ben.view('rent.booking', { booking })).deposit_id, ...PHOTO });
  await ben.do('rent.got', { booking, note: 'Small dent on the case already', blob });
  assert.equal(await money(ana), 3000);
  await ana.do('rent.note', { booking, moment: 'pickup', note: 'Agreed, the dent was there' });
  w.skip(3 * HOUR);
  await assert.rejects(ana.do('rent.note', { booking, moment: 'pickup', note: 'Actually it was perfect' }), refused('STATE'));
  w.skip(DAY);
  await ben.do('rent.back', { booking, note: 'Back in its case, all three bits' });
  const done = await ana.do('rent.received', { booking, ...OK });
  assert.deepEqual([done.state, done.returned], ['done', 6000]);
  assert.equal(await money(ben), 27000);
  const after = await ben.view('rent.booking', { booking });
  assert.deepEqual(after.condition.map((c) => c.moment), ['pickup', 'pickup', 'return', 'return']);
  clean(w);
});

test('nobody can book the same days twice, not even at the same instant', async (t) => {
  const w = await town(t);
  const [ana, ben, eve] = [await w.phone('ana'), await w.phone('ben', 'Ben', { usd: 30000 }), await w.phone('eve', 'Eve', { usd: 30000 })];
  const { item } = await ana.do('rent.list', DRILL);
  const from = w.clock.at + DAY;
  const both = await Promise.all([book(ben, item, from, from + 2 * DAY), book(eve, item, from + DAY, from + 3 * DAY)]);
  const done = await Promise.allSettled(both.map((b) => b.send()));
  assert.deepEqual(done.map((d) => d.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(done.find((d) => d.status === 'rejected').reason.code, 'BOOKED');
  assert.equal((await money(ben)) + (await money(eve)), 60000 - 9000);
  const [start, end] = [done[0].status === 'fulfilled' ? from : from + DAY, done[0].status === 'fulfilled' ? from + 2 * DAY : from + 3 * DAY];
  // Back to back is fine: one ends exactly when the next begins.
  await (await book(eve, item, end, end + DAY)).send();
  await assert.rejects(ana.do('rent.block', { item, from: start, to: end }), refused('BOOKED'));
  const { block } = await ana.do('rent.block', { item, from: end + 2 * DAY, to: end + 3 * DAY });
  const q = await book(ben, item, end + 2 * DAY, end + 3 * DAY);
  assert.equal(q.quote.free, false);
  await assert.rejects(q.send(), refused('BOOKED'));
  await ana.do('rent.unblock', { block });

  // A price that changed after the page was opened is never charged under the old yes.
  const stale = await book(ben, item, end + 2 * DAY, end + 3 * DAY);
  await ana.do('rent.edit', { item, price: 2500 });
  const [post] = (await ana.view('feed', { kinds: ['rental'] })).list;
  assert.deepEqual([post.title, post.other.title, post.amount], ['Hammer drill, per day', 'Hammer drill, por día', 2500]);
  await assert.rejects(stale.send(), refused('STALE'));
  clean(w);
});

test('a deposit claim needs something to show, never passes the deposit, and returns the rest at once', async (t) => {
  const w = await town(t);
  const { ana, ben, booking } = await lent(w);
  w.skip(DAY);
  await assert.rejects(ana.do('rent.received', { booking, amount: 6001, note: 'It came back completely broken and dirty, sorry.' }), refused('LIMIT'));
  await assert.rejects(ana.do('rent.received', { booking, amount: 2500, note: 'Broken' }), refused('EVIDENCE'));
  assert.equal(await money(ben), 30000 - 9000);
  const { deposit_id: d } = await ana.view('rent.booking', { booking });
  const { blob } = await ana.do('evidence.photo', { agreement: d, ...PHOTO });
  const c = await ana.do('rent.received', { booking, amount: 2500, note: 'The chuck is cracked', blob });
  assert.deepEqual([c.state, c.asked, c.returned], ['claimed', 2500, 3500]);
  assert.equal(await money(ben), 30000 - 9000 + 3500);
  await assert.rejects(ben.do('rent.agree', { booking, amount: 1000 }), refused('STALE'));
  await ben.do('rent.agree', { booking, amount: 2500 });
  assert.deepEqual([await money(ana), await money(ben)], [3000 + 2500, 30000 - 5500]);
  await assert.rejects(ana.do('rent.received', { booking, amount: 100, note: 'And one more thing that I forgot to say then.' }), refused('STATE'));
  clean(w);
});

test('a renter who objects, and a renter who says nothing, both get an independent decision', async (t) => {
  const w = await town(t);
  const { ana, ben, booking } = await lent(w);
  const mina = await w.phone('mina');
  w.role(mina.person, 'reviewer');
  w.skip(DAY);
  await ana.do('rent.received', { booking, amount: 6000, note: 'The motor smells burnt and it was fine when it left here.' });
  await ben.do('rent.object', { booking, reason: 'It smelled like that on the first day. See my pickup note.' });
  await assert.rejects(ben.do('rent.agree', { booking, amount: 6000 }), refused('REVIEW'));
  const { deposit_id: d } = await ben.view('rent.booking', { booking });
  await mina.do('case.take', { agreement: d });
  await assert.rejects(mina.do('case.decide', { agreement: d, awards: [{ who: ana.person, amount: 6001 }], explanation: 'More than was ever set aside for this.' }), (e) => e.status >= 400);
  await mina.do('case.decide', { agreement: d, awards: [{ who: ana.person, amount: 1500 }], explanation: 'Some wear is shown, but not that the whole motor failed.' });
  await w.wait(73 * HOUR);
  assert.deepEqual([await money(ana), await money(ben)], [4500, 30000 - 4500]);
  assert.equal((await ben.view('rent.booking', { booking })).state, 'done');
  clean(w);

  const v = await town(t);
  const two = await lent(v);
  v.skip(DAY);
  await two.ana.do('rent.received', { booking: two.booking, amount: 6000, note: 'The motor smells burnt and it was fine when it left here.' });
  await v.restart();
  await v.wait(48 * HOUR);
  const b = await two.ben.view('rent.booking', { booking: two.booking });
  assert.equal(b.review, b.deposit_id);
  assert.deepEqual([await money(two.ana), b.heldDeposit], [3000, 6000]);
  clean(v);
});

test('a thing lent without a deposit still has a calendar, a condition record and an ending', async (t) => {
  const w = await town(t);
  const { ana, ben, item, booking, from } = await lent(w, { deposit: 0, lateFee: 0 });
  await ben.do('rent.back', { booking, note: 'Back in its case' });
  await assert.rejects(ana.do('rent.received', { booking, amount: 1, note: 'There is a small mark on the side of the case now.' }), refused('LIMIT'));
  await ana.do('rent.received', { booking, note: 'All good' });
  assert.equal((await ben.view('rent.booking', { booking })).condition.length, 3);
  assert.equal(await money(ana), 3000);
  // Holding the whole calendar costs real money and is capped.
  for (const n of [5, 7, 9]) await (await book(ben, item, from + n * DAY, from + (n + 1) * DAY)).send();
  await assert.rejects((await book(ben, item, from + 20 * DAY, from + 21 * DAY)).send(), refused('LIMIT'));
  await assert.rejects(ana.do('rent.list', { ...DRILL, deposit: 0 }), refused('INPUT'));
  clean(w);
});

test('a late return costs what was agreed, and with no claim the deposit comes back by itself', async (t) => {
  const w = await town(t);
  const { ana, ben, item, booking, to } = await lent(w);
  const eve = await w.phone('eve', 'Eve', { usd: 30000 });
  await assert.rejects(ana.do('rent.received', { booking, back: false, amount: 6000, note: 'He has not brought it back and he is not answering.' }), refused('EARLY'));
  const next = await (await book(eve, item, to + 2 * HOUR, to + 2 * DAY)).send();
  w.clock.at = to + 25 * HOUR;
  w.engine.sweep();
  assert.ok((await notes(ben)).some((n) => /due back now/.test(n)));
  assert.equal((await ben.view('rent.booking', { booking })).lateNow, 2000);
  // The last person still has it, so the next one leaves for free even though the free time is over.
  assert.equal((await eve.do('rent.cancel', { booking: next.booking })).returned, 9000);
  await ben.do('rent.back', { booking, note: 'Sorry, back now' });
  w.skip(20 * HOUR);
  await assert.rejects(ana.do('rent.received', { booking, late: true, amount: 4001, note: 'Late by a day and the case is badly cracked on one side.' }), refused('LIMIT'));
  const c = await ana.do('rent.received', { booking, late: true, note: 'Came back a day late' });
  assert.deepEqual([c.asked, c.returned], [2000, 4000], 'counted to when it came back, not to when the owner looked');
  await ben.do('rent.agree', { booking, amount: 2000 });
  assert.equal(await money(ana), 5000);

  const { booking: two } = await (await book(ben, item, w.clock.at + HOUR, w.clock.at + DAY)).send();
  w.skip(HOUR);
  await ben.do('rent.got', { booking: two, ...OK });
  await ben.do('rent.back', { booking: two, ...OK });
  const before = await money(ben);
  await w.wait(48 * HOUR);
  assert.equal(await money(ben), before + 6000);
  await assert.rejects(ana.do('rent.received', { booking: two, amount: 100, note: 'I only looked at it today and there is a scratch.' }), refused('STATE'));
  clean(w);
});

test('a booking nobody picks up returns everything, and cancelling late costs only what was shown', async (t) => {
  const w = await town(t);
  const [ana, ben, mina] = [await w.phone('ana'), await w.phone('ben', 'Ben', { usd: 30000 }), await w.phone('mina')];
  w.role(mina.person, 'reviewer');
  const { item } = await ana.do('rent.list', DRILL);
  const at = w.clock.at;
  const one = await (await book(ben, item, at + 2 * DAY, at + 4 * DAY)).send();
  assert.equal((await ben.do('rent.cancel', { booking: one.booking })).returned, 9000);
  const two = await (await book(ben, item, at + 2 * DAY, at + 4 * DAY)).send();
  w.skip(30 * HOUR);
  await assert.rejects(ben.do('rent.cancel', { booking: two.booking }), (e) => refused('KEEP')(e) && e.detail.pays === 1500);
  const late = await ben.do('rent.cancel', { booking: two.booking, pays: 1500 });
  assert.deepEqual([late.returned, late.paid], [7500, 1500]);
  const three = await (await book(ben, item, at + 2 * DAY, at + 4 * DAY)).send();
  assert.equal((await ana.do('rent.cancel', { booking: three.booking, why: 'It broke' })).returned, 9000);
  const four = await (await book(ben, item, at + 2 * DAY, at + 4 * DAY)).send();
  await w.wait(3 * DAY);
  assert.equal((await ben.view('rent.booking', { booking: four.booking })).state, 'cancelled');
  assert.equal(await money(ben), 30000 - 1500);

  // Ben left with it and never said so. The price waits for a person, and if it is owed the drill still has to come back.
  const five = await (await book(ben, item, w.clock.at + HOUR, w.clock.at + 10 * DAY)).send();
  w.skip(HOUR);
  await ana.do('rent.handed', { booking: five.booking, note: 'He put it in his truck at noon' });
  await assert.rejects(ben.do('rent.cancel', { booking: five.booking, pays: 1500 }), refused('STATE'));
  await w.wait(48 * HOUR);
  const { rental_id: r } = await ana.view('rent.booking', { booking: five.booking });
  await mina.do('case.take', { agreement: r });
  await mina.do('case.decide', { agreement: r, awards: [{ who: ana.person, amount: 15000 }], explanation: 'The street camera still shows the drill in the truck.' });
  await w.wait(73 * HOUR);
  const b = await ben.view('rent.booking', { booking: five.booking });
  assert.deepEqual([b.state, b.heldDeposit, await money(ana)], ['out', 6000, 1500 + 15000]);
  await ben.do('rent.back', { booking: five.booking, ...OK });
  await ana.do('rent.received', { booking: five.booking, ...OK });
  assert.equal(await money(ben), 30000 - 1500 - 15000);
  clean(w);
});

test('the checks behind used sales and rentals notice a row that was changed by hand', async (t) => {
  const w = await town(t);
  const { ana, ben, item, booking } = await lent(w);
  const { listing } = await ana.do('used.list', BIKE);
  const { deal } = await (await buy(ben, listing, 12000, w.clock.at + 5 * HOUR)).send();
  await ben.do('used.take', { deal });
  const later = w.clock.at + 5 * DAY;
  const { booking: next } = await (await book(ben, item, later, later + DAY)).send();
  clean(w);

  const { db } = w.engine;
  for (const [table, id, column, wrong, check] of [
    ['used_deals', deal, 'amount', 1, 'used-money-not-all-settled'],
    ['used_items', listing, 'state', 'closed', 'sold-once'],
    ['rent_bookings', booking, 'deposit', 5999, 'rental-money-held'],
    ['rent_bookings', booking, 'state', 'booked', 'rental-money-held'],
    ['rent_bookings', next, 'from_at', w.clock.at, 'booked-twice'],
  ]) {
    const was = db.val(`SELECT ${column} FROM ${table} WHERE id=?`, id);
    db.run(`UPDATE ${table} SET ${column}=? WHERE id=?`, wrong, id);
    const found = w.engine.audit().problems.map((p) => p.check);
    db.run(`UPDATE ${table} SET ${column}=? WHERE id=?`, was, id);
    assert.ok(found.includes(check), `${table}.${column} was changed and the checks said ${JSON.stringify(found)}`);
  }
  clean(w);
});
