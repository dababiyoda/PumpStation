import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * The product as one system in three layers, written as data. The tests hold the code to it and the picture is
 * drawn from it, so neither can drift into describing something that is not there.
 *
 *   npm run neighborhood:map     print it, and redraw docs/system.svg
 *
 * `needs` names the requirements that must be proven before a part is shown as working.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
export const SYSTEM = {
  experience: [
    { name: 'Work', modules: ['work', 'careers'], needs: ['BASE.multi-user', 'BASE.browsers', 'CAREERS'] },
    { name: 'Deals', modules: ['handshake'], needs: ['PS-HANDSHAKE'] },
    { name: 'People', modules: ['social'], needs: ['SOCIAL'] },
    { name: 'Shops', modules: ['shop', 'rent'], needs: ['PS-MERCHANT'] },
    { name: 'Payments', modules: ['pay'], needs: ['PAY'] },
    { name: 'Groups', modules: ['groups', 'buying'], needs: ['PS-DAO', 'BUYING'] },
    { name: 'Events', modules: ['events', 'rights'], needs: ['PS-RIGHTS'] },
    { name: 'Games', modules: ['games'], needs: ['PS-FRIEND-GAME'] },
    { name: 'Agents', modules: ['mandates', 'machines', 'accounts'], needs: ['PS-AGENT-WORK', 'PS-MACHINE-FAVOR'] },
    { name: 'Create', modules: ['creator'], needs: ['PS-ASSET-CREATOR'] },
    { name: 'Proof', modules: ['proof'], needs: ['PS-PORTABILITY'] },
    { name: 'Learn', modules: ['learn', 'path', 'parent', 'capital'], needs: ['PS-FIRE-MOBILITY', 'PS-PARENT'] },
  ],
  /** What acts across every activity. */
  engines: [
    { name: 'Turns a sentence into a full deal', modules: ['compiler'], needs: ['COMPILER'] },
    { name: 'Reaches the right people nearby', modules: ['alarm'], needs: ['PS-LOCAL-ALARM'] },
    { name: 'Looks after people on the job', modules: ['care'], needs: ['CARE'] },
    { name: 'Watches the system, not people', modules: ['immune', 'business'], needs: ['PS-IMMUNE', 'PS-BUSINESS'] },
    { name: 'Learns from real results', modules: ['insight'], needs: ['INSIGHT'] },
    { name: 'Grows new abilities safely', modules: ['foundry'], needs: ['FOUNDRY'] },
    { name: 'Pays its own way', modules: ['plans'], needs: ['REVENUE'] },
  ],
  /** The twelve protections in the order a deal meets them, and the control point each one stands on. */
  protections: [
    { name: 'Who you are', on: 'Eligibility', needs: ['BASE.device', 'CHALLENGE.09'] },
    { name: 'What you may do', on: 'Eligibility', needs: ['BASE.browsers', 'CHALLENGE.10'] },
    { name: 'Who allowed it', on: 'Eligibility', needs: ['BASE.device', 'CHALLENGE.06'] },
    { name: 'Money set aside', on: 'Settlement', needs: ['BASE.multi-user', 'CHALLENGE.01'] },
    { name: 'What was agreed', on: 'Proof', needs: ['BASE.multi-user', 'CHALLENGE.03'] },
    { name: 'Taken and done', on: 'Routing', needs: ['BASE.multi-user', 'CHALLENGE.01'] },
    { name: 'What was shown', on: 'Proof', needs: ['BASE.multi-user'] },
    { name: 'Checked fairly', on: 'Proof', needs: ['BASE.review', 'CHALLENGE.05'] },
    { name: 'Paid once', on: 'Settlement', needs: ['BASE.multi-user', 'CHALLENGE.04'] },
    { name: 'Books balance', on: 'Settlement', needs: ['BASE.restart', 'PAY.reconcile'] },
    { name: 'A record to keep', on: 'Proof', needs: ['PS-PORTABILITY'] },
    { name: 'Next one is better', on: 'Routing', needs: ['INSIGHT'] },
  ],
  foundation: [
    { name: 'Eligibility', says: ['who can', 'take part'], files: ['core/identity.mjs'] },
    { name: 'Routing', says: ['who sees it,', 'who gets it'], files: ['core/feed.mjs'] },
    { name: 'Proof', says: ['what really', 'happened'], files: ['core/log.mjs', 'core/agreement.mjs'] },
    { name: 'Settlement', says: ['when money', 'is final'], files: ['core/journal.mjs', 'core/settle.mjs'] },
  ],
  /** Replaceable. Nothing above may depend on which one is used. */
  adapters: [
    { name: 'App ledger', modules: [], needs: ['BASE.multi-user'] },
    { name: 'Payout simulator', modules: ['rails'], needs: ['PAY.provider'] },
    { name: 'Private chain', modules: ['chain', 'anchor'], needs: ['CHAIN'] },
    { name: 'Other local networks', modules: ['federation'], needs: ['CHALLENGE.08'] },
    { name: 'Real banks, cards and public chains', modules: [], closed: true },
  ],
};
/**
 * Modules built and changed together. Inside an area, files may share helpers and tables. Between areas there are only
 * uppercase services and hooks, so one area can be rewritten without reading another.
 * A module not listed is its own area, together with a folder of the same name.
 */
