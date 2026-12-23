// Local simulation only. The caller authenticates the actor, supplies server time
// and commits the whole mutated copy or none of it. IDs are never recycled.
import { randomInt } from 'node:crypto';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const fields = {
  'group.create': ['title'],
  'group.invite': ['id', 'user'],
  'group.join': ['id'],
  'group.chat': ['id', 'text'],
  'group.contribute': ['id', 'amount'],
  'group.propose': ['id', 'title', 'recipient', 'amount'],
  'group.vote': ['id', 'proposal', 'yes'],
  'group.expire': ['id', 'proposal'],
  'event.create': ['title', 'price', 'capacity', 'place', 'starts'],
  'event.buy': ['id'],
  'event.gift': ['id', 'user'],
  'event.accept': ['id', 'offer'],
  'event.decline': ['id', 'offer'],
  'event.withdraw': ['id', 'offer'],
  'event.scan': ['id', 'pass', 'presentation', 'pin', 'shift'],
  'event.present': ['id'],
  'event.checkin': ['id', 'pass', 'presentation'],
  'event.cancel': ['id'],
  'event.refund': ['id'],
  'pos.invite': ['user', 'scope'],
  'pos.accept': ['id'],
  'pos.close': ['id'],
  'pos.request': ['id', 'title', 'amount', 'payer'],
  'pos.refund': ['id'],
  'pos.create': ['title', 'amount', 'payer'],
  'pos.pay': ['id'],
  'pos.cancel': ['id'],
};

function requireThat(test, message) {
  if (!test) throw new Error(message);
}

function label(value, max = 80) {
  requireThat(
    typeof value === 'string' &&
      value.trim().length &&
      value.length <= max &&
      !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value),
    'Use plain text within the length limit.'
  );
  return value.trim();
}

function cents(value) {
  requireThat(
    Number.isSafeInteger(value) && value > 0 && value <= 1_000_000,
    'Use an amount between one cent and $10,000.'
  );
  return value;
}

// Sam is reserved for independent dispute review and cannot be a counterparty.
function account(s, id) {
  requireThat(
    typeof id === 'string' && id !== 'sam' && Object.hasOwn(s.users, id),
    'Choose an existing participant.'
  );
  return s.users[id];
}

function find(items, id) {
  const item = items.find((x) => x.id === id);
  requireThat(item, 'This item does not exist.');
  return item;
}

function debit(source, amount) {
  requireThat(source.balance >= amount, 'Not enough available funds.');
  source.balance -= amount;
}

function group(s, actor, c, now) {
  if (c.type === 'group.create') {
    const id = 'c' + (s.groups.length + 1);
    s.groups.push({
      id,
      title: label(c.title),
      owner: actor,
      created: now,
      members: [actor],
      invited: [],
      balance: 0,
      chat: [],
      proposals: [],
    });
    return { ref: id };
  }

  const g = find(s.groups, c.id);
  if (c.type === 'group.join') {
    requireThat(g.invited.includes(actor), 'An invitation is required to join.');
    g.invited = g.invited.filter((id) => id !== actor);
    g.members.push(actor);
    return { ref: g.id };
  }
  requireThat(g.members.includes(actor), 'Only group members can do that.');
  switch (c.type) {
    case 'group.invite':
      requireThat(actor === g.owner, 'Only the group owner can invite.');
      account(s, c.user);
      requireThat(
        !g.invited.includes(c.user) && !g.members.includes(c.user),
        'Already invited or joined.'
      );
      g.invited.push(c.user);
      return { ref: g.id };
    case 'group.chat':
      g.chat.push({ author: actor, text: label(c.text, 500), created: now });
      return { ref: g.id };
    case 'group.contribute':
      requireThat(g.members.length >= 2, 'Invite a second member before funding.');
      debit(s.users[actor], cents(c.amount));
      g.balance += c.amount;
      return { ref: g.id, amount: c.amount };
    case 'group.propose': {
      // One live proposal reserves its full amount without an additional debit.
      requireThat(!g.proposals.some((p) => p.status === 'open'), 'Close the current vote first.');
      account(s, c.recipient);
      requireThat(cents(c.amount) <= g.balance, 'The group needs more funds.');
      // Capture an immutable electorate. Neither later invitations nor the payee vote.
      const eligible = g.members.filter((id) => id !== c.recipient);
      requireThat(
        eligible.length >= 2,
        'The payment needs at least two members besides the recipient.'
      );
      const id = g.id + '-proposal-' + (g.proposals.length + 1);
      g.proposals.push({
        id,
        title: label(c.title),
        recipient: c.recipient,
        amount: c.amount,
        created: now,
        author: actor,
        expires: now + DAY,
        eligible,
        threshold: Math.floor(eligible.length / 2) + 1,
        votes: {},
        status: 'open',
      });
      return { ref: id };
    }
    default: {
      const p = find(g.proposals, c.proposal);
      requireThat(p.status === 'open', 'This vote is closed.');
      if (c.type === 'group.expire') {
        requireThat(now >= p.expires, 'The vote still has time left.');
        p.status = 'expired';
        return { ref: p.id };
      }
      requireThat(now < p.expires, 'The vote expired. Close it before trying again.');
      requireThat(p.eligible.includes(actor), 'Only eligible members at proposal time can vote.');
      requireThat(!Object.hasOwn(p.votes, actor), 'You have already voted.');
      requireThat(typeof c.yes === 'boolean', 'Choose yes or no.');
      p.votes[actor] = c.yes;
      const votes = Object.values(p.votes);
      const yes = votes.filter(Boolean).length;
      if (yes >= p.threshold) {
        debit(g, p.amount);
        s.users[p.recipient].balance += p.amount;
        p.status = 'paid';
        return { ref: p.id, amount: p.amount, subject: p.recipient };
      }
      if (yes + p.eligible.length - votes.length < p.threshold) p.status = 'rejected';
      return { ref: p.id };
    }
  }
}

