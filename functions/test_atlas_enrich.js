const test = require('node:test');
const assert = require('node:assert');
const { buildStopEnrichment, MAX_ENRICH_DISTANCE_M } = require('./lib/atlas-enrich');

const meta = (stops) => ({ generatedAt: 'x', stopCount: stops.length, stops });

test('buildStopEnrichment: fills direction, routes, official alias on a bare stop', () => {
  const result = buildStopEnrichment(
    { code: '7349', name: 'Spadina / Dundas', aliases: [] },
    meta([{ code: '7349', id: '7349', name: 'Spadina Ave at Dundas St West North Side', routes: ['510', '310'], direction: 'Northbound' }])
  );
  assert.deepEqual(result.stopUpdate, {
    direction: 'Northbound',
    newRoutes: ['510', '310'],
    newAliases: ['Spadina Ave at Dundas St West North Side'],
  });
  assert.deepEqual(result.stopRoutes, ['510', '310']);
});

test('buildStopEnrichment: a bare number in the feed is never proposed as an alias (RYN-977)', () => {
  const result = buildStopEnrichment(
    { code: '2812', name: 'Lawrence / Blaine', aliases: [] },
    meta([{ code: '2812', id: '2812', name: '2040', routes: ['162'], direction: 'Eastbound' }])
  );
  assert.equal(result.stopUpdate.newAliases, undefined);
});

test('buildStopEnrichment: never proposes touching name; existing values kept', () => {
  const result = buildStopEnrichment(
    { code: '7349', name: 'My Corner', direction: 'Southbound', routes: ['510'], aliases: ['Spadina Ave at Dundas St West North Side'] },
    meta([{ code: '7349', id: '7349', name: 'Spadina Ave at Dundas St West North Side', routes: ['510', '310'], direction: 'Northbound' }])
  );
  // direction already set (even though it disagrees) — not overwritten
  assert.equal(result.stopUpdate.direction, undefined);
  assert.deepEqual(result.stopUpdate.newRoutes, ['310']);
  assert.equal(result.stopUpdate.newAliases, undefined);
  assert.equal(Object.hasOwn(result.stopUpdate, 'name'), false);
});

test('buildStopEnrichment: paired platforms sharing a code only agree-on facts', () => {
  const result = buildStopEnrichment(
    { code: '99', name: 'X', aliases: [] },
    meta([
      { code: '99', id: 'a', name: 'X St North Side', routes: ['510'], direction: 'Northbound' },
      { code: '99', id: 'b', name: 'X St South Side', routes: ['510'], direction: 'Southbound' },
    ])
  );
  assert.equal(result.stopUpdate.direction, undefined, 'conflicting directions -> no direction');
  assert.deepEqual(result.stopUpdate.newRoutes, ['510']);
  assert.deepEqual(result.stopUpdate.newAliases, ['X St North Side', 'X St South Side']);
});

test('buildStopEnrichment: returns null when nothing to add or no match', () => {
  const full = { code: '1', name: 'A', direction: 'Northbound', routes: ['510'], aliases: ['Official A'] };
  assert.equal(buildStopEnrichment(full, meta([{ code: '1', id: '1', name: 'Official A', routes: ['510'], direction: 'Northbound' }])), null);
  assert.equal(buildStopEnrichment({ code: '404', name: 'B' }, meta([])), null);
  assert.equal(buildStopEnrichment({ name: 'no code' }, meta([])), null);
});

test('buildStopEnrichment distance guard: a near entry enriches', () => {
  const result = buildStopEnrichment(
    { code: '7349', name: 'Spadina / Dundas', lat: 43.6529, lng: -79.3999, aliases: [] },
    meta([{ code: '7349', name: 'Spadina Ave at Dundas', lat: 43.6531, lon: -79.3999, routes: ['510'], direction: 'Northbound' }])
  );
  assert.deepEqual(result.stopUpdate.newRoutes, ['510']);
  assert.equal(result.stopUpdate.direction, 'Northbound');
});

test('buildStopEnrichment distance guard: a far entry is skipped with one warning', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const result = buildStopEnrichment(
    { code: '7349', name: 'Mine', lat: 43.6529, lng: -79.3999, aliases: [] },
    meta([{ code: '7349', name: 'Far Away Stop', lat: 43.7529, lon: -79.3999, routes: ['510'], direction: 'Northbound' }])
  );
  assert.equal(result, null);
  assert.equal(warn.mock.callCount(), 1);
  const msg = warn.mock.calls[0].arguments[0];
  assert.ok(msg.includes('7349') && /\d+ m away/.test(msg));
  assert.ok(MAX_ENRICH_DISTANCE_M > 0);
});

test('buildStopEnrichment distance guard: a doc without coordinates behaves as before', () => {
  const result = buildStopEnrichment(
    { code: '7349', name: 'Mine', aliases: [] },
    meta([{ code: '7349', name: 'Far Away Stop', lat: 43.7529, lon: -79.3999, routes: ['510'], direction: 'Northbound' }])
  );
  assert.deepEqual(result.stopUpdate.newRoutes, ['510']);
});

test('buildStopEnrichment distance guard: paired platforms near the doc both count, a far namesake does not', () => {
  const result = buildStopEnrichment(
    { code: '99', name: 'X', lat: 43.65, lng: -79.4, aliases: [] },
    meta([
      { code: '99', name: 'X St North Side', lat: 43.6501, lon: -79.4, routes: ['510'], direction: 'Northbound' },
      { code: '99', name: 'X St South Side', lat: 43.6499, lon: -79.4, routes: ['310'], direction: 'Southbound' },
      { code: '99', name: 'Elsewhere', lat: 43.75, lon: -79.4, routes: ['999'], direction: 'Northbound' },
    ])
  );
  assert.equal(result.stopUpdate.direction, undefined);
  assert.deepEqual(result.stopUpdate.newRoutes, ['510', '310']);
  assert.deepEqual(result.stopUpdate.newAliases, ['X St North Side', 'X St South Side']);
});

test('findAtlasStopByCode: rejects an unsafe slug before building a URL, and caches errors only briefly', async () => {
  const { findAtlasStopByCode, resetMetaCacheForTests } = require('./lib/atlas-enrich');
  const agencyModule = require('./atlas-agency');
  agencyModule.resetAgencyCachesForTests();
  resetMetaCacheForTests();
  const original = global.fetch;
  const urls = [];
  global.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).endsWith('/atlas/agencies.json')) {
      return { ok: true, status: 200, json: async () => ({ agencies: [{ slug: '../evil', name: 'Evil Transit' }, { slug: 'okslug', name: 'Ok Transit' }] }) };
    }
    return { ok: false, status: 500, json: async () => ({}) };
  };
  try {
    assert.equal((await findAtlasStopByCode('Evil Transit', '1')).status, 'notFound');
    assert.ok(!urls.some(u => u.includes('evil')), 'no request is made for a slug that fails the pattern');
    assert.equal((await findAtlasStopByCode('Ok Transit', '1')).status, 'error');
    const before = urls.length;
    assert.equal((await findAtlasStopByCode('Ok Transit', '1')).status, 'error');
    assert.equal(urls.length, before, 'an error is cached for a short time, not refetched every call');
  } finally {
    global.fetch = original;
    agencyModule.resetAgencyCachesForTests();
    resetMetaCacheForTests();
  }
});
