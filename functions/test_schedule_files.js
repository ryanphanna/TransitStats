const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const schedule = require('./lib/schedule');
const { resetAgencyCachesForTests } = require('./atlas-agency');
const { resetMetaCacheForTests } = require('./lib/atlas-enrich');

// The shape of a packed release as Atlas publishes it: the pack index names a pack file (by its
// content) and gives each shard's [byte offset, byte length] in it. Unknown addresses are 404.
const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const realFetch = global.fetch;
const realWarn = console.warn;
const realError = console.error;
let files; let requests; let logged;

function publish(build, pack, routes) {
  const folder = '/atlas/releases/r1/mcp';
  Object.keys(files).filter(path => path.endsWith('.pack')).forEach(path => delete files[path]);
  Object.assign(files, {
    [`${folder}/manifest.json`]: { builtAt: build, packs: true },
    [`${folder}/agencies/ttc/timetable/index.json`]: {
      referenceDate: today, placeShards: { p1: 0, p2: 1 }, headsigns: [],
      routes: routes.map(name => [name, name]), trips: routes.map((_, i) => [i, -1, 7, 3]),
    },
    [`${folder}/agencies/ttc/timetable.pack.json`]: { pack, files: { '0.json': [0, 100], '1.json': [100, 50] } },
    [`${folder}/agencies/ttc/${pack}`]: {
      0: { places: { p1: [0, 0, 600, 600] } },
      100: { places: { p2: [1, 0, 600, 600] } },
    },
  });
}

beforeEach(() => {
  files = {
    '/atlas/agencies.json': { agencies: [{ slug: 'ttc', name: 'Toronto Transit Commission' }] },
    '/atlas/ttc-stops-meta.json': { stops: [{ code: '90001', id: 'p1' }, { code: '90002', id: 'p2' }] },
    '/atlas/release.json': { releaseId: 'r1' },
  };
  publish('b1', 'timetable-aaa.pack', ['506', '511']);
  requests = [];
  logged = [];
  console.warn = console.error = (...args) => logged.push(args.map(a => JSON.stringify(a)).join(' '));
  global.fetch = async (url, options = {}) => {
    const { pathname } = new URL(url);
    const range = options.headers?.Range || null;
    requests.push({ path: pathname, url, range });
    let body = files[pathname];
    if (body && range) body = body[/bytes=(\d+)-/.exec(range)[1]];
    return {
      ok: !!body, status: !body ? 404 : range ? 206 : 200,
      json: async () => body, arrayBuffer: async () => body,
    };
  };
  schedule._cache.clear();
  resetAgencyCachesForTests();
  resetMetaCacheForTests();
});

afterEach(() => {
  global.fetch = realFetch;
  console.warn = realWarn;
  console.error = realError;
});

const routesAt = async code => (await schedule.loadStopService('TTC', code))?.departures.map(d => d.route);

test('a shard is read by byte range from the pack the pack index names', async () => {
  assert.deepEqual(await routesAt('90001'), ['506']);
  const reads = requests.filter(r => r.path.endsWith('.pack'));
  assert.deepEqual(reads.map(r => [r.path.split('/').pop(), r.range]), [['timetable-aaa.pack', 'bytes=0-99']]);
  assert.match(requests.find(r => r.path.endsWith('index.json')).url, /\?v=b1$/);
  assert.deepEqual(logged, []);
});

test('a failed read answers null and logs why, without the stop', async () => {
  delete files['/atlas/releases/r1/mcp/agencies/ttc/timetable-aaa.pack'];
  assert.equal(await schedule.loadStopService('TTC', '90001'), null);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /timetable-aaa\.pack unavailable \(404\).*Stop schedule unavailable/);
  assert.doesNotMatch(logged[0], /90001/);
});

test('a pack index without pack and files is logged, not silently skipped', async () => {
  files['/atlas/releases/r1/mcp/agencies/ttc/timetable.pack.json'] = { '0.json': [0, 100] };
  assert.equal(await schedule.loadStopService('TTC', '90001'), null);
  assert.match(logged.join(), /unexpected shape/);
});

test('a new publish that removed the cached pack is read afresh, index and all', async () => {
  assert.deepEqual(await routesAt('90001'), ['506']);
  // Same release, rebuilt: trips renumbered, new pack name, old pack gone.
  publish('b2', 'timetable-bbb.pack', ['511', '506']);
  assert.deepEqual(await routesAt('90002'), ['506']);
  assert.equal(requests.filter(r => r.path.endsWith('timetable-bbb.pack')).length, 1);
  assert.deepEqual(logged, []);
});

test('an agency the release does not hold reads nothing and keeps what is cached', async () => {
  assert.deepEqual(await routesAt('90001'), ['506']);
  files['/atlas/agencies.json'].agencies.push({ slug: 'norta', name: 'New Orleans RTA' });
  files['/atlas/releases/r1/mcp/manifest.json'].agencies = ['ttc'];
  schedule._cache.forEach((_, key) => { if (key.endsWith('manifest.json')) schedule._cache.delete(key); });
  resetAgencyCachesForTests();
  requests = [];
  assert.equal(await schedule.loadStopService('New Orleans RTA', '90001'), null);
  assert.equal(requests.some(r => r.path.includes('/agencies/norta')), false);
  assert.ok([...schedule._cache.keys()].some(k => k.includes('timetable-aaa.pack')));
  assert.match(logged.join(), /No stop schedule for agency/);
});

