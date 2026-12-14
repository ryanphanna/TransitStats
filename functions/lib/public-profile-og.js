const { onRequest } = require('firebase-functions/v2/https');
const sharp = require('sharp');
const { getPublicProfilePayload, periodRange } = require('./public-profile');

const WIDTH = 1200;
const HEIGHT = 630;
// A framed card on a soft background: header, map (left), stats (right), credit footer.
const CARD = { left: 28, top: 28, width: 1144, height: 574 };
const MAP_AREA = { left: 52, top: 122, width: 770, height: 412 };
const MAP_PADDING = 36;
const PUBLIC_HOST = 'transitstats.fyi';
// Rides farther than this from the home city are left out of the frame (PLA-607).
const HOME_CLUSTER_KM = 50;
const HOME_FRAME_KM = 100;
const TILE_SIZE = 256;
const MAX_TILE_ZOOM = 14;
const MIN_TILE_ZOOM = 3;
const MERCATOR_LAT_LIMIT = 85.05112878;
const TILE_USER_AGENT = 'TransitStats/1.0 (+https://transitstats.fyi; social preview image)';
const TILE_FETCH_TIMEOUT_MS = 1500;
const BASEMAP_BUDGET_MS = 2000;

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function clampLat(lat) {
  return Math.max(-MERCATOR_LAT_LIMIT, Math.min(MERCATOR_LAT_LIMIT, lat));
}

// Standard Web Mercator projection (matches the OpenStreetMap raster tile grid),
// so dots/paths land on the exact same pixels as the basemap tiles beneath them.
function lngLatToWorldPixel(lng, lat, zoom) {
  const scale = TILE_SIZE * 2 ** zoom;
  const x = ((lng + 180) / 360) * scale;
  const sinLat = Math.sin((clampLat(lat) * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function distanceKm(a, b) {
  // Equirectangular approximation: plenty accurate at city scale, and cheap for thousands of points.
  const kmPerDeg = 111.32;
  const dy = (a.lat - b.lat) * kmPerDeg;
  const dx = (a.lng - b.lng) * kmPerDeg * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
  return Math.hypot(dx, dy);
}

/**
 * The points to frame the picture on: the rider's home area. The densest stop
 * (most rides within HOME_CLUSTER_KM) is the centre; stops farther than
 * HOME_FRAME_KM from it are dropped, so a trip to Europe no longer zooms the
 * whole map out. A rider who stays in one region keeps every point.
 */
function homeAreaPoints(points) {
  if (points.length <= 1) return points;
  const weight = point => Math.max(1, Number(point.usage) || 1);
  let best = null;
  let bestWeight = -1;
  for (const candidate of points) {
    let total = 0;
    for (const other of points) {
      if (distanceKm(candidate, other) <= HOME_CLUSTER_KM) total += weight(other);
    }
    if (total > bestWeight) { best = candidate; bestWeight = total; }
  }
  return points.filter(point => distanceKm(best, point) <= HOME_FRAME_KM);
}

function boundsFromCoords(coords) {
  if (coords.length === 0) return null;
  const lats = coords.map(([lat]) => lat);
  const lngs = coords.map(([, lng]) => lng);
  return {
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
    minLng: Math.min(...lngs),
    maxLng: Math.max(...lngs),
  };
}

// Picks the highest zoom whose bounding box still fits inside the map viewport,
// so the basemap and the projected geometry share one zoom/origin pair.
function chooseZoom(bounds, viewportWidth, viewportHeight) {
  viewportWidth -= MAP_PADDING * 2;
  viewportHeight -= MAP_PADDING * 2;
  for (let zoom = MAX_TILE_ZOOM; zoom >= MIN_TILE_ZOOM; zoom -= 1) {
    const topLeft = lngLatToWorldPixel(bounds.minLng, bounds.maxLat, zoom);
    const bottomRight = lngLatToWorldPixel(bounds.maxLng, bounds.minLat, zoom);
    if (bottomRight.x - topLeft.x <= viewportWidth && bottomRight.y - topLeft.y <= viewportHeight) {
      return zoom;
    }
  }
  return MIN_TILE_ZOOM;
}

function buildProjection(bounds) {
  const zoom = chooseZoom(bounds, MAP_AREA.width, MAP_AREA.height);
  const centerLat = (bounds.minLat + bounds.maxLat) / 2;
  const centerLng = (bounds.minLng + bounds.maxLng) / 2;
  const center = lngLatToWorldPixel(centerLng, centerLat, zoom);
  const originX = center.x - MAP_AREA.width / 2;
  const originY = center.y - MAP_AREA.height / 2;
  const project = (lng, lat) => {
    const pixel = lngLatToWorldPixel(lng, lat, zoom);
    return { x: MAP_AREA.left + (pixel.x - originX), y: MAP_AREA.top + (pixel.y - originY) };
  };
  return { zoom, originX, originY, project };
}

async function defaultFetchTile(zoom, x, y) {
  const size = 2 ** zoom;
  if (y < 0 || y >= size) return null;
  const wrappedX = ((x % size) + size) % size;
  const server = ['a', 'b', 'c'][Math.abs(x + y) % 3];
  const url = `https://${server}.tile.openstreetmap.org/${zoom}/${wrappedX}/${y}.png`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TILE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers: { 'User-Agent': TILE_USER_AGENT }, signal: controller.signal });
    if (!response.ok) return null;
    return Buffer.from(await response.arrayBuffer());
  } catch {
    return null; // Slow/unreachable tile server: skip it, the caller falls back gracefully.
  } finally {
    clearTimeout(timer);
  }
}

