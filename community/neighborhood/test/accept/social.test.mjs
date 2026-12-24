import assert from 'node:assert/strict';
import test from 'node:test';
import { study } from '../../bench/fairness.mjs';
import { Phone } from '../../client.mjs';
import { DAY, HOUR, MIN, job, refused, town } from '../town.mjs';

const clean = (w) => assert.deepEqual(w.engine.audit().problems, []);
const phones = (w, ...handles) => Promise.all(handles.map((h) => w.phone(h, undefined, { usd: 200_00 })));
const small = (clock, more) => job(clock, { title: 'Water the plants', amount: 1000, lateCancelPay: 0, costs: [], ...more });
/** One whole deal: posted, taken, done, approved and paid. */
async function deal(w, payer, worker, more) {
  const { offer, digest } = await payer.do('work.post', small(w.clock, more));
  const { agreement } = await worker.do('work.claim', { offer, digest });
  const { evidence } = await worker.do('agreement.submit', { agreement, note: 'All done.' });
  await payer.do('agreement.approve', { agreement, evidence });
  return agreement;
}
const started = async (w, payer, worker, more) => {
  const { offer, digest } = await payer.do('work.post', small(w.clock, more));
  return { offer, ...(await worker.do('work.claim', { offer, digest })) };
};
const about = (p, ref) => p.view('post.about', { ref });
const say = (from, to, text, more) => from.do('chat.say', { to: to.person, text, ...more });
const talk = async (p, other) => (await p.view('chat', { with: other.person })).messages.map((m) => m.text);
const told = async (p, kind) => (await p.view('notices')).list.filter((n) => n.kind === kind).map((n) => n.en);

test('a profile counts finished deals, says how each was confirmed, and reads the same to everyone', async (t) => {
  const w = await town(t);
  const [rosa, maya, leo] = await phones(w, 'rosa', 'maya', 'leo');
  const fresh = await maya.view('profile', { who: '@maya' });
  assert.equal(fresh.record.did.count + fresh.record.paid.count, 0);

  await deal(w, rosa, maya);
  await deal(w, rosa, maya, { kind: 'errand', title: 'Carry a box' });
  await deal(w, leo, maya, { title: 'Sweep the porch' });
  // Agreed without setting money aside, and confirmed by the person who promised to pay.
  const { agreement, digest } = await rosa.do('agreement.propose', { to: '@maya', i: 'pay', terms: { kind: 'job', title: 'Fold shirts', scope: 'Fold ten shirts.', doneWhen: 'Ten are folded.', amount: 500, funding: 'unfunded', evidence: 'note', dueAt: w.clock.at + HOUR } });
  await maya.do('agreement.accept', { agreement, digest });
  await rosa.do('agreement.approve', { agreement, evidence: (await maya.do('agreement.submit', { agreement, note: 'Folded.' })).evidence });

  const did = (await leo.view('profile', { who: '@maya' })).record.did;
  assert.deepEqual(did, { count: 4, held: 3, people: 2, back: 1, decided: 0, proof: { note: 4 }, kinds: { job: 3, errand: 1 } });
  assert.deepEqual((await maya.view('profile', { who: '@rosa' })).record.paid, { count: 3, held: 2, people: 1, back: 1, decided: 0, proof: { note: 3 }, kinds: { job: 2, errand: 1 } });

  // Her own page is exactly what others see. Only her buttons differ. A visitor sees it too.
  const { you: mine, ...own } = await maya.view('profile', { who: '@maya' });
  const { you: theirs, ...seen } = await leo.view('profile', { who: '@maya' });
  const { you: nobody, ...open } = await new Phone(w.url).view('profile', { who: '@maya' });
  assert.deepEqual(own, seen);
  assert.deepEqual(open, seen);
  assert.deepEqual([mine.self, theirs.self, nobody], [true, false, null]);
  assert.doesNotMatch(JSON.stringify(seen), /score|rating|rank|average|"amount":(500|1000)|follower/i);

  // Paying your own business does not build a history.
  const shop = (await leo.do('org.create', { kind: 'org', handle: 'leoshop', name: 'Leo Shop' })).org;
  await deal(w, leo, leo, {}).then(() => assert.fail('taking your own offer must be refused'), refused('SAME_PARTY'));
  const self = await leo.do('agreement.propose', { to: shop, i: 'pay', terms: { kind: 'job', title: 'Easy history', scope: 'Nothing at all.', doneWhen: 'Right away.', amount: 100, funding: 'unfunded', evidence: 'note', dueAt: w.clock.at + HOUR } }).catch((e) => e);
  if (self.agreement) {
    await leo.do('agreement.accept', { agreement: self.agreement, digest: self.digest }, { as: shop });
    const { evidence } = await leo.do('agreement.submit', { agreement: self.agreement, note: 'Done.' }, { as: shop });
    await leo.do('agreement.approve', { agreement: self.agreement, evidence });
    await assert.rejects(leo.do('recommend.write', { agreement: self.agreement, text: 'Best shop in town' }), refused('SAME_PARTY'));
  }
  assert.equal((await rosa.view('profile', { who: '@leoshop' })).record.did.count, 0);
  clean(w);
});

