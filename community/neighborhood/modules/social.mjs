/**
 * People, conversations, blocking and alerts. Other modules post a card into a private conversation rather than
 * inventing their own messaging: a deal, a game challenge, a payment request, a pass.
 */
export const SOCIAL = {
  /** Put a card in the two people's conversation, creating it if they may contact each other. */
  card(ctx, { from, to, kind, ref, en, es }) {
    if (ctx.hook('contact.blocked', from, to).some(Boolean)) return null;
    ctx.notify(to, ref, kind, en, es);
    return null;
  },
};
export default { name: 'social' };
