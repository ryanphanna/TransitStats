/**
 * Public profile stats endpoint.
 *
 * The `trips` collection is never publicly readable (see firestore.rules) because
 * each document carries userId, route, and exact timestamps that a public
 * profile page has no business exposing. This endpoint reads trips with the
 * Admin SDK and returns only aggregate stats plus coordinates and usage counts
 * for the map.
 */

const { withCanonicalStops } = require('./trip-stop-identity');
const { onRequest } = require('firebase-functions/v2/https');
const { db, getUserProfile } = require('./db');
const { buildStopIndex, resolveStopLocation, validLocation, isFarApart } = require('./stop-locator');
const { stopGroupName, normalCaps } = require('./stop-names');
const logger = require('./logger');
const { getMapStopMode } = require('./profile-fields');
const { unmatchedImportedRides, projectPrestoTripsForStats } = require('./ride-merge');
const { buildPrestoTrips } = require('./presto-trips');
const { ridePeriods } = require('./ride-periods');
const { stopResolverFor } = require('./stop-resolver');
const {
  activeTripWindowMs,
  countedTrips,
  computeSummaryStats,
  isActiveTrip,
  recentWindowCounts,
  storedTripTimeZone,
  tripLocalDay,
  tripStartDate,
} = require('./trip-stats');
const {
  readPublicProfileCache,
  writePublicProfileCache,
  deletePublicProfileCache,
} = require('./public-profile-cache');

// recentStarts keeps a day more than the 30-day window needs.
const RECENT_WINDOW_MS = 31 * 24 * 60 * 60 * 1000;
const { stopBelongsToAgency } = require('./agency-aliases');

