const test = require('node:test');
const assert = require('node:assert');
const { redeemInviteCode } = require('./lib/invite-codes');

const FieldValue = { serverTimestamp: () => 'now' };
function fakeDb(docs) {
  const store = new Map(Object.entries(docs));
  const ref = (col, id) => ({ key: `${col}/${id}` });
  const snap = key => ({ exists: store.has(key), data: () => store.get(key) });
  return {
    store,
    collection: col => ({ doc: id => ref(col, id) }),
    runTransaction: async fn => fn({
      get: async r => snap(r.key),
      update: (r, v) => store.set(r.key, { ...store.get(r.key), ...v }),
      set: (r, v) => store.set(r.key, v),
    }),
  };
}

test('a code with uses left lets an email in and spends one use', async () => {
  const db = fakeDb({ 'inviteCodes/FRIENDS': { usesLeft: 2 } });
  assert.strictEqual(await redeemInviteCode({ db, FieldValue, code: ' friends ', email: 'New@Example.com' }), 'ok');
  assert.strictEqual(db.store.get('inviteCodes/FRIENDS').usesLeft, 1);
  assert.deepStrictEqual(db.store.get('allowedUsers/new@example.com'), { email: 'new@example.com', isAdmin: false, inviteCode: 'FRIENDS', updatedAt: 'now' });
});

test('a used-up or unknown code lets nobody in', async () => {
  const db = fakeDb({ 'inviteCodes/FRIENDS': { usesLeft: 0 } });
  assert.strictEqual(await redeemInviteCode({ db, FieldValue, code: 'FRIENDS', email: 'a@b.co' }), 'used-up');
  assert.strictEqual(await redeemInviteCode({ db, FieldValue, code: 'NOPE', email: 'a@b.co' }), 'unknown');
  assert.strictEqual(db.store.has('allowedUsers/a@b.co'), false);
});

test('someone already on the list spends no use, and an invite never makes an admin', async () => {
  const db = fakeDb({ 'inviteCodes/FRIENDS': { usesLeft: 1 }, 'allowedUsers/boss@x.co': { isAdmin: true } });
  assert.strictEqual(await redeemInviteCode({ db, FieldValue, code: 'FRIENDS', email: 'boss@x.co' }), 'already');
  assert.strictEqual(db.store.get('inviteCodes/FRIENDS').usesLeft, 1);
  assert.strictEqual(db.store.get('allowedUsers/boss@x.co').isAdmin, true);
});

test('a bad email is refused before the code is looked at', async () => {
  const db = fakeDb({ 'inviteCodes/FRIENDS': { usesLeft: 1 } });
  assert.strictEqual(await redeemInviteCode({ db, FieldValue, code: 'FRIENDS', email: 'not-an-email' }), 'bad-email');
  assert.strictEqual(db.store.get('inviteCodes/FRIENDS').usesLeft, 1);
});
