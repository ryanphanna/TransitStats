/**
 * Each ride's stops for the iPhone app (lib/ride-stops.js), from made-up rides and stops, through the
 * same code that builds the map's points.
 * Run with: node --test test_ride_stops.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

// public-profile.js reads only the three collections given here.
let collections = {};
const snapOf = (docs = {}) => {
  const list = Object.entries(docs).map(([id, data]) => ({ id, data: () => data }));
  return { docs: list, size: list.length, forEach: fn => list.forEach(fn) };
};
const dbPath = require.resolve('./lib/db');
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true, exports: {
    getUserProfile: async () => null,
    db: {
      collection: (name) => {
        const query = { where: () => query, get: async () => snapOf(collections[name]) };
        return query;
      },
    },
  },
};
const { computePublicProfileData, periodRange } = require('./lib/public-profile');

const NOW = Date.parse('2026-06-01T12:00:00Z');
const STOPS = {
  maple: { agency: 'TTC', code: '90001', name: 'MAPLE STATION', aliases: ['Mapel Stn'], lat: 43.61, lng: -79.41 },
  platform: { agency: 'TTC', name: 'Maple Station - Northbound Platform', lat: 43.6101, lng: -79.4101 },
  birch: { agency: 'TTC', code: '90002', name: 'Birch Ave at Cedar St', lat: 43.62, lng: -79.42 },
  nowhere: { agency: 'TTC', name: 'Quartz Loop', aliases: ['Qartz'] },
};
const MAPLE = ['Maple Station', 43.61, -79.41];
const BIRCH = ['Birch Ave at Cedar St', 43.62, -79.42];

const ride = extra => ({
  userId: 'u1', agency: 'TTC', route: '1', duration: 20,
  startTime: new Date(NOW - 48 * 3600000), endTime: new Date(NOW - 47 * 3600000), ...extra,
});
async function dataFor(trips, { presto = {}, ...options } = {}) {
  collections = { trips, prestoTransactions: presto, stops: STOPS };
  return (await computePublicProfileData('u1', { now: NOW, ...options })).data;
}
/** The two places of one ride, null for an end with no stop. */
const stopsOf = ({ rideStops }, id) => rideStops.rides[id].map(index => (index === null ? null : rideStops.places[index]));

test('a misspelling, a stop number, a platform and the station itself are one place, listed once', async () => {
  const data = await dataFor({
    spelled: ride({ startStopName: 'Mapel Stn', endStopName: 'Birch Ave at Cedar St' }),
    numbered: ride({ startStopCode: '90001', endStopCode: '90002' }),
    platform: ride({ startStopName: 'maple station - northbound platform', endStopName: '90002' }),
  });
  for (const id of ['spelled', 'numbered', 'platform']) assert.deepEqual(stopsOf(data, id), [MAPLE, BIRCH]);
  assert.deepEqual(data.rideStops.places, [MAPLE, BIRCH]);
});

test('every place with a position is a point on the map, under the same name', async () => {
  const data = await dataFor({
    a: ride({ startStopName: 'Mapel Stn', endStopName: 'Birch Ave at Cedar St' }),
    b: ride({ startStopName: 'Somewhere Else ', boardingLocation: { lat: 43.123456789, lng: -79.987654321 }, endStopName: 'Maple Station - Northbound Platform' }),
  });
  const drawn = data.points.flatMap(point => point.labels.map(label => [label, point.lat, point.lng]));
  const key = place => JSON.stringify(place);
  assert.deepEqual([...new Set(drawn.map(key))].sort(), data.rideStops.places.map(key).sort());
});

test('a library stop with no position, and text nobody knows, keep a name and no position', async () => {
  const data = await dataFor({ a: ride({ startStopName: 'qartz', endStopName: 'Zzyzx Corner' }) });
  assert.deepEqual(stopsOf(data, 'a'), [['Quartz Loop', null, null], ['Zzyzx Corner', null, null]]);
  assert.deepEqual(data.points, []);
});

test('a number the library does not know is the name here, and stays off the map label', async () => {
  const data = await dataFor({ a: ride({ startStopCode: '99999', boardingLocation: { lat: 43.7, lng: -79.5 } }) });
  assert.deepEqual(stopsOf(data, 'a'), [['99999', 43.7, -79.5], null]);
  assert.equal(data.points.length, 1);
  assert.ok(!('labels' in data.points[0]));
});

test('a ride with no exit has none, even when the map draws a guess', async () => {
  const data = await dataFor({
    a: ride({ startStopName: 'Mapel Stn', endStopPrediction: { stop: 'Birch Ave at Cedar St', confidence: 97 } }),
  });
  assert.deepEqual(stopsOf(data, 'a'), [MAPLE, null]);
  assert.deepEqual(data.points.filter(point => point.estimated).map(point => point.labels), [[BIRCH[0]]]);
  assert.deepEqual(data.rideStops.places, [MAPLE]);
});

test('a ride still going is listed but not counted, and one with no stops is left out', async () => {
  const data = await dataFor({
    going: ride({ startTime: new Date(NOW - 600000), endTime: null, duration: null, startStopName: 'Mapel Stn' }),
    empty: ride({}),
  });
  assert.deepEqual(Object.keys(data.rideStops.rides), ['going']);
  assert.deepEqual(stopsOf(data, 'going'), [MAPLE, null]);
  assert.equal(data.totalTrips, 1);
  assert.deepEqual(data.points, []);
});

test('an imported ride is not listed', async () => {
  const data = await dataFor({}, { presto: { tap: {
    type: 'fare_payment', agency: 'TTC', amountCents: 330, occurredAtSortKey: NOW - 72 * 3600000, location: 'Maple Station',
  } } });
  assert.equal(data.totalTrips, 1);
  assert.deepEqual(data.rideStops, { places: [], rides: {} });
});

test('one year or month, and the view without stop matching, do none of this', async () => {
  const trips = { a: ride({ startStopName: 'Mapel Stn' }) };
  assert.ok(!('rideStops' in await dataFor(trips, { range: periodRange('year', NOW) })));
  assert.ok(!('rideStops' in await dataFor(trips, { resolveStops: false })));
});
