import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { DAY, HOUR, job, refused, town } from './town.mjs';

/** The second proof: one funded job, three independent accounts, three separate clients, no role picker. */
test('a worker, a poster and a reviewer finish a funded job from separate clients', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa', 'Rosa Vega', { usd: 50000 });
  const alex = await w.phone('alex', 'Alex Reed', { usd: 24000 });
  const mina = await w.phone('mina', 'Mina Cole');

  const offer = await rosa.do('work.post', job(w.clock));
  assert.equal(offer.held, 6500);
  assert.equal((await rosa.view('money')).balances.USD.available, 43500);

  // Anyone can look before giving any information, and the exact address is nowhere in what they see.
  const seen = await fetch(w.url + '/api/view/feed').then((r) => r.json());
  assert.equal(seen.list.length, 1);
  assert.equal(seen.list[0].funded, true);
  assert.ok(!JSON.stringify(seen).includes('blue door'));

  const read = await alex.view('offer', { offer: offer.offer });
  assert.deepEqual([read.math.pays, read.math.costs, read.math.available], [6500, 1000, 24000]);
  assert.ok(!JSON.stringify(read).includes('blue door'));
  const { agreement } = await alex.do('work.claim', { offer: offer.offer, digest: read.digest });
  const { place } = await alex.do('work.place', { agreement });
  assert.match(place.address, /blue door/);
  assert.equal((await rosa.view('security')).accessed[0].what, 'meeting place');

  w.skip(3 * HOUR);
  const { evidence } = await alex.do('agreement.submit', { agreement, note: 'All 12 boxes stacked. Van is empty.' });
  await assert.rejects(mina.view('agreement', { agreement }), refused('NOT_FOUND'));
  await assert.rejects(alex.do('agreement.approve', { agreement, evidence }), refused('NOT_ALLOWED'));
  const paid = await rosa.do('agreement.approve', { agreement, evidence });
  assert.equal(paid.paid, 6500);

  const purse = await alex.view('money');
  assert.equal(purse.balances.USD.available, 30500);
  assert.deepEqual(purse.earned, [{ asset: 'USD', n: 6500, jobs: 1 }], 'the starting 240 is never earnings');
  await alex.do('money.save', { amount: 1500 });
  const after = await alex.view('money');
  assert.deepEqual([after.balances.USD.available, after.balances.USD.savings, after.earned[0].n], [29000, 1500, 6500]);
  assert.deepEqual(w.engine.audit().problems, []);
});

test('a reviewer who knows neither side decides a dispute, and an appeal goes to someone else', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa', 'Rosa Vega', { usd: 50000 });
  const alex = await w.phone('alex', 'Alex Reed');
  const mina = await w.phone('mina', 'Mina Cole');
  const omar = await w.phone('omar', 'Omar Diaz');
  const offer = await rosa.do('work.post', job(w.clock));
  const { agreement } = await alex.do('work.claim', { offer: offer.offer, digest: offer.digest });
  await alex.do('agreement.submit', { agreement, note: 'Stacked ten boxes, two were crushed.' });
  const d = await rosa.do('agreement.dispute', { agreement, reason: 'Two boxes were crushed when I arrived.', undisputed: 4000 });
  assert.deepEqual([d.paid, d.held], [4000, 2500]);
  assert.equal((await alex.view('money')).balances.USD.available, 4000, 'the undisputed part is not held hostage');

  // Holding an account, being a party, or asking nicely grants nothing.
  await assert.rejects(mina.do('case.take', { agreement }), refused('NOT_ALLOWED'));
  w.role(mina.person, 'reviewer');
  w.role(omar.person, 'reviewer');
  w.role(rosa.person, 'reviewer');
  await assert.rejects(rosa.do('case.take', { agreement }), refused('CONFLICT'));
  await mina.do('case.take', { agreement });
  assert.equal((await mina.view('agreement', { agreement })).reviewing, true);
  await assert.rejects(mina.do('case.decide', { agreement, awards: [{ who: mina.person, amount: 2500 }], explanation: 'I will take this for myself, thanks.' }), refused('INPUT'));
  await mina.do('case.decide', { agreement, awards: [{ who: alex.person, amount: 1000 }], explanation: 'Ten of twelve boxes were delivered. Two were damaged in handling.' });
  assert.equal((await alex.view('money')).balances.USD.available, 4000, 'nothing moves until the appeal window ends');

  await alex.do('agreement.appeal', { agreement, reason: 'The boxes were already crushed in the van. See my note.' });
  await assert.rejects(mina.do('case.take', { agreement }), refused('CONFLICT'));
  await omar.do('case.take', { agreement });
  await omar.do('case.decide', { agreement, awards: [{ who: alex.person, amount: 2000 }], explanation: 'The evidence does not show who damaged the boxes. The cost is shared.' });
  assert.equal((await alex.view('money')).balances.USD.available, 6000);
  assert.equal((await rosa.view('money')).balances.USD.available, 44000);
  assert.deepEqual(w.engine.audit().problems, []);
});

