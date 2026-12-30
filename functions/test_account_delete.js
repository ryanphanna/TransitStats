const assert = require('node:assert/strict');
const { linkLimitId, codeLimitId } = require('./lib/email-limits');

const limitKeys = email => [`emailLimits/${linkLimitId(email)}`, `emailLimits/${codeLimitId(email)}`];
const test = require('node:test');
const {
  createAccountDeleter,
  USER_ID_COLLECTIONS,
  UID_DOC_COLLECTIONS,
  PHONE_DOC_COLLECTIONS,
  BATCH_SIZE,
} = require('./lib/account-delete');
const { createDeleteAccountHandler } = require('./delete-account');

function applyChange(current, value) {
  const next = { ...current };
  for (const [key, change] of Object.entries(value)) {
    const kind = change?.constructor?.name;
    if (kind === 'DeleteTransform') delete next[key];
    else if (kind === 'ServerTimestampTransform') next[key] = 'SERVER_TS';
    else next[key] = change;
  }
  return next;
}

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
      const ops = [];
      return {
        delete(reference) { ops.push(() => data.delete(`${reference.collection}/${reference.id}`)); },
        set(reference, value, options = {}) {
          ops.push(() => {
            const key = `${reference.collection}/${reference.id}`;
            data.set(key, applyChange(options.merge ? (data.get(key) || {}) : {}, value));
          });
        },
        async commit() {
          if (commits >= failCommitAfter) throw new Error('simulated outage');
          commits += 1;
          assert.ok(ops.length <= BATCH_SIZE, `batch of ${ops.length} is over ${BATCH_SIZE}`);
          batchSizes.push(ops.length);
          ops.forEach(op => op());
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
    seed[`smsWelcomes/${phone}`] = { at: 1 };
    seed[`allowedUsers/${uid}@example.com`] = { email: `${uid}@example.com`, phone };
  }
  // A second invite carrying my phone, under an email that isn't the link's.
  seed['allowedUsers/me-old@example.com'] = { email: 'me-old@example.com', phone: '+15195550101' };
  for (let i = 0; i < myTrips; i++) seed[`trips/me-extra-${i}`] = { userId: 'me' };
  for (const uid of ['me', 'other']) limitKeys(`${uid}@example.com`).forEach(key => { seed[key] = { sentAt: [1] }; });
  for (const uid of ['me', 'other']) seed[`signInLinks/${uid}`] = { email: `${uid}@example.com` };
  // Named one by one, not from the exported lists, so dropping one there fails here.
  for (const uid of ['me', 'other']) {
    seed[`importRequests/${uid}-req`] = { userId: uid, text: 'made-up request' };
    seed[`mlShadowGrades/2026-01-01__${uid}`] = { userId: uid };
    seed[`passShares/${uid}share1`] = { ownerId: uid, year: 2025 };
    seed[`passShares/${uid}share2`] = { ownerId: uid, year: 2026 };
    // Started on numbers that never got linked.
    seed[`phoneLinkVerification/unlinked-${uid}`] = { userId: uid, email: `${uid}@example.com` };
    seed[`smsVerification/pending-${uid}`] = { email: `${uid}@example.com` };
  }
  seed['networkGraph/global_ttc_504'] = { agency: 'TTC', global: true };
  return seed;
}

