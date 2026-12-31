/**
 * Which of several stops a typed name means: name and corner matching, then route, direction and mode.
 */
const { db } = require('./core');
const { getConnectionGroup, areConnectedStops, normalizeStopName } = require('../transfer-connections');
const { getStopCandidateDirection, collapseEquivalentStopCandidates, stopNameKey } = require('../utils');
const { usableAliases } = require('../stop-code-alias');
const { cornerStreets, sameCorner } = require('../stop-typo');
const { canonicalAgency } = require('../agency-aliases');

/**
 * Stops of the agency at the same corner as the typed name, in any street order (RYN-926):
 * "King / Yonge" finds "King St West at Yonge St West Side - King Station". See cornerStreets.
 */
function _findCornerCandidates(stopName, docs) {
  const typed = cornerStreets(stopName);
  if (!typed) return [];
  const found = [];
  for (const doc of docs) {
    const data = doc.data();
    if (!data?.name) continue;
    if (![data.name, ...(data.aliases || [])].some(label => sameCorner(typed, cornerStreets(label)))) continue;
    found.push({
      id: doc.id,
      ...data,
      stopCode: data.code,
      stopName: data.name,
      routes: data.routes || [],
      direction: data.direction || null,
    });
  }
  return found;
}

function _findStopCandidates(stopName, docs) {
  const lowerName = stopName.toLowerCase();
  const inputKey = stopNameKey(stopName);
  // Texted variants (typos, stop-code prefixes) live as aliases in the stops library, so
  // connection groups resolve through the candidate docs' names and aliases.
  const library = docs.map(doc => doc.data()).filter(data => data && data.name);
  const inputGroup = getConnectionGroup(stopName, library);
  const normalizedInput = normalizeStopName(stopName);
  const literalMatches = [];
  const keyedMatches = [];
  const connectedMatches = [];
  const seen = new Set();

  for (const doc of docs) {
    const data = doc.data();
    const candidate = {
      id: doc.id,
      ...data,
      stopCode: data.code,
      stopName: data.name,
      routes: data.routes || [],
      direction: data.direction || null,
    };
    const names = [data.name, ...usableAliases(data.aliases, data.code)].filter(Boolean);
    // Literal name match first; the station-key match (punctuation twins, platform records of the
    // same station) is only a fallback, so a directional platform asked for by its full name never
    // resolves to its opposite-direction twin.
    const literal = names.some(name => name.toLowerCase() === lowerName);
    const keyed = !literal && inputKey && names.some(name => stopNameKey(name) === inputKey);
    if (literal || keyed) {
      if (!seen.has(doc.id)) {
        seen.add(doc.id);
        (literal ? literalMatches : keyedMatches).push(candidate);
      }
      continue;
    }
    if (!inputGroup) continue;
    const connected = names.some(name =>
      getConnectionGroup(name, library) === inputGroup ||
      areConnectedStops(name, stopName, library) ||
      normalizeStopName(name) === normalizedInput
    );
    if (connected && !seen.has(doc.id)) {
      seen.add(doc.id);
      connectedMatches.push(candidate);
    }
  }

  return [...(literalMatches.length ? literalMatches : keyedMatches), ...connectedMatches];
}

async function _resolveCandidates(candidates, agency, route, direction, rawStopName, { corner = false } = {}) {
  // Fold duplicate records of one station (platform children, punctuation twins) before the
  // route check, so a duplicate can't make a single station look ambiguous or unconfirmed.
  candidates = collapseEquivalentStopCandidates(candidates, { strict: true, direction });
  if (corner && !route) return candidates.length === 1 ? candidates[0] : null;
  if (!route || (!corner && candidates.length === 1)) return candidates[0];

  // A corner match is only trusted on a stop the route is known to serve (a branch like "504A"
  // counts its base route "504"); a name match keeps the older, looser rule.
  const routeResult = await _filterCandidatesByRoute(candidates, agency, route, { matchBase: corner });
  if (corner && !routeResult.confirmed) return null;
  let narrowed = routeResult.candidates;
  // ... and never on the other side's stop: a corner record marked for another direction is out
  // even when it is the only one the route confirms (its own direction's stop may be missing).
  if (corner && direction) {
    narrowed = narrowed.filter(c => !getStopCandidateDirection(c) || _directionMatches(getStopCandidateDirection(c), direction));
    if (narrowed.length === 0) return null;
  }
  if (routeResult.confirmed) narrowed = collapseEquivalentStopCandidates(narrowed, { direction });
  if (narrowed.length === 0) {
    if (candidates.length === 1) return candidates[0];
    console.warn(`lookupStop: ${candidates.length} stops named "${rawStopName}" but none confirmed for route ${route} via stopRoutes`);
    return null;
  }

  if (narrowed.length === 1) return narrowed[0];

  if (direction) {
    const dirFiltered = narrowed.filter(c => _directionMatches(getStopCandidateDirection(c), direction));
    if (dirFiltered.length === 1) return dirFiltered[0];
    if (dirFiltered.length > 1) narrowed = dirFiltered;
  }

  const modePreferred = _preferCandidatesByRouteMode(narrowed, agency, route);
  if (modePreferred.length === 1) return modePreferred[0];
  if (modePreferred.length > 1 && modePreferred.length < narrowed.length) narrowed = modePreferred;

  // Keep ambiguity explicit unless route+direction leave only one valid stop.
  return narrowed.length === 1 ? narrowed[0] : null;
}

