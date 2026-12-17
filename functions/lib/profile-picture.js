/**
 * Draws a rider's map picture: their map edge to edge, with the title and totals over a soft fade.
 * Three shapes: "wide" is the link preview; Save picture gives you "square" (nearly) or
 * "tall" (a full phone screen, 9:16).
 * To see it on localhost while you work: node scripts/preview-profile-picture.mjs <username>
 */
const fs = require('fs');
const sharp = require('sharp');
const opentype = require('opentype.js');
const { getUsageMarkerStyle } = require('./map-dots');

const PUBLIC_HOST = 'transitstats.fyi';
const WIDTH = 1200;
// ratio: pixels drawn per layout unit, so it stays sharp on phones.
// trim: the frame fits the middle of the rides on each axis; the rest still draw if they land inside it.
// lean: how far the frame moves from the middle of that area (0) towards the typical ride (1).
// clearTop/clearBottom: the space the text takes. The map runs under it, but rides are framed between.
const SHAPES = {
  wide: { height: 630, margin: 40, clearTop: 160, clearBottom: 58, fade: 220, fadeBottom: 90, budgetMs: 2500, ratio: 2, trim: 0.07, dot: 5.5 },
  square: { height: 1000, margin: 40, clearTop: 216, clearBottom: 66, fade: 296, fadeBottom: 90, budgetMs: 5000, ratio: 2, trim: 0.07, dot: 5.5 },
  // Instagram puts its own buttons over a story: about the top 7% on an iPhone, and the bottom 7.5%
  // when there's a caption (always one line). Text stays out of the top 10% and bottom 9% (there's a test for it). On short 9:16 phones the reply bar
  // can still cover the footer; leaving room for that looked too empty on everything else.
  tall: { height: 2133, margin: 72, clearTop: 651, clearBottom: 159, fade: 615, floating: true, budgetMs: 10000, ratio: 1.5, trim: 0.12, lean: 0.5, dot: 10 },
};
const COLORS = {
  background: '#fafbf9', map: '#f1f1f1', ink: '#102a2a', muted: '#4d6361', faint: '#6f807d', accent: '#087a54',
};

// Rides farther than this from the home city are left out of the frame (PLA-607).
const HOME_CLUSTER_KM = 50;
const HOME_FRAME_KM = 100;
const MAX_ZOOM = 14;
const MIN_ZOOM = 3;
const TILE_SIZE = 256;
const MERCATOR_LAT_LIMIT = 85.05112878;
const TILE_USER_AGENT = 'TransitStats/1.0 (+https://transitstats.fyi; social preview image)';

// Text is drawn as outlines, so the picture doesn't depend on the fonts installed on the server.
const fonts = new Map();
function font(weight) {
  if (!fonts.has(weight)) {
    const file = fs.readFileSync(require.resolve(`@fontsource/inter/files/inter-latin-${weight}-normal.woff`));
    fonts.set(weight, opentype.parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)));
  }
  return fonts.get(weight);
}

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// Inter's Latin file has no glyphs for e.g. Greek or Japanese names; those use a system font instead.
function hasGlyphs(text, weight) {
  return [...text].every(char => font(weight).charToGlyphIndex(char) > 0);
}

function textWidth(text, { weight, size, spacing = 0 }) {
  if (!hasGlyphs(text, weight)) return [...text].length * size * 0.8;
  return font(weight).getAdvanceWidth(text, size, { letterSpacing: spacing });
}

function drawText(text, x, y, { weight, size, fill, spacing = 0, anchor = 'start' }) {
  if (!text) return '';
  const label = `aria-label="${escapeXml(text)}"`;
  if (!hasGlyphs(text, weight)) {
    return `<text ${label} x="${x}" y="${y}" text-anchor="${anchor}" fill="${fill}" font-family="sans-serif" font-size="${size}" font-weight="${weight}">${escapeXml(text)}</text>`;
  }
  const left = anchor === 'end' ? x - textWidth(text, { weight, size, spacing }) : x;
  return `<path ${label} d="${font(weight).getPath(text, left, y, size, { letterSpacing: spacing }).toPathData(2)}" fill="${fill}"/>`;
}

function distanceKm(a, b) {
  // Equirectangular approximation: plenty accurate at city scale, and cheap for thousands of points.
  const kmPerDeg = 111.32;
  const dy = (a.lat - b.lat) * kmPerDeg;
  const dx = (a.lng - b.lng) * kmPerDeg * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
  return Math.hypot(dx, dy);
}

