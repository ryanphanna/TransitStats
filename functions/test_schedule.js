const { test } = require('node:test');
const assert = require('node:assert/strict');
const { directionAtStop, departuresFrom, referenceIsFresh } = require('./lib/schedule');

const service = (...headsigns) => ({ departures: headsigns.map(headsign => ({ route: '511', departure: 600, headsign })) });

test('directionAtStop: only an exclusively opposite headsign rules a direction out', () => {
  assert.equal(directionAtStop(service('South - 511 towards Exhibition'), '511', 'Northbound'), 'no');
  assert.equal(directionAtStop(service('North - 511 towards Station'), '511A', 'Northbound'), 'yes');
  assert.equal(directionAtStop(service('East - 511 Short Turn'), '511', 'Northbound'), 'unknown');
  assert.equal(directionAtStop(service('511 towards Exhibition'), '511', 'Northbound'), 'unknown');
  assert.equal(directionAtStop(service('South - 511'), '509', 'Northbound'), 'unknown');
  assert.equal(directionAtStop(null, '511', 'Northbound'), 'unknown');
});

test('departuresFrom leaves out last stops and stops with no boarding', () => {
  const index = {
    routes: [['r1', '511']], headsigns: ['North - 511'], noPickup: [1, 0],
    trips: [[0, 0, 1, 3], [0, 0, 1, 3]],
  };
  assert.deepEqual(departuresFrom(index, [[0, 0, 100, 100, 0, 2, 120, 120, 1, 0, 200, 200]]),
    [{ route: '511', departure: 100, headsign: 'North - 511' }]);
});

test('referenceIsFresh: a timetable read far from today is not used', () => {
  const now = Date.UTC(2026, 11, 21);
  assert.equal(referenceIsFresh('20261223', now), true);
  assert.equal(referenceIsFresh('20260801', now), false);
  assert.equal(referenceIsFresh(undefined, now), false);
});