// Waits for `promise` but never longer than `ms` — a slow or hanging fetchTile
// must not be able to stall the whole social-card response past this budget.
function withBudget(promise, ms) {
  return Promise.race([promise, new Promise(resolve => setTimeout(resolve, ms))]);
}

// Stitches the OSM tiles under the map viewport into one faded, grayscale basemap
// image, positioned so it lines up pixel-for-pixel with points/paths from `project`.
async function buildBasemapImage(projection, fetchTile) {
  const { zoom, originX, originY } = projection;
  const firstTileX = Math.floor(originX / TILE_SIZE);
  const firstTileY = Math.floor(originY / TILE_SIZE);
  const lastTileX = Math.floor((originX + MAP_AREA.width) / TILE_SIZE);
  const lastTileY = Math.floor((originY + MAP_AREA.height) / TILE_SIZE);

  const composites = [];
  const tasks = [];
  for (let tx = firstTileX; tx <= lastTileX; tx += 1) {
    for (let ty = firstTileY; ty <= lastTileY; ty += 1) {
      tasks.push(
        fetchTile(zoom, tx, ty).then(buffer => {
          if (!buffer) return;
          composites.push({
            input: buffer,
            left: Math.round(tx * TILE_SIZE - firstTileX * TILE_SIZE),
            top: Math.round(ty * TILE_SIZE - firstTileY * TILE_SIZE),
          });
        }).catch(() => {}),
      );
    }
  }
  // Tiles that land within the budget get used; anything still outstanding
  // after that is abandoned in place (fire-and-forget) rather than awaited.
  await withBudget(Promise.all(tasks), BASEMAP_BUDGET_MS);
  if (composites.length === 0) return null;

  const canvasWidth = (lastTileX - firstTileX + 1) * TILE_SIZE;
  const canvasHeight = (lastTileY - firstTileY + 1) * TILE_SIZE;
  const stitched = await sharp({
    create: { width: canvasWidth, height: canvasHeight, channels: 4, background: { r: 238, g: 244, b: 241, alpha: 1 } },
  }).composite(composites).png().toBuffer();

  const cropLeft = Math.min(Math.max(0, Math.round(originX - firstTileX * TILE_SIZE)), Math.max(0, canvasWidth - 1));
  const cropTop = Math.min(Math.max(0, Math.round(originY - firstTileY * TILE_SIZE)), Math.max(0, canvasHeight - 1));
  const cropWidth = Math.min(MAP_AREA.width, canvasWidth - cropLeft);
  const cropHeight = Math.min(MAP_AREA.height, canvasHeight - cropTop);

  const faded = await sharp(stitched)
    .extract({ left: cropLeft, top: cropTop, width: cropWidth, height: cropHeight })
    .resize(MAP_AREA.width, MAP_AREA.height, { fit: 'fill' })
    .grayscale()
    .modulate({ brightness: 1.12, saturation: 0 })
    .png()
    .toBuffer();

  return faded.toString('base64');
}

