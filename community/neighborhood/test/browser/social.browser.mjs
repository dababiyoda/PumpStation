import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { run } from '../../console.mjs';
import { YBOR, job, town } from '../town.mjs';
import { browsers } from './browsers.mjs';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
/** Sign in on this browser to an account that already exists. */
async function login(p, handle) {
  await p.evaluate(() => (location.hash = 'enter'));
  const f = p.locator('.enter form').nth(1);
  await f.locator('[name=handle]').fill(handle);
  if (!(await f.locator('[name=passphrase]').isVisible())) await f.locator('summary').click();
  await f.locator('[name=passphrase]').fill(`${handle} walks by the river`);
  await f.locator('[type=submit]').click();
  await p.waitForFunction(() => location.hash === '#near');
}
const has = (p, text, scope = '#main') => p.waitForSelector(`${scope} >> text=${text}`);
const fill = async (p, fields) => {
  for (const [k, v] of Object.entries(fields)) await p.locator(`dialog [name=${k}]`).fill(v);
};

test('three people meet through a post: alert, question, message, deal, thanks, again, and a block', async (t) => {
  const w = await town(t, { tick: 150 });
  w.clock.at = Date.now();
  const b = await browsers(t, w.url);
  const [rosa, maya, leo] = await Promise.all([b.person({ width: 1280, height: 900 }), b.person(), b.person({ lang: 'es-CO' })]);
  await Promise.all([rosa.join('rosa', 'Rosa Vega'), maya.join('maya', 'Maya Ortiz'), leo.join('leo', 'Leo Park')]);

  // Maya asks to hear about work, from what she is already looking at. Hours are hers to set.
  await maya.tap('Tell me about new ones');
  await maya.locator('dialog [name=within]').selectOption('5000');
  await maya.tap('Turn on', 'dialog');
  await maya.to('alerts');
  await has(maya, 'Ybor City · 3.1 mi');
  await maya.locator('summary').click();
  await maya.locator('[name=from]').fill('07:00');
  await maya.locator('[name=to]').fill('07:00');
  await maya.tap('Save', '.social-quiet');
  await has(maya, 'No quiet hours');

  // Rosa posts the $75 job. Maya's open page fills in by itself, with the reason she was told or not.
  await rosa.to('money');
  await rosa.tap('Add test money');
  await fill(rosa, { amount: '300' });
  await rosa.tap('Add', 'dialog');
  await rosa.waitForSelector('.purse >> text=$300');
  const hire = async (fields) => {
    await rosa.to('create');
    await rosa.tap('Hire someone');
    await fill(rosa, { address: '1901 N 13th St, blue door', ...fields });
    await rosa.tap('Set aside the pay and post', 'dialog');
    await has(rosa, 'Set aside before this was posted');
  };
  await hire({ title: 'Move a sofa', scope: 'Down one flight of stairs.', doneWhen: 'The sofa is on the truck.', amount: '20' });
  await has(maya, 'It asks for something you have not confirmed: You confirm you are 18 or older.');
  await maya.tap('Yes, that is true');
  await hire({ title: 'Clean two fish tanks', scope: 'Drain, scrub and refill both tanks.', doneWhen: 'Both tanks are full and clear.', amount: '75' });
  const post = new URL(rosa.url()).hash.slice(1);
  await has(maya, 'Clean two fish tanks');
  await has(maya, 'It matched what you asked for, so you were told.');
  await has(rosa, 'Fewer than 5 people who asked for posts like this were told.');

  // Someone with no account opens the shared link and reads all of it.
  const visitor = await b.person();
  await visitor.to(post);
  await has(visitor, 'Sign in to take it');
  await has(visitor, 'Ask a public question');

  // A public question and its answer reach both open pages.
  await maya.to(post);
  await maya.tap('Ask a public question');
  await fill(maya, { text: 'Is the water shut-off inside?' });
  await maya.tap('Publish the question', 'dialog');
  await has(rosa, 'Is the water shut-off inside?');
  await rosa.locator('#main .evidence').getByRole('button', { name: 'Answer' }).click();
  await fill(rosa, { text: 'Yes, under the sink.' });
  await rosa.tap('Publish the answer', 'dialog');
  await has(maya, 'Yes, under the sink.');

  // Leo writes in private, in Spanish. The first message has no links and no second one until she answers.
  await leo.to(post);
  await leo.tap('Mensaje');
  await has(leo, 'Primer mensaje: hasta 400 caracteres y sin enlaces.');
  const box = leo.locator('.social-say textarea');
  await box.fill('Hola, mira www.ejemplo.com');
  await leo.tap('Enviar', '.social-say');
  await leo.waitForSelector('#toast >> text=enlace');
  assert.equal(await box.inputValue(), 'Hola, mira www.ejemplo.com');
  await box.fill('Hola. Puedo ir hoy. Mándame $20 por Zelle para el transporte.');
  await leo.tap('Enviar', '.social-say');
  await has(leo, 'Hola. Puedo ir hoy.');
  await leo.waitForFunction(() => !document.querySelector('.social-say').checkVisibility());

  // Rosa sees who it is, what language it is in and a warning she may ignore, then decides.
  await rosa.to('chats');
  await has(rosa, 'New people who wrote to you');
  await rosa.tap('Leo Park');
  await has(rosa, 'Written in Spanish');
  await has(rosa, 'If you pay outside');
  await rosa.tap('Let them write');

  // While Leo is typing, her answer arrives. His words, his cursor and his place stay.
  await box.waitFor({ state: 'visible' });
  await box.pressSequentially('Tengo mi propio ');
  await rosa.locator('.social-say textarea').fill('Thanks. Someone is already on the way.');
  await rosa.tap('Send', '.social-say');
  await has(leo, 'Someone is already on the way.');
  assert.equal(await box.inputValue(), 'Tengo mi propio ');
  assert.equal(await leo.evaluate(() => document.activeElement.localName), 'textarea');
  assert.match(await leo.locator('.social-voice').textContent(), /Rosa Vega: Thanks/);
  await box.pressSequentially('cepillo.');
  await leo.keyboard.press('Control+Enter');
  await has(rosa, 'Tengo mi propio cepillo.');
  assert.equal(await box.inputValue(), '');

  // With no signal, a message waits on the phone and goes once when it returns.
  await leo.ctx.setOffline(true);
  await box.fill('También tengo guantes.');
  await leo.tap('Enviar', '.social-say');
  await leo.waitForSelector('.social-lines >> text=Esperando señal', { timeout: 30_000 });
  assert.equal(await box.inputValue(), '', 'the words are not left to be sent twice');
  await leo.ctx.setOffline(false);
  await has(rosa, 'También tengo guantes.');
  await leo.waitForFunction(() => !document.querySelector('.social-lines').textContent.includes('Esperando señal'));
  assert.equal(await leo.locator('.social-line', { hasText: 'guantes' }).count(), 1);
  assert.equal(await rosa.locator('.social-line', { hasText: 'guantes' }).count(), 1);
  assert.ok(b.errors.splice(0).every((e) => /ERR_(INTERNET_DISCONNECTED|FAILED|NETWORK_CHANGED)/.test(e)), 'only the browser itself complained about the missing signal');

  // Maya takes the last spot. Leo's open copy of the post stops offering it.
  await leo.to(post);
  await has(leo, 'Tomar este trabajo');
  await maya.tap('Take this job');
  await maya.tap('Take it', 'dialog');
  await has(maya, 'Under way');
  await leo.waitForFunction(() => !document.querySelector('#main').textContent.includes('Tomar este trabajo'));
  await maya.tap('It is done');
  await fill(maya, { note: 'Both are full and clear.' });
  await maya.tap('Send', 'dialog');
  await has(maya, 'Proof sent');
  await rosa.tap('Deals', '#nav');
  await rosa.tap('Clean two fish');
  await rosa.tap('Approve and pay $75');
  await rosa.locator('dialog .primary').click();

  // Only now can Rosa speak for Maya's work. Maya answers in public. Her page shows facts, never a score.
  await rosa.tap('Recommend');
  await fill(rosa, { text: 'Careful and quick. Left the shop dry.' });
  await rosa.tap('Publish', 'dialog');
  await maya.to('person/maya');
  await has(maya, '1 deal done and approved');
  await has(maya, 'Careful and quick.');
  await maya.tap('Reply');
  await fill(maya, { text: 'Thank you. The tanks were easy to reach.' });
  await maya.tap('Publish', 'dialog');
  await visitor.to('person/maya');
  await has(visitor, 'Thank you. The tanks were easy to reach.');
  assert.doesNotMatch(await visitor.locator('#main').innerText(), /score of|rating|stars|\$75/i);

  // The same deal again: same pay, next week, nothing to retype.
  await rosa.tap('Do it again');
  assert.equal(await rosa.locator('dialog [name=amount]').inputValue(), '75');
  assert.equal(await rosa.locator('dialog [name=title]').inputValue(), 'Clean two fish tanks');
  await rosa.tap('Set aside the pay and send', 'dialog');
  await rosa.waitForFunction(() => location.hash.startsWith('#deal/') && document.querySelector('#main h1')?.textContent === 'Clean two fish tanks');
  await maya.to('chat/rosa');
  await maya.waitForSelector('.social-deals >> text=Clean two fish tanks');

  // Rosa blocks Leo. He is refused in the words used for anyone who is not taking messages.
  await rosa.to('chat/leo');
  await rosa.locator('.social-head .x').click();
  await rosa.tap('Block', 'dialog');
  await rosa.locator('dialog .danger').click();
  await has(rosa, 'You blocked Leo Park. They were not told.');
  await leo.to('chat/rosa');
  assert.doesNotMatch(await leo.locator('#main').innerText(), /bloque/i);
  assert.equal(await leo.locator('.social-say').isVisible(), false);

  for (const [who, p] of Object.entries({ rosa, maya, leo, visitor })) assert.equal(await p.overflow(), 0, `${who} can scroll sideways`);
  assert.deepEqual(b.errors, []);
  assert.deepEqual(w.engine.audit().problems, []);
});

