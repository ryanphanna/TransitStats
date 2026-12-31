/**
 * Shared handler utilities — no exported command handlers.
 */
const {
  sendSmsReply,
} = require('./twilio');
const {
  setPendingState,
  lookupStopCheck,
  findMatchingStops,
  getRoutesAtStop,
  getUserProfile,
  createTrip,
  getLastTripAgency,
  getImportedAgencies,
  getRouteRides,
  getTripCount,
} = require('./db');
const { getConfiguredPrimaryAgency } = require('./primary-agency');
const {
  getStopDisplay,
  getRouteDisplay,
  getStopCandidateDirection,
  collapseEquivalentStopCandidates,
  normalizeRoute,
  isValidRoute,
} = require('./utils');
const { AGENCY_CITY } = require('./constants');
const { phoneTag } = require('./phone-confirmation');
const text = require('./sms-text');
const schedule = require('./schedule');
const { findAtlasStopByCode } = require('./atlas-enrich');
const { checkUsualAgency } = require('./agency-fit');
const { canonicalAgency, sameAgency } = require('./agency-aliases');
const { normalizeStopLabel } = require('./topology-constraints');

/**
 * Returns " via [Agency]" if the trip agency differs from the user's default, otherwise "".
 * @param {string} tripAgency
 * @param {string} defaultAgency
 * @returns {string}
 */
function agencySuffix(tripAgency, defaultAgency) {
  if (!tripAgency || !defaultAgency || sameAgency(tripAgency, defaultAgency)) return '';
  return text.viaAgency(tripAgency);
}

// Returns the city label for an agency to use in disambiguation prompts.
// Falls back to the agency name if both options share the same city (e.g. LA Metro vs LADOT).
function getDisambiguationLabel(agency, otherAgency) {
  const city = AGENCY_CITY[agency];
  const otherCity = AGENCY_CITY[otherAgency];
  if (!city || city === otherCity) return agency;
  return city;
}

async function promptAgencyChoice(
  phoneNumber, stopDisplay, route, direction, stopInput, options, lastAgency, defaultAgency
) {
  await setPendingState(phoneNumber, {
    type: 'confirm_agency',
    route,
    direction,
    stopInput,
    options,
    agencyOptions: [lastAgency, defaultAgency],
  });
  await sendSmsReply(phoneNumber, text.agencyChoicePrompt(stopDisplay, lastAgency, defaultAgency), { rideNotSaved: true });
}

/**
 * No agency in the text, on the profile or from an earlier ride: a new rider's first text. Uses their
 * imported rides (with several agencies, the first one the stop is found at), otherwise asks and keeps the
 * ride until they answer. Returns { resolvedAgency, handled } like resolveTripAgency.
 */
async function firstRideAgency(phoneNumber, userId, parsedStop, route, direction, options, stopInput) {
  const imported = await getImportedAgencies(userId).catch(() => []);
  if (imported.length > 1) {
    for (const agency of imported.slice(0, 4)) {
      const check = await lookupStopCheck(parsedStop.stopCode, parsedStop.stopName, agency, route, direction, { atlas: false });
      if (check.status === 'found') return { resolvedAgency: agency, handled: false };
    }
  }
  if (imported.length) return { resolvedAgency: imported[0], handled: false };
  await setPendingState(phoneNumber, { type: 'agency_needed', route, direction, stopInput, options });
  await sendSmsReply(phoneNumber, text.AGENCY_NEEDED, { rideNotSaved: true });
  return { resolvedAgency: null, handled: true };
}

// Read-only lookups for checkUsualAgency.
const agencyFitLookups = {
  checkCode: async (code, agency, route) => (await lookupStopCheck(code, null, agency, route)).status,
  findByName: (name, agency) => findMatchingStops(name, agency),
  // What the schedule data says is served there. Routes learned onto a library stop from past
  // rides are left out: a ride saved under the wrong agency teaches them too.
  routesAt: async (code, agency) => {
    const [listed, atlas] = await Promise.all([getRoutesAtStop(code, agency), findAtlasStopByCode(agency, code)]);
    if (atlas.status === 'error') return null;
    return [...(listed || []), ...(atlas.stop?.routes || [])];
  },
};

/** checkUsualAgency against live data. A failed read leaves the usual agency. */
async function usualAgencyCheck(userId, parsedStop, route, agency) {
  try {
    const rides = await getRouteRides(userId, route);
    return await checkUsualAgency({ ...parsedStop, route, agency, rides }, agencyFitLookups);
  } catch (err) {
    console.error('Usual agency check failed:', err.message);
    return null;
  }
}