test('only someone who finished a deal can recommend, once per deal, and the other side can reply', async (t) => {
  const w = await town(t);
  const [rosa, maya, eve] = await phones(w, 'rosa', 'maya', 'eve');
  const live = await started(w, rosa, maya);
  await assert.rejects(rosa.do('recommend.write', { agreement: live.agreement, text: 'Great so far' }), refused('NOT_DONE'));
  await maya.do('agreement.cancel', { agreement: live.agreement });
  await assert.rejects(rosa.do('recommend.write', { agreement: live.agreement, text: 'Never happened' }), refused('NOT_DONE'));

  const agreement = await deal(w, rosa, maya);
  await assert.rejects(eve.do('recommend.write', { agreement, text: 'I was not there' }), refused('NOT_DONE'));
  await assert.rejects(rosa.do('recommend.write', { agreement, text: 'See more at example.com' }), refused('LINK'));
  await rosa.do('recommend.write', { agreement, text: 'On time and careful.' });
  const again = await rosa.do('recommend.write', { agreement, text: 'On time, careful, and kind to my plants.' });
  assert.equal(again.edited, true);
  await assert.rejects(rosa.do('recommend.write', { agreement, text: 'Something else entirely.' }), refused('WAIT'));
  assert.deepEqual(await told(maya, 'recommendation'), ['Rosa changed what they wrote about you. You can reply.', 'Rosa recommended you. You can reply.'], 'words cannot change behind her back');
  await assert.rejects(eve.do('recommend.reply', { recommendation: again.recommendation, text: 'Hello' }), refused('NOT_FOUND'));
  await maya.do('recommend.reply', { recommendation: again.recommendation, text: 'Thank you, Rosa.' });
  await maya.do('recommend.write', { agreement, text: 'Clear instructions and paid right away.' });

  const [r, ...rest] = (await eve.view('profile', { who: '@maya' })).recommendations;
  assert.equal(rest.length, 0);
  assert.deepEqual([r.text, r.reply, r.by.handle, r.kind], ['On time, careful, and kind to my plants.', 'Thank you, Rosa.', 'rosa', 'job']);
  assert.equal((await eve.view('profile', { who: '@rosa' })).recommendations[0].text, 'Clear instructions and paid right away.');
  await rosa.do('recommend.remove', { recommendation: again.recommendation });
  assert.equal((await eve.view('profile', { who: '@maya' })).recommendations.length, 0);

  // Work again with the last terms. The repeat is counted without anyone writing a word.
  const last = (await rosa.view('agreement', { agreement })).terms;
  const { v, payer, performer, payees, sponsor, ...terms } = last;
  const next = await rosa.do('agreement.propose', { to: '@maya', i: 'pay', again: agreement, fund: true, terms: { ...terms, startAt: last.startAt + 7 * DAY, dueAt: last.dueAt + 7 * DAY, cancelFreeUntil: last.cancelFreeUntil + 7 * DAY } });
  await maya.do('agreement.accept', { agreement: next.agreement, digest: next.digest });
  assert.equal((await maya.view('agreement', { agreement: next.agreement })).terms.amount, 1000);
  clean(w);
});

