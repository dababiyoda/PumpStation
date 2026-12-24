import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { judge, shape } from '../../verify.mjs';

const row = (more) => ({ id: 'X', requirement: 'does a thing', section: '3', status: 'locally tested', artifact: 'a.mjs', test: { file: 'a.test.mjs', name: 'works' }, ...more });

test('a claim without a passing test is never reported as working', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ps-verify-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'a.mjs'), '');
  writeFileSync(join(root, 'a.test.mjs'), "import { test } from 'node:test';\ntest('works', () => {});\ntest('breaks', () => { throw new Error('no'); });\ntest('later', { skip: 'no chain here' }, () => {});\n");
  // The runner cannot run inside another test, so it gets its own process, as it does in real use.
  const url = new URL('../../verify.mjs', import.meta.url).href;
  writeFileSync(join(root, 'go.mjs'), `import { runTests } from ${JSON.stringify(url)}; console.log('RESULT' + JSON.stringify(await runTests(['a.test.mjs'], { root: ${JSON.stringify(root)} })));`);
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const r = spawnSync(process.execPath, [join(root, 'go.mjs')], { encoding: 'utf8', env });
  const seen = JSON.parse(r.stdout.split('RESULT')[1]);
  const out = judge([row(), row({ id: 'B', test: { file: 'a.test.mjs', name: 'breaks' } }), row({ id: 'S', test: { file: 'a.test.mjs', name: 'later' } }), row({ id: 'M', test: { file: 'a.test.mjs', name: 'imagined' } }), row({ id: 'D', status: 'deferred', test: undefined, note: 'why' })], seen);
  assert.deepEqual(out.map((x) => [x.id, x.result, x.supported]), [['X', 'pass', true], ['B', 'fail', false], ['S', 'skip', false], ['M', 'no such test', false], ['D', 'not run', true]]);
  assert.match(out[2].why, /no chain here/);
});
test('the register must say what it is, where it lives and why it is not done', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ps-verify-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'a.mjs'), '');
  writeFileSync(join(root, 'a.test.mjs'), '');
  assert.deepEqual(shape([row()], root), []);
  const why = (more) => shape([row(more)], root).map((x) => x.why).join();
  assert.match(why({ test: undefined }), /names no test/);
  assert.match(why({ status: 'done' }), /unknown status/);
  assert.match(why({ artifact: 'gone.mjs' }), /does not exist/);
  assert.match(why({ status: 'blocked' }), /needs a note/);
  assert.match(why({ status: 'independently verified' }), /by whom/);
  assert.match(shape([row(), row()], root)[0].why, /repeated/);
});
