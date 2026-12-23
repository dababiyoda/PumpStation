import { A } from '../core/agreement.mjs';
import { FEED } from '../core/feed.mjs';
import { B, E, I, ID, Opt, S, T } from '../core/fields.mjs';
import { P, find } from '../core/identity.mjs';
import { DAY, HOUR, id, need } from '../core/util.mjs';

/**
 * Blocking, warnings, reports and appeals. Registered by the social module.
 *
 * A block ends contact, not obligations: nothing here is consulted by an agreement that already exists.
 * A report asks a person to look. No number of reports limits anyone by itself. The app acts alone in one
 * narrow case, a funded job that tells the worker to pay first, for a day at most, and says how to undo it.
 */
const LOOK = 48 * HOUR;
const SECOND_LOOK = 72 * HOUR;
const AUTO = 24 * HOUR;
const APPEAL = 14 * DAY;
/** Roles inside an organization that may speak and act for it with other people. */
export const VOICE = ['hire', 'sell', 'work', 'publish', 'staff'];
const ANSWERS = ['nothing', 'warn', 'hold'];

export const migrations = [
  {
    id: 'safety-001',
    sql: `
CREATE TABLE social_blocks(by TEXT NOT NULL REFERENCES principals(id), who TEXT NOT NULL REFERENCES principals(id), at INTEGER NOT NULL, PRIMARY KEY(by,who), CHECK(by<>who)) STRICT;
CREATE INDEX social_blocks_who ON social_blocks(who);
CREATE TABLE safety_cases(id TEXT PRIMARY KEY, subject TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('post','person','message','question','recommendation')), owner TEXT NOT NULL REFERENCES principals(id), source TEXT NOT NULL CHECK(source IN ('people','pattern')), patterns TEXT NOT NULL DEFAULT '[]', words TEXT NOT NULL DEFAULT '', state TEXT NOT NULL CHECK(state IN ('open','decided','appealed','final')), round INTEGER NOT NULL DEFAULT 1 CHECK(round IN (1,2)), reviewer TEXT, first_reviewer TEXT, due_at INTEGER NOT NULL, late INTEGER NOT NULL DEFAULT 0, outcome TEXT CHECK(outcome IN ('nothing','warn','hold')), why TEXT NOT NULL DEFAULT '', auto INTEGER NOT NULL DEFAULT 0, hold_from INTEGER, hold_until INTEGER, lifted_at INTEGER, lifted_by TEXT CHECK(lifted_by IN ('edited','expired','review','appeal','unanswered')), appeal TEXT, opened_at INTEGER NOT NULL, decided_at INTEGER, CHECK(hold_until IS NULL OR hold_until>hold_from)) STRICT;
CREATE INDEX safety_subject ON safety_cases(subject);
CREATE INDEX safety_state ON safety_cases(state,due_at);
CREATE INDEX safety_owner ON safety_cases(owner);
CREATE TABLE safety_reports(id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES safety_cases(id), subject TEXT NOT NULL, reporter TEXT NOT NULL REFERENCES principals(id), reason TEXT NOT NULL, note TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE(subject,reporter)) STRICT;
CREATE INDEX safety_reports_case ON safety_reports(case_id);
CREATE INDEX safety_reports_reporter ON safety_reports(reporter,at);
`,
  },
];

/* Reading text for things a person should look at ------------------------------------------------------- */

