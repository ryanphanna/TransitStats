const { onRequest } = require('firebase-functions/v2/https');
const { resolveAtlasAgency } = require('./atlas-agency');
const { leanRouteShapes, routeMetadata, pickRoutes } = require('./lib/atlas-route-shapes');
const logger = require('./lib/logger');

const ATLAS_R2_BASE = process.env.ATLAS_R2_BASE || 'https://data.transitatlas.fyi';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
// Raw agency files are large (TTC is about 40 MB of JSON), so only the trimmed
// lines and route list are kept, for a bounded number of agencies.
const MAX_CACHED_AGENCIES = 12;
const cache = new Map();
// One download per agency at a time: a dashboard asks for several routes of the
// same agency at once, and parsing the same file in parallel ran out of memory.
const inFlight = new Map();

async function fetchAgencyRoutes(slug) {
  const response = await fetch(`${ATLAS_R2_BASE}/atlas/${slug}.json`, {
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`Atlas route data unavailable for ${slug}`);
  const raw = await response.json();
  return { routes: routeMetadata(raw.features), lines: leanRouteShapes(raw.features, null) };
}

async function getAgencyRoutes(slug) {
  const cached = cache.get(slug);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    // Re-insert so the Map's order tracks most recent use.
    cache.delete(slug);
    cache.set(slug, cached);
    return cached.data;
  }
  if (inFlight.has(slug)) return inFlight.get(slug);

  const pending = fetchAgencyRoutes(slug)
    .then(data => {
      cache.delete(slug);
      cache.set(slug, { fetchedAt: Date.now(), data });
      while (cache.size > MAX_CACHED_AGENCIES) cache.delete(cache.keys().next().value);
      return data;
    })
    .finally(() => inFlight.delete(slug));
  inFlight.set(slug, pending);
  return pending;
}

exports._test = { getAgencyRoutes, cache, inFlight };

exports.atlasRoutes = onRequest({
  cors: true,
  maxInstances: 4,
  // Parsing one large agency file peaks well above 256 MiB.
  memory: '1GiB',
}, async (req, res) => {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const requestedAgency = String(req.query.agency || '').trim();
  const routeSet = new Set(String(req.query.routes || '')
    .split(',')
    .map(route => route.trim())
    .filter(Boolean));
  const metadataOnly = String(req.query.all || '').toLowerCase() === 'true';

  if (!requestedAgency || (!metadataOnly && routeSet.size === 0)) {
    res.status(400).json({ error: 'Missing agency or routes' });
    return;
  }

  let slug = null;
  try {
    slug = await resolveAtlasAgency(requestedAgency);
    if (!slug) {
      res.status(404).json({ error: 'Agency inventory unavailable' });
      return;
    }
    const data = await getAgencyRoutes(slug);
    if (metadataOnly) {
      res.set('Cache-Control', 'public, max-age=3600');
      res.status(200).json({ routes: data.routes });
      return;
    }

    const features = pickRoutes(data.lines, routeSet);

    res.set('Cache-Control', 'public, max-age=3600');
    res.status(200).json({ type: 'FeatureCollection', features });
  } catch (error) {
    logger.warn('Atlas route proxy failed', { slug, error: error.message });
    res.status(502).json({ error: 'Atlas route data unavailable' });
  }
});
