import { FEED } from '../core/feed.mjs';
import { B, E, I, ID, Opt, S, T } from '../core/fields.mjs';
import { P, find } from '../core/identity.mjs';
import { DAY, HOUR, id, need } from '../core/util.mjs';
import * as safety from './safety.mjs';
import { VOICE, blocked, checkAccount, hasLink, holdOn, liveDeals, notTaking, watch } from './safety.mjs';

/**
 * People, conversations, questions and recommendations. Other modules post a card into a private
 * conversation rather than inventing their own messaging: a deal, a game challenge, a payment request, a pass.
 *
 * Four kinds of words stay in four places: public questions on a post, private messages, promotional posts in
 * the feed, and statements inside a dispute. A message is only a message. It never changes a deal.
 */
const FIRST_LENGTH = 400;
const NEW_PEOPLE_PER_DAY = 5;
const QUESTIONS_PER_DAY = 20;
const migrations = [
  {
    id: 'social-001',
    sql: `
CREATE TABLE social_follows(by TEXT NOT NULL REFERENCES principals(id), who TEXT NOT NULL REFERENCES principals(id), at INTEGER NOT NULL, PRIMARY KEY(by,who), CHECK(by<>who)) STRICT;
CREATE TABLE social_saves(who TEXT NOT NULL REFERENCES principals(id), ref TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(who,ref)) STRICT;
CREATE TABLE social_settings(who TEXT PRIMARY KEY REFERENCES principals(id), writes TEXT NOT NULL CHECK(writes IN ('anyone','known'))) STRICT;
CREATE TABLE dm_threads(id TEXT PRIMARY KEY, a TEXT NOT NULL REFERENCES principals(id), b TEXT NOT NULL REFERENCES principals(id), state TEXT NOT NULL CHECK(state IN ('request','open','ignored')), asked_by TEXT NOT NULL, person TEXT NOT NULL, cold INTEGER NOT NULL, last INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, UNIQUE(a,b), CHECK(a<b)) STRICT;
CREATE INDEX dm_threads_b ON dm_threads(b);
CREATE INDEX dm_threads_cold ON dm_threads(person,cold,at);
CREATE TABLE dm_messages(seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, thread TEXT NOT NULL REFERENCES dm_threads(id), by TEXT NOT NULL, person TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('text','card')), text TEXT NOT NULL, es TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', card TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL) STRICT;
CREATE INDEX dm_messages_thread ON dm_messages(thread,seq);
CREATE UNIQUE INDEX dm_messages_card ON dm_messages(thread,by,card,about) WHERE kind='card';
CREATE TABLE dm_seen(thread TEXT NOT NULL REFERENCES dm_threads(id), person TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY(thread,person)) STRICT;
CREATE TABLE post_questions(id TEXT PRIMARY KEY, ref TEXT NOT NULL, by TEXT NOT NULL REFERENCES principals(id), person TEXT NOT NULL REFERENCES principals(id), text TEXT NOT NULL, lang TEXT NOT NULL, at INTEGER NOT NULL, answer TEXT, answered_at INTEGER, removed_at INTEGER) STRICT;
CREATE INDEX post_questions_ref ON post_questions(ref);
CREATE INDEX post_questions_by ON post_questions(by,at);
CREATE TABLE recommendations(id TEXT PRIMARY KEY, agreement TEXT NOT NULL REFERENCES agreements(id), by TEXT NOT NULL REFERENCES principals(id), about TEXT NOT NULL REFERENCES principals(id), text TEXT NOT NULL, lang TEXT NOT NULL, at INTEGER NOT NULL, edited_at INTEGER, reply TEXT, replied_at INTEGER, removed_at INTEGER, UNIQUE(agreement,by), CHECK(by<>about)) STRICT;
CREATE INDEX recommendations_about ON recommendations(about);
`,
  },
];

/* Conversations ----------------------------------------------------------------------------------------- */

const pair = (x, y) => (x < y ? [x, y] : [y, x]);
const threadOf = (db, x, y) => db.get('SELECT * FROM dm_threads WHERE a=? AND b=?', ...pair(x, y));
const nameOf = (ctx, who) => P.card(ctx.db, who).name;
const SPANISH = /[ñ¿¡]|\b(?:el|la|los|las|que|para|con|una?|por|está|estoy|hola|gracias|sí|del|mi|tu|muy|cuando|dónde|puedes?|tienes?)\b/gi;
const ENGLISH = /\b(?:the|and|is|are|you|your|for|with|this|that|to|of|it|hi|hello|thanks|yes|can|do|have|when|where|my|was|on)\b/gi;
/** The language the words are in, so they are read aloud properly. When the words do not say, the writer's own. */
function langOf(ctx, text) {
  const [es, en] = [SPANISH, ENGLISH].map((re) => text.match(re)?.length ?? 0);
  return es === en ? ((ctx.person && P.get(ctx.db, ctx.person)?.lang) || 'en') : es > en ? 'es' : 'en';
}
/** Everyone who reads for this side: the person, or the members an organization lets speak for it. */
function readers(db, who) {
  if (P.get(db, who)?.kind === 'person') return [who];
  return P.humans(db, who).filter((h) => {
    const m = db.get('SELECT scopes FROM members WHERE org=? AND person=? AND ended_at IS NULL', who, h);
    return !m || JSON.parse(m.scopes).some((s) => VOICE.includes(s));
  });
}
/** You already have a reason to talk: a deal, an application to their post, or they follow you. */
const known = (db, me, other) =>
  !!(
    db.get("SELECT 1 FROM agreements g JOIN parties x ON x.agreement=g.id AND x.who=? JOIN parties y ON y.agreement=g.id AND y.who=? WHERE g.state<>'proposed' AND COALESCE(g.outcome,'')<>'declined' LIMIT 1", me, other) ||
    db.get("SELECT 1 FROM applications p JOIN offers o ON o.id=p.offer WHERE o.by=? AND p.who=? AND p.state<>'withdrawn' LIMIT 1", me, other) ||
    db.get('SELECT 1 FROM social_follows WHERE by=? AND who=?', other, me)
  );
