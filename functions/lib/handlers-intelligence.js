/**
 * MMS + prediction fill handlers.
 */
const {
  sendSmsReply,
} = require('./twilio');
const {
  setPendingState,
  getRouteRides,
  getLastTripAgency,
  getUserProfile,
  getRecentCompletedTrips,
  getStopsLibrary,
  lookupStopCheck,
  findMatchingStops,
  isExperimentalIntelligenceEnabled,
  db,
} = require('./db');
const { getConfiguredPrimaryAgency } = require('./primary-agency');
const { NetworkEngine } = require('./network.js');
const { ML_ENDSTOP_LIVE } = require('./constants');
// The model store only loads when V4/V5 run live (ML_ENDSTOP_LIVE, constants.js).
const ModelStore = ML_ENDSTOP_LIVE ? require('./model-store') : null;
const {
  parseStopSignImage,
} = require('./gemini');
const logger = require('./logger');
const text = require('./sms-text');
const { mmsTripOptions } = require('./trip-updates');
const { guessMlEndStops } = require('./trip-predictions');
const { handleTripLog } = require('./handlers-trip');
const schedule = require('./schedule');
const {
  parseStopInput,
  resolveKnownAgency,
  parseMultiLineTripFormat,
  parseSingleLineTripFormat,
  parseCasualTripFormat,
  isRouteToken,
  labelledStopCode,
  looseDirection,
} = require('./parsing');
const { parseWithClaude } = require('./claude');
const { findStopSuggestion } = require('./stop-suggestion');
const { relatedRoute } = require('./agency-fit');
const { canonicalAgency, sameAgency } = require('./agency-aliases');
const { normalizeAgency, normalizeRoute, normalizeDirection, isValidRoute, stopNameKey } = require('./utils');
const { isModelReady } = require('./intelligence-eligibility');

/**
 * Run V4/V5 end-stop predictions for a trip that was created during stop disambiguation
 * (predictions are null at create time because the stop wasn't known yet). Only while
 * ML_ENDSTOP_LIVE is on.
 * Fire-and-forget — errors are logged but never surface to the user.
 */
async function fillPredictions(user, tripId, stopName, route, direction, agency, traceId = null) {
  // V4/V5 are graded weekly instead of live while ML_ENDSTOP_LIVE is off: nothing to fill.
  if (!ML_ENDSTOP_LIVE) return;
  try {
    const profile = await getUserProfile(user.userId);
    if (!(await isExperimentalIntelligenceEnabled(user.email))) return;
    const defaultAgency = getConfiguredPrimaryAgency(profile);

    const [history, stopsLibrary, networkGraph] = await Promise.all([
      getRecentCompletedTrips(user.userId, 200),
      getStopsLibrary(),
      NetworkEngine.load(db, user.userId, agency, route),
    ]);

    // Models are private and only trained on allowlisted users; everyone else gets rule-based predictions.
    const mlModels = ModelStore.isUserAllowed(user.userId) ? await ModelStore.ensure() : null;
    const { endStopV4Meta, endStopV5Meta } = mlModels || {};
    const now = new Date();
    if (!isModelReady(history, agency, endStopV4Meta, endStopV5Meta)) return;
    const lastTrip = history.length > 0 ? history[0] : null;
    const lastEndStopName = lastTrip?.endStopName || null;
    const lastRoute = lastTrip?.route || null;
    const minutesSinceLastTrip = lastTrip?.startTime?.toDate
      ? Math.max(0, Math.round((now.getTime() - lastTrip.startTime.toDate().getTime()) / 60000))
      : null;
    const endStopContext = {
      route,
      startStopName: stopName,
      direction,
      time: now,
      lastEndStopName,
      lastRoute,
      minutesSinceLastTrip,
      agency,
      primaryAgency: defaultAgency,
      stopsLibrary,
      networkGraph,
    };

    const { v4, v5 } = await guessMlEndStops(endStopContext);

    const update = {};
    if (v4) update.endStopPredictionV4 = v4;
    if (v5) update.endStopPredictionV5 = v5;

    if (Object.keys(update).length > 0) {
      await db.collection('trips').doc(tripId).update(update);
    }
  } catch (err) {
    console.error('fillPredictions failed', err.message);
  }
}

const CAPTION_DIRECTIONS = new Set([
  'Northbound', 'Southbound', 'Eastbound', 'Westbound', 'Clockwise', 'Counterclockwise', 'Inbound', 'Outbound',
]);
// A sentence's first word or line can look like a route to the structured parsers.
const captionRoute = route => (isRouteToken(route) && isValidRoute(route) ? normalizeRoute(route) : null);