/** One comparable form, so accents, capitals, look-alike letters and invisible characters do not hide a phrase. */
const plain = (text) => text.normalize('NFKD').replace(/[\u0300-\u036f\u200b-\u200f\u2060\ufeff\u00ad]/g, '').toLowerCase().replace(/[’`]/g, "'").replace(/[ \t]+/g, ' ');
const WORDS = {
  FEE: '(?:registration|application|training|processing|onboarding|activation|sign ?-?up|background check|uniform|starter kit|membership) (?:fee|deposit|cost|payment)s?',
  CUOTA: '(?:cuota|tarifa|pago|deposito|costo) de (?:la |tu )?(?:inscripcion|registro|solicitud|capacitacion|entrenamiento|tramite|activacion|uniforme|antecedentes|membresia)',
  START: '(?:before (?:you|we|i) (?:can )?(?:start|begin|work)|to (?:apply|start|get started|be considered|(?:secure|hold|reserve) (?:the|your) (?:job|spot|place|shift)))',
  EMPEZAR: '(?:antes de (?:empezar|comenzar|trabajar)|para (?:postularte|postularse|empezar|comenzar|reservar|asegurar|apartar))',
  PAGA: '(?:pag(?:a|ue|ar)|envi(?:a|e|ar)|mand(?:a|e|ar)|deposit(?:a|e|ar)|transfier(?:a|e)|transferir)',
  APPS: '(?:zelle|venmo|cash ?app|paypal|western union|money ?gram|gift ?cards?|bitcoin|usdt|nequi|daviplata|wire transfer|tarjetas? de regalo)',
  BACK: '(?:devuelv\\w*|devolver\\w*|reembols\\w*|regres\\w*)',
  GROUP: '(?:m[ae]n|wom[ae]n|males?|females?|girls|ladies|whites|blacks|(?:white|black|brown) people|latin[oax]s?|hispanics?|asians?|arabs?|christians?|catholics?|muslims?|jews?|gays?|immigrants?|foreigners?|mexicans?|cubans?|colombians?|haitians?|venezuelans?|disabled|pregnant|(?:single )?(?:mothers|moms)|(?:madres|mamas)(?: solteras)?|hombres?|mujeres?|varones|senoritas|blancos|negros|extranjer[oa]s?|inmigrantes?|mexican[oa]s?|cuban[oa]s?|colombian[oa]s?|haitian[oa]s?|venezolan[oa]s?|cristian[oa]s?|catolic[oa]s?|musulman(?:es|as?)?|judi[oa]s?|embarazadas?|discapacitad[oa]s?)',
};
/** `{NAME}` is a word list above. `~40` is up to 40 characters inside one sentence; $40.50 does not end a sentence. */
const phrase = (s) => new RegExp(s.replace(/\{([A-Z]+)\}/g, (_, k) => WORDS[k]).replace(/~(\d+)/g, '(?:[^.!?\\n]|\\.\\d){0,$1}'), 'g');
/** Asking the person who would be paid to pay first. Nobody pays to apply here, so in a job this has no honest use. */
const PAY_FIRST = [
  '\\b(?:pay|send|transfer|deposit|bring|requires?|required|must|need)\\b~40\\b{FEE}\\b',
  '\\$ ?\\d[\\d.,]* (?:\\w+ )?{FEE}\\b',
  '\\b{FEE} (?:is|of|=|:)? ?\\$ ?\\d',
  '\\bpay (?:an?|the|your|us|me|first|\\$)~40\\b{START}',
  '\\b(?:send|transfer|deposit|wire)\\b~20(?:\\$ ?\\d|\\bmoney\\b|\\bcash\\b|\\bpayment\\b)~30\\b{START}',
  '(?<!\\bla )\\bpag(?:a|ue|ar)\\b~40\\b{EMPEZAR}\\b',
  '\\b{PAGA}\\b~40\\b{CUOTA}\\b',
  '\\b{PAGA}\\b~20(?:\\$ ?\\d|\\bdinero\\b|\\bplata\\b)~30\\b{EMPEZAR}\\b',
  '\\b{CUOTA}(?: es| de|:)? ?(?:de )?\\$ ?\\d',
].map(phrase);
const WATCH = {
  upfront: {
    en: 'It asks you to pay first. Nobody pays to take a job here, and a customer’s money is set aside by the app until the work is done.',
    es: 'Pide que pagues primero. Aquí nadie paga por tomar un trabajo, y la app aparta el dinero de quien compra hasta que el trabajo esté hecho.',
    find: [...PAY_FIRST, ...['\\b(?:pay|send|deposit|payment)\\b~30\\b(?:up ?-?front|in advance)\\b', '\\b{PAGA}\\b~30\\bpor adelantado\\b'].map(phrase)],
  },
  outside: {
    en: 'It mentions paying or talking outside the app. If you pay outside, nothing is set aside for you and nobody here can get it back.',
    es: 'Habla de pagar o conversar fuera de la app. Si pagas por fuera, no hay nada apartado para ti y aquí nadie puede recuperarlo.',
    find: ['\\b{APPS}\\b', '\\b(?:pay|paid|payment|settle|pagar?|pagamos|pago|cobrar|cobro|arregla(?:r|mos))\\b~30\\b(?:outside|off|fuera|sin usar)\\b~14\\b(?:app|site|platform|aplicacion|plataforma|pagina)\\b', '\\b(?:text|call|write|message|contact|add|escrib\\w*|contact\\w*|agreg\\w*|llam\\w*)\\b~25\\b(?:whats ?app|telegram)\\b'].map(phrase),
  },
  refund: {
    en: 'It talks about sending part of a payment back. Refunds here are made by the app, never by you sending money.',
    es: 'Habla de devolver parte de un pago. Aquí los reembolsos los hace la app, nunca enviando tú el dinero.',
    find: ['\\b(?:over ?-?paid|over ?-?payment|(?:sent|paid|deposited) (?:you )?(?:too much|extra|more than)|(?:sent|paid|deposited)\\b~20\\bby (?:mistake|accident))\\b~60\\b(?:send|return|refund|wire|give|transfer)\\b~30\\b(?:back|difference|rest|extra|change|remainder)\\b', '\\b(?:refund|return|wire|send(?: back)?) (?:me |us )?(?:the )?(?:difference|rest(?! of)|extra (?:money|cash|amount)|overpayment|remainder)\\b', '\\b(?:de mas|por error|de sobra)\\b~60\\b{BACK}\\b', '\\b{BACK}\\b~20\\b(?:la diferencia|el resto|lo que sobr\\w*|el sobrante)\\b', '\\bdeposit (?:the|this|my) che(?:ck|que)\\b'].map(phrase),
  },
  code: {
    en: 'It asks for a sign-in code. Nobody here will ever ask you for one.',
    es: 'Pide un código para entrar. Aquí nadie te lo va a pedir nunca.',
    find: ['\\b(?:send|tell|give|share|read|text)\\b~25\\b(?:verification|security|login|sign ?-?in|6.?digit) code\\b', '\\b(?:envia\\w*|manda\\w*|di(?:me|ga\\w*)|da(?:me|nos)|comparte\\w*)\\b~25\\bcodigo de (?:verificacion|seguridad|acceso|\\d)'].map(phrase),
  },
  exclude: {
    en: 'It may leave people out because of who they are. If it does, report it and a person will look.',
    es: 'Puede dejar fuera a personas por ser quienes son. Si es así, repórtalo y una persona lo revisa.',
    find: ['\\b{GROUP}(?: (?:under|over) \\d\\d)? only\\b', '\\b(?:only|solo|solamente|unicamente|no|abstenerse|must be(?: an?)?|debe ser) {GROUP}\\b', '\\b{GROUP} need not apply\\b', '\\b(?:must be|only|solo|debe (?:ser|tener))\\b~15\\b(?:under|younger than|menor(?:es)? de|menos de) \\d\\d\\b(?! ?(?:lb|kg|pounds|min|hours|feet|ft|%|libras|kilos|horas))', '\\b(?:citizens only|solo ciudadanos|no accents?|sin acento|native speakers? only)\\b'].map(phrase),
  },
};
/** "No fee to apply" and "we pay the training fee" are the opposite of a demand on the reader. */
const DENIED = /\b(?:no|not|never|without|don't|nunca|sin|jamas) (?:[\w']+ ){0,2}$/;
const GIVER = /(?:\b(?:i|we|i'll|we'll|employer|client) (?:will |can |also |always ){0,2}|(?<!\byou )\bwill )$/;
const demands = (text, m) => !DENIED.test(text.slice(0, m.index)) && !(/^(?:pay|send|transfer|deposit)/.test(m[0]) && GIVER.test(text.slice(0, m.index)));
/** Warnings for a reader, in both languages. They inform. They never stop anyone from continuing. */
export function watch(text) {
  const t = plain(text);
  return Object.entries(WATCH)
    .filter(([key, w]) => w.find.some((re) => [...t.matchAll(re)].some((m) => key === 'exclude' || demands(t, m))))
    .map(([key, w]) => ({ key, en: w.en, es: w.es }));
}
function paysFirst(text) {
  const t = plain(text);
  return PAY_FIRST.some((re) => [...t.matchAll(re)].some((m) => demands(t, m)));
}
/** A web address or an email address, including the usual spelled-out forms. */
const LINK = /https?:|www\.|[\w.-]+@[\w-]+\.\w|\b[a-z0-9-]{2,}(?:\.|\[\.\]|\(\.\)|\s?[[(]?(?:dot|punto)[\])]?\s?)(?:com|net|org|io|co|ly|app|info|xyz|link|site|online|shop|store|biz|gg|ru|cn|tk|top|club|live|dev|page|tv|ai|mx)\b|\b[a-z0-9-]{2,}\.(?:me|to|us|es|cc)\/|\w\s\.\s?(?:com|net|org)\b/;
export const hasLink = (text) => LINK.test(plain(text));

/* Blocks ------------------------------------------------------------------------------------------------ */

/** The principal, and the people who could simply switch to it to get around a block. */
function ring(ctx, who) {
  const p = P.get(ctx.db, who);
  if (!p) return [];
  const runs = ['org', 'household', 'group'].includes(p.kind) ? ctx.db.all('SELECT person,scopes FROM members WHERE org=? AND joined_at IS NOT NULL AND ended_at IS NULL', who).filter((m) => JSON.parse(m.scopes).includes('staff')).map((m) => m.person) : [];
  return [...new Set([who, ...runs, ...(p.sponsor ? ring(ctx, p.sponsor) : []), ...(who === ctx.actor && ctx.person ? [ctx.person] : [])])];
}
export const blocked = (ctx, a, b) => ring(ctx, a).some((x) => ring(ctx, b).some((y) => ctx.db.get('SELECT 1 FROM social_blocks WHERE (by=? AND who=?) OR (by=? AND who=?)', x, y, y, x)));
/** One answer for "they blocked you" and "they only take messages from people they know", so neither can be told apart. */
export const notTaking = (ctx) => ctx.fail('NOT_TAKING', 'This person is not taking new contact right now.', 'Esta persona no acepta contacto nuevo en este momento.', { status: 403 });
const apart = (ctx, a, b) => blocked(ctx, a, b) && notTaking(ctx);

/** Everyone on the other side of a block, read once per request because a feed page asks about every row. */
const lists = new WeakMap();
function walls(ctx) {
  if (!lists.has(ctx)) {
    const map = new Map();
    for (const me of ctx.actor ? ring(ctx, ctx.actor) : []) {
      for (const r of ctx.db.all('SELECT by FROM social_blocks WHERE who=?', me)) map.set(r.by, 'unlisted');
      for (const r of ctx.db.all('SELECT who FROM social_blocks WHERE by=?', me)) map.set(r.who, 'blocked');
    }
    lists.set(ctx, map);
  }
  return lists.get(ctx);
}
/** Agreements that go on regardless of a block. */
export const liveDeals = (db, a, b) =>
  db.all("SELECT g.id,g.state FROM agreements g JOIN parties x ON x.agreement=g.id AND x.who=? JOIN parties y ON y.agreement=g.id AND y.who=? WHERE g.state<>'closed' ORDER BY g.created_at", a, b);

export function block(ctx, who) {
  const { db, actor } = ctx;
  db.run('INSERT INTO social_blocks VALUES(?,?,?) ON CONFLICT DO NOTHING', actor, who, ctx.now);
  db.run('DELETE FROM social_follows WHERE (by=? AND who=?) OR (by=? AND who=?)', actor, who, who, actor);
  // An application is a standing request for contact. A later draw or choice must not turn it into a deal.
  db.run("UPDATE applications SET state='passed' WHERE state IN ('waiting','standby') AND ((who=? AND offer IN (SELECT id FROM offers WHERE by=?)) OR (who=? AND offer IN (SELECT id FROM offers WHERE by=?)))", who, actor, actor, who);
  ctx.emit({ blocked: who });
}

/* Cases ------------------------------------------------------------------------------------------------- */

const getCase = (db, ref) => db.get('SELECT * FROM safety_cases WHERE id=?', ref);
const caseFor = (ctx, ref) => getCase(ctx.db, ref) ?? ctx.fail('NOT_FOUND', 'That review was not found.', 'No se encontró esa revisión.', { status: 404 });
const set = (ctx, c, patch) => {
  const keys = Object.keys(patch);
  ctx.db.run(`UPDATE safety_cases SET ${keys.map((k) => k + '=?').join(',')} WHERE id=?`, ...keys.map((k) => patch[k]), c.id);
  Object.assign(c, patch);
};
const reviewers = (db) => db.all("SELECT person FROM roles WHERE role='reviewer' AND revoked_at IS NULL").map((r) => r.person);
/** The hold in force on this exact thing, or on the account that posted it. */
export const holdOn = (ctx, subject, owner = subject) => ctx.db.get('SELECT * FROM safety_cases WHERE subject IN (?,?) AND hold_until>? AND lifted_at IS NULL ORDER BY hold_until DESC LIMIT 1', subject, owner, ctx.now) ?? null;
const postHeld = (ctx, row) => holdOn(ctx, row.ref, row.by);
const NAMES = { post: ['post', 'publicación'], person: ['account', 'cuenta'], message: ['message', 'mensaje'], question: ['question', 'pregunta'], recommendation: ['recommendation', 'recomendación'] };
const tellOwner = (ctx, c, en, es) => P.humans(ctx.db, c.owner).forEach((h) => ctx.notify(h, c.id, 'safety', en, es));

/** What is being reported, who answers for it, and the words as they stood. Private messages keep no copy. */
function locate(ctx, subject) {
  const { db } = ctx;
  const gone = () => ctx.fail('NOT_FOUND', 'That is no longer here.', 'Eso ya no está aquí.', { status: 404 });
  if (subject.startsWith('ms_')) {
    const m = db.get('SELECT m.*,t.a,t.b FROM dm_messages m JOIN dm_threads t ON t.id=m.thread WHERE m.id=?', subject);
    return m && [m.a, m.b].includes(ctx.actor) ? { kind: 'message', owner: m.by, words: '' } : gone();
  }
  if (subject.startsWith('qu_')) {
    const q = db.get('SELECT * FROM post_questions WHERE id=? AND removed_at IS NULL', subject);
    return q ? { kind: 'question', owner: q.by, words: q.text } : gone();
  }
  if (subject.startsWith('rc_')) {
    const r = db.get('SELECT * FROM recommendations WHERE id=? AND removed_at IS NULL', subject);
    return r ? { kind: 'recommendation', owner: r.by, words: r.text } : gone();
  }
  const row = FEED.get(db, subject);
  if (row) return { kind: 'post', owner: row.by, words: `${row.title}\n${row.body}` };
  const p = P.get(db, subject);
  return p && !p.closed_at ? { kind: 'person', owner: p.id, words: `${p.name}\n${p.about}` } : gone();
}
/** Open cases take new reports. So does a limit still in force. Anything else already ended. */
const current = (ctx, subject) => ctx.db.get("SELECT * FROM safety_cases WHERE subject=? AND (state IN ('open','appealed') OR (hold_until>? AND lifted_at IS NULL)) ORDER BY opened_at DESC LIMIT 1", subject, ctx.now);
function openCase(ctx, subject, s, { source, patterns = [] }) {
  const c = { id: id('sf'), due_at: ctx.now + LOOK };
  ctx.db.run("INSERT INTO safety_cases(id,subject,kind,owner,source,patterns,words,state,due_at,opened_at) VALUES(?,?,?,?,?,?,?,'open',?,?)", c.id, subject, s.kind, s.owner, source, JSON.stringify(patterns), s.words, c.due_at, ctx.now);
  ctx.timer(c.id, 'safety.due', c.due_at);
  ctx.touch(...reviewers(ctx.db));
  return getCase(ctx.db, c.id);
}
const affected = (ctx, c) => (c.kind === 'post' ? [c.subject] : c.kind === 'person' ? ctx.db.all("SELECT ref FROM feed WHERE by=? AND state='open'", c.subject).map((r) => r.ref) : []);
function hold(ctx, c, until, auto = 0) {
  set(ctx, c, { hold_from: ctx.now, hold_until: until, auto, lifted_at: null, lifted_by: null });
  ctx.timer(c.id, 'safety.lift', until);
  for (const ref of affected(ctx, c)) ctx.hook('post.limited', ref);
  ctx.touch('*');
}
function lift(ctx, c, by) {
  if (!c.hold_until || c.lifted_at) return;
  set(ctx, c, { lifted_at: ctx.now, lifted_by: by });
  ctx.untimer(c.id, 'safety.lift');
  for (const ref of affected(ctx, c)) if (!postHeld(ctx, FEED.get(ctx.db, ref))) ctx.hook('post.released', ref);
  const [en, es] = NAMES[c.kind];
  tellOwner(ctx, c, `Your ${en} is showing again.`, `Tu ${es} se muestra otra vez.`);
  ctx.touch('*');
}
/** Someone deciding must be a stranger to the person affected and to everyone who reported them. */
function conflict(ctx, c) {
  const { db, person: me } = ctx;
  const reporters = db.all('SELECT reporter FROM safety_reports WHERE case_id=?', c.id).map((r) => r.reporter);
  if (P.humans(db, c.owner).includes(me) || reporters.includes(me)) return 'party';
  if (c.first_reviewer === me) return 'already decided it';
  for (const p of [...P.humans(db, c.owner), ...reporters]) {
    if (db.get('SELECT 1 FROM members x JOIN members y ON x.org=y.org WHERE x.person=? AND y.person=?', p, me)) return 'shared organization';
    if (db.get('SELECT 1 FROM parties x JOIN parties y ON x.agreement=y.agreement WHERE x.who=? AND y.who=? LIMIT 1', p, me)) return 'past dealings';
    if (blocked(ctx, p, me)) return 'blocked';
  }
  return null;
}
/** Read a post again whenever its words change. Every flagged public post reaches a person; only one kind waits hidden. */
function scan(ctx, row) {
  const text = [row.title, row.body, ...Object.values(JSON.parse(row.other ?? '{}'))].filter((x) => typeof x === 'string').join('\n');
  const found = watch(text).map((w) => w.key);
  const waiting = holdOn(ctx, row.ref);
  if (waiting?.auto && waiting.state === 'open' && !paysFirst(text)) lift(ctx, waiting, 'edited');
  // A person already read these exact words and found nothing wrong. Changing the pay does not reopen that.
  if (!found.length || ctx.db.get("SELECT 1 FROM safety_cases WHERE subject=? AND outcome='nothing' AND words=?", row.ref, text)) return;
  const c = current(ctx, row.ref) ?? openCase(ctx, row.ref, { kind: 'post', owner: row.by, words: text }, { source: 'pattern', patterns: found });
  set(ctx, c, { patterns: JSON.stringify([...new Set([...JSON.parse(c.patterns), ...found])]), words: text });
  if (row.funded && paysFirst(text) && !holdOn(ctx, row.ref) && c.state === 'open' && c.lifted_by !== 'expired') {
    hold(ctx, c, ctx.now + AUTO, 1);
    tellOwner(ctx, c, `“${row.title}” is waiting for a person to look at it, because it asks the worker to pay first. Take that out and it shows at once. If nobody looks within 24 hours, it shows anyway.`, `«${row.title}» espera a que una persona la revise, porque pide que quien trabaja pague primero. Quítalo y se muestra de inmediato. Si nadie la revisa en 24 horas, se muestra igual.`);
  }
}
const GATES = {
  'org.invite': (ctx, f) => apart(ctx, ctx.actor, find(ctx, f.who).id),
  'recovery.contact': (ctx, f) => !f.remove && apart(ctx, ctx.person, find(ctx, f.who).id),
  /** Terms sent before a block are not a way back in. Declining still works, and returns anything set aside. */
  'agreement.accept'(ctx, f) {
    const a = A.get(ctx.db, f.agreement);
    if (a?.state === 'proposed' && A.parties(ctx.db, a).some((p) => p.who !== ctx.actor && p.role !== 'watcher' && blocked(ctx, ctx.actor, p.who))) ctx.fail('CLOSED', 'This deal can no longer be accepted. Nothing was agreed and nothing was charged.', 'Este trato ya no se puede aceptar. No se acordó ni se cobró nada.');
  },
  'work.claim'(ctx, f) {
    checkPost(ctx, f.offer);
    const row = FEED.get(ctx.db, f.offer);
    for (const c of f.crew ?? []) if (row && c.who !== ctx.actor && (blocked(ctx, ctx.actor, c.who) || blocked(ctx, c.who, row.by))) ctx.fail('NOT_TAKING', 'Someone in that crew cannot join this one. Nothing was agreed.', 'Alguien de esa cuadrilla no puede unirse. No se acordó nada.', { status: 403 });
  },
  'work.apply': (ctx, f) => checkPost(ctx, f.offer),
  'work.post': (ctx) => checkAccount(ctx),
};
function checkPost(ctx, ref) {
  const row = FEED.get(ctx.db, ref);
  if (row && postHeld(ctx, row)) ctx.fail('HELD', 'A person is checking this post, so nobody can take it right now. Nothing was agreed.', 'Una persona está revisando esta publicación, así que nadie puede tomarla ahora. No se acordó nada.');
}
/** While an account is limited it cannot start anything new. Everything already agreed goes on. */
export function checkAccount(ctx) {
  const c = holdOn(ctx, ctx.actor, ctx.person);
  if (c?.kind === 'person') ctx.fail('LIMITED', `A person limited this account for now: ${c.why} Your deals and money are not affected. You can ask someone else to look again.`, `Una persona limitó esta cuenta por ahora: ${c.why} Tus tratos y tu dinero no se afectan. Puedes pedir que lo revise otra persona.`, { status: 403 });
}

const CASE = { case: ID };
export const commands = {
  'person.block': {
    scope: 'exit',
    safe: true,
    org: VOICE,
    fields: { who: S(3, 64) },
    run(ctx, f) {
      const p = find(ctx, f.who);
      need(p.id !== ctx.actor && p.id !== ctx.person, 'SAME_PARTY', 'You cannot block yourself.', 'No puedes bloquearte a ti.', { status: 400 });
      block(ctx, p.id);
      return { who: p.id, deals: liveDeals(ctx.db, ctx.actor, p.id) };
    },
  },
  'person.unblock': {
    scope: 'exit',
    safe: true,
    org: VOICE,
    fields: { who: S(3, 64) },
    run(ctx, f) {
      const p = find(ctx, f.who);
      ctx.db.run('DELETE FROM social_blocks WHERE by=? AND who=?', ctx.actor, p.id);
      return { who: p.id };
    },
  },
  /** Asks a person to look. It limits nobody by itself, however many people send one. */
  'safety.report': {
    scope: 'exit',
    safe: true,
    org: VOICE,
    fields: { subject: S(3, 64), reason: E('scam', 'pay-first', 'outside', 'unsafe', 'exclude', 'harassment', 'fake', 'spam', 'other'), note: Opt(T(0, 1000), ''), block: Opt(B, false) },
    run(ctx, f) {
      const { db, person } = ctx;
      const s = locate(ctx, f.subject);
      need(!P.humans(db, s.owner).includes(person), 'SAME_PARTY', 'This is yours. You can change it or take it down.', 'Esto es tuyo. Puedes cambiarlo o retirarlo.', { status: 400 });
      if (f.block && s.owner !== ctx.actor) block(ctx, s.owner);
      const prior = db.get('SELECT case_id FROM safety_reports WHERE subject=? AND reporter=?', f.subject, person);
      if (prior) return { case: prior.case_id, again: true, lookBefore: getCase(db, prior.case_id).due_at };
      need(db.val('SELECT COUNT(*) FROM safety_reports WHERE reporter=? AND at>?', person, ctx.now - DAY) < 20, 'LIMIT', 'You have sent 20 reports today. Block anyone who bothers you, and report again tomorrow.', 'Ya enviaste 20 reportes hoy. Bloquea a quien te moleste y vuelve a reportar mañana.', { status: 429 });
      const c = current(ctx, f.subject) ?? openCase(ctx, f.subject, s, { source: 'people' });
      db.run('INSERT INTO safety_reports VALUES(?,?,?,?,?,?,?)', id('sr'), c.id, f.subject, person, f.reason, f.note, ctx.now);
      ctx.touch(...reviewers(db));
      ctx.emit({ case: c.id });
      return { case: c.id, again: false, lookBefore: c.due_at };
    },
  },
  /** Opening a case is recorded for the person it is about. A private message is readable only from here on. */
  'safety.take': {
    who: 'reviewer',
    scope: 'work',
    safe: true,
    fields: CASE,
    run(ctx, f) {
      ctx.settleDue(f.case);
      const c = caseFor(ctx, f.case);
      need(['open', 'appealed'].includes(c.state), 'STATE', 'That case is already closed.', 'Ese caso ya se cerró.');
      need(!c.reviewer || c.reviewer === ctx.person, 'TAKEN', 'Another reviewer already has this case.', 'Otra persona ya tiene este caso.');
      const why = conflict(ctx, c);
      need(!why, 'CONFLICT', `You cannot look at this one: ${why}.`, 'No puedes revisar este caso: tienes relación con alguna de las personas o ya lo revisaste.', { status: 403 });
      set(ctx, c, { reviewer: ctx.person });
      for (const h of P.humans(ctx.db, c.owner)) ctx.db.run('INSERT INTO access_log(subject,reader,what,ref,at) VALUES(?,?,?,?,?)', h, ctx.person, `reported ${c.kind}`, c.id, ctx.now);
      ctx.touch(...reviewers(ctx.db));
      ctx.emit({ case: c.id });
      return { case: c.id, decideBefore: c.due_at };
    },
  },
  'safety.pass': {
    who: 'reviewer',
    scope: 'exit',
    safe: true,
    fields: CASE,
    run(ctx, f) {
      const c = caseFor(ctx, f.case);
      need(c.reviewer === ctx.person && c.state !== 'final', 'NOT_FOUND', 'You do not have that case.', 'No tienes ese caso.', { status: 404 });
      set(ctx, c, { reviewer: null });
      ctx.touch(...reviewers(ctx.db));
      return { case: c.id };
    },
  },
  'safety.decide': {
    who: 'reviewer',
    scope: 'work',
    safe: true,
    fields: { ...CASE, outcome: E(...ANSWERS), why: T(15, 600), days: Opt(I(1, 30), 7) },
    run(ctx, f) {
      ctx.settleDue(f.case);
      const c = caseFor(ctx, f.case);
      need(c.reviewer === ctx.person && ['open', 'appealed'].includes(c.state), 'NOT_ALLOWED', 'You do not have this case right now.', 'No tienes este caso en este momento.', { status: 403 });
      need(!conflict(ctx, c), 'CONFLICT', 'You now have a connection to someone in this case. Pass it on.', 'Ahora tienes relación con alguien de este caso. Pásalo.', { status: 403 });
      const second = c.state === 'appealed';
      need(!second || ANSWERS.indexOf(f.outcome) <= ANSWERS.indexOf(c.outcome), 'INPUT', 'Asking again can never make the answer worse.', 'Volver a pedirlo nunca puede empeorar la respuesta.', { status: 400 });
      const wasHeld = !!c.hold_until && !c.lifted_at;
      ctx.untimer(c.id, 'safety.due');
      if (f.outcome !== 'hold') lift(ctx, c, second ? 'appeal' : 'review');
      else if (!second) hold(ctx, c, ctx.now + f.days * DAY);
      set(ctx, c, { state: second ? 'final' : 'decided', outcome: f.outcome, why: f.why, decided_at: ctx.now, reviewer: null, first_reviewer: c.first_reviewer ?? ctx.person });
      const [en, es] = NAMES[c.kind];
      const next = second ? ['This is the final answer here.', 'Esta es la respuesta definitiva aquí.'] : ['You have 14 days to ask someone else to look again.', 'Tienes 14 días para pedir que lo revise otra persona.'];
      if (f.outcome === 'hold') tellOwner(ctx, c, `Your ${en} is limited for now. Reason: ${f.why} ${next[0]}`, `Se limitó tu ${es} por ahora. Motivo: ${f.why} ${next[1]}`);
      if (f.outcome === 'warn') tellOwner(ctx, c, `A person looked at your ${en}. Nothing was limited, but: ${f.why} ${next[0]}`, `Una persona revisó tu ${es}. No se limitó nada, pero: ${f.why} ${next[1]}`);
      if (f.outcome === 'nothing' && (second || wasHeld)) tellOwner(ctx, c, `A person looked at your ${en} and found nothing to limit.`, `Una persona revisó tu ${es} y no encontró nada que limitar.`);
      for (const r of ctx.db.all('SELECT reporter FROM safety_reports WHERE case_id=?', c.id))
        ctx.notify(r.reporter, c.id, 'safety', f.outcome === 'nothing' ? 'A person looked at what you reported and found nothing to limit. You can still block them.' : 'A person looked at what you reported and acted on it.', f.outcome === 'nothing' ? 'Una persona revisó lo que reportaste y no encontró nada que limitar. Aún puedes bloquear.' : 'Una persona revisó lo que reportaste y tomó medidas.');
      ctx.emit({ case: c.id, outcome: f.outcome });
      return { case: c.id, outcome: f.outcome, until: f.outcome === 'hold' ? c.hold_until : null };
    },
  },
  /** One appeal, to someone who has not seen it. If nobody else looks in time, the limit ends by itself. */
  'safety.appeal': {
    scope: 'exit',
    safe: true,
    org: VOICE,
    fields: { ...CASE, note: T(10, 1000) },
    run(ctx, f) {
      ctx.settleDue(f.case);
      const c = caseFor(ctx, f.case);
      need(c.owner === ctx.actor || P.humans(ctx.db, c.owner).includes(ctx.person), 'NOT_FOUND', 'That review was not found.', 'No se encontró esa revisión.', { status: 404 });
      need(c.state === 'decided' && c.outcome !== 'nothing', 'STATE', 'There is nothing to ask again here.', 'Aquí no hay nada que volver a pedir.');
      need(ctx.now < c.decided_at + APPEAL, 'LATE', 'The 14 days to ask again have passed.', 'Ya pasaron los 14 días para volver a pedirlo.');
      set(ctx, c, { state: 'appealed', round: 2, appeal: f.note, due_at: ctx.now + SECOND_LOOK });
      ctx.timer(c.id, 'safety.due', c.due_at);
      ctx.touch(...reviewers(ctx.db));
      ctx.emit({ case: c.id });
      return { case: c.id, answerBefore: c.due_at };
    },
  },
};

export const timers = {
  'safety.lift'(ctx, ref) {
    const c = getCase(ctx.db, ref);
    if (c) lift(ctx, c, 'expired');
  },
  'safety.due'(ctx, ref) {
    const c = getCase(ctx.db, ref);
    if (c?.state === 'appealed') {
      lift(ctx, c, 'unanswered');
      set(ctx, c, { state: 'final', reviewer: null });
      return tellOwner(ctx, c, 'Nobody else looked at your request within 72 hours, so it was settled in your favor.', 'Nadie más revisó tu solicitud en 72 horas, así que se resolvió a tu favor.');
    }
    if (c?.state !== 'open') return;
    set(ctx, c, { reviewer: null, late: c.late + 1, due_at: ctx.now + LOOK });
    ctx.timer(ref, 'safety.due', c.due_at);
    ctx.touch(...reviewers(ctx.db));
    for (const o of ctx.db.all("SELECT person FROM roles WHERE role='operator' AND revoked_at IS NULL")) ctx.notify(o.person, ref, 'ops', `A safety report has waited ${c.late * 2} days. Find a reviewer.`, `Un reporte de seguridad ha esperado ${c.late * 2} días. Busca a alguien que lo revise.`);
  },
};

export const hooks = {
  'contact.blocked': blocked,
  /** People you blocked are named as such. Everything else is only "not listed", which says nothing about why. */
  'feed.hide'(ctx, row) {
    const map = walls(ctx);
    if (map.size) for (const x of ring(ctx, row.by)) if (map.has(x)) return map.get(x);
    return row.by !== ctx.actor && postHeld(ctx, row) ? 'unlisted' : null;
  },
  'feed.published': scan,
  'feed.changed': (ctx, ref, patch) => (patch.body !== undefined || patch.title !== undefined || patch.other !== undefined) && scan(ctx, FEED.get(ctx.db, ref)),
  'post.held': (ctx, ref) => !!postHeld(ctx, FEED.get(ctx.db, ref)),
  'me.export': (ctx, person) => ({
    blocked: ctx.db.all('SELECT who,at FROM social_blocks WHERE by=?', person),
    reportsSent: ctx.db.all('SELECT subject,reason,note,at FROM safety_reports WHERE reporter=?', person),
    reviewsAboutYou: ctx.db.all("SELECT id,subject,kind,state,outcome,why,hold_until,lifted_at,appeal,opened_at,decided_at FROM safety_cases WHERE owner=? AND (outcome IN ('warn','hold') OR auto=1)", person),
  }),
};
export const gate = (ctx, spec, env) => GATES[env.name]?.(ctx, env.input);

/** What a reviewer needs to weigh reports: how many separate people, how new they are, and who ever dealt with this person. */
function weight(db, c) {
  const list = db.all('SELECT r.reporter,r.reason,r.note,r.at,p.created_at FROM safety_reports r JOIN principals p ON p.id=r.reporter WHERE r.case_id=? ORDER BY r.at', c.id);
  const reasons = {};
  for (const r of list) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
  return {
    reports: list.length,
    reasons,
    newAccounts: list.filter((r) => r.at - r.created_at < 7 * DAY).length,
    dealtWithThem: list.filter((r) => db.get('SELECT 1 FROM parties x JOIN parties y ON x.agreement=y.agreement WHERE x.who=? AND y.who=? LIMIT 1', r.reporter, c.owner)).length,
    notes: list.filter((r) => r.note).map((r) => ({ reason: r.reason, note: r.note, at: r.at })),
  };
}
export const views = {
  'safety.queue': {
    who: 'reviewer',
    run: (ctx) => ({
      now: ctx.now,
      list: ctx.db.all("SELECT * FROM safety_cases WHERE state IN ('open','appealed') ORDER BY due_at LIMIT 100").map((c) => ({
        id: c.id,
        kind: c.kind,
        source: c.source,
        patterns: JSON.parse(c.patterns),
        round: c.round,
        dueAt: c.due_at,
        late: c.late,
        mine: c.reviewer === ctx.person,
        taken: !!c.reviewer,
        held: !!c.hold_until && !c.lifted_at,
        conflict: c.reviewer === ctx.person ? null : conflict(ctx, c),
        before: ctx.db.val("SELECT COUNT(*) FROM safety_cases WHERE owner=? AND id<>? AND outcome IN ('warn','hold')", c.owner, c.id),
        ...weight(ctx.db, c),
      })),
    }),
  },
  'safety.case': {
    who: 'reviewer',
    fields: CASE,
    run(ctx, f) {
      const c = caseFor(ctx, f.case);
      need(c.reviewer === ctx.person && ['open', 'appealed'].includes(c.state), 'NOT_ALLOWED', 'Take the case to read it.', 'Toma el caso para leerlo.', { status: 403 });
      const m = c.kind === 'message' && ctx.db.get('SELECT * FROM dm_messages WHERE id=?', c.subject);
      return {
        now: ctx.now,
        id: c.id,
        kind: c.kind,
        subject: c.subject,
        round: c.round,
        dueAt: c.due_at,
        owner: P.card(ctx.db, c.owner),
        words: c.words,
        patterns: watch(m ? m.text : c.words),
        context: m ? ctx.db.all("SELECT id,by,text,at FROM dm_messages WHERE thread=? AND seq<=? AND kind='text' ORDER BY seq DESC LIMIT 6", m.thread, m.seq).reverse().map((x) => ({ id: x.id, mine: x.by === c.owner, text: x.text, at: x.at })) : [],
        firstAnswer: c.round === 2 ? { outcome: c.outcome, why: c.why } : null,
        appeal: c.appeal,
        ...weight(ctx.db, c),
      };
    },
  },
  /** Both sides of the process for one person: what happened to their things, and what became of their reports. */
  'safety.mine': {
    run(ctx) {
      const about = ctx.db.all("SELECT * FROM safety_cases WHERE owner IN (?,?) AND (outcome IN ('warn','hold') OR auto=1) ORDER BY opened_at DESC LIMIT 50", ctx.actor, ctx.person);
      const made = ctx.db.all('SELECT r.subject,r.reason,r.at,c.kind,c.state,c.outcome,c.due_at FROM safety_reports r JOIN safety_cases c ON c.id=r.case_id WHERE r.reporter=? ORDER BY r.at DESC LIMIT 50', ctx.person);
      return {
        now: ctx.now,
        about: about.map((c) => ({ id: c.id, subject: c.subject, kind: c.kind, title: c.words.split('\n')[0].slice(0, 80), state: c.state, outcome: c.outcome, why: c.why, auto: !!c.auto && !c.outcome, held: c.hold_until > ctx.now && !c.lifted_at, until: c.hold_until, liftedBy: c.lifted_by, dueAt: c.due_at, appealBefore: c.state === 'decided' && c.outcome !== 'nothing' ? c.decided_at + APPEAL : null })),
        made: made.map((r) => ({ subject: r.subject, kind: r.kind, reason: r.reason, at: r.at, done: r.state !== 'open', acted: ['warn', 'hold'].includes(r.outcome), dueAt: r.due_at })),
      };
    },
  },
  blocked: {
    run: (ctx) => ({ list: ctx.db.all('SELECT who,at FROM social_blocks WHERE by=? ORDER BY at DESC', ctx.actor).map((r) => ({ at: r.at, card: P.card(ctx.db, r.who) })) }),
  },
};

export const audits = [
  (db) => [
    ...db.all("SELECT id FROM safety_cases WHERE auto=1 AND outcome IS NULL AND hold_until-hold_from>?", AUTO).map((r) => ({ check: 'automatic-limit-too-long', ...r })),
    ...db.all('SELECT id FROM safety_cases WHERE hold_until-hold_from>?', 30 * DAY).map((r) => ({ check: 'limit-too-long', ...r })),
    ...db.all('SELECT id FROM safety_cases WHERE hold_until IS NOT NULL AND auto=0 AND decided_at IS NULL').map((r) => ({ check: 'limit-without-a-person', ...r })),
    ...db.all("SELECT id FROM safety_cases WHERE state IN ('decided','final') AND outcome IS NOT NULL AND why=''").map((r) => ({ check: 'decision-without-reason', ...r })),
    ...db.all("SELECT c.id FROM safety_cases c JOIN safety_reports r ON r.case_id=c.id WHERE c.first_reviewer=r.reporter OR c.first_reviewer=c.owner").map((r) => ({ check: 'reviewer-was-involved', ...r })),
    ...db.all("SELECT id FROM safety_cases WHERE state IN ('open','appealed') AND id NOT IN (SELECT ref FROM timers WHERE kind='safety.due')").map((r) => ({ check: 'case-without-deadline', ...r })),
  ],
];
