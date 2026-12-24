// Local simulation only. The caller authenticates the actor, supplies server time
// and commits the whole mutated copy or none of it. IDs are never recycled.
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
  'event.present': ['id'],
  'event.checkin': ['id', 'pass', 'presentation'],
  'event.cancel': ['id'],
  'event.refund': ['id'],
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
      requireThat(eligible.length >= 2, 'The payment needs at least two members besides the recipient.');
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
      pass.status = 'refunded';
      s.users[pass.holder].balance += e.price;
    }
    e.status = 'cancelled';
    return { ref: e.id, amount: e.passes.length * e.price };
  }

  const current = e.passes.find((p) => p.holder === actor);
  if (c.type === 'event.buy') {
    requireThat(now < ends, 'Ticket sales have ended.');
    requireThat(actor !== e.owner, 'Hosts cannot buy their own passes.');
    requireThat(!current, 'One pass per person.');
    requireThat(e.passes.length < e.capacity, 'The event is full.');
    debit(s.users[actor], e.price);
    const id = e.id + '-pass-' + (e.passes.length + 1);
    e.passes.push({ id, holder: actor, created: now, status: 'valid', until: 0, presentation: 0 });
    return { ref: id, amount: e.price, subject: actor };
  }
  if (c.type === 'event.refund') {
    requireThat(now >= ends, 'Wait until the admission window closes.');
    requireThat(current && held(current), 'No unused pass to refund.');
    current.status = 'refunded';
    s.users[actor].balance += e.price;
    return { ref: current.id, amount: e.price, subject: actor };
  }

  requireThat(
    e.starts - HOUR <= now && now < ends,
    'Admission opens an hour before the event and ends four hours after it starts.'
  );
  if (c.type === 'event.present') {
    requireThat(current && held(current), 'An unused pass is required.');
    // Each new, authenticated presentation supersedes the preceding one.
    current.status = 'presented';
    current.presentation += 1;
    current.until = Math.min(now + 5 * 60_000, ends);
    return { ref: current.id, subject: actor };
  }

  requireThat(actor === e.owner, 'Only the host can admit guests.');
  const pass = find(e.passes, c.pass);
  requireThat(
    pass.status === 'presented' && pass.presentation === c.presentation && now < pass.until,
    'Ask the holder to present an unused, current pass.'
  );
  pass.status = 'used';
  s.users[e.owner].balance += e.price;
  return { ref: pass.id, amount: e.price, subject: e.owner };
}

function pos(s, actor, c, now) {
  if (c.type === 'pos.create') {
    account(s, c.payer);
    requireThat(actor !== c.payer, 'Choose a different payer.');
    const id = 'r' + (s.requests.length + 1);
    s.requests.push({
      id,
      title: label(c.title),
      owner: actor,
      created: now,
      amount: cents(c.amount),
      payer: c.payer,
      expires: now + HOUR,
      status: 'open',
    });
    return { ref: id };
  }
  const request = find(s.requests, c.id);
  requireThat(request.status === 'open', 'This request is closed.');
  if (c.type === 'pos.cancel') {
    requireThat(actor === request.owner, 'Only the seller can cancel.');
    request.status = 'cancelled';
    return { ref: request.id };
  }
  requireThat(actor === request.payer, 'Only the named payer can accept.');
  requireThat(now < request.expires, 'Ask for a new payment request.');
  debit(s.users[actor], request.amount);
  s.users[request.owner].balance += request.amount;
  request.status = 'paid';
  return { ref: request.id, amount: request.amount, subject: request.owner };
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
  const seed = (actor, type, values, ago) => coops(s, actor, { type, ...values }, now - ago * 60_000);
  seed('nico', 'group.create', { title: 'Seminole Heights neighbors' }, 55);
  seed('nico', 'group.invite', { id: 'c1', user: 'lea' }, 54);
  seed('lea', 'group.join', { id: 'c1' }, 53);
  seed('nico', 'group.contribute', { id: 'c1', amount: 8000 }, 52);
  seed('lea', 'group.contribute', { id: 'c1', amount: 6000 }, 51);
  seed('nico', 'group.invite', { id: 'c1', user: 'maya' }, 50);
  seed('lea', 'group.chat', { id: 'c1', text: 'Should we rent tables for the weekend market?' }, 45);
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
    { title: 'Coffee cart workshop', price: 1800, capacity: 8, place: 'Ybor City', starts: now + DAY },
    15
  );
  seed('nico', 'pos.create', { title: 'Café con leche and arepa', amount: 650, payer: 'maya' }, 3);
}
