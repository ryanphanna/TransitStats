/**
 * Amtrak rides take the time zone of the station they were boarded at (lib/amtrak-timezone.js).
 * Run with: node --test test_amtrak_timezone.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { STATIONS_BY_ZONE, amtrakTimezone, isAmtrak } = require('./lib/amtrak-timezone');

test('every zone is valid and no station code is listed twice', () => {
  for (const zone of Object.keys(STATIONS_BY_ZONE)) {
    assert.doesNotThrow(() => new Intl.DateTimeFormat('en-US', { timeZone: zone }), zone);
  }
  const codes = Object.values(STATIONS_BY_ZONE).flatMap(stations => Object.keys(stations));
  assert.equal(new Set(codes).size, codes.length);
  assert.ok(codes.length > 400);
});

test('the station decides the zone, however it was typed', () => {
  const zones = {
    'Santa Fe Depot': 'America/Los_Angeles',
    'Los Angeles Union Station': 'America/Los_Angeles',
    'seattle': 'America/Los_Angeles',
    'Chicago Union Station': 'America/Chicago',
    'CHI': 'America/Chicago',
    'Denver Union Station': 'America/Denver',
    'Flagstaff': 'America/Phoenix',
    'St Louis': 'America/Chicago',
    'Penn Station': 'America/New_York',
    'Montréal': 'America/Toronto',
  };
  for (const [stopName, zone] of Object.entries(zones)) {
    assert.equal(amtrakTimezone({ stopName, previousZone: 'Europe/Paris' }), zone, stopName);
  }
  assert.equal(amtrakTimezone({ stopCode: 'SAN' }), 'America/Los_Angeles');
});

test('a shared or unknown station uses the previous ride\'s zone, then New York', () => {
  assert.equal(amtrakTimezone({ stopName: 'Portland', previousZone: 'America/Los_Angeles' }), 'America/Los_Angeles');
  assert.equal(amtrakTimezone({ stopName: 'Portland', previousZone: 'America/New_York' }), 'America/New_York');
  assert.equal(amtrakTimezone({ stopName: 'Union Station', previousZone: 'America/Chicago' }), 'America/Chicago');
  assert.equal(amtrakTimezone({ stopName: 'Track 4', previousZone: 'America/Denver' }), 'America/Denver');
  assert.equal(amtrakTimezone({ stopName: 'Washington' }), 'America/New_York');
  assert.equal(amtrakTimezone({ stopName: 'Track 4', previousZone: 'UTC' }), 'America/New_York');
  assert.equal(amtrakTimezone(), 'America/New_York');
});

test('only Amtrak counts as Amtrak', () => {
  assert.equal(isAmtrak('amtrak'), true);
  assert.equal(isAmtrak('MTS'), false);
  assert.equal(isAmtrak(null), false);
});

function loadTripsModule(previous) {
  const tripsPath = require.resolve('./lib/db/trips');
  delete require.cache[tripsPath];
  const adds = [];
  let reads = 0;
  const query = {
    where: () => query,
    orderBy: () => query,
    limit: () => query,
    get: async () => {
      reads += 1;
      if (previous instanceof Error) throw previous;
      return { empty: !previous, docs: previous ? [{ data: () => previous }] : [] };
    },
    add: async (data) => { adds.push(data); return { id: 't1' }; },
  };
  const core = {
    db: { collection: () => query },
    FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP' },
    Timestamp: { fromDate: (date) => date },
  };
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (parent && parent.id === tripsPath) {
      if (request === './core') return core;
      if (request === './users') return { getUserProfile: async () => ({ isPublic: false }) };
    }
    return originalLoad(request, parent, isMain);
  };
  try {
    return { trips: require('./lib/db/trips'), adds, reads: () => reads };
  } finally {
    Module._load = originalLoad;
    delete require.cache[tripsPath];
  }
}

test('a new Amtrak trip stores its station\'s zone, looking at the previous ride only when needed', async () => {
  const start = async (previous, startStopName) => {
    const { trips, adds, reads } = loadTripsModule(previous);
    await trips.createTrip({ userId: 'u1', agency: 'Amtrak', route: 'Pacific Surfliner', startStopName });
    return [adds[0].timezone, reads()];
  };
  assert.deepEqual(await start({ timezone: 'America/Toronto' }, 'Santa Fe Depot'), ['America/Los_Angeles', 0]);
  assert.deepEqual(await start({ timezone: 'America/Los_Angeles' }, 'Portland'), ['America/Los_Angeles', 1]);
  assert.deepEqual(await start(null, 'Portland'), ['America/New_York', 1]);
  assert.deepEqual(await start(new Error('offline'), 'Portland'), ['America/New_York', 1]);
});
