/**
 * Everything handleTripLog (handlers-trip.js) works out from the rider's history before it saves a
 * new trip: the usual trip, the end-stop guesses, and whether the route looks like a typo.
 */
const {
  getUserProfile,
  isEmailAdmin,
  isExperimentalIntelligenceEnabled,
  db,
  getRecentCompletedTrips,
  getStopsLibrary,
  getRoutesAtStop,
} = require('./db');
const { NetworkEngine } = require('./network.js');
const { HabitEngine } = require('./habit');
const logger = require('./logger');
const { isValidRoute } = require('./utils');
const { PREDICTION_HISTORY_LIMIT } = require('./constants');
const { buildEndStopContext } = require('./endstop-context');
const { suggestRouteCorrection } = require('./route-typo');
const {
  requestEngine,
  replyDefaultAgency,
  getMlReadiness,
  guessMlEndStops,
  getLoggedEndStopConstraint,
  detectLoggedTransfer,
  guessV3EndStops,
  verifyEndStopChoices,
} = require('./trip-predictions');

/**
 * Never throws. A step that fails ends the work there, and whatever was found before it is still
 * returned and used, so each result goes onto `found` as soon as it is known.
 */
async function gatherTripStartPredictions({
  user, unconfirmed, route, direction, agency, startStopCode, startStopName, traceId,
}) {
  const predictions = { endStopConstraintSource: 'none' };
  const found = {
    habitPrediction: null,
    predictions,
    isAdmin: false,
    defaultAgency: null,
    routeSuggestion: null,
    startHistory: null,
  };
  // Predictions read the owner's history, so an unconfirmed number skips them.
  if (unconfirmed) return found;
  try {
    const [history, stopsLibrary, profile, networkGraph, habits, adminStatus, experimentalIntelligence] = await Promise.all([
      getRecentCompletedTrips(user.userId, PREDICTION_HISTORY_LIMIT),
      getStopsLibrary(),
      getUserProfile(user.userId),
      NetworkEngine.load(db, user.userId, agency, route),
      HabitEngine.load(db, user.userId),
      isEmailAdmin(user.email),
      isExperimentalIntelligenceEnabled(user.email),
    ]);
    const engine = requestEngine(stopsLibrary, networkGraph);
    found.startHistory = history;
    found.isAdmin = adminStatus;
    found.defaultAgency = replyDefaultAgency(profile, history, agency);
    const { eligibility, mlEndStopReady, mlReady } = await getMlReadiness(
      user, history, agency, experimentalIntelligence
    );
    const now = new Date();
    logger.info('Prediction eligibility', {
      agency,
      cleanTripCount: eligibility.cleanTripCount,
      endStopEligible: eligibility.endStopEligible,
      endStopArtifactReady: mlEndStopReady,
      traceId,
    }, traceId);
    const habitMatch = HabitEngine.match(habits, startStopName, now, { route, direction, agency });
    found.habitPrediction = habitMatch ? {
      stop: habitMatch.stop,
      route: habitMatch.route,
      direction: habitMatch.direction,
      endStop: habitMatch.endStop || null,
      confidence: habitMatch.confidence,
      count: habitMatch.count,
      version: `habit_v${HabitEngine.VERSION.split('.')[0]}`,
    } : null;
    // Shared with the weekly V4/V5 grading replay (scripts/weekly-shadow-grade.js), so both build
    // the same inputs.
    const endStopContext = buildEndStopContext({
      route,
      startStopName,
      direction,
      now,
      history,
      agency,
      primaryAgency: found.defaultAgency,
      stopsLibrary,
      networkGraph,
    });
    predictions.endStopConstraintSource = getLoggedEndStopConstraint(
      engine, endStopContext, 'Trip-start', traceId
    ).source;
    predictions.provisionalTransfer = await detectLoggedTransfer('Trip-start', {
      userId: user.userId, route, startStopName, agency, stopsLibrary, now, traceId,
    });

    // V3 end-stop guesses always run and are stored, even when a habit fires, so live
    // predictionStats stay complete and comparable. Only the SMS reply changes.
    // Route guesses are not made: the route arrives in the texted message.
    // V4/V5 only run when ML_ENDSTOP_LIVE is on, after the clean-history and artifact coverage checks.
    if (mlReady) {
      const { v4, v5 } = await guessMlEndStops(endStopContext);
      predictions.endStopPredictionV4 = v4;
      predictions.endStopPredictionV5 = v5;
    }
    const v3 = guessV3EndStops(engine, history, endStopContext, found.isAdmin);
    predictions.endStopPrediction = v3.prediction;
    predictions.endStopPredictions = v3.predictions;
    // The numbered choices (and the habit's usual stop) must be stops this route serves (#515).
    if (found.isAdmin) {
      const verified = await verifyEndStopChoices({
        predictions: v3.predictions,
        habitEndStop: found.habitPrediction?.endStop || null,
        agency,
        route,
        constraintSource: predictions.endStopConstraintSource,
      });
      predictions.endStopPredictions = verified.predictions;
      if (found.habitPrediction) found.habitPrediction.endStop = verified.habitEndStop;
    }
    // Route typo check (RYN-42): admin-only for now, like end-stop suggestions. GTFS routes
    // at the stop are read only when the rider's history already points at a likely typo.
    if (found.isAdmin && isValidRoute(route)) {
      const typoArgs = { engine, history, startStopName, agency, route, now };
      if (suggestRouteCorrection(typoArgs)) {
        const routesAtStop = startStopCode ? await getRoutesAtStop(startStopCode, agency) : null;
        found.routeSuggestion = suggestRouteCorrection({ ...typoArgs, routesAtStop });
      }
    }
  } catch (err) {
    console.error('Error generating prediction at trip start:', err);
  }
  return found;
}

module.exports = { gatherTripStartPredictions };
