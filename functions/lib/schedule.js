/**
 * schedule.js — what is scheduled at one stop, from Atlas's published timetable.
 *
 * Atlas's hosted MCP release splits each agency's timetable into small per-place files on the
 * public bucket (Civic-Minds/Atlas shared/timetable.ts and shared/mcpSplitStore.ts):
 *   atlas/release.json -> atlas/releases/<id>/mcp/agencies/<slug>/timetable/{index,<n>}.json
 * A packed release (manifest.packs) keeps the <n>.json shards in one file instead:
 * timetable.pack.json is { pack: 'timetable-<hash>.pack', files: { '<n>.json': [offset, length] } }.
 * With encoding: 'br' each shard in the pack is Brotli compressed, and offset and length count the
 * compressed bytes. A release may also hold only some of a folder's files (see holderOf).
 *
 * Limits: it is one representative week (a weekday, a Saturday, a Sunday) with no holiday or
 * other dated exceptions. So nothing here rules a route out because of the day of the week: a
 * route is off only when no day type has it at that stop around that time. Every failure, gap or
 * slow read is "unknown", which callers treat as "ask the rider".
 *
 * Used while a rider's text is being handled, so the whole read has a short deadline. Reads that
 * outlive it still fill the cache for the next text.
 */
const { brotliDecompressSync } = require('zlib');
const { resolveAtlasAgency } = require('../atlas-agency');
const { fetchStopsMeta } = require('./atlas-enrich');
const { normalizeDirection, normalizeRoute } = require('./utils');
const logger = require('./logger');
const { timezoneForAgency } = require('./constants');

const ATLAS_R2_BASE = process.env.ATLAS_R2_BASE || 'https://data.transitatlas.fyi';
const DEADLINE_MS = 2500;
const FETCH_TIMEOUT_MS = 5000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const POINTER_TTL_MS = 10 * 60 * 1000;
// A parsed TTC index holds about 12 MB of memory and a shard about 1 MB.
const MAX_CACHED_FILES = 16;
const MAX_CACHED_INDEXES = 3;
const MAX_REFERENCE_AGE_DAYS = 45;
const RUNNING_WINDOW_MIN = 60;
const DAY_MIN = 24 * 60;

const cache = new Map(); // url -> { expires, promise }

function cachedJson(url, { ttl = CACHE_TTL_MS, range = null, encoding = null } = {}) {
  const key = range ? `${url}#${range[0]}` : url;
  const hit = cache.get(key);
  if (hit && Date.now() < hit.expires) return hit.promise;
  const promise = (async () => {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      ...(range ? { headers: { Range: `bytes=${range[0]}-${range[0] + range[1] - 1}` } } : {}),
    });
    if (!res.ok || (range && res.status !== 206)) {
      const file = new URL(url).pathname.split('/').pop();
      throw Object.assign(new Error(`Atlas schedule file ${file} unavailable (${res.status})`), { status: res.status });
    }
    if (encoding === 'br') return JSON.parse(brotliDecompressSync(Buffer.from(await res.arrayBuffer())));
    return res.json();
  })();
  cache.delete(key);
  cache.set(key, { expires: Date.now() + ttl, promise });
  const indexes = [...cache.keys()].filter(k => k.includes('/timetable/index.json'));
  indexes.slice(0, -MAX_CACHED_INDEXES).forEach(k => cache.delete(k));
  while (cache.size > MAX_CACHED_FILES) cache.delete(cache.keys().next().value);
  promise.catch(() => { if (cache.get(key)?.promise === promise) cache.delete(key); });
  return promise;
}

function referenceIsFresh(referenceDate, now = Date.now()) {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(referenceDate || ''));
  if (!m) return false;
  return Math.abs(now - Date.UTC(+m[1], +m[2] - 1, +m[3])) <= MAX_REFERENCE_AGE_DAYS * DAY_MIN * 60000;
}

async function readRelease() {
  const pointer = await cachedJson(`${ATLAS_R2_BASE}/atlas/release.json`, { ttl: POINTER_TTL_MS });
  const releaseBase = id => `${ATLAS_R2_BASE}/atlas/releases/${encodeURIComponent(id)}/mcp`;
  const manifest = await cachedJson(`${releaseBase(pointer.releaseId)}/manifest.json`, { ttl: POINTER_TTL_MS });
  return { pointer, releaseBase, manifest };
}

/**
 * The release a file of an agencies/<slug> folder is read from (Atlas shared/mcpSplitStore.ts
 * mcpHolderOf). The file's own line in reuse comes first; then the files the current release says it
 * holds itself (ownFiles); then the folder's line in reuse; otherwise the current release.
 */
