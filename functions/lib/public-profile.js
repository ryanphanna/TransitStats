/**
 * Public profile stats endpoint.
 *
 * The `trips` collection is never publicly readable (see firestore.rules) because
 * each document carries userId, route, and exact timestamps that a public
 * profile page has no business exposing. This endpoint reads trips with the
 * Admin SDK and returns only aggregate stats plus coordinates and usage counts
 * for the map.
 */

const { onRequest } = require('firebase-functions/v2/https');
const { db, getUserProfile, getStopsLibrary } = require('./db');
const logger = require('./logger');
const { getMapStopMode } = require('./profile-fields');
const { unmatchedImportedRides, projectPrestoTripsForStats } = require('./ride-merge');
const { buildPrestoTrips } = require('./presto-trips');
const { countedTrips, computeSummaryStats, storedTripTimeZone } = require('./trip-stats');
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

function buildStopLocationIndex(stops = []) {
  const index = new Map();
  const add = (key, location) => {
    if (key && !index.has(key)) index.set(key, location);
  };

  for (const stop of stops) {
    const lat = Number(stop.lat);
    const lng = Number(stop.lng ?? stop.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) continue;

    const labels = [stop.name, stop.stopName, stop.code, ...(stop.aliases || [])]
      .map(normalizeStopLabel)
      .filter(Boolean);
    const agencies = [stop.agency, ...(stop.agencies || [])]
      .map(normalizeStopLabel)
      .filter(Boolean);
    const location = { lat, lng };
    labels.forEach(label => {
      add(`*:${label}`, location);
      agencies.forEach(agency => add(`${agency}:${label}`, location));
    });
  }
  return index;
}

function resolveTripLocation(location, stopName, agency, stopIndex) {
  const savedLat = Number(location?.lat);
  const savedLng = Number(location?.lng ?? location?.lon);
  if (Number.isFinite(savedLat) && Number.isFinite(savedLng) && savedLat !== 0 && savedLng !== 0) {
    return { lat: savedLat, lng: savedLng };
  }

  const label = normalizeStopLabel(stopName);
  if (!label || !stopIndex) return null;
  return stopIndex.get(`${normalizeStopLabel(agency)}:${label}`)
    || stopIndex.get(`*:${label}`)
    || null;
}

/**
 * The rides a public profile counts and its totals. The same list as the
 * dashboard and ASK (countedRides in trip-stats), with the merge run once:
 * prestoTrips are the imported rides the rider did not also log.
 */
function publicProfileRides(tripDocs, prestoRecords, { now = Date.now(), countUnreadableTexts } = {}) {
  const historyTrips = countedTrips(tripDocs, now, countUnreadableTexts);
  // Rides the user also logged as trips are already counted and mapped.
  const prestoTrips = unmatchedImportedRides(historyTrips, buildPrestoTrips(prestoRecords));
  // Days are counted in each trip's stored timezone (Toronto when it has
  // none), never the server clock.
  const stats = computeSummaryStats([...historyTrips, ...projectPrestoTripsForStats(prestoTrips)], {
    now: new Date(now),
    timeZoneFor: storedTripTimeZone,
  });
  return { historyTrips, prestoTrips, stats };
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

    // The public profile switch is the permission boundary. Once the profile
    // is public, expose the same history as the signed-in map through the
    // aggregate-only response below. Individual trip documents remain private.
    const [tripsSnap, prestoSnap, stopsSnap] = await Promise.all([
      db.collection('trips').where('userId', '==', userId).get(),
      db.collection('prestoTransactions').where('userId', '==', userId).get(),
      db.collection('stops').get(),
    ]);
    const tripDocs = [];
    tripsSnap.forEach((doc) => { tripDocs.push(doc.data()); });
    const prestoRecords = prestoSnap.docs
      .map(doc => doc.data())
      .filter(record => record.type === 'fare_payment');
    const stops = stopsSnap.docs.map(doc => doc.data());
    const { historyTrips, prestoTrips, stats } = publicProfileRides(tripDocs, prestoRecords);

    const pointsByStop = new Map();
    let stopIndex = null;
    let stopIndexPromise = null;
    const getStopIndex = async () => {
      if (!resolveStops) return null;
      if (!stopIndexPromise) {
        stopIndexPromise = getStopsLibrary().then(buildStopLocationIndex);
      }
      stopIndex = await stopIndexPromise;
      return stopIndex;
    };
    const addPoint = (location, type, name) => {
      if (location?.lat == null || location?.lng == null) return;
      const lat = Number(location.lat);
      const lng = Number(location.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const key = `${type}:${lat}:${lng}`;
      const existing = pointsByStop.get(key);
      if (existing) {
        existing.usage += 1;
        if (name) existing.names = existing.names ? [...new Set([...existing.names, name])] : [name];
        return;
      }
      pointsByStop.set(key, {
        lat,
        lng,
        type,
        usage: 1,
        ...(name ? { names: [name] } : {}),
      });
    };
    for (const trip of historyTrips) {
      if (includePoints) {
        const boardingLocation = resolveTripLocation(
          trip.boardingLocation || trip.boardLocation,
          trip.startStopName || trip.startStop,
          trip.agency,
          stopIndex,
        ) || await resolveTripLocation(
          trip.boardingLocation || trip.boardLocation,
          trip.startStopName || trip.startStop,
          trip.agency,
          await getStopIndex(),
        );
        const exitLocation = resolveTripLocation(
          trip.exitLocation,
          trip.endStopName || trip.endStop,
          trip.agency,
          stopIndex,
        ) || await resolveTripLocation(
          trip.exitLocation,
          trip.endStopName || trip.endStop,
          trip.agency,
          await getStopIndex(),
        );
        addPoint(boardingLocation, 'start');
        addPoint(exitLocation, 'end');
      }
    }

    const prestoLabelIndex = buildPrestoLabelIndex(stops);
    prestoTrips.forEach((trip) => {
      const { startRecord, endRecord } = trip;

      // Only uniquely resolved PRESTO locations are exposed. Ambiguous
      // directional candidates remain stored but do not get guessed publicly.
      const startCandidates = uniquePrestoStopCandidates(startRecord, prestoLabelIndex);
      if (startCandidates.length === 1) {
        addPoint(startCandidates[0].location, 'start', startCandidates[0].name);
      }
      if (endRecord) {
        const endCandidates = uniquePrestoStopCandidates(endRecord, prestoLabelIndex);
        if (endCandidates.length === 1) {
          addPoint(endCandidates[0].location, 'end', endCandidates[0].name);
        }
      }
    });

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
      totalTrips: stats.totalTrips,
      totalHours: stats.totalHours,
      // Keep the existing response keys for clients that have not refreshed yet.
      thisMonth: stats.thisMonth,
      thisWeek: stats.thisWeek,
      daysRidden: stats.daysRidden,
      agencies: stats.agencies,
      routes: stats.routes,
      countries: stats.countries,
      points: includePoints ? [...pointsByStop.values()] : [],
    });
  } catch (err) {
    logger.error('Public profile lookup failed', { error: err.message, username: requestedUsername });
    res.status(500).json({ error: 'Internal error' });
  }
}

async function getPublicProfilePayload(username, {
  includePoints = true,
  resolveStops = true,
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
    },
  }, response);
  return result;
}

exports.publicProfile = onRequest({ concurrency: 80, maxInstances: 10 }, handlePublicProfile);
exports.getPublicProfilePayload = getPublicProfilePayload;
exports.publicProfileRides = publicProfileRides;
