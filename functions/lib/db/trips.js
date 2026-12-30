/**
 * Trip and SMS state management
 */
const { db, FieldValue, Timestamp } = require('./core');
const { getUserProfile } = require('./users');
const { timezoneForAgency } = require('../constants');
const { amtrakTimezone, isAmtrak, stationZones } = require('../amtrak-timezone');
const { LONG_TRAIN_WINDOW_MS, isActiveTrip } = require('../trip-stats');
const { normalizeDirection, withoutUndefined } = require('../utils');
const { canonicalHistory } = require('../trip-stop-identity');

const HIGH_IMPACT_CORRECTION_FIELDS = new Set([
  'route',
  'direction',
  'agency',
  'startStop',
  'startStopCode',
  'startStopName',
  'endStop',
  'endStopCode',
  'endStopName',
]);

function hasBlockingCorrection(trip) {
  if (!trip) return false;
  if (trip.exclude_from_training || trip.exclude_from_accuracy || trip.needs_reprocess) return true;
  const correctedFields = Array.isArray(trip.correctedFields) ? trip.correctedFields : [];
  return correctedFields.some(field => HIGH_IMPACT_CORRECTION_FIELDS.has(field));
}

async function getActiveTrip(userId) {
  const now = new Date();
  // Read back as far as the longest window, then apply each trip's own (js/shared/trip-stats.js, the
  // rule the dashboard and public profile use). No limit(1): a newer bus ride that was never ended
  // would hide a train still under way.
  const oldestStart = Timestamp.fromDate(new Date(now.getTime() - LONG_TRAIN_WINDOW_MS));

  const snapshot = await db.collection('trips')
    .where('userId', '==', userId)
    .where('endTime', '==', null)
    .where('startTime', '>=', oldestStart)
    .orderBy('startTime', 'desc')
    .get();

  const doc = snapshot.docs.find(candidate => isActiveTrip(candidate.data(), now.getTime()));
  return doc ? { id: doc.id, ...doc.data() } : null;
}

/** The zone of the rider's latest ride, or null when there is none or it can't be read. */
async function previousRideZone(userId) {
  try {
    const snapshot = await db.collection('trips')
      .where('userId', '==', userId)
      .orderBy('startTime', 'desc')
      .limit(1)
      .get();
    return snapshot.empty ? null : snapshot.docs[0].data().timezone || null;
  } catch (err) {
    console.error('Previous ride zone lookup failed:', err.message);
    return null;
  }
}

/** The zone a new trip is stored with: its agency's, or for Amtrak its boarding station's. */
async function newTripTimezone(tripData) {
  if (!isAmtrak(tripData.agency)) return timezoneForAgency(tripData.agency);
  const stopCode = tripData.startStopCode;
  const stopName = tripData.startStopName || tripData.startStop;
  const previousZone = stationZones(stopCode, stopName).length === 1 ? null : await previousRideZone(tripData.userId);
  return amtrakTimezone({ stopCode, stopName, previousZone });
}

async function createTrip(tripData) {
  const hasBoardingStop = [tripData.startStopCode, tripData.startStopName, tripData.startStop]
    .some(value => value !== null && value !== undefined && String(value).trim() !== '');
  if (!hasBoardingStop) {
    throw new Error('Cannot create a trip without a boarding stop');
  }

  const profile = await getUserProfile(tripData.userId);
  const { startTime: startTimeOverride, ...restTripData } = tripData;
  const startTime = startTimeOverride
    ? Timestamp.fromDate(new Date(startTimeOverride))
    : FieldValue.serverTimestamp();

  // Unknown agencies get no timezone (not 'UTC'), so readers fall back to their own default.
  const timezone = await newTripTimezone(tripData);
  // Every new trip stores the app's direction words ("SOUTH", "sb" -> "Southbound"), whichever
  // path built it. Text that is not a known direction ("Downtown", "To SJ") is kept as typed.
  const direction = typeof restTripData.direction === 'string'
    ? (normalizeDirection(restTripData.direction) || null)
    : (restTripData.direction ?? null);
  const docRef = await db.collection('trips').add({
    ...restTripData,
    ...('direction' in restTripData ? { direction } : {}),
    startTime,
    endTime: null,
    source: tripData.source || 'sms',
    timing_reliability: tripData.timing_reliability || 'actual',
    endStopCode: null,
    endStopName: null,
    exitLocation: null,
    isPublic: profile?.isPublic || false,
    ...(timezone ? { timezone } : {}),
  });
  return docRef.id;
}