// One named gift at face value zero. Only the original buyer gets refunds.
// An outstanding offer suspends the old pass. Reset never reuses a sequence.
const payer = (p) => p.buyer ?? p.holder;
const reserved = (e, id) => e.passes.some((p) => p.holder === id || payer(p) === id);
const offered = (p, now) => p.offer && now < p.offer.expires;
function resetPass(p, status) {
  delete p.offer;
  delete p.pin;
  p.status = status;
  p.until = 0;
}
function gift(s, e, actor, c, now, current) {
  if (c.type === 'event.gift') {
    account(s, c.user);
    requireThat(
      current && held(current) && !current.transferred && !offered(current, now),
      'A transferable pass is required.'
    );
    requireThat(
      now >= current.created && now < e.starts && c.user !== e.owner && !reserved(e, c.user),
      'Choose another guest before the event starts.'
    );
    requireThat(
      !e.passes.some((p) => offered(p, now) && p.offer.user === c.user),
      'Guest already has an invitation.'
    );
    resetPass(current, 'valid');
    current.revision = (current.revision ?? 0) + 1;
    const id = current.id + '-gift-' + current.revision;
    current.offer = { id, user: c.user, created: now, expires: Math.min(now + HOUR, e.starts) };
    return { ref: id, subject: c.user };
  }
  const pass = e.passes.find((p) => p.offer && p.offer.id === c.offer);
  requireThat(
    pass && held(pass) && now >= pass.offer.created && offered(pass, now),
    'Offer closed.'
  );
  if (c.type === 'event.withdraw') {
    requireThat(pass.holder === actor, 'Only the sender can withdraw.');
  } else {
    requireThat(pass.offer.user === actor, 'Only the named guest can respond.');
    if (c.type === 'event.accept') {
      requireThat(!reserved(e, actor), 'One seat per person.');
      pass.buyer = pass.holder;
      pass.holder = actor;
      pass.transferred = true;
    }
  }
  const subject = actor === pass.offer.user ? payer(pass) : pass.offer.user;
  resetPass(pass, 'valid');
  return { ref: c.offer, subject };
}

