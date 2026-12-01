/**
 * atlas-enrich.js — Layer-2 facts for new stop docs, sourced from Atlas R2.
 *
 * Atlas publishes atlas/{slug}-stops-meta.json weekly (official name, routes
 * served, direction of travel per stop) — Civic-Minds/Atlas#161, shipped in
 * Atlas commit 0276e20. Two uses:
 *  - enrichStopDoc: when a stop doc is created with a code but missing facts, fill the blanks.
 *  - findAtlasStopByCode: when a texted stop code is not in the library at all, describe it from
 *    the trip's own agency's file so lookupStop can add it (see db/stops.js).
 *
 * Layering rules (TransitStats#152):
 *  - `name` is the user's label — NEVER set or changed by this module.
 *  - Official names land in `aliases` verbatim, for matching only.
 *  - Only missing fields are filled; curated values are never overwritten.
 *  - Atlas/R2 is read-only; if the file doesn't exist yet (404), do nothing.
 *  - Fetches use a short timeout (this runs while a rider's text is being handled), and failures
 *    are cached only briefly so an outage does not block lookups for hours.
 */

const { FieldValue } = require('firebase-admin/firestore');

const { resolveAtlasAgency } = require('../atlas-agency');
const { isBareCode } = require('./stop-code-alias');

const ATLAS_R2_BASE = process.env.ATLAS_R2_BASE || 'https://data.transitatlas.fyi';

// Per-instance cache: the meta file is ~1 MB and refreshed weekly upstream.
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MISSING_TTL_MS = 10 * 60 * 1000; // no file published yet (404)
const ERROR_TTL_MS = 90 * 1000; // network/server problem: retry soon
const FETCH_TIMEOUT_MS = 4000;
const SLUG_PATTERN = /^[a-z0-9-]+$/;
// A stop doc may only copy facts from an Atlas entry that sits this close to it (RYN-977 / PLA-566):
// stops that carried another stop's code used to inherit that far-away stop's routes and direction.
const MAX_ENRICH_DISTANCE_M = 150;
const metaCache = new Map(); // slug -> { fetchedAt, data | null }

// Resolves { data, status } where status is 'ok', 'missing' (no file published: 404) or 'error'
// (network/server problem), so callers can tell "Atlas has no such file" from "could not reach Atlas".
async function fetchStopsMetaStatus(slug) {
  if (!SLUG_PATTERN.test(String(slug || ''))) return { data: null, status: 'missing' };
  const cached = metaCache.get(slug);
  if (cached && Date.now() - cached.fetchedAt < cached.ttl) return cached.result;
  let result = { data: null, status: 'error' };
  try {
    const res = await fetch(`${ATLAS_R2_BASE}/atlas/${slug}-stops-meta.json`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.ok) result = { data: await res.json(), status: 'ok' };
    else if (res.status === 404) result = { data: null, status: 'missing' };
  } catch (_) {
    // network error — treat as unavailable, retry after TTL
  }
  const ttl = result.status === 'ok' ? CACHE_TTL_MS : result.status === 'missing' ? MISSING_TTL_MS : ERROR_TTL_MS;
  metaCache.set(slug, { fetchedAt: Date.now(), ttl, result });
  return result;
}

async function fetchStopsMeta(slug) {
  return (await fetchStopsMetaStatus(slug)).data;
}

/**
 * Looks up a stop code in the Atlas stops-meta of the TRIP'S OWN agency (the agency boundary: the
 * slug comes only from that agency, so a code is never matched against another system's file).
 * Resolves { status: 'found' | 'notFound' | 'error', stop }. The stop is a plain description
 * (official name, routes, unanimous direction); nothing is written here.
 */
