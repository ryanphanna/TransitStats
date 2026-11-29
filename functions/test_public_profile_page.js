/**
 * Tests for the /user/<name> page shell (functions/lib/public-profile-page.js).
 * Run with: node --test test_public_profile_page.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const TEMPLATE = '<html><head><title>x</title></head><body></body></html>';

function loadPage(result) {
  const modulePath = require.resolve('./lib/public-profile-page');
  delete require.cache[modulePath];
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (parent && parent.id === modulePath) {
      if (request === './public-profile') return { getPublicProfilePayload: async () => result };
      if (request === 'node:fs') return { readFileSync: () => TEMPLATE };
      if (request === 'firebase-functions/v2/https') return { onRequest: (_opts, handler) => handler };
    }
    return originalLoad(request, parent, isMain);
  };
  try {
    return require('./lib/public-profile-page');
  } finally {
    Module._load = originalLoad;
  }
}

function mockRes() {
  const res = { statusCode: null, body: null, headers: {} };
  res.set = (k, v) => { res.headers[k] = v; return res; };
  res.status = (code) => { res.statusCode = code; return res; };
  res.send = (body) => { res.body = body; return res; };
  return res;
}

function embedded(html) {
  const match = html.match(/<script id="public-profile-data" type="application\/json">([\s\S]*?)<\/script>/);
  return match ? match[1] : null;
}

test('the page carries the profile data so it renders without a second request', async () => {
  const data = { displayName: 'R', canonicalUsername: 'r', totalTrips: 3, points: [{ lat: 1, lng: 2 }] };
  const page = loadPage({ statusCode: 200, body: data });
  const res = mockRes();
  await page.handlePublicProfilePage({ path: '/user/r', query: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(embedded(res.body)), data);
});

test('embedded data cannot close the script element', async () => {
  const data = { displayName: '</script><script>alert(1)</script><!--', canonicalUsername: 'r', points: [] };
  const page = loadPage({ statusCode: 200, body: data });
  const res = mockRes();
  await page.handlePublicProfilePage({ path: '/user/r', query: {} }, res);
  const json = embedded(res.body);
  assert.ok(!json.includes('<'));
  assert.deepEqual(JSON.parse(json), data);
});

test('not-found and private profiles get the bare page with no data', async () => {
  for (const statusCode of [404, 403]) {
    const page = loadPage({ statusCode, body: { error: 'x' } });
    const res = mockRes();
    await page.handlePublicProfilePage({ path: '/user/gone', query: {} }, res);
    assert.equal(res.body, TEMPLATE);
    assert.equal(res.headers['Cache-Control'], 'no-store');
  }
});

test('replacement patterns in profile text are inserted literally, never splicing the template', async () => {
  const displayName = "Pat $' and $& and $` and $$";
  const data = { displayName, canonicalUsername: 'r', totalTrips: 1, routes: 1, agencies: 1, points: [] };
  const page = loadPage({ statusCode: 200, body: data });
  const res = mockRes();
  await page.handlePublicProfilePage({ path: '/user/r', query: {} }, res);
  // HTML-escaped in the preview tags, verbatim in the embedded JSON.
  assert.ok(res.body.includes('Pat $&#39; and $&amp; and $` and $$'));
  assert.equal(JSON.parse(embedded(res.body)).displayName, displayName);
  // The template appears exactly once: no duplicated head, body or closing tags.
  assert.equal(res.body.split('<title>x</title>').length, 2);
  assert.equal(res.body.split('</head>').length, 2);
  assert.equal(res.body.split('<body></body></html>').length, 2);
  assert.ok(res.body.endsWith('</head><body></body></html>'));
});
