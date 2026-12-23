import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { run } from 'node:test';
import { cpus, totalmem } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Runs the evidence behind the register and refuses any claim the evidence does not support.
 *
 *   npm run neighborhood:verify                 every requirement
 *   npm run neighborhood:verify -- PS-HANDSHAKE one requirement or prefix
 *   npm run neighborhood:verify -- --list       the register, without running anything
 */
const HERE = dirname(fileURLToPath(import.meta.url));
export const STATUSES = ['independently verified', 'locally tested', 'simulated', 'implemented but unverified', 'blocked', 'deferred', 'superseded', 'failed'];
/** A row with one of these claims says something works, so it must name a test that passes. */
const NEEDS_TEST = new Set(['independently verified', 'locally tested', 'simulated']);
const NEEDS_NOTE = new Set(['implemented but unverified', 'blocked', 'deferred', 'superseded', 'failed']);

/** What is wrong with the register before a single test runs. */
export function shape(rows, root) {
  const out = [];
  const seen = new Set();
  for (const r of rows) {
    const bad = (why) => out.push({ id: r.id, why });
    if (!r.id || seen.has(r.id)) bad('missing or repeated id');
    seen.add(r.id);
    if (!STATUSES.includes(r.status)) bad(`unknown status “${r.status}”`);
    if (!r.requirement || !r.section) bad('no requirement or section');
    if (r.artifact && !existsSync(join(root, r.artifact))) bad(`${r.artifact} does not exist`);
    if (NEEDS_TEST.has(r.status) && !(r.test?.file && r.test?.name)) bad('says it works but names no test');
    if (r.status === 'independently verified' && !r.verifiedBy) bad('says independent but does not say by whom');
    if (r.test?.file && !existsSync(join(root, r.test.file))) bad(`${r.test.file} does not exist`);
    if (NEEDS_NOTE.has(r.status) && !r.note) bad('needs a note saying why');
  }
  return out;
}

/** Test name → 'pass' | 'fail' | 'skip', one file at a time so files that open ports or browsers do not compete. */
export async function runTests(files, { root, timeout = 600_000 }) {
  const seen = {};
  for await (const e of run({ files: files.map((f) => join(root, f)), concurrency: 1, timeout, execArgv: ['--disable-warning=ExperimentalWarning'] })) {
    if (e.type !== 'test:pass' && e.type !== 'test:fail') continue;
    const file = e.data.file && relative(root, e.data.file);
    const result = e.type === 'test:fail' ? 'fail' : e.data.skip !== undefined ? 'skip' : 'pass';
    seen[`${file}\n${e.data.name}`] = { result, ms: Math.round(e.data.details?.duration_ms ?? 0), why: e.data.details?.error?.cause?.message ?? (typeof e.data.skip === 'string' ? e.data.skip : undefined) };
  }
  return seen;
}

/** Every claim beside what happened. A skipped, missing or failed test is never counted as support. */
export function judge(rows, seen) {
  return rows.map((r) => {
    if (!r.test?.file) return { ...r, result: 'not run', supported: !NEEDS_TEST.has(r.status) };
    const t = seen[`${r.test.file}\n${r.test.name}`];
    const result = t?.result ?? 'no such test';
    return { ...r, result, ms: t?.ms, why: t?.why, supported: !NEEDS_TEST.has(r.status) || result === 'pass' };
  });
}

async function main(args) {
  const root = resolve(HERE, '../..');
  const all = JSON.parse(readFileSync(join(HERE, 'docs/register.json'), 'utf8')).rows;
  const want = args.find((a) => !a.startsWith('--'));
  const rows = want ? all.filter((r) => r.id === want || r.id.startsWith(want + '.')) : all;
  if (!rows.length) throw new Error(`Nothing in the register is called ${want}`);
  const wrong = shape(rows, root);
  if (args.includes('--list')) {
    for (const r of rows) console.log(`${r.id.padEnd(26)} ${r.status.padEnd(27)} ${r.requirement}`);
  } else {
    const files = [...new Set(rows.map((r) => r.test?.file).filter((f) => f && existsSync(join(root, f))))].sort();
    const judged = judge(rows, await runTests(files, { root }));
    for (const r of judged) console.log(`${r.supported ? ' ok ' : 'FAIL'} ${r.id.padEnd(26)} ${r.status.padEnd(27)} ${r.result}${r.why ? ': ' + r.why : ''}`);
    const unsupported = judged.filter((r) => !r.supported);
    const count = (f) => judged.reduce((m, r) => ({ ...m, [f(r)]: (m[f(r)] ?? 0) + 1 }), {});
    console.log(`\n${judged.length} requirements. Status: ${JSON.stringify(count((r) => r.status))}. Unsupported claims: ${unsupported.length}.`);
    if (args.includes('--save') && !want)
      writeFileSync(
        join(HERE, 'docs/evidence/last-run.json'),
        JSON.stringify({ at: new Date().toISOString(), node: process.version, machine: `${cpus().length} × ${cpus()[0]?.model}, ${Math.round(totalmem() / 2 ** 30)} GB`, results: judged.map(({ id, status, result, ms, supported }) => ({ id, status, result, ms, supported })) }, null, 1) + '\n'
      );
    wrong.push(...unsupported.map((r) => ({ id: r.id, why: `“${r.status}” but its test: ${r.result}` })));
  }
  for (const w of wrong) console.error(`${w.id}: ${w.why}`);
  return wrong.length ? 1 : 0;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main(process.argv.slice(2));
