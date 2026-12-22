const { test } = require('node:test');
const assert = require('node:assert/strict');
const schedule = require('./lib/schedule');

// A packed release, as Atlas's reader understands it: shards are byte ranges of one file.
const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const shard = { places: { p1: [0, 0, 600, 600], p2: [0, 0, 600, 600] } };
const files = {
  'agencies.json': { agencies: [{ slug: 'ttc', name: 'Toronto Transit Commission' }] },
  'ttc-stops-meta.json': { stops: [{ code: '1', id: 'p1' }, { code: '2', id: 'p2' }] },
  'release.json': { releaseId: 'r1' },
  'manifest.json': { builtAt: 'b1', packs: true },
  'index.json': {
    referenceDate: today, placeShards: { p1: 0, p2: 1 }, routes: [['r', '511']], headsigns: [], trips: [[0, -1, 7, 3]],
  },
  'timetable.pack.json': { '0.json': [0, 100] },
  'timetable.pack': shard,
};

test('packed shards are read by byte range, and never the whole pack', async () => {
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (url, options = {}) => {
    const name = new URL(url).pathname.split('/').pop();
    requests.push({ name, url, range: options.headers?.Range || null });
    return { ok: true, status: options.headers?.Range ? 206 : 200, json: async () => files[name] };
  };
  try {
    const found = await schedule.loadStopService('TTC', '1');
    assert.equal(found.departures[0].route, '511');
    assert.equal(await schedule.loadStopService('TTC', '2'), null); // no entry for its shard
  } finally {
    global.fetch = originalFetch;
  }
  const packReads = requests.filter(r => r.name === 'timetable.pack');
  assert.deepEqual(packReads.map(r => r.range), ['bytes=0-99']);
  assert.match(requests.find(r => r.name === 'index.json').url, /\?v=b1$/);
});