function event(s, actor, c, now) {
  if (c.type === 'event.create') {
    requireThat(
      Number.isSafeInteger(c.capacity) && c.capacity >= 1 && c.capacity <= 100,
      'Choose between 1 and 100 seats.'
    );
    requireThat(
      Number.isSafeInteger(c.starts) && now < c.starts && c.starts <= now + 365 * DAY,
      'Choose a future time within the next year.'
    );
    const id = 'e' + (s.events.length + 1);
    s.events.push({
      id,
      title: label(c.title),
      owner: actor,
      created: now,
      price: cents(c.price),
      capacity: c.capacity,
      place: label(c.place, 100),
      starts: c.starts,
      passes: [],
      status: 'open',
    });
    return { ref: id };
  }

  const e = find(s.events, c.id);
  const ends = e.starts + 4 * HOUR;
  requireThat(e.status === 'open', 'This event was cancelled.');
  if (c.type === 'event.cancel') {
    requireThat(actor === e.owner, 'Only the host can cancel.');
    requireThat(
      now < e.starts && !e.passes.some((p) => p.status === 'used'),
      'Cannot cancel after the start or first admission.'
    );
    for (const pass of e.passes) {
      resetPass(pass, 'refunded');
      s.users[payer(pass)].balance += e.price;
    }
    e.status = 'cancelled';
    return { ref: e.id, amount: e.passes.length * e.price };
  }

  const current = e.passes.find((p) => p.holder === actor);
  if (['event.gift', 'event.accept', 'event.withdraw', 'event.decline'].includes(c.type))
    return gift(s, e, actor, c, now, current);
  if (c.type === 'event.buy') {
    requireThat(now < ends, 'Ticket sales have ended.');
    requireThat(actor !== e.owner, 'Hosts cannot buy their own passes.');
    requireThat(
      !reserved(e, actor) && !e.passes.some((p) => offered(p, now) && p.offer.user === actor),
      'One pass per person. Decline any pending gift first.'
    );
    requireThat(e.passes.length < e.capacity, 'The event is full.');
    debit(s.users[actor], e.price);
    const id = e.id + '-pass-' + (e.passes.length + 1);
    e.passes.push({ id, holder: actor, created: now, status: 'valid', until: 0, presentation: 0 });
    return { ref: id, amount: e.price, subject: actor };
  }
  if (c.type === 'event.refund') {
    requireThat(now >= ends, 'Wait until the admission window closes.');
    const unused = current ?? e.passes.find((p) => payer(p) === actor);
    requireThat(unused && held(unused), 'No unused pass to refund.');
    resetPass(unused, 'refunded');
    s.users[payer(unused)].balance += e.price;
    return { ref: unused.id, amount: e.price, subject: payer(unused) };
  }

  requireThat(
    e.starts - HOUR <= now && now < ends,
    'Admission opens an hour before the event and ends four hours after it starts.'
  );
  if (c.type === 'event.present') {
    requireThat(
      current && held(current) && !offered(current, now),
      'An unused pass without an outstanding gift is required.'
    );
    delete current.offer;
    current.pin = String(randomInt(10_000_000, 100_000_000));
    // Each new, authenticated presentation supersedes the preceding one.
    current.status = 'presented';
    current.presentation += 1;
    current.until = Math.min(now + 5 * 60_000, ends);
    return { ref: current.id, subject: actor };
  }

  const staff = c.type === 'event.scan';
  if (staff) activeShift(s, c.shift, actor, e.id, now);
  else requireThat(c.type === 'event.checkin' && actor === e.owner, 'Only the host can confirm.');
  const pass = find(e.passes, c.pass);
  if (staff)
    requireThat(
      pass.holder !== actor &&
        payer(pass) !== actor &&
        typeof c.pin === 'string' &&
        c.pin === pass.pin,
      'Ask the guest for a fresh code.'
    );
  requireThat(
    pass.status === 'presented' && pass.presentation === c.presentation && now < pass.until,
    'Ask the holder to present an unused, current pass.'
  );
  resetPass(pass, 'used');
  if (staff) pass.staffScan = true;
  s.users[e.owner].balance += e.price;
  return { ref: pass.id, amount: e.price, subject: e.owner };
}

