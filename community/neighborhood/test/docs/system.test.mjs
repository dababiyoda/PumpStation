import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { AREAS, SYSTEM, area, breaks, draw, parts, readRows, state } from '../../system.mjs';
import modules from '../../modules/index.mjs';

const HERE = join(import.meta.dirname, '../..');

test('the code keeps to three layers that only point down', () => {
  assert.deepEqual(breaks(), []);
});
test('the layer check catches every way of breaking it', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ps-layers-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (f, s) => (mkdirSync(dirname(join(root, f)), { recursive: true }), writeFileSync(join(root, f), s));
  put('core/journal.mjs', "import x from '../modules/shop.mjs';\nexport const sql = `CREATE TABLE postings(id TEXT) STRICT;`;\n");
  put('modules/shop.mjs', "import { helper } from './pay.mjs';\nimport { PAY } from './pay.mjs';\nctx.db.run('UPDATE postings SET amount=0');\n");
  put('modules/pay.mjs', "const page = await import('../web/kit.js');\nexport const sql = `CREATE TABLE postings(id TEXT) STRICT;`;\n");
  put('web/kit.js', "fetch('/api/do');\n");
  put('web/views/shop.js', "import { journal } from '../../core/journal.mjs';\nfetch('https://elsewhere.example');\n");
  const found = breaks(root).filter((b) => !b.includes('remove the exception'));
  for (const why of [/^core\/journal\.mjs: the foundation reaches up/, /^modules\/shop\.mjs: uses helper/, /^modules\/shop\.mjs: writes postings/, /^modules\/pay\.mjs: a module reaches into the app/, /^modules\/pay\.mjs: creates postings/, /^web\/views\/shop\.js: the app reaches past the API/, /^web\/views\/shop\.js: talks to the network/])
    assert.equal(found.filter((f) => why.test(f)).length, 1, String(why));
  assert.equal(found.length, 7, found.join('\n'));
});
test('files of one area may share their insides, and nobody else may', (t) => {
  assert.equal(area('modules/shop.mjs'), area('modules/shop/till.mjs'));
  assert.equal(area('modules/rent.mjs'), area('modules/shop/base.mjs'));
  assert.notEqual(area('modules/shop.mjs'), area('modules/shopping.mjs'));
  assert.notEqual(area('core/log.mjs'), area('core/agreement.mjs'), 'each control point stands alone');
  const root = mkdtempSync(join(tmpdir(), 'ps-areas-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'modules/shop'), { recursive: true });
  writeFileSync(join(root, 'modules/shop.mjs'), "import { price } from './shop/till.mjs';\nexport const sql = `CREATE TABLE sales(id TEXT) STRICT;`;\n");
  writeFileSync(join(root, 'modules/shop/till.mjs'), "export const price = 1;\nctx.db.run('INSERT INTO sales VALUES(?)');\n");
  writeFileSync(join(root, 'modules/games.mjs'), "import { price } from './shop/till.mjs';\nctx.db.run('DELETE FROM sales');\n");
  assert.deepEqual(breaks(root).filter((b) => !b.includes('remove the exception')), [
    'modules/games.mjs: uses price from modules/shop/till.mjs, which is not a shared service',
    'modules/games.mjs: writes sales, which belongs to modules/shop.mjs',
  ]);
});
test('every part of the server has exactly one place in the system', () => {
  const placed = parts().flatMap((p) => p.modules ?? []);
  assert.deepEqual([...placed].sort(), [...new Set(placed)].sort(), 'a module is placed twice');
  const core = ['identity', 'settle', 'agreement', 'feed', 'money'];
  assert.deepEqual([...placed, ...core].sort(), modules.map((m) => m.name).sort());
  for (const f of SYSTEM.foundation.flatMap((x) => x.files)) assert.ok(existsSync(join(HERE, f)), f);
  for (const p of SYSTEM.protections) assert.ok(SYSTEM.foundation.some((f) => f.name === p.on), p.name);
  assert.equal(SYSTEM.protections.length, 12);
  const named = Object.values(AREAS).flat();
  assert.deepEqual([...named].sort(), [...new Set(named)].sort(), 'a module is in two areas');
});
test('a part is shown as working only when everything behind it is proven', () => {
  const part = { needs: ['A', 'B'] };
  const row = (id, status = 'locally tested') => ({ id, status });
  assert.equal(state(part, []), 'building');
  assert.equal(state(part, [row('A')]), 'partly');
  assert.equal(state(part, [row('A'), row('B.one'), row('B.two', 'failed')]), 'partly');
  assert.equal(state(part, [row('A'), row('B.one'), row('B.two', 'implemented but unverified')]), 'partly');
  assert.equal(state(part, [row('A'), row('B.one'), row('B.two', 'superseded')]), 'works');
  assert.equal(state(part, [row('AB'), row('Bee')]), 'building', 'a similar name proves nothing');
  assert.equal(state({ closed: true }, [row('A')]), 'closed');
});
test('no part of the picture covers another, however many there are', () => {
  const kept = SYSTEM.engines.slice();
  try {
    for (let n = 1; n <= 10; n++) {
      SYSTEM.engines.splice(0, SYSTEM.engines.length, ...Array.from({ length: n }, (_, i) => kept[i % kept.length]));
      const svg = draw([]);
      const chips = [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="13"/g)].map((m) => m.slice(1).map(Number)).map(([x, y, w, h]) => [x, y, x + w, y + h]);
      const columns = [...svg.matchAll(/<path d="M(\d+) ([\d.]+)V([\d.]+)a14 /g)].map((m) => m.slice(1).map(Number)).map(([x, bottom, top]) => [x, top - 14, x + 228, bottom]);
      assert.equal(chips.length, SYSTEM.experience.length + n + SYSTEM.adapters.length);
      assert.equal(columns.length, 4);
      const all = [...chips, ...columns];
      all.forEach((a, i) => all.slice(i + 1).forEach((b) => assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], `${n} engines: ${a} covers ${b}`)));
    }
  } finally {
    SYSTEM.engines.splice(0, SYSTEM.engines.length, ...kept);
  }
});

test('the picture in the documents is the one the code draws today', () => {
  assert.equal(readFileSync(join(HERE, 'docs/system.svg'), 'utf8'), draw(readRows()), 'run npm run neighborhood:map');
});
