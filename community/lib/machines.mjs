// PS-MACHINE-FAVOR / PS-AGENT-WORK. One fictional courier, one local operator.
// No free-text instructions, external provider, autonomous actuator or second ledger.
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { exchange, sealGig } from './exchange.mjs';

const OPERATOR = 'nico';
const LABEL = 'Parcel 7';
const CUTOFF = Date.parse('2027-06-23T00:00:00Z');
const DAY = 86400000;
const PRICE = 500;
const AREA = 'Hyde Park';
const tasks = [
  [
    'Check the market pickup sign',
    'Revisa el letrero de recogida del mercado',
    'From the public walkway, report the posted pickup hours in a work note.',
    'Desde la acera pública, anota el horario de recogida que figura en el letrero.',
  ],
  [
    'Check the market stall number',
    'Revisa el número del puesto del mercado',
    'From the public walkway, report the posted stall number in a work note.',
    'Desde la acera pública, anota el número que figura en el puesto.',
  ],
];
const delivery = [
  'Parcel 7 · Market delivery',
  'Parcel 7 · Entrega del mercado',
  'Simulated prepaid lunch from the market to its pickup desk. Verify the robot report before approving. Free cancellation before the report.',
  'Simulación de un almuerzo prepagado del mercado al mostrador de recogida. Revisa el informe del robot antes de aprobar. Cancela gratis antes del informe.',
];
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Sign the fixed catalog and policy version as well as the specific deployment.
// Changed tasks, limits, or terms require a new operator grant.
const POLICY = hash([
  'parcel.v1',
  OPERATOR,
  LABEL,
  AREA,
  tasks,
  PRICE,
  delivery,
  800,
  15,
  30,
  DAY,
  CUTOFF,
]);
const active = (p, now) =>
  p &&
  p.policy === POLICY &&
  p.operator === OPERATOR &&
  !p.stopped &&
  now >= p.start &&
  now < p.until;
const slots = (s, now) =>
  tasks
    .map((_, slot) => slot)
    .filter(
      (slot) =>
        !s.gigs.some(
          (g) => g.machine?.kind === 'favor' && g.machine.slot === slot && now - g.created < DAY
        )
    );

function check(ok, reason = 'Check the robot permission, operator or task.') {
  if (!ok) throw new Error(reason);
}

function exact(c, ...fields) {
  check(Object.keys(c).length === fields.length + 1 && fields.every((k) => Object.hasOwn(c, k)));
}

function publicKey(key) {
  check(typeof key === 'string' && key.length === 122);
  const parsed = createPublicKey({
    key: Buffer.from(key, 'base64url'),
    format: 'der',
    type: 'spki',
  });
  check(
    parsed.asymmetricKeyType === 'ec' && parsed.asymmetricKeyDetails.namedCurve === 'prime256v1'
  );
  check(parsed.export({ format: 'der', type: 'spki' }).toString('base64url') === key);
  return parsed;
}

// A fresh, unpredictable server ID binds the operator, policy and local session.
// Signing takes place in the enrolled browser. A proof cannot release funds.
function signed(p, c, payload) {
  const msg = JSON.stringify(['ps.parcel.v1', p.id, p.policy, p.start, p.until, c.type, payload]);
  check(typeof c.signature === 'string' && c.signature.length === 86);
  const bytes = Buffer.from(c.signature, 'base64url');
  check(
    bytes.toString('base64url') === c.signature &&
      verify(
        'sha256',
        Buffer.from(msg),
        { key: publicKey(p.key), dsaEncoding: 'ieee-p1363' },
        bytes
      )
  );
  p.evidence.push({ action: c.type, payload, signature: c.signature });
}

function post(s, p, owner, now, slot) {
  const favor = slot !== null;
  const [title, titleEs, detail, detailEs] = favor ? tasks[slot] : delivery;
  const caution = ' Parcel 7 simulation. Stay outside. Stop if unsafe and contact Nico in the app.';
  const cautionEs =
    ' Simulación de Parcel 7. No entres. Si hay peligro, detente y contacta a Nico en la app.';
  const { ref } = exchange(
    s,
    owner,
    {
      type: 'gig.post',
      title,
      detail: detail + (favor ? caution : ''),
      area: AREA,
      amount: favor ? PRICE : 800,
      category: 'delivery',
      miles: 0.4,
      minutes: favor ? 5 : 15,
    },
    now
  );
  const g = s.gigs.find((item) => item.id === ref);
  g.titleEs = titleEs;
  g.detailEs = detailEs + (favor ? cautionEs : '');
  g.machine = {
    label: LABEL,
    operator: OPERATOR,
    kind: favor ? 'favor' : 'delivery',
    slot,
    grant: p.id,
  };
  g.expires = p.until;
  sealGig(g);
  if (!favor) {
    // A delivery is never listed for third parties. Both operations commit together.
    exchange(s, OPERATOR, { type: 'gig.claim', id: ref, terms: g.terms }, now);
    g.privateDeal = 'delivery-' + ref;
  }
  return g;
}