// Staff can either request up to $100 total (no charges, refunds or cash access)
// or admit current presentations for one event. Every shift expires in an hour.
const SHIFT_CAP = 10000;
function activeShift(s, id, actor, scope, now) {
  const shift = find(s.shifts ?? [], id);
  requireThat(
    shift.user === actor &&
      shift.scope === scope &&
      shift.status === 'active' &&
      now >= shift.accepted &&
      now < shift.expires,
    'Active permission required.'
  );
  return shift;
}
function shiftAction(s, actor, c, now) {
  if (c.type === 'pos.invite') {
    account(s, c.user);
    requireThat(c.user !== actor, 'Choose another person.');
    const shifts = s.shifts ?? [];
    requireThat(
      !shifts.some(
        (x) =>
          x.owner === actor &&
          x.user === c.user &&
          x.scope === c.scope &&
          x.status !== 'closed' &&
          now < x.expires
      ),
      'That invitation is already active.'
    );
    let expires = now + HOUR;
    if (c.scope !== 'checkout') {
      const e = find(s.events, c.scope);
      requireThat(
        e.owner === actor &&
          e.status === 'open' &&
          now >= e.starts - HOUR &&
          now < e.starts + 4 * HOUR,
        'An open door and host permission are required.'
      );
      expires = Math.min(expires, e.starts + 4 * HOUR);
    }
    const id = 'shift-' + (shifts.length + 1);
    shifts.push({
      id,
      owner: actor,
      user: c.user,
      scope: c.scope,
      created: now,
      expires,
      status: 'invited',
      remaining: SHIFT_CAP,
    });
    s.shifts = shifts;
    return { ref: id, subject: c.user };
  }
  const shift = find(s.shifts ?? [], c.id);
  requireThat(
    now >= (shift.accepted ?? shift.created) && now < shift.expires && shift.status !== 'closed',
    'Shift closed.'
  );
  if (c.type === 'pos.accept') {
    requireThat(
      actor === shift.user && shift.status === 'invited',
      'Only the invited person can accept.'
    );
    if (shift.scope !== 'checkout')
      requireThat(find(s.events, shift.scope).status === 'open', 'Event closed.');
    shift.accepted = now;
    shift.status = 'active';
  } else {
    requireThat(
      actor === shift.owner || actor === shift.user,
      'Only shift participants can close.'
    );
    shift.status = 'closed';
    for (const r of s.requests)
      if (r.shift === shift.id && r.status === 'open') r.status = 'cancelled';
  }
  return { ref: shift.id, subject: actor === shift.owner ? shift.user : shift.owner };
}

function pos(s, actor, c, now) {
  if (['pos.invite', 'pos.accept', 'pos.close'].includes(c.type))
    return shiftAction(s, actor, c, now);
  if (c.type === 'pos.create' || c.type === 'pos.request') {
    const shift = c.type === 'pos.request' ? activeShift(s, c.id, actor, 'checkout', now) : null;
    const owner = shift?.owner ?? actor;
    account(s, c.payer);
    requireThat(actor !== c.payer && owner !== c.payer, 'Choose a different payer.');
    const id = 'r' + (s.requests.length + 1);
    const request = {
      id,
      title: label(c.title),
      owner,
      created: now,
      amount: cents(c.amount),
      payer: c.payer,
      expires: shift?.expires ?? now + HOUR,
      status: 'open',
    };
    if (shift) {
      requireThat(request.amount <= shift.remaining, 'Shift limit exceeded.');
      shift.remaining -= request.amount;
      request.shift = shift.id;
      request.clerk = actor;
    }
    s.requests.push(request);
    return { ref: id, ...(shift ? { subject: owner } : {}) };
  }
  const request = find(s.requests, c.id);
  requireThat(now >= (request.paidAt ?? request.created), 'Invalid request time.');
  if (c.type === 'pos.refund') {
    requireThat(
      request.status === 'paid' && request.owner === actor,
      'Only the original seller can refund a paid order.'
    );
    debit(s.users[actor], request.amount);
    s.users[request.payer].balance += request.amount;
    request.status = 'refunded';
    request.refundedAt = now;
    return { ref: request.id, subject: request.payer, amount: request.amount };
  }
  requireThat(request.status === 'open', 'This request is closed.');
  if (c.type === 'pos.cancel') {
    requireThat(actor === request.owner, 'Only the seller can cancel.');
    request.status = 'cancelled';
    return { ref: request.id };
  }
  requireThat(c.type === 'pos.pay' && actor === request.payer, 'Only the named payer can accept.');
  if (request.shift) activeShift(s, request.shift, request.clerk, 'checkout', now);
  requireThat(now < request.expires, 'Ask for a new payment request.');
  debit(s.users[actor], request.amount);
  s.users[request.owner].balance += request.amount;
  request.status = 'paid';
  request.paidAt = now;
  return { ref: request.id, amount: request.amount, subject: request.owner };
}

