// Sandbox balances only. The caller serializes commands and commits the whole
// cloned state or none of it. No private key, RPC, or live payment adapter.
import { createHash } from 'node:crypto';

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const RESERVED = new Set(['open', 'claimed', 'submitted', 'disputed']);
const CATEGORIES = ['event', 'photo', 'moving', 'remote', 'garden', 'delivery'];
const FIELDS = {
  'gig.post': ['title', 'detail', 'amount', 'area', 'miles', 'minutes', 'category', 'agent'],
  'gig.claim': ['id', 'terms'],
  'gig.submit': ['id', 'text'],
  'gig.approve': ['id'],
  'gig.dispute': ['id', 'text'],
  'gig.resolve': ['id', 'text', 'pay'],
  'gig.expire': ['id'],
  'gig.cancel': ['id'],
  'gig.fund': ['id'],
  'gig.comment': ['id', 'text'],
  'gig.save': ['id'],
};

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function line(value, min = 3, max = 700) {
  check(typeof value === 'string', 'Enter text.');
  const text = value.trim().normalize('NFC');
  check(
    text.length >= min && text.length <= max && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text),
    `Use ${min}–${max} characters on one line.`
  );
  return text;
}

function integer(value, min, max) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

// Commit to every displayed term (including both languages), the poster,
// the unique offer and the time policy. No mutable social data in the offer.
function terms(g) {
  const fields = [
    'PumpStation/sandbox/gig/v1',
    g.id,
    g.owner,
    g.title,
    g.titleEs,
    g.detail,
    g.detailEs,
    g.amount,
    g.area,
    g.miles,
    g.minutes,
    g.category,
    g.agent,
    g.created,
    g.expires,
    60 * MINUTE,
    DAY,
  ];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

export function exchangeHeld(s) {
  return s.gigs.reduce((total, g) => {
    check(
      g.terms === terms(g) && (!g.worker || g.acceptedTerms === g.terms),
      'The agreed terms changed. Review the record.'
    );
    check(
      RESERVED.has(g.status) || ['draft', 'paid', 'refunded', 'cancelled'].includes(g.status),
      'Unknown gig state.'
    );
    return total + (RESERVED.has(g.status) ? g.amount : 0);
  }, 0);
}

function fund(s, g, now) {
  const u = s.users[g.owner];
  check(integer(u.balance, g.amount, Number.MAX_SAFE_INTEGER), 'Not enough available funds.');
  u.balance -= g.amount;
  g.status = 'open';
  g.fundedAt = now;
}

// Disclosed deadlines are exclusive. At or after one, every command that would
// move money lands in the same held state as expiry, so ordering cannot matter.
const overdue = (g, now) => ['claimed', 'submitted'].includes(g.status) && now >= g.deadline;
function routeToReview(g, now) {
  g.status = 'disputed';
  g.reason = 'Deadline passed. Independent review required.';
  g.routedAt = now;
  g.deadline = null;
}

function settle(s, g, now, pay) {
  check(RESERVED.has(g.status), 'No funds are held.');
  check(!pay || (g.worker && g.proof), 'Payment requires work evidence.');
  const recipient = pay ? g.worker : g.owner;
  const u = s.users[recipient];
  check(integer(u.balance, 0, Number.MAX_SAFE_INTEGER - g.amount), 'Balance out of range.');
  u.balance += g.amount;
  g.status = pay ? 'paid' : 'refunded';
  g.closedAt = now;
  g.deadline = null;
  return { ref: g.id, amount: g.amount, ...(pay ? { subject: recipient } : {}) };
}

function post(s, owner, c, now, translation = null) {
  const remote = c.miles === null;
  const category = c.category ?? (remote ? 'remote' : 'event');
  check(
    CATEGORIES.includes(category) && remote === (category === 'remote'),
    'Use the remote category for online work only.'
  );
  check(
    remote || (Number.isFinite(c.miles) && c.miles >= 0 && c.miles <= 500),
    'Enter a distance from 0 to 500 miles.'
  );
  check(integer(c.minutes, 5, 1440), 'Use 5 to 1,440 whole minutes.');
  check(c.agent === undefined || typeof c.agent === 'boolean', 'Choose a valid posting mode.');
  check(integer(c.amount, 1, 50_000), 'Use a positive whole number of cents up to $500.');
  if (c.agent) {
    check(c.amount <= 10_000, 'Agent drafts are limited to $100.');
    check(
      !s.gigs.some((g) => g.owner === owner && g.status === 'draft'),
      'Review your existing draft first.'
    );
  }

  const title = line(c.title, 3, 90);
  const detail = line(c.detail);
  const g = {
    id: 'g' + (s.gigs.length + 1),
    owner,
    worker: null,
    status: 'draft',
    title,
    titleEs: translation?.title ?? title,
    detail,
    detailEs: translation?.detail ?? detail,
    amount: c.amount,
    area: line(c.area, 2, 80),
    miles: c.miles,
    minutes: c.minutes,
    agent: c.agent === true,
    category,
    created: now,
    expires: now + DAY,
    fundedAt: null,
    claimedAt: null,
    submittedAt: null,
    closedAt: null,
    deadline: null,
    proof: '',
    reason: '',
    resolution: '',
    acceptedTerms: null,
    comments: [],
  };
  g.terms = terms(g);
  if (!g.agent) fund(s, g, now);
  s.gigs.unshift(g);
  return { ref: g.id, ...(g.agent ? {} : { amount: g.amount }) };
}

export function exchange(s, actor, c, now) {
  const clock = actor === 'clock' && c?.type === 'gig.expire';
  check(clock || (typeof actor === 'string' && Object.hasOwn(s.users, actor)), 'Unknown account.');
  check(integer(now, 0, Number.MAX_SAFE_INTEGER - 2 * DAY), 'Invalid time.');
  check(c && typeof c.type === 'string' && Object.hasOwn(FIELDS, c.type), 'Unknown gig action.');
  check(
    Object.keys(c).every((k) => k === 'type' || FIELDS[c.type].includes(k)),
    'Unexpected action field.'
  );
  check(
    actor !== 'sam' || ['gig.resolve', 'gig.expire'].includes(c.type),
    'The reviewer cannot participate in gigs.'
  );
  if (c.type === 'gig.post') return post(s, actor, c, now);

  const g = s.gigs.find((item) => item.id === c.id);
  check(g, 'Gig not found.');
  check(
    g.terms === terms(g) && (!g.worker || g.acceptedTerms === g.terms),
    'The agreed terms changed. Review the record.'
  );
  check(now >= (g.submittedAt ?? g.claimedAt ?? g.fundedAt ?? g.created), 'Stale command time.');
  const owner = actor === g.owner;
  const worker = actor === g.worker;
  const open = g.status === 'open' && now < g.expires;
  const result = { ref: g.id };

  switch (c.type) {
    case 'gig.fund':
      check(
        owner && g.status === 'draft' && g.agent && now < g.expires,
        'Only the sponsor can fund an active draft.'
      );
      fund(s, g, now);
      return { ...result, amount: g.amount };
    case 'gig.claim':
      check(open && !owner, 'This gig is unavailable to you.');
      check(c.terms === g.terms, 'Review the current terms before accepting.');
      check(
        !s.gigs.some((other) => other.worker === actor && other.status === 'claimed'),
        'Submit or cancel your current gig first.'
      );
      g.worker = actor;
      g.acceptedTerms = g.terms;
      g.claimedAt = now;
      g.deadline = now + (g.minutes + 60) * MINUTE;
      g.status = 'claimed';
      break;
    case 'gig.submit': {
      // Preserve a late worker's evidence for independent review.
      check(
        worker && !g.proof && ['claimed', 'disputed'].includes(g.status),
        'Only the assigned worker can submit evidence once.'
      );
      const late = overdue(g, now);
      g.proof = line(c.text);
      g.submittedAt = now;
      if (late || g.status === 'disputed') {
        if (late) {
          g.reason = 'Late evidence. Independent review required.';
          g.routedAt = now;
        }
        g.status = 'disputed';
        g.deadline = null;
      } else {
        g.status = 'submitted';
        g.deadline = now + DAY;
      }
      break;
    }
    case 'gig.approve':
      check(owner && g.status === 'submitted', 'The poster must approve submitted work.');
      if (overdue(g, now)) {
        routeToReview(g, now);
        break;
      }
      return settle(s, g, now, true);
    case 'gig.dispute':
      // A case routed by the clock still needs a participant's own account of it.
      if (g.status === 'disputed' && g.routedAt && !g.disputedBy && (owner || worker)) {
        g.reason = line(c.text);
        g.disputedBy = actor;
        break;
      }
      check(
        (owner || worker) && ['claimed', 'submitted'].includes(g.status),
        'Only participants may open a case on active work.'
      );
      g.reason = line(c.text);
      g.disputedBy = actor;
      g.status = 'disputed';
      g.deadline = null;
      break;
    case 'gig.resolve': {
      check(
        actor === 'sam' && !owner && !worker && g.status === 'disputed',
        'Only the independent reviewer can decide this case.'
      );
      check(typeof c.pay === 'boolean', 'Select payment or refund.');
      const resolution = line(c.text);
      const outcome = settle(s, g, now, c.pay);
      g.resolution = resolution;
      g.reviewedBy = actor;
      return outcome;
    }
    case 'gig.expire':
      if (g.status === 'claimed' || g.status === 'submitted') {
        check(overdue(g, now), 'The deadline has not passed.');
        routeToReview(g, now);
        break;
      }
      check(now >= g.expires && ['draft', 'open'].includes(g.status), 'This offer cannot be expired.');
      if (g.status === 'open') return settle(s, g, now, false);
      g.status = 'cancelled';
      g.closedAt = now;
      break;
    case 'gig.cancel':
      if (owner && g.status === 'draft') {
        g.status = 'cancelled';
        g.closedAt = now;
        break;
      }
      check(
        (owner && g.status === 'open') || (worker && g.status === 'claimed'),
        'Active work must go through review.'
      );
      if (overdue(g, now)) {
        routeToReview(g, now);
        break;
      }
      return settle(s, g, now, false);
    case 'gig.comment':
      check(
        open || ((owner || worker) && ['claimed', 'submitted'].includes(g.status)),
        'Discussion is closed.'
      );
      check(g.comments.length < 100, 'Discussion limit reached.');
      g.comments.push({ actor, text: line(c.text, 1, 360), at: now });
      break;
    case 'gig.save': {
      const saved = s.saved[actor];
      const index = saved.indexOf(g.id);
      if (index >= 0) saved.splice(index, 1);
      else {
        check(open, 'Only open gigs can be saved.');
        saved.push(g.id);
      }
      break;
    }
  }
  return result;
}

export function seedExchange(s, now) {
  check(!s.gigs && !s.saved, 'The exchange is already initialized.');
  s.saved = Object.fromEntries(Object.keys(s.users).map((id) => [id, []]));
  s.gigs = [];
  // Synthetic public locations. No participant address or GPS trace.
  const offers = [
    [
      'nico',
      2,
      'event',
      'Hyde Park',
      0.6,
      6500,
      90,
      false,
      'Set up a pop-up flower stand',
      'Monta un puesto de flores',
      'Help arrange buckets, put up the price board and set out bouquets. I’ll bring all supplies. Send a short setup note when done.',
      'Ayuda a organizar los baldes, poner el letrero de precios y exhibir los ramos. Yo llevo todo. Envía un resumen al terminar.',
    ],
    [
      'lea',
      6,
      'photo',
      'SoHo',
      1.2,
      4000,
      30,
      true,
      'Photograph a café menu',
      'Toma fotos del menú de un café',
      'Use your phone to photograph three menu boards without people in frame. Show the owner and confirm all prices are readable.',
      'Fotografía tres tableros del menú con tu celular sin incluir personas. Muéstraselos a la dueña y confirma que se lean los precios.',
    ],
    [
      'nico',
      12,
      'moving',
      'Tampa Heights',
      2.4,
      7500,
      60,
      false,
      'Help move a couch',
      'Ayuda a mover un sofá',
      'Join two movers at the furniture co-op. Ground floor, cart provided. Confirm the couch is in the pickup bay.',
      'Ayuda a dos personas en la cooperativa de muebles. Es en el primer piso y hay carrito. Confirma que el sofá esté en la zona de carga.',
    ],
    [
      'lea',
      19,
      'garden',
      'Seminole Heights',
      4.8,
      5500,
      75,
      false,
      'Plant herbs at the community garden',
      'Siembra hierbas en la huerta comunitaria',
      'Plant and label twelve seedlings in raised beds. Gloves and tools provided. Report how many were planted.',
      'Siembra y marca doce plantas en las camas de cultivo. Hay guantes y herramientas. Indica cuántas sembraste.',
    ],
    [
      'nico',
      29,
      'delivery',
      'Ybor City',
      6,
      3000,
      45,
      false,
      'Walk posters to three shops',
      'Lleva afiches a tres tiendas a pie',
      'Pick up the poster rolls at the print shop and walk the market route. List the shops that accepted a poster.',
      'Recoge los afiches en la imprenta y recorre el mercado a pie. Indica qué tiendas recibieron un afiche.',
    ],
    [
      'lea',
      45,
      'remote',
      'Online',
      null,
      8500,
      90,
      true,
      'Review Spanish captions for a cooking class',
      'Revisa subtítulos en español para una clase de cocina',
      'Review the ten-minute sample lesson. Send the instructor a list of corrections and summarize what you fixed.',
      'Revisa la clase de muestra de diez minutos. Envía las correcciones al instructor y resume los cambios.',
    ],
    [
      'lea',
      58,
      'event',
      'Channelside',
      2,
      5000,
      60,
      true,
      'Welcome guests at a makers market',
      'Recibe visitantes en un mercado artesanal',
      'Hand out maps at the welcome table. Count the maps left at the end of your shift.',
      'Reparte mapas en la mesa de entrada. Cuenta cuántos quedan al terminar el turno.',
    ],
  ];
  for (const [
    owner,
    age,
    category,
    area,
    miles,
    amount,
    minutes,
    agent,
    title,
    titleEs,
    detail,
    detailEs,
  ] of offers) {
    const created = now - age * MINUTE;
    post(s, owner, { title, detail, amount, area, miles, minutes, category, agent }, created, {
      title: titleEs,
      detail: detailEs,
    });
    if (agent && s.gigs.length <= 6) fund(s, s.gigs[0], created);
  }
  s.gigs.reverse();
}