test('someone new gets one short message with no link, a few a day, until the other person answers', async (t) => {
  const w = await town(t);
  const [maya, rosa, ...crowd] = await phones(w, 'maya', 'rosa', 'nora', 'nico', 'nina', 'noel', 'nuri');
  for (const link of ['Look at www.example.com', 'my site: example.com', 'write to me@example.org', 'example (dot) com', 'example . com', 'exámple.com/job', 'e\u200bxample.com'])
    await assert.rejects(say(maya, rosa, link), refused('LINK'), link);
  await assert.rejects(say(maya, rosa, 'x'.repeat(401)), refused('INPUT'));

  // The answer to the first send was lost. The phone repeats the same request and nothing doubles.
  const hello = maya.request('chat.say', { to: rosa.person, text: 'Hi Rosa. Do you still need help at 5.30? I can bring a cart.' });
  const sent = await maya.submit(hello);
  assert.deepEqual(await maya.submit(hello), sent);
  assert.equal(sent.waiting, true);
  await assert.rejects(say(maya, rosa, 'Hello?'), refused('WAIT'));
  let box = await rosa.view('chats');
  assert.equal(box.list.length, 0);
  assert.equal(box.requests.length, 1);
  assert.deepEqual(await told(rosa, 'message'), ['Maya would like to write to you. You decide.']);

  // Set aside quietly: nothing changes for the person who wrote.
  await rosa.do('chat.answer', { with: '@maya', yes: false });
  await assert.rejects(say(maya, rosa, 'Hello?'), refused('WAIT'));
  assert.equal((await maya.view('chat', { with: '@rosa' })).may, 'wait');
  assert.equal((await rosa.view('chats')).setAside, 1);

  // Answering opens it for both, links included.
  await say(rosa, maya, 'Yes please.');
  await say(maya, rosa, 'Here is the cart: https://example.com/cart');
  await say(maya, rosa, 'And I am on my way.');
  assert.deepEqual(await talk(rosa, maya), ['Hi Rosa. Do you still need help at 5.30? I can bring a cart.', 'Yes please.', 'Here is the cart: https://example.com/cart', 'And I am on my way.']);
  box = (await rosa.view('chats')).list[0];
  assert.equal(box.unread, 3);
  const { last } = await rosa.view('chat', { with: '@maya' });
  await rosa.do('chat.seen', { with: '@maya', upTo: last });
  assert.equal((await rosa.view('chats')).list[0].unread, 0);
  assert.equal((await rosa.view('notices')).list.filter((n) => n.kind === 'message' && !n.read_at).length, 0);

  // Five new people a day, then it waits until tomorrow. People you already talk to do not count.
  for (const p of crowd.slice(0, 4)) await say(maya, p, 'Hello, neighbor.');
  await assert.rejects(say(maya, crowd[4], 'Hello, neighbor.'), refused('LIMIT'));
  await say(maya, rosa, 'Still here.');
  w.skip(DAY);
  await say(maya, crowd[4], 'Hello, neighbor.');
  await assert.rejects(new Phone(w.url).do('chat.say', { to: rosa.person, text: 'Hi' }), refused('SIGN_IN'));
  clean(w);
});

test('two people write to each other at the same moment and end up in one conversation that survives a restart', async (t) => {
  const w = await town(t);
  const [maya, rosa] = await phones(w, 'maya', 'rosa');
  await Promise.all([say(maya, rosa, 'Hi Rosa'), say(rosa, maya, 'Hi Maya')]);
  await w.restart();
  assert.deepEqual((await talk(maya, rosa)).sort(), ['Hi Maya', 'Hi Rosa']);
  assert.equal((await maya.view('chats')).list.length, 1);
  await Promise.all(Array.from({ length: 6 }, (_, i) => say(i % 2 ? maya : rosa, i % 2 ? rosa : maya, `Message ${i}`)));
  assert.deepEqual(await talk(maya, rosa), await talk(rosa, maya));
  assert.equal((await talk(maya, rosa)).length, 8);
  clean(w);
});

