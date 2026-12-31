/**
 * Stop lookup and GTFS route mapping
 */
const { db, FieldValue } = require('./core');
const {
  loadStopsCache: _loadStopsCache,
  getStopsLibrary,
  invalidateStopsLibrary,
  resetStopsLibraryForTests,
} = require('./stops-cache');
const {
  _findCornerCandidates,
  _findStopCandidates,
  _resolveCandidates,
  _normalizeRouteKey,
  _servesRoute,
  _directionMatches,
  _preferCandidatesByRouteMode,
} = require('./stop-matching');
const { AGENCY_CITY } = require('../constants');
const { getStopCandidateDirection, stopNameKey } = require('../utils');
const { findAtlasStopByCode } = require('../atlas-enrich');
const { normalCaps } = require('../stop-names');
const { usableAliases } = require('../stop-code-alias');
const { AGENCY_ALIASES, canonicalAgency, agencyKey } = require('../agency-aliases');
const TopologyConstraints = require('../topology-constraints');
let _topology = null;
try { _topology = require('../topology.json'); } catch (_) { /* optional */ }

// Every label a stop's `agencies` array might use for the same agency ("GO" / "GO Transit",
// "PRT" / "Pittsburgh Regional Transit"), so a code the library has under another label of the
// agency is found there instead of being re-created from Atlas.
function agencyLabelVariants(agency) {
  const canonical = canonicalAgency(agency);
  const variants = new Set([agency, canonical]);
  for (const [alias, target] of Object.entries(AGENCY_ALIASES)) {
    if (target === canonical) {
      variants.add(alias);
      variants.add(alias.toUpperCase());
      variants.add(alias.replace(/\b[a-z]/g, c => c.toUpperCase())); // "Metrolinx"
    }
  }
  return [...variants].filter(Boolean);
}

// The agency's library stops for matching a typed name: those under its own label, or, when none of
// them matches, under any of its labels. Widening only then keeps a second record of one stop from
// making a settled name ambiguous.
async function _agencyStopDocs(agency, stopName) {
  const stops = db.collection('stops');
  const own = (await stops.where('agencies', 'array-contains', agency).get()).docs;
  if (_findStopCandidates(stopName, own).length || _findCornerCandidates(stopName, own).length) return own;
  return (await stops.where('agencies', 'array-contains-any', agencyLabelVariants(agency)).get()).docs;
}