/** What this person may do toward that one right now. The page and the command read the same answer. */
function standing(ctx, other) {
  const { db, actor: me } = ctx;
  if (holdOn(ctx, me, ctx.person)) return 'limited';
  if (blocked(ctx, me, other)) return 'closed';
  const t = threadOf(db, me, other);
  if (t?.state === 'open' || known(db, me, other)) return 'open';
  if (t && t.asked_by === other) return 'open';
  if (db.get("SELECT 1 FROM social_settings WHERE who=? AND writes='known'", other)) return 'closed';
  return t ? 'wait' : 'first';
}
function openThread(ctx, from, to, { cold = false, state = cold ? 'request' : 'open' } = {}) {
  const t = threadOf(ctx.db, from, to);
  if (t) {
    if (t.state !== 'open' && (state === 'open' || t.asked_by !== from)) ctx.db.run("UPDATE dm_threads SET state='open' WHERE id=?", t.id);
    return t.id;
  }
  const n = id('th');
  ctx.db.run('INSERT INTO dm_threads(id,a,b,state,asked_by,person,cold,at) VALUES(?,?,?,?,?,?,?,?)', n, ...pair(from, to), state, from, ctx.person, cold ? 1 : 0, ctx.now);
  return n;
}
function put(ctx, thread, m) {
  const n = id('ms');
  const seq = Number(ctx.db.run('INSERT INTO dm_messages(id,thread,by,person,kind,text,es,lang,about,card,at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', n, thread, m.by, ctx.person, m.kind, m.text, m.es ?? '', langOf(ctx, m.text), m.about ?? '', m.card ?? '', ctx.now).lastInsertRowid);
  ctx.db.run('UPDATE dm_threads SET last=? WHERE id=?', seq, thread);
  ctx.touch(...readers(ctx.db, m.by));
  return n;
}
/** One waiting notice per conversation, however many messages arrive. The words themselves stay in the conversation. */
function announce(ctx, thread, from, to) {
  const t = ctx.db.get('SELECT * FROM dm_threads WHERE id=?', thread);
  if (t.state === 'ignored') return;
  for (const h of readers(ctx.db, to)) {
    if (ctx.db.get(`SELECT 1 FROM notices WHERE "to"=? AND ref=? AND read_at IS NULL`, h, thread)) ctx.touch(h);
    else if (t.state === 'request') ctx.notify(h, thread, 'message', `${nameOf(ctx, from)} would like to write to you. You decide.`, `${nameOf(ctx, from)} quiere escribirte. Tú decides.`);
    else ctx.notify(h, thread, 'message', `New message from ${nameOf(ctx, from)}.`, `Nuevo mensaje de ${nameOf(ctx, from)}.`);
  }
}
/** Someone new gets one short message, a few times a day, with no link. The rest waits for an answer. */
function approach(ctx, other, text) {
  const s = standing(ctx, other.id);
  if (s === 'limited') checkAccount(ctx);
  if (s === 'closed') notTaking(ctx);
  need(s !== 'wait', 'WAIT', 'They have your message. You can write again when they answer.', 'Ya tienen tu mensaje. Puedes volver a escribir cuando respondan.');
  if (s === 'open') return openThread(ctx, ctx.actor, other.id);
  need(!hasLink(text), 'LINK', 'A first message to someone new cannot include a link or an email address. Take it out and send again.', 'El primer mensaje a alguien nuevo no puede incluir enlaces ni correos. Quítalo y envía otra vez.', { status: 400 });
  need(text.length <= FIRST_LENGTH, 'INPUT', `Keep a first message under ${FIRST_LENGTH} characters.`, `Un primer mensaje debe tener menos de ${FIRST_LENGTH} caracteres.`, { status: 400 });
  need(ctx.db.val('SELECT COUNT(*) FROM dm_threads WHERE person=? AND cold=1 AND at>?', ctx.person, ctx.now - DAY) < NEW_PEOPLE_PER_DAY, 'LIMIT', `You can write to ${NEW_PEOPLE_PER_DAY} new people a day. People you have a deal with do not count.`, `Puedes escribir a ${NEW_PEOPLE_PER_DAY} personas nuevas por día. No cuentan las personas con quienes tienes un trato.`, { status: 429 });
  return openThread(ctx, ctx.actor, other.id, { cold: true });
}
function person(ctx, who) {
  const p = find(ctx, who);
  need(p.id !== ctx.actor, 'SAME_PARTY', 'Choose someone other than yourself.', 'Elige a alguien que no seas tú.', { status: 400 });
  need(!p.closed_at, 'NOT_FOUND', 'That account is closed.', 'Esa cuenta está cerrada.', { status: 404 });
  return p;
}
const isDeal = (ctx, about, other) => about.startsWith('ag_') && liveDeals(ctx.db, ctx.actor, other).some((d) => d.id === about);