test('a block stops contact, claims and invitations both ways without saying so, and never traps a deal under way', async (t) => {
  const w = await town(t);
  const [rosa, maya, leo, noah, ines] = await phones(w, 'rosa', 'maya', 'leo', 'noah', 'ines');
  w.role(noah.person, 'reviewer');
  w.role(ines.person, 'reviewer');
  const old = await deal(w, rosa, maya);
  const live = await started(w, rosa, maya, { amount: 5000 });
  const applied = await rosa.do('work.post', small(w.clock, { title: 'Pick someone', policy: 'draw', drawMinutes: 5 }));
  await maya.do('work.apply', { offer: applied.offer, digest: applied.digest });
  const pending = await rosa.do('agreement.propose', { to: '@maya', i: 'pay', fund: true, terms: { kind: 'job', title: 'Later', scope: 'Something later.', doneWhen: 'It is done.', amount: 700, evidence: 'note', dueAt: w.clock.at + 5 * HOUR } });
  const other = await rosa.do('work.post', small(w.clock, { title: 'Another job' }));

  const { deals } = await rosa.do('person.block', { who: '@maya' });
  assert.deepEqual(deals.map((d) => d.id).sort(), [live.agreement, pending.agreement].sort(), 'she is told which deals go on');

  // Every way in is closed, in both directions, in words that also fit someone who only takes messages from people they know.
  const quiet = await assert.rejects(say(maya, rosa, 'Why?'), (e) => refused('NOT_TAKING')(e) && !/block/i.test(e.message)).then(() => say(maya, rosa, 'Why?').catch((e) => e.message));
  await leo.do('chat.settings', { writes: 'known' });
  assert.equal(await say(maya, leo, 'Hi').catch((e) => e.message), quiet);
  await assert.rejects(say(rosa, maya, 'One more thing'), refused('NOT_TAKING'));
  await assert.rejects(maya.do('work.claim', { offer: other.offer, digest: other.digest }), refused('NOT_ALLOWED'));
  await assert.rejects(maya.do('post.ask', { ref: other.offer, text: 'Is it far?' }), refused('NOT_TAKING'));
  await assert.rejects(maya.do('agreement.accept', { agreement: pending.agreement, digest: pending.digest }), refused('CLOSED'));
  await assert.rejects(maya.do('agreement.propose', { to: '@rosa', i: 'do', terms: { kind: 'job', title: 'Please', scope: 'Anything.', doneWhen: 'Done.', amount: 100, evidence: 'note', dueAt: w.clock.at + HOUR } }), refused('NOT_ALLOWED'));
  const shop = (await rosa.do('org.create', { kind: 'org', handle: 'rosashop', name: 'Rosa Flowers' })).org;
  await assert.rejects(rosa.do('org.invite', { who: '@maya', title: 'Helper', scopes: ['scan'] }, { as: shop }), refused('NOT_TAKING'));
  await assert.rejects(maya.do('chat.say', { to: shop, text: 'Hello shop' }), refused('NOT_TAKING'), 'a business she runs is not a way around it');
  const crew = await leo.do('work.post', small(w.clock, { title: 'Two people', amount: 2000 }));
  await assert.rejects(maya.do('work.claim', { offer: crew.offer, digest: crew.digest, crew: [{ who: maya.person, amount: 1000 }, { who: rosa.person, amount: 1000 }] }), refused('NOT_TAKING'));

  // Nor can someone keep writing on her public page about an old deal. What was said before stays, and she can answer it.
  await assert.rejects(maya.do('recommend.write', { agreement: old, text: 'You know why I am writing this.' }), refused('NOT_TAKING'));

  // Her posts simply are not in the other person's list. The count gives no reason that points to a block.
  const list = await maya.view('feed', {});
  assert.ok(!list.list.some((x) => x.by === rosa.person));
  assert.doesNotMatch(JSON.stringify(list.hidden), /block/);
  assert.doesNotMatch(JSON.stringify([await maya.view('profile', { who: '@rosa' }), await maya.view('chat', { with: '@rosa' }), await maya.view('notices')]).replaceAll('"blocked":false', ''), /block/i);
  await w.wait(6 * MIN);
  assert.equal((await rosa.view('agreements', { state: 'open' })).list.length, 2, 'the draw did not hand the job to someone she blocked');

  // The deal itself is untouched: its own messages, proof, dispute, decision, appeal and payment.
  await say(maya, rosa, 'The gate is locked. Which code?', { about: live.agreement });
  await say(rosa, maya, 'Use 4411.', { about: live.agreement });
  assert.equal((await talk(maya, rosa)).at(-1), 'Use 4411.');
  await assert.rejects(say(maya, rosa, 'And about the other job', { about: other.offer }), refused('NOT_TAKING'));
  await maya.do('agreement.submit', { agreement: live.agreement, note: 'Watered everything.' });
  await rosa.do('agreement.dispute', { agreement: live.agreement, reason: 'Half of the plants were dry.', undisputed: 2000 });
  await noah.do('case.take', { agreement: live.agreement });
  await noah.do('case.decide', { agreement: live.agreement, awards: [], explanation: 'There is no photo of the second half of the plants.' });
  await maya.do('agreement.appeal', { agreement: live.agreement, reason: 'The hose was broken and I said so.' });
  await ines.do('case.take', { agreement: live.agreement });
  await ines.do('case.decide', { agreement: live.agreement, awards: [{ who: maya.person, amount: 3000 }], explanation: 'She reported the broken hose before the finish time.' });
  assert.equal((await maya.view('money')).balances.USD.available, 200_00 + 10_00 + 50_00);
  await assert.rejects(say(maya, rosa, 'Thanks', { about: live.agreement }), refused('NOT_FOUND'), 'the line closes with the deal');

  // Declining the old offer returns the money it held, and unblocking opens things again.
  await rosa.do('agreement.decline', { agreement: pending.agreement });
  await rosa.do('person.unblock', { who: '@maya' });
  await say(maya, rosa, 'Hello again');
  await maya.do('work.claim', { offer: other.offer, digest: other.digest });
  clean(w);
});

