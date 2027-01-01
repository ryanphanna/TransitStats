/**
 * Totals for all time and each year (lib/ride-periods.js), from made-up rides.
 * Run with: node --test test_ride_periods.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ridePeriods } = require('./lib/ride-periods');
const { stopResolverFor } = require('./lib/stop-resolver');
const { publicProfileRides } = require('./lib/public-profile');

const NOW = Date.parse('2027-03-01T17:00:00Z');
const LIBRARY = [
  { agency: 'TTC', code: '1001', name: 'Maple Station', aliases: ['Maple Stn'] },
  { agency: 'TTC', name: 'Maple Station - Northbound Platform' },
  { agency: 'TTC', name: 'Birch Ave at Cedar St' },
];
const ride = (start, extra = {}) => ({
  agency: 'TTC', route: '1', timezone: 'America/Toronto', duration: 20,
  startTime: new Date(start), endTime: new Date(Date.parse(start) + 20 * 60000), ...extra,
});
const periodsOf = (trips, presto = []) =>
  ridePeriods(publicProfileRides(trips, presto, { now: NOW }).statTrips, stopResolverFor(LIBRARY));

test('two spellings, a stop code and a platform of one stop are one stop', () => {
  const { all } = periodsOf([
    ride('2026-05-01T12:00:00Z', { startStopName: 'Maple Stn', endStopName: 'Birch & Cedar' }),
    ride('2026-05-02T12:00:00Z', { startStopCode: '1001', endStopName: 'Birch Ave / Cedar St' }),
    ride('2026-05-03T12:00:00Z', { startStopName: 'maple station - northbound platform', endStopName: 'Birch Ave and Cedar St' }),
    ride('2026-05-04T12:00:00Z', { startStopName: 'Birch Ave at Cedar St', endStopName: 'Maple Station' }),
  ]);
  // "Birch & Cedar" is not a spelling the library knows, so it stays its own stop.
  assert.equal(all.stops, 3);
  assert.deepEqual(all.topStops, [
    { name: 'Maple Station', count: 4 }, { name: 'Birch Ave at Cedar St', count: 3 }, { name: 'Birch & Cedar', count: 1 },
  ]);
});

test('only the five most used stops are listed', () => {
  const { all } = periodsOf([1, 2, 3, 4].map(n =>
    ride(`2026-05-0${n}T12:00:00Z`, { startStopName: `Stop ${n}`, endStopName: `Exit ${n}` })));
  assert.equal(all.stops, 8);
  assert.equal(all.topStops.length, 5);
});

test('routes are grouped by the shared rule, with the agency of each', () => {
  const { all } = periodsOf([
    ride('2026-05-01T12:00:00Z', { route: '510a' }),
    ride('2026-05-02T12:00:00Z', { route: '510 Shuttle' }),
    ride('2026-05-03T12:00:00Z', { route: '7', agency: null }),
  ]);
  assert.deepEqual(all.routes.map(({ name, agency, count }) => [name, agency, count]), [['510', 'TTC', 2], ['7', null, 1]]);
  assert.ok(all.routes.every(route => typeof route.id === 'string' && route.id));
});

test('a ride counts in the year it happened in its own time zone', () => {
  const periods = periodsOf([
    // 11:30 pm on 31 December in Toronto and in Los Angeles; both are already January in UTC.
    ride('2026-01-01T04:30:00Z'),
    ride('2027-01-01T07:30:00Z', { agency: 'LA Metro', timezone: 'America/Los_Angeles' }),
    // 12:30 am on 1 January in Toronto.
    ride('2027-01-01T05:30:00Z'),
  ]);
  assert.deepEqual(Object.fromEntries(Object.entries(periods).map(([key, p]) => [key, p.trips])),
    { all: 3, 2025: 1, 2026: 1, 2027: 1 });
  assert.equal(periods['2026'].routes[0].agency, 'LA Metro');
});

test('an undated ride counts only in all, and an active ride nowhere', () => {
  const periods = periodsOf([
    ride('2026-05-01T12:00:00Z', { startStopName: 'Maple Station' }),
    ride('2026-05-01T12:00:00Z', { startTime: null, duration: 500, startStopName: 'Undated Stop' }),
    ride('2027-03-01T16:00:00Z', { endTime: null, duration: null, startStopName: 'Active Stop' }),
  ]);
  assert.deepEqual(Object.keys(periods).sort(), ['2026', 'all']);
  assert.deepEqual([periods.all.trips, periods.all.days, periods.all.stops], [2, 1, 2]);
  assert.equal(periods['2026'].trips, 1);
  // With no start time it can't be shown as the longest or first ride.
  assert.equal(periods.all.longest.stop, 'Maple Station');
  assert.equal(periods.all.first.stop, 'Maple Station');
});

test('a PRESTO ride that was also logged counts once; one that was not joins in', () => {
  const tap = (ms, name) => ({
    type: 'fare_payment', agency: 'TTC', amountCents: 330, occurredAtSortKey: ms,
    location: name, stopMatchStatus: 'matched', matchedStop: { name },
  });
  const logged = Date.parse('2026-05-01T12:00:00Z');
  const { all, 2026: year } = periodsOf(
    [ride('2026-05-01T12:00:00Z', { startStopName: 'Maple Stn' })],
    // PRESTO times are saved as the local clock: 8:02 am in Toronto is 12:02 UTC.
    [tap(logged + 2 * 60000 - 4 * 3600000, 'Maple Station'), tap(Date.parse('2026-04-10T09:00:00Z'), 'Maple Station')],
  );
  assert.equal(all.trips, 2);
  assert.deepEqual(all.topStops, [{ name: 'Maple Station', count: 2 }]);
  assert.deepEqual([all.first.route, all.first.agency, all.first.stop, all.first.minutes], [null, 'TTC', 'Maple Station', null]);
  assert.deepEqual(year, all);
});

test('longest and first rides, and a rider with none', () => {
  const { all } = periodsOf([
    ride('2026-05-03T12:00:00Z', { duration: 90.4, route: '510a', startStopName: 'Maple Stn' }),
    ride('2026-05-02T12:00:00Z', { duration: 90.4, route: '510a', startStopName: 'Maple Stn' }),
    ride('2026-05-01T12:00:00Z', { duration: null, route: '  ', agency: null, startStopName: null }),
  ]);
  // Equal lengths: the earlier one. The route is named as in `routes`, and minutes are whole.
  assert.deepEqual(all.longest, { route: '510', agency: 'TTC', stop: 'Maple Station', startMs: Date.parse('2026-05-02T12:00:00Z'), minutes: 90 });
  assert.deepEqual(all.first, { route: null, agency: null, stop: null, startMs: Date.parse('2026-05-01T12:00:00Z'), minutes: null });
  assert.equal(all.hours, 3);
  assert.deepEqual(periodsOf([]), {
    all: { trips: 0, days: 0, agencies: 0, hours: 0, routes: [], stops: 0, topStops: [], longest: null, first: null },
  });
});
