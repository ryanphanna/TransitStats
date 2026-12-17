const { test } = require('node:test');
const assert = require('node:assert/strict');
const audit = require('./lib/stop-audit');

const at = iso => Date.parse(iso);
const union = { lat: 43.6453, lng: -79.3806 };
const hamilton = { lat: 43.2557, lng: -79.8711 };
const places = { Union: union, Hamilton: hamilton };
const locate = trip => places[trip.startStopName] || null;

test('finds stops with a missing or impossible location', () => {
  const stops = [{ name: 'ok', ...union }, { name: 'none' }, { name: 'zero', lat: 0, lng: 0 }, { name: 'off the map', lat: 43.6, lng: -7939902684521637 }];
  assert.deepEqual(audit.stopsWithoutLocation(stops).map(stop => stop.name), ['none', 'zero', 'off the map']);
});

test('compares stop numbers within the same agency, and puts same-name mistakes first', () => {
  const stops = [
    { agency: 'HSR', code: '1087', name: 'MAIN at MACNAB', ...hamilton },
    { agency: 'CDTA', code: '00374', name: 'Western Ave', lat: 42.6706, lng: -73.8194 },
    { agency: 'TTC', code: '1', name: 'Union', ...union },
  ];
  const atlas = new Map([
    ['HSR', [{ code: '1087', name: 'BARTON at LEINSTER', lat: 43.2545, lon: -79.8288 }]],
    ['CDTA', [{ code: '00374', name: 'Western Ave', lat: 42.6848, lon: -73.8488 }]],
    ['TTC', [{ code: '1', name: 'Union', lat: 43.6455, lon: -79.3807 }]],
  ]);
  assert.deepEqual(audit.stopsFarFromAtlas(stops, atlas).map(row => [row.stop.code, row.sameName]), [['00374', true], ['1087', false]]);
});

test('lists rides we cannot place, but not ones nobody can answer', () => {
  const trips = [{ id: 'a', startStopName: 'Dundas Weat' }, { id: 'b' }, { id: 'c', startStopName: '16536', startStopUnknown: true }, { id: 'd', startStopName: 'Union' }];
  assert.deepEqual(audit.ridesWithoutPlace(trips, locate).map(trip => trip.id), ['a']);
  assert.equal(audit.isAnswerableImport({ location: '0' }), false);
  assert.equal(audit.isAnswerableImport({ location: '13156', stopUnknown: true }), false);
  assert.equal(audit.isAnswerableImport({ location: 'Union Station' }), true);
});

test('flags a jump that is too fast, not a normal train ride or rough times', () => {
  const ride = (id, startStopName, iso, extra = {}) => ({ id, startStopName, at: at(iso), ...extra });
  const jump = audit.impossibleJumps([ride('a', 'Union', '2026-06-17T13:06Z'), ride('b', 'Hamilton', '2026-06-17T13:18Z')], locate);
  assert.equal(jump.length, 1);
  assert.equal(jump[0].minutes, 12);
  assert.equal(audit.impossibleJumps([ride('a', 'Union', '2026-06-17T13:00Z'), ride('b', 'Hamilton', '2026-06-17T14:10Z')], locate).length, 0);
  assert.equal(audit.impossibleJumps([ride('a', 'Union', '2024-04-20T21:45Z', { timing_reliability: 'approximate' }), ride('b', 'Hamilton', '2024-04-20T21:59Z')], locate).length, 0);
});

test('finds a ride logged under one agency and tapped under another', () => {
  // PRESTO times are Toronto wall-clock times stored as if they were UTC.
  const tap = { agency: 'TTC', location: 'Exhibition Loop at Manitoba Dr', occurredAtSortKey: Date.UTC(2026, 4, 17, 18, 35) };
  const trip = { agency: 'HSR', startStopName: 'Exhibition Loop at Manitoba Dr', at: at('2026-05-17T22:34:00Z') };
  assert.equal(audit.possibleDoubleCounts([trip], [tap]).length, 1);
  assert.equal(audit.possibleDoubleCounts([{ ...trip, agency: 'TTC' }], [tap]).length, 0);
  assert.equal(audit.possibleDoubleCounts([{ ...trip, at: at('2026-05-17T23:34:00Z') }], [tap]).length, 0);
});