async function resolveTripAgency(
  phoneNumber, userId, parsedStop, route, direction, agency, options, stopInput, stopDisplay
) {
  // An unconfirmed number gets no help from the owner's profile or history.
  const userProfile = options.unconfirmed ? undefined : await getUserProfile(userId);
  const configuredAgency = getConfiguredPrimaryAgency(userProfile);
  let resolvedAgency = agency || configuredAgency;
  if (options.agencyExplicit || options.unconfirmed) return { resolvedAgency, handled: false };

  const fit = resolvedAgency ? await usualAgencyCheck(userId, parsedStop, route, resolvedAgency) : null;
  if (fit?.agency) return { resolvedAgency: fit.agency, handled: false };
  if (fit?.ask) {
    await promptAgencyChoice(phoneNumber, stopDisplay, route, direction, stopInput, options, fit.ask, resolvedAgency);
    return { resolvedAgency, handled: true };
  }

  const lastAgency = await getLastTripAgency(userId);
  if (!lastAgency && !resolvedAgency) return firstRideAgency(phoneNumber, userId, parsedStop, route, direction, options, stopInput);
  if (!lastAgency || sameAgency(lastAgency, resolvedAgency)) return { resolvedAgency, handled: false };

  // Guessing which agency a stop belongs to must never write or depend on Atlas (numeric codes
  // resolve through Atlas almost anywhere): read-only check against the library only.
  const [defaultCheck, lastCheck] = await Promise.all([
    lookupStopCheck(parsedStop.stopCode, parsedStop.stopName, resolvedAgency, route, direction, { atlas: false }),
    lookupStopCheck(parsedStop.stopCode, parsedStop.stopName, lastAgency, route, direction, { atlas: false }),
  ]);
  const stopInDefault = defaultCheck.status === 'found' ? defaultCheck.stop : null;
  const stopInLast = lastCheck.status === 'found' ? lastCheck.stop : null;

  if (stopInDefault && stopInLast) {
    const defaultAgency = configuredAgency || resolvedAgency;
    await promptAgencyChoice(phoneNumber, stopDisplay, route, direction, stopInput, options, lastAgency, defaultAgency);
    return { resolvedAgency, handled: true };
  }

  if (stopInLast) {
    resolvedAgency = lastAgency;
    return { resolvedAgency, handled: false };
  }

  if (stopInDefault) {
    // Stop only exists in the default agency — use it silently, no prompt needed.
    return { resolvedAgency, handled: false };
  }

  // Neither has it — infer last trip's agency (unverified).
  resolvedAgency = lastAgency;
  return { resolvedAgency, handled: false };
}

const OPPOSITE_DIRECTIONS = new Set([
  'north|south', 'south|north', 'east|west', 'west|east',
  'clockwise|counterclockwise', 'counterclockwise|clockwise', 'in|out', 'out|in',
]);
const bareDirection = value => value?.toString().trim().toLowerCase().replace(/bound$/, '') || '';

/** A branch ("510A") is served wherever its base route ("510") is. */
function servesRoute(routes, route) {
  const key = String(normalizeRoute(route)).toLowerCase();
  const base = key.replace(/^(\d+)[a-z]+$/, '$1');
  return (routes || []).some(r => [key, base].includes(String(normalizeRoute(r)).toLowerCase()));
}

/**
 * Drops stops proven to be the wrong way: the stop's own direction is the opposite one, or, when
 * the library has no direction for it, the schedule only ever leaves it the opposite way. Missing
 * data proves nothing.
 */
async function dropOppositeDirection(candidates, route, direction, agency) {
  const wanted = bareDirection(direction);
  if (!wanted) return candidates;
  const wrongWay = await Promise.all(candidates.map(async (candidate) => {
    const own = bareDirection(getStopCandidateDirection(candidate));
    if (own) return OPPOSITE_DIRECTIONS.has(`${wanted}|${own}`);
    if (!route || !candidate.stopCode) return false;
    const service = await schedule.loadStopService(agency, candidate.stopCode);
    return schedule.directionAtStop(service, route, direction) === 'no';
  }));
  return candidates.filter((_, i) => !wrongWay[i]);
}

/**
 * The stops among the name matches that fit the route and direction. Empty means every match is
 * proven incompatible, so none may be picked or offered.
 */
