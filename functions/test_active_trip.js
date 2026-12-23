/**
 * Which open ride getActiveTrip returns: 6 hours for most agencies, 7 days for Amtrak and VIA.
 * Run with: node --test test_active_trip.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const text = require('./lib/sms-text');
const { parseAgencyOverride } = require('./lib/parsing');

const HOUR = 60 * 60 * 1000;

// A small stand-in for Firestore that honours the filters, order and limit it is given.
function loadTrips(rides) {
  const tripsPath = require.resolve('./lib/db/trips');
  delete require.cache[tripsPath];
  const run = (filters, max) => ({
    where: (field, op, value) => run([...filters, [field, op, value]], max),
    orderBy: () => run(filters, max),
    limit: (count) => run(filters, count),
    get: async () => {
      const docs = rides
        .filter(ride => filters.every(([field, op, value]) => (op === '>=' ? ride[field] >= value : ride[field] === value)))
        .sort((a, b) => b.startTime - a.startTime)
        .slice(0, max)
        .map(ride => ({ id: ride.id, data: () => ride }));
      return { empty: docs.length === 0, docs };
    },
  });
  const core = {
    db: { collection: () => run([], Infinity) },
    FieldValue: {},
    Timestamp: { fromDate: date => date },
  };
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (parent && parent.id === tripsPath) {
      if (request === './core') return core;
      if (request === './users') return { getUserProfile: async () => ({}) };
    }
    return originalLoad(request, parent, isMain);
  };
  try {
    return require('./lib/db/trips');
  } finally {
    Module._load = originalLoad;
    delete require.cache[tripsPath];
  }
}

const ride = (id, agency, hoursAgo) => ({ id, agency, userId: 'u1', endTime: null, startTime: new Date(Date.now() - hoursAgo * HOUR) });
const activeId = async (...rides) => (await loadTrips(rides).getActiveTrip('u1'))?.id ?? null;

test('a train stays active for 7 days, anything else for 6 hours', async () => {
  assert.equal(await activeId(ride('canadian', 'VIA Rail', 142)), 'canadian');
  assert.equal(await activeId(ride('zephyr', 'Amtrak', 72)), 'zephyr');
  assert.equal(await activeId(ride('late', 'VIA Rail', 169)), null);
  assert.equal(await activeId(ride('bus', 'TTC', 5)), 'bus');
  assert.equal(await activeId(ride('bus', 'TTC', 7)), null);
  assert.equal(await activeId(ride('none', null, 7)), null);
});

test('a newer ride that was never ended does not hide the train', async () => {
  assert.equal(await activeId(ride('bus', 'TTC', 10), ride('train', 'Amtrak', 48)), 'train');
});

test('a train under 7 days old is not called stale just for passing 6 hours', async () => {
  const { determineStaleness } = require('./lib/trip-staleness');
  const { NetworkEngine } = require('./lib/network');
  const { load, getMedianDuration } = NetworkEngine;
  NetworkEngine.load = async () => ({});
  NetworkEngine.getMedianDuration = () => null;
  const open = (agency, hoursAgo) => ({ agency, route: 'x', startTime: { toDate: () => new Date(Date.now() - hoursAgo * HOUR) } });
  try {
    assert.equal((await determineStaleness({}, 'u1', open('VIA Rail', 50))).stale, false);
    assert.equal((await determineStaleness({}, 'u1', open('TTC', 7))).stale, true);
  } finally {
    Object.assign(NetworkEngine, { load, getMedianDuration });
  }
});

test('texts give long rides in hours or days, and short ones as before', () => {
  const status = minutes => text.activeTripStatus('Canadian', 'Union', '9:55 AM', minutes);
  assert.match(status(25), /\(25 min ago\)/);
  assert.match(status(360), /\(360 min ago\)/);
  assert.match(status(600), /\(10 hours ago\)/);
  assert.match(status(5760), /\(4 days ago\)/);
  assert.match(text.activeTripConflict(false, 'Canadian', 'Union', 5760, '1', 'King'), /started 4 days ago/);
});

test('VIA at the end of a text is the agency; "via" in the middle is not', () => {
  for (const name of ['VIA', 'via rail', 'VIA Rail Canada']) {
    assert.deepEqual(parseAgencyOverride(`Canadian\nUnion\n${name}`), { agency: 'VIA Rail', remainingMessage: 'Canadian\nUnion' });
  }
  assert.equal(parseAgencyOverride('504 King via Queen').agency, null);
});
