/**
 * Pending-question handlers for the SMS dispatcher: replies to a question the
 * previous text asked (verification code, email, agency / stop / route choice,
 * photo follow-ups, start-over confirmation).
 *
 * Built by dispatcher.js with its own db / handler / reply functions (like
 * sms-invite.js), so this file loads nothing that touches Firestore itself.
 * Each handler returns true when the text was answered here, false to let the
 * dispatcher handle it normally.
 */
const text = require('./sms-text');
const { normalizeRoute } = require('./utils');
const {
  resolveKnownAgency, parseAgencyOverride, readEndText, isEndRemark, isRouteToken, labelledStopCode,
} = require('./parsing');
const { isPhoneConfirmed } = require('./phone-confirmation');
const { incompleteTripUpdate, mmsTripOptions, teachStopRoute } = require('./trip-updates');

/** Commands that are allowed to fall through pending-state handlers to normal dispatch. */
const PENDING_PASSTHROUGH = new Set(['STATUS', 'STATS', 'FORGOT', 'INFO', 'COMMANDS', 'HELP', '?']);

/** Texts that are never the name of an agency. */
const OTHER_COMMAND = /^(END|STOP|START|NOTES|REGISTER|SETTINGS|UNLINK|SKIP|CANCEL|UNSTOP)\b/;

/**
 * Whether a reply is a command that skips the open question. Every question lets the
 * PENDING_PASSTHROUGH commands and ASK through; some also let NOTES or REGISTER through.
 */
function passesThrough(upperBody, { notes = false, register = false } = {}) {
  if (PENDING_PASSTHROUGH.has(upperBody) || upperBody.startsWith('ASK ')) return true;
  if (notes && (upperBody === 'NOTES' || upperBody.startsWith('NOTES '))) return true;
  if (register && upperBody.startsWith('REGISTER ')) return true;
  return false;
}

/**
 * The option a numbered reply picks, or null. Lenient (the default) reads a leading
 * number ("2 King" picks 2); strict needs the reply to be digits only.
 */
function numberedChoice(body, options, { strict = false } = {}) {
  const reply = body.trim();
  if (strict && !/^\d+$/.test(reply)) return null;
  const num = parseInt(reply, 10);
  if (isNaN(num) || num < 1 || num > options.length) return null;
  return options[num - 1];
}

/**
 * The listed route a reply names, as { candidate, route }, or null. The reply is
 * trimmed and matched ignoring case. A branch ("510A") that isn't itself listed
 * picks the one listed route named by its base number ("510"); the rider's branch
 * then stays the trip route — handleTripLog already accepts branch routes, and
 * stops are matched to a branch by its base route.
 */
function namedRouteChoice(body, routeCandidates) {
  const reply = String(body || '').trim();
  if (!reply) return null;
  const sameRoute = (route) => String(route).trim().toLowerCase() === reply.toLowerCase();
  const named = (routeCandidates || []).filter(c => c && sameRoute(c.route));
  if (named.length === 1) return { candidate: named[0], route: named[0].route };
  if (named.length > 1) return null;
  const branch = reply.match(/^(\d+)[a-z]+$/i);
  if (!branch) return null;
  const base = (routeCandidates || []).filter(c => c && String(c.route).trim().toLowerCase() === branch[1]);
  if (base.length !== 1) return null;
  return { candidate: base[0], route: normalizeRoute(reply) };
}

