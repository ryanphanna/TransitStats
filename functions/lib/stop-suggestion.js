/**
 * The stop a rider probably meant when a texted stop matches nothing.
 */
const { getRecentCompletedTrips, getRouteStops } = require('./db');
const logger = require('./logger');
const { PREDICTION_HISTORY_LIMIT } = require('./constants');
const { suggestStopCorrection, countRidesAtStop } = require('./stop-typo');

/**
 * Stop typo check (RYN-840): the closest stop on the trip's route to a texted stop that matched
 * nothing, or null. The rider's history is only read when two stops are spelled about equally
 * close (and only once): the trips already loaded at START, one history read at END.
 * Never throws: a failed check just means no suggestion.
 */
async function findStopSuggestion({ typed, agency, route, userId, history = null, traceId = null }) {
  if (!typed || !agency || !route || /^\d+$/.test(String(typed).trim())) return null;
  try {
    const candidates = await getRouteStops(agency, route);
    if (!candidates || candidates.length === 0) return null;
    let historyPromise = null;
    const historyRides = async (stop) => {
      if (!historyPromise) {
        historyPromise = history
          ? Promise.resolve(history)
          : getRecentCompletedTrips(userId, PREDICTION_HISTORY_LIMIT).catch(() => []);
      }
      return countRidesAtStop(await historyPromise, stop, { route, agency });
    };
    const result = await suggestStopCorrection({ typed, candidates, historyRides });
    if (!result) return null;
    logger.info('Stop typo suggestion', {
      typed, suggested: result.stop.stopName, score: result.score, byHistory: result.byHistory, traceId,
    }, traceId);
    const s = result.stop;
    return {
      stopCode: s.stopCode || null,
      stopName: s.stopName,
      id: s.id || null,
      source: s.source || null,
      hubId: s.hubId || null,
    };
  } catch (err) {
    console.error('Stop typo check failed', err.message);
    return null;
  }
}

module.exports = { findStopSuggestion };
