/**
 * Which stop each end of a logged ride is, as the map labels it, and where. One answer for the map's
 * points and for the iPhone app's ride list (/my-map?rides=1), so the two can't disagree.
 * Pure: callers pass the trips and stops.
 */
const { withCanonicalStops } = require('./trip-stop-identity');
const { resolveStopLocation, validLocation, isFarApart } = require('./stop-locator');
const { stopGroupName, normalCaps } = require('./stop-names');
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

function savedLocation(location) {
  const point = validLocation(location);
  return point && Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180 ? point : null;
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

/**
 * Both ends of a logged ride, each { location, name }; either part is null when not known.
 * Typed stops linked by code (or spelled like a library name or alias) find their stop.
 */
function tripEnds(rawTrip, { stops, stopIndex, labelIndex }) {
  const trip = withCanonicalStops(rawTrip, stops);
  const end = (side, name) =>
    atStation(locateTripStop(rawTrip, trip, side, stopIndex), name || null, trip.agency, labelIndex);
  return {
    start: end('boarding', trip.startStopName || trip.startStop),
    end: end('exiting', trip.endStopName || trip.endStop),
  };
}

/**
 * Every ride's two stops for the rider's own app. Names what the rider typed and carries document
 * ids, so never part of a public answer.
 * @param {Array<{id: string, trip: object, ends: object}>} rides - ends from tripEnds
 * @returns {{places: Array, rides: object}} places are [name, lat, lng], each listed once; a ride is
 *   [start, end] as indexes into places, null for an end with no stop. An end the library doesn't
 *   know and with no typed name is named by its stop number.
 */
function rideStops(rides) {
  const places = [];
  const placeIndex = new Map();
  const indexOf = ({ location, name }, code) => {
    const label = name ? String(normalCaps(name)) : String(code ?? '').trim();
    if (!label) return null;
    const place = [label, location?.lat ?? null, location?.lng ?? null];
    const key = JSON.stringify(place);
    if (!placeIndex.has(key)) placeIndex.set(key, places.push(place) - 1);
    return placeIndex.get(key);
  };
  const byId = {};
  for (const { id, trip, ends } of rides) {
    const pair = [indexOf(ends.start, trip.startStopCode), indexOf(ends.end, trip.endStopCode)];
    if (pair.some(index => index !== null)) byId[id] = pair;
  }
  return { places, rides: byId };
}

module.exports = { normalizeStopLabel, validStopLocation, savedLocation, atStation, tripEnds, rideStops };
