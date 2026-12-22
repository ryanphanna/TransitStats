/**
 * schedule.js — what is scheduled at one stop, from Atlas's published timetable.
 *
 * Atlas's hosted MCP release splits each agency's timetable into small per-place files on the
 * public bucket (Civic-Minds/Atlas shared/timetable.ts and shared/mcpSplitStore.ts):
 *   atlas/release.json -> atlas/releases/<id>/mcp/agencies/<slug>/timetable/{index,<n>}.json
 *
 * Limits: it is one representative week (a weekday, a Saturday, a Sunday) with no holiday or
 * other dated exceptions. So nothing here rules a route out because of the day of the week: a
 * route is off only when no day type has it at that stop around that time. Every failure, gap or
 * slow read is "unknown", which callers treat as "ask the rider".
 *
 * Used while a rider's text is being handled, so the whole read has a short deadline. Reads that
 * outlive it still fill the cache for the next text.
 */
const { resolveAtlasAgency } = require('../atlas-agency');
const { fetchStopsMeta } = require('./atlas-enrich');
const { normalizeDirection, normalizeRoute } = require('./utils');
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

function cachedJson(url, { ttl = CACHE_TTL_MS, range = null } = {}) {
  const key = range ? `${url}#${range[0]}` : url;
  const hit = cache.get(key);
  if (hit && Date.now() < hit.expires) return hit.promise;
  const promise = (async () => {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      ...(range ? { headers: { Range: `bytes=${range[0]}-${range[0] + range[1] - 1}` } } : {}),
    });
    if (!res.ok || (range && res.status !== 206)) throw new Error(`Atlas schedule file unavailable (${res.status})`);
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

async function readStopService(agency, stopCode) {
  const slug = await resolveAtlasAgency(agency);
  if (!slug) return null;
  const pointer = await cachedJson(`${ATLAS_R2_BASE}/atlas/release.json`, { ttl: POINTER_TTL_MS });
  const releaseBase = id => `${ATLAS_R2_BASE}/atlas/releases/${encodeURIComponent(id)}/mcp`;
  const manifest = await cachedJson(`${releaseBase(pointer.releaseId)}/manifest.json`, { ttl: POINTER_TTL_MS });
  // A release may serve an unchanged agency folder from an earlier release.
  const folder = `${releaseBase(manifest.reuse?.[`agencies/${slug}`] || pointer.releaseId)}/agencies/${slug}`;
  // A live release's files are rewritten in place each day. Shard trip numbers only fit the index
  // of the same build, so the build time is part of every address.
  const file = (path, options) => cachedJson(`${folder}/${path}?v=${encodeURIComponent(manifest.builtAt)}`, options);
  const [index, meta] = await Promise.all([
    file('timetable/index.json'),
    fetchStopsMeta(slug),
  ]);
  if (!referenceIsFresh(index?.referenceDate)) return null;

  const code = String(stopCode).trim();
  const places = [...new Set((meta?.stops || [])
    .filter(s => String(s.code || '').trim() === code)
    .map(s => String(s.id)))]
    .filter(id => index.placeShards?.[id] !== undefined);
  if (places.length === 0) return null;

  const visits = await Promise.all(places.map(async (place) => {
    const name = `${index.placeShards[place]}.json`;
    let shard;
    if (manifest.packs) {
      const entry = (await file('timetable.pack.json'))[name];
      // Without a byte range the whole pack (every shard) would be read.
      if (!entry) throw new Error(`Atlas schedule pack has no ${name}`);
      shard = await file('timetable.pack', { range: entry });
    } else {
      shard = await file(`timetable/${name}`);
    }
    return shard.places?.[place] || [];
  }));
  return { departures: departuresFrom(index, visits) };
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
  let timer;
  try {
    return await Promise.race([
      readStopService(agency, stopCode),
      new Promise(resolve => { timer = setTimeout(resolve, DEADLINE_MS, null); }),
    ]);
  } catch (err) {
    console.warn('Stop schedule unavailable:', err.message);
    return null;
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