function normalizeStopLabel(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

function validStopLocation(stop) {
  const lat = Number(stop?.lat);
  const lng = Number(stop?.lng ?? stop?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) return null;
  return { lat, lng };
}

/**
 * Stops by normalized code/name/alias, in library order, so matching a PRESTO
 * row is one lookup instead of normalizing every stop's labels for every row
 * (that scan was most of the endpoint's CPU time for a rider with ~2,000 rows).
 */
function buildPrestoLabelIndex(stops = []) {
  const index = new Map();
  for (const stop of stops) {
    const labels = new Set([stop.code, stop.name, ...(stop.aliases || [])]
      .filter(Boolean)
      .map(normalizeStopLabel));
    for (const label of labels) {
      if (!index.has(label)) index.set(label, []);
      index.get(label).push(stop);
    }
  }
  return index;
}

function uniquePrestoStopCandidates(record, labelIndex) {
  const target = normalizeStopLabel(record.locationLabel || record.location);
  if (!target) return [];
  const candidates = new Map();

  for (const stop of labelIndex.get(target) || []) {
    if (!stopBelongsToAgency(stop, record.agency)) continue;

    const location = validStopLocation(stop);
    const agency = String(stop.agency || (stop.agencies || [])[0] || '').toLowerCase();
    const code = normalizeStopLabel(stop.code);
    const key = code
      ? `${agency}:code:${code}`
      : `${agency}:label:${normalizeStopLabel(stop.name)}:${location?.lat?.toFixed(5) || ''}:${location?.lng?.toFixed(5) || ''}`;
    const candidate = {
      name: stop.name || stop.stopName || stop.code || null,
      location,
    };
    const existing = candidates.get(key);
    if (!existing || (!existing.location && location)) candidates.set(key, candidate);
  }

  return [...candidates.values()];
}

/**
 * A PRESTO tap's stop: the one saved when it was imported, as on the dashboard, else the library's
 * only match. Ambiguous ones (either side of a street) are left out instead of guessed.
 */
function prestoStop(record, labelIndex) {
  const saved = record.stopMatchStatus === 'matched' ? record.matchedStop : null;
  const location = savedLocation(saved?.location);
  if (location) return { name: saved.name, location };
  const candidates = uniquePrestoStopCandidates(record, labelIndex);
  return candidates.length === 1 ? candidates[0] : null;
}

/**
 * A platform's dot is its station's: same agency, at the station record's position. A platform with
 * no station record near it keeps its own place.
 */
function atStation(location, name, agency, labelIndex) {
  const station = name ? stopGroupName(name) : name;
  if (!location || !agency || station === name) return { location, name };
  const wanted = normalizeStopLabel(station);
  // The index also lists aliases and codes: only the station's own name counts.
  const record = (labelIndex.get(wanted) || []).find(stop => normalizeStopLabel(stop.name) === wanted
    && stopBelongsToAgency(stop, agency) && validStopLocation(stop) && !isFarApart(validStopLocation(stop), location));
  return record ? { location: validStopLocation(record), name: station } : { location, name };
}

/** What a public answer may carry: no guesses, and no names of the stops a rider typed. */
function publicPoints(points) {
  return (points || []).filter(point => !point.estimated).map(({ labels, ...point }) => point);
}

function savedLocation(location) {
  const point = validLocation(location);
  return point && Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180 ? point : null;
}

/**
 * Where a ride started ('boarding') or ended ('exiting'): the stop library first, by the dashboard's own
 * lookup (it gets corrected), then as the stop the trip is known to mean, then what was saved on the trip.
 */
function locateTripStop(trip, canonicalTrip, side, stopIndex) {
  const saved = side === 'boarding' ? (trip.boardingLocation || trip.boardLocation) : trip.exitLocation;
  return (stopIndex && (resolveStopLocation(trip, side, stopIndex).location
    || resolveStopLocation(canonicalTrip, side, stopIndex).location))
    || savedLocation(saved);
}

const PERIODS = ['all', 'year', 'month'];
const FULL_MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026" or "December 2026" for a periodRange, else null. */
function periodLabel(range) {
  if (!range) return null;
  return range.month ? `${FULL_MONTH_NAMES[range.month - 1]} ${range.year}` : String(range.year);
}
const DEFAULT_PERIOD_TIME_ZONE = 'America/Toronto';

/** The requested IANA timezone when it is real, else Toronto. */
function validTimeZone(value) {
  if (typeof value !== 'string' || !value || value.length > 64) return DEFAULT_PERIOD_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(0);
    return value;
  } catch {
    return DEFAULT_PERIOD_TIME_ZONE;
  }
}

function zonedYearMonth(ms, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric' }).formatToParts(ms);
  return {
    year: Number(parts.find(p => p.type === 'year').value),
    month: Number(parts.find(p => p.type === 'month').value),
  };
}

/** The instant of local midnight on the 1st of year/month (month 1-12) in timeZone. */
function zonedMonthStart(year, month, timeZone) {
  const wallAsUtc = Date.UTC(year, month - 1, 1);
  let instant = wallAsUtc;
  // Two passes settle the offset even when it changes (daylight saving) near the boundary.
  for (let n = 0; n < 2; n += 1) {
    const local = new Date(instant).toLocaleString('sv-SE', { timeZone, hour12: false }).replace(' ', 'T') + 'Z';
    instant -= Date.parse(local) - wallAsUtc;
  }
  return instant;
}

/**
 * The time window for a picture period: all (null, no window), the current
 * calendar year, or the current calendar month. timeZone says which one is
 * current; since and until only narrow the database read (see publicProfileRides).
 */
function periodRange(period, now = Date.now(), timeZone = DEFAULT_PERIOD_TIME_ZONE) {
  if (period !== 'year' && period !== 'month') return null;
  const zone = validTimeZone(timeZone);
  const { year, month } = zonedYearMonth(now, zone);
  if (period === 'year') {
    return { period, year, month: null, since: zonedMonthStart(year, 1, zone), until: zonedMonthStart(year + 1, 1, zone) };
  }
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return { period, year, month, since: zonedMonthStart(year, month, zone), until: zonedMonthStart(nextYear, nextMonth, zone) };
}

