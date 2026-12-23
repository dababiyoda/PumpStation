/** Portable, selectively disclosable credentials and independently checkable receipts. */
export const PROOF = {
  /** Issue a credential to a person. Returns its id, or null while no issuer is available. */
  issue(ctx, { to, type, claims, ref }) {
    void [ctx, to, type, claims, ref];
    return null;
  },
};
export default { name: 'proof' };