const weightOf = point => Math.max(1, Number(point.usage) || 1);

/**
 * The rider's home area. The densest stop (most rides within HOME_CLUSTER_KM) is the centre;
 * stops farther than HOME_FRAME_KM from it are dropped, so a trip to Europe doesn't zoom the
 * whole map out.
 */
function homeAreaPoints(points) {
  if (points.length <= 1) return points;
  let best = null;
  let bestWeight = -1;
  for (const candidate of points) {
    let total = 0;
    for (const other of points) {
      if (distanceKm(candidate, other) <= HOME_CLUSTER_KM) total += weightOf(other);
    }
    if (total > bestWeight) { best = candidate; bestWeight = total; }
  }
  return points.filter(point => distanceKm(best, point) <= HOME_FRAME_KM);
}

// Web Mercator as a 0-1 square, the same grid the OpenStreetMap tiles use.
function toWorld({ lat, lng }) {
  const sin = Math.sin((Math.max(-MERCATOR_LAT_LIMIT, Math.min(MERCATOR_LAT_LIMIT, lat)) * Math.PI) / 180);
  return { x: (lng + 180) / 360, y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) };
}

/** The value below which `fraction` of the rides fall, on one axis. */
function weightedQuantile(entries, fraction) {
  const sorted = [...entries].sort((a, b) => a.value - b.value);
  const target = sorted.reduce((sum, entry) => sum + entry.weight, 0) * fraction;
  let seen = 0;
  for (const entry of sorted) {
    seen += entry.weight;
    if (seen >= target) return entry.value;
  }
  return sorted[sorted.length - 1].value;
}

/** Where the map looks: centre, zoom, and the offset from world pixels to picture pixels. */
function frameMap(points, map) {
  const { trim = 0.07, lean = 0 } = map;
  const home = homeAreaPoints(points).map(point => ({ ...toWorld(point), weight: weightOf(point) }));
  const span = axis => {
    const entries = home.map(point => ({ value: point[axis], weight: point.weight }));
    const [low, high] = [weightedQuantile(entries, trim), weightedQuantile(entries, 1 - trim)];
    const middle = (low + high) / 2;
    return [low, high, middle + lean * (weightedQuantile(entries, 0.5) - middle)];
  };
  const [left, right, centerX] = span('x');
  const [top, bottom, centerY] = span('y');
  const clearHeight = map.height - map.clearTop - map.clearBottom;
  const scale = Math.min((map.width - 120) / Math.max(right - left, 1e-9), (clearHeight - 40) / Math.max(bottom - top, 1e-9));
  const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.log2(scale / TILE_SIZE)));
  const worldSize = TILE_SIZE * 2 ** zoom;
  return {
    zoom,
    worldSize,
    originX: centerX * worldSize - map.width / 2,
    originY: centerY * worldSize - (map.clearTop + clearHeight / 2),
  };
}

// Recent tiles, kept while this server stays up: one rider's pictures mostly share them.
const TILE_CACHE_LIMIT = 400;
const tileCache = new Map();