// Shared lookup. Throws on a database error so callers can tell "no such stop" from "could not
// check". crossAgency=false skips the fallback that scans the whole stops collection and writes
// (auto-expanding a stop's agencies), for read-only checks.
async function _lookupStopCore(stopCode, stopName, agency, route, direction, { crossAgency = true, useAtlas = true } = {}) {
  {
    if (!stopCode && !stopName) return null;

    // Code lookup — uses composite index (agencies array-contains + code ==)
    if (stopCode) {
      // The agency's own label first, then its other known labels.
      const labels = agencyLabelVariants(agency);
      const snaps = await Promise.all(labels.map(label => db.collection('stops')
        .where('agencies', 'array-contains', label)
        .where('code', '==', stopCode)
        .limit(1)
        .get()));
      const hitIndex = snaps.findIndex(snap => !snap.empty);
      if (hitIndex >= 0) {
        const doc = snaps[hitIndex].docs[0];
        const data = doc.data();
        // Found under another label of the same agency: record this label too (write path only).
        if (crossAgency && !(data.agencies || []).includes(agency) && doc.ref?.update) {
          doc.ref.update({ agencies: FieldValue.arrayUnion(agency), updatedAt: new Date() })
            .then(invalidateStopsLibrary)
            .catch(err => console.error('agencies label union failed:', err.message));
        }
        return { id: doc.id, ...data, stopCode: data.code, stopName: data.name };
      }
    }

    if (stopName) {
      const agencyDocs = await _agencyStopDocs(agency, stopName);
      const candidates = _findStopCandidates(stopName, agencyDocs);
      const resolved = candidates.length > 0
        ? await _resolveCandidates(candidates, agency, route, direction, stopName)
        : null;
      if (resolved) return resolved;

      // The same corner typed with the streets the other way round ("King / Yonge" for "King St
      // West at Yonge St") or split into one record per direction (RYN-926). Stricter than a name
      // match: the stop must be confirmed on the trip's route, or be the only stop at that corner.
      const cornerMatches = _findCornerCandidates(stopName, agencyDocs);
      if (cornerMatches.length > 0) {
        const corner = await _resolveCandidates(cornerMatches, agency, route, direction, stopName, { corner: true });
        if (corner) return corner;
      }
      if (candidates.length > 0) return null;
    }

    // Cross-agency fallback: stop exists in library under a different agency.
    // If found, auto-expand the stop's agencies array so future lookups hit directly.
    // A stop code matches only a stop's own code, never its name or aliases (RYN-977).
    const term = stopCode || stopName;
    let atlasUnavailable = false;
    if (crossAgency && term) {
      const found = await _findAndExpandStop(term, agency, { byCode: !!stopCode });
      if (found) return found;
    }

    // Atlas fallback for a stop code the library does not have: the agency's own Atlas stops-meta
    // (never another agency's). The write path adds the stop to the library; the read-only check
    // just reports it. An Atlas outage skips this step (the other fallbacks still run) and is
    // remembered, so a read-only check never mistakes it for "no such stop".
    if (useAtlas && stopCode) {
      const atlasResult = await findAtlasStopByCode(agency, stopCode);
      if (atlasResult.status === 'error') atlasUnavailable = true;
      if (atlasResult.status === 'found') return crossAgency ? _addAtlasStop(agency, atlasResult.stop) : _atlasStopRecord(agency, atlasResult.stop);
    }

    // Trusted topology fallback: for routes covered by topology.json, treat a
    // route-specific stop/alias match as verified enough for trip trust even if
    // the normalized stop library is missing the station.
    if (stopName && route) {
      const topologyMatch = _lookupStopInTopology(stopName, agency, route);
      if (topologyMatch) return topologyMatch;
    }

    if (atlasUnavailable && !crossAgency) throw new Error('Atlas stops-meta unavailable');
    return null;
  }
}

function _atlasStopRecord(agency, stop) {
  const data = {
    agency,
    agencies: [agency],
    code: stop.code,
    name: normalCaps(stop.name) || `Stop ${stop.code}`,
    aliases: stop.aliases || [],
    routes: stop.routes || [],
    direction: stop.direction || null,
    lat: stop.lat ?? null,
    lng: stop.lng ?? null,
    source: 'atlas',
  };
  return { id: `atlas_${stop.slug}_${stop.code}`.replace(/[^a-zA-Z0-9_-]/g, '_'), ...data, stopCode: data.code, stopName: data.name };
}

// Adds the Atlas stop to the library under a deterministic id. create() never overwrites: if the
// doc already exists (another label of the agency, a racing text) only this agency's label is
// unioned in; name, routes, aliases and createdAt are never touched.
async function _addAtlasStop(agency, stop) {
  const record = _atlasStopRecord(agency, stop);
  const { id, stopCode, stopName, ...data } = record;
  const ref = db.collection('stops').doc(id);
  try {
    await ref.create({ ...data, createdAt: new Date(), updatedAt: new Date() });
    invalidateStopsLibrary();
  } catch (error) {
    const alreadyExists = error.code === 6 || /already exists|ALREADY_EXISTS/i.test(error.message || '');
    try {
      if (alreadyExists) {
        await ref.update({ agencies: FieldValue.arrayUnion(agency), updatedAt: new Date() });
        invalidateStopsLibrary();
      } else console.warn('Could not add Atlas stop to the library:', error.message);
    } catch (updateError) {
      console.warn('Could not update Atlas stop agencies:', updateError.message);
    }
  }
  return record;
}

async function lookupStop(stopCode, stopName, agency, route = null, direction = null) {
  try {
    return await _lookupStopCore(stopCode, stopName, agency, route, direction);
  } catch (error) {
    console.error('Error looking up stop:', error);
    return null;
  }
}

/**
 * Read-only stop check: never writes and never scans the whole collection. Resolves to
 * { status: 'found' | 'notFound' | 'error', stop } so a database error is never mistaken for a
 * stop that does not exist. { atlas: false } skips the Atlas step (used where a guess must not
 * depend on Atlas, e.g. choosing between two agencies).
 */
