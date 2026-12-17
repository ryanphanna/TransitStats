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