test('the map and the list hold the same posts, by keyboard alone, and low data stays quiet', async (t) => {
  const w = await town(t);
  w.clock.at = Date.now();
  const bea = await w.phone('bea', 'Bea Lund', { usd: 900_00 });
  const spots = [[0, 0], [0, 0], [18_000, -21_000], [-13_000, -18_000], [60_000, 40_000]];
  for (const [i, [lat, lon]] of spots.entries()) await bea.do('work.post', job(w.clock, { title: `Local job ${i + 1}`, amount: 1000 + i, at: { lat: YBOR.lat + lat, lon: YBOR.lon + lon } }));
  for (const i of [1, 2]) await bea.do('work.post', job(w.clock, { title: `Remote job ${i}`, amount: 1000, at: undefined, area: '', remote: true }));
  const b = await browsers(t, w.url);
  const p = await b.person({ lang: 'es-MX' });
  const titles = () => p.locator('.post b').allTextContents().then((x) => x.filter((s) => /job/.test(s)).sort());
  await p.waitForSelector('.post');
  const list = await titles();
  assert.equal(list.length, 7);

  await p.getByRole('button', { name: 'Mapa' }).focus();
  await p.keyboard.press('Enter');
  await p.waitForSelector('.near-mark');
  const found = new Set(await titles());
  assert.deepEqual([...found].sort(), ['Remote job 1', 'Remote job 2'], 'posts with no place are listed beside the map');
  const marks = await p.locator('.near-mark').count();
  let told = 0;
  for (let i = 0; i < marks; i++) {
    await p.keyboard.press('Tab');
    while (!(await p.evaluate(() => document.activeElement.classList.contains('near-mark')))) await p.keyboard.press('Tab');
    told += Number(await p.evaluate(() => document.activeElement.querySelector('text').textContent));
    await p.keyboard.press(i % 2 ? 'Space' : 'Enter');
    await p.waitForFunction((n) => document.querySelectorAll('.near-mark')[n].getAttribute('aria-pressed') === 'true', i);
    assert.ok(await p.evaluate(() => document.activeElement.classList.contains('near-mark')), 'the keyboard stays on the mark it opened');
    for (const x of await titles()) found.add(x);
  }
  assert.equal(told, 5);
  assert.deepEqual([...found].sort(), list);
  assert.equal(await p.overflow(), 0);

  // Low data is a choice this device remembers: no pictures, and no new list for five minutes.
  await p.getByRole('checkbox').check();
  const asked = [];
  p.on('request', (r) => asked.push(new URL(r.url()).pathname));
  await p.reload();
  await p.waitForSelector('.near-map');
  assert.ok(await p.getByRole('checkbox').isChecked());
  assert.ok(!asked.some((x) => /river|png|webp|jpe?g/.test(x)), asked.join(' '));
  const lists = () => asked.filter((x) => x === '/api/view/feed').length;
  const before = lists();
  for (let i = 0; i < 3; i++) await bea.do('work.post', job(w.clock, { title: `Later job ${i}`, amount: 1000 }));
  await p.waitForTimeout(600);
  assert.equal(lists(), before);
  await p.getByRole('button', { name: 'Actualizar ahora' }).click();
  await p.waitForFunction(() => [...document.querySelectorAll('.near-mark text')].reduce((n, x) => n + Number(x.textContent), 0) === 8);
  assert.deepEqual(b.errors, []);
});