export const SOCIAL = {
  /**
   * Put a card in the two people's conversation, creating it if they may contact each other, and notify once.
   * The same card for the same thing is never posted twice. Returns null when either one blocked the other.
   */
  card(ctx, { from, to, kind, ref, en, es }) {
    if (blocked(ctx, from, to)) return null;
    const thread = openThread(ctx, from, to, { state: known(ctx.db, from, to) ? 'open' : 'request' });
    const was = ctx.db.val("SELECT id FROM dm_messages WHERE thread=? AND by=? AND card=? AND about=? AND kind='card'", thread, from, kind, ref);
    if (was) return was;
    for (const h of readers(ctx.db, to)) ctx.notify(h, ref, kind, en, es);
    return put(ctx, thread, { by: from, kind: 'card', text: en, es, card: kind, about: ref });
  },
};

const chatCommands = {
  'chat.say': {
    scope: 'social',
    org: VOICE,
    fields: { to: S(3, 64), text: T(1, 2000), about: Opt(S(3, 64), '') },
    run(ctx, f) {
      const other = person(ctx, f.to);
      // A deal under way keeps its own line open, whoever blocked whom and whatever is under review.
      const deal = isDeal(ctx, f.about, other.id);
      if (f.about && !deal) {
        const row = FEED.get(ctx.db, f.about);
        need(row && [ctx.actor, other.id].includes(row.by), 'NOT_FOUND', 'That post or deal is not between the two of you.', 'Esa publicación o trato no es entre ustedes.', { status: 404 });
      }
      const thread = deal ? openThread(ctx, ctx.actor, other.id) : approach(ctx, other, f.text);
      const message = put(ctx, thread, { by: ctx.actor, kind: 'text', text: f.text, about: f.about });
      announce(ctx, thread, ctx.actor, other.id);
      ctx.emit({ message });
      return { message, waiting: ctx.db.val('SELECT state FROM dm_threads WHERE id=?', thread) === 'request' };
    },
  },
  /** Accept or quietly set aside someone new. They are not told which. */
  'chat.answer': {
    scope: 'social',
    org: VOICE,
    fields: { with: S(3, 64), yes: B },
    run(ctx, f) {
      const other = find(ctx, f.with);
      const t = threadOf(ctx.db, ctx.actor, other.id);
      need(t && t.state !== 'open' && t.asked_by === other.id, 'STATE', 'There is no request waiting from them.', 'No hay ninguna solicitud suya pendiente.');
      ctx.db.run('UPDATE dm_threads SET state=? WHERE id=?', f.yes ? 'open' : 'ignored', t.id);
      ctx.touch(...readers(ctx.db, ctx.actor), ...(f.yes ? readers(ctx.db, other.id) : []));
      return {};
    },
  },
  'chat.seen': {
    scope: 'social',
    org: VOICE,
    fields: { with: S(3, 64), upTo: I(1) },
    run(ctx, f) {
      const t = threadOf(ctx.db, ctx.actor, find(ctx, f.with).id);
      need(t, 'NOT_FOUND', 'There is no conversation yet.', 'Todavía no hay conversación.', { status: 404 });
      const seq = Math.min(f.upTo, t.last);
      ctx.db.run('INSERT INTO dm_seen VALUES(?,?,?) ON CONFLICT DO UPDATE SET seq=MAX(seq,excluded.seq)', t.id, ctx.person, seq);
      if (seq === t.last) ctx.db.run('UPDATE notices SET read_at=? WHERE "to"=? AND ref=? AND read_at IS NULL', ctx.now, ctx.person, t.id);
      return {};
    },
  },
  'chat.settings': {
    scope: 'social',
    org: VOICE,
    fields: { writes: E('anyone', 'known') },
    run(ctx, f) {
      ctx.db.run('INSERT INTO social_settings VALUES(?,?) ON CONFLICT DO UPDATE SET writes=excluded.writes', ctx.actor, f.writes);
      return {};
    },
  },
};

/* What someone has done --------------------------------------------------------------------------------- */

/**
 * Finished agreements as counted facts. No score, no ranking, and nothing about price: working for less cannot
 * improve anything here. Deals between a person and an organization they run are left out, because one person
 * was on both sides.
 */
