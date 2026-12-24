'use strict';

/** One record per wallet, against a real MongoDB (MONGODB_TEST_URI). */

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { ethers } = require('ethers');

const uri = process.env.MONGODB_TEST_URI;

test('one record per wallet in a real database', { skip: !uri && 'MONGODB_TEST_URI is not set' }, async (t) => {
  const connect = mongoose.connect.bind(mongoose);
  mongoose.connect = async () => {};
  const { User } = require('../index');
  const { findOrCreateUser } = require('../users');
  await connect(uri);
  await User.deleteMany({});
  await User.init();
  t.after(() => mongoose.disconnect());

  const raw = User.collection;
  const login = (wallet, email) => findOrCreateUser(User, ethers.getAddress,
    { address: wallet.address.toLowerCase(), email });

  await t.test('a user from the previous server keeps their record', async () => {
    const wallet = ethers.Wallet.createRandom();
    const { insertedId } = await raw.insertOne({ address: wallet.address, email: 'first@example.test' });
    const user = await login(wallet);
    assert.equal(String(user._id), String(insertedId));
    assert.equal(user.email, 'first@example.test');
    assert.equal(user.address, wallet.address.toLowerCase());
    assert.equal(await raw.countDocuments({ address: { $in: [wallet.address, user.address] } }), 1);
  });

  await t.test('a new wallet gets one record, and a second login reuses it', async () => {
    const wallet = ethers.Wallet.createRandom();
    const first = await login(wallet, 'a@example.test');
    const second = await login(wallet);
    assert.equal(String(first._id), String(second._id));
    assert.equal(second.email, 'a@example.test');
    assert.ok(first.createdAt);
  });

  await t.test('simultaneous first logins of one wallet all succeed on one record', async () => {
    for (let i = 0; i < 20; i += 1) {
      const wallet = ethers.Wallet.createRandom();
      const users = await Promise.all(Array.from({ length: 10 }, () => login(wallet)));
      assert.equal(new Set(users.map((u) => String(u._id))).size, 1);
      assert.equal(await raw.countDocuments({ address: wallet.address.toLowerCase() }), 1);
    }
  });

  await t.test('two existing records do not stop a login', async () => {
    const wallet = ethers.Wallet.createRandom();
    await raw.insertOne({ address: wallet.address, email: 'old@example.test' });
    const { insertedId } = await raw.insertOne({ address: wallet.address.toLowerCase() });
    assert.equal(String((await login(wallet))._id), String(insertedId));
  });
});