function holderOf(manifest, current, group, path) {
  return manifest.reuse?.[`${group}/${path}`]
    || (manifest.ownFiles?.[group]?.includes(path) ? current : manifest.reuse?.[group] || current);
}

/** Atlas's shard for a place its index doesn't list (shared/timetable.ts shardOf). */
function shardOf(placeId, shards) {
  let h = 2166136261;
  for (let i = 0; i < placeId.length; i++) {
    h ^= placeId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % shards;
}

async function readStopService(agency, stopCode) {
  const [slug, { pointer, releaseBase, manifest }] = await Promise.all([resolveAtlasAgency(agency), readRelease()]);
  if (!slug) return null;
  // The directory lists more agencies than a release holds.
  if (manifest.agencies && !manifest.agencies.includes(slug)) {
    logger.warn('No stop schedule for agency', { agency: slug });
    return null;
  }
  // A release may serve unchanged files from earlier releases, file by file.
  const group = `agencies/${slug}`;
  const folderOf = path => `${releaseBase(holderOf(manifest, pointer.releaseId, group, path))}/${group}`;
  // A live release's files are rewritten in place each day. Shard trip numbers only fit the index
  // of the same build, so the build time is part of every address.
  const file = (path, options) => cachedJson(`${folderOf(path)}/${path}?v=${encodeURIComponent(manifest.builtAt)}`, options)
    .catch(err => { throw Object.assign(err, { group }); });
  // The two indexes are read together so they come from the same build.
  const [index, packIndex, meta] = await Promise.all([
    file('timetable/index.json'),
    manifest.packs ? file('timetable.pack.json') : null,
    fetchStopsMeta(slug),
  ]);
  if (!referenceIsFresh(index?.referenceDate)) {
    logger.warn('Stop schedule is out of date', { agency: slug, referenceDate: index?.referenceDate || null });
    return null;
  }
  if (!meta?.stops) throw new Error('Atlas stops list unavailable');
  if (manifest.packs && !(packIndex?.pack && packIndex.files)) {
    throw new Error('Atlas schedule pack index has an unexpected shape');
  }
  const encoding = packIndex?.encoding ?? null;
  if (encoding !== null && encoding !== 'br') {
    throw new Error(`Atlas schedule pack has an unknown encoding (${String(encoding).slice(0, 20)})`);
  }

  const code = String(stopCode).trim();
  // A small agency's one shard comes without a list; Atlas then places a stop by hash. Where there
  // is a list, an unlisted stop (a station platform) sits in a shard that can't be worked out here.
  const shardFor = id => (index.placeShards ? index.placeShards[id] : shardOf(id, index.shards));
  const places = [...new Set(meta.stops
    .filter(s => String(s.code || '').trim() === code)
    .map(s => String(s.id)))]
    .filter(id => shardFor(id) !== undefined);
  if (places.length === 0) {
    logger.warn('Stop not found in the stop schedule', { agency: slug });
    return null;
  }

  const visits = await Promise.all(places.map(async (place) => {
    const name = `${shardFor(place)}.json`;
    let shard;
    if (manifest.packs) {
      const entry = packIndex.files[name];
      // Without a byte range the whole pack (every shard) would be read.
      if (!entry) throw new Error(`Atlas schedule pack has no ${name}`);
      // The pack is named by its content, so the name changes when the shards do.
      shard = await file(packIndex.pack, { range: entry, encoding });
    } else {
      shard = await file(`timetable/${name}`);
    }
    return shard.places?.[place] || [];
  }));
  return { departures: departuresFrom(index, visits) };
}

/**
 * readStopService, once more from scratch if a file has gone: a cached release or pack index can
 * name files that a newer publish has removed.
 */
async function readCurrentStopService(agency, stopCode) {
  try {
    return await readStopService(agency, stopCode);
  } catch (err) {
    if (err.status !== 404) throw err;
    // Forget the release and this agency's files; other agencies keep theirs.
    [...cache.keys()]
      .filter(k => /\/(release|manifest)\.json$/.test(k) || (err.group && k.includes(`/mcp/${err.group}/`)))
      .forEach(k => cache.delete(k));
    return readStopService(agency, stopCode);
  }
}

/** Boardable departures from a place's visits ([trip, position, departure, arrival] repeated). */
function departuresFrom(index, visitLists) {
  const noPickup = new Set();
  for (let i = 0; i < (index.noPickup || []).length; i += 2) noPickup.add(`${index.noPickup[i]}:${index.noPickup[i + 1]}`);
  const out = [];
  for (const visits of visitLists) {
    for (let i = 0; i + 3 < visits.length; i += 4) {
      const [tripIndex, position, departure] = [visits[i], visits[i + 1], visits[i + 2]];
      const trip = index.trips[tripIndex];
      if (!trip || position >= trip[3] - 1 || noPickup.has(`${tripIndex}:${position}`)) continue;
      const route = index.routes[trip[0]]?.[1];
      const headsign = trip[1] >= 0 ? index.headsigns[trip[1]] : null;
      if (route) out.push({ route: String(route), departure, headsign, days: trip[2] });
    }
  }
  return out;
}

/** What is scheduled at a stop code: { departures } or null when it can't be told. Never throws. */
async function loadStopService(agency, stopCode) {
  if (!agency || !stopCode) return null;
  // Logged here, not where the race is awaited, so a read that fails after the deadline still shows.
  const read = readCurrentStopService(agency, stopCode).catch(err => {
    logger.error('Stop schedule unavailable', { agency, error: err.message });
    return null;
  });
  let timer;
  const deadline = new Promise(resolve => {
    timer = setTimeout(() => {
      logger.warn('Stop schedule read passed its deadline', { agency });
      resolve(null);
    }, DEADLINE_MS);
  });
  try {
    return await Promise.race([read, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** The stop's departures on a route; a branch ("510A") also reads as its base route. */
function routeDepartures(service, route) {
  const key = String(normalizeRoute(route) || '').toLowerCase();
  const base = key.replace(/^(\d+)[a-z]+$/, '$1');
  const exact = (service?.departures || []).filter(d => d.route.toLowerCase() === key);
  return exact.length ? exact : (service?.departures || []).filter(d => d.route.toLowerCase() === base);
}

const OPPOSITE = {
  Northbound: 'Southbound', Southbound: 'Northbound', Eastbound: 'Westbound', Westbound: 'Eastbound',
};

/**
 * Whether the route leaves this stop in the rider's direction, read from headsigns that start with
 * a compass word ("North - 511 Bathurst towards ..."): 'yes', 'no' (only ever the opposite way) or
 * 'unknown' (route not listed here, headsigns without compass words, or a crossing direction).
 */
function directionAtStop(service, route, direction) {
  const wanted = normalizeDirection(direction);
  const departures = routeDepartures(service, route);
  if (!OPPOSITE[wanted] || departures.length === 0) return 'unknown';
  const found = departures.map(d => /^(north|south|east|west)\s*-/i.exec(d.headsign || '')?.[1]);
  if (found.some(f => !f)) return 'unknown';
  const directions = new Set(found.map(f => normalizeDirection(f)));
  if (directions.has(wanted)) return 'yes';
  return directions.size === 1 && directions.has(OPPOSITE[wanted]) ? 'no' : 'unknown';
}

/** The bit a date's day type has in a trip's day mask (Atlas: weekday 1, Saturday 2, Sunday 4). */
const dayBit = weekday => ({ Sat: 2, Sun: 4 }[weekday] || 1);

/**
 * Whether the route is scheduled at this stop around that moment:
 * - 'running': on the day type of its service day;
 * - 'maybe': only on another day type (holidays aren't in the data, so this isn't ruled out);
 * - 'not_running': on no day type;
 * - 'unknown': the route isn't listed at the stop.
 * A time is also read against the previous service day (overnight trips, hour 24+) and the next
 * one (a trip just after midnight, asked about just before it).
 */
function routeRunning(service, route, atMs, agency) {
  const timeZone = timezoneForAgency(agency);
  const departures = routeDepartures(service, route);
  if (!timeZone || departures.length === 0) return 'unknown';
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const partsAt = ms => Object.fromEntries(format.formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  const { hour, minute } = partsAt(atMs);
  const now = Number(hour) * 60 + Number(minute);
  let result = 'not_running';
  for (const dayOffset of [-1, 0, 1]) {
    const serviceMinute = now - dayOffset * DAY_MIN;
    const near = departures.filter(d => Math.abs(d.departure - serviceMinute) <= RUNNING_WINDOW_MIN);
    if (near.length === 0) continue;
    const bit = dayBit(partsAt(atMs + dayOffset * DAY_MIN * 60000).weekday);
    if (near.some(d => d.days & bit)) return 'running';
    result = 'maybe';
  }
  return result;
}

module.exports = {
  routeRunning,
  loadStopService,
  directionAtStop,
  routeDepartures,
  referenceIsFresh,
  departuresFrom,
  _cache: cache,
};