function isValidLatLng(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function projectPoints(points, project) {
  const valid = points.filter(point => isValidLatLng(Number(point.lat), Number(point.lng)));
  const svg = valid.map(point => {
    const { x, y } = project(Number(point.lng), Number(point.lat));
    const radius = Math.min(13, 5 + Math.sqrt(Number(point.usage) || 1));
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${radius.toFixed(1)}" fill="#39d39f" fill-opacity="0.72" stroke="#ffffff" stroke-opacity="0.35" stroke-width="1.5"/>`;
  });
  const coords = valid.map(point => [Number(point.lat), Number(point.lng)]);
  return { svg, coords };
}

const FALLBACK_BACKDROP = `
    <path d="M 0 510 C 190 450 310 570 510 500 S 890 430 1200 505 L 1200 630 L 0 630 Z" fill="#dcebe5"/>
    <path d="M 0 180 C 230 240 320 120 540 190 S 900 260 1200 150" fill="none" stroke="#d5e4df" stroke-width="3"/>
    <path d="M 80 0 C 190 130 170 270 280 360 S 390 520 430 630" fill="none" stroke="#d5e4df" stroke-width="3"/>`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function monthYear(ms) {
  const d = new Date(ms);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** The date line under the title: the chosen period, or the first-to-last ride span. */
function dateRangeText(data, now = Date.now()) {
  const range = periodRange(data.period, now);
  if (range) {
    const d = new Date(range.since);
    return data.period === 'year' ? String(d.getUTCFullYear()) : `${FULL_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  }
  const first = Number(data.firstTripAt);
  const last = Number(data.lastTripAt);
  if (!Number.isFinite(first) || !Number.isFinite(last)) return '';
  const a = monthYear(first);
  const b = monthYear(last);
  return a === b ? a : `${a} \u2013 ${b}`;
}

function truncate(text, max) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}\u2026` : text;
}

function profileUrlText(data) {
  const name = String(data.canonicalUsername || '').trim();
  return name ? `${PUBLIC_HOST}/user/${name}` : PUBLIC_HOST;
}

function statBlock(x, y, value, label) {
  return `<text x="${x}" y="${y}" fill="#1f2d3d" font-family="Arial, Helvetica, sans-serif" font-size="54" font-weight="700">${escapeXml(value)}</text>
    <text x="${x}" y="${y + 28}" fill="#6b7a89" font-family="Arial, Helvetica, sans-serif" font-size="18" letter-spacing="2">${escapeXml(label)}</text>`;
}

async function buildSvg(data, { fetchTile = defaultFetchTile, now = Date.now() } = {}) {
  const validPoints = (data.points || []).filter(point => isValidLatLng(Number(point.lat), Number(point.lng)))
    .map(point => ({ ...point, lat: Number(point.lat), lng: Number(point.lng) }));
  const framed = homeAreaPoints(validPoints);
  const bounds = boundsFromCoords(framed.map(point => [point.lat, point.lng]));
  const projection = bounds ? buildProjection(bounds) : null;
  const project = projection ? projection.project : () => ({ x: 0, y: 0 });

  const { svg: pointDots } = projectPoints(framed, project);
  const mapContent = pointDots.length
    ? pointDots.join('')
    : `<text x="${MAP_AREA.left + MAP_AREA.width / 2}" y="${MAP_AREA.top + MAP_AREA.height / 2}" text-anchor="middle" fill="#8a96a3" font-family="Arial, sans-serif" font-size="22">No matched route segments yet</text>`;

  const basemap = projection ? await buildBasemapImage(projection, fetchTile) : null;
  const m = MAP_AREA;
  const backdrop = basemap
    ? `<image x="${m.left}" y="${m.top}" width="${m.width}" height="${m.height}" href="data:image/png;base64,${basemap}" opacity="0.6"/>`
    : `<g transform="translate(${m.left - 0} ${m.top - 55})">${FALLBACK_BACKDROP}</g>`;

  const firstName = String(data.displayName || '').trim().split(/\s+/)[0];
  const title = firstName ? `${truncate(firstName, 22)} on TransitStats` : 'TransitStats';
  const dates = dateRangeText(data, now);
  const num = value => Number(value || 0).toLocaleString('en-US');
  const sideX = m.left + m.width + 36;
  const footerY = CARD.top + CARD.height - 22;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
    <defs>
      <clipPath id="map-clip"><rect x="${m.left}" y="${m.top}" width="${m.width}" height="${m.height}" rx="14"/></clipPath>
    </defs>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="#dfe8e4"/>
    <rect x="${CARD.left}" y="${CARD.top}" width="${CARD.width}" height="${CARD.height}" rx="24" fill="#ffffff" stroke="#c9d6d0" stroke-width="2"/>
    <text x="${m.left}" y="76" fill="#1f2d3d" font-family="Arial, Helvetica, sans-serif" font-size="38" font-weight="700">${escapeXml(title)}</text>
    ${dates ? `<text x="${m.left}" y="106" fill="#6b7a89" font-family="Arial, Helvetica, sans-serif" font-size="20">${escapeXml(dates)}</text>` : ''}
    <rect x="${m.left}" y="${m.top}" width="${m.width}" height="${m.height}" rx="14" fill="#eef4f1"/>
    <g clip-path="url(#map-clip)">${backdrop}<g>${mapContent}</g></g>
    <rect x="${m.left}" y="${m.top}" width="${m.width}" height="${m.height}" rx="14" fill="none" stroke="#c9d6d0" stroke-width="2"/>
    ${statBlock(sideX, m.top + 62, num(data.totalTrips), 'TRIPS')}
    ${statBlock(sideX, m.top + 62 + 128, num(data.routes), 'ROUTES')}
    ${statBlock(sideX, m.top + 62 + 256, num(data.agencies), 'AGENCIES')}
    <text x="${m.left}" y="${footerY}" fill="#8a96a3" font-family="Arial, Helvetica, sans-serif" font-size="14">\u00a9 OpenStreetMap contributors</text>
    <text x="${m.left + m.width + 296}" y="${footerY}" text-anchor="end" fill="#39a982" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="700">${escapeXml(profileUrlText(data))}</text>
  </svg>`;
}

async function handlePublicProfileOg(req, res) {
  const username = String(req.query.user || '').trim().toLowerCase();
  if (!username) {
    res.status(400).send('Missing user parameter');
    return;
  }
  // Match the interactive profile's coordinate resolution so the share image
  // contains all known stops, while caching the rendered PNG for crawlers.
  const period = ['year', 'month'].includes(req.query.period) ? req.query.period : 'all';
  const result = await getPublicProfilePayload(username, {
    includePoints: true,
    resolveStops: true,
    period,
  });
  if (result.statusCode !== 200) {
    res.status(result.statusCode).send(result.body?.error || 'Profile unavailable');
    return;
  }
  // A period with no rides gets no picture (the client says so) instead of an empty map.
  if (period !== 'all' && !(Number(result.body?.totalTrips) > 0)) {
    res.set('Access-Control-Allow-Origin', '*');
    res.status(404).send('No trips in this period');
    return;
  }
  try {
    const image = await sharp(Buffer.from(await buildSvg(result.body))).png().toBuffer();
    res.set('Content-Type', 'image/png');
    res.set('Access-Control-Allow-Origin', '*'); // public data; lets Save picture work from any page origin
    res.set('Cache-Control', 'public, max-age=60, s-maxage=60');
    if (req.query.download) res.set('Content-Disposition', `attachment; filename="transitstats-${username.replace(/[^a-z0-9_-]/g, '')}.png"`);
    res.status(200).send(image);
  } catch (error) {
    console.error('Public profile OG image failed:', error.message);
    res.status(500).send('Image unavailable');
  }
}

exports.publicProfileOg = onRequest({ memory: '512MiB', concurrency: 8, maxInstances: 4 }, handlePublicProfileOg);
exports.buildSvg = buildSvg;
exports.homeAreaPoints = homeAreaPoints;
exports.dateRangeText = dateRangeText;
