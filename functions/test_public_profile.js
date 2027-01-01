/**
 * Unit tests for the public profile HTTP endpoint (functions/lib/public-profile.js).
 * Run with: node test_public_profile.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function loadPublicProfile(overrides = {}) {
  const modulePath = require.resolve('./lib/public-profile');
  delete require.cache[modulePath];

  const dbModule = {
    db: {
      collection: (name) => ({
        doc: (id) => ({
          get: async () => (overrides.docs?.[name]?.[id] ?? { exists: false }),
        }),
        where: () => {
          // Like the real one, each where() returns a new query and leaves the old one alone.
          const makeQuery = (fields) => ({
            where: field => makeQuery([...fields, field]),
            limit: () => makeQuery(fields),
            get: async () => {
              overrides.onRead?.(name, fields);
              if (overrides[`${name}Snap`]) return overrides[`${name}Snap`];
              if (name === 'trips') return overrides.tripsSnap ?? { size: 0, forEach: () => {}, docs: [] };
              return { size: 0, docs: [] };
            },
          });
          return makeQuery([]);
        },
        get: async () => (overrides.stopsSnap ?? { size: 0, docs: [] }),
      }),
    },
    getUserProfile: async () => overrides.profile ?? null,
    getStopsLibrary: async () => (overrides.stopsSnap ?? { docs: [] }).docs.map(doc => doc.data()),
    ...overrides.dbModule,
  };

  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (parent && parent.id === modulePath) {
      if (request === './db') return dbModule;
      if (request === './logger') return { error: () => {}, info: () => {}, warn: () => {} };
      if (request === 'firebase-functions/v2/https') {
        return { onRequest: (_opts, handler) => handler };
      }
    }
    return originalLoad(request, parent, isMain);
  };

  let mod;
  try {
    mod = require('./lib/public-profile');
  } finally {
    Module._load = originalLoad;
  }
  return mod.publicProfile; // the raw handler, thanks to the onRequest stub
}

function mockRes() {
  const res = { statusCode: null, body: null, headers: {} };
  res.set = (k, v) => { res.headers[k] = v; return res; };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  res.send = (body) => { res.body = body; return res; };
  return res;
}

test('publicProfile handles OPTIONS preflight with 204', async () => {
  const handler = loadPublicProfile();
  const res = mockRes();
  await handler({ method: 'OPTIONS', query: {} }, res);
  assert.equal(res.statusCode, 204);
});

test('publicProfile returns 400 when user query param is missing', async () => {
  const handler = loadPublicProfile();
  const res = mockRes();
  await handler({ method: 'GET', query: {} }, res);
  assert.equal(res.statusCode, 400);
});

test('publicProfile returns 404 when username is not found', async () => {
  const handler = loadPublicProfile({ docs: { usernames: {} } });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'nobody' } }, res);
  assert.equal(res.statusCode, 404);
});

test('publicProfile returns 404 for a username kept reserved after its account was deleted', async () => {
  const handler = loadPublicProfile({
    docs: { usernames: { 'subway-subway-subway': { exists: true, data: () => ({ type: 'emoji', released: true }) } } },
    profile: { isPublic: true },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'subway-subway-subway' } }, res);
  assert.equal(res.statusCode, 404);
});

test('publicProfile returns 403 when profile is not public', async () => {
  const handler = loadPublicProfile({
    docs: { usernames: { 'subway-subway-subway': { exists: true, data: () => ({ uid: 'u1' }) } } },
    profile: { isPublic: false },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'subway-subway-subway' } }, res);
  assert.equal(res.statusCode, 403);
});

test('publicProfile returns 200 for any public profile, not just the beta account', async () => {
  const handler = loadPublicProfile({
    docs: { usernames: { r: { exists: true, data: () => ({ uid: 'u1' }) } } },
    profile: { isPublic: true, username: 'r' },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'r' } }, res);
  assert.equal(res.statusCode, 200);
});

test('publicProfile returns 200 with aggregated stats for a public profile', async () => {
  const tripDocs = [
    { data: () => ({ duration: 10, startTime: new Date(Date.now() - 7 * 60 * 60 * 1000), startStopName: 'Start', endStopName: 'End', boardingLocation: { lat: 1, lng: 2 }, exitLocation: { lat: 3, lng: 4 } }) },
  ];
  const handler = loadPublicProfile({
    docs: { usernames: { 'subway-subway-subway': { exists: true, data: () => ({ uid: 'u1' }) }, r: { exists: true, data: () => ({ uid: 'u1' }) } } },
    profile: {
      isPublic: true,
      displayName: 'Alice',
      username: 'r',
      emojiUsername: 'subway-subway-subway',
      usernameAliases: ['subway-subway-subway'],
      defaultAgency: 'TTC',
      mapStopMode: 'exiting',
    },
    tripsSnap: { size: 1, forEach: (fn) => tripDocs.forEach(fn) },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'subway-subway-subway' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.totalTrips, 1);
  assert.equal(res.body.routes, 0);
  assert.equal(res.body.totalHours, Math.round((10 / 60) * 10) / 10);
  assert.equal(res.body.thisMonth, 1);
  assert.equal(res.body.thisWeek, 1);
  assert.equal(res.body.points.length, 2);
  assert.equal('names' in res.body.points[0], false);
  assert.equal(res.body.displayName, 'Alice');
  assert.equal(res.body.canonicalUsername, 'r');
  assert.equal(res.body.mapStopMode, 'exiting');
});

test('publicProfile resolves missing trip coordinates from the stop library', async () => {
  const handler = loadPublicProfile({
    docs: { usernames: { r: { exists: true, data: () => ({ uid: 'u1' }) } } },
    profile: { isPublic: true, username: 'r', emojiUsername: 'subway-subway-subway' },
    tripsSnap: {
      size: 1,
      forEach: (fn) => fn({ data: () => ({ agency: 'STM', startTime: new Date(Date.now() - 7 * 60 * 60 * 1000), startStopName: 'Berri-UQAM', endStopName: 'Lionel-Groulx' }) }),
    },
    stopsSnap: {
      docs: [
        { data: () => ({ name: 'Berri-UQAM', agencies: ['STM'], lat: 45.5152, lng: -73.5618 }) },
        { data: () => ({ name: 'Lionel-Groulx', agencies: ['STM'], lat: 45.4827, lng: -73.5802 }) },
      ],
    },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'r' } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.points.map(point => [point.lat, point.lng]), [
    [45.5152, -73.5618],
    [45.4827, -73.5802],
  ]);
});

test('publicProfile uses the stop library before a location saved on the trip, and ignores impossible ones', async () => {
  const startTime = new Date(Date.now() - 7 * 60 * 60 * 1000);
  const trips = [
    { agency: 'TTC', startTime, startStopName: 'Cedarvale Station', boardingLocation: { lat: 43.6885, lng: -79.4877 } },
    { agency: 'TTC', startTime, startStopName: 'Somewhere', boardingLocation: { lat: 43.7, lng: -79.4 } },
    { agency: 'TTC', startTime, startStopName: 'Nowhere', boardingLocation: { lat: 43.6685, lng: -7939902684521637 } },
  ];
  const handler = loadPublicProfile({
    docs: { usernames: { r: { exists: true, data: () => ({ uid: 'u1' }) } } },
    profile: { isPublic: true, username: 'r', emojiUsername: 'subway-subway-subway' },
    tripsSnap: { size: trips.length, forEach: fn => trips.forEach(trip => fn({ data: () => trip })) },
    stopsSnap: { docs: [{ data: () => ({ name: 'Cedarvale Station', agency: 'TTC', lat: 43.6991, lng: -79.4361 }) }] },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'r' } }, res);
  assert.deepEqual(res.body.points.map(point => [point.lat, point.lng]), [[43.6991, -79.4361], [43.7, -79.4]]);
});

test('publicProfile never carries typed stop names or guessed exits; the saved PRESTO stop is used', async () => {
  const startTime = new Date(Date.now() - 7 * 60 * 60 * 1000);
  const handler = loadPublicProfile({
    docs: { usernames: { r: { exists: true, data: () => ({ uid: 'u1' }) } } },
    profile: { isPublic: true, username: 'r', emojiUsername: 'subway-subway-subway' },
    tripsSnap: { size: 1, forEach: fn => fn({ data: () => ({ agency: 'TTC', startTime, incomplete: true, startStopName: 'Union Station', endStopPrediction: { stop: 'Finch Station', confidence: 95 } }) }) },
    prestoTransactionsSnap: { size: 1, docs: [{ data: () => ({ type: 'fare_payment', agency: 'TTC', location: 'X', occurredAtSortKey: Date.UTC(2026, 0, 2), stopMatchStatus: 'matched', matchedStop: { name: 'Rathburn Rd', location: { lat: 43.65, lng: -79.56 } } }) }] },
    stopsSnap: { docs: [
      { data: () => ({ name: 'Union Station', agency: 'TTC', lat: 43.645, lng: -79.38 }) },
      { data: () => ({ name: 'Finch Station', agency: 'TTC', lat: 43.78, lng: -79.415 }) },
    ] },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'r' } }, res);
  assert.deepEqual(res.body.points.map(point => [point.lat, point.type]), [[43.645, 'start'], [43.65, 'start']]);
  assert.ok(res.body.points.every(point => !('labels' in point) && !('estimated' in point)));
});

test('publicProfile includes uniquely matched PRESTO activity for beta pilots', async () => {
  const handler = loadPublicProfile({
    docs: { usernames: { 'train-taco-panda': { exists: true, data: () => ({ uid: 'u1' }) } } },
    profile: {
      isPublic: true,
      displayName: 'Test',
      username: 'train-taco-panda',
      emojiUsername: 'subway-subway-subway',
    },
    tripsSnap: { size: 0, forEach: () => {} },
    prestoTransactionsSnap: {
      size: 1,
      docs: [{ data: () => ({
        type: 'fare_payment',
        agency: 'GO Transit',
        locationLabel: 'Union Station Bus Terminal',
        occurredAtSortKey: Date.UTC(2026, 0, 2),
      }) }],
    },
    stopsSnap: {
      size: 1,
      docs: [{ data: () => ({
        agency: 'GO Transit',
        name: 'Union Station Bus Terminal',
        code: '102300',
        lat: 43.644,
        lng: -79.377,
      }) }],
    },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'train-taco-panda' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.displayName, 'Test');
  assert.equal(res.body.totalTrips, 1);
  assert.equal(res.body.points.length, 1);
  assert.deepEqual(res.body.points[0].names, ['Union Station Bus Terminal']);
});

test('publicProfile matches a GO PRESTO row to a stop tagged Metrolinx (CIV-1463)', async () => {
  const handler = loadPublicProfile({
    docs: { usernames: { 'train-taco-panda': { exists: true, data: () => ({ uid: 'u1' }) } } },
    profile: { isPublic: true, displayName: 'Test', username: 'train-taco-panda' },
    tripsSnap: { size: 0, forEach: () => {} },
    prestoTransactionsSnap: {
      size: 1,
      docs: [{ data: () => ({
        type: 'fare_payment',
        agency: 'GO Transit',
        locationLabel: 'Union Station Bus Terminal',
        occurredAtSortKey: Date.UTC(2026, 0, 2),
      }) }],
    },
    stopsSnap: {
      size: 1,
      docs: [{ data: () => ({
        agencies: ['Metrolinx'],
        name: 'Union Station Bus Terminal',
        lat: 43.644,
        lng: -79.377,
      }) }],
    },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'train-taco-panda' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.points.length, 1);
  assert.deepEqual(res.body.points[0].names, ['Union Station Bus Terminal']);
});

test('publicProfile pairs GO tap-in/tap-out rows into one trip with boarding and exit points', async () => {
  const handler = loadPublicProfile({
    docs: { usernames: { 'train-taco-panda': { exists: true, data: () => ({ uid: 'u1' }) } } },
    profile: {
      isPublic: true,
      displayName: 'Test',
      username: 'train-taco-panda',
      emojiUsername: 'subway-subway-subway',
    },
    tripsSnap: { size: 0, forEach: () => {} },
    prestoTransactionsSnap: {
      size: 2,
      docs: [
        { data: () => ({
          type: 'fare_payment',
          agency: 'GO Transit',
          locationLabel: 'Union Station Bus Terminal',
          occurredAtSortKey: Date.now() - 7 * 60 * 60 * 1000,
        }) },
        { data: () => ({
          type: 'fare_payment',
          agency: 'GO Transit',
          locationLabel: 'Oakville GO Station Rail',
          occurredAtSortKey: Date.now() - 6 * 60 * 60 * 1000,
        }) },
      ],
    },
    stopsSnap: {
      size: 2,
      docs: [
        { data: () => ({ agency: 'GO Transit', name: 'Union Station Bus Terminal', code: '102300', lat: 43.644, lng: -79.377 }) },
        { data: () => ({ agency: 'GO Transit', name: 'Oakville GO Station Rail', code: '102400', lat: 43.451, lng: -79.688 }) },
      ],
    },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'train-taco-panda' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.totalTrips, 1);
  assert.equal(res.body.thisMonth, 1);
  assert.equal(res.body.points.length, 2);
  assert.deepEqual(res.body.points.map(point => point.type).sort(), ['end', 'start']);
});

test('publicProfile counts a GO ride charged at both ends once and maps its exit', async () => {
  const charge = (location, amountCents, hour) => ({ data: () => ({
    type: 'fare_payment', agency: 'GO Transit', location, locationLabel: location, amountCents,
    occurredAtSortKey: Date.UTC(2026, 0, 6, hour), raw: { Type: 'Fare Payment' },
  }) });
  const handler = loadPublicProfile({
    docs: { usernames: { 'train-taco-panda': { exists: true, data: () => ({ uid: 'u1' }) } } },
    profile: { isPublic: true, displayName: 'Test', username: 'train-taco-panda' },
    tripsSnap: { size: 0, forEach: () => {} },
    prestoTransactionsSnap: {
      size: 2,
      docs: [charge('Union Station Bus Terminal', -100, 9), charge('Oakville GO Station Rail', -250, 10)],
    },
    stopsSnap: {
      size: 2,
      docs: [
        { data: () => ({ agency: 'GO Transit', name: 'Union Station Bus Terminal', code: '102300', lat: 43.644, lng: -79.377 }) },
        { data: () => ({ agency: 'GO Transit', name: 'Oakville GO Station Rail', code: '102400', lat: 43.451, lng: -79.688 }) },
      ],
    },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'train-taco-panda' } }, res);
  assert.equal(res.body.totalTrips, 1);
  assert.deepEqual(res.body.points.map(point => point.type).sort(), ['end', 'start']);
});

test('publicProfile does not double count a PRESTO ride the user also logged as a trip', async () => {
  const loggedStart = new Date('2026-01-02T13:05:00Z'); // 8:05 Toronto
  const handler = loadPublicProfile({
    docs: { usernames: { 'train-taco-panda': { exists: true, data: () => ({ uid: 'u1' }) } } },
    profile: { isPublic: true, displayName: 'Test', username: 'train-taco-panda', emojiUsername: 'subway-subway-subway' },
    tripsSnap: {
      size: 1,
      forEach: (fn) => fn({ data: () => ({
        userId: 'u1',
        agency: 'TTC',
        startTime: { toDate: () => loggedStart },
        endTime: { toDate: () => new Date('2026-01-02T13:25:00Z') },
        duration: 20,
      }) }),
    },
    prestoTransactionsSnap: {
      size: 2,
      docs: [
        // Same ride as the logged trip (8:00 Toronto wall clock, same agency).
        { data: () => ({ type: 'fare_payment', agency: 'TTC', locationLabel: 'A', occurredAtSortKey: Date.UTC(2026, 0, 2, 8, 0) }) },
        // A different ride that only PRESTO knows about.
        { data: () => ({ type: 'fare_payment', agency: 'TTC', locationLabel: 'B', occurredAtSortKey: Date.UTC(2026, 0, 2, 18, 0) }) },
      ],
    },
    stopsSnap: { size: 0, docs: [] },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'train-taco-panda' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.totalTrips, 2);
});

test('publicProfile returns 500 and does not leak internal error detail on unexpected failure', async () => {
  const handler = loadPublicProfile({
    dbModule: { db: { collection: () => { throw new Error('db down'); } } },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'alice' } }, res);
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, 'Internal error');
});

test('publicProfile never reports a username another account owns', async () => {
  const handler = loadPublicProfile({
    docs: { usernames: {
      mine: { exists: true, data: () => ({ uid: 'u1' }) },
      victim: { exists: true, data: () => ({ uid: 'u2' }) },
    } },
    profile: { isPublic: true, username: 'victim' },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'mine' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.canonicalUsername, 'mine');
  assert.equal(res.body.username, 'mine');
});

test('publicProfile ignores a claimed username that is not registered', async () => {
  const handler = loadPublicProfile({
    docs: { usernames: { mine: { exists: true, data: () => ({ uid: 'u1' }) } } },
    profile: { isPublic: true, username: 'nobody-owns-this' },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'mine' } }, res);
  assert.equal(res.body.canonicalUsername, 'mine');
});

test('publicProfile counts days in the trip timezone and agencies/routes like the dashboard', async () => {
  // 9:00 PM Toronto on Oct 20 is 1:00 AM UTC on Oct 21; the 8:00 AM ride is Oct 21.
  const tripDocs = [
    { agency: 'TTC', route: '501', duration: 30, startTime: new Date('2026-10-21T01:00:00Z'), endTime: new Date('2026-10-21T01:30:00Z'), timezone: 'America/Toronto' },
    { agency: 'ttc', route: '501', duration: 30, startTime: new Date('2026-10-21T12:00:00Z'), endTime: new Date('2026-10-21T12:30:00Z') },
    { agency: 'TTC', route: '504a', duration: 30, startTime: new Date('2026-10-21T13:00:00Z'), endTime: new Date('2026-10-21T13:30:00Z'), timezone: 'America/Toronto' },
  ].map(trip => ({ data: () => trip }));
  const handler = loadPublicProfile({
    docs: { usernames: { r: { exists: true, data: () => ({ uid: 'u1' }) } } },
    profile: { isPublic: true, username: 'r' },
    tripsSnap: { size: tripDocs.length, forEach: (fn) => tripDocs.forEach(fn) },
  });
  const res = mockRes();
  await handler({ method: 'GET', query: { user: 'r', includePoints: '0' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.totalTrips, 3);
  assert.equal(res.body.daysRidden, 2);
  // "TTC" and "ttc" are one agency.
  assert.equal(res.body.agencies, 1);
  assert.equal(res.body.routes, 2);
  assert.equal(res.body.countries, 1);
  assert.equal(res.body.totalHours, 1.5);
});

test('picture period keeps only rides that started in the year or month', () => {
  const { publicProfileRides, periodRange } = require('./lib/public-profile');
  const now = Date.UTC(2026, 11, 14, 12);
  const tz = 'America/Toronto';
  const trip = (iso, route) => ({
    startTime: new Date(iso), endTime: new Date(new Date(iso).getTime() + 600000),
    route, agency: 'TTC', startStopName: 'A', endStopName: 'B',
  });
  const trips = [trip('2025-06-01T12:00:00Z', '1'), trip('2026-03-01T12:00:00Z', '2'), trip('2026-12-02T12:00:00Z', '3')];
  assert.equal(periodRange('all', now), null);
  assert.equal(publicProfileRides(trips, [], { now }).stats.totalTrips, 3);
  assert.equal(publicProfileRides(trips, [], { now, range: periodRange('year', now, tz) }).stats.totalTrips, 2);
  const month = publicProfileRides(trips, [], { now, range: periodRange('month', now, tz) });
  assert.equal(month.stats.totalTrips, 1);
  assert.equal(month.lastTripAt, Date.UTC(2026, 11, 2));
});

test('picture periods bucket by the rider\'s timezone, not UTC', () => {
  const { publicProfileRides, periodRange, validTimeZone } = require('./lib/public-profile');
  const trip = iso => ({ startTime: new Date(iso), endTime: new Date(new Date(iso).getTime() + 600000), route: '1', agency: 'TTC', startStopName: 'A', endStopName: 'B' });
  // 11:30 pm 31 Dec 2026 in Toronto (EST) is 04:30 UTC on 1 Jan 2027.
  const lateNewYearsEve = trip('2027-01-01T04:30:00Z');
  const earlyNewYear = trip('2026-01-01T04:30:00Z'); // 11:30 pm 31 Dec 2025 Toronto
  const nowDec = Date.UTC(2026, 11, 20, 12);
  const toronto = periodRange('year', nowDec, 'America/Toronto');
  const utc = periodRange('year', nowDec, 'UTC');
  const count = (trips, range) => publicProfileRides(trips, [], { now: nowDec, range }).stats.totalTrips;
  assert.equal(toronto.year, 2026);
  assert.equal(count([lateNewYearsEve], toronto), 1); // still 2026 on the rider's clock
  assert.equal(count([lateNewYearsEve], utc), 1);     // the ride's own zone decides, not the viewer's
  assert.equal(count([earlyNewYear], toronto), 0);    // 31 Dec 2025 in Toronto
  assert.equal(count([earlyNewYear], utc), 0);
  assert.equal(toronto.since, Date.UTC(2026, 0, 1, 5)); // local midnight Toronto
  // Month boundary across daylight saving.
  const march = periodRange('month', Date.UTC(2026, 2, 20), 'America/Toronto');
  assert.equal(march.since, Date.UTC(2026, 2, 1, 5));
  assert.equal(march.until, Date.UTC(2026, 3, 1, 4));
  assert.equal(validTimeZone('Not/AZone'), 'America/Toronto');
  assert.equal(validTimeZone('Europe/Paris'), 'Europe/Paris');
  assert.equal(validTimeZone(undefined), 'America/Toronto');
});

test('a period picture reads only the rides near it, and still works while the index is being built', async () => {
  for (const indexReady of [true, false]) {
    const reads = [];
    const handler = loadPublicProfile({
      profile: { isPublic: true, username: 'sam' },
      docs: { usernames: { sam: { exists: true, data: () => ({ uid: 'u1' }) } } },
      onRead: (name, fields) => {
        reads.push([name, ...fields]);
        if (!indexReady && fields.length) throw new Error('The query requires an index');
      },
    });
    let status = null;
    const res = { set() { return this; }, status(code) { status = code; return this; }, json() {}, send() {} };
    await handler({ method: 'GET', query: { user: 'sam', period: 'month' } }, res);
    assert.equal(status, 200);
    assert.ok(reads.some(([name, field]) => name === 'trips' && field === 'startTime'));
    assert.ok(reads.some(([name, field]) => name === 'prestoTransactions' && field === 'occurredAtSortKey'));
    assert.equal(reads.some(([name, field]) => name === 'trips' && !field), !indexReady);
  }
});

test('a platform shares its station\'s dot, within one agency; with no station record it keeps its place (#531)', async () => {
  const stops = [
    { name: 'College Station', agency: 'TTC', lat: 43.661, lng: -79.383 },
    { name: 'College Station - Northbound Platform', agency: 'TTC', lat: 43.6612, lng: -79.3832 },
    { name: 'Finch Station', agency: 'GO Transit', lat: 43.7805, lng: -79.4146 },
    { name: 'Finch Station - Northbound Platform', agency: 'TTC', lat: 43.7806, lng: -79.4148 },
  ];
  const startTime = new Date('2026-09-14T12:00:00Z');
  const trips = [
    { userId: 'u1', agency: 'TTC', startTime, endTime: startTime, startStopName: 'College Station', endStopName: 'Finch Station - Northbound Platform' },
    { userId: 'u1', agency: 'TTC', startTime, endTime: startTime, startStopName: 'College Station - Northbound Platform' },
  ];
  const docs = list => list.map(data => ({ data: () => data }));
  loadPublicProfile({
    tripsSnap: { size: trips.length, forEach: fn => docs(trips).forEach(fn), docs: docs(trips) },
    stopsSnap: { size: stops.length, docs: docs(stops) },
  });
  const { computePublicProfileData } = require('./lib/public-profile');
  const { data } = await computePublicProfileData('u1', { now: startTime.getTime() + 1000 });
  assert.deepEqual(data.points.filter(p => p.type === 'start').map(p => [p.lat, p.usage, p.labels]), [[43.661, 2, ['College Station']]]);
  assert.deepEqual(data.points.filter(p => p.type === 'end').map(p => p.lat), [43.7806]);
});

test('first and last ride dates are the ride\'s local days', () => {
  const { publicProfileRides } = require('./lib/public-profile');
  // 9:30 pm on 31 August in Toronto is already September in UTC.
  const trips = [{ startTime: new Date('2026-09-01T01:30:00Z'), endTime: new Date('2026-09-01T01:40:00Z'), agency: 'TTC', route: '1' }];
  const result = publicProfileRides(trips, [], { now: Date.UTC(2026, 9, 1) });
  assert.equal(result.firstTripAt, Date.UTC(2026, 7, 31));
  assert.equal(result.lastTripAt, Date.UTC(2026, 7, 31));
});
