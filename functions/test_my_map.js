const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createMyMapHandler } = require('./my-map');

function mockRes() {
  const res = { headers: {}, set: (k, v) => { res.headers[k] = v; return res; }, status: (c) => { res.code = c; return res; }, json: (b) => { res.body = b; return res; }, send: (b) => { res.body = b; return res; } };
  return res;
}
const quiet = { error: () => {} };
const data = { totalTrips: 3, daysRidden: 2, agencies: 1, countries: 1, recentStarts: [Date.now() - 1000], points: [{ lat: 1, lng: 2, type: 'start', usage: 3, labels: ['Union Station'] }] };
const call = async (headers, { load = async () => data, method = 'GET', query = {} } = {}) => {
  const asked = [];
  const handler = createMyMapHandler({ log: quiet, verifyIdToken: async (t) => { if (t !== 'good') throw new Error('bad'); return { uid: 'me' }; }, load: async (uid, options) => { asked.push(uid); return load(uid, options); } });
  const res = mockRes();
  await handler({ method, headers, query: { user: 'someone-else', ...query } }, res);
  return { res, asked };
};

test('my-map answers only the signed-in rider, whatever the request asks for', async () => {
  const { res, asked } = await call({ authorization: 'Bearer good' });
  assert.equal(res.code, 200);
  assert.deepEqual(asked, ['me']);
  assert.deepEqual(res.body.stats, { lifetime: 3, week: 1, month: 1, days: 2, agencies: 1, countries: 1 });
  assert.deepEqual(res.body.points[0].labels, ['Union Station']);
  assert.match(res.headers['Cache-Control'], /no-store/);
});

test('my-map turns away a missing or bad sign-in before reading anything', async () => {
  for (const headers of [{}, { authorization: 'Bearer bad' }, { authorization: 'good' }]) {
    const { res, asked } = await call(headers);
    assert.equal(res.code, 401);
    assert.deepEqual(asked, []);
  }
});

test('my-map hides the reason when loading fails', async () => {
  const { res } = await call({ authorization: 'Bearer good' }, { load: async () => { throw new Error('secret detail'); } });
  assert.equal(res.code, 500);
  assert.doesNotMatch(res.body.error, /secret/);
});

test('my-map skips the saved copy only when asked to right after an import', async () => {
  const seen = [];
  const load = async (uid, options) => { seen.push(options.fresh); return data; };
  await call({ authorization: 'Bearer good' }, { load });
  await call({ authorization: 'Bearer good' }, { load, query: { fresh: '1' } });
  assert.deepEqual(seen, [false, true]);
});

test('my-map sends the yearly totals only with periods=1', async () => {
  const periods = { all: { trips: 3 }, 2026: { trips: 3 } };
  const load = async () => ({ ...data, periods });
  const plain = (await call({ authorization: 'Bearer good' }, { load })).res.body;
  assert.deepEqual(Object.keys(plain), ['stats', 'points']);
  const asked = (await call({ authorization: 'Bearer good' }, { load, query: { periods: '1' } })).res.body;
  assert.deepEqual(asked, { ...plain, periods });
});

test('my-map sends each ride\'s stops only with rides=1, alone or with the yearly totals', async () => {
  const periods = { all: { trips: 3 } };
  const rideStops = { places: [['Maple Station', 1, 2]], rides: { a: [0, null] } };
  const load = async () => ({ ...data, periods, rideStops });
  const ask = async query => (await call({ authorization: 'Bearer good' }, { load, query })).res.body;
  const plain = await ask({});
  assert.deepEqual(Object.keys(plain), ['stats', 'points']);
  assert.deepEqual(await ask({ rides: '0' }), plain);
  assert.deepEqual(await ask({ periods: '1' }), { ...plain, periods });
  assert.deepEqual(await ask({ rides: '1' }), { ...plain, rideStops });
  assert.deepEqual(await ask({ periods: '1', rides: '1' }), { ...plain, periods, rideStops });
});