export const AREAS = {
  deals: ['compiler', 'handshake'],
  people: ['social', 'safety', 'alarm'],
  shops: ['shop', 'rent'],
  payments: ['pay', 'rails'],
  chain: ['chain', 'anchor'],
  groups: ['groups', 'buying'],
  tickets: ['rights', 'events'],
  agents: ['mandates', 'machines', 'accounts'],
  learning: ['learn', 'path'],
  parent: ['parent', 'capital'],
  operations: ['immune', 'business'],
};
/** The area a file belongs to. Each file in core/ stands alone. */
export function area(file) {
  if (!file.startsWith('modules/')) return file;
  const name = file.split('/')[1].replace(/\.mjs$/, '');
  return Object.keys(AREAS).find((a) => AREAS[a].includes(name)) ?? name;
}
/**
 * A table is written only by the area that creates it. These are the exceptions, each with its reason.
 * A new one is a design decision to argue for, not a line to add in passing.
 */
export const OTHER_WRITERS = {
  access_log: { by: ['core/agreement.mjs', 'modules/work.mjs'], why: 'adds a line whenever someone opens private details' },
  meta: { by: ['core/engine.mjs'], why: 'the engine keeps its clock and signer beside the log' },
  notices: { by: ['core/identity.mjs'], why: 'a person marks their own updates as read' },
  outbox: { by: ['console.mjs'], why: 'the operator, at this machine, retries a stuck delivery' },
  roles: { by: ['console.mjs'], why: 'only the operator, at this machine, grants a role' },
  switches: { by: ['console.mjs'], why: 'the operator, at this machine, pauses and resumes' },
};

const files = (root, dir, end) => (existsSync(join(root, dir)) ? readdirSync(join(root, dir), { recursive: true }).filter((f) => f.endsWith(end)).map((f) => join(dir, f)) : []);