async function findAtlasStopByCode(agency, code) {
  const clean = String(code || '').trim();
  if (!agency || !clean) return { status: 'notFound', stop: null };
  let slug;
  try {
    slug = await resolveAtlasAgency(agency);
  } catch (_) {
    return { status: 'error', stop: null };
  }
  if (!slug || !SLUG_PATTERN.test(slug)) return { status: 'notFound', stop: null };
  const { data, status } = await fetchStopsMetaStatus(slug);
  if (status === 'error') return { status: 'error', stop: null };
  if (!data?.stops) return { status: 'notFound', stop: null };
  const entries = data.stops.filter(e => e.code && String(e.code).trim() === clean);
  if (entries.length === 0) return { status: 'notFound', stop: null };
  const directions = new Set(entries.map(e => e.direction).filter(Boolean));
  const names = [...new Set(entries.map(e => e.name).filter(Boolean))];
  // A bare number is a stop code, never a name: it must not become an alias (RYN-977).
  const aliasNames = names.slice(1).filter(n => !isBareCode(n));
  return {
    status: 'found',
    stop: {
      slug,
      code: clean,
      name: names[0] || null,
      aliases: aliasNames,
      routes: [...new Set(entries.flatMap(e => e.routes || []))],
      direction: directions.size === 1 && entries.every(e => e.direction) ? [...directions][0] : null,
      lat: entries[0].lat ?? null,
      lng: entries[0].lng ?? entries[0].lon ?? null,
    },
  };
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

function coordOf(v) {
  return v === null || v === undefined || v === '' ? NaN : Number(v);
}

/**
 * Keeps the code-matched entries that lie within MAX_ENRICH_DISTANCE_M of the stop doc. A doc without
 * coordinates is not checked (entries returned unchanged). Entries without coordinates are dropped when
 * the doc has them. When everything is too far away, warns once and returns [].
 */
function entriesNearStop(stop, code, entries) {
  const lat = coordOf(stop.lat);
  const lng = coordOf(stop.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return entries;
  let nearest = Infinity;
  const near = entries.filter(e => {
    const eLat = coordOf(e.lat);
    const eLng = coordOf(e.lng ?? e.lon);
    if (!Number.isFinite(eLat) || !Number.isFinite(eLng)) return false;
    const d = distanceMeters(lat, lng, eLat, eLng);
    nearest = Math.min(nearest, d);
    return d <= MAX_ENRICH_DISTANCE_M;
  });
  if (near.length === 0) {
    const where = Number.isFinite(nearest) ? `${Math.round(nearest)} m away` : 'with no coordinates';
    console.warn(`atlas-enrich: skipped stop code ${code}: Atlas entry is ${where} (limit ${MAX_ENRICH_DISTANCE_M} m)`);
  }
  return near;
}

/**
 * Pure: compute the update for a stop doc from the agency's stops-meta file.
 * Returns { stopUpdate, stopRoutes } or null when there is nothing to add.
 * When several meta entries share the stop code (paired platforms), only
 * facts every entry agrees on are used.
 */
function buildStopEnrichment(stop, metaFile) {
  if (!stop?.code || !metaFile?.stops) return null;
  const code = String(stop.code).trim();
  const codeMatches = metaFile.stops.filter(e => e.code && String(e.code).trim() === code);
  if (codeMatches.length === 0) return null;
  const entries = entriesNearStop(stop, code, codeMatches);
  if (entries.length === 0) return null;

  const update = {};

  const directions = new Set(entries.map(e => e.direction).filter(Boolean));
  if (!stop.direction && directions.size === 1 && entries.every(e => e.direction)) {
    update.direction = [...directions][0];
  }

  const existingRoutes = (stop.routes || []).map(r => String(r).toLowerCase());
  const metaRoutes = [...new Set(entries.flatMap(e => e.routes || []))];
  const newRoutes = metaRoutes.filter(r => !existingRoutes.includes(String(r).toLowerCase()));
  if (newRoutes.length) update.newRoutes = newRoutes;

  const knownNames = [stop.name, ...(stop.aliases || [])].filter(Boolean).map(n => n.toLowerCase());
  const officialNames = [...new Set(entries.map(e => e.name).filter(Boolean))].filter(n => !isBareCode(n));
  const newAliases = officialNames.filter(n => !knownNames.includes(n.toLowerCase()));
  if (newAliases.length) update.newAliases = newAliases;

  if (Object.keys(update).length === 0) return null;

  return {
    stopUpdate: update,
    stopRoutes: metaRoutes.length || existingRoutes.length
      ? [...new Set([...(stop.routes || []).map(String), ...metaRoutes])]
      : null,
  };
}

/**
 * Trigger body: enrich a newly created stop doc in place.
 * Returns a short outcome string for logging.
 */
async function enrichStopDoc(db, stopId, stop) {
  const agency = stop.agency || (stop.agencies || [])[0];
  // Slugs come from Atlas's live agency directory, the same lookup the other
  // Atlas functions use, so new agencies need no edit here.
  let slug = null;
  try {
    slug = agency ? await resolveAtlasAgency(agency) : null;
  } catch (_) {
    return 'meta-unavailable';
  }
  if (!slug) return 'no-slug';
  if (!stop.code) return 'no-code';

  const metaFile = await fetchStopsMeta(slug);
  if (!metaFile) return 'meta-unavailable';

  const enrichment = buildStopEnrichment(stop, metaFile);
  if (!enrichment) return 'nothing-to-add';

  const { stopUpdate, stopRoutes } = enrichment;
  const now = FieldValue.serverTimestamp();
  const update = { atlasEnrichedAt: now, updatedAt: now };
  if (stopUpdate.direction) update.direction = stopUpdate.direction;
  if (stopUpdate.newRoutes) update.routes = FieldValue.arrayUnion(...stopUpdate.newRoutes);
  if (stopUpdate.newAliases) update.aliases = FieldValue.arrayUnion(...stopUpdate.newAliases);
  await db.collection('stops').doc(stopId).update(update);

  if (stopRoutes) {
    const docId = `${agency}_${String(stop.code).trim()}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    await db.collection('stopRoutes').doc(docId).set({
      agency,
      stopCode: String(stop.code).trim(),
      routes: stopRoutes,
      source: 'atlas_enrich',
      updatedAt: now,
    }, { merge: true });
  }
  return 'enriched';
}

function resetMetaCacheForTests() {
  metaCache.clear();
}

module.exports = { MAX_ENRICH_DISTANCE_M, buildStopEnrichment, enrichStopDoc, fetchStopsMeta, findAtlasStopByCode, resetMetaCacheForTests };
