/**
 * MMS + prediction fill handlers.
 */
const {
  sendSmsReply,
} = require('./twilio');
const {
  setPendingState,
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
const { parseStopInput, resolveKnownAgency } = require('./parsing');
const { normalizeAgency } = require('./utils');
const { canonicalAgency } = require('./agency-aliases');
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

/**
 * The one photo route scheduled at the stop at that time, or null to ask the rider: several are
 * running or could be, or it can't be told for any one of them. A stop name may match several stops (one per
 * direction), so a route is only ruled out when none of them has it then.
 */
async function scheduledRoute(stopInput, candidates, atMs) {
  try {
    const agency = candidates[0]?.agency;
    if (!agency || candidates.some(c => c.agency !== agency)) return null;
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
 * Handle an incoming MMS photo message — parse the stop sign and start a trip.
 * receivedAt is captured at the top of dispatch() so startTime reflects when
 * the photo was sent, not when AI processing finishes.
 */
async function handleMmsTrip(phoneNumber, user, mediaUrl, receivedAt, traceId = null) {
  // Validate and fetch in a single block so the allowlist check directly guards fetch().
  // CodeQL requires the guard and the sink to be in the same try block to resolve js/request-forgery.
  let imageBase64, mimeType;
  try {
    const parsedUrl = new URL(mediaUrl);
    const TRUSTED_TWILIO_HOSTS = ['api.twilio.com', 'media.twiliocdn.com', 'mms.twilio.com', 'mms.twiliocdn.com'];
    const isTwilioHost = TRUSTED_TWILIO_HOSTS.includes(parsedUrl.hostname);

    if (parsedUrl.protocol !== 'https:' || !isTwilioHost) {
      console.warn(`Rejected untrusted MMS media URL: ${parsedUrl.hostname}`);
      await sendSmsReply(phoneNumber, text.PHOTO_LOAD_FAILED, { rideNotSaved: true });
      return;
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
    await sendSmsReply(phoneNumber, text.PHOTO_LOAD_FAILED, { rideNotSaved: true });
    return;
  }

  // Parse the stop sign with Gemini Vision
  let parsed;
  try {
    parsed = await parseStopSignImage(imageBase64, mimeType, traceId);
  } catch (err) {
    console.error('MMS vision parsing failed', err.message);
    await sendSmsReply(phoneNumber, text.STOP_SIGN_UNREADABLE, { rideNotSaved: true });
    return;
  }

  if (!parsed || !parsed.routes || parsed.routes.length === 0) {
    await sendSmsReply(phoneNumber, text.NO_STOP_IN_PHOTO, { rideNotSaved: true });
    return;
  }

  const stopInput = parsed.stopCode || parsed.stopName;

  // Routes found but no stop — ask for just the stop and pre-save routes
  if (!stopInput) {
    const userProfile2 = await getUserProfile(user.userId);
    const defaultAgency2 = getConfiguredPrimaryAgency(userProfile2);
    const { normalizeAgency: normalizeAg } = require('./utils');
    const candidates = parsed.routes.map(r => ({
      route: r.route,
      agency: r.agency ? normalizeAg(r.agency) : defaultAgency2,
    }));
    await setPendingState(phoneNumber, {
      type: 'mms_stop_needed',
      routeCandidates: candidates,
      defaultAgency: defaultAgency2,
      receivedAt,
    });
    await sendSmsReply(phoneNumber, text.mmsStopNeeded(candidates.map(r => r.route)), { rideNotSaved: true });
    return;
  }


  const userProfile = await getUserProfile(user.userId);
  const defaultAgency = getConfiguredPrimaryAgency(userProfile);

  const tripOptions = mmsTripOptions(receivedAt);
  // Another agency named on the sign is not overridden by the rider's usual one. The usual one read
  // off a sign may be the reader's guess, so it is still checked.
  const namesAnother = agency => !!resolveKnownAgency(agency) && canonicalAgency(normalizeAgency(agency)) !== canonicalAgency(defaultAgency);
  const signOptions = agency => (namesAnother(agency) ? { ...tripOptions, agencyExplicit: true } : tripOptions);

  if (parsed.routes.length === 1) {
    const { route, agency } = parsed.routes[0];
    await handleTripLog(
      phoneNumber, user, stopInput, route, null,
      agency ? normalizeAgency(agency) : defaultAgency,
      signOptions(agency),
      traceId,
    );
    return;
  }

  // Multiple routes at this stop — take the only one scheduled now, else ask user to pick
  const candidates = parsed.routes.map(r => ({
    route: r.route,
    agency: r.agency ? normalizeAgency(r.agency) : defaultAgency,
    ...(namesAnother(r.agency) ? { agencyExplicit: true } : {}),
  }));
  const only = await scheduledRoute(stopInput, candidates, receivedAt);
  if (only) {
    await handleTripLog(phoneNumber, user, stopInput, only.route, null, only.agency,
      only.agencyExplicit ? { ...tripOptions, agencyExplicit: true } : tripOptions, traceId);
    return;
  }
  // A photo of a stop sign often gives only the code; name the stop the way the
  // "Started ..." reply will (read-only lookup, falls back to what was read).
  let stopLabel = parsed.stopName || stopInput;
  if (!parsed.stopName && parsed.stopCode) {
    const check = await lookupStopCheck(parsed.stopCode, null, candidates[0].agency, candidates[0].route);
    if (check.stop?.stopName) stopLabel = check.stop.stopName;
  }

  await setPendingState(phoneNumber, {
    type: 'confirm_mms_route',
    stopInput,
    routeCandidates: candidates,
    defaultAgency,
    receivedAt,
  });
  await sendSmsReply(phoneNumber, text.mmsMultipleRoutes(stopLabel, candidates.map(r => r.route)), { rideNotSaved: true });
}

module.exports = {
  fillPredictions,
  handleMmsTrip,
  scheduledRoute,
};
