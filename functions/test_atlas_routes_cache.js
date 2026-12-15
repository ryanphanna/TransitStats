const test = require('node:test');
const assert = require('node:assert');

const line = (name, coords) => ({
  type: 'Feature',
  properties: { routeShortName: name, routeLongName: `${name} Long`, routeId: name, extra: 'dropped' },
  geometry: { type: 'LineString', coordinates: coords },
});

test('one download per agency, only trimmed data cached, cache capped at 12 agencies', async () => {
  const calls = [];
  global.fetch = async url => {
    calls.push(url);
    await new Promise(r => setTimeout(r, 5));
    return { ok: true, json: async () => ({ features: [line('1', [[0, 0], [1, 1]]), line('1', [[0, 0], [1, 1]]), line('2', [[2, 2], [3, 3]])] }) };
  };
  const { _test } = require('./atlas-routes');
  const [a, b] = await Promise.all([_test.getAgencyRoutes('ttc'), _test.getAgencyRoutes('ttc')]);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(a, b);
  assert.strictEqual(a.lines.length, 2);
  assert.deepStrictEqual(a.routes.map(r => r.routeShortName), ['1', '2']);
  assert.strictEqual(a.lines[0].properties.extra, undefined);
  assert.strictEqual(_test.inFlight.size, 0);

  for (let i = 0; i < 15; i += 1) await _test.getAgencyRoutes(`agency-${i}`);
  assert.strictEqual(_test.cache.size, 12);
  assert.ok(!_test.cache.has('ttc'));
});

test('pickRoutes returns only the requested routes by short name or id', () => {
  const { pickRoutes } = require('./lib/atlas-route-shapes');
  const lines = [{ properties: { routeShortName: '1', routeId: 'r1' } }, { properties: { routeShortName: '2', routeId: 'r2' } }];
  assert.deepStrictEqual(pickRoutes(lines, new Set(['r2'])).map(f => f.properties.routeShortName), ['2']);
  assert.deepStrictEqual(pickRoutes(lines, new Set(['1'])).map(f => f.properties.routeShortName), ['1']);
});
