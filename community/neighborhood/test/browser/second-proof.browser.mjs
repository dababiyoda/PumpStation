import assert from 'node:assert/strict';
import { test } from 'node:test';
import { town } from '../town.mjs';
import { browsers } from './browsers.mjs';
import { run } from '../../console.mjs';

test('three people on three browsers post, finish, dispute and settle one funded job', async (t) => {
  const w = await town(t);
  w.clock.at = Date.now();
  const b = await browsers(t, w.url);
  const [rosa, alex, mina] = await Promise.all([b.person(), b.person({ lang: 'es-CO', passkey: true }), b.person()]);
  await Promise.all([rosa.join('rosa', 'Rosa Vega'), alex.join('alex', 'Alex Reed'), mina.join('mina', 'Mina Cole')]);
  assert.equal(await alex.evaluate(() => document.documentElement.lang), 'es');

  // Rosa adds practice money and posts a job. The pay leaves her available balance before anyone sees it.
  await rosa.to('money');
  await rosa.tap('Add test money');
  await rosa.locator('dialog [name=amount]').fill('500');
  await rosa.tap('Add', 'dialog');
  await rosa.waitForSelector('.purse >> text=$500');
  await rosa.to('create');
  await rosa.tap('Hire someone');
  for (const [k, v] of Object.entries({ title: 'Move flower stand boxes', scope: 'Carry 12 boxes from the van to the stand.', doneWhen: 'All 12 boxes are stacked behind the stand.', amount: '65', address: '1901 N 13th St, blue door' })) await rosa.locator(`dialog [name=${k}]`).fill(v);
  await rosa.waitForSelector('dialog >> text=$65 is set aside now');
  await rosa.tap('Set aside the pay and post', 'dialog');
  await rosa.waitForSelector('text=Set aside before this was posted');

  // Alex sees it live, reads the deal in Spanish, and takes it with a passkey account.
  await alex.waitForSelector('.post >> text=Move flower');
  assert.ok(!(await alex.content()).includes('blue door'));
  await alex.locator('.post').first().click();
  await alex.waitForSelector('text=Rosa Vega te paga $65.');
  await alex.tap('Tomar este trabajo');
  await alex.tap('Sí, es verdad', 'dialog');
  await alex.tap('Tomarlo', 'dialog');
  await alex.waitForSelector('text=En curso');
  await alex.tap('Lugar exacto');
  await alex.waitForSelector('dialog >> text=blue door');
  await alex.locator('dialog .x').click();
  await alex.tap('Ya terminé');
  await alex.locator('dialog [name=note]').fill('Diez cajas apiladas. Dos llegaron aplastadas.');
  await alex.tap('Enviar', 'dialog');
  await alex.waitForSelector('text=Prueba enviada');

  // Rosa pays what she agrees is owed and sends the rest to someone independent.
  await rosa.tap('Deals', '#nav');
  await rosa.tap('Move flower');
  await rosa.waitForSelector('text=Approve and pay $65');
  await rosa.tap('Something is wrong');
  await rosa.locator('dialog [name=undisputed]').fill('40');
  await rosa.locator('dialog [name=reason]').fill('Two boxes were crushed when I got there.');
  await rosa.tap('Send for review', 'dialog');
  await rosa.waitForSelector('text=Finding a reviewer who knows neither of you');

  // Nothing in the app can make Mina a reviewer. The local console can.
  await mina.to('desk');
  assert.equal(await mina.locator('text=Cases').count(), 0);
  await run(['grant', 'mina', 'reviewer'], { engine: w.engine, out: () => {} });
  await mina.reload();
  await mina.waitForSelector('text=Cases');
  await mina.tap('Take it');
  await mina.waitForSelector('dialog >> text=Dos llegaron aplastadas');
  await mina.locator('dialog .cash input').fill('15');
  await mina.locator('dialog [name=explanation]').fill('Ten of twelve boxes were delivered intact. Who crushed two is not shown.');
  await mina.tap('Decide', 'dialog');
  await mina.waitForSelector('text=No cases waiting');

  await alex.waitForSelector('text=La decisión');
  await alex.tap('Aceptar la decisión');
  await rosa.waitForSelector('text=The decision');
  await rosa.tap('Accept the decision');
  await rosa.waitForSelector('text=Returned to Rosa Vega');
  await alex.to('money');
  await alex.waitForSelector('.purse >> text=$55');
  assert.deepEqual(w.engine.audit().problems, []);
  for (const p of [rosa, alex, mina]) assert.equal(await p.overflow(), 0);
  assert.deepEqual(b.errors, []);
});
