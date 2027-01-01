/**
 * Tests for the saved public profile copy (functions/lib/public-profile-cache.js)
 * and how the publicProfile endpoint uses it.
 * Run with: TZ=UTC node --test test_public_profile_cache.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const cache = require('./lib/public-profile-cache');

// A small in-memory Firestore: docs by "collection/id", equality where(), transactions.
function fakeDb(seed = {}) {
  const docs = new Map(Object.entries(seed).map(([path, data]) => [path, structuredClone(data)]));
  const reads = [];
  const snap = (path) => {
    const data = docs.get(path);
    return { exists: data !== undefined, id: path.split('/')[1], data: () => (data === undefined ? undefined : structuredClone(data)) };
  };
  const docRef = (name, id) => {
    const path = `${name}/${id}`;
    return {
      path,
      get: async () => { reads.push(path); return snap(path); },
      set: async (data) => { docs.set(path, structuredClone(data)); },
      update: async (data) => {
        if (!docs.has(path)) { const err = new Error('5 NOT_FOUND: No document to update'); err.code = 5; throw err; }
        docs.set(path, { ...docs.get(path), ...structuredClone(data) });
      },
      delete: async () => { docs.delete(path); },
    };
  };
  const query = (name, filters = [], max = Infinity) => ({
    where: (field, _op, value) => query(name, [...filters, [field, value]], max),
    limit: (n) => query(name, filters, n),
    get: async () => {
      reads.push(`${name}?${filters.map(f => f.join('=')).join('&')}`);
      const matched = [...docs.entries()]
        .filter(([path]) => path.startsWith(`${name}/`))
        .filter(([, data]) => filters.every(([field, value]) => data[field] === value))
        .slice(0, max)
        .map(([path]) => snap(path));
      return { size: matched.length, docs: matched, forEach: fn => matched.forEach(fn) };
    },
  });
  return {
    docs,
    reads,
    collection: (name) => ({ doc: (id) => docRef(name, id), ...query(name) }),
    runTransaction: async (fn) => {
      const writes = [];
      const result = await fn({
        get: (ref) => ref.get(),
        set: (ref, data) => writes.push(() => ref.set(data)),
      });
      for (const write of writes) await write();
      return result;
    },
  };
}

function loadPublicProfile(db, profiles) {
  const modulePath = require.resolve('./lib/public-profile');
  delete require.cache[modulePath];
  const dbModule = {
    db,
    getUserProfile: async (uid) => profiles[uid] ?? null,
    getStopsLibrary: async () => [],
  };
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (parent && parent.id === modulePath) {
      if (request === './db') return dbModule;
      if (request === './logger') return { error: () => {}, info: () => {}, warn: () => {} };
      if (request === 'firebase-functions/v2/https') return { onRequest: (_opts, handler) => handler };
    }
    return originalLoad(request, parent, isMain);
  };
  try {
    return require('./lib/public-profile');
  } finally {
    Module._load = originalLoad;
  }
}

function mockRes() {
  const res = { statusCode: null, body: null, headers: {} };
  res.set = (k, v) => { res.headers[k] = v; return res; };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  res.send = (body) => { res.body = body; return res; };
  return res;
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function trip(id, startMsAgo, extra = {}) {
  return [`trips/${id}`, {
    userId: 'u1',
    agency: 'TTC',
    route: '501',
    duration: 20,
    startTime: new Date(Date.now() - startMsAgo).toISOString(),
    endTime: new Date(Date.now() - startMsAgo + 20 * 60 * 1000).toISOString(),
    boardingLocation: { lat: 43.6 + startMsAgo / 1e12, lng: -79.4 },
    exitLocation: { lat: 43.7, lng: -79.3 },
    ...extra,
  }];
}

function seed(...trips) {
  return {
    'usernames/r': { uid: 'u1' },
    'usernames/gone': { released: true },
    ...Object.fromEntries(trips),
  };
}

async function get(mod, user, query = {}) {
  const res = mockRes();
  await mod.publicProfile({ method: 'GET', query: { user, ...query } }, res);
  return res;
}

const tripQueries = db => db.reads.filter(r => r.startsWith('trips?')).length;

test('cache: a missing copy is a miss and marking it changed creates nothing', async () => {
  const db = fakeDb();
  assert.equal(await cache.readPublicProfileCache(db, 'u1'), null);
  assert.equal(await cache.markPublicProfileCacheDirty(db, 'u1'), false);
  assert.equal(db.docs.has('publicProfileCache/u1'), false);
});

test('cache: a saved copy is served until it is marked changed', async () => {
  const db = fakeDb();
  const now = Date.now();
  await cache.writePublicProfileCache(db, 'u1', { totalTrips: 3 }, { computedAt: now - 1000 });
  assert.deepEqual(await cache.readPublicProfileCache(db, 'u1', now), { totalTrips: 3 });
  assert.equal(await cache.markPublicProfileCacheDirty(db, 'u1', now), true);
  assert.equal(await cache.readPublicProfileCache(db, 'u1', now), null);
  // Already marked: a second change (e.g. the next imported row) does not write again.
  assert.equal(await cache.markPublicProfileCacheDirty(db, 'u1', now + 1), false);
});

test('cache: a change marked after the reads started keeps the new copy marked changed', async () => {
  const db = fakeDb();
  const readsStarted = Date.now() - 5000;
  await cache.writePublicProfileCache(db, 'u1', { totalTrips: 1 }, { computedAt: readsStarted - 60000 });
  await cache.markPublicProfileCacheDirty(db, 'u1', readsStarted + 100); // trip written mid-compute
  await cache.writePublicProfileCache(db, 'u1', { totalTrips: 2 }, { computedAt: readsStarted });
  assert.equal(await cache.readPublicProfileCache(db, 'u1'), null);
  assert.equal(await cache.isPublicProfileCacheStale(db, 'u1'), true);

  // A change marked before the reads started is in the new copy.
  await cache.writePublicProfileCache(db, 'u1', { totalTrips: 3 }, { computedAt: readsStarted + 200 });
  assert.deepEqual(await cache.readPublicProfileCache(db, 'u1'), { totalTrips: 3 });
  assert.equal(await cache.isPublicProfileCacheStale(db, 'u1'), false);
});

test('cache: old versions, expired copies and passed validUntil are misses', async () => {
  const now = Date.now();
  const db = fakeDb({
    'publicProfileCache/old': { version: cache.CACHE_VERSION - 1, payloadJson: '{}', computedAt: now },
    'publicProfileCache/stale': { version: cache.CACHE_VERSION, payloadJson: '{}', computedAt: now - cache.MAX_AGE_MS - 1 },
    'publicProfileCache/active': { version: cache.CACHE_VERSION, payloadJson: '{}', computedAt: now - 1000, validUntil: now - 1 },
    'publicProfileCache/ok': { version: cache.CACHE_VERSION, payloadJson: '{"a":1}', computedAt: now - 1000, validUntil: now + 1000 },
  });
  assert.equal(await cache.readPublicProfileCache(db, 'old', now), null);
  assert.equal(await cache.readPublicProfileCache(db, 'stale', now), null);
  assert.equal(await cache.readPublicProfileCache(db, 'active', now), null);
  assert.deepEqual(await cache.readPublicProfileCache(db, 'ok', now), { a: 1 });
});

test('cache: a background rebuild never recreates a deleted copy', async () => {
  const db = fakeDb();
  const saved = await cache.writePublicProfileCache(db, 'u1', { a: 1 }, { computedAt: Date.now(), onlyIfExists: true });
  assert.equal(saved, false);
  assert.equal(db.docs.has('publicProfileCache/u1'), false);
});

test('publicProfile: the second view is served from the saved copy with the same answer', async () => {
  const db = fakeDb(seed(trip('t1', 2 * DAY), trip('t2', 10 * DAY)));
  const mod = loadPublicProfile(db, { u1: { isPublic: true, username: 'r', displayName: 'R' } });

  const first = await get(mod, 'r');
  assert.equal(first.statusCode, 200);
  assert.equal(tripQueries(db), 1);
  assert.ok(db.docs.has('publicProfileCache/u1'));

  const second = await get(mod, 'r');
  assert.equal(tripQueries(db), 1, 'served without reading trips again');
  assert.deepEqual(second.body, first.body);
  assert.deepEqual(Object.keys(second.body), [
    'displayName', 'username', 'canonicalUsername', 'emoji', 'defaultAgency', 'mapStopMode',
    'totalTrips', 'totalHours', 'thisMonth', 'thisWeek', 'daysRidden', 'agencies', 'routes',
    'countries', 'period', 'periodLabel', 'firstTripAt', 'lastTripAt', 'points',
  ]);
  assert.equal(second.body.totalTrips, 2);
  assert.equal(second.body.thisWeek, 1);
  assert.equal(second.body.thisMonth, 2);
  assert.equal(second.body.points.length, 3);

  // includePoints=0 is served from the same copy.
  const noPoints = await get(mod, 'r', { includePoints: '0' });
  assert.equal(tripQueries(db), 1);
  assert.deepEqual(noPoints.body.points, []);
  assert.equal(noPoints.body.totalTrips, 2);
});

test('publicProfile: a trip change makes the next view recount', async () => {
  const db = fakeDb(seed(trip('t1', 2 * DAY)));
  const mod = loadPublicProfile(db, { u1: { isPublic: true, username: 'r' } });
  assert.equal((await get(mod, 'r')).body.totalTrips, 1);

  const [path, data] = trip('t2', 3 * HOUR);
  db.docs.set(path, data);
  await new Promise(resolve => setTimeout(resolve, 3));
  await cache.markPublicProfileCacheDirty(db, 'u1'); // what the trips trigger does
  await new Promise(resolve => setTimeout(resolve, 3));

  const after = await get(mod, 'r');
  assert.equal(after.body.totalTrips, 2);
  assert.equal(tripQueries(db), 2);
  // The recount saved a clean copy again.
  await get(mod, 'r');
  assert.equal(tripQueries(db), 2);
});

test('publicProfile: the 7- and 30-day counts are recounted at view time from the saved copy', async () => {
  const now = Date.now();
  const payload = {
    totalTrips: 2, totalHours: 1, daysRidden: 2, agencies: 1, routes: 1, countries: 1,
    recentStarts: [now - 6 * DAY, now - 9 * DAY], points: [],
  };
  const db = fakeDb({
    ...seed(),
    'publicProfileCache/u1': { version: cache.CACHE_VERSION, payloadJson: JSON.stringify(payload), computedAt: now - 1000 },
  });
  const mod = loadPublicProfile(db, { u1: { isPublic: true, username: 'r' } });
  const res = await get(mod, 'r');
  assert.equal(tripQueries(db), 0);
  assert.equal(res.body.thisWeek, 1);
  assert.equal(res.body.thisMonth, 2);
});

test('publicProfile: an unfinished trip starts counting at six hours even with no new write', async () => {
  const db = fakeDb(seed(trip('t1', 2 * DAY), trip('active', 5 * HOUR, { endTime: null })));
  const mod = loadPublicProfile(db, { u1: { isPublic: true, username: 'r' } });
  assert.equal((await get(mod, 'r')).body.totalTrips, 1);
  const saved = db.docs.get('publicProfileCache/u1');
  const startMs = Date.now() - 5 * HOUR;
  assert.ok(Math.abs(saved.validUntil - (startMs + 6 * HOUR)) < 5000);
});

test('publicProfile: an open Amtrak ride starts counting at seven days', async () => {
  const db = fakeDb(seed(trip('t1', 2 * DAY), trip('active', 30 * HOUR, { endTime: null, agency: 'Amtrak' })));
  const mod = loadPublicProfile(db, { u1: { isPublic: true, username: 'r' } });
  assert.equal((await get(mod, 'r')).body.totalTrips, 1);
  const saved = db.docs.get('publicProfileCache/u1');
  assert.ok(Math.abs(saved.validUntil - (Date.now() - 30 * HOUR + 7 * DAY)) < 5000);
});

test('publicProfile: released names are 404 and private profiles 403 even with a saved copy', async () => {
  const now = Date.now();
  const db = fakeDb({
    ...seed(),
    'usernames/p': { uid: 'u2' },
    'publicProfileCache/u1': { version: cache.CACHE_VERSION, payloadJson: '{"totalTrips":9,"points":[]}', computedAt: now },
    'publicProfileCache/u2': { version: cache.CACHE_VERSION, payloadJson: '{"totalTrips":9,"points":[]}', computedAt: now },
  });
  const mod = loadPublicProfile(db, { u1: { isPublic: true }, u2: { isPublic: false } });
  assert.equal((await get(mod, 'gone')).statusCode, 404);
  assert.equal((await get(mod, 'nobody')).statusCode, 404);
  assert.equal((await get(mod, 'p')).statusCode, 403);
});

test('publicProfile: a failing cache never fails the request', async () => {
  const db = fakeDb(seed(trip('t1', 2 * DAY)));
  db.runTransaction = async () => { throw new Error('contention'); };
  const mod = loadPublicProfile(db, { u1: { isPublic: true, username: 'r' } });
  const res = await get(mod, 'r');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.totalTrips, 1);
});

test('rebuildPublicProfileCache: rebuilds public and private copies, and drops one with no rider', async () => {
  const db = fakeDb(seed(trip('t1', 2 * DAY)));
  const mod = loadPublicProfile(db, { u1: { isPublic: true }, u2: { isPublic: false } });
  await cache.writePublicProfileCache(db, 'u1', { totalTrips: 0 }, { computedAt: Date.now() - 10000 });
  await cache.markPublicProfileCacheDirty(db, 'u1', Date.now() - 5000);
  db.docs.set('publicProfileCache/u2', { version: cache.CACHE_VERSION, payloadJson: '{}', computedAt: 0, dirty: true, dirtyAt: 1 });

  assert.equal(await mod.rebuildPublicProfileCache('u1'), 'rebuilt');
  assert.equal((await cache.readPublicProfileCache(db, 'u1')).totalTrips, 1);
  assert.equal(await mod.rebuildPublicProfileCache('u2'), 'rebuilt'); // their own dashboard reads it
  db.docs.set('publicProfileCache/u3', { version: cache.CACHE_VERSION, payloadJson: '{}', computedAt: 0 });
  assert.equal(await mod.rebuildPublicProfileCache('u3'), 'deleted');
  assert.equal(db.docs.has('publicProfileCache/u3'), false);
});

// Loads functions/index.js with the database, profile module and finalization stubbed,
// so the real trigger code runs against the in-memory database. The triggers require
// their modules when they run, so the stubs stay in place until the next loadIndex.
const indexStubs = {};
const realLoad = Module._load;
Module._load = function stubbedLoad(request, parent, isMain) {
  if (parent && parent.id === require.resolve('./index')) {
    if (request === 'firebase-admin/firestore') return { getFirestore: () => indexStubs.db };
    if (request === 'firebase-admin/app') return { getApps: () => [{}], initializeApp: () => {} };
    if (request === './lib/public-profile') return indexStubs.publicProfile;
    if (request === './lib/finalization') return indexStubs.finalization;
  }
  return realLoad(request, parent, isMain);
};

function loadIndex(db, { publicProfile, finalization }) {
  Object.assign(indexStubs, { db, publicProfile, finalization });
  delete require.cache[require.resolve('./index')];
  delete process.env.FUNCTION_TARGET;
  return require('./index');
}

function tripEvent(before, after) {
  const doc = d => ({ data: () => d });
  return { params: { tripId: 't1' }, data: { before: doc(before), after: { ...doc(after), ref: { update: async () => {} } } } };
}

const noFinalization = { timezoneUpdateAfterAgencyChange: () => null, runPostEndFinalization: async () => { await new Promise(r => setTimeout(r, 5)); } };

async function cleanCopy(db, computedAt = Date.now() - 10000) {
  await cache.writePublicProfileCache(db, 'u1', { totalTrips: 0 }, { computedAt });
}

test('onTripFinalized: a finished trip rebuilds the saved copy right away', async () => {
  const db = fakeDb(seed(trip('t1', 2 * DAY)));
  const real = loadPublicProfile(db, { u1: { isPublic: true } });
  await cleanCopy(db);
  const index = loadIndex(db, { publicProfile: real, finalization: noFinalization });
  const [, data] = trip('t1', 2 * DAY);
  await index.onTripFinalized.run(tripEvent({ ...data, endTime: null }, data));
  assert.equal(await cache.isPublicProfileCacheStale(db, 'u1'), false);
  assert.equal((await cache.readPublicProfileCache(db, 'u1')).totalTrips, 1);
});

test('onTripFinalized: a rebuild error does not fail finalization and the next view recomputes', async () => {
  const db = fakeDb(seed(trip('t1', 2 * DAY)));
  await cleanCopy(db);
  const finalized = [];
  const index = loadIndex(db, {
    publicProfile: { rebuildPublicProfileCache: async () => { throw new Error('boom'); } },
    finalization: { ...noFinalization, runPostEndFinalization: async t => { finalized.push(t.id); } },
  });
  const [, data] = trip('t1', 2 * DAY);
  await index.onTripFinalized.run(tripEvent({ ...data, endTime: null }, data));
  assert.deepEqual(finalized, ['t1']);
  // Still marked changed, so the view-time fallback recomputes.
  assert.equal(await cache.readPublicProfileCache(db, 'u1'), null);
});

test('onPrestoTransactionWritten: an import burst marks once and never rebuilds per row', async () => {
  const db = fakeDb(seed(trip('t1', 2 * DAY)));
  await cleanCopy(db);
  let rebuilds = 0;
  const index = loadIndex(db, {
    publicProfile: { rebuildPublicProfileCache: async () => { rebuilds += 1; return 'rebuilt'; } },
    finalization: noFinalization,
  });
  db.docs.get('publicProfileCache/u1'); // seeded copy exists
  const writesBefore = db.reads.length;
  for (let i = 0; i < 200; i++) {
    await index.onPrestoTransactionWritten.run({ data: { before: { data: () => undefined }, after: { data: () => ({ userId: 'u1' }) } } });
  }
  assert.equal(rebuilds, 0);
  assert.equal(await cache.isPublicProfileCacheStale(db, 'u1'), true);
  assert.ok(db.reads.length > writesBefore); // sanity: the triggers ran
  // The first row marked it; the other 199 saw it already marked.
  assert.equal(db.docs.get('publicProfileCache/u1').dirty, true);
});

test('index: every exported function is mapped and no scheduled function remains', () => {
  const index = loadIndex(fakeDb(), { publicProfile: {}, finalization: noFinalization });
  assert.equal(index.rebuildPublicProfileCaches, undefined);
  const exported = Object.keys(index).sort();
  assert.deepEqual(exported, [
    'api', 'atlasRoutes', 'atlasStops', 'atlasStopsMeta', 'authSession', 'deleteAccount', 'myMap',
    'onInvitePhoneWritten', 'onPrestoTransactionWritten', 'onProfileNameChanged', 'onStopCreated',
    'onTripFinalized', 'passPage', 'passPreview', 'publicProfile', 'publicProfileOg', 'publicProfilePage', 'sms',
  ]);
});

test('yearly totals are the same fresh and saved, and the public answer never has them or a stop name', async () => {
  const db = fakeDb({
    ...seed(trip('t1', 2 * DAY, { startStopName: 'Maple Station', endStopName: 'Birch Ave' }), trip('t2', 400 * DAY, { startStopName: 'Maple Stn' })),
    'stops/s1': { name: 'Maple Station', aliases: ['Maple Stn'], agency: 'TTC', lat: 43.6, lng: -79.4 },
  });
  const mod = loadPublicProfile(db, { u1: { isPublic: true, username: 'r' } });
  const fresh = await mod.loadRideData('u1');
  const saved = await mod.loadRideData('u1');
  assert.equal(tripQueries(db), 1);
  assert.deepEqual(saved.periods, fresh.periods);
  assert.equal(fresh.periods.all.trips, 2);
  assert.deepEqual(fresh.periods.all.topStops[0], { name: 'Maple Station', count: 2 });

  const fromSaved = await get(mod, 'r');
  await mod.loadRideData('u1', { fresh: true });
  db.docs.delete('publicProfileCache/u1');
  const answers = [fromSaved, await get(mod, 'r'), await get(mod, 'r', { period: 'year' }), await get(mod, 'r', { resolveStops: '0' })];
  for (const { statusCode, body } of answers) {
    assert.equal(statusCode, 200);
    assert.ok(!('periods' in body));
    assert.doesNotMatch(JSON.stringify(body), /Maple|Birch|topStops/);
  }
  // A picture for one year or month does none of this work.
  const range = mod.periodRange('year');
  assert.ok(!('periods' in (await mod.computePublicProfileData('u1', { range })).data));
});

test('rides\' stops are the same fresh and saved, and the public answer has no ride id or typed name', async () => {
  const db = fakeDb({
    ...seed(trip('SecretRideId', 2 * DAY, { startStopName: 'Mapel Stn', endStopName: 'Typed Corner' })),
    'stops/s1': { name: 'Maple Station', aliases: ['Mapel Stn'], agency: 'TTC', lat: 43.6, lng: -79.4 },
  });
  const mod = loadPublicProfile(db, { u1: { isPublic: true, username: 'r' } });
  const fresh = await mod.loadRideData('u1');
  const saved = await mod.loadRideData('u1');
  assert.equal(tripQueries(db), 1);
  assert.deepEqual(saved, fresh);
  assert.deepEqual(fresh.rideStops, {
    places: [['Maple Station', 43.6, -79.4], ['Typed Corner', 43.7, -79.3]],
    rides: { SecretRideId: [0, 1] },
  });

  const fromSaved = await get(mod, 'r', { rides: '1' });
  db.docs.delete('publicProfileCache/u1');
  const computed = await get(mod, 'r', { rides: '1' });
  assert.equal(fromSaved.body.points.length, 2);
  assert.deepEqual(computed.body, fromSaved.body);
  const answers = [fromSaved, computed, await get(mod, 'r', { period: 'year' }), await get(mod, 'r', { resolveStops: '0' })];
  for (const { statusCode, body } of answers) {
    assert.equal(statusCode, 200);
    assert.doesNotMatch(JSON.stringify(body), /rideStops|SecretRideId|Mapel|Maple|Typed/);
  }
});