async function getRecentCompletedTrips(userId, limit = 50) {
  const snapshot = await db.collection('trips')
    .where('userId', '==', userId)
    .where('endTime', '!=', null)
    .orderBy('endTime', 'desc')
    .limit(limit)
    .get();

  const trips = snapshot.docs
    .map(doc => ({ id: doc.id, ...doc.data() }))
    .filter((t) => {
      if (t.incomplete || t.discarded || t.needs_review) return false;
      if (hasBlockingCorrection(t)) return false;
      const stopMatched = t.stop_matched != null ? !!t.stop_matched : !!t.verified;
      return stopMatched;
    });
  // Everything that learns from history (habits, V3, transfers, route and stop typo checks)
  // groups trips by stop name; give it the canonical stop, not what was typed.
  let stopsLibrary = null;
  try {
    stopsLibrary = await require('./stops').getStopsLibrary();
  } catch (err) {
    console.error('Stops library unavailable for history; using typed stop names:', err.message);
  }
  return canonicalHistory(trips, stopsLibrary);
}

/**
 * The user's most recently ended trip that wasn't discarded, for commands that act on
 * "the trip I just took" (NOTES). Unlike getRecentCompletedTrips, it ignores the
 * prediction/ML filter: unmatched stops, needs_review and incomplete trips still count.
 */
async function getLatestEndedTrip(userId) {
  const snapshot = await db.collection('trips')
    .where('userId', '==', userId)
    .where('endTime', '!=', null)
    .orderBy('endTime', 'desc')
    .limit(5)
    .get();

  const doc = snapshot.docs.find(d => !d.data().discarded);
  return doc ? { id: doc.id, ...doc.data() } : null;
}

async function getPendingState(phoneNumber) {
  const stateDoc = await db.collection('smsState').doc(phoneNumber).get();
  if (!stateDoc.exists) return null;
  const data = stateDoc.data();
  if (data.expiresAt && data.expiresAt.toDate() < new Date()) {
    await db.collection('smsState').doc(phoneNumber).delete();
    return null;
  }
  return data;
}

async function setPendingState(phoneNumber, state, ttlMs = 5 * 60 * 1000) {
  const expiresAt = Timestamp.fromDate(new Date(Date.now() + ttlMs));
  await db.collection('smsState').doc(phoneNumber).set({ ...withoutUndefined(state), expiresAt });
}

async function clearPendingState(phoneNumber) {
  await db.collection('smsState').doc(phoneNumber).delete();
}

async function getLastTripAgency(userId) {
  const snap = await db.collection('trips')
    .where('userId', '==', userId)
    .orderBy('startTime', 'desc')
    .limit(1)
    .get();
  if (snap.empty) return null;
  return snap.docs[0].data().agency || null;
}

/**
 * The rider's past rides of a route (and of its base route, "504A" -> "504"), newest first, whatever
 * the agency. Two equality filters only, so no composite index is needed.
 */
async function getRouteRides(userId, route) {
  const routes = [...new Set([String(route), String(route).replace(/^(\d+)[A-Za-z]+$/, '$1')])];
  const snap = await db.collection('trips')
    .where('userId', '==', userId)
    .where('route', 'in', routes)
    .get();
  return snap.docs.map(doc => doc.data())
    .sort((a, b) => (b.startTime?.toMillis?.() || 0) - (a.startTime?.toMillis?.() || 0));
}

/**
 * The agencies on a rider's imported PRESTO rides, most rides first: what a new rider with no logged
 * trip rides. Reads up to 100 rides; the ids are hashes, so those are a fair sample of all of them.
 */
async function getImportedAgencies(userId) {
  const snap = await db.collection('prestoTransactions')
    .where('userId', '==', userId)
    .select('agency')
    .limit(100)
    .get();
  const counts = new Map();
  snap.docs.forEach((doc) => {
    const { agency } = doc.data();
    if (agency) counts.set(agency, (counts.get(agency) || 0) + 1);
  });
  return [...counts].sort((a, b) => b[1] - a[1]).map(([agency]) => agency);
}

async function getTripCount(userId) {
  const snap = await db.collection('trips')
    .where('userId', '==', userId)
    .count().get();
  return snap.data().count;
}

module.exports = {
  getActiveTrip,
  createTrip,
  getTripCount,
  getRecentCompletedTrips,
  getLatestEndedTrip,
  hasBlockingCorrection,
  getPendingState,
  setPendingState,
  clearPendingState,
  getLastTripAgency,
  getRouteRides,
  getImportedAgencies,
};