async function lookupStopCheck(stopCode, stopName, agency, route = null, direction = null, { atlas = true } = {}) {
  try {
    const stop = await _lookupStopCore(stopCode, stopName, agency, route, direction, { crossAgency: false, useAtlas: atlas });
    return stop ? { status: 'found', stop } : { status: 'notFound', stop: null };
  } catch (error) {
    console.error('Error checking stop:', error);
    return { status: 'error', stop: null };
  }
}

function _lookupStopInTopology(stopName, agency, route) {
  const line = _topologyLine(route, agency);
  if (!line || !stopName) return null;

  const lower = TopologyConstraints.normalizeStopLabel(stopName);
  for (const canon of line.stops || []) {
    if (TopologyConstraints.normalizeStopLabel(canon) === lower) {
      return _topologyStop(canon, agency, route, line);
    }
    const variants = (line.directional_stops && line.directional_stops[canon]) || [];
    for (const variant of variants) {
      if (TopologyConstraints.normalizeStopLabel(variant.name) === lower) {
        return _topologyStop(variant.name, agency, route, line, variant.aliases || []);
      }
      if ((variant.aliases || []).some(alias => TopologyConstraints.normalizeStopLabel(alias) === lower)) {
        return _topologyStop(variant.name, agency, route, line, variant.aliases || []);
      }
    }
    const aliases = (line.aliases && line.aliases[canon]) || [];
    if (aliases.some(alias => TopologyConstraints.normalizeStopLabel(alias) === lower)) {
      return _topologyStop(canon, agency, route, line);
    }
  }
  return null;
}

function _topologyLine(route, agency) {
  return TopologyConstraints.getLine(_topology, route, { agency, baseRoute: routeStr => routeStr.toString().trim() });
}

function _topologyStop(canon, agency, route, line, aliases = null) {
  return {
    id: null,
    agency,
    code: '',
    stopCode: '',
    name: canon,
    stopName: canon,
    aliases: aliases || (line.aliases && line.aliases[canon]) || [],
    routes: [route.toString()],
    source: 'topology',
    topologyMatched: true,
  };
}

// Search all stops by name, alias, or code. Scoped to the same city as the
// requesting agency to prevent wrong-city matches (e.g. Toronto Union Station
// matching a Muni trip). When a match is found, auto-expands the agencies array.
async function _findAndExpandStop(term, agency, { byCode = false } = {}) {
  const lowerTerm = term.toLowerCase();
  const tripCity = AGENCY_CITY[agency] || null;

  // Build the set of agencies in the same city. If the trip agency isn't in
  // AGENCY_CITY (unknown city), skip the fallback entirely — safer than guessing.
  if (!tripCity) return null;

  const cityAgencies = new Set(
    Object.entries(AGENCY_CITY)
      .filter(([, city]) => city === tripCity)
      .map(([a]) => agencyKey(a))
  );

  const { records } = await _loadStopsCache();

  for (const { id, data } of records) {

    // Skip stops whose home agency is in a different city
    if (data.agency && !cityAgencies.has(agencyKey(data.agency))) continue;

    const match = byCode
      ? data.code != null && String(data.code) === String(term)
      : data.name?.toLowerCase() === lowerTerm ||
        data.code === term ||
        usableAliases(data.aliases, data.code).some(a => a.toLowerCase() === lowerTerm);

    if (match) {
      if (!data.agencies?.includes(agency)) {
        db.collection('stops').doc(id).update({
          agencies: FieldValue.arrayUnion(agency),
          updatedAt: new Date(),
        }).then(invalidateStopsLibrary)
          .catch(err => console.error('agencies auto-expand failed:', err.message));
      }
      // A copy: the cached record is shared.
      return { id, ...data, stopCode: data.code, stopName: data.name };
    }
  }
  return null;
}

async function getRoutesAtStop(stopCode, agency) {
  if (!stopCode || !agency) return null;
  try {
    // The agency's own label first, then its other known labels.
    const ids = new Set(agencyLabelVariants(agency).map(label => `${label}_${stopCode}`.replace(/[^a-zA-Z0-9_-]/g, '_')));
    for (const docId of ids) {
      const doc = await db.collection('stopRoutes').doc(docId).get();
      if (doc.exists) return doc.data().routes || null;
    }
    return null;
  } catch (err) {
    console.error('Error fetching stopRoutes:', err);
    return null;
  }
}