async function _filterCandidatesByRoute(candidates, agency, route, { matchBase = false } = {}) {
  const normRoute = _normalizeRouteKey(route);
  const serves = routes => (matchBase
    ? _servesRoute(routes, route)
    : routes.some(r => _normalizeRouteKey(r) === normRoute));
  const confirmed = [];
  const fallback = [];

  for (const candidate of candidates) {
    const localRoutes = Array.isArray(candidate.routes) ? candidate.routes : [];
    if (serves(localRoutes)) {
      confirmed.push(candidate);
      continue;
    }
    if (candidate.stopCode) {
      const docId = `${agency}_${candidate.stopCode}`.replace(/[^a-zA-Z0-9_-]/g, '_');
      try {
        const srDoc = await db.collection('stopRoutes').doc(docId).get();
        if (srDoc.exists) {
          const routes = srDoc.data().routes || [];
          if (serves(routes)) {
            confirmed.push(candidate);
            continue;
          }
        }
      } catch (_) { /* non-fatal */ }
    }
    if (localRoutes.length === 0) fallback.push(candidate);
  }

  return confirmed.length > 0
    ? { candidates: confirmed, confirmed: true }
    : { candidates: fallback, confirmed: false };
}

function _normalizeRouteKey(route) {
  return route?.toString().replace(/\s+/g, '').toLowerCase() || '';
}

/** Whether a routes list serves the route, a branch ("504A") also counting its base route ("504"). */
function _servesRoute(routes, route) {
  const routeKey = _normalizeRouteKey(route);
  if (!routeKey || !Array.isArray(routes)) return false;
  const baseKey = routeKey.replace(/^(\d+)[a-z]+$/, '$1');
  return routes.some(r => {
    const key = _normalizeRouteKey(r);
    return key === routeKey || key === baseKey;
  });
}

function _directionMatches(candidateDirection, requestedDirection) {
  if (!candidateDirection || !requestedDirection) return false;
  const normalize = value => value.toString().trim().toLowerCase().replace(/bound$/, '');
  return normalize(candidateDirection) === normalize(requestedDirection);
}

function _preferCandidatesByRouteMode(candidates, agency, route) {
  if (!Array.isArray(candidates) || candidates.length <= 1) return candidates;

  const routeMode = _inferRouteMode(route, agency);
  if (routeMode === 'unknown') return candidates;

  const preferred = candidates.filter(candidate => _candidateMatchesRouteMode(candidate, routeMode));
  return preferred.length > 0 ? preferred : candidates;
}

function _inferRouteMode(route, agency) {
  const routeStr = route?.toString().trim();
  if (!routeStr) return 'unknown';

  if (canonicalAgency(agency) === 'TTC') {
    if (/^[1-6]$/.test(routeStr)) return 'rapid';
    if (/^5\d\d/.test(routeStr)) return 'surface';
    if (/^\d+/.test(routeStr)) return 'surface';
  }

  return 'unknown';
}

function _candidateMatchesRouteMode(candidate, routeMode) {
  const stopName = candidate?.stopName?.toString() || '';
  const hasDirection = !!candidate?.direction;
  const isStationLike = /\bstation\b/i.test(stopName);
  const isSurfaceNamed = /\/| at |&/i.test(stopName);

  if (routeMode === 'rapid') {
    return isStationLike || !hasDirection;
  }

  if (routeMode === 'surface') {
    if (hasDirection) return true;
    if (isSurfaceNamed) return true;
    return !isStationLike;
  }

  return true;
}

module.exports = {
  _findCornerCandidates,
  _findStopCandidates,
  _resolveCandidates,
  _normalizeRouteKey,
  _servesRoute,
  _directionMatches,
  _preferCandidatesByRouteMode,
};