test('a report becomes one person’s decision with reasons, and every page here passes the accessibility checks', async (t) => {
  const w = await town(t);
  w.clock.at = Date.now();
  const rosa = await w.phone('rosa', 'Rosa Vega', { usd: 400_00 });
  const leo = await w.phone('leo', 'Leo Park', { usd: 200_00, lang: 'es' });
  await Promise.all([w.phone('mina', 'Mina Cole'), w.phone('nora', 'Nora Diaz')]);
  const o = await rosa.do('work.post', job(w.clock, { title: 'Stack chairs' }));
  const bad = await leo.do('work.post', job(w.clock, { title: 'Front desk', scope: 'No single mothers. Women under 30 only.', amount: 5000 }));
  await leo.do('chat.say', { to: rosa.person, text: 'Hello. Is it far from the bus?' });
  await leo.do('alert.save', { name: 'Work', place: 'Ybor City', at: YBOR, within: 5000, kinds: ['job'], tz: 'America/New_York' });
  for (const who of ['mina', 'nora']) await run(['grant', who, 'reviewer'], { engine: w.engine, out: () => {} });
  const b = await browsers(t, w.url);
  const [rp, mp, lp, np] = await Promise.all([b.person(), b.person({ width: 1280, height: 900 }), b.person({ lang: 'es-CO' }), b.person()]);
  await Promise.all([login(rp, 'rosa'), login(mp, 'mina'), login(lp, 'leo'), login(np, 'nora')]);
  await lp.emulateMedia({ colorScheme: 'dark' });

  await rp.to('offer/' + bad.offer);
  await has(rp, 'It may leave people out because of who they are.');
  await rp.tap('Report');
  await rp.locator('dialog [name=reason]').selectOption('exclude');
  await rp.tap('Send to a person', 'dialog');
  await rp.waitForSelector('#toast >> text=A person looks before');

  await mp.to('desk');
  await mp.tap('Take it');
  await has(mp, 'No single mothers', 'dialog');
  await has(mp, 'It leaves people out for who they are (1)', 'dialog');
  await mp.locator('dialog [name=outcome]').selectOption('hold');
  await fill(mp, { why: 'The post turns people away for being mothers and for their age. Change it and ask again.' });
  await mp.tap('Answer', 'dialog');
  await has(mp, 'Nothing is waiting');

  await lp.to('safety');
  await has(lp, 'Tu publicación: Front desk');
  await has(lp, 'The post turns people away');
  await lp.tap('Pedir otra revisión');
  await fill(lp, { note: 'Ya cambié el texto y no excluye a nadie.' });
  await lp.tap('Pedir otra revisión', 'dialog');
  await has(lp, 'La respuesta llega antes de');
  await rp.to('safety');
  await has(rp, 'A person looked and acted.');

  // The second answer comes from someone else, who reads both sides and can only make it lighter.
  await mp.to('desk');
  await has(mp, 'Someone else must');
  await np.to('desk');
  await np.tap('Take it');
  await has(np, 'Ya cambié el texto', 'dialog');
  assert.deepEqual(await np.locator('dialog [name=outcome] option').allTextContents(), ['Nothing to limit', 'Tell them, without a limit', 'Limit it for a while']);
  await np.locator('dialog [name=outcome]').selectOption('warn');
  await fill(np, { why: 'Leave out who may apply. Say what the work needs instead.' });
  await np.tap('Answer', 'dialog');
  await has(lp, 'Leave out who may apply.');
  await has(lp, 'Una observación, sin límite');

  const pages = ['near', 'chats', 'person/rosa', 'person/leo', 'people', 'alerts', 'safety', 'offer/' + o.offer];
  const faults = [];
  const check = async (name, p) => {
    if ((await p.overflow()) > 0) faults.push(`${name} scrolls sideways`);
    await p.evaluate(AXE);
    const { violations, passes } = await p.evaluate(() => globalThis.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }));
    assert.ok(passes.length > 5, 'the checks ran');
    for (const v of violations) faults.push(`${name} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`);
  };
  for (const [who, p, more] of [['rosa', rp, ['chat/leo']], ['mina', mp, ['desk']], ['leo', lp, ['chat/rosa', 'offer/' + bad.offer]]]) {
    for (const at of [...pages, ...more]) {
      await p.to(at);
      await check(`${who} ${at}`, p);
    }
  }
  for (const [p, at, name] of [[lp, 'near', 'Avísame de lo nuevo'], [rp, 'alerts', 'Set up an alert'], [rp, 'offer/' + bad.offer, 'Report'], [rp, 'offer/' + bad.offer, 'Ask a public question'], [rp, 'offer/' + bad.offer, 'Invite someone']]) {
    await p.to(at);
    await p.tap(name, '#main');
    await p.waitForSelector('dialog[open]');
    await check(`sheet: ${name}`, p);
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('dialog[open]'));
  }
  await lp.to('near');
  await lp.getByRole('button', { name: 'Mapa' }).click();
  await lp.waitForSelector('.near-mark');
  await check('map', lp);
  assert.deepEqual(faults, []);
  assert.deepEqual(b.errors, []);
  assert.deepEqual(w.engine.audit().problems, []);
});
