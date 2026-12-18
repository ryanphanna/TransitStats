/**
 * Which stop a trip endpoint is, for server code that groups, compares or keys trips by stop.
 *
 * Trips keep what the rider typed in startStopName / endStopName (docs/REVIEW.md), so "Spadinq"
 * and "Spadina Station" are the same stop only once resolved: by the stop code when the trip has
 * one (startStopCode / endStopCode, linked at logging or by correctTrip), else by the typed name
 * matched exactly against the library's names and aliases within the trip's agency, the way the
 * app does (js/stops/library-match.js), else as the same corner typed with the streets in another
 * order (on the trip's route). Anything that does not resolve stays as typed.
 *
 * Pure: callers pass the stops library (db getStopsLibrary(): { name, aliases, code, agency, agencies,
 * routes, direction }).
 */
const { stopBelongsToAgency } = require('./agency-aliases');
const { cornerStreets, sameCorner } = require('./stop-typo');

// Same as normalizeStopLibraryLabel in js/stops/library-match.js.
function normalizeStopLibraryLabel(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

// Lookups per library array, built once (the library is a shared frozen array that is replaced,
// not changed, when it reloads).
const indexes = new WeakMap();
function libraryIndex(stopsLibrary) {
  if (!Array.isArray(stopsLibrary)) return null;
  let index = indexes.get(stopsLibrary);
  if (index) return index;
  index = { byCode: new Map(), byLabel: new Map(), byCorner: new Map() };
  const add = (map, key, stop) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(stop);
  };
  for (const stop of stopsLibrary) {
    if (!stop?.name) continue;
    add(index.byCode, stop.code == null ? '' : String(stop.code).trim(), stop);
    // A bare number is a stop code, and a code means only the stop that owns it (RYN-977). Kept as an
    // alias, "862" would put rides from one stop on another stop across town.
    const own = stop.code == null ? '' : String(stop.code).trim();
    const aliases = (stop.aliases || []).filter(alias => !/^\d+$/.test(String(alias).trim()) || String(alias).trim() === own);
    for (const label of [stop.name, ...aliases]) {
      add(index.byLabel, normalizeStopLibraryLabel(label), stop);
      const corner = cornerStreets(label);
      if (corner) add(index.byCorner, corner.key, { stop, corner });
    }
  }
  if (Object.isFrozen(stopsLibrary) || stopsLibrary.length > 0) indexes.set(stopsLibrary, index);
  return index;
}

function servesRoute(routes, route) {
  const key = value => String(value || '').replace(/\s+/g, '').toLowerCase();
  const routeKey = key(route);
  const baseKey = routeKey.replace(/^(\d+)[a-z]+$/, '$1');
  return !!routeKey && (routes || []).some(r => key(r) === routeKey || key(r) === baseKey);
}

/**
 * The stop at the corner the rider typed with the streets in another order ("King / Yonge" for
 * "King St West at Yonge St West Side - King Station", RYN-926), within the trip's agency. A
 * corner stored as one record per direction is picked by the trip's route, then its direction;
 * anything still ambiguous stays unresolved.
 */
function cornerStop(index, typed, trip) {
  const corner = cornerStreets(typed);
  if (!corner) return null;
  const byCode = new Map();
  for (const entry of index.byCorner.get(corner.key) || []) {
    if (!entry.stop.code || !stopBelongsToAgency(entry.stop, trip.agency || null) || !sameCorner(corner, entry.corner)) continue;
    byCode.set(String(entry.stop.code), entry.stop);
  }
  let stops = [...byCode.values()];
  if (stops.length > 1 || trip.route) {
    if (!trip.route) return null;
    stops = stops.filter(stop => servesRoute(stop.routes, trip.route));
  }
  if (trip.direction) {
    // Never the other direction's stop; the trip's own direction picks among the rest.
    const dir = value => String(value || '').trim().toLowerCase().replace(/bound$/, '');
    stops = stops.filter(stop => !stop.direction || dir(stop.direction) === dir(trip.direction));
    if (stops.length > 1) stops = stops.filter(stop => stop.direction);
  }
  return stops.length === 1 ? stops[0] : null;
}

/**
 * The canonical stop for one end of a trip.
 * @param {object} trip
 * @param {'start'|'end'} side
 * @param {Array} stopsLibrary
 * @returns {{name: string|null, code: string|null, typed: string|null, resolved: boolean}|null}
 *   null when the trip has neither a name nor a code for that side.
 */
function canonicalStop(trip, side, stopsLibrary) {
  if (!trip) return null;
  const typed = (side === 'start' ? (trip.startStopName || trip.startStop) : (trip.endStopName || trip.endStop)) || null;
  const rawCode = side === 'start' ? trip.startStopCode : trip.endStopCode;
  const code = rawCode == null ? null : (String(rawCode).trim() || null);
  if (!typed && !code) return null;
  const index = libraryIndex(stopsLibrary);
  const agency = trip.agency || null;
  const pick = list => (list || []).find(stop => stopBelongsToAgency(stop, agency)) || null;

  if (index) {
    // A code in the code field, or typed as the name ("14777").
    const byCode = (code ? pick(index.byCode.get(code)) : null)
      || (typed && /^\d+$/.test(String(typed).trim()) ? pick(index.byCode.get(String(typed).trim())) : null);
    if (byCode) return { name: byCode.name, code: code || String(byCode.code), typed, resolved: true };
    const label = normalizeStopLibraryLabel(typed);
    const byName = label ? pick(index.byLabel.get(label)) : null;
    if (byName) return { name: byName.name, code: code || (byName.code ? String(byName.code) : null), typed, resolved: true };
    const byCorner = cornerStop(index, typed, trip);
    if (byCorner) return { name: byCorner.name, code: String(byCorner.code), typed, resolved: true };
  }
  return { name: typed || code, code, typed, resolved: false };
}

/**
 * A copy of the trip with startStopName / endStopName set to the canonical names, for in-memory
 * grouping (history, habits, grading). The typed text is kept in startStopTyped / endStopTyped.
 * Never write the copy back to Firestore.
 */
function withCanonicalStops(trip, stopsLibrary) {
  if (!trip) return trip;
  let copy = null;
  for (const side of ['start', 'end']) {
    const stop = canonicalStop(trip, side, stopsLibrary);
    const field = `${side}StopName`;
    if (!stop?.resolved || stop.name === trip[field]) continue;
    copy = copy || { ...trip };
    copy[`${side}StopTyped`] = trip[field] ?? null;
    copy[field] = stop.name;
  }
  return copy || trip;
}

/** withCanonicalStops over a list of trips. */
function canonicalHistory(trips, stopsLibrary) {
  if (!Array.isArray(trips) || !Array.isArray(stopsLibrary) || stopsLibrary.length === 0) return trips;
  return trips.map(trip => withCanonicalStops(trip, stopsLibrary));
}

module.exports = { canonicalStop, withCanonicalStops, canonicalHistory, normalizeStopLibraryLabel };