export function machines(s, actor, c, now) {
  check(actor !== 'sam' && Object.hasOwn(s.users, actor) && Number.isSafeInteger(now) && now >= 0);
  const grants = s.machinePermits ?? [];
  const p = grants.at(-1);
  const operator = actor === OPERATOR;
  if (c.type === 'machine.enable') {
    exact(c, 'key', 'policy', 'proof');
    check(
      operator && c.policy === POLICY && now < CUTOFF && (!p || (p.stopped && now >= p.stopped))
    );
    const grant = JSON.stringify(['ps.parcel.enroll.v1', OPERATOR, POLICY, c.key]);
    check(typeof c.proof === 'string' && c.proof.length === 86);
    const proof = Buffer.from(c.proof, 'base64url');
    check(
      proof.toString('base64url') === c.proof &&
        verify(
          'sha256',
          Buffer.from(grant),
          { key: publicKey(c.key), dsaEncoding: 'ieee-p1363' },
          proof
        )
    );
    check(!grants.some((r) => r.key === c.key));
    check(grants.filter((r) => now - r.start < DAY).length < 24, 'Shift limit reached.');
    const id = randomBytes(16).toString('hex');
    grants.push({
      id,
      operator: actor,
      key: c.key,
      proof: c.proof,
      start: now,
      until: Math.min(now + 1800000, CUTOFF),
      policy: POLICY,
      evidence: [],
      mission: null,
    });
    s.machinePermits = grants;
    return { ref: id };
  }

  check(p && p.id === c.id && !p.stopped && now >= p.start);
  const mission = p.mission && s.gigs.find((g) => g.id === p.mission);
  function refund(g) {
    return exchange(s, OPERATOR, { type: 'gig.cancel', id: g.id }, now, true);
  }
  if (c.type === 'machine.stop') {
    exact(c, 'id');
    check(operator);
    // Preserve work already accepted by people and any contested funds. Even
    // after key loss the operator can close all unclaimed work and stop dispatch.
    let amount = 0;
    for (const g of s.gigs) {
      if (g.machine?.grant === p.id && g.status === 'open') {
        amount += exchange(s, actor, { type: 'gig.cancel', id: g.id }, now).amount;
      }
    }
    const result = { ref: p.id, amount };
    if (mission?.status === 'claimed') {
      const released = refund(mission);
      if (released.diverted) {
        p.stopped = now || 1;
        return { ref: mission.id, diverted: true };
      }

      result.subject = mission.owner;
      result.ref = mission.id;
      result.amount = mission.amount; // Customer receipt excludes the operator’s own released offers.
    }
    p.stopped = now || 1;
    return result;
  }
  if (c.type === 'machine.cancel') {
    exact(c, 'id', 'gig');
    check(
      mission && mission.owner === actor && mission.id === c.gig && mission.status === 'claimed'
    );
    const released = refund(mission);
    return released.diverted ? released : { ...released, subject: actor };
  }

  check(active(p, now));
  if (c.type === 'machine.hire') {
    exact(c, 'id', 'policy');
    check(!operator && !mission && c.policy === p.policy && now + 900000 <= p.until);
    const g = post(s, p, actor, now, null);
    p.mission = g.id;
    return { ref: g.id, amount: g.amount, subject: OPERATOR };
  }

  check(operator);
  if (c.type === 'machine.favors') {
    exact(c, 'id', 'slots', 'signature');
    const available = slots(s, now);
    check(
      Array.isArray(c.slots) &&
        c.slots.length >= 1 &&
        c.slots.length <= tasks.length &&
        new Set(c.slots).size === c.slots.length &&
        c.slots.every((slot) => available.includes(slot))
    );
    const amount = c.slots.length * PRICE;
    check(s.users[actor].balance >= amount, 'Not enough funds to reserve the whole batch.');
    signed(p, c, c.slots);
    const gigs = c.slots.map((slot) => post(s, p, actor, now, slot));
    return { ref: gigs.length === 1 ? gigs[0].id : p.id, amount };
  }

  exact(c, 'id', 'gig', 'signature');
  check(mission && mission.id === c.gig && mission.status === 'claimed');
  check(c.type === 'machine.report' || c.type === 'machine.fail');
  signed(p, c, [mission.id, mission.terms]);
  if (c.type === 'machine.fail') return { ...refund(mission), subject: mission.owner };
  return exchange(
    s,
    actor,
    {
      type: 'gig.submit',
      id: mission.id,
      text: 'Parcel 7 · Simulated desk arrival / Llegada simulada al mostrador.',
    },
    now,
    true
  );
}

export function machineView(s, actor) {
  if (actor === 'sam') return {};
  const p = s.machinePermits?.at(-1);
  const machines = { operator: OPERATOR, policy: POLICY };
  if (p && !p.stopped) {
    machines.permit = { id: p.id, start: p.start, until: p.until, policy: p.policy };
    machines.available = !p.mission;
    if (actor === OPERATOR) machines.permit.key = p.key;
  }
  return { machines };
}