/** Every place the code breaks the three layers. An empty list is the only acceptable answer. */
export function breaks(root = HERE) {
  const out = [];
  const say = (file, why) => out.push(`${file}: ${why}`);
  const text = (f) => readFileSync(join(root, f), 'utf8');
  const imports = (f) => [...text(f).matchAll(/(?:^|\n)\s*(?:import|export)\s+(?:([^'"`;]*?)\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"`]([^'"`]+)['"`]/g)].map((m) => ({ names: m[1] ?? '', from: m[2] ?? m[3] }));
  const at = (f, from) => (from.startsWith('.') ? relative(root, join(root, dirname(f), from)) : from);
  const core = files(root, 'core', '.mjs');
  const modules = files(root, 'modules', '.mjs').filter((f) => f !== join('modules', 'index.mjs'));
  for (const f of core)
    for (const i of imports(f)) if (i.from.startsWith('.') && !at(f, i.from).startsWith('core')) say(f, `the foundation reaches up to ${at(f, i.from)}`);
  for (const f of modules)
    for (const i of imports(f)) {
      const to = at(f, i.from);
      if (to.startsWith('web')) say(f, `a module reaches into the app: ${to}`);
      const names = i.names.replace(/[{}]/g, '').split(',').map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean);
      const inside = to.startsWith('modules') ? names.filter((n) => !/^[A-Z][A-Z_]*$/.test(n)) : [];
      if (inside.length && area(to) !== area(f)) say(f, `uses ${inside.join(', ')} from ${to}, which is not a shared service`);
    }
  for (const f of files(root, 'web', '.js')) {
    for (const i of imports(f)) if (!(i.from.startsWith('/vendor/') || i.from === '/shared.mjs' || at(f, i.from).startsWith('web'))) say(f, `the app reaches past the API to ${i.from}`);
    if (!['web/kit.js', 'web/sw.js'].includes(f) && /\bfetch\(|XMLHttpRequest|new WebSocket/.test(text(f))) say(f, 'talks to the network without going through kit.js');
  }
  const owner = {};
  const writers = {};
  const every = [...core, ...modules, ...files(root, '.', '.mjs').filter((f) => !f.includes('/'))];
  for (const f of every) for (const m of text(f).matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"?(\w+)"?\s*\(/g)) owner[m[1]] ? say(f, `creates ${m[1]}, which ${owner[m[1]]} already owns`) : (owner[m[1]] = f);
  for (const f of every)
    for (const m of text(f).matchAll(/\b(?:INSERT(?: OR \w+)? INTO|UPDATE|DELETE FROM|REPLACE INTO)\s+"?(\w+)"?/g))
      if (owner[m[1]] && area(owner[m[1]]) !== area(f)) (writers[m[1]] ??= new Set()).add(f);
  for (const [table, by] of Object.entries(writers)) for (const f of by) if (!OTHER_WRITERS[table]?.by.includes(f)) say(f, `writes ${table}, which belongs to ${owner[table]}`);
  for (const [table, x] of Object.entries(OTHER_WRITERS)) for (const f of x.by) if (!writers[table]?.has(f)) say(f, `no longer writes ${table}: remove the exception`);
  return out;
}

const TESTED = new Set(['independently verified', 'locally tested', 'simulated']);
/** What the register supports today: works, partly or building. Never what we intend. */
export function state(part, rows) {
  if (part.closed) return 'closed';
  const found = part.needs.map((id) => rows.filter((r) => r.status !== 'superseded' && (r.id === id || r.id.startsWith(id + '.'))));
  if (found.every((f) => f.length && f.every((r) => TESTED.has(r.status)))) return 'works';
  return found.some((f) => f.length) ? 'partly' : 'building';
}
export const parts = () => ['experience', 'engines', 'protections', 'adapters'].flatMap((k) => SYSTEM[k]);
export const readRows = () => JSON.parse(readFileSync(join(HERE, 'docs/register.json'), 'utf8')).rows;

const WORD = { works: 'works, tested', partly: 'partly', building: 'being built', closed: 'closed until approved' };
const C = { ink: '#10231f', sub: '#4b615b', line: '#cfddd6', green: '#07674e', deep: '#0b4a3a', mint: '#dcefe6', pale: '#f3f8f5', sun: '#ffc85c' };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** The picture. `words` replaces any heading, for a private copy that uses private names. */
export function draw(rows, words = {}) {
  const say = { title: 'PumpStation is one system', sub: 'Each layer stands on the one below it.', experience: 'What people do', engines: 'What protects every deal', foundation: 'What it all stands on', note: 'The aim: people choose it because it is safer and easier. Not yet proven in real use.', adapters: 'What it can plug into', ...words };
  const W = 1080;
  const col = (i) => 60 + i * 244;
  const out = [];
  const text = (x, y, s, { size = 25, weight = 400, fill = C.ink, anchor = 'start' } = {}) => out.push(`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`);
  const box = (x, y, w, h, { fill = '#fff', stroke = 'none', r = 16, dash } = {}) => out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="2"${dash ? ' stroke-dasharray="7 6"' : ''}/>`);
  /** Shape carries the meaning as well as color: a full disc, half a ring, a thin ring, or a lock. */
  const dot = (x, y, s, n) => {
    if (s === 'closed') return out.push(`<rect x="${x - 9}" y="${y - 2}" width="18" height="13" rx="3" fill="${C.sub}"/><path d="M${x - 5} ${y - 2}v-4a5 5 0 0 1 10 0v4" fill="none" stroke="${C.sub}" stroke-width="3"/>`);
    const r = n ? 17 : 10;
    out.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${s === 'works' ? C.green : '#fff'}" stroke="${s === 'works' ? C.green : '#a9bab3'}" stroke-width="2.5"/>`);
    if (s === 'partly') out.push(`<path d="M${x} ${y - r}a${r} ${r} 0 0 0 0 ${2 * r}" fill="none" stroke="${C.green}" stroke-width="6"/>`);
    if (n) text(x, y + 7, n, { size: 20, weight: 650, fill: s === 'works' ? '#fff' : C.sub, anchor: 'middle' });
  };
  /** Two even lines when one would be cramped. */
  const lines = (s) => {
    if (s.length < 12) return [s];
    const w = s.split(' ');
    const cuts = w.slice(1).map((_, i) => [w.slice(0, i + 1).join(' '), w.slice(i + 1).join(' ')]);
    return cuts.sort((a, b) => Math.max(...a.map((x) => x.length)) - Math.max(...b.map((x) => x.length)))[0];
  };
  const chip = (x, y, w, h, part, size = 25) => {
    const s = state(part, rows);
    box(x, y, w, h, { fill: s === 'closed' ? 'none' : '#fff', stroke: s === 'works' || s === 'partly' ? C.green : C.line, dash: s === 'closed', r: 13 });
    dot(x + 24, y + h / 2, s);
    text(x + 44, y + h / 2 + size * 0.35, part.name, { size, weight: s === 'works' ? 650 : 450, fill: s === 'closed' ? C.sub : C.ink });
  };
  let y = 88;
  text(40, y, say.title, { size: 50, weight: 720 });
  text(40, (y += 42), say.sub, { size: 27, fill: C.sub });

  y += 34;
  const shelf = 146 + Math.ceil(SYSTEM.experience.length / 4) * 74;
  box(40, y, W - 80, shelf, { fill: C.pale, stroke: C.line, r: 26 });
  text(60, y + 50, say.experience, { size: 33, weight: 680 });
  const steps = ['Learn', 'Earn', 'Save', 'Build', 'Own', 'Multiply'];
  steps.forEach((s, i) => text(60 + i * 165, y + 98, s + (i < 5 ? '  →' : ''), { size: 27, weight: 600, fill: C.green }));
  SYSTEM.experience.forEach((p, i) => chip(col(i % 4), y + 128 + Math.floor(i / 4) * 74, 228, 62, p, 27));

  y += shelf + 12;
  const top = y + 96 + Math.ceil(SYSTEM.engines.length / 2) * 70;
  const tall = 26 + Math.max(...SYSTEM.foundation.map((f) => SYSTEM.protections.filter((p) => p.on === f.name).length)) * 76;
  box(30, y, W - 60, top + tall + 54 - y, { fill: C.mint, r: 26 });
  text(60, y + 50, say.engines, { size: 33, weight: 680 });
  SYSTEM.engines.forEach((p, i, all) => chip(60 + (i % 2) * 488, y + 76 + Math.floor(i / 2) * 70, i % 2 === 0 && i === all.length - 1 ? 960 : 472, 58, p));
  SYSTEM.foundation.forEach((f, i) => {
    out.push(`<path d="M${col(i)} ${top + tall}V${top + 14}a14 14 0 0 1 14 -14h200a14 14 0 0 1 14 14V${top + tall}z" fill="#fff"/>`);
    SYSTEM.protections.map((p, n) => ({ ...p, n: n + 1 })).filter((p) => p.on === f.name).forEach((p, k) => {
      const mid = top + 46 + k * 76;
      dot(col(i) + 30, mid, state(p, rows), p.n);
      const label = lines(p.name);
      label.forEach((l, j) => text(col(i) + 58, mid + 9 + (j - (label.length - 1) / 2) * 27, l, { size: 25, weight: 500 }));
    });
  });

  y = top + tall;
  box(20, y, W - 40, 318, { fill: C.deep, r: 0 });
  const mid = (i) => col(i) + 114;
  const web = [[0, 1, 26], [1, 2, 26], [2, 3, 26], [0, 2, 58], [1, 3, 58], [0, 3, 96]];
  for (const [a, b, dip] of web) out.push(`<path d="M${mid(a)} ${y + 34}Q${(mid(a) + mid(b)) / 2} ${y + 34 + dip} ${mid(b)} ${y + 34}" fill="none" stroke="${C.sun}" stroke-opacity=".55" stroke-width="2"/>`);
  SYSTEM.foundation.forEach((f, i) => {
    out.push(`<circle cx="${mid(i)}" cy="${y + 34}" r="12" fill="${C.sun}"/>`);
    text(mid(i), y + 128, f.name, { size: 32, weight: 680, fill: '#fff', anchor: 'middle' });
    f.says.forEach((line, k) => text(mid(i), y + 162 + k * 28, line, { size: 24, fill: '#cfe6dc', anchor: 'middle' }));
  });
  text(W / 2, y + 244, say.foundation, { size: 33, weight: 680, fill: C.sun, anchor: 'middle' });
  text(W / 2, y + 284, say.note, { size: 23.5, fill: '#cfe6dc', anchor: 'middle' });

  y += 330;
  text(40, y + 34, say.adapters, { size: 27, weight: 650 });
  SYSTEM.adapters.forEach((p, i) => chip(40 + (i % 2) * 506, y + 52 + Math.floor(i / 2) * 68, p.closed ? W - 80 : 494, 56, p));
  y += 80 + Math.ceil(SYSTEM.adapters.length / 2) * 68;
  const counts = parts().reduce((m, p) => ((m[state(p, rows)] = (m[state(p, rows)] ?? 0) + 1), m), {});
  let at = 52;
  for (const k of ['works', 'partly', 'building', 'closed']) {
    dot(at, y, k);
    const label = `${WORD[k]} (${counts[k] ?? 0})`;
    text(at + 20, y + 8, label, { size: 23, fill: C.sub });
    at += 44 + label.length * 12.2;
  }
  const H = y + 40;
  const spoken = parts().map((p) => `${p.name}: ${WORD[state(p, rows)]}`).join('. ');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="t d" font-family="Inter, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"><title id="t">${esc(say.title)}</title><desc id="d">${esc(spoken)}.</desc><rect width="${W}" height="${H}" fill="#fff"/>${out.join('')}</svg>\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const opt = (k) => (process.argv.includes('--' + k) ? process.argv[process.argv.indexOf('--' + k) + 1] : undefined);
  const rows = readRows();
  for (const layer of ['experience', 'engines', 'protections', 'adapters']) for (const p of SYSTEM[layer]) console.log(`${layer.padEnd(12)} ${WORD[state(p, rows)].padEnd(22)} ${p.name}${p.on ? ` → ${p.on}` : ''}`);
  const words = Object.fromEntries(['title', 'sub', 'experience', 'engines', 'foundation', 'note', 'adapters'].map((k) => [k, opt(k)]).filter(([, v]) => v));
  writeFileSync(opt('out') ?? join(HERE, 'docs/system.svg'), draw(rows, words));
  const wrong = breaks();
  for (const b of wrong) console.error(b);
  process.exitCode = wrong.length ? 1 : 0;
}
