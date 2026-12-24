'use strict';

/**
 * One user record per wallet.
 *
 * The previous server stored the address exactly as the client sent it, usually
 * in EIP-55 mixed case, and the unique index is case-sensitive. Looking up only
 * the lowercase form would give a returning user a second, empty record. So the
 * lookup accepts both spellings and settles the record on lowercase.
 */
async function findOrCreateUser(User, checksum, { address, email, now = new Date() }) {
  const lower = address.toLowerCase();
  const set = { address: lower, lastLoginAt: now };
  if (email) set.email = email;
  const write = () => User.findOneAndUpdate(
    { address: { $in: [lower, checksum(lower)] } },
    { $set: set },
    {
      upsert: true,
      returnDocument: 'after',
      setDefaultsOnInsert: true,
      // If both spellings exist, take the lowercase one: updating the other
      // would collide with it on the unique index.
      sort: { address: -1 },
    },
  );
  try {
    return await write();
  } catch (err) {
    // Two first logins of one wallet can both find nothing; the unique index
    // refuses the second insert. The record exists now, so once more is enough.
    if (err && err.code === 11000) return write();
    throw err;
  }
}

module.exports = { findOrCreateUser };
