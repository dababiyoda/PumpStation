// PS-DAO + PS-ASSET-CREATOR. A local purchasing club within an existing
// group. Pledges are restricted personal holds, never a withdrawal from
// the group's unrestricted balance. No legal title, investment or token.
import { createHash, randomBytes } from 'node:crypto';

const day = 86400000;
const templates = Object.freeze({
  cart: { en: 'Market cart', es: 'Carrito de mercado', price: 6000 },
  tools: { en: 'Garden tools', es: 'Herramientas de jardinería', price: 8000 },
  canopy: { en: 'Market canopy', es: 'Carpa de mercado', price: 10000 },
});
const pending = (p) => ['voting', 'inspection', 'confirming'].includes(p.status);
function check(ok, message = 'Check the club rules, member or project status.') {
  if (!ok) throw new Error(message);
}
function exact(c, ...keys) {
  check(Object.keys(c).length === keys.length + 1 && keys.every((k) => Object.hasOwn(c, k)));
}

export function charter(p) {
  return JSON.stringify([
    'pumpstation.equipment.v1',
    p.nonce,
    p.group,
    p.proposer,
    p.seller,
    p.item,
    p.total,
    'USD-sandbox-cents',
    p.eligible,
    p.share,
    p.created,
    p.expires,
    'all-pledge|seller-shows|all-confirm|veto-refunds|one-use-right-per-buyer|nontransferable|no-redemption',
  ]);
}
const reference = (p) => createHash('sha256').update(charter(p)).digest('hex');
const scope = (s, id) => typeof id === 'string' && id !== 'sam' && Object.hasOwn(s.users, id);

export function assetsHeld(s) {
  let held = 0;
  for (const p of s.assets || []) {
    check(
      reference(p) === p.id &&
        p.total === templates[p.item]?.price &&
        p.eligible.length >= 2 &&
        p.eligible.length * p.share === p.total &&
        new Set(p.eligible).size === p.eligible.length &&
        !p.eligible.includes(p.seller)
    );
    const votes = Object.keys(p.pledges);
    check(
      votes.every((id) => p.eligible.includes(id)) &&
        Object.keys(p.confirmed).every((id) => Object.hasOwn(p.pledges, id))
    );
    if (pending(p)) held += votes.length * p.share;
    else check(['purchased', 'cancelled', 'expired'].includes(p.status));
    if (p.status === 'purchased') {
      check(
        p.rights.length === p.eligible.length &&
          Number.isSafeInteger(p.shown) &&
          p.rights.every(
            (r, i) =>
              r.id === p.id + '.' + (i + 1) &&
              r.holder === p.eligible[i] &&
              Object.hasOwn(p.confirmed, r.holder)
          )
      );
      check(!p.inUse || p.rights.some((r) => r.holder === p.inUse));
    } else check(p.rights.length === 0 && !p.inUse);
  }
  return held;
}

export function assets(s, actor, c, now) {
  check(
    scope(s, actor) && Number.isSafeInteger(now) && now >= 0 && now <= Number.MAX_SAFE_INTEGER - day
  );
  const list = s.assets || [];
  if (c.type === 'asset.propose') {
    exact(c, 'group', 'item', 'seller');
    const g = s.groups.find((x) => x.id === c.group);
    check(
      g?.members.includes(actor) && now >= g.created && scope(s, c.seller) && actor !== c.seller
    );
    check(typeof c.item === 'string' && Object.hasOwn(templates, c.item));
    check(
      !list.some((p) => p.group === g.id && pending(p)),
      'Finish the current equipment vote first.'
    );
    const eligible = g.members.filter((id) => id !== c.seller);
    const total = templates[c.item].price,
      share = total / eligible.length;
    check(
      eligible.length >= 2 && Number.isSafeInteger(share),
      'Choose two buyers besides the seller.'
    );
    const p = {
      nonce: randomBytes(16).toString('hex'),
      group: g.id,
      proposer: actor,
      seller: c.seller,
      item: c.item,
      total,
      share,
      eligible,
      created: now,
      expires: now + day,
      status: 'voting',
      pledges: {},
      confirmed: {},
      rights: [],
      inUse: null,
      log: [],
    };
    p.id = reference(p);
    list.unshift(p);
    s.assets = list;
    return { ref: p.id };
  }
  exact(c, 'id');
  const p = list.find((x) => x.id === c.id);
  check(p && p.id === reference(p) && now >= (p.log.at(-1)?.time ?? p.created));
  const buyer = p.eligible.includes(actor),
    seller = p.seller === actor;
  check(buyer || (seller && p.invitedAt !== undefined));
  const result = { ref: p.id };
  if (p.status === 'purchased') {
    check(buyer && p.rights.some((r) => r.holder === actor));
    if (c.type === 'asset.borrow') {
      check(!p.inUse);
      p.inUse = actor;
    } else {
      check(c.type === 'asset.return' && p.inUse === actor);
      p.inUse = null;
    }
  } else if (c.type === 'asset.expire' || c.type === 'asset.withdraw') {
    const expired = now >= p.expires;
    check(pending(p) && expired === (c.type === 'asset.expire'));
    for (const id of Object.keys(p.pledges)) s.users[id].balance += p.share;
    p.status = expired ? 'expired' : 'cancelled';
    p.refunded = Object.keys(p.pledges);
    result.amount = p.share * p.refunded.length;
  } else {
    check(now < p.expires);
    if (c.type === 'asset.pledge') {
      check(p.status === 'voting' && buyer && !Object.hasOwn(p.pledges, actor));
      check(s.users[actor].balance >= p.share, 'Insufficient balance for your share.');
      s.users[actor].balance -= p.share;
      p.pledges[actor] = now;
      result.amount = p.share;
      if (Object.keys(p.pledges).length === p.eligible.length) {
        p.status = 'inspection';
        p.invitedAt = now;
      }
    } else if (c.type === 'asset.show') {
      check(seller && p.status === 'inspection');
      p.shown = now;
      p.status = 'confirming';
    } else {
      check(
        c.type === 'asset.confirm' &&
          buyer &&
          p.status === 'confirming' &&
          !Object.hasOwn(p.confirmed, actor)
      );
      p.confirmed[actor] = now;
      if (p.eligible.every((id) => Object.hasOwn(p.confirmed, id))) {
        p.status = 'purchased';
        p.rights = p.eligible.map((holder, i) => ({
          holder,
          id: p.id + '.' + (i + 1),
          issued: now,
        }));
        s.users[p.seller].balance += p.total;
        result.subject = p.seller;
        result.amount = p.total;
      }
    }
  }
  p.log.push({ actor, time: now, action: c.type });
  return result;
}

export function assetView(s, actor) {
  return {
    equipment: templates,
    assets: (s.assets || [])
      .filter(
        (p) => p.eligible.includes(actor) || (p.seller === actor && p.invitedAt !== undefined)
      )
      .map((p) => {
        const view = { ...p, charter: charter(p) };
        if (actor === p.seller) {
          delete view.inUse;
          delete view.rights;
          view.log = p.log.filter((e) => !['asset.borrow', 'asset.return'].includes(e.action));
        }
        return view;
      }),
  };
}