function createPendingHandlers({
  handlers,
  db,
  FieldValue,
  sendSmsReply,
  clearPendingState,
  setPendingState,
  getRouteDisplay,
  getStopDisplay,
  logger,
  generateTraceId,
  correctTrip,
  stopLinkFor,
}) {
  /** DISCARD: drop the question (and the trip it was about, when there is one). */
  async function cancelPending(phoneNumber, tripId = null) {
    await clearPendingState(phoneNumber);
    if (tripId) {
      await db.collection('trips').doc(tripId).delete();
    }
    await sendSmsReply(phoneNumber, text.TRIP_CANCELLED);
    return true;
  }

  async function handleConfirmAgencyState(phoneNumber, body, upperBody, state, traceId = null, user = null) {
    const trace = traceId || generateTraceId();
    const logWithAgency = async (agency) => {
      await clearPendingState(phoneNumber);
      await handlers.handleTripLog(
        phoneNumber, user, state.stopInput, state.route, state.direction,
        agency, { ...state.options, agencyExplicit: true }, trace
      );
    };

    if (/^[12]$/.test(body.trim())) {
      if (user) await logWithAgency(state.agencyOptions[parseInt(body.trim(), 10) - 1]);
      return true;
    }

    if (upperBody === 'DISCARD') return cancelPending(phoneNumber);

    if (upperBody === 'SKIP') {
      // SKIP uses the default agency (index 1 in agencyOptions)
      if (user) await logWithAgency(state.agencyOptions[1] || state.agencyOptions[0]);
      return true;
    }

    if (passesThrough(upperBody)) return false;

    await sendSmsReply(phoneNumber, text.AGENCY_CHOICE_REMINDER);
    return true;
  }

  /** "Which agency are you riding?": a new rider's first ride, started once they name one. */
  async function handleAgencyNeededState(phoneNumber, body, upperBody, state, traceId = null, user = null) {
    const trace = traceId || generateTraceId();
    if (upperBody === 'DISCARD') return cancelPending(phoneNumber);
    if (passesThrough(upperBody)) return false;

    await clearPendingState(phoneNumber);
    // A command, or a ride texted again (it has a number or its own lines), is handled normally.
    if (/[\d\n]/.test(body.trim()) || OTHER_COMMAND.test(upperBody.trim())) return false;
    const agency = resolveKnownAgency(body) || parseAgencyOverride(body).agency; // "TTC", "the TTC"
    if (agency) {
      if (user) {
        await handlers.handleTripLog(
          phoneNumber, user, state.stopInput, state.route, state.direction,
          agency, { ...state.options, agencyExplicit: true }, trace
        );
      }
      return true;
    }
    await sendSmsReply(phoneNumber, text.AGENCY_NOT_KNOWN, { rideNotSaved: true });
    return true;
  }

  // "2.", " 2 ", "(2)", "#2" -> "2". A character loop, not a trailing `[...]+$` regex, which runs
  // in quadratic time on long whitespace runs (CodeQL js/polynomial-redos).
  function stripChoicePunctuation(body) {
    const s = String(body);
    let start = 0;
    let end = s.length;
    while (end > start && /[\s.)!:,-]/.test(s[end - 1])) end--;
    while (start < end && /[\s(#]/.test(s[start])) start++;
    return s.slice(start, end);
  }

  async function handleConfirmStopState(phoneNumber, body, upperBody, state, traceId = null, user = null) {
    const trace = traceId || generateTraceId();
    // Only a bare number picks a stop: "2 Spadina West" while this question is open is a new
    // trip, not option 2. Stray punctuation or spaces around the digits are fine ("2.", " 2 ").
    const chosen = numberedChoice(stripChoicePunctuation(body), state.stopCandidates, { strict: true });
    if (chosen) {
      if (user) {
        await clearPendingState(phoneNumber);
        if (state.tripId) {
          // Trip already started: link the chosen stop by its code (what the rider typed stays)
          const link = await stopLinkFor(chosen, state);
          if (link) {
            await correctTrip(state.tripId, {
              start: link,
              userId: user.userId,
              reason: `Rider picked ${chosen.stopName} from the stop list`,
              source: 'sms_stop_choice',
            });
          }
          // Run V4/V5 predictions now that the stop is known — fire-and-forget
          if (isPhoneConfirmed(user)) {
            handlers.fillPredictions(
              user, state.tripId, chosen.stopName, state.route, state.direction, state.agency, trace
            ).catch(() => {});
          }
          await sendSmsReply(phoneNumber, text.stopSet(chosen.stopName));
        } else {
          // No trip started yet (active-trip conflict path) — pass stop code so lookupStop resolves unambiguously
          await handlers.handleTripLog(
            phoneNumber, user, chosen.stopCode, state.route, state.direction,
            state.agency, { ...state.options, agencyExplicit: true }, trace
          );
        }
      }
      return true;
    }

    if (upperBody === 'DISCARD') return cancelPending(phoneNumber, state.tripId);

    // SKIP dismisses the stop clarification without touching the trip —
    // DISCARD is too destructive when the rider just doesn't care which
    // physical stop it was.
    if (upperBody === 'SKIP') {
      await clearPendingState(phoneNumber);
      if (state.tripId) {
        await sendSmsReply(phoneNumber, text.STOP_SKIPPED);
      } else if (user) {
        await handlers.handleTripLog(
          phoneNumber, user, state.stopInput, state.route, state.direction,
          state.agency, { ...state.options, skipDisambiguation: true }, trace
        );
      }
      return true;
    }

    // Stop clarification is optional. Another command, another trip, or END/STOP
    // (the trip already exists and the rider may reach their destination before
    // ever picking a start stop) discards the old prompt and is processed normally.
    await clearPendingState(phoneNumber);
    return false;
  }

  /**
   * Route typo question (RYN-42). The trip already started with the texted route; a number
   * sets the route, and anything else leaves the trip as texted and is handled normally.
   * The boarding stop learns the route the trip ends up with (held back by handleTripLog
   * while the question is open, so a typo isn't learned as a route at that stop).
   */
  async function handleConfirmRouteState(phoneNumber, body, upperBody, state, traceId = null, user = null) {
    const chosen = numberedChoice(body, state.routeOptions || [], { strict: true });
    if (chosen) {
      if (user) {
        await clearPendingState(phoneNumber);
        if (chosen !== state.textedRoute && state.tripId) {
          await correctTrip(state.tripId, {
            route: chosen,
            typo: true,
            userId: user.userId,
            reason: `Rider picked route ${chosen} for the texted ${state.textedRoute}`,
            source: 'sms_route_typo',
          });
        }
        teachStopRoute(db, FieldValue, state.stopId, state.stopSource, chosen);
        await sendSmsReply(phoneNumber, text.routeSet(getRouteDisplay(chosen, state.direction)));
      }
      return true;
    }

    if (upperBody === 'DISCARD') return cancelPending(phoneNumber, state.tripId);

    // The question is optional: END, another trip, or any other command keeps the texted
    // route and is processed normally.
    teachStopRoute(db, FieldValue, state.stopId, state.stopSource, state.textedRoute);
    await clearPendingState(phoneNumber);
    return false;
  }

  /**
   * Stop typo question (RYN-840): "Did you mean X? Reply 1 to use it." The trip already started
   * or ended with the typed stop; only a bare "1" switches it (handlers.applyStopSuggestion).
   * Anything else keeps what was typed and is handled normally, like the route question.
   * DISCARD cancels a trip whose start was questioned; after END there is nothing to cancel.
   */
  async function handleConfirmStopTypoState(phoneNumber, body, upperBody, state, traceId = null, user = null) {
    const trace = traceId || generateTraceId();
    if (numberedChoice(stripChoicePunctuation(body), [state.stop], { strict: true })) {
      if (user) {
        await clearPendingState(phoneNumber);
        await handlers.applyStopSuggestion(phoneNumber, user, state, trace);
      }
      return true;
    }

    if (upperBody === 'DISCARD' && state.field === 'start') return cancelPending(phoneNumber, state.tripId);

    await clearPendingState(phoneNumber);
    return false;
  }

  /**
   * "What stop are you at?" for a photo ride. Only a reply that names a stop starts it. Anything else
   * is asked about, and can then be used as typed, so an unlisted stop is never a dead end.
   */
  async function handleMmsStopNeededState(phoneNumber, body, upperBody, state, traceId = null, user = null) {
    const trace = traceId || generateTraceId();
    if (upperBody === 'DISCARD') return cancelPending(phoneNumber);
    if (passesThrough(upperBody, { notes: true })) return false;
    let reply = body.trim();
    if (!user || !reply) return true;

    let { unrecognized, ...ride } = state;
    const choices = unrecognized
      ? [unrecognized.typed, ...(unrecognized.suggestion ? [unrecognized.suggestion.input] : [])]
      : [];
    const chosen = numberedChoice(stripChoicePunctuation(reply), choices, { strict: true });
    // A listed route by itself settles the route, not the stop: ask for the stop again.
    const named = chosen ? null : namedRouteChoice(reply, ride.routeCandidates);
    if (named) {
      const routeCandidates = [{ ...named.candidate, route: named.route }];
      await setPendingState(phoneNumber, { ...ride, type: 'mms_stop_needed', routeCandidates });
      await sendSmsReply(phoneNumber, text.mmsStopNeeded([named.route]), { rideNotSaved: true });
      return true;
    }
    // Ending the last ride, or a ride texted out on its own lines, is not an answer. A place
    // described over several lines is.
    if (!chosen) {
      const lines = reply.split('\n').map(line => line.trim()).filter(Boolean);
      const first = /^start$/i.test(lines[0]) ? lines[1] : lines[0];
      const code = labelledStopCode(reply);
      if (!code && (readEndText(reply) || (lines.length > 1 && isRouteToken(first)))) {
        await clearPendingState(phoneNumber);
        return false;
      }
      reply = code || lines.join(' ');
    } else if (chosen === unrecognized.suggestion?.input) {
      // The suggested stop belongs to the agency it was found at.
      const { agency } = unrecognized.suggestion;
      if (agency) ride = { ...ride, routeCandidates: ride.routeCandidates.map(c => ({ ...c, agency, agencyExplicit: true })) };
    }

    await clearPendingState(phoneNumber);
    const stopInput = chosen || reply;
    // "stop is closed" is never a stop, even for a new rider, whose stops can't be checked.
    if (!chosen && (isEndRemark(reply) || !(await handlers.namesStop(user.userId, stopInput, ride.routeCandidates, ride.direction)))) {
      await handlers.askAboutStop(phoneNumber, user.userId, stopInput, ride);
      return true;
    }
    const chosenRoute = ride.routeCandidates.length === 1
      ? ride.routeCandidates[0]
      : await handlers.scheduledRoute(stopInput, ride.routeCandidates, ride.receivedAt);
    if (chosenRoute) {
      await handlers.handleTripLog(
        phoneNumber, user, stopInput, chosenRoute.route, ride.direction || null, chosenRoute.agency,
        { ...mmsTripOptions(ride.receivedAt), ...(chosenRoute.agencyExplicit ? { agencyExplicit: true } : {}) }, trace
      );
    } else {
      await setPendingState(phoneNumber, { ...ride, type: 'confirm_mms_route', stopInput });
      await sendSmsReply(phoneNumber, text.mmsWhichRoute(ride.routeCandidates.map(r => r.route)), { rideNotSaved: true });
    }
    return true;
  }

  async function handleConfirmMmsRouteState(phoneNumber, body, upperBody, state, traceId = null, user = null) {
    const trace = traceId || generateTraceId();
    const routeCandidates = state.routeCandidates || [];
    // A bare list position wins, then a route name ("2A" is a route, not position 2),
    // then a leading position ("2 King").
    const byPosition = numberedChoice(body, routeCandidates, { strict: true });
    const byName = byPosition ? null : namedRouteChoice(body, routeCandidates);
    const chosen = byPosition || byName?.candidate || numberedChoice(body, routeCandidates);
    if (chosen) {
      if (user) {
        await clearPendingState(phoneNumber);
        await handlers.handleTripLog(
          phoneNumber, user, state.stopInput, byName ? byName.route : chosen.route, state.direction || null,
          chosen.agency || state.defaultAgency,
          { ...mmsTripOptions(state.receivedAt), ...(chosen.agencyExplicit ? { agencyExplicit: true } : {}) },
          trace
        );
      }
      return true;
    }

    if (upperBody === 'DISCARD') return cancelPending(phoneNumber);

    if (passesThrough(upperBody, { notes: true })) return false;

    await sendSmsReply(phoneNumber, text.mmsRouteReminder(routeCandidates.length));
    return true;
  }

  async function handleConfirmStartState(phoneNumber, body, upperBody, state, traceId = null, user = null) {
    const trace = traceId || generateTraceId();
    if (upperBody === 'START') {
      if (user) await handlers.handleConfirmStart(phoneNumber, user, state, trace);
      return true;
    }

    // END [stop]: where they got off the old ride. It gets that stop, and the new ride starts.
    const ended = readEndText(body);
    if (ended?.stop) {
      if (user) await handlers.handleConfirmStart(phoneNumber, user, state, trace, ended);
      return true;
    }

    const active = state.activeTrip;
    const activeDisplays = () => [
      getRouteDisplay(active.route, active.direction),
      getStopDisplay(active.startStopCode, active.startStopName, active.startStop),
    ];

    if (upperBody === 'DISCARD') {
      // Cancel the new trip attempt — old trip stays active
      const [routeDisplay, stopDisplay] = activeDisplays();
      await clearPendingState(phoneNumber);
      await sendSmsReply(phoneNumber, text.newTripCancelled(routeDisplay, stopDisplay));
      return true;
    }

    if (upperBody === 'FORGOT') {
      // Mark old trip incomplete and cancel the new trip attempt
      await db.collection('trips').doc(active.id).update(incompleteTripUpdate(active));
      const [routeDisplay, stopDisplay] = activeDisplays();
      await clearPendingState(phoneNumber);
      await sendSmsReply(phoneNumber, text.activeSavedNewCancelled(routeDisplay, stopDisplay));
      return true;
    }

    // STATUS/STATS/ASK/INFO fall through so their normal handlers can respond.
    if (passesThrough(upperBody)) return false;

    // Anything else (e.g. "1", another trip attempt) gets a reminder instead of
    // falling through to the how-to-log reply.
    const newTripDisplay = getRouteDisplay(state.newTrip?.route, state.newTrip?.direction);
    await sendSmsReply(phoneNumber, text.confirmStartReminder(newTripDisplay));
    return true;
  }

  async function handlePendingState(phoneNumber, body, upperBody, state, traceId = null, { locked = false, user = null } = {}) {
    const trace = traceId || generateTraceId();

    if (state.type === 'awaiting_verification' && /^\d{4,6}$/.test(body)) {
      await handlers.handleVerificationCode(phoneNumber, body, trace);
      return true;
    }

    if (state.type === 'awaiting_email') {
      // Let HELP/STATUS/etc. and an explicit "REGISTER [email]" retry fall through to their
      // normal handlers instead of being swallowed as a (malformed) email attempt — this is
      // the only pending state that used to lack this bypass.
      if (passesThrough(upperBody, { register: true })) return false;
      await handlers.handleRegister(phoneNumber, body.trim(), trace);
      return true;
    }

    const stateHandlers = {
      agency_needed: () => handleAgencyNeededState(phoneNumber, body, upperBody, state, trace, user),
      confirm_agency: () => handleConfirmAgencyState(phoneNumber, body, upperBody, state, trace, user),
      confirm_stop: () => handleConfirmStopState(phoneNumber, body, upperBody, state, trace, user),
      confirm_route: () => handleConfirmRouteState(phoneNumber, body, upperBody, state, trace, user),
      confirm_stop_typo: () => handleConfirmStopTypoState(phoneNumber, body, upperBody, state, trace, user),
      mms_stop_needed: () => handleMmsStopNeededState(phoneNumber, body, upperBody, state, trace, user),
      confirm_mms_route: () => handleConfirmMmsRouteState(phoneNumber, body, upperBody, state, trace, user),
      confirm_start: () => handleConfirmStartState(phoneNumber, body, upperBody, state, trace, user),
    };

    if (stateHandlers[state.type]) {
      // An unconfirmed number may only answer a trip prompt with a choice. DISCARD,
      // FORGOT, START (which would end the owner's trip) and the rest are left to
      // the main gate, and a prompt about the owner's active trip is never honoured.
      if (locked && (state.type === 'confirm_start' || !/^(\d+|SKIP)$/.test(upperBody.trim()))) return false;
      return stateHandlers[state.type]();
    }

    logger.warn('handlePendingState: unknown state type, falling through', { type: state.type, traceId: trace }, trace);
    return false;
  }

  return { handlePendingState };
}

module.exports = {
  createPendingHandlers,
};