function record(db, who) {
  const side = () => ({ count: 0, held: 0, people: 0, back: 0, decided: 0, proof: {}, kinds: {} });
  const out = { did: side(), paid: side() };
  const met = { did: new Map(), paid: new Map() };
  const mine = new Set(P.humans(db, who));
  const own = new Map();
  const same = (x) => (own.has(x) ? own.get(x) : own.set(x, P.humans(db, x).some((h) => mine.has(h))).get(x));
  const rows = db.all(
    "SELECT g.kind,g.outcome,g.payer,g.performer,json_extract(v.terms,'$.funding') AS funding,(SELECT type FROM evidence e WHERE e.agreement=g.id AND e.kind='proof' ORDER BY e.at DESC,e.rowid DESC LIMIT 1) AS proof FROM agreements g JOIN versions v ON v.agreement=g.id AND v.n=g.version WHERE g.state='closed' AND g.outcome IN ('paid','decided') AND EXISTS(SELECT 1 FROM parties p WHERE p.agreement=g.id AND p.who=? AND p.role IN ('payer','performer','payee'))",
    who
  );
  for (const r of rows) {
    const key = r.payer === who ? 'paid' : 'did';
    const other = r.payer === who ? r.performer : r.payer;
    if (same(other)) continue;
    const s = out[key];
    met[key].set(other, (met[key].get(other) ?? 0) + 1);
    if (r.outcome === 'decided') s.decided++;
    else {
      s.count++;
      if (r.funding === 'reserved') s.held++;
      s.proof[r.proof ?? 'none'] = (s.proof[r.proof ?? 'none'] ?? 0) + 1;
      s.kinds[r.kind] = (s.kinds[r.kind] ?? 0) + 1;
    }
  }
  for (const key of ['did', 'paid']) {
    out[key].people = met[key].size;
    out[key].back = [...met[key].values()].filter((n) => n > 1).length;
  }
  return out;
}
/** Taken down by its writer, or limited after a person looked at it. */
const SHOWN = 'removed_at IS NULL AND id NOT IN (SELECT subject FROM safety_cases WHERE hold_until>? AND lifted_at IS NULL)';
const praise = (ctx, who) =>
  ctx.db
    .all(`SELECT *,(SELECT kind FROM agreements WHERE id=agreement) AS kind FROM recommendations WHERE about=? AND ${SHOWN} ORDER BY at DESC,rowid DESC LIMIT 50`, who, ctx.now)
    .map((r) => ({ id: r.id, by: P.card(ctx.db, r.by), kind: r.kind, text: r.text, lang: r.lang, at: r.at, editedAt: r.edited_at, reply: r.reply, repliedAt: r.replied_at, mine: r.by === ctx.actor, agreement: r.by === ctx.actor ? r.agreement : null }));
const listed = (ctx, rows) => rows.map((r) => FEED.row(ctx, r)).filter((x) => !ctx.hook('feed.hide', x).some(Boolean));

