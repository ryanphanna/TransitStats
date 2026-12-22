/**
 * Trip lifecycle handlers.
 */
const {
  sendSmsReply,
} = require('./twilio');
const {
  getActiveTrip,
  setPendingState,
  clearPendingState,
  getUserProfile,
  isEmailAdmin,
  isExperimentalIntelligenceEnabled,
  lookupStop,
  findMatchingStops,
  db,
  createTrip,
  getRecentCompletedTrips,
  getStopsLibrary,
  getRoutesAtStop,
  getRouteStops,
  lookupStopCheck,
  FieldValue,
  Timestamp,
} = require('./db');
const { getConfiguredPrimaryAgency } = require('./primary-agency');
const { PredictionEngineV3 } = require('./predict_v3');
const { NetworkEngine } = require('./network.js');
const { HabitEngine } = require('./habit');
const { isPhoneConfirmed, phoneTag, tripStartedByPhone } = require('./phone-confirmation');
const text = require('./sms-text');
const { incompleteTripUpdate, teachStopRoute, tripDetailFields } = require('./trip-updates');
const logger = require('./logger');
const finalization = require('./finalization');
const { checkMlTasks } = require('./ml-tasks');
const {
  getStopDisplay,
  getRouteDisplay,
  getStopCandidateDirection,
  normalizeDirection,
  normalizeRoute,
  isValidRoute,
  determineReliability,
} = require('./utils');
const {
  lookupAgencyTimezone,
} = require('./claude');
const { parseStopInput } = require('./parsing');

// V3 votes over a longer window (3.5.0): the eval showed the 100-trip window was V3's main
// coverage gap. V4/V5 eligibility keeps its original 100-trip window.
const { PREDICTION_HISTORY_LIMIT } = require('./constants');
const { buildEndStopContext } = require('./endstop-context');
const { suggestRouteCorrection } = require('./route-typo');
const { suggestStopCorrection, countRidesAtStop } = require('./stop-typo');
const { correctTrip, stopLinkFor } = require('./trip-correction');
const { withCanonicalStops } = require('./trip-stop-identity');
const {
  requestEngine,
  replyDefaultAgency,
  getMlReadiness,
  guessMlEndStops,
  getLoggedEndStopConstraint,
  detectLoggedTransfer,
  guessV3EndStops,
  verifyEndStopChoices,
  predictionTripFields,
} = require('./trip-predictions');
const {
  agencySuffix,
  isStopMatched,
  resolveTripAgency,
  maybeHandleStopDisambiguation,
  getPredictionPrompt,
  getShownEndStopPredictions,
  getShownEndStopChoices,
  formatPredictionPrompt,
  getAchievementNote,
} = require('./handlers-utils');

/**
 * Determine if an active trip is likely stale (forgotten).
 * Uses NetworkEngine data to compare elapsed time vs typical travel duration.
 */
async function determineStaleness(db, userId, activeTrip) {
  const elapsedMin = Math.round((Date.now() - activeTrip.startTime.toDate().getTime()) / 60000);

  // If > 6 hours, it's definitely stale (hard cutoff)
  if (elapsedMin > 360) return { stale: true, reason: 'hard_cutoff', elapsedMin };

  // Try route-aware staleness
  try {
    const graph = await NetworkEngine.load(db, userId, activeTrip.agency, activeTrip.route);
    const median = NetworkEngine.getMedianDuration(graph, activeTrip.startStopName, new Date().getHours());

    if (median) {
      // If elapsed time is > 2x the median duration AND at least 45 minutes
      // (guards against very short trips being flagged too early)
      if (elapsedMin > Math.max(median * 2, 45)) {
        return { stale: true, reason: 'route_aware', elapsedMin, median };
      }
    }
  } catch (err) {
    console.error('Staleness check failed', err.message);
  }

  return { stale: false, elapsedMin };
}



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

/** The pending question for a stop typo suggestion; "1" applies it (dispatcher-pending.js). */
function stopTypoState({ tripId, field, typedStop, stop, route, direction, agency }) {
  return {
    type: 'confirm_stop_typo',
    tripId,
    field,
    typedStop,
    stop,
    route: route || null,
    direction: direction || null,
    agency: agency || null,
  };
}

/** The trip-started reply. The trip is saved either way, so a failed send is only logged. */
function replyAfterTripCreated(phoneNumber, body, options) {
  return sendSmsReply(phoneNumber, body, options).catch(err => {
    console.error('sendSmsReply failed after createTrip — trip created but user not notified', err.message);
  });
}

/**
 * Handle trip logging
 */