async function narrowStopCandidates(candidates, route, direction, agency = null) {
  // Fold duplicate records of one station first (platforms, punctuation twins), keeping their routes.
  let narrowed = collapseEquivalentStopCandidates(await enrichStopCandidatesWithRoutes(candidates, agency, route), { strict: true, direction });
  if (narrowed.length > 1 && route) {
    // Filter by route — keep stops that serve this route (or have no route data)
    narrowed = narrowed.filter(c => !c.routes || c.routes.length === 0 || servesRoute(c.routes, route));
  }
  const hasRouteEvidence = !route || narrowed.every(candidate => servesRoute(candidate.routes, route));
  if (hasRouteEvidence) narrowed = collapseEquivalentStopCandidates(narrowed, { direction });
  narrowed = await dropOppositeDirection(narrowed, route, direction, agency);
  // Prefer a stop confirmed on both route and direction; a direction match alone doesn't rule out
  // a stop that is only missing data.
  if (narrowed.length > 1 && direction) {
    const confirmed = narrowed.filter(candidate => (
      bareDirection(getStopCandidateDirection(candidate)) === bareDirection(direction) &&
      (!route || servesRoute(candidate.routes, route))
    ));
    if (confirmed.length >= 1) narrowed = confirmed;
  }
  if (narrowed.length > 1 && route) {
    const modePreferred = preferCandidatesByRouteMode(narrowed, route, agency);
    if (modePreferred.length >= 1) narrowed = modePreferred;
  }
  return narrowed;
}

async function enrichStopCandidatesWithRoutes(candidates, agency, route) {
  if (!agency || !Array.isArray(candidates) || candidates.length === 0) return candidates;

  return Promise.all(candidates.map(async (candidate) => {
    const listed = candidate.routes || [];
    // Read stopRoutes too before calling a stop off-route: either list can be the incomplete one.
    if (!candidate.stopCode || (listed.length > 0 && (!route || servesRoute(listed, route)))) return candidate;

    try {
      const routes = await getRoutesAtStop(candidate.stopCode, agency);
      return routes && routes.length > 0 ? { ...candidate, routes: [...listed, ...routes] } : candidate;
    } catch (_) {
      return candidate;
    }
  }));
}

function preferCandidatesByRouteMode(candidates, route, agency) {
  const routeMode = inferRouteMode(route, agency);
  if (routeMode === 'unknown') return candidates;

  const preferred = candidates.filter(candidate => candidateMatchesRouteMode(candidate, routeMode));
  return preferred.length > 0 ? preferred : candidates;
}

// Route numbers say what kind of vehicle only at the TTC (as db/stop-matching.js has it).
function inferRouteMode(route, agency) {
  const routeStr = route?.toString().trim();
  if (!routeStr || canonicalAgency(agency) !== 'TTC') return 'unknown';
  if (/^[1-6]$/.test(routeStr)) return 'rapid';
  if (/^5\d\d/.test(routeStr)) return 'surface';
  if (/^\d+/.test(routeStr)) return 'surface';
  return 'unknown';
}

