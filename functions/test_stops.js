/**
 * Tests for route-aware stop lookup in db/stops.
 * Run with: node test_stops.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function loadStopsModule({ stops = [], stopRoutes = {}, failQueries = false, scans = [], writes = [], createError = null } = {}) {
  // stops.js and the modules it is split into, loaded fresh (so the cache starts empty) with the fakes.
  const stopsPaths = ['./lib/db/stops', './lib/db/stops-cache', './lib/db/stop-matching']
    .map(path => require.resolve(path));
  stopsPaths.forEach(path => delete require.cache[path]);

  const wrapDoc = (id, data) => ({
    id,
    data: () => data,
    ref: { update: async () => {} },
  });

  const fakeDb = {
    collection(name) {
      if (name === 'stops') {
        return {
          doc(id) {
            return {
              set: async (data, opts) => { writes.push({ op: 'set', id, data, opts }); },
              create: async (data) => { if (createError) throw createError; writes.push({ op: 'create', id, data }); },
              update: async (data) => { writes.push({ op: 'update', id, data }); },
            };
          },
          where(field, op, value) {
            if (field === 'agencies' && (op === 'array-contains' || op === 'array-contains-any')) {
              const wanted = op === 'array-contains' ? [value] : value;
              const docs = stops
                .filter(s => Array.isArray(s.data.agencies) && s.data.agencies.some(a => wanted.includes(a)))
                .map(s => wrapDoc(s.id, s.data));
              return {
                // code lookup: .where('agencies', ...).where('code', '==', x).limit(1).get()
                where(field2, op2, value2) {
                  const byCode = docs.filter(d => d.data()[field2] === value2);
                  return { limit: () => ({ get: async () => ({ docs: byCode, empty: byCode.length === 0 }) }) };
                },
                get: async () => { if (failQueries) throw new Error('unavailable'); return { docs, empty: docs.length === 0 }; },
              };
            }
            throw new Error(`Unexpected stops.where: ${field} ${op}`);
          },
          get: async () => { scans.push('stops'); return { docs: stops.map(s => wrapDoc(s.id, s.data)) }; },
        };
      }

      if (name === 'stopRoutes') {
        return {
          doc(docId) {
            const routes = stopRoutes[docId];
            return {
              get: async () => ({
                exists: Array.isArray(routes),
                data: () => ({ routes: routes || [] }),
              }),
            };
          },
        };
      }

      throw new Error(`Unexpected collection: ${name}`);
    },
  };

  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (parent && stopsPaths.includes(parent.id)) {
      if (request === './core') return { db: fakeDb, FieldValue: { arrayUnion: (...v) => ({ _op: 'arrayUnion', values: v }) } };
      if (request === '../constants') return { AGENCY_CITY: { TTC: 'Toronto' } };
      if (request === 'firebase-admin') {
        return {
          firestore: {
            FieldValue: { arrayUnion: (...v) => ({ _op: 'arrayUnion', values: v }) },
          },
        };
      }
    }
    return originalLoad(request, parent, isMain);
  };

  try {
    return require('./lib/db/stops');
  } finally {
    Module._load = originalLoad;
  }
}

test('lookupStop: a stop published with "+" is found by other corner spellings (PLA-1390)', async () => {
  const { lookupStop } = loadStopsModule({
    stops: [{ id: 'corner', data: { name: 'ELM ST + OAK AVE', code: '100', agencies: ['TTC'] } }],
  });
  for (const typed of ['Elm St / Oak Ave', 'Elm St at Oak Ave', 'Oak / Elm']) {
    assert.equal((await lookupStop(null, typed, 'TTC'))?.id, 'corner', typed);
  }
});

test('lookupStop: a texted route confirms a "+" corner stop only when the stop serves it (PLA-1390)', async () => {
  const { lookupStop } = loadStopsModule({
    stops: [{ id: 'corner', data: { name: 'ELM ST + OAK AVE', code: '100', agencies: ['TTC'] } }],
    stopRoutes: { TTC_100: ['52'] },
  });
  assert.equal((await lookupStop(null, 'Elm St at Oak Ave', 'TTC', '52'))?.id, 'corner');
  assert.equal(await lookupStop(null, 'Elm St at Oak Ave', 'TTC', '7'), null);
});

test('lookupStop: prefers candidate whose stopRoutes serves the requested route', async () => {
  const { lookupStop } = loadStopsModule({
    stops: [
      {
        id: 's_2070',
        data: { agencies: ['TTC'], code: '2070', name: 'Grove / Juniper', aliases: [] },
      },
      {
        id: 's_5360',
        data: { agencies: ['TTC'], code: '5360', name: 'Grove / Juniper', aliases: [] },
      },
    ],
    stopRoutes: {
      TTC_2070: ['929'],
      TTC_5360: ['52', '52B'],
    },
  });

  const result = await lookupStop(null, 'Grove / Juniper', 'TTC', '52B');
  assert.ok(result);
  assert.equal(result.stopCode, '5360');
});

test('lookupStop: uses transfer complex plus direction to resolve a generic stop name', async () => {
  const { lookupStop } = loadStopsModule({
    stops: [
      {
        id: 'line1_college',
        data: { agencies: ['TTC'], code: '9001', name: 'College', aliases: ['College Station'] },
      },
      {
        id: 'ttc_760',
        data: { agencies: ['TTC'], code: '760', name: 'College Station', aliases: ['College / Yonge'], direction: 'Westbound' },
      },
      {
        id: 'ttc_761',
        data: { agencies: ['TTC'], code: '761', name: 'College Station', aliases: ['College / Yonge'], direction: 'Eastbound' },
      },
    ],
    stopRoutes: {
      TTC_9001: ['1'],
      TTC_760: ['506'],
      TTC_761: ['506'],
    },
  });

  const result = await lookupStop(null, 'College', 'TTC', '506', 'Westbound');
  assert.ok(result);
  assert.equal(result.stopCode, '760');
});

test('lookupStop: generic subway stop still resolves to the line stop', async () => {
  const { lookupStop } = loadStopsModule({
    stops: [
      {
        id: 'line1_college',
        data: { agencies: ['TTC'], code: '9001', name: 'College', aliases: ['College Station'] },
      },
      {
        id: 'ttc_760',
        data: { agencies: ['TTC'], code: '760', name: 'College Station', aliases: ['College / Yonge'], direction: 'Westbound' },
      },
    ],
    stopRoutes: {
      TTC_9001: ['1'],
      TTC_760: ['506'],
    },
  });

  const result = await lookupStop(null, 'College', 'TTC', '1', 'Northbound');
  assert.ok(result);
  assert.equal(result.stopCode, '9001');
});

test('lookupStop: direction in a platform name resolves over a generic station', async () => {
  const { lookupStop } = loadStopsModule({
    stops: [
      {
        id: 'ttc_college_nb_platform',
        data: {
          agencies: ['TTC'],
          code: '9001-N',
          name: 'College Station - Northbound Platform',
          aliases: ['College'],
        },
      },
      {
        id: 'ttc_college_station',
        data: {
          agencies: ['TTC'],
          code: '9001',
          name: 'College Station',
          aliases: ['College'],
        },
      },
    ],
    stopRoutes: {
      'TTC_9001-N': ['1'],
      TTC_9001: ['1'],
    },
  });

  const result = await lookupStop(null, 'College', 'TTC', '1', 'Northbound');
  assert.ok(result);
  assert.equal(result.stopCode, '9001-N');
});

test('lookupStop: punctuation-only duplicate names resolve to one stop', async () => {
  const { lookupStop } = loadStopsModule({
    stops: [
      {
        id: 'ttc_st_clair_spaced',
        data: { agencies: ['TTC'], code: '1001', name: 'St Clair West Station', aliases: ['St Clair West'] },
      },
      {
        id: 'ttc_st_clair_punctuated',
        data: { agencies: ['TTC'], code: '1002', name: 'St.Clair West Station', aliases: ['St Clair West'] },
      },
    ],
    stopRoutes: {
      TTC_1001: ['1'],
      TTC_1002: ['1'],
    },
  });

  const result = await lookupStop(null, 'St Clair West', 'TTC', '1', 'Southbound');
  assert.ok(result);
  assert.ok(['1001', '1002'].includes(result.stopCode));
});

test('lookupStop: returns null when multiple same-name candidates are unconfirmed for route', async () => {
  const { lookupStop } = loadStopsModule({
    stops: [
      {
        id: 's_a',
        data: { agencies: ['TTC'], code: '1000', name: 'Main / King', aliases: [] },
      },
      {
        id: 's_b',
        data: { agencies: ['TTC'], code: '1001', name: 'Main / King', aliases: [] },
      },
    ],
    stopRoutes: {
      TTC_1000: ['1'],
      TTC_1001: ['2'],
    },
  });

  const result = await lookupStop(null, 'Main / King', 'TTC', '999');
  assert.equal(result, null);
});

test('lookupStop: transfer-complex ambiguity stays unresolved without direction', async () => {
  const { lookupStop } = loadStopsModule({
    stops: [
      {
        id: 'ttc_760',
        data: { agencies: ['TTC'], code: '760', name: 'College Station', aliases: ['College / Yonge'], direction: 'Westbound' },
      },
      {
        id: 'ttc_761',
        data: { agencies: ['TTC'], code: '761', name: 'College Station', aliases: ['College / Yonge'], direction: 'Eastbound' },
      },
    ],
    stopRoutes: {
      TTC_760: ['506'],
      TTC_761: ['506'],
    },
  });

  const result = await lookupStop(null, 'College', 'TTC', '506');
  assert.equal(result, null);
});

test('lookupStop: a station name finds its platform record and its parent as one stop', async () => {
  const { lookupStop } = loadStopsModule({
    stops: [
      { id: 'ttc_main_nb', data: { agencies: ['TTC'], code: '5001-N', name: 'Main Street Station - Northbound Platform', aliases: [] } },
      { id: 'ttc_main', data: { agencies: ['TTC'], code: '5001', name: 'Main Street Station', aliases: [] } },
    ],
    stopRoutes: { TTC_5001: ['2'], 'TTC_5001-N': ['2'] },
  });

  const result = await lookupStop(null, 'Main Street Station', 'TTC', '2');
  assert.ok(result, 'platform + parent should resolve to one stop, not stay ambiguous');
  assert.equal(result.stopCode, '5001');
});

test('lookupStop: a station typed with different punctuation still matches', async () => {
  const { lookupStop } = loadStopsModule({
    stops: [{ id: 'ttc_stg', data: { agencies: ['TTC'], code: '88', name: 'St. George Station', aliases: [] } }],
    stopRoutes: { TTC_88: ['1'] },
  });
  const result = await lookupStop(null, 'St George Station', 'TTC', '1');
  assert.equal(result?.stopCode, '88');
});

test('lookupStop: genuinely different stops that share a prefix are not matched', async () => {
  const { lookupStop } = loadStopsModule({
    stops: [{ id: 'ttc_cp', data: { agencies: ['TTC'], code: '12', name: 'College Park Station', aliases: [] } }],
    stopRoutes: { TTC_12: ['1'] },
  });
  assert.equal(await lookupStop(null, 'College Station', 'TTC', '1'), null);
});

test('lookupStopCheck: reports found / notFound / error and never mistakes an error for a missing stop', async () => {
  const stops = [{ id: 'ttc_88', data: { agencies: ['TTC'], code: '88', name: 'Main Station', aliases: [] } }];
  const ok = loadStopsModule({ stops, stopRoutes: { TTC_88: ['1'] } });
  assert.equal((await ok.lookupStopCheck(null, 'Main Station', 'TTC', '1')).status, 'found');
  assert.equal((await ok.lookupStopCheck(null, 'Nowhere Station', 'TTC', '1')).status, 'notFound');
  const broken = loadStopsModule({ stops, failQueries: true });
  assert.equal((await broken.lookupStopCheck(null, 'Main Station', 'TTC', '1')).status, 'error');
});

test('lookupStopCheck: no whole-collection scan (lookupStop still does one for other-agency stops)', async () => {
  const scans = [];
  const stops = [{ id: 'go_1', data: { agencies: ['GO Transit'], agency: 'GO Transit', code: '1', name: 'Zzyzx Terminal', aliases: [] } }];
  const m = loadStopsModule({ stops, scans });
  assert.equal((await m.lookupStopCheck(null, 'Zzyzx Terminal', 'TTC', '1')).status, 'notFound');
  assert.equal(scans.length, 0);
});

test('lookupStop: a platform asked for by its full name never resolves to its opposite-direction twin', async () => {
  const m = loadStopsModule({
    stops: [
      { id: 'sb', data: { agencies: ['TTC'], code: '9001-S', name: 'College Station - Southbound Platform', aliases: [] } },
      { id: 'nb', data: { agencies: ['TTC'], code: '9001-N', name: 'College Station - Northbound Platform', aliases: [] } },
    ],
    stopRoutes: { 'TTC_9001-N': ['1'], 'TTC_9001-S': ['1'] },
  });
  const result = await m.lookupStop(null, 'College Station - Northbound Platform', 'TTC', '1', 'Northbound');
  assert.equal(result?.stopCode, '9001-N');
  const southbound = await m.lookupStop(null, 'College Station - Southbound Platform', 'TTC', '1');
  assert.equal(southbound?.stopCode, '9001-S');
});

// --- Atlas fallback for stop codes missing from the library ---

function stubAtlas({ directory, metas, metaStatus = 200 } = {}) {
  const original = global.fetch;
  global.fetch = async (url) => {
    if (String(url).endsWith('/atlas/agencies.json')) return { ok: true, status: 200, json: async () => ({ agencies: directory }) };
    const slug = String(url).match(/atlas\/([^/]+)-stops-meta\.json/)?.[1];
    if (metaStatus !== 200) return { ok: false, status: metaStatus, json: async () => ({}) };
    if (metas[slug]) return { ok: true, status: 200, json: async () => ({ stops: metas[slug] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return () => { global.fetch = original; };
}

const ATLAS_DIRECTORY = [
  { slug: 'ttc', name: 'Toronto Transit Commission' },
  { slug: 'port-authority-pa', name: 'Pittsburgh Regional Transit' },
  { slug: 'bart', name: 'Bay Area Rapid Transit (BART)' },
];

test('lookupStop: an unknown stop code is found in the agency\'s Atlas stops-meta and added to the library', async () => {
  const restore = stubAtlas({
    directory: ATLAS_DIRECTORY,
    metas: { ttc: [{ code: '14444', name: 'Spadina Station', routes: ['1'], direction: 'Northbound', lat: 43.667, lon: -79.404 }] },
  });
  try {
    const writes = [];
    const m = loadStopsModule({ stops: [], writes });
    const result = await m.lookupStop('14444', null, 'TTC', '1');
    assert.equal(result?.stopCode, '14444');
    assert.equal(result.stopName, 'Spadina Station');
    assert.equal(writes.length, 1);
    assert.equal(writes[0].op, 'create'); // never set/merge: an existing doc can't be overwritten
    assert.deepEqual(writes[0].data.agencies, ['TTC']);
    assert.equal(writes[0].data.source, 'atlas');
  } finally { restore(); }
});

test('lookupStop: Atlas lookup stays inside the trip\'s agency (a TTC code is not matched against PRT)', async () => {
  const restore = stubAtlas({
    directory: ATLAS_DIRECTORY,
    metas: { 'port-authority-pa': [{ code: '55555', name: 'STEEL PLAZA STATION', routes: ['RED'] }], ttc: [] },
  });
  try {
    const m = loadStopsModule({ stops: [] });
    assert.equal(await m.lookupStop('55555', null, 'TTC', '1'), null);
    const pitt = await m.lookupStop('55555', null, 'PRT', 'RED');
    assert.equal(pitt?.stopCode, '55555');
  } finally { restore(); }
});

test('lookupStopCheck: finds the Atlas stop without writing, and an Atlas outage is an error, not "not found"', async () => {
  let restore = stubAtlas({ directory: ATLAS_DIRECTORY, metas: { ttc: [{ code: '14444', name: 'Spadina Station', routes: ['1'] }] } });
  try {
    const writes = [];
    const m = loadStopsModule({ stops: [], writes });
    assert.equal((await m.lookupStopCheck('14444', null, 'TTC', '1')).status, 'found');
    assert.equal(writes.length, 0);
    assert.equal((await m.lookupStopCheck('99999', null, 'TTC', '1')).status, 'notFound');
  } finally { restore(); }
  restore = stubAtlas({ directory: ATLAS_DIRECTORY, metas: {}, metaStatus: 500 });
  try {
    const m = loadStopsModule({ stops: [] });
    assert.equal((await m.lookupStopCheck('31313', null, 'BART', 'RED')).status, 'error');
  } finally { restore(); }
});

test('lookupStop: a code the library already has never calls Atlas', async () => {
  let calls = 0;
  const original = global.fetch;
  global.fetch = async () => { calls += 1; return { ok: false, status: 500 }; };
  try {
    const m = loadStopsModule({ stops: [{ id: 'ttc_1', data: { agencies: ['TTC'], code: '1', name: 'Known', aliases: [] } }] });
    assert.equal((await m.lookupStop('1', null, 'TTC', '1')).stopCode, '1');
    assert.equal(calls, 0);
  } finally { global.fetch = original; }
});

test('lookupStop: if the Atlas stop doc already exists, only this agency label is unioned in', async () => {
  const restore = stubAtlas({ directory: ATLAS_DIRECTORY, metas: { ttc: [{ code: '14444', name: 'Renamed By Atlas', routes: ['9'] }] } });
  try {
    const writes = [];
    const m = loadStopsModule({ stops: [], writes, createError: Object.assign(new Error('6 ALREADY_EXISTS'), { code: 6 }) });
    const result = await m.lookupStop('14444', null, 'TTC', '1');
    assert.equal(result?.stopCode, '14444');
    assert.equal(writes.length, 1);
    assert.equal(writes[0].op, 'update');
    assert.deepEqual(Object.keys(writes[0].data).sort(), ['agencies', 'updatedAt']); // name, routes, aliases, createdAt untouched
  } finally { restore(); }
});

test('lookupStop: a code the library has under another label of the agency is found there, not re-created from Atlas', async () => {
  let fetches = 0;
  const original = global.fetch;
  global.fetch = async () => { fetches += 1; return { ok: false, status: 500 }; };
  try {
    const writes = [];
    const m = loadStopsModule({
      stops: [{ id: 'go_un', data: { agencies: ['GO'], code: 'UN', name: 'Union Station GO', aliases: [] } }],
      writes,
    });
    const result = await m.lookupStop('UN', null, 'GO Transit', 'LW');
    assert.equal(result?.stopCode, 'UN');
    assert.equal(fetches, 0);
    assert.equal(writes.filter(w => w.op === 'create').length, 0);
  } finally { global.fetch = original; }
});

test('lookupStopCheck: { atlas: false } never consults Atlas', async () => {
  let fetches = 0;
  const original = global.fetch;
  global.fetch = async () => { fetches += 1; return { ok: false, status: 500 }; };
  try {
    const m = loadStopsModule({ stops: [] });
    assert.equal((await m.lookupStopCheck('777777', null, 'TTC', '1', null, { atlas: false })).status, 'notFound');
    assert.equal(fetches, 0);
  } finally { global.fetch = original; }
});

test('_findStopCandidates: a texted typo alias still reaches its transfer-complex siblings', () => {
  const { _findStopCandidates } = loadStopsModule();
  const doc = (id, data) => ({ id, data: () => data });
  const docs = [
    doc('station', { name: 'Union Station', aliases: ['Uniun Stn'], agencies: ['TTC'] }),
    doc('platform', { name: 'Union', aliases: [], agencies: ['TTC'] }),
    doc('other', { name: 'King Station', aliases: [], agencies: ['TTC'] }),
  ];
  const ids = _findStopCandidates('Uniun Stn', docs).map(c => c.id);
  assert.deepEqual(ids, ['station', 'platform']);
});

// --- Shared stops library cache (#345) ---

test('getStopsLibrary: concurrent calls share one collection read and the same frozen array', async () => {
  const scans = [];
  const stops = [{ id: 'a', data: { agencies: ['TTC'], agency: 'TTC', code: '1', name: 'Union Station', aliases: ['Union'], lat: 43.6, lng: -79.4 } }];
  const m = loadStopsModule({ stops, scans });
  const [a, b, c] = await Promise.all([m.getStopsLibrary(), m.getStopsLibrary(), m.getStopsLibrary()]);
  assert.equal(scans.length, 1);
  assert.equal(a, b);
  assert.equal(b, c);
  assert.equal(a[0].name, 'Union Station');
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a[0]) && Object.isFrozen(a[0].aliases));
  await m.getStopsLibrary();
  assert.equal(scans.length, 1);
});

test('getStopsLibrary: reloads after the one-hour TTL', async () => {
  const scans = [];
  const m = loadStopsModule({ stops: [{ id: 'a', data: { agencies: ['TTC'], name: 'Union Station' } }], scans });
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    const first = await m.getStopsLibrary();
    now += 59 * 60 * 1000;
    assert.equal(await m.getStopsLibrary(), first);
    assert.equal(scans.length, 1);
    now += 2 * 60 * 1000;
    const second = await m.getStopsLibrary();
    assert.equal(scans.length, 2);
    assert.notEqual(second, first);
  } finally {
    Date.now = realNow;
  }
});

test('lookupStop: the cross-agency fallback uses the cached library and invalidates it after adding an agency', async () => {
  const scans = [];
  const writes = [];
  const stops = [{ id: 'u', data: { agencies: ['UP Express'], name: 'Union', aliases: [], routes: ['UP'] } }];
  const m = loadStopsModule({ stops, scans, writes });
  await m.getStopsLibrary();
  assert.equal(scans.length, 1);

  const found = await m.lookupStop(null, 'Union', 'TTC');
  assert.equal(found?.id, 'u');
  assert.equal(scans.length, 1); // served from the cache, no second whole-collection read
  assert.notEqual(found, stops[0].data);

  await new Promise(resolve => setImmediate(resolve)); // let the background agencies write land
  assert.equal(writes.filter(w => w.op === 'update' && w.id === 'u').length, 1);
  await m.getStopsLibrary();
  assert.equal(scans.length, 2); // invalidated by the write, so the next read reloads
});

test('invalidateStopsLibrary: a load already in flight is not kept', async () => {
  const scans = [];
  const m = loadStopsModule({ stops: [{ id: 'a', data: { agencies: ['TTC'], name: 'Union Station' } }], scans });
  const pending = m.getStopsLibrary();
  m.invalidateStopsLibrary();
  await pending;
  await m.getStopsLibrary();
  assert.equal(scans.length, 2);
});

// RYN-926: the corners as the live library had them on 2026-11-29 (names, aliases, codes,
// directions, routes, coordinates).
const corner = (id, code, name, direction, routes, aliases = [], lat = null, lng = null) => ({
  id, data: { agencies: ['TTC'], agency: 'TTC', code, name, direction, routes, aliases, lat, lng },
});
const CORNER_STOPS = [
  corner('ky_15637', '15637', 'King St West at Yonge St West Side - King Station', 'Westbound', ['504', '503', '304'], [], 43.649058, -79.378565),
  corner('sk_7353', '7353', 'Spadina / King', 'Northbound', ['510', '310'], ['Spadina/King', '13161 Spadina / King', 'Spadina Ave at King St West North Side'], 43.645998, -79.395149),
  corner('sk_8126', '8126', 'Spadina / King', 'Southbound', ['510', '310'], ['Spadina Ave at King St West'], 43.645671, -79.395169),
  corner('sk_15647', '15647', 'Spadina / King', 'Westbound', ['504', '304'], ['King St West at Spadina Ave West Side'], 43.64537, -79.395811),
  corner('sk_15648', '15648', 'Spadina / King', 'Eastbound', ['504', '304'], ['King St West at Spadina Ave East Side', 'King / Spadina / 15648'], 43.645507, -79.394296),
  corner('sq_7355', '7355', 'Spadina Ave at Queen St West North Side', 'Northbound', ['510', '310'], ['7355', 'Spadina and Queen 7355', 'Spadina St / Queen St W'], 43.649178, -79.396495),
  corner('sq_8129', '8129', 'Spadina Ave at Queen St West South Side', 'Southbound', ['510', '510A', '510B', '310'], ['8129'], 43.64822, -79.396223),
  corner('sq_1634', '1634', 'Spadina Ave at Queen St West South Side', null, [], ['Spadina / Queen St W'], 43.64822, -79.396223),
  corner('qs_3088', '3088', 'Queen St West at Spadina Ave', 'Westbound', ['501', '501A', '301'], ['Spadina / Queen', 'Queen / Spadina'], 43.648886, -79.396062),
  corner('qs_6853', '6853', 'Queen St West at Spadina Ave', 'Eastbound', ['501', '301'], ['Spadina / Queen', 'Queen / Spadina'], 43.648381, -79.397609),
  corner('sd_2190', '2190', 'Spadina / Dundas', 'Westbound', ['505', '305'], ['Spadina and Dundas W', 'Dundas St West at Spadina Ave']),
  corner('sd_2189', '2189', 'Spadina / Dundas', 'Eastbound', ['505', '305'], ['Spadina & Dundas St West', 'Dundas St West at Spadina Ave'], 43.652776, -79.398341),
  corner('sd_7349', '7349', 'Spadina / Dundas', 'Northbound', ['510', '310'], ['Spadina/Dundas', 'Spadina Ave at Dundas St West North Side'], 43.653388, -79.398172),
  corner('sd_8121', '8121', 'Spadina / Dundas', 'Southbound', ['510', '310'], ['Spadina / Dundas St W S', 'Spadina Ave at Dundas St West South Side'], 43.65248, -79.397924),
  corner('sd_5137', '5137', 'Dundas St West at Spadina Ave', null, [], ['Spadina Ave at Dundas St West'], 43.653063, -79.397708),
];
const CORNER_STOP_ROUTES = Object.fromEntries(CORNER_STOPS.filter(s => s.data.routes.length).map(s => [`TTC_${s.data.code}`, s.data.routes]));

test('lookupStop: a corner typed with the streets the other way round resolves by route, then direction (RYN-926)', async () => {
  const { lookupStop, lookupStopCheck } = loadStopsModule({ stops: CORNER_STOPS, stopRoutes: CORNER_STOP_ROUTES });
  const cases = [
    ['King / Yonge', '504A', 'Westbound', '15637'],
    ['King / Yonge', '504', 'Westbound', '15637'],
    ['King / Spadina', '504A', 'Westbound', '15647'],
    ['Spadina / Queen', '510', 'Northbound', '7355'],
    ['Dundas / Spadina', '505', 'Westbound', '2190'],
    ['Spadina / King', '510', 'Northbound', '7353'],
    ['Yonge & King', '504', 'Westbound', '15637'],
    ['Yonge at King St W', '504', 'Westbound', '15637'],
  ];
  for (const [typed, route, direction, code] of cases) {
    assert.equal((await lookupStop(null, typed, 'TTC', route, direction))?.stopCode, code, `${typed} on the ${route} ${direction}`);
    const check = await lookupStopCheck(null, typed, 'TTC', route, direction);
    assert.equal(check.stop?.stopCode, code, `read-only check: ${typed} on the ${route} ${direction}`);
  }
});

test('lookupStop: a reversed corner the route does not serve, or the other direction\'s stop, never matches (RYN-926)', async () => {
  const { lookupStopCheck } = loadStopsModule({ stops: CORNER_STOPS, stopRoutes: CORNER_STOP_ROUTES });
  // The 505 doesn't serve King / Yonge; the 7 doesn't stop at Queen / Spadina (RYN-977 folded the doc that said it did into 7355).
  assert.equal((await lookupStopCheck(null, 'King / Yonge', 'TTC', '505', 'Westbound')).status, 'notFound');
  assert.equal((await lookupStopCheck(null, 'Queen / Spadina', 'TTC', '7', 'Northbound')).status, 'notFound');
  // King / Yonge has only a westbound record: an eastbound trip is not given it.
  assert.equal((await lookupStopCheck(null, 'King / Yonge', 'TTC', '504', 'Eastbound')).status, 'notFound');
  // "King E" is a different corner from "King St West at Yonge".
  assert.equal((await lookupStopCheck(null, 'King E / Yonge', 'TTC', '504', 'Westbound')).status, 'notFound');
  // Another agency's corner is never matched.
  assert.equal((await lookupStopCheck(null, 'King / Yonge', 'GO Transit', '504', 'Westbound', { atlas: false })).status, 'notFound');
});

test('lookupStop: a split corner still ambiguous after route and direction stays unmatched and prompts (RYN-926)', async () => {
  const { lookupStopCheck, findMatchingStops } = loadStopsModule({ stops: CORNER_STOPS, stopRoutes: CORNER_STOP_ROUTES });
  // No direction: the 510's northbound and southbound stops both fit.
  assert.equal((await lookupStopCheck(null, 'Queen / Spadina', 'TTC', '510', null)).status, 'notFound');
  assert.equal((await lookupStopCheck(null, 'Dundas / Spadina', 'TTC', '510', null)).status, 'notFound');
  // No route: several stops at the corner, so no guess.
  assert.equal((await lookupStopCheck(null, 'King / Spadina', 'TTC', null, null)).status, 'notFound');
  // The prompt offers only the route's stops at the corner (both 510 directions), not the 501's.
  const offered = (await findMatchingStops('Spadina / Queen', 'TTC', '510')).map(s => s.stopCode).sort();
  assert.deepEqual(offered, ['7355', '8129']);
  // ... and with the trip's direction, only that direction's stop.
  assert.deepEqual((await findMatchingStops('King / Spadina', 'TTC', '504', 'Westbound')).map(s => s.stopCode), ['15647']);
});

test('findMatchingStops: a name that matches stops on the route is unchanged by corner matching (RYN-926)', async () => {
  const { findMatchingStops } = loadStopsModule({ stops: CORNER_STOPS, stopRoutes: CORNER_STOP_ROUTES });
  const offered = (await findMatchingStops('Spadina / Queen', 'TTC', '501')).map(s => s.stopCode).sort();
  assert.deepEqual(offered, ['3088', '6853']);
});

// RYN-977: a stop code must never resolve through another stop's aliases.
const TWO_STOPS = [
  { id: 'doc_2812', data: { agencies: ['TTC'], agency: 'TTC', code: '2812', name: 'Lawrence Ave East at Blaine Dr East Side', aliases: ['2040'] } },
  // Home agency label differs, so the direct code query misses and the fallback runs.
  { id: 'doc_2040', data: { agencies: ['Legacy Label'], agency: 'TTC', code: '2040', name: 'Dufferin St at Dufferin Park Ave', aliases: [] } },
];

test('lookupStop: a stop code never matches another stop through its aliases', async () => {
  const { lookupStop } = loadStopsModule({ stops: TWO_STOPS });
  const result = await lookupStop('2040', null, 'TTC');
  assert.equal(result.id, 'doc_2040');
  assert.equal(result.stopCode, '2040');
});

test('lookupStop: a typed number that is another stop\'s code does not match its alias', async () => {
  const { lookupStop } = loadStopsModule({ stops: TWO_STOPS.slice(0, 1) });
  assert.equal(await lookupStop(null, '2040', 'TTC'), null);
});

test('lookupStop: a stop code that exists nowhere does not match an alias either', async () => {
  const { lookupStop } = loadStopsModule({ stops: TWO_STOPS.slice(0, 1) });
  assert.equal(await lookupStop('2040', null, 'TTC'), null);
});

test('lookupStop: a stop still matches its own code written as an alias, and normal name aliases', async () => {
  const { lookupStop } = loadStopsModule({ stops: [
    { id: 'a', data: { agencies: ['TTC'], agency: 'TTC', code: '7349', name: 'Spadina / Dundas', aliases: ['7349', 'Spadina/Dundas'] } },
  ] });
  assert.equal((await lookupStop(null, '7349', 'TTC')).id, 'a');
  assert.equal((await lookupStop(null, 'spadina/dundas', 'TTC')).id, 'a');
});

test('name matching reads every label of the agency', async () => {
  const stops = [{ id: 'elm', data: { agencies: ['Grand River Transit'], name: 'Elm Terminal' } }];
  const found = await loadStopsModule({ stops }).findMatchingStops('Elm Terminal', 'GRT');
  assert.equal(found.length, 1);
  const check = await loadStopsModule({ stops }).lookupStopCheck(null, 'Elm Terminal', 'GRT', null, null, { atlas: false });
  assert.equal(check.stop.stopName, 'Elm Terminal');
  assert.equal((await loadStopsModule({ stops }).findMatchingStops('Elm Terminal', 'TTC')).length, 0);
});

test('getRoutesAtStop reads a stop filed under another label of the agency', async () => {
  const stopRoutes = { Grand_River_Transit_100: ['7'] };
  assert.deepEqual(await loadStopsModule({ stopRoutes }).getRoutesAtStop('100', 'GRT'), ['7']);
  assert.equal(await loadStopsModule({ stopRoutes }).getRoutesAtStop('100', 'TTC'), null);
});