const peopleCommands = {
  /** Following is private. Nobody sees who follows them, so there is no number to chase. */
  'person.follow': {
    scope: 'social',
    org: VOICE,
    fields: { who: S(3, 64), on: Opt(B, true) },
    run(ctx, f) {
      const other = f.on ? person(ctx, f.who) : find(ctx, f.who);
      if (f.on) ctx.db.run('INSERT INTO social_follows VALUES(?,?,?) ON CONFLICT DO NOTHING', ctx.actor, other.id, ctx.now);
      else ctx.db.run('DELETE FROM social_follows WHERE by=? AND who=?', ctx.actor, other.id);
      return { following: f.on };
    },
  },
  'post.save': {
    scope: 'social',
    fields: { ref: S(3, 64), on: Opt(B, true) },
    run(ctx, f) {
      if (f.on) {
        need(FEED.get(ctx.db, f.ref), 'NOT_FOUND', 'That post is gone.', 'Esa publicación ya no está.', { status: 404 });
        ctx.db.run('INSERT INTO social_saves VALUES(?,?,?) ON CONFLICT DO NOTHING', ctx.person, f.ref, ctx.now);
      } else ctx.db.run('DELETE FROM social_saves WHERE who=? AND ref=?', ctx.person, f.ref);
      return { saved: f.on };
    },
  },
  /** Send someone a post. It arrives as a card in your conversation, under the same rules as any first message. */
  'post.invite': {
    scope: 'social',
    org: VOICE,
    fields: { ref: S(3, 64), who: S(3, 64) },
    run(ctx, f) {
      const other = person(ctx, f.who);
      const row = FEED.get(ctx.db, f.ref);
      need(row?.state === 'open' && row.expires_at > ctx.now && !ctx.hook('post.held', f.ref).some(Boolean), 'CLOSED', 'This post is not open any more.', 'Esta publicación ya no está abierta.');
      need(row.by !== other.id, 'SAME_PARTY', 'They posted this one.', 'Esa persona la publicó.', { status: 400 });
      approach(ctx, other, '');
      const me = nameOf(ctx, ctx.actor);
      const message = SOCIAL.card(ctx, { from: ctx.actor, to: other.id, kind: 'invite', ref: f.ref, en: `${me} thought of you for “${row.title}”.`, es: `${me} pensó en ti para «${row.title}».` });
      return { message };
    },
  },
  /** Questions are public, so the answer helps everyone who is deciding. */
  'post.ask': {
    scope: 'social',
    org: VOICE,
    fields: { ref: S(3, 64), text: T(3, 300) },
    run(ctx, f) {
      const { db } = ctx;
      const row = FEED.get(db, f.ref);
      need(row?.state === 'open' && row.expires_at > ctx.now, 'CLOSED', 'This post is not open any more.', 'Esta publicación ya no está abierta.');
      need(row.by !== ctx.actor, 'SAME_PARTY', 'This is your own post.', 'Esta publicación es tuya.', { status: 400 });
      checkAccount(ctx);
      if (blocked(ctx, ctx.actor, row.by)) notTaking(ctx);
      need(!hasLink(f.text), 'LINK', 'Public questions cannot include links or email addresses.', 'Las preguntas públicas no pueden incluir enlaces ni correos.', { status: 400 });
      need(db.val('SELECT COUNT(*) FROM post_questions WHERE ref=? AND by=? AND answer IS NULL AND removed_at IS NULL', f.ref, ctx.actor) < 3, 'LIMIT', 'You already have three questions waiting here.', 'Ya tienes tres preguntas esperando aquí.', { status: 429 });
      need(db.val('SELECT COUNT(*) FROM post_questions WHERE person=? AND at>?', ctx.person, ctx.now - DAY) < QUESTIONS_PER_DAY, 'LIMIT', `You can ask ${QUESTIONS_PER_DAY} public questions a day.`, `Puedes hacer ${QUESTIONS_PER_DAY} preguntas públicas por día.`, { status: 429 });
      const question = id('qu');
      db.run('INSERT INTO post_questions(id,ref,by,person,text,lang,at) VALUES(?,?,?,?,?,?,?)', question, f.ref, ctx.actor, ctx.person, f.text, langOf(ctx, f.text), ctx.now);
      for (const h of readers(db, row.by)) ctx.notify(h, f.ref, 'question', `Someone asked about “${row.title}”. Your answer will be public.`, `Alguien preguntó por «${row.title}». Tu respuesta será pública.`);
      ctx.touch('*');
      ctx.emit({ question });
      return { question };
    },
  },
  'post.answer': {
    scope: 'social',
    org: VOICE,
    fields: { question: ID, text: T(1, 500) },
    run(ctx, f) {
      const q = ctx.db.get('SELECT * FROM post_questions WHERE id=? AND removed_at IS NULL', f.question);
      const row = q && FEED.get(ctx.db, q.ref);
      need(row?.by === ctx.actor, 'NOT_FOUND', 'That question is not on one of your posts.', 'Esa pregunta no está en una de tus publicaciones.', { status: 404 });
      ctx.db.run('UPDATE post_questions SET answer=?,answered_at=? WHERE id=?', f.text, ctx.now, q.id);
      for (const h of readers(ctx.db, q.by)) ctx.notify(h, q.ref, 'question', `Your question about “${row.title}” was answered.`, `Respondieron tu pregunta sobre «${row.title}».`);
      ctx.touch('*');
      return {};
    },
  },
  'post.unask': {
    scope: 'exit',
    safe: true,
    org: VOICE,
    fields: { question: ID },
    run(ctx, f) {
      const n = ctx.db.run('UPDATE post_questions SET removed_at=? WHERE id=? AND by=? AND removed_at IS NULL', ctx.now, f.question, ctx.actor).changes;
      need(n, 'NOT_FOUND', 'That question is not yours.', 'Esa pregunta no es tuya.', { status: 404 });
      ctx.touch('*');
      return {};
    },
  },
  /** Only someone who finished a deal with them, and only once for that deal. Writing again replaces the words. */
  'recommend.write': {
    scope: 'social',
    org: VOICE,
    fields: { agreement: ID, about: Opt(ID), text: T(3, 600) },
    run(ctx, f) {
      const { db, actor: me } = ctx;
      const g = db.get("SELECT * FROM agreements WHERE id=? AND EXISTS(SELECT 1 FROM parties WHERE agreement=agreements.id AND who=? AND role IN ('payer','performer','payee'))", f.agreement, me);
      need(g?.state === 'closed' && ['paid', 'decided'].includes(g.outcome), 'NOT_DONE', 'You can recommend someone after you finish a deal with them.', 'Puedes recomendar a alguien después de terminar un trato con esa persona.', { status: 403 });
      const about = f.about ?? (g.payer === me ? g.performer : g.payer);
      need(about !== me && db.get("SELECT 1 FROM parties WHERE agreement=? AND who=? AND role IN ('payer','performer','payee')", g.id, about), 'NOT_DONE', 'That person was not part of this deal.', 'Esa persona no fue parte de este trato.', { status: 403 });
      need(!P.humans(db, about).some((h) => P.humans(db, me).includes(h)), 'SAME_PARTY', 'You cannot recommend yourself or an organization you belong to.', 'No puedes recomendarte a ti ni a una organización de la que haces parte.', { status: 403 });
      if (blocked(ctx, me, about)) notTaking(ctx);
      need(!hasLink(f.text), 'LINK', 'Recommendations cannot include links.', 'Las recomendaciones no pueden incluir enlaces.', { status: 400 });
      const was = db.get('SELECT * FROM recommendations WHERE agreement=? AND by=?', g.id, me);
      need(!was || was.about === about, 'ALREADY', 'You already recommended someone from this deal.', 'Ya recomendaste a alguien de este trato.');
      need(!was?.edited_at || was.edited_at < ctx.now - HOUR, 'WAIT', 'You changed this a moment ago. You can change it again in an hour.', 'Cambiaste esto hace un momento. Puedes volver a cambiarlo en una hora.', { status: 429 });
      if (was) db.run('UPDATE recommendations SET text=?,lang=?,edited_at=?,removed_at=NULL WHERE id=?', f.text, langOf(ctx, f.text), ctx.now, was.id);
      const recommendation = was?.id ?? id('rc');
      if (!was) {
        db.run('INSERT INTO recommendations(id,agreement,by,about,text,lang,at) VALUES(?,?,?,?,?,?,?)', recommendation, g.id, me, about, f.text, langOf(ctx, f.text), ctx.now);
      }
      const [en, es] = was ? ['changed what they wrote about you', 'cambió lo que escribió sobre ti'] : ['recommended you', 'te recomendó'];
      for (const h of readers(db, about)) ctx.notify(h, g.id, 'recommendation', `${nameOf(ctx, me)} ${en}. You can reply.`, `${nameOf(ctx, me)} ${es}. Puedes responder.`);
      ctx.emit({ recommendation });
      return { recommendation, edited: !!was };
    },
  },
  'recommend.reply': {
    scope: 'social',
    org: VOICE,
    fields: { recommendation: ID, text: T(1, 400) },
    run(ctx, f) {
      const n = ctx.db.run('UPDATE recommendations SET reply=?,replied_at=? WHERE id=? AND about=? AND removed_at IS NULL', f.text, ctx.now, f.recommendation, ctx.actor).changes;
      need(n, 'NOT_FOUND', 'That recommendation is not about you.', 'Esa recomendación no es sobre ti.', { status: 404 });
      return {};
    },
  },
  'recommend.remove': {
    scope: 'exit',
    safe: true,
    org: VOICE,
    fields: { recommendation: ID },
    run(ctx, f) {
      const n = ctx.db.run('UPDATE recommendations SET removed_at=? WHERE id=? AND by=? AND removed_at IS NULL', ctx.now, f.recommendation, ctx.actor).changes;
      need(n, 'NOT_FOUND', 'You did not write that recommendation.', 'No escribiste esa recomendación.', { status: 404 });
      return {};
    },
  },
};