function candidateMatchesRouteMode(candidate, routeMode) {
  const stopName = candidate?.stopName?.toString() || '';
  const hasDirection = !!getStopCandidateDirection(candidate);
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

function isStopMatched(trip) {
  if (!trip) return false;
  if (trip.stop_matched != null) return !!trip.stop_matched;
  return !!trip.verified;
}

async function maybeHandleStopDisambiguation({
  phoneNumber, user, activeTrip, parsedStop, route, direction, resolvedAgency, options,
}) {
  if (parsedStop.stopCode || !parsedStop.stopName) return { handled: false };

  const matches = await findMatchingStops(parsedStop.stopName, resolvedAgency, route, direction);
  const candidates = await narrowStopCandidates(matches, route, direction, resolvedAgency);
  // `stop` is the boarding stop when this check settles it: a stop, or null to leave it unverified
  // (a plain name lookup could pick one that was just ruled out). Undefined: look it up as usual.
  let stop;
  if (matches.length > 1) stop = candidates.length === 1 ? candidates[0] : null;
  else if (matches.length === 1 && candidates.length === 0) stop = null;
  if (candidates.length <= 1 || options?.skipDisambiguation) return { handled: false, stop };
  const stopDisplay = getStopDisplay(parsedStop.stopCode, parsedStop.stopName);

  if (!activeTrip) {
    let tripId;
    try {
      tripId = await createTrip({
        userId: user.userId,
        route,
        direction: direction || null,
        startStopCode: null,
        startStopName: parsedStop.stopName || null,
        startStop: null,
        stop_matched: false,
        sourcePhone: phoneTag(phoneNumber),
        agency: resolvedAgency,
        sentiment: options.sentiment || null,
        tags: options.tags || [],
        parsed_by: options.parsed_by || 'manual',
        startTime: options.startTime || null,
        source: options.source || null,
        timing_reliability: options.timing_reliability || null,
        endStopPrediction: null,
        endStopPredictions: null,
        endStopPredictionV4: null,
        endStopPredictionV5: null,
        needs_review: !isValidRoute(route) || null,
      });
    } catch (err) {
      console.error('createTrip failed during stop disambiguation', err.message);
      await sendSmsReply(phoneNumber, text.TRIP_START_FAILED, { rideNotSaved: true });
      return { handled: true };
    }
    await setPendingState(phoneNumber, {
      type: 'confirm_stop',
      tripId,
      stopCandidates: candidates.map(candidate => ({
        stopCode: candidate.stopCode || null,
        stopName: candidate.stopName || candidate.name || stopDisplay,
      })),
      route,
      direction: direction || null,
      agency: resolvedAgency,
    });
    const routeDisplay = getRouteDisplay(route, direction);
    const listed = candidates.map(candidate => ({
      name: candidate.stopName || candidate.name,
      code: candidate.stopCode,
    }));
    await sendSmsReply(phoneNumber, text.stopMatchesMultiple(routeDisplay, stopDisplay, listed));
    return { handled: true };
  }

  // An ambiguous stop must never block a new trip or require a follow-up.
  // Keep the active-trip conflict flow intact; handleTripLog will ask whether
  // the existing trip should be completed before starting this one.
  return { handled: false, stop };
}

// Admin SMS lists the top end-stop guesses, at most this many, whatever their confidence.
// Until 2026-12-17 only guesses with confidence >= 60 were shown. A stop's guesses share the
// confidence, so at most one could clear it: replies never offered a second choice and 41%
// offered none. The right stop was offered on 52% of trips; with the top 2 it's 72%
// (ml/evaluations/2026-12-17-v4-vs-live-v3-endstop.md, PLA-662).
const SHOWN_END_STOP_MAX = 2;

/**
 * The stored end-stop guesses an admin is shown, in stored order. END 1/2 resolve
 * against this same list, so the numbers always match the SMS.
 */
function getShownEndStopPredictions(predictions) {
  return (predictions || []).filter(p => p && p.stop).slice(0, SHOWN_END_STOP_MAX);
}

/**
 * The numbered end-stop list an admin sees at boarding. On a habit trip the usual end stop
 * is #1, then the stored guesses that aren't the same stop, max 2 in all. The start reply and
 * END 1/2 both use this, so the numbers can't drift apart.
 */
function getShownEndStopChoices(predictions, habitPrediction) {
  const habitStop = habitPrediction?.endStop;
  if (!habitStop) return getShownEndStopPredictions(predictions);
  const habitKey = normalizeStopLabel(habitStop);
  const others = (predictions || []).filter(p => p && p.stop && normalizeStopLabel(p.stop) !== habitKey);
  return [{ stop: habitStop }, ...others].slice(0, SHOWN_END_STOP_MAX);
}

/**
 * Build a conversational prediction prompt for the user.
 */
function getPredictionPrompt(rawPredictions) {
  return formatPredictionPrompt(getShownEndStopPredictions(rawPredictions));
}

/** Prompt text for an already-filtered list of shown stops (see getShownEndStopChoices). */
function formatPredictionPrompt(predictions) {
  return text.endStopPrompt((predictions || []).map(p => p.stop));
}

/**
 * Checks for transit milestones and returns a celebratory note if reached.
 * @param {string} userId
 * @returns {Promise<string>}
 */
async function getAchievementNote(userId) {
  try {
    const count = await getTripCount(userId);
    return text.achievementNote(count);
  } catch (err) {
    console.error('getAchievementNote failed', err);
    return '';
  }
}

module.exports = {
  agencySuffix,
  getDisambiguationLabel,
  promptAgencyChoice,
  resolveTripAgency,
  narrowStopCandidates,
  isStopMatched,
  maybeHandleStopDisambiguation,
  getPredictionPrompt,
  getShownEndStopPredictions,
  getShownEndStopChoices,
  formatPredictionPrompt,
  SHOWN_END_STOP_MAX,
  getAchievementNote,
};