async function handleTripLog(phoneNumber, user, stopInput, route, direction, agency, options = {}, traceId = null) {
  route = normalizeRoute(route);
  // A number the owner hasn't confirmed may only log trips: no history-based
  // help, and nothing that touches or reveals a trip it didn't start.
  const unconfirmed = !isPhoneConfirmed(user);
  if (unconfirmed) options = { ...options, unconfirmed: true };
  const activeTrip = await getActiveTrip(user.userId);
  if (unconfirmed && activeTrip) {
    await sendSmsReply(phoneNumber, text.LOCKED_TRIP_TEXT, { rideNotSaved: true });
    return;
  }
  let parsedStop = parseStopInput(stopInput);
  if (!parsedStop.stopCode && !parsedStop.stopName) {
    await sendSmsReply(phoneNumber, text.BOARDING_STOP_UNKNOWN, { rideNotSaved: true });
    return;
  }
  let stopDisplay = getStopDisplay(parsedStop.stopCode, parsedStop.stopName);

  const { resolvedAgency, handled } = await resolveTripAgency(
    phoneNumber,
    user.userId,
    parsedStop,
    route,
    direction,
    agency,
    options,
    stopInput,
    stopDisplay
  );
  if (handled) return;
  if (!resolvedAgency) {
    await sendSmsReply(phoneNumber, text.AGENCY_UNKNOWN, { rideNotSaved: true });
    return;
  }

  // "512 St Clair West": a trailing compass word may be part of the stop's name. When the full
  // text is a known stop, it is the stop and no direction was given (#512).
  if (options.nameWithDirection && !parsedStop.stopCode) {
    const full = await lookupStopCheck(null, options.nameWithDirection, resolvedAgency, route, null);
    if (full.status === 'found') {
      stopInput = options.nameWithDirection;
      parsedStop = parseStopInput(stopInput);
      stopDisplay = getStopDisplay(parsedStop.stopCode, parsedStop.stopName);
      direction = null;
    }
  }

  // Ambiguous stop check: if the user gave a name (not a code), see if it matches
  // multiple stops in the resolved agency. If no active trip conflict, start the
  // trip immediately so boarding time is captured, then resolve the stop async.
  const disambiguation = await maybeHandleStopDisambiguation({
    phoneNumber,
    user,
    activeTrip,
    parsedStop,
    route,
    direction,
    resolvedAgency,
    options,
  });
  if (disambiguation.handled) return;

  const stopData = disambiguation.stop !== undefined
    ? disambiguation.stop
    : await lookupStop(parsedStop.stopCode, parsedStop.stopName, resolvedAgency, route, direction);
  const stopMatched = stopData !== null;
  const startStopCode = stopData ? stopData.stopCode : parsedStop.stopCode;
  const startStopName = stopData ? stopData.stopName : parsedStop.stopName;

  // Background: teach this stop which routes serve it, and promote gtfs→verified on first real trip.
  // Held back while the route-typo question is open, so a typo isn't learned as a route here.
  const teachStop = () => teachStopRoute(db, FieldValue, stopData?.id, stopData?.source, route);

  if (activeTrip) {
    teachStop();
    const activeTripRouteDisplay = getRouteDisplay(activeTrip.route, activeTrip.direction);
    const newTripRouteDisplay = getRouteDisplay(route, direction);
    const { stale, elapsedMin } = await determineStaleness(db, user.userId, activeTrip);

    await setPendingState(phoneNumber, {
      type: 'confirm_start',
      activeTrip: {
        id: activeTrip.id,
        route: activeTrip.route,
        direction: activeTrip.direction || null,
        startStopCode: activeTrip.startStopCode || null,
        startStopName: activeTrip.startStopName || null,
        startStop: activeTrip.startStop || null,
        startTime: activeTrip.startTime,
        agency: activeTrip.agency || null,
      },
      newTrip: {
        stopCode: startStopCode,
        stopName: startStopName,
        route,
        direction,
        agency,
        stopMatched,
        ...tripDetailFields(options),
      },
    });

    const activeTripStopDisplay = getStopDisplay(activeTrip.startStopCode, activeTrip.startStopName, activeTrip.startStop);
    const message = text.activeTripConflict(
      stale, activeTripRouteDisplay, activeTripStopDisplay, elapsedMin, newTripRouteDisplay, stopDisplay
    );

    await sendSmsReply(phoneNumber, message, { rideNotSaved: true });
    return;
  }

  // No active trip - generate predictions before creating trip
  let habitPrediction = null;
  const predictions = { endStopConstraintSource: 'none' };
  let isAdmin = false;
  let defaultAgency = null;
  let routeSuggestion = null;
  let startHistory = null;
  // Predictions read the owner's history, so an unconfirmed number skips them.
  if (!unconfirmed) try {
    const [history, stopsLibrary, profile, networkGraph, habits, adminStatus, experimentalIntelligence] = await Promise.all([
      getRecentCompletedTrips(user.userId, PREDICTION_HISTORY_LIMIT),
      getStopsLibrary(),
      getUserProfile(user.userId),
      NetworkEngine.load(db, user.userId, resolvedAgency, route),
      HabitEngine.load(db, user.userId),
      isEmailAdmin(user.email),
      isExperimentalIntelligenceEnabled(user.email),
    ]);
    const engine = requestEngine(stopsLibrary, networkGraph);
    startHistory = history;
    isAdmin = adminStatus;
    defaultAgency = replyDefaultAgency(profile, history, resolvedAgency);
    const { eligibility, mlEndStopReady, mlReady } = await getMlReadiness(
      user, history, resolvedAgency, experimentalIntelligence
    );
    const now = new Date();
    logger.info('Prediction eligibility', {
      agency: resolvedAgency,
      cleanTripCount: eligibility.cleanTripCount,
      endStopEligible: eligibility.endStopEligible,
      endStopArtifactReady: mlEndStopReady,
      traceId,
    }, traceId);
    const habitMatch = HabitEngine.match(habits, startStopName, now, { route, direction, agency: resolvedAgency });
    habitPrediction = habitMatch ? {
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
      agency: resolvedAgency,
      primaryAgency: defaultAgency,
      stopsLibrary,
      networkGraph,
    });
    predictions.endStopConstraintSource = getLoggedEndStopConstraint(
      engine, endStopContext, 'Trip-start', traceId
    ).source;
    predictions.provisionalTransfer = await detectLoggedTransfer('Trip-start', {
      userId: user.userId, route, startStopName, agency: resolvedAgency, stopsLibrary, now, traceId,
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
    const v3 = guessV3EndStops(engine, history, endStopContext, isAdmin);
    predictions.endStopPrediction = v3.prediction;
    predictions.endStopPredictions = v3.predictions;
    // The numbered choices (and the habit's usual stop) must be stops this route serves (#515).
    if (isAdmin) {
      const verified = await verifyEndStopChoices({
        predictions: v3.predictions,
        habitEndStop: habitPrediction?.endStop || null,
        agency: resolvedAgency,
        route,
        constraintSource: predictions.endStopConstraintSource,
      });
      predictions.endStopPredictions = verified.predictions;
      if (habitPrediction) habitPrediction.endStop = verified.habitEndStop;
    }
    // Route typo check (RYN-42): admin-only for now, like end-stop suggestions. GTFS routes
    // at the stop are read only when the rider's history already points at a likely typo.
    if (isAdmin && isValidRoute(route)) {
      const typoArgs = { engine, history, startStopName, agency: resolvedAgency, route, now };
      if (suggestRouteCorrection(typoArgs)) {
        const routesAtStop = startStopCode ? await getRoutesAtStop(startStopCode, resolvedAgency) : null;
        routeSuggestion = suggestRouteCorrection({ ...typoArgs, routesAtStop });
      }
    }
  } catch (err) {
    console.error('Error generating prediction at trip start:', err);
  }
  if (!routeSuggestion) teachStop();

  // Stop typo check (RYN-840): a typed stop name that matched nothing may be autocorrect. The
  // trip starts with what was typed either way; one question at a time, so not alongside the
  // route question. An unconfirmed number gets no history-based help, so no question either.
  // Not when the name did match stops that were ruled out: the suggestion could offer one back.
  const stopSuggestion = (!unconfirmed && !stopMatched && disambiguation.stop !== null
    && !routeSuggestion && parsedStop.stopName)
    ? await findStopSuggestion({
      typed: parsedStop.stopName, agency: resolvedAgency, route, userId: user.userId, history: startHistory, traceId,
    })
    : null;

  let tripId;
  try {
    tripId = await createTrip({
      userId: user.userId,
      route,
      direction: direction || null,
      startStopCode,
      startStopName,
      stop_matched: stopMatched,
      sourcePhone: phoneTag(phoneNumber),
      agency: resolvedAgency,
      ...tripDetailFields(options),
      startTime: options.startTime || null,
      source: options.source || null,
      timing_reliability: options.timing_reliability || null,
      habitPrediction: habitPrediction || null,
      ...predictionTripFields(predictions),
      needs_review: !isValidRoute(route) || null,
      // The route-typo question replaced the end-stop list, so END 1/2/3 must not pick from it.
      ...(routeSuggestion ? { routeTypoQuestion: true } : {}),
      // Likewise for the stop typo question ("Reply 1 to use it").
      ...(stopSuggestion ? { stopTypoQuestion: true } : {}),
    });
  } catch (err) {
    console.error('createTrip failed', err.message, err.stack);
    await sendSmsReply(phoneNumber, text.TRIP_START_FAILED, { rideNotSaved: true });
    return;
  }

  const routeDisplay = getRouteDisplay(route, direction);
  const finalStopDisplay = getStopDisplay(startStopCode, startStopName);

  // Warm agency timezone cache in background — never blocks trip confirmation
  if (resolvedAgency) lookupAgencyTimezone(resolvedAgency, traceId).catch(() => {});

  if (routeSuggestion && tripId) {
    // The trip is already saved with the texted route; the question only offers to change it.
    // It replaces the end-stop list, whose END 1/2/3 numbers would clash with these.
    const routeOptions = [routeSuggestion.route, route];
    await setPendingState(phoneNumber, {
      type: 'confirm_route',
      tripId,
      routeOptions,
      textedRoute: route,
      direction: direction || null,
      agency: resolvedAgency,
      stopId: stopData?.id || null,
      stopSource: stopData?.source || null,
    });
    let typoReply = text.routeTypoPrompt(
      routeDisplay, finalStopDisplay, agencySuffix(resolvedAgency, defaultAgency), routeOptions
    );
    typoReply += await getAchievementNote(user.userId);
    await replyAfterTripCreated(phoneNumber, typoReply);
    return;
  }

  if (stopSuggestion && tripId) {
    // The trip is saved with the typed stop; "1" switches it to the suggested one. The end-stop
    // list is left out (it was guessed from the typed stop, and its END 1 would read like "1").
    await setPendingState(phoneNumber, stopTypoState({
      tripId, field: 'start', typedStop: parsedStop.stopName, stop: stopSuggestion, route, direction, agency: resolvedAgency,
    }));
    let stopTypoReply = text.tripStarted(routeDisplay, finalStopDisplay, agencySuffix(resolvedAgency, defaultAgency)) +
      text.stopTypoQuestion(stopSuggestion.stopName) + getPredictionPrompt(null);
    stopTypoReply += await getAchievementNote(user.userId);
    await replyAfterTripCreated(phoneNumber, stopTypoReply);
    return;
  }

  let replyBody = text.tripStarted(routeDisplay, finalStopDisplay, agencySuffix(resolvedAgency, defaultAgency));
  // End-stop suggestions are admin-only; non-admins always get the plain END/FORGOT prompt.
  // On a habit trip the usual end stop leads the list; END n in handleEndTrip uses the same list.
  // The same list sets the RCS END n buttons (switched off unless config/rcsButtons enables it).
  const shownChoices = isAdmin ? getShownEndStopChoices(predictions.endStopPredictions, habitPrediction) : [];
  replyBody += isAdmin
    ? formatPredictionPrompt(shownChoices)
    : getPredictionPrompt(null);

  // Add achievement note if applicable
  if (!unconfirmed) replyBody += await getAchievementNote(user.userId);

  const startReplyOptions = shownChoices?.length ? { endButtons: shownChoices.length } : undefined;
  await replyAfterTripCreated(phoneNumber, replyBody, startReplyOptions);
}

/**
 * Handle confirmation of start after active trip
 */
async function handleConfirmStart(phoneNumber, user, state, traceId = null) {
  // Starting over would mark the owner's active trip incomplete.
  if (!isPhoneConfirmed(user)) {
    await sendSmsReply(phoneNumber, text.LOCKED_TRIP_TEXT, { rideNotSaved: true });
    return;
  }
  const activeTrip = state.activeTrip;
  const newTrip = state.newTrip;

  const oldTripRouteDisplay = getRouteDisplay(activeTrip.route, activeTrip.direction);

  let confirmDefaultAgency = 'TTC';
  const predictions = { endStopConstraintSource: 'none' };
  let confirmIsAdmin = false;
  let newStopData = null;
  try {
    const [history, stopsLibrary, confirmProfile, confirmNetworkGraph, confirmAdminStatus, experimentalIntelligence] = await Promise.all([
      getRecentCompletedTrips(user.userId, PREDICTION_HISTORY_LIMIT),
      getStopsLibrary(),
      getUserProfile(user.userId),
      NetworkEngine.load(db, user.userId, newTrip.agency, newTrip.route),
      isEmailAdmin(user.email),
      isExperimentalIntelligenceEnabled(user.email),
    ]);
    const engine = requestEngine(stopsLibrary, confirmNetworkGraph);
    confirmIsAdmin = confirmAdminStatus;
    confirmDefaultAgency = replyDefaultAgency(confirmProfile, history, newTrip.agency);
    const { mlReady } = await getMlReadiness(user, history, newTrip.agency, experimentalIntelligence);
    const now = new Date();
    const lastTrip = history.length > 0 ? history[0] : null;
    const lastEndStopName = lastTrip?.endStopName || lastTrip?.endStop || null;

    // Resolve hubId for the new trip
    // A stop left unmatched at the first text stays unmatched.
    newStopData = newTrip.stopMatched
      ? await lookupStop(newTrip.stopCode, newTrip.stopName, newTrip.agency, newTrip.route, newTrip.direction)
      : null;

    const confirmEndStopContext = { route: newTrip.route, startStopName: newTrip.stopName, direction: newTrip.direction, time: now, lastEndStopName, agency: newTrip.agency, stopsLibrary, networkGraph: confirmNetworkGraph || null };
    predictions.endStopConstraintSource = getLoggedEndStopConstraint(
      engine, confirmEndStopContext, 'Confirm-start', traceId
    ).source;
    predictions.provisionalTransfer = await detectLoggedTransfer('Confirm-start', {
      userId: user.userId,
      route: newTrip.route,
      startStopName: newTrip.stopName,
      agency: newTrip.agency,
      stopsLibrary,
      now,
      traceId,
    });
    if (mlReady) {
      const { v4, v5 } = await guessMlEndStops(confirmEndStopContext);
      predictions.endStopPredictionV4 = v4;
      predictions.endStopPredictionV5 = v5;
    }
    const v3 = guessV3EndStops(engine, history, confirmEndStopContext, confirmIsAdmin);
    predictions.endStopPrediction = v3.prediction;
    predictions.endStopPredictions = v3.predictions;
    if (confirmIsAdmin) {
      const verified = await verifyEndStopChoices({
        predictions: v3.predictions,
        agency: newTrip.agency,
        route: newTrip.route,
        constraintSource: predictions.endStopConstraintSource,
      });
      predictions.endStopPredictions = verified.predictions;
    }
  } catch (err) {
    console.error('Error generating prediction at confirm start:', err);
  }

  await db.collection('trips').doc(activeTrip.id).update(incompleteTripUpdate(activeTrip));

  await createTrip({
    sourcePhone: phoneTag(phoneNumber),
    userId: user.userId,
    route: newTrip.route,
    direction: newTrip.direction || null,
    startStopCode: newTrip.stopCode,
    startStopName: newTrip.stopName,
    startHubId: newStopData?.hubId || null,
    stop_matched: newTrip.stopMatched || false,
    agency: newTrip.agency,
    timing_reliability: determineReliability(state.expiresAt),
    ...tripDetailFields(newTrip),
    ...predictionTripFields(predictions),
  });
  await clearPendingState(phoneNumber);

  const newStopDisplay = getStopDisplay(newTrip.stopCode, newTrip.stopName);
  const newRouteDisplay = getRouteDisplay(newTrip.route, normalizeDirection(newTrip.direction));

  let confirmReplyBody = text.startedAfterIncomplete(
    oldTripRouteDisplay, newRouteDisplay, newStopDisplay, agencySuffix(newTrip.agency, confirmDefaultAgency)
  );
  const confirmShown = confirmIsAdmin ? getShownEndStopPredictions(predictions.endStopPredictions) : [];
  confirmReplyBody += formatPredictionPrompt(confirmShown);

  // Add achievement note if applicable
  const achievementNote = await getAchievementNote(user.userId);
  confirmReplyBody += achievementNote;

  await sendSmsReply(phoneNumber, confirmReplyBody,
    confirmShown?.length ? { endButtons: confirmShown.length } : undefined);
}

/**
 * Handle ending a trip
 */
/**
 * Whether the route typed with END fits the open trip: the same route in any case, or the base
 * route of a branch ("END 510" ends a 510A or 510B trip). A branch never ends a different branch
 * or the plain route ("END 510A" does not end a 510B or 510 trip).
 */
function endRouteMatches(activeRoute, typedRoute) {
  const active = String(activeRoute ?? '').trim().toLowerCase();
  const typed = String(typedRoute ?? '').trim().toLowerCase();
  if (!active || !typed) return false;
  if (active === typed) return true;
  return /^\d+$/.test(typed) && PredictionEngineV3._baseRoute(active) === typed;
}

/**
 * True when a stop found by code is known not to be on the active trip's route or is the other
 * direction's platform (#448). A stop with no route information is given the benefit of the doubt.
 */
async function endStopOffTrip(stopData, route, direction, agency) {
  if (!stopData || !route) return false;
  const serves = list => list.some(r => endRouteMatches(route, r) || endRouteMatches(r, route));
  let routes = Array.isArray(stopData.routes) ? stopData.routes : [];
  if (routes.length === 0 && stopData.stopCode && agency) {
    routes = (await getRoutesAtStop(stopData.stopCode, agency).catch(() => null)) || [];
  }
  if (routes.length > 0 && !serves(routes)) return true;
  const stopDirection = getStopCandidateDirection(stopData);
  if (stopDirection && direction) {
    const bare = v => String(v).trim().toLowerCase().replace(/bound$/, '');
    if (bare(stopDirection) !== bare(direction)) return true;
  }
  return false;
}

async function handleEndTrip(phoneNumber, user, endStopInput, routeVerification = null, notes = null, traceId = null) {
  const activeTrip = await getActiveTrip(user.userId);
  const unconfirmed = !isPhoneConfirmed(user);

  // An unconfirmed number can only end a trip it started itself; anything else
  // gets the same neutral reply, so it can't tell whether a trip exists.
  if (unconfirmed && (!activeTrip || !tripStartedByPhone(activeTrip, phoneNumber))) {
    await sendSmsReply(phoneNumber, text.LOCKED_TRIP_TEXT, { rideNotSaved: true });
    return;
  }

  if (!activeTrip) {
    await sendSmsReply(phoneNumber, text.NO_ACTIVE_TRIP_TO_END, { rideNotSaved: true });
    return;
  }

  const routeDisplay = getRouteDisplay(activeTrip.route, activeTrip.direction);

  if (routeVerification && !endRouteMatches(activeTrip.route, routeVerification)) {
    await sendSmsReply(phoneNumber, text.routeMismatch(routeDisplay, routeVerification), { rideNotSaved: true });
    return;
  }

  const [endProfile, endIsAdmin] = await Promise.all([
    getUserProfile(user.userId),
    isEmailAdmin(user.email),
  ]);
  const endDefaultAgency = getConfiguredPrimaryAgency(endProfile) || activeTrip.agency || null;

  // Resolve numbered shortcut (admin only): END 1/2/3 → the stop list shown at boarding.
  // A habit trip listed the usual end stop first; getShownEndStopChoices rebuilds that exact list.
  const bareChoiceNumber = /^[123]$/.test((endStopInput || '').trim());
  let choiceResolved = false;
  if (bareChoiceNumber) {
    const shown = getShownEndStopChoices(activeTrip.endStopPredictions, activeTrip.habitPrediction);
    if (endIsAdmin && shown?.length && !activeTrip.routeTypoQuestion && !activeTrip.stopTypoQuestion) {
      const idx = parseInt(endStopInput.trim(), 10) - 1;
      const predicted = shown[idx];
      if (predicted) { endStopInput = predicted.stop; choiceResolved = true; }
    }
  }
  // A bare 1-3 is a choice number, never a stop code: if no numbered choices were offered for
  // this trip (or the number is not one of them), ask instead of guessing a stop (#448).
  if (bareChoiceNumber && !choiceResolved) {
    await sendSmsReply(phoneNumber, text.endStopNotUnderstood(routeDisplay), { rideNotSaved: true });
    return;
  }

  const parsedEndStop = parseStopInput(endStopInput);
  const endTime = Timestamp.now();
  const startTime = activeTrip.startTime.toDate();
  const duration = Math.round((endTime.toDate().getTime() - startTime.getTime()) / 60000);

  const agency = activeTrip.agency || null;
  const tripRoute = activeTrip.route || null;
  const tripDirection = activeTrip.direction || null;

  // Apply the same route+direction candidate filtering used at boarding — the
  // active trip already has both, so we can almost always auto-select with no prompt.
  let endStopData = null;
  if (!parsedEndStop.stopCode && parsedEndStop.stopName) {
    let endCandidates = await findMatchingStops(parsedEndStop.stopName, agency, tripRoute, tripDirection);
    if (endCandidates.length > 1 && tripRoute) {
      const routeFiltered = endCandidates.filter(c =>
        !c.routes || c.routes.length === 0 ||
        c.routes.some(r => normalizeRoute(r) === normalizeRoute(tripRoute))
      );
      if (routeFiltered.length >= 1) endCandidates = routeFiltered;
    }
    if (endCandidates.length > 1 && tripDirection) {
      const dirFiltered = endCandidates.filter(c =>
        !c.direction || c.direction.toLowerCase() === tripDirection.toLowerCase()
      );
      if (dirFiltered.length >= 1) endCandidates = dirFiltered;
    }
    if (endCandidates.length === 1) {
      endStopData = endCandidates[0];
    }
  }
  if (!endStopData) {
    endStopData = await lookupStop(parsedEndStop.stopCode, parsedEndStop.stopName, agency, tripRoute, tripDirection);
  }

  // A stop typed as a code must be on this route, heading the same way; otherwise keep the trip open.
  if (parsedEndStop.stopCode && endStopData && await endStopOffTrip(endStopData, tripRoute, tripDirection, agency)) {
    await sendSmsReply(phoneNumber, text.endStopNotUnderstood(routeDisplay), { rideNotSaved: true });
    return;
  }

  const endStopCodeFinal = endStopData ? endStopData.stopCode : parsedEndStop.stopCode;
  const endStopNameFinal = endStopData ? endStopData.stopName : parsedEndStop.stopName;
  const endStopDisplay = getStopDisplay(endStopCodeFinal, endStopNameFinal);

  await db.collection('trips').doc(activeTrip.id).update({
    endStopCode: endStopCodeFinal,
    endStopName: endStopNameFinal,
    endHubId: endStopData?.hubId || null,
    endTime: endTime,
    duration: duration,
    notes: notes || null,
    stop_matched: isStopMatched(activeTrip) && (endStopData !== null),
  });

  if (unconfirmed) {
    // Just the facts of the trip this number started: no journey, anomaly or
    // suggestion notes (they draw on the owner's history), no profile updates.
    await sendSmsReply(phoneNumber, text.tripEndedBasic(routeDisplay, endStopDisplay, duration));
    return;
  }

  // Detect previous trip for journey linking (used only for the immediate reply note).
  // The actual linking write happens in the background finalizer.
  // The reply notes compare stops by name: use the canonical boarding stop (a typed stop linked
  // by code reads as the library stop). In memory only.
  const canonicalActive = withCanonicalStops(activeTrip, await Promise.resolve().then(getStopsLibrary).catch(() => null));
  let prevTrip = null;
  try {
    prevTrip = await finalization.detectJourneyLink(canonicalActive);
  } catch (err) {
    console.error('Error detecting journey link for reply note:', err);
  }

  // === Post-end architecture note ===
  // All heavy side effects (grading, network learning, habit rebuild, journey write)
  // now run in the background via the Firestore trigger + runPostEndFinalization.
  // The handler below only computes the minimal data needed for the immediate SMS reply.
  const { journeyNote } = await finalization.computeJourneyLink(activeTrip, prevTrip, startTime);

  const [anomalyNote, nextLegNote, endStopSuggestion] = await Promise.all([
    finalization.detectAnomaly(canonicalActive, endStopNameFinal, duration, agency),
    finalization.getNextLegSuggestion(canonicalActive, endStopNameFinal, agency, journeyNote),
    // Stop typo check (RYN-840): the trip has ended with what was typed; "1" switches it.
    (!endStopData && parsedEndStop.stopName)
      ? findStopSuggestion({ typed: parsedEndStop.stopName, agency, route: tripRoute, userId: user.userId, traceId })
      : null,
  ]);

  if (endStopSuggestion) {
    await setPendingState(phoneNumber, stopTypoState({
      tripId: activeTrip.id, field: 'end', typedStop: parsedEndStop.stopName, stop: endStopSuggestion,
      route: tripRoute, direction: tripDirection, agency,
    }));
  }
  const stopTypoNote = endStopSuggestion ? text.stopTypoQuestion(endStopSuggestion.stopName) : '';

  await sendSmsReply(
    phoneNumber,
    text.tripEnded(
      routeDisplay, endStopDisplay, agencySuffix(agency, endDefaultAgency), duration,
      `${journeyNote}${anomalyNote}${nextLegNote}${stopTypoNote}`
    )
  );

  // Recompute the user's primary agency from recent trips (makes defaultAgency dynamic)
  // and check whether any ML check-in tasks have hit their trip threshold. Awaited so the
  // function isn't shut down mid-write; the reply is already sent, so a failure only logs.
  const followUps = await Promise.allSettled([
    recomputeAndUpdatePrimaryAgency(user.userId),
    checkMlTasks(user.userId),
  ]);
  followUps.forEach((r, i) => {
    if (r.status === 'rejected') {
      console.error(`${i === 0 ? 'recomputeAndUpdatePrimaryAgency' : 'checkMlTasks'} failed:`, r.reason?.message);
    }
  });
}

/**
 * "1" to a stop typo question (RYN-840): link the suggested stop to the trip through correctTrip
 * (trip-correction.js). What the rider typed stays on the trip; the suggestion is linked by its
 * stop code and hub, and stop_matched is recomputed with the read-only stop check.
 *
 * START: the trip is still running; the route is taught to the stop and V4/V5 filled now that
 * the stop is known.
 * END: the trip has already ended, and the background finalization (onTripFinalized) may have
 * graded its predictions and rebuilt habits with the typed stop, so
 * finalization.refreshAfterEndStopCorrection re-grades against the suggested stop and rebuilds
 * the habits.
 */
async function applyStopSuggestion(phoneNumber, user, state, traceId = null) {
  const stop = state?.stop;
  if (!state?.tripId || !stop?.stopName) return;
  const side = state.field === 'start' ? 'start' : 'end';
  const deps = { check: lookupStopCheck, FieldValue };
  const link = await stopLinkFor(stop, { agency: state.agency, route: state.route, direction: state.direction }, lookupStopCheck);
  const result = link
    ? await correctTrip(db, state.tripId, {
      [side]: link,
      typo: true,
      clearFlags: side === 'start' ? ['stopTypoQuestion'] : [],
      userId: user.userId,
      reason: `Rider replied 1 to "Did you mean ${stop.stopName}?"`,
      source: 'sms_stop_typo',
    }, deps)
    : { status: 'rejected', reason: 'no stop code for the suggestion' };
  if (result.status === 'not_found' || result.status === 'wrong_user') {
    await sendSmsReply(phoneNumber, text.CHOICE_EXPIRED);
    return;
  }
  if (result.status === 'rejected') {
    logger.warn('Stop suggestion not linked', { tripId: state.tripId, reason: result.reason, traceId }, traceId);
  }
  const trip = result.before ? { id: state.tripId, ...result.before, ...result.changes } : null;

  if (side === 'start') {
    teachStopRoute(db, FieldValue, stop.id, stop.source, trip?.route ?? state.route);
    if (trip && isPhoneConfirmed(user)) {
      // Required here, not at the top: handlers-intelligence requires this file.
      require('./handlers-intelligence').fillPredictions(
        user, trip.id, stop.stopName, trip.route, trip.direction, trip.agency, traceId
      ).catch(() => {});
    }
    await sendSmsReply(phoneNumber, text.stopSet(stop.stopName));
    return;
  }

  // Grades and habits compare against the stop the rider meant, not the typed text.
  if (trip && result.status === 'updated') {
    await finalization.refreshAfterEndStopCorrection({ ...trip, endStopName: stop.stopName }, user);
  }
  await sendSmsReply(phoneNumber, text.endStopSet(stop.stopName));
}

/**
 * Recomputes a user's primary/default agency from their most recent completed trips
 * and updates the profile if it has changed.
 *
 * This makes defaultAgency dynamic and based on actual recent behavior
 * instead of only manual UI selection.
 */
async function recomputeAndUpdatePrimaryAgency(userId, dbClient = null) {
  if (!userId) return;

  const dbToUse = dbClient || db;
  if (!dbToUse) return;

  try {
    const snapshot = await dbToUse.collection('trips')
      .where('userId', '==', userId)
      .orderBy('endTime', 'desc')
      .limit(100)
      .get();

    if (snapshot.empty) return;

    const completedTrips = [];
    snapshot.forEach(doc => {
      const data = doc.data();
      if (data.endStopName !== null && data.endStopName !== undefined) {
        completedTrips.push(data);
      }
    });

    const recentCompleted = completedTrips.slice(0, 25);
    if (recentCompleted.length === 0) return;

    const agencyCounts = {};
    let mostRecentAgency = null;

    recentCompleted.forEach(data => {
      const ag = data.agency;
      if (!ag) return;
      agencyCounts[ag] = (agencyCounts[ag] || 0) + 1;
      if (!mostRecentAgency) mostRecentAgency = ag;
    });

    // Pick the agency with highest count; tie-break by most recent
    let bestAgency = mostRecentAgency;
    let bestCount = -1;
    for (const [ag, count] of Object.entries(agencyCounts)) {
      if (count > bestCount) {
        bestCount = count;
        bestAgency = ag;
      }
    }

    if (!bestAgency) return;

    // Read current profile
    const profileRef = dbToUse.collection('profiles').doc(userId);
    const profileSnap = await profileRef.get();
    const profile = profileSnap.exists ? profileSnap.data() : {};
    // Always update, whatever mode an old profile says: a stale saved choice must not stick.
    const current = profile.primaryAgency || null;
    if (current !== bestAgency || profile.defaultAgencyMode !== 'automatic') {
      await profileRef.set({ primaryAgency: bestAgency, defaultAgencyMode: 'automatic', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      console.log(`[primary-agency] Updated user ${userId} primaryAgency: ${current || 'none'} → ${bestAgency}`);
    }
  } catch (err) {
    console.error('[primary-agency] Failed to recompute for user', userId, err);
  }
}

module.exports = {
  determineStaleness,
  endRouteMatches,
  handleTripLog,
  handleConfirmStart,
  handleEndTrip,
  applyStopSuggestion,
  recomputeAndUpdatePrimaryAgency,
};