test('a stolen session token cannot act without the enrolled device', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa', 'Rosa Vega', { usd: 50000 });
  const thief = await w.phone('thief', 'Thief');
  const { token, sid } = thief;
  Object.assign(thief, { token: rosa.token, sid: rosa.sid });
  await assert.rejects(thief.do('money.save', { amount: 100 }), refused('DEVICE'));
  Object.assign(thief, { token, sid });
  // A captured, validly signed request cannot be changed or replayed as something else.
  const r = rosa.request('money.save', { amount: 100 });
  await assert.rejects(rosa.submit({ ...r, body: r.body.replace('100', '900') }), refused('DEVICE'));
  await rosa.submit(r);
  await rosa.submit(r);
  assert.equal((await rosa.view('money')).balances.USD.savings, 100, 'the same signed request has one effect');
  await assert.rejects(rosa.do('money.save', { amount: 200 }, { op: r.op }), refused('OP_REUSED'));
  // Naming a role in a request does nothing: there is no such command.
  await assert.rejects(thief.do('role.grant', { role: 'reviewer' }), refused('UNKNOWN'));
  // Another site cannot use the cookie.
  const res = await fetch(w.url + '/api/do', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example', cookie: 'ps=' + rosa.token, 'x-ps-sig': r.sig }, body: r.body });
  assert.equal((await res.json()).error.code, 'ORIGIN');
});

test('the finish, review and offer deadlines give one outcome whichever side arrives first', async (t) => {
  for (const first of ['person', 'worker']) {
    const w = await town(t);
    const rosa = await w.phone('rosa', 'Rosa', { usd: 50000 });
    const alex = await w.phone('alex', 'Alex');
    const offer = await rosa.do('work.post', job(w.clock));
    const { agreement } = await alex.do('work.claim', { offer: offer.offer, digest: offer.digest });
    const { evidence, reviewBefore } = await alex.do('agreement.submit', { agreement, note: 'Done.' });
    w.skip(reviewBefore - w.clock.at);
    if (first === 'worker') w.engine.sweep();
    await assert.rejects(rosa.do('agreement.approve', { agreement, evidence }), refused('STATE'));
    const a = await alex.view('agreement', { agreement });
    assert.equal(a.state, 'review', first);
    assert.equal(a.held, 6500, 'silence never pays or refunds');
    assert.deepEqual(w.engine.audit().problems, []);
  }
});

test('one last spot, many hands: exactly one agreement and no lost money', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa', 'Rosa', { usd: 50000 });
  const people = await Promise.all(Array.from({ length: 12 }, (_, i) => w.phone('worker_' + i)));
  const offer = await rosa.do('work.post', job(w.clock));
  const r = await Promise.allSettled(people.map((p) => p.do('work.claim', { offer: offer.offer, digest: offer.digest })));
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.ok(r.filter((x) => x.status === 'rejected').every((x) => x.reason.code === 'FULL'));
  assert.deepEqual(w.engine.audit().problems, []);
});

test('changed pay during a claim refuses the old terms, and a cancelled worker frees the spot', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa', 'Rosa', { usd: 50000 });
  const alex = await w.phone('alex', 'Alex');
  const dee = await w.phone('dee', 'Dee');
  const offer = await rosa.do('work.post', job(w.clock));
  const e = await rosa.do('work.edit', { offer: offer.offer, base: offer.digest, amount: 5000 });
  await assert.rejects(alex.do('work.claim', { offer: offer.offer, digest: offer.digest }), refused('STALE'));
  const a = await alex.do('work.claim', { offer: offer.offer, digest: e.digest });
  await alex.do('agreement.cancel', { agreement: a.agreement });
  const b = await dee.do('work.claim', { offer: offer.offer, digest: e.digest });
  assert.equal((await dee.view('agreement', { agreement: b.agreement })).held, 5000);
  assert.equal((await rosa.view('money')).balances.USD.available, 45000);
  // After the free date, a payer who cancels still pays the amount they agreed to.
  w.skip(90 * 60_000);
  await rosa.do('agreement.cancel', { agreement: b.agreement });
  assert.equal((await dee.view('money')).balances.USD.available, 1000);
  assert.deepEqual(w.engine.audit().problems, []);
});

test('everything survives a restart, and the log proves nothing was rewritten', async (t) => {
  const w = await town(t);
  const rosa = await w.phone('rosa', 'Rosa', { usd: 50000 });
  const alex = await w.phone('alex', 'Alex');
  const offer = await rosa.do('work.post', job(w.clock));
  const lost = alex.request('work.claim', { offer: offer.offer, digest: offer.digest });
  const first = await alex.submit(lost);
  const mark = w.engine.checkpoint();
  await w.restart();
  assert.deepEqual(await alex.submit(lost), first, 'the answer lost on the way is the same answer');
  assert.deepEqual(w.engine.audit([mark]).problems, []);
  w.skip(8 * DAY);
  w.engine.sweep();
  assert.deepEqual(w.engine.audit([mark]).problems, []);
  assert.throws(() => w.engine.db.run("UPDATE entries SET memo='x'"), /APPEND_ONLY/);
  void randomUUID;
});