/**
 * What a photo's caption says about the ride, or null: { route, direction, stop, agency, typed }.
 * typed: the caption is in the texted trip format, so its stop is taken as written.
 */
async function readCaption(caption, traceId = null) {
  const body = String(caption || '').trim();
  if (!body || /^end\b/i.test(body)) return null;
  const code = labelledStopCode(body);
  if (code) return { route: null, direction: null, stop: code, typed: true };
  const bare = body.match(/^(?:route\s+)?(\d{1,3}[a-z]?)(?:\s+([a-z]+))?$/i);
  if (bare && (!bare[2] || looseDirection(bare[2]))) {
    return { route: normalizeRoute(bare[1]), direction: bare[2] ? looseDirection(bare[2]) : null, stop: null };
  }
  const trip = parseMultiLineTripFormat(body, null) || parseSingleLineTripFormat(body, null) || parseCasualTripFormat(body, null);
  if (trip && captionRoute(trip.route)) {
    return { route: captionRoute(trip.route), direction: trip.direction, stop: trip.stop, agency: trip.agency, typed: true };
  }
  try {
    const ai = await parseWithClaude(body, traceId);
    // A question, or a text about getting off or dropping a ride, says nothing about where this one starts.
    if (!ai || ['QUERY', 'END_TRIP', 'DISCARD_TRIP', 'INCOMPLETE_TRIP'].includes(ai.intent)) return null;
    const direction = normalizeDirection(ai.direction);
    return {
      route: captionRoute(ai.route),
      direction: CAPTION_DIRECTIONS.has(direction) ? direction : null,
      stop: ai.stop_id || ai.stop_name || null,
      agency: ai.agency ? normalizeAgency(ai.agency) : null,
    };
  } catch (err) {
    console.warn('Caption parsing failed:', err.message);
    return null;
  }
}

/** The rider's past rides of any of the routes. A failed read is no history. */
async function photoRouteRides(userId, routeCandidates) {
  const lists = await Promise.all(routeCandidates.map(async ({ route }) => {
    const rides = await getRouteRides(userId, route).catch(() => []);
    return rides.filter(ride => relatedRoute(ride.route, route));
  }));
  return lists.flat();
}

/**
 * The agencies a photo ride's stop may belong to: the one named, or else the candidates', the last
 * ride's and those these routes were ridden on.
 */
async function photoStopAgencies(userId, routeCandidates, rides) {
  const candidates = routeCandidates.map(c => c.agency);
  const others = routeCandidates.some(c => c.agencyExplicit)
    ? []
    : [...rides.map(ride => ride.agency), await getLastTripAgency(userId).catch(() => null)];
  return [...new Set([...candidates, ...others].filter(Boolean).map(canonicalAgency))].slice(0, 6);
}

/**
 * Whether a text names a stop: a stop code (a one or two digit one only if it is known, since those
 * are mostly route or list numbers), a stop the library knows, or one this rider has boarded these
 * routes at before. A failed read is not proof that it doesn't.
 */
async function namesStop(userId, stopText, routeCandidates, direction) {
  const { stopCode, stopName } = parseStopInput(stopText);
  if (stopCode && stopCode.length > 2) return true;
  if (!stopCode && !stopName) return false;
  const route = routeCandidates.length === 1 ? routeCandidates[0].route : null;
  try {
    const rides = await photoRouteRides(userId, routeCandidates);
    const agencies = await photoStopAgencies(userId, routeCandidates, rides);
    if (!agencies.length) return true;
    for (const agency of agencies) {
      if (stopName && (await findMatchingStops(stopName, agency, route, direction)).length) return true;
      const check = await lookupStopCheck(stopCode, stopName, agency, route, direction);
      if (check.status !== 'notFound') return true;
    }
    if (!stopName) return false;
    // One unmatched ride under that text could itself be a mistake; a matched one or two are not.
    const key = stopNameKey(stopName);
    const boarded = rides.filter(ride => stopNameKey(ride.startStopName || '') === key);
    return boarded.length > 1 || boarded.some(ride => ride.stop_matched);
  } catch (err) {
    console.warn('Stop check failed:', err.message);
    return true;
  }
}