/**
 * The rides a public profile counts and its totals. The same list as the
 * dashboard and ASK (countedRides in trip-stats), with the merge run once:
 * prestoTrips are the imported rides the rider did not also log, and statTrips is every counted ride.
 *
 * Also returns what a saved copy needs to stay exact as time passes:
 * recentStarts (start times of counted rides from the last 31 days, so the
 * 7- and 30-day counts can be recounted at view time) and validUntil (when an
 * unfinished trip's active window ends and it starts counting, or null).
 */
function publicProfileRides(tripDocs, prestoRecords, { now = Date.now(), countUnreadableTexts, range = null } = {}) {
  const allHistory = countedTrips(tripDocs, now, countUnreadableTexts);
  // Rides the user also logged as trips are already counted and mapped.
  const allPresto = unmatchedImportedRides(allHistory, buildPrestoTrips(prestoRecords));
  // A period (picture for one year or month) keeps only rides on its days, each by the ride's own
  // time zone, as on the dashboard. The viewer's zone only says which year or month is current.
  const inRange = trip => {
    const local = tripLocalDay(trip);
    return !!local && local.year === range.year && (!range.month || Number(local.month.slice(5)) === range.month);
  };
  const historyTrips = range ? allHistory.filter(inRange) : allHistory;
  // An imported ride's day comes from its projection, which drops one with no readable time.
  const prestoInRange = trip => projectPrestoTripsForStats([trip]).some(inRange);
  const prestoTrips = range ? allPresto.filter(prestoInRange) : allPresto;
  const statTrips = [...historyTrips, ...projectPrestoTripsForStats(prestoTrips)];
  // Days are counted in each trip's time zone (storedTripTimeZone), never
  // the server clock.
  const stats = computeSummaryStats(statTrips, {
    now: new Date(now),
    timeZoneFor: storedTripTimeZone,
  });
  const recentCutoff = now - RECENT_WINDOW_MS;
  const recentStarts = statTrips
    .map(trip => tripStartDate(trip)?.getTime())
    .filter(ms => Number.isFinite(ms) && ms >= recentCutoff)
    .sort((a, b) => a - b);
  let validUntil = null;
  for (const trip of tripDocs || []) {
    if (!isActiveTrip(trip, now)) continue;
    const startMs = tripStartDate(trip)?.getTime();
    if (!Number.isFinite(startMs)) continue;
    const countsFrom = startMs + activeTripWindowMs(trip);
    if (validUntil === null || countsFrom < validUntil) validUntil = countsFrom;
  }
  // First and last ride as whole local days (not exact times) for the picture's date range,
  // each written as that date's midnight UTC.
  const rideDays = statTrips.map(trip => tripLocalDay(trip)?.dayKey).filter(Boolean).sort();
  const firstTripAt = rideDays.length ? Date.parse(`${rideDays[0]}T00:00:00Z`) : null;
  const lastTripAt = rideDays.length ? Date.parse(`${rideDays[rideDays.length - 1]}T00:00:00Z`) : null;
  return { historyTrips, prestoTrips, statTrips, stats, recentStarts, validUntil, firstTripAt, lastTripAt };
}

// Read a little past each end of a period, so a ride logged and imported a few minutes
// apart across the edge is still matched, and PRESTO times (local wall clock) are covered.
const RANGE_MARGIN_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * One rider's docs from a collection; with a range, only those near it by timeField (toValue
 * turns a time in ms into the field's type). Falls back to reading all of them while the
 * database index for the narrow read is still being built: the caller filters by range anyway.
 */
async function readRides(collection, userId, range, timeField, toValue) {
  const all = db.collection(collection).where('userId', '==', userId);
  if (!range) return all.get();
  try {
    return await all
      .where(timeField, '>=', toValue(range.since - RANGE_MARGIN_MS))
      .where(timeField, '<', toValue(range.until + RANGE_MARGIN_MS))
      .get();
  } catch (err) {
    logger.warn('Narrow ride read failed; reading all rides', { collection, error: err.message });
    return all.get();
  }
}

