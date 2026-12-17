const { test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { buildSvg, renderProfilePicture, homeAreaPoints, frameMap, dateRangeText } = require('./lib/profile-picture');

const { pictureShape } = require('./lib/public-profile-og');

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
  assert.match(svg, /"Test’s TransitStats"/);
  assert.match(svg, /"12"/);
  assert.match(svg, /"rides"/);
  assert.match(svg, /OpenStreetMap contributors/);
  assert.match(svg, /"transitstats\.fyi"/); // no public username: just the site

  const image = await sharp(Buffer.from(svg)).png().toBuffer();
  assert.equal(image.slice(0, 8).toString('hex'), '89504e470d0a1a0a');
});

test('buildSvg renders a useful empty state without route geometry', async () => {
  const svg = await buildSvg({ displayName: 'Traveler', totalTrips: 0, routes: 0, agencies: 0, points: [] }, noopFetchTile);
  assert.match(svg, /No stops to show yet/);
});

test('buildSvg shows the rider\'s own profile address and date range', async () => {
  const svg = await buildSvg({
    displayName: 'Sam Rider', canonicalUsername: 'sam', totalTrips: 1234, routes: 5, agencies: 2,
    firstTripAt: Date.UTC(2023, 2, 5), lastTripAt: Date.UTC(2026, 11, 1),
    points: [{ lat: 43.7, lng: -79.4, usage: 4 }],
  }, noopFetchTile);
  assert.match(svg, /transitstats\.fyi\/user\/sam/);
  assert.match(svg, /Mar 2023 \u2013 Dec 2026/);
  assert.match(svg, /"1,234"/);
});

test('dateRangeText follows the chosen period', () => {
  assert.equal(dateRangeText({ period: 'year', periodLabel: '2026' }), '2026');
  assert.equal(dateRangeText({ period: 'month', periodLabel: 'December 2026' }), 'December 2026');
  assert.equal(dateRangeText({ period: 'all' }), '');
  assert.equal(dateRangeText({ period: 'all', firstTripAt: Date.UTC(2026, 0, 2), lastTripAt: Date.UTC(2026, 0, 20) }), 'Jan 2026');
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

test('framing: the map fits where most rides are, not the farthest stop', () => {
  const map = { width: 1200, height: 630, clearTop: 160, clearBottom: 58 };
  const regular = toronto.map(point => ({ ...point, usage: point.usage * 10 }));
  const withOutlier = frameMap([...regular, { lat: 43.25, lng: -79.87, usage: 1 }], map);
  assert.ok(Math.abs(withOutlier.zoom - frameMap(regular, map).zoom) < 0.01);
  assert.ok(frameMap([toronto[0]], map).zoom <= 14); // one stop: no endless zoom
});

test('a long name shrinks instead of running into the totals, and any script still draws', async () => {
  const data = { totalTrips: 12345, routes: 999, agencies: 100, points: [] };
  for (const displayName of ['Wolfeschlegelsteinhausen', '\u5c71\u7530', 'Zo\u00eb']) {
    const svg = await buildSvg({ ...data, displayName }, noopFetchTile);
    assert.match(svg, /TransitStats"/);
    assert.doesNotMatch(svg, /NaN/);
  }
});

test('framing: rides sit below the title, so the text never covers the busiest stops', () => {
  const map = { width: 1200, height: 630, clearTop: 160, clearBottom: 58 };
  const frame = frameMap(toronto, map);
  for (const { lat } of toronto.slice(0, 2)) { // the third is rarely used, so it may fall outside
    const sin = Math.sin(lat * Math.PI / 180);
    const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * frame.worldSize - frame.originY;
    assert.ok(y >= map.clearTop && y <= map.height - map.clearBottom, `stop at y ${y}`);
  }
});

test('each shape renders at its size: wide for link previews, square and tall for Save picture', async () => {
  const data = { displayName: 'Sam', totalTrips: 1, routes: 1, agencies: 1, points: toronto };
  const size = async (shape) => {
    const { width, height } = await sharp(await renderProfilePicture(data, { shape, ...noopFetchTile })).metadata();
    return [width, height];
  };
  assert.deepEqual(await size('wide'), [2400, 1260]);
  assert.deepEqual(await size('square'), [2400, 2000]);
  assert.deepEqual(await size('tall'), [1800, 3200]);
});

test('tall: all text and the logo stay clear of the parts Instagram covers', async () => {
  const data = {
    displayName: 'Bartholomewwwwwwwwwwwww', canonicalUsername: 'sam', totalTrips: 12345, routes: 1234, agencies: 100,
    period: 'month', periodLabel: 'September 2026', points: [],
  };
  const svg = await buildSvg(data, { shape: 'tall', ...noopFetchTile });
  // Only the text and logo, in black on white, so their real edges can be measured.
  const marks = svg.match(/<path aria-label[^>]*>|<rect x="[^>]*rx=[^>]*>/g).join('').replace(/fill="[^"]*"/g, 'fill="#000"');
  const { data: pixels, info } = await sharp(Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1200 2133"><rect width="1200" height="2133" fill="#fff"/>${marks}</svg>`,
  )).greyscale().raw().toBuffer({ resolveWithObject: true });
  const inked = [];
  for (let i = 0; i < pixels.length; i += info.channels) {
    if (pixels[i] < 128) inked.push([(i / info.channels) % info.width, Math.floor(i / info.channels / info.width)]);
  }
  const xs = inked.map(([x]) => x).sort((a, b) => a - b);
  const ys = inked.map(([, y]) => y).sort((a, b) => a - b);
  assert.ok(ys[0] >= 1920 * 0.1, `top ${ys[0]}`);
  assert.ok(ys.at(-1) <= 1920 * 0.91, `bottom ${ys.at(-1)}`);
  assert.ok(xs[0] >= 48 && xs.at(-1) <= 1032, `sides ${xs[0]} ${xs.at(-1)}`);
});

test('the map shows the same stops as the live profile: boardings, or exits if chosen', async () => {
  const points = [
    { lat: 43.65, lng: -79.38, usage: 5, type: 'start' },
    { lat: 43.66, lng: -79.39, usage: 5, type: 'start' },
    { lat: 43.67, lng: -79.40, usage: 5, type: 'end' },
  ];
  const dots = async mapStopMode => (await buildSvg({ points, mapStopMode }, noopFetchTile)).match(/<circle /g).length;
  assert.equal(await dots('boarding'), 2);
  assert.equal(await dots('exiting'), 1);
});

test('the link preview is always wide; Save picture is square unless tall is asked for', () => {
  assert.equal(pictureShape({}), 'wide');
  assert.equal(pictureShape({ shape: 'tall' }), 'wide');
  assert.equal(pictureShape({ download: '1' }), 'square');
  assert.equal(pictureShape({ download: '1', shape: 'tall' }), 'tall');
  assert.equal(pictureShape({ download: '1', shape: 'nonsense' }), 'square');
});
