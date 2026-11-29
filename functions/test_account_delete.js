const assert = require('node:assert/strict');
const test = require('node:test');
const {
  createAccountDeleter,
  USER_ID_COLLECTIONS,
  UID_DOC_COLLECTIONS,
  PHONE_DOC_COLLECTIONS,
  BATCH_SIZE,
} = require('./lib/account-delete');

// Minimal Firestore stand-in: docs live under "collection/id" keys.
function createFakeDb(seed = {}, { failCommitAfter = Infinity } = {}) {
  const data = new Map(Object.entries(seed));
  let commits = 0;
  const batchSizes = [];
  const ref = (collection, id) => ({
    collection, id,
    async get() {
      const value = data.get(`${collection}/${id}`);
      return { exists: value !== undefined, data: () => value };
    },
  });
  const query = (collection, field, value, max = Infinity) => ({
    limit(n) { return query(collection, field, value, n); },
    async get() {
      const docs = [...data.entries()]
        .filter(([key, item]) => key.startsWith(`${collection}/`) && item?.[field] === value)
        .slice(0, max)
        .map(([key, item]) => {
          const id = key.slice(collection.length + 1);
          return { id, ref: ref(collection, id), data: () => item };
        });
      return { empty: docs.length === 0, docs };
    },
  });
  return {
    data,
    batchSizes,
    collection(name) {
      return {
        doc: id => ref(name, id),
        where: (field, op, value) => {
          assert.equal(op, '==');
          return query(name, field, value);
        },
      };
    },
    batch() {
      const deletes = [];
      return {
        delete(reference) { deletes.push(`${reference.collection}/${reference.id}`); },
        async commit() {
          if (commits >= failCommitAfter) throw new Error('simulated outage');
          commits += 1;
          assert.ok(deletes.length <= BATCH_SIZE, `batch of ${deletes.length} is over ${BATCH_SIZE}`);
          batchSizes.push(deletes.length);
          deletes.forEach(key => data.delete(key));
        },
      };
    },
  };
}

function createAdminAuth(users = ['me', 'other']) {
  const existing = new Set(users);
  return {
    existing,
    async deleteUser(uid) {
      if (!existing.has(uid)) {
        const error = new Error('no user');
        error.code = 'auth/user-not-found';
        throw error;
      }
      existing.delete(uid);
    },
  };
}

// Both riders get a doc in every per-user collection, plus extra trips for "me"
// so trip deletion needs several batches.
function seedTwoRiders({ myTrips = 950 } = {}) {
  const seed = {};
  for (const [uid, phone] of [['me', '+15195550101'], ['other', '+15195550202']]) {
    USER_ID_COLLECTIONS.forEach(name => { seed[`${name}/${uid}-1`] = { userId: uid }; });
    UID_DOC_COLLECTIONS.forEach(name => { seed[`${name}/${uid}`] = { userId: uid }; });
    seed[`usernames/${uid}-name`] = { uid, type: 'emoji' };
    seed[`phoneNumbers/${phone}`] = { userId: uid, email: `${uid}@example.com`, loginConfirmed: true };
    PHONE_DOC_COLLECTIONS.forEach(name => {
      seed[`${name}/${phone}`] = { phone };
      seed[`${name}/web:${uid}`] = { phone: `web:${uid}` };
    });
    seed[`smsOptOuts/${phone}`] = { reason: 'twilio-21610' };
  }
  for (let i = 0; i < myTrips; i++) seed[`trips/me-extra-${i}`] = { userId: 'me' };
  seed['networkGraph/global_ttc_504'] = { agency: 'TTC', global: true };
  seed['allowedUsers/me@example.com'] = { email: 'me@example.com' };
  return seed;
}

function keysFor(db, owner, phone) {
  return [...db.data.entries()]
    .filter(([key, value]) => value?.userId === owner || value?.uid === owner
      || key.endsWith(`/${owner}`) || key.endsWith(`/web:${owner}`) || key.endsWith(`/${phone}`))
    .map(([key]) => key);
}

test('deletes every per-user doc for the caller and nothing of anyone else', async () => {
  const db = createFakeDb(seedTwoRiders());
  const adminAuth = createAdminAuth();
  const otherBefore = keysFor(db, 'other', '+15195550202').sort();
  assert.ok(otherBefore.length > 20);

  const result = await createAccountDeleter({ db, adminAuth }).deleteAccount({
    uid: 'me', email: 'me@example.com', emailVerified: true,
  });

  assert.equal(result.status, 'deleted');
  assert.equal(result.counts.trips, 951);
  assert.equal(result.counts.phoneNumbers, 1);
  assert.deepEqual(keysFor(db, 'me', '+15195550101').sort(), ['smsOptOuts/+15195550101']);
  assert.deepEqual(keysFor(db, 'other', '+15195550202').sort(), otherBefore);
  assert.ok(db.data.has('networkGraph/global_ttc_504'), 'shared graphs stay');
  assert.ok(db.data.has('allowedUsers/me@example.com'), 'the invite list is admin-managed');
  assert.equal(adminAuth.existing.has('me'), false);
  assert.equal(adminAuth.existing.has('other'), true);
  assert.ok(Math.max(...db.batchSizes) <= BATCH_SIZE);
});

test('a retry after a partial failure finishes the job', async () => {
  const seed = seedTwoRiders();
  const failing = createFakeDb(seed, { failCommitAfter: 2 });
  const adminAuth = createAdminAuth();
  await assert.rejects(
    createAccountDeleter({ db: failing, adminAuth }).deleteAccount({ uid: 'me' }),
    /simulated outage/,
  );
  assert.equal(adminAuth.existing.has('me'), true, 'the Auth user goes last, so the rider can retry');

  // Same data, healthy database.
  const healthy = createFakeDb(Object.fromEntries(failing.data));
  const result = await createAccountDeleter({ db: healthy, adminAuth }).deleteAccount({ uid: 'me' });
  assert.equal(result.status, 'deleted');
  assert.deepEqual(keysFor(healthy, 'me', '+15195550101'), ['smsOptOuts/+15195550101']);

  // And once more, with nothing left (Auth user already gone).
  const again = await createAccountDeleter({ db: healthy, adminAuth }).deleteAccount({ uid: 'me' });
  assert.equal(again.status, 'deleted');
  assert.equal(again.counts.trips, 0);
});

test('admin accounts are refused and nothing is deleted', async () => {
  const seed = seedTwoRiders({ myTrips: 0 });
  seed['allowedUsers/me@example.com'] = { email: 'me@example.com', isAdmin: true };
  const db = createFakeDb(seed);
  const adminAuth = createAdminAuth();
  const before = db.data.size;

  const result = await createAccountDeleter({ db, adminAuth }).deleteAccount({
    uid: 'me', email: 'me@example.com', emailVerified: true,
  });

  assert.equal(result.status, 'admin');
  assert.equal(db.data.size, before);
  assert.equal(adminAuth.existing.has('me'), true);
});

test('an admin flag on the profile also blocks deletion', async () => {
  const seed = seedTwoRiders({ myTrips: 0 });
  seed['profiles/me'] = { userId: 'me', isAdmin: true };
  const db = createFakeDb(seed);
  const result = await createAccountDeleter({ db, adminAuth: createAdminAuth() }).deleteAccount({ uid: 'me' });
  assert.equal(result.status, 'admin');
});

test('needs a uid', async () => {
  const db = createFakeDb({});
  await assert.rejects(createAccountDeleter({ db, adminAuth: createAdminAuth() }).deleteAccount({ uid: '' }));
});