function keysFor(db, owner, phone) {
  return [...db.data.entries()]
    .filter(([key, value]) => value?.userId === owner || value?.uid === owner || value?.ownerId === owner
      || value?.email === `${owner}@example.com`
      || key.endsWith(`/${owner}`) || key.endsWith(`/web:${owner}`) || key.endsWith(`/${phone}`)
      || value?.phone === phone || key.startsWith(`allowedUsers/${owner}`)
      || key.startsWith(`usernames/${owner}-`))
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
  assert.equal(result.counts.usernamesReleased, 1);
  // Left: the STOP record, and the username, kept reserved with no owner.
  assert.deepEqual(keysFor(db, 'me', '+15195550101').sort(), ['smsOptOuts/+15195550101', 'usernames/me-name']);
  assert.deepEqual(db.data.get('usernames/me-name'), { type: 'emoji', released: true, releasedAt: 'SERVER_TS' });
  // The invite is gone: by email, and any other entry carrying the phone.
  assert.equal(db.data.has('allowedUsers/me@example.com'), false);
  assert.equal(db.data.has('allowedUsers/me-old@example.com'), false);
  assert.equal(db.data.has('smsWelcomes/+15195550101'), false);
  limitKeys('me@example.com').forEach(key => assert.equal(db.data.has(key), false));
  limitKeys('other@example.com').forEach(key => assert.ok(db.data.has(key)));
  assert.deepEqual(keysFor(db, 'other', '+15195550202').sort(), otherBefore);
  assert.deepEqual(db.data.get('usernames/other-name'), { uid: 'other', type: 'emoji' });
  assert.ok(db.data.has('allowedUsers/other@example.com'));
  assert.ok(db.data.has('networkGraph/global_ttc_504'), 'shared graphs stay');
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
  assert.deepEqual(keysFor(healthy, 'me', '+15195550101').sort(), ['smsOptOuts/+15195550101', 'usernames/me-name']);
  assert.equal(healthy.data.get('usernames/me-name').released, true);
  assert.equal(healthy.data.has('signInLinks/me'), false, 'found by the linked phone\'s email alone');

  // And once more, with nothing left (Auth user already gone).
  const again = await createAccountDeleter({ db: healthy, adminAuth }).deleteAccount({ uid: 'me' });
  assert.equal(again.status, 'deleted');
  assert.equal(again.counts.trips, 0);
});

test('admin accounts are refused and nothing is deleted', async () => {
  const seed = seedTwoRiders({ myTrips: 0 });
  seed['allowedUsers/me@example.com'] = { email: 'me@example.com', phone: '+15195550101', isAdmin: true };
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

test('an unverified email never removes the invite for that address', async () => {
  const seed = seedTwoRiders({ myTrips: 0 });
  seed['allowedUsers/victim@example.com'] = { email: 'victim@example.com' };
  const db = createFakeDb(seed);
  await createAccountDeleter({ db, adminAuth: createAdminAuth() }).deleteAccount({
    uid: 'me', email: 'victim@example.com', emailVerified: false,
  });
  assert.ok(db.data.has('allowedUsers/victim@example.com'));
});

test('the deleteAccount endpoint uses the token uid, never the body', async () => {
  const calls = [];
  const handler = createDeleteAccountHandler({
    adminAuth: {
      async verifyIdToken(token) {
        if (token !== 'good') throw new Error('bad token');
        return { uid: 'me', email: 'me@example.com', email_verified: true };
      },
    },
    async deleteAccount(caller) {
      calls.push(caller);
      return { status: 'deleted' };
    },
    log: { error() {} },
  });
  const res = () => {
    const r = { statusCode: 200, body: null, headers: {} };
    r.set = (k, v) => { r.headers[k] = v; return r; };
    r.status = code => { r.statusCode = code; return r; };
    r.json = body => { r.body = body; return r; };
    r.send = body => { r.body = body; return r; };
    return r;
  };

  const noToken = res();
  await handler({ method: 'POST', headers: {}, body: { uid: 'other' } }, noToken);
  assert.equal(noToken.statusCode, 401);

  const badToken = res();
  await handler({ method: 'POST', headers: { authorization: 'Bearer nope' }, body: {} }, badToken);
  assert.equal(badToken.statusCode, 401);
  assert.equal(calls.length, 0);

  const ok = res();
  await handler({ method: 'POST', headers: { authorization: 'Bearer good' }, body: { uid: 'other' } }, ok);
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(calls, [{ uid: 'me', email: 'me@example.com', emailVerified: true }]);
});