/** A stop on the route close to the unrecognized text, when there is one candidate route to check. */
async function closeStop(userId, stopText, routeCandidates) {
  if (routeCandidates.length !== 1) return null;
  const { stopName } = parseStopInput(stopText);
  const [{ route }] = routeCandidates;
  const rides = await photoRouteRides(userId, routeCandidates);
  for (const agency of await photoStopAgencies(userId, routeCandidates, rides)) {
    const found = await findStopSuggestion({ typed: stopName, agency, route, userId });
    if (found) return { name: found.stopName, input: found.stopCode || found.stopName, agency };
  }
  return null;
}

/** Keeps the photo ride open and asks about a reply or caption that doesn't look like a stop. */
async function askAboutStop(phoneNumber, userId, typed, state) {
  const suggestion = await closeStop(userId, typed, state.routeCandidates);
  await setPendingState(phoneNumber, { ...state, type: 'mms_stop_needed', unrecognized: { typed, suggestion } });
  await sendSmsReply(phoneNumber, text.mmsStopNotRecognized(typed, suggestion?.name), { rideNotSaved: true });
}

/** A photo ride whose stop is known: start it, or ask which of the routes it is. */
async function startPhotoRide(phoneNumber, user, stopInput, state, traceId = null) {
  const { routeCandidates, direction = null, receivedAt } = state;
  const chosen = routeCandidates.length === 1
    ? routeCandidates[0]
    : await scheduledRoute(stopInput, routeCandidates, receivedAt);
  if (chosen) {
    await handleTripLog(
      phoneNumber, user, stopInput, chosen.route, direction, chosen.agency,
      { ...mmsTripOptions(receivedAt), ...(chosen.agencyExplicit ? { agencyExplicit: true } : {}) },
      traceId,
    );
    return true;
  }
  return false;
}

/**
 * The one photo route scheduled at the stop at that time, or null to ask the rider: several are
 * running or could be, or it can't be told for any one of them. A stop name may match several stops (one per
 * direction), so a route is only ruled out when none of them has it then.
 */
async function scheduledRoute(stopInput, candidates, atMs) {
  try {
    const agency = candidates[0]?.agency;
    if (!agency || candidates.some(c => !sameAgency(c.agency, agency))) return null;
    const { stopCode, stopName } = parseStopInput(stopInput);
    const codes = stopCode
      ? [stopCode]
      : (await findMatchingStops(stopName, agency)).map(stop => stop.stopCode);
    if (codes.length === 0 || codes.some(code => !code)) return null;
    const services = await Promise.all(codes.map(code => schedule.loadStopService(agency, code)));
    if (services.some(service => !service)) return null;

    const running = [];
    for (const candidate of candidates) {
      const states = services.map(service => schedule.routeRunning(service, candidate.route, atMs, agency));
      if (states.includes('running')) running.push(candidate);
      else if (states.includes('maybe') || !states.includes('not_running')) return null;
    }
    return running.length === 1 ? running[0] : null;
  } catch (err) {
    console.warn('Scheduled route check failed:', err.message);
    return null;
  }
}

/**
 * The photo's parsed stop sign, or the text to send when it can't be had.
 */