/**
 * Stops served by a route (RYN-840): library stops of the agency whose `routes` list it (from the
 * shared stops cache, no extra read), stops whose stopRoutes doc lists it (one small query), and
 * the route's topology stations. Shaped like lookupStop results ({ id, stopCode, stopName,
 * aliases, hubId, source }). A branch ("510A") also counts stops listed under its base route.
 * Returns [] on any error, so a failed read only means no suggestion.
 */
async function getRouteStops(agency, route) {
  if (!agency || !route) return [];
  try {
    const routeKey = _normalizeRouteKey(route);
    const baseKey = routeKey.replace(/^(\d+)[a-z]+$/, '$1');
    const servesRoute = routes => (routes || []).some(r => {
      const key = _normalizeRouteKey(r);
      return key === routeKey || key === baseKey;
    });
    const labels = new Set(agencyLabelVariants(agency));
    const inAgency = data => (data.agencies || []).some(label => labels.has(label)) || labels.has(data.agency);
    const toStop = (id, data) => ({
      id, ...data, stopCode: data.code || null, stopName: data.name, aliases: data.aliases || [],
    });

    const { records } = await _loadStopsCache();
    const found = new Map();
    for (const { id, data } of records) {
      if (data?.name && inAgency(data) && servesRoute(data.routes)) found.set(id, toStop(id, data));
    }

    const routeValues = [...new Set([route.toString(), route.toString().toUpperCase(), baseKey])];
    const snap = await db.collection('stopRoutes').where('routes', 'array-contains-any', routeValues).get();
    const prefixes = [...labels].map(label => `${label}_`.replace(/[^a-zA-Z0-9_-]/g, '_'));
    const codes = new Set();
    snap.docs.forEach(doc => {
      if (prefixes.some(prefix => doc.id.startsWith(prefix))) codes.add(String(doc.data().stopCode || doc.id.slice(doc.id.indexOf('_') + 1)));
    });
    if (codes.size > 0) {
      for (const { id, data } of records) {
        if (!found.has(id) && data?.name && data.code && codes.has(String(data.code)) && inAgency(data)) {
          found.set(id, toStop(id, data));
        }
      }
    }

    const line = _topologyLine(route, agency);
    const named = new Set([...found.values()].map(s => stopNameKey(s.stopName)));
    for (const canon of line?.stops || []) {
      if (!named.has(stopNameKey(canon))) found.set(`topology:${canon}`, _topologyStop(canon, agency, route, line));
    }
    return [...found.values()];
  } catch (err) {
    console.error('getRouteStops failed:', err.message);
    return [];
  }
}

/**
 * Find all stops within an agency matching a name or alias (case-insensitive).
 * Returns up to 5 candidates. Used for stop disambiguation before trip start.
 */
async function findMatchingStops(stopName, agency, route = null, direction = null) {
  if (!stopName || !agency) return [];

  const docs = await _agencyStopDocs(agency, stopName);

  const byName = _findStopCandidates(stopName, docs);
  // Corner matches (RYN-926) only when the name finds nothing that could be on the trip's route,
  // and only stops the route serves in the trip's direction, so a prompt never offers a stop the
  // rider couldn't have used.
  const couldServe = c => !Array.isArray(c.routes) || c.routes.length === 0 || _servesRoute(c.routes, route);
  if (byName.length > 0 && (!route || byName.some(couldServe))) return byName.slice(0, 5);
  const corner = _findCornerCandidates(stopName, docs)
    .filter(c => !route || _servesRoute(c.routes, route))
    .filter(c => !direction || !getStopCandidateDirection(c) || _directionMatches(getStopCandidateDirection(c), direction));
  return (corner.length > 0 ? corner : byName).slice(0, 5);
}

module.exports = {
  lookupStop,
  lookupStopCheck,
  findMatchingStops,
  getRoutesAtStop,
  getRouteStops,
  getStopsLibrary,
  invalidateStopsLibrary,
  resetStopsLibraryForTests,
  _lookupStopInTopology,
  _findStopCandidates,
  _findCornerCandidates,
  _preferCandidatesByRouteMode,
};