test('a missing agency file leaves other agencies cached', async () => {
  assert.deepEqual(await routesAt('90001'), ['506']);
  files['/atlas/agencies.json'].agencies.push({ slug: 'norta', name: 'New Orleans RTA' });
  files['/atlas/norta-stops-meta.json'] = { stops: [] };
  resetAgencyCachesForTests();
  assert.equal(await schedule.loadStopService('New Orleans RTA', '90001'), null);
  assert.ok([...schedule._cache.keys()].some(k => k.includes('/agencies/ttc/timetable-aaa.pack')));
  assert.match(logged.join(), /index\.json unavailable \(404\)/);
});

test('a one-shard timetable without a stop list is still read', async () => {
  const index = files['/atlas/releases/r1/mcp/agencies/ttc/timetable/index.json'];
  delete index.placeShards;
  index.shards = 1;
  assert.deepEqual(await routesAt('90001'), ['506']);
  assert.deepEqual(logged, []);
});

test('a stop the timetable does not list is logged, without the stop', async () => {
  assert.equal(await schedule.loadStopService('TTC', '12345'), null);
  assert.match(logged.join(), /Stop not found in the stop schedule/);
  assert.doesNotMatch(logged.join(), /12345/);
});

test('a read slower than the deadline answers null and logs it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  global.fetch = () => new Promise(() => {});
  const pending = schedule.loadStopService('TTC', '90001');
  t.mock.timers.tick(2500);
  assert.equal(await pending, null);
  assert.match(logged.join(), /passed its deadline/);
});

const release = id => `/atlas/releases/${id}/mcp/agencies/ttc`;
// Moves one of the current release's files to an earlier release's folder.
const moveTo = (id, name) => {
  files[`${release(id)}/${name}`] = files[`${release('r1')}/${name}`];
  delete files[`${release('r1')}/${name}`];
};
const manifest = () => files['/atlas/releases/r1/mcp/manifest.json'];
const readFrom = () => Object.fromEntries(requests.filter(r => r.path.includes('/agencies/ttc/'))
  .map(r => [r.path.split('/agencies/ttc/')[1], r.path.split('/')[3]]));

test('a folder kept from an earlier release is read there', async () => {
  for (const name of ['timetable/index.json', 'timetable.pack.json', 'timetable-aaa.pack']) moveTo('r0', name);
  manifest().reuse = { 'agencies/ttc': 'r0' };
  assert.deepEqual(await routesAt('90001'), ['506']);
  assert.deepEqual(readFrom(), { 'timetable/index.json': 'r0', 'timetable.pack.json': 'r0', 'timetable-aaa.pack': 'r0' });
});

test('a file the current release says it holds is read from it, not the folder\'s release', async () => {
  for (const name of ['timetable.pack.json', 'timetable-aaa.pack']) moveTo('r0', name);
  Object.assign(manifest(), { reuse: { 'agencies/ttc': 'r0' }, ownFiles: { 'agencies/ttc': ['timetable/index.json'] } });
  assert.deepEqual(await routesAt('90001'), ['506']);
  assert.deepEqual(readFrom(), { 'timetable/index.json': 'r1', 'timetable.pack.json': 'r0', 'timetable-aaa.pack': 'r0' });
});

test('a file with its own line in reuse is read from that release, whatever else is said', async () => {
  moveTo('r0', 'timetable.pack.json');
  moveTo('r9', 'timetable-aaa.pack');
  Object.assign(manifest(), {
    reuse: { 'agencies/ttc': 'r0', 'agencies/ttc/timetable-aaa.pack': 'r9' },
    ownFiles: { 'agencies/ttc': ['timetable/index.json', 'timetable-aaa.pack'] },
  });
  assert.deepEqual(await routesAt('90001'), ['506']);
  assert.deepEqual(readFrom(), { 'timetable/index.json': 'r1', 'timetable.pack.json': 'r0', 'timetable-aaa.pack': 'r9' });
});

test('a file gone from an earlier release is forgotten with the rest of the agency and read afresh', async () => {
  moveTo('r0', 'timetable-aaa.pack');
  manifest().reuse = { 'agencies/ttc/timetable-aaa.pack': 'r0' };
  assert.deepEqual(await routesAt('90001'), ['506']);
  publish('b2', 'timetable-bbb.pack', ['511', '506']);
  delete files[`${release('r0')}/timetable-aaa.pack`];
  assert.deepEqual(await routesAt('90002'), ['506']);
  assert.deepEqual(logged, []);
});

test('a Brotli pack is read by its compressed bytes and unpacked', async () => {
  const packed = shard => require('zlib').brotliCompressSync(JSON.stringify(shard));
  const pack = files[`${release('r1')}/timetable-aaa.pack`];
  files[`${release('r1')}/timetable-aaa.pack`] = { 0: packed(pack[0]), 100: packed(pack[100]) };
  files[`${release('r1')}/timetable.pack.json`].encoding = 'br';
  assert.deepEqual(await routesAt('90001'), ['506']);
  assert.equal(requests.find(r => r.path.endsWith('.pack')).range, 'bytes=0-99');
  assert.deepEqual(logged, []);
});

test('a pack with an encoding we do not know is not read, and is logged', async () => {
  files[`${release('r1')}/timetable.pack.json`].encoding = 'zstd';
  assert.equal(await schedule.loadStopService('TTC', '90001'), null);
  assert.equal(requests.some(r => r.path.endsWith('.pack')), false);
  assert.match(logged.join(), /unknown encoding \(zstd\)/);
});
