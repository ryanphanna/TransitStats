const { test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { buildSvg, homeAreaPoints, dateRangeText } = require('./lib/public-profile-og');

const noopFetchTile = { fetchTile: async () => null };

test('buildSvg includes map geometry, title, stats and credit line', async () => {
  const svg = await buildSvg({
    displayName: 'Test Rider & Friend',
    totalTrips: 12,
    routes: 3,
    agencies: 2,
    points: [{ lat: 43.7, lng: -79.4, usage: 4 }, { lat: 43.65, lng: -79.38, usage: 1 }],
  }, noopFetchTile);
  assert.match(svg, /<circle /);
  assert.match(svg, /Test on TransitStats/);
  assert.match(svg, />12<\/text>/);
  assert.match(svg, /TRIPS/);
  assert.match(svg, /OpenStreetMap contributors/);
  assert.match(svg, />transitstats\.fyi<\/text>/); // no public username: just the site

  const image = await sharp(Buffer.from(svg)).png().toBuffer();
  assert.equal(image.slice(0, 8).toString('hex'), '89504e470d0a1a0a');
});

test('buildSvg renders a useful empty state without route geometry', async () => {
  const svg = await buildSvg({ displayName: 'Traveler', totalTrips: 0, routes: 0, agencies: 0, points: [] }, noopFetchTile);
  assert.match(svg, /No matched route segments yet/);
});

test('buildSvg shows the rider\'s own profile address and date range', async () => {
  const svg = await buildSvg({
    displayName: 'Sam Rider', canonicalUsername: 'sam', totalTrips: 1234, routes: 5, agencies: 2,
    firstTripAt: Date.UTC(2023, 2, 5), lastTripAt: Date.UTC(2026, 11, 1),
    points: [{ lat: 43.7, lng: -79.4, usage: 4 }],
  }, noopFetchTile);
  assert.match(svg, /transitstats\.fyi\/user\/sam/);
  assert.match(svg, /Mar 2023 \u2013 Dec 2026/);
  assert.match(svg, />1,234<\/text>/);
});

test('dateRangeText follows the chosen period', () => {
  const now = Date.UTC(2026, 11, 14);
  assert.equal(dateRangeText({ period: 'year' }, now), '2026');
  assert.equal(dateRangeText({ period: 'month' }, now), 'December 2026');
  assert.equal(dateRangeText({ period: 'all' }, now), '');
  assert.equal(dateRangeText({ period: 'all', firstTripAt: Date.UTC(2026, 0, 2), lastTripAt: Date.UTC(2026, 0, 20) }, now), 'Jan 2026');
});

const toronto = [
  { lat: 43.65, lng: -79.38, usage: 40 },
  { lat: 43.70, lng: -79.42, usage: 12 },
  { lat: 43.60, lng: -79.50, usage: 3 },
];

test('framing: a single-city rider keeps every point', () => {
  assert.deepEqual(homeAreaPoints(toronto), toronto);
  assert.deepEqual(homeAreaPoints([toronto[0]]), [toronto[0]]);
  assert.deepEqual(homeAreaPoints([]), []);
});

test('framing: far-away trips are left out of the home frame', () => {
  const paris = { lat: 48.85, lng: 2.35, usage: 4 };
  const madrid = { lat: 40.42, lng: -3.7, usage: 2 };
  const framed = homeAreaPoints([paris, ...toronto, madrid]);
  assert.deepEqual(framed, toronto);
});

test('framing: the busier city wins even when listed second', () => {
  const paris = [{ lat: 48.85, lng: 2.35, usage: 1 }, { lat: 48.87, lng: 2.33, usage: 1 }];
  assert.deepEqual(homeAreaPoints([...paris, ...toronto]), toronto);
});