// Door helpers do not receive guest lists or active codes. Clerk access to
// their own shift requests ceases on revocation or expiry, even after restart.
export function commerceView(s, actor, now = Date.now()) {
  const shifts = (s.shifts ?? []).filter(
    (x) => [x.owner, x.user].includes(actor) && x.status !== 'closed' && now < x.expires
  );
  const visible = new Set(
    shifts.filter((x) => x.status === 'active' && x.user === actor).map((x) => x.id)
  );
  const requests = s.requests.filter(
    (r) => [r.owner, r.payer].includes(actor) || visible.has(r.shift)
  );
  const events = s.events.map((e) => {
    const host = e.owner === actor;
    const passes = e.passes
      .filter((p) => host || p.holder === actor)
      .map((p) => {
        if (host)
          return { id: p.id, status: p.status, presentation: p.presentation, until: p.until };
        return p;
      });
    const pending = e.passes.find((p) => offered(p, now) && p.offer.user === actor);
    const given = e.passes.find((p) => p.buyer === actor);
    return {
      ...e,
      sold: e.passes.filter((p) => p.status !== 'refunded').length,
      passes,
      ...(pending && {
        gift: { from: pending.holder, id: pending.offer.id, expires: pending.offer.expires },
      }),
      ...(given && { given: { holder: given.holder, status: given.status } }),
    };
  });
  return { events, requests, shifts };
}

export function coops(s, actor, c, now) {
  account(s, actor);
  requireThat(
    Number.isSafeInteger(now) && now >= 0 && now <= Number.MAX_SAFE_INTEGER - 366 * DAY,
    'Invalid simulation time.'
  );
  requireThat(c && typeof c.type === 'string' && Object.hasOwn(fields, c.type), 'Unknown action.');
  const keys = fields[c.type];
  requireThat(
    Object.keys(c).length === keys.length + 1 &&
      Object.hasOwn(c, 'type') &&
      keys.every((key) => Object.hasOwn(c, key)),
    'Unexpected or missing action details.'
  );
  if (c.type.startsWith('group.')) return group(s, actor, c, now);
  if (c.type.startsWith('event.')) return event(s, actor, c, now);
  return pos(s, actor, c, now);
}

function held(pass) {
  return pass.status === 'valid' || pass.status === 'presented';
}

export function coopsHeld(s) {
  return (
    s.groups.reduce((sum, g) => sum + g.balance, 0) +
    s.events.reduce((sum, e) => sum + e.price * e.passes.filter(held).length, 0)
  );
}

export function seedCoops(s, now) {
  s.groups = [];
  s.events = [];
  s.requests = [];
  const seed = (actor, type, values, ago) =>
    coops(s, actor, { type, ...values }, now - ago * 60_000);
  seed('nico', 'group.create', { title: 'Seminole Heights neighbors' }, 55);
  seed('nico', 'group.invite', { id: 'c1', user: 'lea' }, 54);
  seed('lea', 'group.join', { id: 'c1' }, 53);
  seed('nico', 'group.contribute', { id: 'c1', amount: 8000 }, 52);
  seed('lea', 'group.contribute', { id: 'c1', amount: 6000 }, 51);
  seed('nico', 'group.invite', { id: 'c1', user: 'maya' }, 50);
  seed(
    'lea',
    'group.chat',
    { id: 'c1', text: 'Should we rent tables for the weekend market?' },
    45
  );
  seed(
    'lea',
    'event.create',
    {
      title: 'Chef’s table by the river',
      price: 4500,
      capacity: 10,
      place: 'Tampa Heights',
      starts: now + 45 * 60_000,
    },
    20
  );
  seed(
    'nico',
    'event.create',
    {
      title: 'Coffee cart workshop',
      price: 1800,
      capacity: 8,
      place: 'Ybor City',
      starts: now + DAY,
    },
    15
  );
  seed('nico', 'pos.create', { title: 'Café con leche and arepa', amount: 650, payer: 'maya' }, 3);
}
