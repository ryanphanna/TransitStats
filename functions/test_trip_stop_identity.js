/**
 * Which stop a trip endpoint is (lib/trip-stop-identity.js): a typed stop linked by code groups
 * with the library stop it names, in habits and stop stats.
 * Run with: TZ=UTC node --test test_trip_stop_identity.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { canonicalStop, withCanonicalStops, canonicalHistory } = require('./lib/trip-stop-identity');
const { HabitEngine } = require('./lib/habit');
const { stopIdentityResolver, tripsByStop } = require('./lib/trip-stats');

const LIBRARY = Object.freeze([
  { name: 'Spadina Station', aliases: ['Spadina Stn'], code: '14777', agency: 'TTC', agencies: ['TTC'] },
  { name: 'St George Station', aliases: [], code: '14800', agency: 'TTC', agencies: ['TTC'] },
  { name: 'Union Station', aliases: [], code: '9000', agency: 'GO Transit', agencies: ['GO Transit'] },
]);

test('canonicalStop resolves by code first, then by library name or alias, else keeps the typed text', () => {
  assert.deepEqual(canonicalStop({ agency: 'TTC', startStopName: 'Spadinq', startStopCode: '14777' }, 'start', LIBRARY),
    { name: 'Spadina Station', code: '14777', typed: 'Spadinq', resolved: true });
  assert.deepEqual(canonicalStop({ agency: 'TTC', endStopName: 'spadina stn' }, 'end', LIBRARY),
    { name: 'Spadina Station', code: '14777', typed: 'spadina stn', resolved: true });
  assert.deepEqual(canonicalStop({ agency: 'TTC', endStopName: '14800' }, 'end', LIBRARY),
    { name: 'St George Station', code: '14800', typed: '14800', resolved: true }, 'a code typed as the name');
  assert.deepEqual(canonicalStop({ agency: 'TTC', startStopName: 'Somewhere' }, 'start', LIBRARY),
    { name: 'Somewhere', code: null, typed: 'Somewhere', resolved: false });
  assert.equal(canonicalStop({ agency: 'TTC' }, 'start', LIBRARY), null);
});

test('canonicalStop never crosses agencies', () => {
  const stop = canonicalStop({ agency: 'TTC', startStopName: 'Union Station', startStopCode: '9000' }, 'start', LIBRARY);
  assert.equal(stop.resolved, false);
  assert.equal(stop.name, 'Union Station');
});

test('withCanonicalStops returns a copy with canonical names and keeps the typed text aside', () => {
  const trip = { agency: 'TTC', startStopName: 'Spadinq', startStopCode: '14777', endStopName: 'St George Station' };
  const copy = withCanonicalStops(trip, LIBRARY);
  assert.notEqual(copy, trip);
  assert.equal(copy.startStopName, 'Spadina Station');
  assert.equal(copy.startStopTyped, 'Spadinq');
  assert.equal(copy.endStopTyped, undefined, 'already canonical');
  assert.equal(trip.startStopName, 'Spadinq', 'the trip itself is untouched');
  assert.equal(withCanonicalStops({ agency: 'TTC', startStopName: 'Spadina Station' }, LIBRARY).startStopTyped, undefined);
});

// Monday 2026-11-23 at 8:00 Toronto, plus `day` days.
const at = day => new Date(Date.UTC(2026, 10, 23 + day, 13));

test('habits: a trip typed "Spadinq" with code 14777 groups with "Spadina Station"', () => {
  const trips = [
    { agency: 'TTC', route: '510', direction: 'Southbound', startStopName: 'Spadina Station', startTime: at(0), endStopName: 'Queens Quay' },
    { agency: 'TTC', route: '510', direction: 'Southbound', startStopName: 'Spadina Station', startTime: at(1), endStopName: 'Queens Quay' },
    { agency: 'TTC', route: '510', direction: 'Southbound', startStopName: 'Spadinq', startStopCode: '14777', startTime: at(2), endStopName: 'Queens Quay' },
  ];
  assert.equal(HabitEngine.extractHabits(trips).length, 0, 'typed names alone split the habit');
  const habits = HabitEngine.extractHabits(canonicalHistory(trips, LIBRARY));
  assert.equal(habits.length, 1);
  assert.equal(habits[0].stop, 'Spadina Station');
  assert.equal(habits[0].count, 3);
});

test('habits: the usual end stop counts typed spellings linked by code as one, shown canonical', () => {
  const trips = [0, 1, 2].map(day => ({
    agency: 'TTC', route: '510', direction: 'Northbound', startStopName: 'Queens Quay', startTime: at(day),
    ...(day === 2 ? { endStopName: 'Spadinq', endStopCode: '14777' } : { endStopName: 'Spadina Station' }),
  }));
  const [habit] = HabitEngine.extractHabits(canonicalHistory(trips, LIBRARY));
  assert.equal(habit.endStop, 'Spadina Station');
  assert.equal(habit.endStopCount, 3);
});

test('stop stats: a trip typed "Spadinq" with code 14777 counts as Spadina Station', () => {
  const trips = [
    { agency: 'TTC', startStopName: 'Spadina Station', endStopName: 'St George Station' },
    { agency: 'TTC', startStopName: 'Spadinq', startStopCode: '14777', endStopName: 'St George Station' },
  ];
  const resolve = stopIdentityResolver(LIBRARY, name => String(name).trim().toLowerCase());
  const { boarding } = tripsByStop(trips, resolve);
  assert.deepEqual(boarding, [['Spadina Station', 2]]);
});

// RYN-926: the corner as the live library had it, one record per direction.
const CORNERS = Object.freeze([
  { name: 'King St West at Yonge St West Side - King Station', aliases: [], code: '15637', agency: 'TTC', agencies: ['TTC'], routes: ['504', '503', '304'], direction: 'Westbound' },
  { name: 'Spadina / King', aliases: [], code: '7353', agency: 'TTC', agencies: ['TTC'], routes: ['510', '310'], direction: 'Northbound' },
  { name: 'Spadina / King', aliases: [], code: '8126', agency: 'TTC', agencies: ['TTC'], routes: ['510', '310'], direction: 'Southbound' },
  { name: 'Spadina / King', aliases: [], code: '15647', agency: 'TTC', agencies: ['TTC'], routes: ['504', '304'], direction: 'Westbound' },
  { name: 'Spadina / King', aliases: [], code: '15648', agency: 'TTC', agencies: ['TTC'], routes: ['504', '304'], direction: 'Eastbound' },
]);

test('canonicalStop: a corner typed with the streets the other way round resolves on the trip\'s route and direction (RYN-926)', () => {
  const at = (trip) => canonicalStop({ agency: 'TTC', ...trip }, 'start', CORNERS);
  assert.deepEqual(at({ route: '504A', direction: 'Westbound', startStopName: 'King / Yonge' }),
    { name: 'King St West at Yonge St West Side - King Station', code: '15637', typed: 'King / Yonge', resolved: true });
  assert.equal(at({ route: '504', direction: 'Westbound', startStopName: 'King / Spadina' }).code, '15647');
  assert.equal(at({ route: '510', direction: 'Northbound', startStopName: 'King & Spadina' }).code, '7353');
  // Still ambiguous without a direction, off the route, in the other direction, or in another agency.
  assert.equal(at({ route: '510', startStopName: 'King / Spadina' }).resolved, false);
  assert.equal(at({ route: '505', direction: 'Westbound', startStopName: 'King / Yonge' }).resolved, false);
  assert.equal(at({ route: '504', direction: 'Eastbound', startStopName: 'King / Yonge' }).resolved, false);
  assert.equal(canonicalStop({ agency: 'GO Transit', route: '504', direction: 'Westbound', startStopName: 'King / Yonge' }, 'start', CORNERS).resolved, false);
});

test('canonicalStop: a number kept as another stop\'s alias never claims the ride (RYN-977)', () => {
  const library = Object.freeze([
    { name: 'Pharmacy Ave at Ellesmere Rd', aliases: ['862'], code: '9638', agency: 'TTC', agencies: ['TTC'] },
    { name: 'Spadina Station', aliases: ['14777'], code: '14777', agency: 'TTC', agencies: ['TTC'] },
  ]);
  const at = trip => canonicalStop({ agency: 'TTC', ...trip }, 'start', library);
  assert.equal(at({ startStopCode: '862', startStopName: '862' }).resolved, false);
  assert.equal(at({ startStopName: '862' }).resolved, false);
  assert.equal(at({ startStopName: '14777' }).name, 'Spadina Station');
});

// A station and its platforms are one stop in stats (#531).
const lower = name => String(name).trim().toLowerCase();
const STATIONS = Object.freeze([
  { name: 'College Station - Northbound Platform', code: '1', agency: 'TTC', lat: 43.6613, lng: -79.3830 },
  { name: 'College Station', code: '2', agency: 'TTC', lat: 43.6612, lng: -79.3831 },
  { name: 'College Station - Southbound Platform', code: '3', agency: 'TTC', lat: 43.6611, lng: -79.3832 },
  { name: 'Finch Station - Subway Platform', code: '4', agency: 'TTC' },
]);
const count = (trips, library = STATIONS) => tripsByStop(trips, stopIdentityResolver(library, lower));
const ttc = (startStopName, endStopName) => ({ agency: 'TTC', startStopName, endStopName });

test('a station and its platforms count as the station, boarding, exiting and overall', () => {
  const trips = [
    ttc('College Station', 'Finch Station'),
    ttc('College Station - Northbound Platform', 'Finch Station - Subway Platform'),
    { agency: 'TTC', startStopCode: '3', endStopName: 'College Station - Northbound Platform' },
  ];
  const stops = count(trips);
  assert.deepEqual(stops.boarding, [['College Station', 3]]);
  assert.deepEqual(stops.exit, [['Finch Station', 2], ['College Station', 1]]);
  assert.deepEqual(stops.all, [['College Station', 4], ['Finch Station', 2]]);
});

test('a rider who only used platforms sees the station name, in the library or not', () => {
  assert.deepEqual(count([ttc('College Station - Northbound Platform', 'Finch Station - Subway Platform')]).all,
    [['College Station', 1], ['Finch Station', 1]]);
  assert.deepEqual(count([ttc('Main Station - Eastbound Platform'), ttc('Main Station Platform 2')], []).all,
    [['Main Station', 2]]);
});

test('all-caps GO platforms fold into the station, shown in mixed case', () => {
  const go = name => ({ agency: 'GO Transit', startStopName: name });
  const trips = [go('HAMILTON GO CENTRE PLATFORM 17'), go('HAMILTON GO CENTRE PLATFORM 17'), go('Hamilton GO Centre')];
  assert.deepEqual(count(trips, []).all, [['Hamilton GO Centre', 3]]);
  const library = [
    { name: 'CONFEDERATION GO PLATFORM 4', agency: 'HSR' },
    { name: 'Confederation GO', agency: 'GO Transit' },
  ];
  assert.deepEqual(count([{ agency: 'HSR', startStopName: 'CONFEDERATION GO PLATFORM 4' }], library).all,
    [['Confederation GO', 1]]);
});

test('letter case never splits a stop, and agencies that differ only in case are told apart', () => {
  const at = (agency, startStopName) => ({ agency, startStopName });
  assert.deepEqual(count([at('GO Transit', 'Oakville Go'), at('GO Transit', 'Oakville GO'), at('GO Transit', 'Oakville GO')], []).all,
    [['Oakville GO', 3]]);
  assert.deepEqual(count([at('Oakville Transit', 'Oakville Go'), at('GO Transit', 'Oakville GO')], []).all,
    [['Oakville Go (Oakville Transit)', 1], ['Oakville GO (GO Transit)', 1]]);
});

test('sides of a street stay apart, and so do agencies', () => {
  assert.equal(count([ttc('Spadina Ave at College St North Side', 'Spadina Ave at College St South Side'), ttc('Spadina Ave at College St')], []).all.length, 3);
  const trips = ['TTC', 'GO Transit'].map(agency => ({ agency, startStopName: 'Union Station - Subway Platform' }));
  assert.deepEqual(count(trips, []).all, [['Union Station (TTC)', 1], ['Union Station (GO Transit)', 1]]);
});

test('a platform far from the station that shares its name stays its own stop', () => {
  const library = [
    { name: 'Central Station', agency: 'TTC', lat: 43.65, lng: -79.38 },
    { name: 'Central Station - Northbound Platform', agency: 'TTC', lat: 43.75, lng: -79.38 },
  ];
  assert.deepEqual(count([ttc('Central Station', 'Central Station - Northbound Platform')], library).all,
    [['Central Station', 1], ['Central Station - Northbound Platform', 1]]);

  // With no station record, the odd one out stays apart wherever it sits in the library.
  const platforms = [['1', 43.75], ['4', 43.65], ['5', 43.6501]].map(([number, lat]) => (
    { name: `Cooke Terminal Platform ${number}`, agency: 'TTC', lat, lng: -79.38 }));
  assert.deepEqual(count(platforms.map(stop => ttc(stop.name)), platforms).all,
    [['Cooke Terminal', 2], ['Cooke Terminal Platform 1', 1]]);
});

test('the Annual Pass agrees with the stop count, and a ride within one station still counts', async () => {
  const { passFacts } = await import('../js/shared/pass-stats.js');
  const startTime = new Date('2026-09-14T12:00:00Z');
  const trips = [
    { agency: 'TTC', route: '1', duration: 5, startTime, startStopName: 'College Station - Northbound Platform', endStopName: 'College Station - Southbound Platform' },
    { agency: 'TTC', route: '1', duration: 8, startTime, startStopName: 'College Station', endStopName: 'Finch Station - Subway Platform' },
    ...Array.from({ length: 9 }, () => ({ agency: 'TTC', route: '1', duration: 4, startTime, startStopName: 'College Station', endStopName: 'Finch Station' })),
  ];
  const resolveStop = stopIdentityResolver(STATIONS, lower);
  const facts = passFacts(trips, { resolveStop });
  const [name, uses] = tripsByStop(trips, resolveStop).all[0];
  assert.deepEqual(facts.topStop, { name, count: uses });
  assert.equal(facts.habits.commuting.count, 10);
  assert.equal(facts.longest.minutes, 8);
  assert.equal(facts.longest.to, 'Finch Station');
  assert.equal(tripsByStop(trips, resolveStop).all.length, 2);
});