/* Reading ----------------------------------------------------------------------------------------------- */

/** An organization's conversations are open only to the members who may speak for it. */
function mayRead(ctx) {
  if (ctx.membership) need(ctx.membership.scopes.some((s) => VOICE.includes(s)), 'NOT_ALLOWED', 'Your role there does not include conversations.', 'Tu función allí no incluye las conversaciones.', { status: 403 });
}
const SAY = {
  limited: ['Your account is limited for now. You can still write about a deal you already have.', 'Tu cuenta está limitada por ahora. Aún puedes escribir sobre un trato que ya tienes.'],
  closed: ['This person is not taking new contact right now.', 'Esta persona no acepta contacto nuevo en este momento.'],
  wait: ['They have your message. You can write again when they answer.', 'Ya tienen tu mensaje. Puedes volver a escribir cuando respondan.'],
  first: ['This is a first message, so keep it short and leave out links. They decide if they want to answer.', 'Es un primer mensaje: que sea breve y sin enlaces. La otra persona decide si responde.'],
};
const between = (ctx, other) =>
  ctx.db
    .all("SELECT g.id,g.state,g.outcome,g.asset,g.amount,g.payer,g.due_at,g.created_at,g.closed_at,json_extract(v.terms,'$.title') AS title FROM agreements g JOIN versions v ON v.agreement=g.id AND v.n=g.version JOIN parties x ON x.agreement=g.id AND x.who=? JOIN parties y ON y.agreement=g.id AND y.who=? ORDER BY g.created_at DESC,g.rowid DESC LIMIT 20", ctx.actor, other)
    .map((g) => ({ id: g.id, state: g.state, outcome: g.outcome, asset: g.asset, amount: g.amount, title: g.title, iPay: g.payer === ctx.actor, dueAt: g.due_at, at: g.created_at }));