async function defaultFetchTile(zoom, x, y, timeoutMs) {
  const key = `${zoom}/${x}/${y}`;
  const saved = tileCache.get(key);
  if (saved) return saved;
  try {
    const response = await fetch(`https://tile.openstreetmap.org/${key}.png`, {
      headers: { 'User-Agent': TILE_USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const tile = Buffer.from(await response.arrayBuffer());
    if (tileCache.size >= TILE_CACHE_LIMIT) tileCache.delete(tileCache.keys().next().value);
    tileCache.set(key, tile);
    return tile;
  } catch {
    return null; // Slow or unreachable tile server: the picture goes out without this tile.
  }
}

// Fades the street map: 14% of its colour and 42% of its contrast. One matrix is far quicker than sharp's
// modulate(), which converts every pixel to another colour space and back.
const LUMA = [0.2126, 0.7152, 0.0722];
const SOFTEN = LUMA.map((_, row) => LUMA.map((share, column) => 0.42 * ((row === column ? 0.14 : 0) + 0.86 * share)));

/** The softened street map behind the dots, or null when no tile arrived in time. */
async function buildBasemap(frame, map, { fetchTile, budgetMs }) {
  // Tiles from the next zoom level up, shrunk: sharp at double resolution, with readable labels.
  const tileZoom = Math.round(frame.zoom + 0.6);
  const tileSpan = TILE_SIZE * 2 ** (frame.zoom - tileZoom);
  const count = 2 ** tileZoom;
  const firstX = Math.floor(frame.originX / tileSpan);
  const lastX = Math.floor((frame.originX + map.width) / tileSpan);
  const firstY = Math.floor(frame.originY / tileSpan);
  const lastY = Math.floor((frame.originY + map.height) / tileSpan);

  const tiles = [];
  const jobs = [];
  for (let x = firstX; x <= lastX; x += 1) {
    for (let y = firstY; y <= lastY; y += 1) {
      if (y < 0 || y >= count) continue;
      jobs.push(Promise.resolve(fetchTile(tileZoom, ((x % count) + count) % count, y, budgetMs)).then((input) => {
        if (input) tiles.push({ input, left: (x - firstX) * TILE_SIZE, top: (y - firstY) * TILE_SIZE });
      }).catch(() => {}));
    }
  }
  let timer;
  await Promise.race([Promise.all(jobs), new Promise((resolve) => { timer = setTimeout(resolve, budgetMs); })]);
  clearTimeout(timer);
  if (tiles.length === 0) return null;

  const stitched = await sharp({
    create: {
      width: (lastX - firstX + 1) * TILE_SIZE, height: (lastY - firstY + 1) * TILE_SIZE, channels: 3, background: '#e4e4e4',
    },
  }).composite([...tiles]).raw().toBuffer({ resolveWithObject: true });

  const ratio = TILE_SIZE / tileSpan;
  const image = await sharp(stitched.data, { raw: stitched.info })
    .extract({
      left: Math.round((frame.originX - firstX * tileSpan) * ratio),
      top: Math.round((frame.originY - firstY * tileSpan) * ratio),
      width: Math.floor(map.width * ratio),
      height: Math.floor(map.height * ratio),
    })
    .resize(Math.round(map.width * map.ratio), Math.round(map.height * map.ratio), { fit: 'fill' })
    .recomb(SOFTEN)
    .linear(1, 147)
    .jpeg({ quality: 92 })
    .toBuffer();
  return image.toString('base64');
}

function validPoints(points) {
  return (points || [])
    .map(point => ({ lat: Number(point.lat), lng: Number(point.lng), usage: Number(point.usage) || 1 }))
    .filter(({ lat, lng }) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180);
}

/** The stops the rider's live profile map shows: where they got on, or where they got off if they chose that. */
function mapStops(data) {
  const type = data.mapStopMode === 'exiting' ? 'end' : 'start';
  return (data.points || []).filter(point => !point.type || point.type === type);
}

/** Dots in the live map's own style. Quiet stops first, so the busiest are never covered. */
function drawDots(points, frame, map) {
  const maxUsage = Math.max(1, ...points.map(point => point.usage));
  return [...points]
    .sort((a, b) => a.usage - b.usage)
    .map((point) => {
      const world = toWorld(point);
      const x = world.x * frame.worldSize - frame.originX;
      const y = world.y * frame.worldSize - frame.originY;
      const dot = getUsageMarkerStyle(point, maxUsage, { baseRadius: map.dot });
      if (x < -dot.radius || x > map.width + dot.radius) return '';
      if (y < -dot.radius || y > map.height + dot.radius) return '';
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${dot.radius}" fill="${dot.fillColor}" fill-opacity="${dot.fillOpacity.toFixed(2)}" stroke="${dot.color}" stroke-width="${dot.weight}" stroke-opacity="${dot.opacity.toFixed(2)}"/>`;
    })
    .join('');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function monthYear(ms) {
  const date = new Date(ms);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** The date line under the title: the chosen period, or the first-to-last ride span. */
function dateRangeText(data) {
  if (data.period && data.period !== 'all') return data.periodLabel || '';
  const first = Number(data.firstTripAt);
  const last = Number(data.lastTripAt);
  if (!Number.isFinite(first) || !Number.isFinite(last)) return '';
  const a = monthYear(first);
  const b = monthYear(last);
  return a === b ? a : `${a} – ${b}`;
}

function truncate(text, max) {
  return [...text].length > max ? `${[...text].slice(0, max - 1).join('').trimEnd()}…` : text;
}

// The header is one left-aligned stack: dates, title, totals. Only the title is big.
const HEADER = {
  wide: { dates: { y: 44, size: 16 }, title: { y: 98, size: 50 }, totals: { y: 134, size: 20 } },
  square: { dates: { y: 56, size: 20 }, title: { y: 126, size: 66 }, totals: { y: 173, size: 26 } },
  tall: { dates: { y: 253, size: 34 }, title: { y: 363, size: 104 }, totals: { y: 435, size: 40 } },
};

/** "Ryan's TransitStats", shrunk to fit long names. */
function drawTitle(data, { y, size }, margin) {
  const name = truncate(String(data.displayName || '').trim().split(/\s+/)[0], 22);
  const title = name ? `${name}${/s$/i.test(name) ? '\u2019' : '\u2019s'} TransitStats` : 'TransitStats';
  const style = { weight: 800, spacing: -0.028 };
  const fitted = Math.min(size, size * ((WIDTH - margin * 2) / textWidth(title, { ...style, size })));
  // Big letters carry built-in space on their left; pull back so the title lines up with the text around it.
  return drawText(title, margin - fitted * 0.04, y, { ...style, size: fitted, fill: COLORS.ink });
}

/** "4,014 rides  298 routes  62 agencies" on one line, numbers stronger than words. */
function drawTotals(data, { y, size }, margin) {
  const totals = [
    [data.totalTrips, 'ride', 'rides'],
    [data.routes, 'route', 'routes'],
    [data.agencies, 'agency', 'agencies'],
  ];
  const strong = { weight: 600, size, spacing: -0.01 };
  const plain = { weight: 500, size, spacing: -0.01 };
  let x = margin;
  return totals.map(([value, one, many]) => {
    const number = Number(value || 0).toLocaleString('en-US');
    const word = Number(value) === 1 ? one : many;
    const wordX = x + textWidth(number, strong) + size * 0.3;
    const svg = drawText(number, x, y, { ...strong, fill: COLORS.ink }) + drawText(word, wordX, y, { ...plain, fill: COLORS.muted });
    x = wordX + textWidth(word, plain) + size * 1.2;
    return svg;
  }).join('');
}

function drawHeader(data, shape) {
  const { dates, title, totals } = HEADER[shape];
  const { margin } = SHAPES[shape];
  return drawText(dateRangeText(data), margin, dates.y, { weight: 600, size: dates.size, fill: COLORS.accent })
    + drawTitle(data, title, margin) + drawTotals(data, totals, margin);
}

const FOOTER = {
  wide: { up: 22, size: 17, credit: 14 },
  square: { up: 26, size: 17, credit: 14 },
  tall: { up: 214, size: 30, credit: 20 },
};

// The site's logo: a lightning bolt (Lucide "zap") on a green tile.
const BOLT = 'M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z';

/** The logo and the profile's address: on the right, or on the left under the title when floating. */
function drawAddress(address, baseline, size, edge, floating) {
  const style = { weight: 600, size, spacing: -0.01 };
  const k = size / 17; // the logo grows with the text
  const tile = 26 * k;
  const width = tile + 9 * k + textWidth(address, style);
  const [padLeft, padRight] = [size * 0.55, size * 0.75];
  const left = floating ? edge + padLeft : WIDTH - edge - textWidth(address, style) - 9 * k - tile;
  const top = baseline - 19 * k;
  const pill = floating ? drawPill(edge, left + width + padRight, baseline, size) : '';
  return `${pill}<rect x="${left}" y="${top}" width="${tile}" height="${tile}" rx="${7 * k}" fill="${COLORS.accent}"/>
    <path d="${BOLT}" transform="translate(${left + 5.5 * k} ${top + 5.5 * k}) scale(${0.625 * k})" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    ${drawText(address, floating ? left + width : WIDTH - edge, baseline, { ...style, fill: COLORS.ink, anchor: 'end' })}`;
}

function drawCredit(baseline, size, margin, floating) {
  const credit = '\u00a9 OpenStreetMap contributors';
  const style = { weight: 500, size };
  if (!floating) return drawText(credit, margin, baseline, { ...style, fill: COLORS.muted });
  const right = WIDTH - margin;
  const inset = size * 0.8;
  return drawPill(right - inset * 2 - textWidth(credit, style), right, baseline, size)
    + drawText(credit, right - inset, baseline, { ...style, fill: COLORS.muted, anchor: 'end' });
}

/** Soft washes of the background colour behind the text: strongest top left, thinning to the right. */
function drawFades({ height, fade, fadeBottom, floating }) {
  const stops = list => list.map(([offset, opacity]) => `<stop offset="${offset}" stop-color="${COLORS.background}" stop-opacity="${opacity}"/>`).join('');
  // Floating text has map above it too, so its wash is a band that also thins out towards the top edge.
  const top = floating
    ? [[0, 0], [0.2, 0.25], [0.42, 0.9], [0.76, 0.9], [1, 0]]
    : [[0, 0.97], [0.64, 0.95], [0.82, 0.5], [1, 0]];
  const bottom = floating ? '' : `<rect y="${height - fadeBottom}" width="${WIDTH}" height="${fadeBottom}" fill="url(#fade-bottom)"/>`;
  return `<defs>
      <linearGradient id="fade-top" x2="0" y2="1">${stops(top)}</linearGradient>
      <linearGradient id="fade-bottom" y1="1" x2="0" y2="0">${stops([[0, 0.95], [0.5, 0.75], [1, 0]])}</linearGradient>
      <linearGradient id="fade-side" x2="1" y2="0"><stop offset="0.42" stop-color="#fff"/><stop offset="0.85" stop-color="#fff" stop-opacity="0.25"/><stop offset="1" stop-color="#fff" stop-opacity="0.12"/></linearGradient>
      <mask id="fade-left"><rect width="${WIDTH}" height="${fade}" fill="url(#fade-side)"/></mask>
    </defs>
    <rect width="${WIDTH}" height="${fade}" fill="url(#fade-top)" mask="url(#fade-left)"/>
    ${bottom}`;
}

/** A white label behind floating footer text, so the map can run under it at full strength. */
function drawPill(left, right, baseline, size) {
  const height = size * 2.1;
  return `<rect x="${left}" y="${baseline - size * 0.36 - height / 2}" width="${right - left}" height="${height}" rx="${height / 2}" fill="#ffffff" fill-opacity="0.94"/>`;
}

/** The picture as SVG. `data` is a public profile payload with its points. */
async function buildSvg(data, { shape = 'wide', fetchTile = defaultFetchTile } = {}) {
  const map = { width: WIDTH, ...SHAPES[shape] };
  const { height, clearTop, clearBottom, budgetMs, ratio, margin, floating } = map;
  const points = validPoints(mapStops(data));

  let mapContent = drawText('No stops to show yet', WIDTH / 2 - 105, (clearTop + height - clearBottom) / 2, { weight: 500, size: 22, fill: COLORS.faint });
  if (points.length) {
    const frame = frameMap(points, map);
    const basemap = await buildBasemap(frame, map, { fetchTile, budgetMs });
    const image = basemap ? `<image width="${WIDTH}" height="${height}" href="data:image/jpeg;base64,${basemap}"/>` : '';
    mapContent = image + drawDots(points, frame, map);
  }

  const username = String(data.canonicalUsername || '').trim();
  const address = username ? `${PUBLIC_HOST}/user/${username}` : PUBLIC_HOST;
  const footer = FOOTER[shape];
  const footerY = height - footer.up;
  const footerMargin = floating ? margin - 16 : margin; // labels sit out a little, so their contents line up with the title

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(WIDTH * ratio)}" height="${Math.round(height * ratio)}" viewBox="0 0 ${WIDTH} ${height}">
    <rect width="${WIDTH}" height="${height}" fill="${COLORS.map}"/>
    ${mapContent}
    ${drawFades(map)}
    ${drawHeader(data, shape)}
    ${drawCredit(footerY, footer.credit, footerMargin, floating)}
    ${drawAddress(address, footerY, footer.size, footerMargin, floating)}
  </svg>`;
}

/** The finished JPEG: quick to make, and small enough for chat apps (a PNG is five times the size). */
async function renderProfilePicture(data, options = {}) {
  const svg = await buildSvg(data, options);
  return sharp(Buffer.from(svg), { unlimited: true }).jpeg({ quality: 84, chromaSubsampling: '4:4:4' }).toBuffer();
}

module.exports = { renderProfilePicture, buildSvg, homeAreaPoints, frameMap, dateRangeText };