async function readPhoto(mediaUrl, traceId) {
  // Validate and fetch in a single block so the allowlist check directly guards fetch().
  // CodeQL requires the guard and the sink to be in the same try block to resolve js/request-forgery.
  let imageBase64, mimeType;
  try {
    const parsedUrl = new URL(mediaUrl);
    const TRUSTED_TWILIO_HOSTS = ['api.twilio.com', 'media.twiliocdn.com', 'mms.twilio.com', 'mms.twiliocdn.com'];
    const isTwilioHost = TRUSTED_TWILIO_HOSTS.includes(parsedUrl.hostname);

    if (parsedUrl.protocol !== 'https:' || !isTwilioHost) {
      console.warn(`Rejected untrusted MMS media URL: ${parsedUrl.hostname}`);
      return { error: text.PHOTO_LOAD_FAILED };
    }

    // Re-construct the URL to ensure no bypass via components (js/request-forgery)
    const targetUrl = `https://${parsedUrl.hostname}${parsedUrl.pathname}${parsedUrl.search}`;
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const response = await fetch(targetUrl, {
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${accountSid}:${authToken}`).toString('base64'),
      },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    mimeType = response.headers.get('content-type') || 'image/jpeg';
    const buffer = await response.arrayBuffer();
    imageBase64 = Buffer.from(buffer).toString('base64');
  } catch (err) {
    console.error('MMS image fetch failed', err.message);
    return { error: text.PHOTO_LOAD_FAILED };
  }

  // Parse the stop sign with Gemini Vision
  try {
    return { sign: await parseStopSignImage(imageBase64, mimeType, traceId) };
  } catch (err) {
    console.error('MMS vision parsing failed', err.message);
    return { error: text.STOP_SIGN_UNREADABLE };
  }
}

/**
 * Handle an incoming MMS photo message — read the caption and the stop sign, and start a trip.
 * What the caption says comes before what the photo shows.
 * receivedAt is captured at the top of dispatch() so startTime reflects when
 * the photo was sent, not when AI processing finishes.
 */
async function handleMmsTrip(phoneNumber, user, mediaUrl, receivedAt, traceId = null, caption = '') {
  const [{ sign, error }, said] = await Promise.all([readPhoto(mediaUrl, traceId), readCaption(caption, traceId)]);
  const signRoutes = sign?.routes || [];
  if (!signRoutes.length && !said?.route) {
    await sendSmsReply(phoneNumber, error || text.NO_STOP_IN_PHOTO, { rideNotSaved: true });
    return;
  }

  const userProfile = await getUserProfile(user.userId);
  const defaultAgency = getConfiguredPrimaryAgency(userProfile);
  // An agency the caption names, or another one the sign names, is not overridden by the rider's usual
  // one. The usual one read off a sign may be the reader's guess, so it is still checked.
  const namesAnother = agency => !!resolveKnownAgency(agency) && canonicalAgency(normalizeAgency(agency)) !== canonicalAgency(defaultAgency);
  const candidate = (route, signAgency) => {
    const named = said?.agency || signAgency;
    return {
      route,
      agency: named ? normalizeAgency(named) : defaultAgency,
      ...(said?.agency || namesAnother(signAgency) ? { agencyExplicit: true } : {}),
    };
  };
  const routeCandidates = said?.route
    ? [candidate(said.route, signRoutes.find(r => relatedRoute(r.route, said.route))?.agency || signRoutes[0]?.agency)]
    : signRoutes.map(r => candidate(r.route, r.agency));
  const direction = said?.direction || null;
  const state = { routeCandidates, direction, defaultAgency, receivedAt };

  const signStop = sign?.stopCode || sign?.stopName || null;
  let stopInput = signStop;
  if (said?.stop) {
    const [{ agency }] = routeCandidates;
    // The sign's code is the exact stop when the caption's words match it too.
    const sameAsSign = !!sign?.stopCode && !!parseStopInput(said.stop).stopName &&
      (await findMatchingStops(parseStopInput(said.stop).stopName, agency).catch(() => []))
        .some(stop => stop.stopCode === sign.stopCode);
    if (!sameAsSign) {
      if (said.typed || (await namesStop(user.userId, said.stop, routeCandidates, direction))) stopInput = said.stop;
      // Words that match no stop don't outrank a code on the sign; a name on the sign is no surer.
      else if (!sign?.stopCode) {
        await askAboutStop(phoneNumber, user.userId, said.stop, state);
        return;
      }
    }
  }

  // Routes found but no stop — ask for just the stop and pre-save routes
  if (!stopInput) {
    await setPendingState(phoneNumber, { type: 'mms_stop_needed', ...state });
    await sendSmsReply(phoneNumber, text.mmsStopNeeded(routeCandidates.map(r => r.route)), { rideNotSaved: true });
    return;
  }

  // Multiple routes at this stop — take the only one scheduled now, else ask user to pick
  if (await startPhotoRide(phoneNumber, user, stopInput, state, traceId)) return;

  // A photo of a stop sign often gives only the code; name the stop the way the
  // "Started ..." reply will (read-only lookup, falls back to what was read).
  let stopLabel = stopInput === signStop ? sign.stopName || stopInput : stopInput;
  const { stopCode } = parseStopInput(stopInput);
  if (stopLabel === stopCode) {
    const check = await lookupStopCheck(stopCode, null, routeCandidates[0].agency, routeCandidates[0].route);
    if (check.stop?.stopName) stopLabel = check.stop.stopName;
  }

  await setPendingState(phoneNumber, { type: 'confirm_mms_route', stopInput, ...state });
  await sendSmsReply(phoneNumber, text.mmsMultipleRoutes(stopLabel, routeCandidates.map(r => r.route)), { rideNotSaved: true });
}

module.exports = {
  fillPredictions,
  handleMmsTrip,
  scheduledRoute,
  namesStop,
  askAboutStop,
};