const views = {
  /** The same page for the person it describes and for everyone else. Only the buttons differ. */
  profile: {
    who: 'anyone',
    fields: { who: S(3, 64) },
    run(ctx, f) {
      const p = find(ctx, f.who);
      const { db } = ctx;
      const self = ctx.actor === p.id;
      const rows = db.all("SELECT * FROM feed WHERE by=? AND state='open' AND expires_at>? ORDER BY seq DESC LIMIT 20", p.id, ctx.now);
      return {
        now: ctx.now,
        card: P.card(db, p.id),
        about: p.about,
        lang: p.lang,
        since: p.created_at,
        record: record(db, p.id),
        recommendations: praise(ctx, p.id),
        posts: listed(ctx, rows).map((x) => ({ ref: x.ref, kind: x.kind, title: x.title, amount: x.amount, asset: x.asset, area: x.area, remote: x.remote })),
        you: ctx.actor ? { self, blocked: !self && !!db.get('SELECT 1 FROM social_blocks WHERE by=? AND who=?', ctx.actor, p.id), follows: !!db.get('SELECT 1 FROM social_follows WHERE by=? AND who=?', ctx.actor, p.id), standing: self ? 'self' : standing(ctx, p.id) } : null,
      };
    },
  },
  /** People you follow and people you have finished something with. */
  people: {
    run(ctx) {
      const { db, actor: me } = ctx;
      const cards = (rows) => rows.map((r) => ({ ...P.card(db, r.who), open: db.val("SELECT COUNT(*) FROM feed WHERE by=? AND state='open' AND expires_at>?", r.who, ctx.now), deals: r.n ?? 0, last: r.last ?? null })).filter((c) => !c.closed);
      return {
        following: cards(db.all('SELECT who FROM social_follows WHERE by=? ORDER BY at DESC LIMIT 200', me)),
        dealt: cards(db.all("SELECT y.who AS who,COUNT(*) AS n,(SELECT z.id FROM agreements z JOIN parties p ON p.agreement=z.id AND p.who=x.who JOIN parties q ON q.agreement=z.id AND q.who=y.who WHERE z.state='closed' AND z.outcome IN ('paid','decided') ORDER BY z.closed_at DESC LIMIT 1) AS last FROM agreements g JOIN parties x ON x.agreement=g.id AND x.who=? JOIN parties y ON y.agreement=g.id AND y.who<>? AND y.role IN ('payer','performer') WHERE g.state='closed' AND g.outcome IN ('paid','decided') GROUP BY y.who ORDER BY MAX(g.closed_at) DESC LIMIT 100", me, me)),
      };
    },
  },
  chats: {
    run(ctx) {
      mayRead(ctx);
      const { db, actor: me } = ctx;
      const rows = db.all('SELECT * FROM dm_threads WHERE (a=? OR b=?) AND last>0 ORDER BY last DESC LIMIT 200', me, me).map((t) => {
        const other = t.a === me ? t.b : t.a;
        const last = db.get('SELECT * FROM dm_messages WHERE seq=?', t.last);
        const seen = db.val('SELECT seq FROM dm_seen WHERE thread=? AND person=?', t.id, ctx.person) ?? 0;
        return {
          card: P.card(db, other),
          state: t.state,
          asked: t.asked_by === me,
          unread: db.val('SELECT COUNT(*) FROM dm_messages WHERE thread=? AND seq>? AND by<>?', t.id, seen, me),
          blocked: !!db.get('SELECT 1 FROM social_blocks WHERE by=? AND who=?', me, other),
          last: { mine: last.by === me, text: holdOn(ctx, last.id) ? '' : last.text.slice(0, 120), es: last.es.slice(0, 120), at: last.at },
        };
      });
      const theirs = (t) => t.state !== 'open' && !t.asked;
      return {
        now: ctx.now,
        writes: db.val('SELECT writes FROM social_settings WHERE who=?', me) ?? 'anyone',
        list: rows.filter((t) => !theirs(t)),
        requests: rows.filter((t) => theirs(t) && t.state === 'request'),
        setAside: rows.filter((t) => theirs(t) && t.state === 'ignored').length,
      };
    },
  },
  chat: {
    fields: { with: S(3, 64), before: Opt(I(1)) },
    run(ctx, f) {
      mayRead(ctx);
      const { db, actor: me } = ctx;
      const other = find(ctx, f.with);
      need(other.id !== me, 'SAME_PARTY', 'This is you.', 'Esta persona eres tú.', { status: 400 });
      const t = threadOf(db, me, other.id);
      const rows = t ? db.all('SELECT * FROM dm_messages WHERE thread=? AND seq<? ORDER BY seq DESC LIMIT 61', t.id, f.before ?? Number.MAX_SAFE_INTEGER) : [];
      const may = standing(ctx, other.id);
      return {
        now: ctx.now,
        card: P.card(db, other.id),
        state: t?.state ?? null,
        asked: t?.asked_by === me,
        blocked: !!db.get('SELECT 1 FROM social_blocks WHERE by=? AND who=?', me, other.id),
        follows: !!db.get('SELECT 1 FROM social_follows WHERE by=? AND who=?', me, other.id),
        may,
        say: SAY[may] ? { en: SAY[may][0], es: SAY[may][1] } : null,
        deals: between(ctx, other.id),
        seen: t ? (db.val('SELECT seq FROM dm_seen WHERE thread=? AND person=?', t.id, ctx.person) ?? 0) : 0,
        last: t?.last ?? 0,
        more: rows.length > 60,
        messages: rows.slice(0, 60).reverse().map((m) => {
          const held = m.kind === 'text' && !!holdOn(ctx, m.id);
          return { seq: m.seq, id: m.id, mine: m.by === me, by: me !== ctx.person && m.by === me ? nameOf(ctx, m.person) : null, kind: m.kind, card: m.card, about: m.about, text: held ? '' : m.text, es: m.es, lang: m.lang, at: m.at, held, warn: m.by === me || held || m.kind === 'card' ? [] : watch(m.text) };
        }),
      };
    },
  },
  /** Everything around a post that is not the post: warnings, a check in progress, questions, and your own marks. */
  'post.about': {
    who: 'anyone',
    fields: { ref: S(3, 64) },
    run(ctx, f) {
      const { db } = ctx;
      const row = FEED.get(db, f.ref);
      need(row, 'NOT_FOUND', 'That post is gone.', 'Esa publicación ya no está.', { status: 404 });
      const own = row.by === ctx.actor;
      const c = holdOn(ctx, row.ref, row.by);
      const text = [row.title, row.body, ...Object.values(JSON.parse(row.other ?? '{}'))].join('\n');
      return {
        ref: row.ref,
        by: P.card(db, row.by),
        title: row.title,
        open: row.state === 'open' && row.expires_at > ctx.now,
        own,
        warn: watch(text),
        held: c && { until: c.hold_until, auto: !!c.auto },
        saved: !!ctx.person && !!db.get('SELECT 1 FROM social_saves WHERE who=? AND ref=?', ctx.person, row.ref),
        standing: !ctx.actor ? 'visitor' : own ? 'self' : standing(ctx, row.by),
        questions: db.all(`SELECT * FROM post_questions WHERE ref=? AND ${SHOWN} ORDER BY at,rowid LIMIT 100`, row.ref, ctx.now).map((q) => ({ id: q.id, by: P.card(db, q.by), mine: q.by === ctx.actor, text: q.text, lang: q.lang, at: q.at, answer: q.answer, answeredAt: q.answered_at, warn: own ? [] : watch(q.answer ?? '') })),
      };
    },
  },
  /** What you two said about each other after one deal. Only the people in it can ask. */
  'deal.words': {
    fields: { agreement: ID },
    run(ctx, f) {
      const { db, actor: me } = ctx;
      const g = db.get("SELECT * FROM agreements WHERE id=? AND EXISTS(SELECT 1 FROM parties WHERE agreement=agreements.id AND who=? AND role IN ('payer','performer','payee'))", f.agreement, me);
      need(g, 'NOT_FOUND', 'That deal is not yours.', 'Ese trato no es tuyo.', { status: 404 });
      const other = g.payer === me ? g.performer : g.payer;
      if (!other) return { other: null, done: false, apart: false, mine: null, theirs: null };
      const said = (by, about) => db.get('SELECT id,text,reply FROM recommendations WHERE agreement=? AND by=? AND about=? AND removed_at IS NULL', g.id, by, about) ?? null;
      return { other: P.card(db, other), done: g.state === 'closed' && ['paid', 'decided'].includes(g.outcome), apart: !P.humans(db, other).some((h) => P.humans(db, me).includes(h)), mine: said(me, other), theirs: said(other, me) };
    },
  },
  saved: {
    run: (ctx) => ({ now: ctx.now, list: ctx.db.all('SELECT f.* FROM social_saves s JOIN feed f ON f.ref=s.ref WHERE s.who=? ORDER BY s.at DESC LIMIT 200', ctx.person).map((r) => FEED.row(ctx, r)) }),
  },
  ...safety.views,
};