test('forty coordinated reports remove nobody; a person decides, gives a reason, and another person hears the appeal', async (t) => {
  const w = await town(t);
  const [rosa, maya, noah, ines] = await phones(w, 'rosa', 'maya', 'noah', 'ines');
  w.role(noah.person, 'reviewer');
  w.role(ines.person, 'reviewer');
  const live = await started(w, rosa, maya);
  const target = await rosa.do('work.post', small(w.clock, { title: 'Paint a sign', dueAt: w.clock.at + 20 * DAY, startAt: undefined, cancelFreeUntil: undefined, expiresAt: w.clock.at + 19 * DAY }));
  const gang = await Promise.all(Array.from({ length: 40 }, (_, i) => w.phone(`gang${i}`)));
  const cases = await Promise.all(gang.map((p) => p.do('safety.report', { subject: target.offer, reason: 'fake', note: 'Take this down' })));
  assert.equal(new Set(cases.map((c) => c.case)).size, 1, 'one case for one thing');
  assert.equal((await gang[0].do('safety.report', { subject: target.offer, reason: 'scam' })).again, true);

  // Nothing happened to the post or the person.
  assert.equal((await maya.view('feed', {})).list.filter((x) => x.ref === target.offer).length, 1);
  assert.equal((await about(maya, target.offer)).held, null);
  assert.deepEqual(await told(rosa, 'safety'), []);
  const [entry] = (await noah.view('safety.queue')).list;
  assert.deepEqual([entry.reports, entry.newAccounts, entry.dealtWithThem, entry.held], [40, 40, 0, false]);
  await assert.rejects(maya.view('safety.queue'), refused('NOT_ALLOWED'));
  await assert.rejects(maya.do('safety.take', { case: entry.id }), refused('NOT_ALLOWED'));
  await assert.rejects(rosa.do('safety.report', { subject: target.offer, reason: 'spam' }), refused('SAME_PARTY'));

  // Two reviewers reach for it at once. One has it.
  const takes = await Promise.allSettled([noah, ines].map((p) => p.do('safety.take', { case: entry.id })));
  assert.deepEqual(takes.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  const [first, second] = takes[0].status === 'fulfilled' ? [noah, ines] : [ines, noah];
  await assert.rejects(second.do('safety.decide', { case: entry.id, outcome: 'hold', why: 'I want to decide this one.' }), refused('NOT_ALLOWED'));
  await first.do('safety.decide', { case: entry.id, outcome: 'hold', why: 'The photo in the post belongs to another shop.', days: 10 });

  // Held: named reason, a date, and a way to ask again. Deals already made go on.
  const [notice] = await told(rosa, 'safety');
  assert.match(notice, /limited for now\. Reason: The photo in the post belongs to another shop\. You have 14 days/);
  assert.doesNotMatch(notice, /gang/);
  const [mine] = (await rosa.view('safety.mine')).about;
  assert.deepEqual([mine.held, mine.until], [true, w.clock.at + 10 * DAY]);
  await assert.rejects(maya.do('work.claim', { offer: target.offer, digest: target.digest }), refused('HELD'));
  const { evidence } = await maya.do('agreement.submit', { agreement: live.agreement, note: 'Watered.' });
  await rosa.do('agreement.approve', { agreement: live.agreement, evidence });
  assert.equal((await gang[3].view('safety.mine')).made[0].acted, true);

  await rosa.do('safety.appeal', { case: entry.id, note: 'It is my own shop. Here is the same sign on the door.' });
  await assert.rejects(first.do('safety.take', { case: entry.id }), refused('CONFLICT'));
  await second.do('safety.take', { case: entry.id });
  assert.equal((await second.view('safety.case', { case: entry.id })).appeal, 'It is my own shop. Here is the same sign on the door.');
  await second.do('safety.decide', { case: entry.id, outcome: 'nothing', why: 'The sign matches the shop. The first answer was wrong.' });
  assert.equal((await about(maya, target.offer)).held, null);
  await maya.do('work.claim', { offer: target.offer, digest: target.digest });
  await assert.rejects(rosa.do('safety.appeal', { case: entry.id, note: 'One more time, please.' }), refused('STATE'));
  clean(w);
});

test('a limited account keeps its deals and money, and an appeal nobody answers ends in its favor', async (t) => {
  const w = await town(t);
  const [rosa, maya, leo, noah] = await phones(w, 'rosa', 'maya', 'leo', 'noah');
  const ops = await w.phone('ops');
  w.role(noah.person, 'reviewer');
  w.role(ops.person, 'operator');
  await say(leo, maya, 'You people should leave this street.');
  const message = (await maya.view('chat', { with: '@leo' })).messages[0].id;
  await assert.rejects(rosa.do('safety.report', { subject: message, reason: 'harassment' }), refused('NOT_FOUND'), 'nobody outside can reach a private message');
  const { case: c } = await maya.do('safety.report', { subject: message, reason: 'harassment', block: true });
  await assert.rejects(say(leo, maya, 'Hello?'), refused('NOT_TAKING'));

  // Two days with no reviewer: an operator hears about it. Nothing happens to Leo by itself.
  await w.wait(48 * HOUR);
  assert.match((await told(ops, 'ops'))[0], /waited 2 days/);
  assert.equal((await rosa.view('profile', { who: '@leo' })).you.standing, 'first');
  await assert.rejects(noah.view('safety.case', { case: c }), refused('NOT_ALLOWED'), 'a private message is readable only by the reviewer who took the case');
  await noah.do('safety.take', { case: c });
  assert.equal((await noah.view('safety.case', { case: c })).context[0].text, 'You people should leave this street.');
  assert.ok((await leo.view('me.export')).more.conversations.length === 1);

  // The reviewer finds the account itself is the problem.
  const live = await started(w, rosa, leo);
  await noah.do('safety.decide', { case: c, outcome: 'hold', why: 'Telling neighbors to leave is harassment.' });
  assert.equal((await maya.view('chat', { with: '@leo' })).messages[0].held, true);
  const account = await maya.do('safety.report', { subject: leo.person, reason: 'harassment' });
  await noah.do('safety.take', { case: account.case });
  await noah.do('safety.decide', { case: account.case, outcome: 'hold', why: 'Repeated harassment of neighbors.', days: 30 });
  await assert.rejects(say(leo, rosa, 'Hi'), refused('LIMITED'));
  await assert.rejects(leo.do('work.post', small(w.clock)), refused('LIMITED'));
  await say(leo, rosa, 'I am at the door.', { about: live.agreement });
  const { evidence } = await leo.do('agreement.submit', { agreement: live.agreement, note: 'Done.' });
  await rosa.do('agreement.approve', { agreement: live.agreement, evidence });
  assert.equal((await leo.view('money')).balances.USD.available, 210_00);

  await leo.do('safety.appeal', { case: account.case, note: 'I apologized and it will not happen again.' });
  await w.wait(72 * HOUR);
  assert.match((await told(leo, 'safety'))[0], /settled in your favor/);
  await leo.do('work.post', small(w.clock));
  clean(w);
});

test('warnings name real patterns in both languages, stay silent on ordinary words, and never stop anyone', async (t) => {
  const w = await town(t);
  const [maya, rosa] = await phones(w, 'maya', 'rosa');
  await say(maya, rosa, 'Hi');
  await say(rosa, maya, 'Hi');
  const cases = [
    ['Please pay the $40.50 registration fee before you start', 'upfront'],
    ['No experience needed, pay a small training fee to apply', 'upfront'],
    ['We need you to send a uniform deposit', 'upfront'],
    ['Paga la cuota de inscripción para empezar', 'upfront'],
    ['Deposite $30 por adelantado', 'upfront'],
    ['Zelle me and I will confirm', 'outside'],
    ['Better if we settle outside of the app', 'outside'],
    ['Escríbeme al WhatsApp', 'outside'],
    ['Te pago por fuera de la aplicación', 'outside'],
    ['I overpaid you by accident, send the rest back', 'refund'],
    ['Te mandé de más, devuélveme la diferencia', 'refund'],
    ['Deposit the check and wire the difference', 'refund'],
    ['Send me the 6-digit code you just got', 'code'],
    ['Mándame el código de verificación', 'code'],
    ['Women only, no foreigners', 'exclude'],
    ['Solo hombres, abstenerse extranjeros', 'exclude'],
    ['Must be under 35', 'exclude'],
    ['No single mothers', 'exclude'],
    ['Women under 30 only', 'exclude'],
    ['Nobody ever pays a registration fee here', ''],
    ['We pay the training fee', ''],
    ['There is no $40 application fee', ''],
    ['Sin cuota de inscripción', ''],
    ['I pay $20 when you finish, plus $5 for the bus', ''],
    ['Use the white paint only on the door. No black on the frame.', ''],
    ['Boxes must be under 40 lb', ''],
    ['Deposit the boxes before you start the truck', ''],
    ['Send a photo before you start. Envía una foto antes de empezar', ''],
    ['I will pay $20 before you start and the rest after', ''],
    ['You will pay $20 before you start', 'upfront'],
    ['Transfer $15 to reserve your spot', 'upfront'],
    ['No registration fee. Just pay the training fee', 'upfront'],
    ['If it takes more than an hour, give me a call back', ''],
    ['The gate code is 4411', ''],
    ['Return the extra keys to the office', ''],
    ['Pago $30 al terminar, y te devuelvo el pasaje', ''],
  ];
  for (const [text] of cases) await say(maya, rosa, text);
  const seen = (await rosa.view('chat', { with: '@maya' })).messages.slice(2);
  assert.deepEqual(seen.map((m) => [m.text, m.warn.map((x) => x.key).join()]), cases);
  for (const m of seen) for (const x of m.warn) assert.ok(x.en.length > 20 && x.es.length > 20 && x.en !== x.es);
  assert.ok((await maya.view('chat', { with: '@rosa' })).messages.every((m) => !m.warn.length), 'the writer is not accused of anything');
  // Private messages are never put in front of a reviewer unless someone in the conversation asks.
  w.role(rosa.person, 'reviewer');
  assert.equal((await rosa.view('safety.queue')).list.length, 0);
  clean(w);
});

test('questions stay public, invitations arrive as cards, and a shared post opens with no account', async (t) => {
  const w = await town(t);
  const [rosa, maya, leo] = await phones(w, 'rosa', 'maya', 'leo');
  const { offer } = await rosa.do('work.post', small(w.clock));
  const { question } = await maya.do('post.ask', { ref: offer, text: 'Is there parking?' });

  // Three waiting on one post, and twenty a day in all, so questions cannot become a way to fill every page.
  const more = await Promise.all(Array.from({ length: 7 }, (_, i) => rosa.do('work.post', small(w.clock, { title: `Small job ${i}` }))));
  const asked = await Promise.all(more.flatMap((o) => [1, 2, 3].map((n) => leo.do('post.ask', { ref: o.offer, text: `Question ${n}?` }).then(() => 'sent', (e) => e.code))));
  assert.deepEqual([asked.filter((x) => x === 'sent').length, asked.filter((x) => x === 'LIMIT').length], [20, 1]);
  await assert.rejects(leo.do('post.ask', { ref: offer, text: 'One more?' }), refused('LIMIT'));
  await assert.rejects(leo.do('post.answer', { question, text: 'Yes' }), refused('NOT_FOUND'));
  await assert.rejects(rosa.do('post.ask', { ref: offer, text: 'Asking myself' }), refused('SAME_PARTY'));
  await rosa.do('post.answer', { question, text: 'Yes. Zelle me $20 first to hold it.' });
  assert.deepEqual((await about(maya, offer)).questions[0].warn.map((x) => x.key), ['outside'], 'an answer is where a post can hide what its text does not say');
  await rosa.do('post.answer', { question, text: 'Yes, behind the shop.' });
  const visitor = new Phone(w.url);
  const open = await about(visitor, offer);
  assert.deepEqual(open.questions.map((q) => [q.text, q.answer]), [['Is there parking?', 'Yes, behind the shop.']]);
  assert.equal((await visitor.view('offer', { offer })).terms.title, 'Water the plants');
  assert.equal((await maya.view('chats')).list.length, 0, 'a public question starts no private conversation');

  await maya.do('person.follow', { who: '@rosa' });
  await maya.do('post.save', { ref: offer });
  await leo.do('person.follow', { who: '@maya' });
  const { message } = await maya.do('post.invite', { ref: offer, who: '@leo' });
  assert.equal((await maya.do('post.invite', { ref: offer, who: '@leo' })).message, message, 'the same invitation is not sent twice');
  const [card] = (await leo.view('chat', { with: '@maya' })).messages;
  assert.deepEqual([card.kind, card.card, card.about, card.es], ['card', 'invite', offer, 'Maya pensó en ti para «Water the plants».']);
  assert.deepEqual(await told(leo, 'invite'), ['Maya thought of you for “Water the plants”.']);

  const { digest } = await leo.view('offer', { offer });
  await leo.do('work.claim', { offer, digest });
  assert.equal((await maya.view('saved')).list[0].state, 'filled');
  assert.equal((await maya.view('people')).following[0].handle, 'rosa');
  await assert.rejects(maya.do('post.invite', { ref: offer, who: '@rosa' }), refused('CLOSED'));
  await maya.do('post.unask', { question });
  assert.equal((await about(visitor, offer)).questions.length, 0);

  // A message about a deal is only a message. The terms and the money are the same as before.
  const [g] = (await leo.view('agreements', {})).list;
  const before = await leo.view('agreement', { agreement: g.id });
  await say(rosa, leo, 'Changed my mind, I will pay you $5 instead, ok?', { about: g.id });
  await say(leo, rosa, 'ok', { about: g.id });
  const after = await leo.view('agreement', { agreement: g.id });
  assert.deepEqual([after.digest, after.terms.amount, after.held, after.state], [before.digest, 1000, 1000, 'active']);
  clean(w);
});

test('an organization speaks with one name, and only members trusted to speak for it can read', async (t) => {
  const w = await town(t);
  const [rosa, maya, leo, noah] = await phones(w, 'rosa', 'maya', 'leo', 'noah');
  const { org } = await rosa.do('org.create', { kind: 'org', handle: 'flowers', name: 'Ybor Flowers' });
  await rosa.do('org.invite', { who: '@leo', title: 'Door', scopes: ['scan'] }, { as: org });
  await rosa.do('org.invite', { who: '@noah', title: 'Manager', scopes: ['sell'] }, { as: org });
  await leo.do('org.join', { org });
  await noah.do('org.join', { org });
  await maya.do('chat.say', { to: org, text: 'Do you deliver?' });
  assert.equal((await told(rosa, 'message')).length, 1);
  assert.equal((await told(noah, 'message')).length, 1);
  assert.equal((await told(leo, 'message')).length, 0);
  await assert.rejects(leo.view('chats', {}, org), refused('NOT_ALLOWED'));
  await assert.rejects(leo.view('chat', { with: '@maya' }, org), refused('NOT_ALLOWED'));
  await assert.rejects(leo.do('chat.say', { to: '@maya', text: 'Hi' }, { as: org }), refused('NOT_ALLOWED'));
  await noah.do('chat.say', { to: '@maya', text: 'We do, on Fridays.' }, { as: org });
  const [, reply] = (await maya.view('chat', { with: org })).messages;
  assert.deepEqual([reply.text, reply.by], ['We do, on Fridays.', null], 'the customer sees the shop, not the employee');
  assert.equal((await rosa.view('chat', { with: '@maya' }, org)).messages[1].by, 'Noah', 'the owner sees who wrote');
  clean(w);
});

test('the fairness study repeats from its seed, and says what the documentation says', () => {
  const small = { seed: '7', runs: 2, days: 10 };
  const { rules, spam } = study(small);
  assert.deepEqual(study(small), { rules, spam });
  const [first, , window, draw] = rules;
  assert.ok(first.ratio['fast phone'].mean > 1.4 && first.ratio['screen reader'].mean < 0.6, 'first to answer favors the quick');
  assert.ok(draw.ratio['screen reader'].mean > 0.85 && draw.ratio['fast phone'].mean < 1.2, 'a thirty minute draw does not');
  assert.ok(first.gone.mean > window.gone.mean && window.gone.mean > draw.gone.mean, 'waiting leaves fewer alerts for work that is already gone');
  assert.ok(draw.refused.mean > first.refused.mean, 'and tells more people no');
  assert.ok(rules.at(-1).five > 0.5, 'rotation is easy to cheat with fresh accounts');
  assert.ok(spam.unasked > 0.5);
});
