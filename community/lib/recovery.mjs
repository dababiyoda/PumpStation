// A restart can miss timers. The durable deadlines live in the sealed snapshot.
// A timer never approves work or arbitrates. It can only run the same expiry
// transition as a participant, once, against the current snapshot version.
import { randomUUID } from 'node:crypto';
import { apply } from './domain.mjs';

export function recover(db) {
  let n = 0;
  for (; n < 100; n++) {
    const { version, state } = db.read();
    const now = Date.now();
    const g = state.gigs.find(
      (g) =>
        (['claimed', 'submitted'].includes(g.status) && g.deadline <= now) ||
        (['draft', 'open'].includes(g.status) && g.expires <= now)
    );
    const crew = state.crews?.find((c) => c.shares.some((r) => r.deadline && r.deadline <= now));
    const asset = state.assets?.find(
      (p) => ['voting', 'inspection', 'confirming'].includes(p.status) && now >= p.expires
    );
    if (!g && !crew && !asset) break;
    const command = g
      ? { type: 'gig.expire', id: g.id }
      : crew
        ? {
            type: 'crew.expire',
            id: crew.id,
            member: crew.shares.find((r) => r.deadline && r.deadline <= now).member,
          }
        : { type: 'asset.expire', id: asset.id };
    try {
      db.commit({ version, actor: 'clock', key: randomUUID(), command }, (s, _, cmd, time) =>
        apply(s, g?.owner ?? crew?.owner ?? asset.proposer, cmd, time)
      );
    } catch (e) {
      if (e.code === 'STALE') break;
      throw e;
    }
  }
  return n;
}
