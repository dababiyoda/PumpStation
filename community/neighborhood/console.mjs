#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { backup, DatabaseSync } from 'node:sqlite';
import { Engine } from './core/engine.mjs';
import { sha } from './core/util.mjs';
import modules from './modules/index.mjs';
import { DB } from './serve.mjs';

/**
 * The operator's local console. It works only with direct access to the database file on this machine.
 * It is the single place a reviewer or operator role can be written, and every use is in the signed log.
 */
const HELP = `node console.mjs <command>
  roles                              who holds a role
  grant <username> reviewer|operator give a role
  revoke <username> reviewer|operator
  pause work|money|agents|all "<reason in English>" "<razón en español>"
  resume work|money|agents|all
  status                             queue, failures, open cases
  retry <job number>                 send a dead letter back to the queue
  audit [checkpoint.json]            recompute every balance and the signed log
  checkpoint <file.json>             save the log head somewhere this machine cannot rewrite
  backup <file.db>                   consistent copy while the app runs
  restore <file.db>                  verify a backup, then print how to switch to it`;

export async function run([cmd, ...a], { engine, out = console.log, now } = {}) {
  engine ??= new Engine({ path: DB, modules });
  const { db } = engine;
  const who = (h) => db.get("SELECT id,name FROM principals WHERE handle=? AND kind='person'", String(h).replace(/^@/, '')) ?? bail(`Nobody uses ${h}.`);
  const act = (name, fn) => engine.system('console.' + name, randomUUID(), fn, 'local-console');
  const role = (r) => (['reviewer', 'operator'].includes(r) ? r : bail('Role must be reviewer or operator.'));
  const area = (x) => (['work', 'money', 'agents', 'all'].includes(x) ? x : bail('Choose work, money, agents or all.'));
  switch (cmd) {
    case 'roles':
      return db.all('SELECT p.handle,p.name,r.role,r.at FROM roles r JOIN principals p ON p.id=r.person WHERE r.revoked_at IS NULL').forEach((r) => out(`${r.role.padEnd(9)} @${r.handle} (${r.name})`));
    case 'grant': {
      const p = who(a[0]);
      act('grant', (ctx) => (ctx.db.run('INSERT INTO roles VALUES(?,?,?,?,NULL) ON CONFLICT DO UPDATE SET revoked_at=NULL,at=excluded.at', p.id, role(a[1]), 'local-console', ctx.now), ctx.emit({ who: p.id, role: a[1] })));
      return out(`${p.name} is now a ${a[1]}.`);
    }
    case 'revoke': {
      const p = who(a[0]);
      act('revoke', (ctx) => (ctx.db.run('UPDATE roles SET revoked_at=? WHERE person=? AND role=?', ctx.now, p.id, role(a[1])), ctx.emit({ who: p.id, role: a[1] })));
      return out(`${p.name} is no longer a ${a[1]}.`);
    }
    case 'pause': {
      if (!a[1] || !a[2]) bail('Give the reason in English and in Spanish. People will read it.');
      act('pause', (ctx) => (ctx.db.run('INSERT INTO switches VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET reason_en=excluded.reason_en,reason_es=excluded.reason_es,at=excluded.at', area(a[0]), a[1], a[2], 'local-console', ctx.now), ctx.touch('*'), ctx.emit({ pause: a[0] })));
      return out(`Paused ${a[0]}. Cancelling, refunds, appeals and export still work.`);
    }
    case 'resume':
      act('resume', (ctx) => (ctx.db.run('DELETE FROM switches WHERE name=?', area(a[0])), ctx.touch('*'), ctx.emit({ resume: a[0] })));
      return out(`Resumed ${a[0]}.`);
    case 'status': {
      const n = (sql, ...x) => db.val(sql, ...x);
      const at = now ?? engine.now();
      out(`queue ${n("SELECT COUNT(*) FROM outbox WHERE state='queued'")}  running ${n("SELECT COUNT(*) FROM outbox WHERE state='running'")}  dead ${n("SELECT COUNT(*) FROM outbox WHERE state='dead'")}`);
      for (const d of db.all("SELECT id,topic,key,error FROM outbox WHERE state='dead'")) out(`  dead ${d.id} ${d.topic} ${d.key}: ${d.error}`);
      out(`overdue timers ${n('SELECT COUNT(*) FROM timers WHERE at<?', at - 60_000)}  open cases ${n("SELECT COUNT(*) FROM agreements WHERE state='review'")}  money needing a person ${n("SELECT COUNT(*) FROM obligations WHERE state='investigate'")}`);
      return db.all('SELECT * FROM switches').forEach((s) => out(`PAUSED ${s.name}: ${s.reason_en}`));
    }
    case 'retry': {
      const r = act('retry', (ctx) => ({ n: ctx.db.run("UPDATE outbox SET state='queued',tries=0,next_at=? WHERE id=? AND state='dead'", ctx.now, Number(a[0])).changes }));
      return out(r.n ? 'Back in the queue.' : 'There is no dead job with that number.');
    }
    case 'audit': {
      const r = engine.audit(a[0] ? [JSON.parse(readFileSync(a[0], 'utf8'))] : []);
      out(`${r.ok ? 'OK' : 'PROBLEMS'}  ${r.height} signed records  head ${r.head?.slice(0, 16)}`);
      r.problems.forEach((p) => out('  ' + JSON.stringify(p)));
      if (!r.ok) process.exitCode = 1;
      return r;
    }
    case 'checkpoint':
      writeFileSync(a[0] ?? bail('Name a file.'), JSON.stringify(engine.checkpoint(), null, 1) + '\n', { flag: 'wx' });
      return out(`Saved ${a[0]}. Keep it on another machine.`);
    case 'backup': {
      if (!a[0] || existsSync(a[0])) bail('Name a file that does not exist yet.');
      await backup(db.raw, a[0]);
      if (existsSync(engine.db.path + '.key')) copyFileSync(engine.db.path + '.key', a[0] + '.key');
      const hash = sha(readFileSync(a[0]));
      writeFileSync(a[0] + '.json', JSON.stringify({ ...engine.checkpoint(), sha256: hash }) + '\n');
      return out(`Backed up to ${a[0]} (sha256 ${hash.slice(0, 16)}…). The .key file is secret: store it separately.`);
    }
    case 'restore': {
      const meta = JSON.parse(readFileSync(a[0] + '.json', 'utf8'));
      if (sha(readFileSync(a[0])) !== meta.sha256) bail('This backup file was changed or damaged. Do not use it.');
      const probe = new DatabaseSync(a[0], { readOnly: true });
      const seq = probe.prepare('SELECT MAX(seq) AS n FROM log').get().n;
      probe.close();
      return out(`Backup is intact at record ${seq}. Stop the app, then start it with PS_DB=${a[0]}. Nothing was overwritten.`);
    }
    default:
      return out(HELP);
  }
}
const bail = (m) => {
  throw Object.assign(new Error(m), { friendly: true });
};
if (import.meta.url === `file://${process.argv[1]}`)
  run(process.argv.slice(2)).catch((e) => {
    console.error(e.friendly ? e.message : e);
    process.exitCode = 1;
  });
