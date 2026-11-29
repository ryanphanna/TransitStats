/**
 * NOTES attaches to the latest ended trip even when its stops weren't matched
 * (db/trips.js getLatestEndedTrip).
 * Run with: node --test test_latest_ended_trip.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function loadTripsModule(tripsNewestFirst) {
  const tripsPath = require.resolve('./lib/db/trips');
  delete require.cache[tripsPath];
  const docs = tripsNewestFirst.map(({ id, ...data }) => ({ id, data: () => data }));
  const query = {
    where: () => query,
    orderBy: () => query,
    limit: (n) => ({ get: async () => ({ empty: docs.length === 0, docs: docs.slice(0, n) }) }),
  };
  const core = {
    db: { collection: () => query },
    FieldValue: {},
    Timestamp: { fromDate: (date) => date },
  };
  const users = { getUserProfile: async () => ({}) };

  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (parent && parent.id === tripsPath) {
      if (request === './core') return core;
      if (request === './users') return users;
    }
    return originalLoad(request, parent, isMain);
  };
  try {
    return require('./lib/db/trips');
  } finally {
    Module._load = originalLoad;
  }
}

test('latest trip with unmatched stops is still the one notes attach to', async () => {
  const trips = loadTripsModule([
    { id: 'latest_509', route: '509', endTime: new Date(), stop_matched: false, needs_review: true },
    { id: 'older_510', route: '510', endTime: new Date(Date.now() - 3600e3), stop_matched: true },
  ]);
  assert.equal((await trips.getLatestEndedTrip('u1'))?.id, 'latest_509');
  // The prediction history filter still drops it, which is why NOTES no longer uses it.
  assert.deepEqual((await trips.getRecentCompletedTrips('u1', 1)).map(t => t.id), []);
});

test('incomplete trips count, discarded ones are skipped', async () => {
  const trips = loadTripsModule([
    { id: 'discarded', route: '1', endTime: new Date(), discarded: true },
    { id: 'forgot', route: '2', endTime: new Date(Date.now() - 60e3), incomplete: true },
  ]);
  assert.equal((await trips.getLatestEndedTrip('u1'))?.id, 'forgot');
});

test('no ended trips returns null', async () => {
  const trips = loadTripsModule([]);
  assert.equal(await trips.getLatestEndedTrip('u1'), null);
});
