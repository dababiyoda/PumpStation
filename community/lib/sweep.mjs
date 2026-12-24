// Durable deadline enforcement. Deadlines live in the sealed state, so nothing
// here is needed for correctness: every command re-checks the same rule. The
// sweep only makes an overdue item visible sooner. Its key is derived from the
// item, status and deadline, so a retry or a second process repeats no effect.
import { createHash } from 'node:crypto';
import { apply, CLOCK } from './domain.mjs';

export function due(state, now) {
  return state.gigs
    .filter((g) =>
      ['claimed', 'submitted'].includes(g.status)
        ? now >= g.deadline
        : ['draft', 'open'].includes(g.status) && now >= g.expires
    )
    .map((g) => ({ id: g.id, status: g.status, at: g.deadline ?? g.expires }));
}

function key(item) {
  const h = createHash('sha256').update(JSON.stringify(['ps.sweep.v1', item])).digest('hex');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-');
}

export function sweep(store, now = Date.now(), attempts = 5) {
  const done = [];
  for (let i = 0; i < attempts; i++) {
    const { version, state } = store.read();
    const [item] = due(state, now);
    if (!item) return done;
    try {
      const command = { type: 'gig.expire', id: item.id };
      store.commit({ version, actor: CLOCK, key: key(item), command }, (s, actor, c, time) =>
        apply(s, actor, c, Math.max(time, now))
      );
      done.push(item);
      i = -1; // Progress resets the bounded retry budget.
    } catch (e) {
      // Another writer moved first. Re-read and decide again.
      if (e.code !== 'STALE') throw e;
    }
  }
  return done;
}