/**
 * Reads a rider's trips, PRESTO rows and stops and computes everything the
 * profile shows that comes from their rides (not from the profile doc).
 */
async function computePublicProfileData(userId, { resolveStops = true, now = Date.now(), range = null } = {}) {
  // The public profile switch is the permission boundary. Once the profile
  // is public, expose the same history as the signed-in map through the
  // aggregate-only response. Individual trip documents remain private.
  const [tripsSnap, prestoSnap, stopsSnap] = await Promise.all([
    readRides('trips', userId, range, 'startTime', ms => new Date(ms)),
    readRides('prestoTransactions', userId, range, 'occurredAtSortKey', ms => ms),
    db.collection('stops').get(),
  ]);
  const tripDocs = [];
  tripsSnap.forEach((doc) => { tripDocs.push(doc.data()); });
  const prestoRecords = prestoSnap.docs
    .map(doc => doc.data())
    .filter(record => record.type === 'fare_payment');
  const stops = stopsSnap.docs.map(doc => doc.data());
  const { historyTrips, prestoTrips, statTrips, stats, recentStarts, validUntil, firstTripAt, lastTripAt } =
    publicProfileRides(tripDocs, prestoRecords, { now, range });

  const pointsByStop = new Map();
  const stopIndex = resolveStops ? buildStopIndex({ normalizedStops: stops }) : null;
  const labelIndex = buildPrestoLabelIndex(stops);
  // label: shown on the rider's own map. names: the ones the public answer may show too.
  const addPoint = (location, type, rawName, { label: rawLabel = rawName, estimated = false } = {}) => {
    const name = normalCaps(rawName);
    const label = normalCaps(rawLabel);
    if (location?.lat == null || location?.lng == null) return;
    const lat = Number(location.lat);
    const lng = Number(location.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const key = `${estimated ? 'estimated:' : ''}${type}:${lat}:${lng}`;
    const existing = pointsByStop.get(key);
    if (existing) {
      existing.usage += 1;
      if (label && !existing.labels?.includes(label)) existing.labels = [...(existing.labels || []), label];
      if (name) existing.names = existing.names ? [...new Set([...existing.names, name])] : [name];
      return;
    }
    pointsByStop.set(key, {
      lat,
      lng,
      type,
      usage: 1,
      ...(name ? { names: [name] } : {}),
      ...(label ? { labels: [label] } : {}),
      ...(estimated ? { estimated: true } : {}),
    });
  };
  for (const rawTrip of historyTrips) {
    // Typed stops linked by code (or spelled like a library name or alias) find their stop.
    const trip = withCanonicalStops(rawTrip, stops);
    const boardingLocation = locateTripStop(rawTrip, trip, 'boarding', stopIndex);
    const exitLocation = locateTripStop(rawTrip, trip, 'exiting', stopIndex);
    const boarding = atStation(boardingLocation, trip.startStopName || trip.startStop || null, trip.agency, labelIndex);
    const exit = atStation(exitLocation, trip.endStopName || trip.endStop || null, trip.agency, labelIndex);
    addPoint(boarding.location, 'start', null, { label: boarding.name });
    addPoint(exit.location, 'end', null, { label: exit.name });
    // A confident guess for a ride with no exit: for the rider's own map, never public.
    if (!exitLocation && stopIndex) {
      const guess = resolveStopLocation(rawTrip, 'exiting', stopIndex, { allowPredicted: true });
      if (guess.estimated) {
        const guessed = atStation(guess.location, guess.label, trip.agency, labelIndex);
        addPoint(guessed.location, 'end', null, { label: guessed.name, estimated: true });
      }
    }
  }

  prestoTrips.forEach((trip) => {
    const { startRecord, endRecord } = trip;

    const addTap = (record, type) => {
      const stop = record && prestoStop(record, labelIndex);
      if (!stop) return;
      const { location, name } = atStation(stop.location, stop.name, record.agency, labelIndex);
      addPoint(location, type, name);
    };
    addTap(startRecord, 'start');
    addTap(endRecord, 'end');
  });

  return {
    data: {
      totalTrips: stats.totalTrips,
      totalHours: stats.totalHours,
      daysRidden: stats.daysRidden,
      agencies: stats.agencies,
      routes: stats.routes,
      countries: stats.countries,
      firstTripAt,
      lastTripAt,
      recentStarts,
      points: [...pointsByStop.values()],
      // Names stops, so only the rider's own answer (my-map.js) may carry it, never the public one.
      ...(range || !resolveStops ? {} : { periods: ridePeriods(statTrips, stopResolverFor(stops)) }),
    },
    validUntil,
  };
}

/**
 * The ride data behind a rider's public profile and their own dashboard: the saved copy when it is still good,
 * otherwise (or when fresh is asked for) computed now and saved. A failed save never fails the request.
 */
async function loadPublicProfileData(userId, { resolveStops = true, range = null, fresh = false } = {}) {
  // A period is computed on demand and never saved (only the all-time copy is).
  if (range) return (await computePublicProfileData(userId, { resolveStops, range })).data;
  // Only the default (stop-resolving) form is saved; the other is a debug view.
  if (!resolveStops) return (await computePublicProfileData(userId, { resolveStops })).data;
  try {
    const cached = fresh ? null : await readPublicProfileCache(db, userId);
    if (cached) return cached;
  } catch (err) {
    logger.warn('Public profile cache read failed', { error: err.message });
  }
  const computedAt = Date.now();
  const { data, validUntil } = await computePublicProfileData(userId, { now: computedAt });
  try {
    await writePublicProfileCache(db, userId, data, { computedAt, validUntil });
  } catch (err) {
    logger.warn('Public profile cache write failed', { error: err.message });
  }
  return data;
}

/**
 * Rebuilds one saved copy marked changed. Riders with a private profile have one too: their own
 * dashboard reads it. Whether a profile is public is checked on every public request, never here.
 */
async function rebuildPublicProfileCache(userId) {
  const profile = await getUserProfile(userId);
  if (!profile) {
    await deletePublicProfileCache(db, userId);
    return 'deleted';
  }
  const computedAt = Date.now();
  const { data, validUntil } = await computePublicProfileData(userId, { now: computedAt });
  const saved = await writePublicProfileCache(db, userId, data, { computedAt, validUntil, onlyIfExists: true });
  return saved ? 'rebuilt' : 'skipped';
}

async function handlePublicProfile(req, res) {
  res.set('Access-Control-Allow-Origin', '*');
  // Only a successful public answer is cached (set just before it's sent). Errors
  // and "private" answers are never cached, so making a profile public or
  // private takes effect on the next request.
  res.set('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'GET');
    res.status(204).send('');
    return;
  }

  const requestedUsername = String(req.query.user || '').trim().toLowerCase();
  const includePoints = String(req.query.includePoints || '1') !== '0';
  const resolveStops = String(req.query.resolveStops || '1') !== '0';
  const period = PERIODS.includes(req.query.period) ? req.query.period : 'all';
  const timeZone = validTimeZone(req.query.tz);
  if (!requestedUsername) {
    res.status(400).json({ error: 'Missing user parameter' });
    return;
  }

  try {
    let username = requestedUsername;
    let usernameDoc = await db.collection('usernames').doc(username).get();
    if (!usernameDoc.exists && username.includes('-')) {
      username = username.replace(/-/g, '_');
      usernameDoc = await db.collection('usernames').doc(username).get();
    }
    // A deleted account's name stays reserved (doc kept, no uid, released:
    // true) so nobody can claim its link; it shows as not found.
    const userId = usernameDoc.exists ? usernameDoc.data()?.uid : null;
    if (!usernameDoc.exists || usernameDoc.data()?.released === true || typeof userId !== 'string' || !userId) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    // Privacy, name and username checks are read live on every request; only
    // the ride data below may come from the saved copy.
    const profile = await getUserProfile(userId);
    if (!profile || !profile.isPublic) {
      res.status(403).json({ error: 'This profile is private' });
      return;
    }
    // profile.username is a user-editable field, so it may only be shown as this
    // profile's name when the usernames registry says it belongs to this same
    // account. Otherwise fall back to the name that resolved the request.
    let trustedUsername = username;
    const claimed = typeof profile.username === 'string' ? profile.username.trim().toLowerCase() : '';
    if (claimed && claimed !== username) {
      const claimedDoc = await db.collection('usernames').doc(claimed).get();
      if (claimedDoc.exists && claimedDoc.data()?.uid === userId) trustedUsername = claimed;
    }

    const data = await loadPublicProfileData(userId, { resolveStops, range: periodRange(period, Date.now(), timeZone) });
    // The 7- and 30-day counts are recounted against now, so a saved copy
    // never shows last week's numbers.
    const recent = recentWindowCounts((data.recentStarts || []).map(ms => new Date(ms)), new Date());

    // Briefly cacheable so new devices don't repeat the aggregation; short
    // enough that turning a profile private hides it within a minute.
    res.set('Cache-Control', 'public, max-age=60, s-maxage=60');
    res.status(200).json({
      displayName: profile.displayName || profile.name || null,
      username: trustedUsername,
      canonicalUsername: trustedUsername,
      emoji: profile.emoji || null,
      defaultAgency: profile.defaultAgency || null,
      mapStopMode: getMapStopMode(profile),
      totalTrips: data.totalTrips,
      totalHours: data.totalHours,
      // Keep the existing response keys for clients that have not refreshed yet.
      thisMonth: recent.thisMonth,
      thisWeek: recent.thisWeek,
      daysRidden: data.daysRidden,
      agencies: data.agencies,
      routes: data.routes,
      countries: data.countries,
      period,
      periodLabel: periodLabel(periodRange(period, Date.now(), timeZone)),
      firstTripAt: data.firstTripAt ?? null,
      lastTripAt: data.lastTripAt ?? null,
      points: includePoints ? publicPoints(data.points) : [],
    });
  } catch (err) {
    logger.error('Public profile lookup failed', { error: err.message, username: requestedUsername });
    res.status(500).json({ error: 'Internal error' });
  }
}

async function getPublicProfilePayload(username, {
  includePoints = true,
  resolveStops = true,
  period = 'all',
  timeZone = DEFAULT_PERIOD_TIME_ZONE,
} = {}) {
  const result = { statusCode: 200, body: null };
  const response = {
    set: () => response,
    status: code => {
      result.statusCode = code;
      return response;
    },
    json: body => {
      result.body = body;
      return response;
    },
    send: body => {
      result.body = body;
      return response;
    },
  };
  await handlePublicProfile({
    method: 'GET',
    query: {
      user: username,
      ...(includePoints ? {} : { includePoints: '0' }),
      ...(resolveStops ? {} : { resolveStops: '0' }),
      ...(period === 'all' ? {} : { period, tz: timeZone }),
    },
  }, response);
  return result;
}

exports.publicProfile = onRequest({ concurrency: 80, maxInstances: 10 }, handlePublicProfile);
exports.getPublicProfilePayload = getPublicProfilePayload;
exports.publicProfileRides = publicProfileRides;
exports.periodRange = periodRange;
exports.validTimeZone = validTimeZone;
exports.computePublicProfileData = computePublicProfileData;
exports.loadRideData = loadPublicProfileData;
exports.rebuildPublicProfileCache = rebuildPublicProfileCache;