export default {
  name: 'social',
  migrations: [...migrations, ...safety.migrations],
  commands: { ...chatCommands, ...peopleCommands, ...safety.commands },
  views,
  timers: safety.timers,
  hooks: {
    ...safety.hooks,
    'me.export': (ctx, who) => ({
      ...safety.hooks['me.export'](ctx, who),
      following: ctx.db.all('SELECT who,at FROM social_follows WHERE by=?', who),
      saved: ctx.db.all('SELECT ref,at FROM social_saves WHERE who=?', who),
      questions: ctx.db.all('SELECT ref,text,at,answer FROM post_questions WHERE by=?', who),
      recommendations: ctx.db.all('SELECT agreement,by,about,text,at,reply FROM recommendations WHERE by=? OR about=?', who, who),
      conversations: ctx.db.all('SELECT id,a,b,state,at FROM dm_threads WHERE a=? OR b=?', who, who).map((t) => ({ with: P.card(ctx.db, t.a === who ? t.b : t.a), state: t.state, messages: ctx.db.all('SELECT by,kind,text,about,at FROM dm_messages WHERE thread=? ORDER BY seq', t.id) })),
    }),
  },
  gate: safety.gate,
  audits: [
    (db) => [
      ...db.all('SELECT m.id FROM dm_messages m JOIN dm_threads t ON t.id=m.thread WHERE m.by NOT IN (t.a,t.b)').map((r) => ({ check: 'message-from-outside', ...r })),
      ...db.all('SELECT id FROM dm_threads t WHERE last<>COALESCE((SELECT MAX(seq) FROM dm_messages WHERE thread=t.id),0)').map((r) => ({ check: 'conversation-order', ...r })),
      ...db.all('SELECT id FROM dm_threads t WHERE cold=1 AND (SELECT COUNT(*) FROM dm_threads x WHERE x.person=t.person AND x.cold=1 AND x.at<=t.at AND x.at>t.at-?)>?', DAY, NEW_PEOPLE_PER_DAY).map((r) => ({ check: 'too-many-new-people', ...r })),
      ...db.all("SELECT id FROM dm_threads t WHERE cold=1 AND state<>'open' AND (SELECT COUNT(*) FROM dm_messages WHERE thread=t.id AND by=t.asked_by AND kind='text')>1").map((r) => ({ check: 'more-than-one-first-message', ...r })),
      ...db.all("SELECT r.id FROM recommendations r LEFT JOIN agreements g ON g.id=r.agreement WHERE g.id IS NULL OR g.state<>'closed' OR g.outcome NOT IN ('paid','decided') OR (SELECT COUNT(*) FROM (SELECT DISTINCT who FROM parties WHERE agreement=r.agreement AND who IN (r.by,r.about)))<>2").map((r) => ({ check: 'recommendation-without-a-deal', ...r })),
    ],
    ...safety.audits,
  ],
  capabilities: [
    { id: 'profile', version: 1, en: 'Show what someone finished, as counted facts', es: 'Mostrar lo que alguien terminó, con hechos contados', status: 'tested', command: 'recommend.write', gate: 'verified identity, so one person cannot trade with their own second account', proof: 'test/accept/social.test.mjs' },
    { id: 'conversation', version: 1, en: 'Write to someone privately', es: 'Escribirle a alguien en privado', status: 'tested', command: 'chat.say', gate: 'a published privacy policy and a legal process for requests about private messages', proof: 'test/accept/social.test.mjs' },
    { id: 'safety-report', version: 1, en: 'Ask a person to look at something, with reasons and an appeal', es: 'Pedir que una persona revise algo, con motivos y apelación', status: 'tested', command: 'safety.report', gate: 'trained reviewers on duty in both languages', proof: 'test/accept/social.test.mjs' },
  ],
};
