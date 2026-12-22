/**
 * The one way to correct an existing trip's stops, route or agency (docs/REVIEW.md, "Rider Text vs
 * Canonical Stops"; docs/TRIP_CORRECTIONS.md for the metadata fields).
 *
 * - The rider's typed stop text (startStopName / endStopName, and the legacy startStop /
 *   endStop) is never changed. A correction links the canonical stop through startStopCode /
 *   endStopCode and the hub ids; names passed in are ignored and reported in `ignored`.
 *   The one exception is endUnknown, below.
 * - The hub comes from the stops library record for the code (the same `hubId` a trip gets when
 *   the stop is picked at START / END), unless the caller already holds that record's hubId.
 * - A correction that replaces a value on an ended trip (its route, agency, or a stop code it
 *   already had) can leave grades and learning built on the old value, so it records correctedFields /
 *   originalValues / correctedAt / correctionSource / correctionReason and sets needs_reprocess,
 *   exclude_from_training and exclude_from_accuracy. Linking a code to a typed stop that had
 *   none is verification (REVIEW.md "Stop Verification Order"), not a value change: no flags.
 *   Corrections on a running trip happen before anything is derived from it: no flags either.
 * - stop_matched is recomputed with the read-only stop check, never forced.
 * - The rider's saved public profile is marked changed in the same transaction.
 * - A boarding stop the rider can't place is marked startStopUnknown, so reviews stop asking about
 *   it. Linking a start stop later removes the mark.
 * - An exit the rider can't say (endUnknown) is marked endStopUnknown, and whatever end was saved
 *   is cleared (name, code, hub, exit location), since it is wrong. This is the only time a typed
 *   name is cleared. The old values go to originalValues with the usual flags. The ride itself,
 *   its start and its times stay. Linking an end stop later removes the mark.
 * - Running the same correction twice writes nothing the second time.
 *
 * Loads nothing that touches Firestore at the top, so the dispatcher and tests can hand in their
 * own db, stop check and FieldValue.
 */
const { COLLECTION: PUBLIC_PROFILE_CACHE } = require('./public-profile-cache');

// Fields whose change can alter whether a trip's stops resolve to known stops. Route-only and
// direction-only edits are skipped on purpose (they do not change which stops were named).
const STOP_MATCH_INPUT_FIELDS = [
  'startStopCode', 'startStopName', 'startStop',
  'endStopCode', 'endStopName', 'endStop',
  'agency',
];

// Rider text: never written by a correction.
const TYPED_NAME_FIELDS = ['startStopName', 'endStopName', 'startStop', 'endStop'];
const NAME_KEYS = ['name', 'stopName', 'startStopName', 'endStopName', 'startStop', 'endStop'];
// Question flags a correction may clear along with the change it answers.
const CLEARABLE_FLAGS = new Set(['stopTypoQuestion', 'routeTypoQuestion']);
const EXCLUSION_FLAGS = ['needs_reprocess', 'exclude_from_training', 'exclude_from_accuracy'];
// Everything on a trip that says where it ended; endUnknown clears all of them.
const END_VALUE_FIELDS = ['endStopName', 'endStop', 'endStopCode', 'endHubId', 'exitLocation'];

function stopMatchInputsChanged(before, after) {
  return STOP_MATCH_INPUT_FIELDS.some(field => (before?.[field] ?? null) !== (after?.[field] ?? null));
}

/**
 * Re-checks whether an ended trip's boarding and exit stops resolve to known stops after a
 * correction changed the stop or agency fields (finalization.refreshStopMatchAfterCorrection).
 * Can flip a trip either way. Never writes a result it could not establish: if either lookup
 * errors, the trip is left untouched.
 * @returns {Promise<{changed: boolean, matched: boolean}>}
 */
async function recomputeStopMatch(before, after, check) {
  const unchanged = { changed: false, matched: after?.stop_matched === true };
  if (!before || !after || after.endTime == null) return unchanged;
  // This very write already changed stop_matched (e.g. the auto-confirm): nothing to redo.
  if (before.stop_matched !== after.stop_matched) return unchanged;
  if (!stopMatchInputsChanged(before, after)) return unchanged;

  const hasEnd = after.endStopCode || after.endStopName || after.endStop;
  const hasStart = after.startStopCode || after.startStopName || after.startStop;
  let matched = false;
  if (hasStart && hasEnd) {
    const [start, end] = await Promise.all([
      check(after.startStopCode, after.startStopName || after.startStop, after.agency, after.route, after.direction),
      check(after.endStopCode, after.endStopName || after.endStop, after.agency, after.route, after.direction),
    ]);
    if (start.status === 'error' || end.status === 'error') return unchanged;
    matched = start.status === 'found' && end.status === 'found';
  }
  return { changed: matched !== (after.stop_matched === true), matched };
}

// A running trip's stop_matched is its boarding stop's match (handleTripLog); the exit stop is
// added at END.
async function recomputeRunningStopMatch(before, after, check) {
  const unchanged = { changed: false, matched: after?.stop_matched === true };
  if (!stopMatchInputsChanged(before, after)) return unchanged;
  if (!(after.startStopCode || after.startStopName || after.startStop)) return unchanged;
  const start = await check(after.startStopCode, after.startStopName || after.startStop, after.agency, after.route, after.direction);
  if (start.status === 'error') return unchanged;
  const matched = start.status === 'found';
  return { changed: matched !== (after.stop_matched === true), matched };
}

const clean = value => (value == null ? null : (String(value).trim() || null));
const same = (a, b) => (a ?? null) === (b ?? null);

/**
 * The stop link (code and hub) for a stop record from a question the rider answered. A record
 * without a code (a topology station) is looked up by its canonical name to find the library
 * record that has one. Null when no code can be found.
 */
async function stopLinkFor(stop, { agency = null, route = null, direction = null } = {}, check) {
  if (!stop) return null;
  const code = clean(stop.stopCode ?? stop.code);
  // A record that carries no hubId field leaves the hub to correctTrip's library lookup.
  if (code) return stop.hubId === undefined ? { code } : { code, hubId: stop.hubId };
  const name = stop.stopName || stop.name;
  if (!name || !check) return null;
  const found = await check(null, name, agency, route, direction);
  const foundCode = found?.status === 'found' ? clean(found.stop?.stopCode ?? found.stop?.code) : null;
  return foundCode ? { code: foundCode, hubId: found.stop.hubId ?? null } : null;
}

/**
 * Works out the field changes for a correction against the trip as it is now.
 * @returns {Promise<{changes: object, rejected?: string}>} changes: field -> new value
 *   (undefined = remove the field). stop_matched included when the check changes it.
 */
async function planCorrection(trip, opts, check) {
  const changes = {};
  const replaced = []; // [field, old value] for values replaced on an ended trip
  const ended = trip.endTime != null;
  const after = { ...trip };
  const set = (field, value) => {
    if (same(trip[field], value)) return;
    changes[field] = value;
    after[field] = value;
  };

  if (opts.route != null) {
    const route = clean(opts.route);
    if (!route) return { changes: {}, rejected: 'empty route' };
    if (!same(trip.route, route)) {
      set('route', route);
      if (opts.typo && trip.routeTypoFrom == null) set('routeTypoFrom', trip.route ?? null);
      if (ended) replaced.push(['route', trip.route ?? null]);
    }
  }

  // Before the stops: their codes are looked up within the corrected agency.
  if (opts.agency != null) {
    const agency = clean(opts.agency);
    if (!agency) return { changes: {}, rejected: 'empty agency' };
    if (!same(trip.agency, agency)) {
      set('agency', agency);
      if (ended) replaced.push(['agency', trip.agency ?? null]);
    }
  }

  if (opts.startUnknown && opts.start) return { changes: {}, rejected: 'a start stop cannot be both linked and unknown' };
  if (opts.startUnknown) set('startStopUnknown', true);
  else if (opts.start && trip.startStopUnknown !== undefined) changes.startStopUnknown = undefined;

  if (opts.endUnknown && opts.end) return { changes: {}, rejected: 'an end stop cannot be both linked and unknown' };
  if (opts.endUnknown) {
    // A later END would save an exit on top of the mark.
    if (!ended) return { changes: {}, rejected: 'the trip is still running' };
    set('endStopUnknown', true);
    for (const field of END_VALUE_FIELDS) {
      if (trip[field] == null || trip[field] === '') continue;
      set(field, null);
      replaced.push([field, trip[field]]);
    }
  } else if (opts.end && trip.endStopUnknown !== undefined) changes.endStopUnknown = undefined;

  for (const side of ['start', 'end']) {
    const stop = opts[side];
    if (!stop) continue;
    const codeField = `${side}StopCode`;
    const hubField = `${side}HubId`;
    const code = clean(stop.code);
    if (!code) return { changes: {}, rejected: `${side} stop needs a code` };
    let hubId = stop.hubId;
    if (hubId === undefined) {
      const found = await check(code, null, after.agency, after.route, after.direction);
      if (found.status === 'notFound') return { changes: {}, rejected: `${side} stop code ${code} is not a known stop` };
      if (found.status !== 'found') return { changes: {}, rejected: `${side} stop code ${code} could not be checked` };
      hubId = found.stop?.hubId ?? null;
    }
    const oldCode = clean(trip[codeField]);
    if (oldCode !== code) {
      set(codeField, code);
      if (opts.typo && trip[`${side}StopTypoFrom`] == null) {
        set(`${side}StopTypoFrom`, trip[`${side}StopName`] || trip[`${side}Stop`] || null);
      }
      if (ended && oldCode) replaced.push([codeField, oldCode]);
    }
    set(hubField, hubId ?? null);
  }

  if (replaced.length > 0) {
    const fields = Array.isArray(trip.correctedFields) ? [...trip.correctedFields] : [];
    const originals = { ...(trip.originalValues || {}) };
    for (const [field, value] of replaced) {
      if (!fields.includes(field)) fields.push(field);
      // The first value is the original: a second correction never overwrites it.
      if (!(field in originals)) originals[field] = value;
    }
    changes.correctedFields = fields;
    changes.originalValues = originals;
    EXCLUSION_FLAGS.forEach(flag => { if (trip[flag] !== true) changes[flag] = true; });
  }

  if (opts.clearNeedsReview && trip.needs_review != null) changes.needs_review = undefined;
  for (const flag of opts.clearFlags || []) {
    if (CLEARABLE_FLAGS.has(flag) && trip[flag] !== undefined) changes[flag] = undefined;
  }

  const recompute = ended ? recomputeStopMatch : recomputeRunningStopMatch;
  const match = await recompute(trip, after, check);
  if (match.changed) changes.stop_matched = match.matched;

  return { changes, replaced: replaced.length > 0 };
}

function ignoredNames(opts) {
  const ignored = [];
  for (const key of [...NAME_KEYS, ...TYPED_NAME_FIELDS]) if (opts[key] !== undefined) ignored.push(key);
  for (const side of ['start', 'end']) {
    for (const key of NAME_KEYS) if (opts[side]?.[key] !== undefined) ignored.push(`${side}.${key}`);
  }
  return [...new Set(ignored)];
}

function defaultDeps() {
  const dbModule = require('./db');
  return { check: dbModule.lookupStopCheck, FieldValue: dbModule.FieldValue };
}

/**
 * Corrects a trip's stops, route and/or agency. See the file header for the rules.
 *
 * @param {object} db Firestore
 * @param {string} tripId
 * @param {object} opts
 *   start / end: { code, hubId? } the canonical stop (names are ignored)
 *   route: the corrected route
 *   agency: the corrected agency
 *   startUnknown: the rider can't say where they boarded; reviews skip the trip
 *   endUnknown: the rider can't say where they got off; clears the saved end (ended trips only)
 *   typo: true when the rider confirmed a typo fix (records routeTypoFrom / *StopTypoFrom)
 *   clearNeedsReview: remove needs_review
 *   clearFlags: question flags to remove with this change (stopTypoQuestion, routeTypoQuestion)
 *   userId: only correct a trip this rider owns
 *   reason, source: required; recorded with the correction metadata
 *   dryRun: work out the change without writing
 * @param {object} deps { check, FieldValue, now } (defaults: lookupStopCheck, the db module's FieldValue)
 * @returns {Promise<{status: 'updated'|'unchanged'|'dry_run'|'not_found'|'wrong_user'|'rejected',
 *   tripId, before?, changes?, ignored: string[], reason?}>}
 */
async function correctTrip(db, tripId, opts = {}, deps = {}) {
  const { check, FieldValue } = { ...(deps.check && deps.FieldValue ? {} : defaultDeps()), ...deps };
  const ignored = ignoredNames(opts);
  if (!tripId) return { status: 'rejected', tripId, ignored, reason: 'tripId is required' };
  if (!clean(opts.reason)) return { status: 'rejected', tripId, ignored, reason: 'reason is required' };
  if (!clean(opts.source)) return { status: 'rejected', tripId, ignored, reason: 'source is required' };

  const ref = db.collection('trips').doc(tripId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { status: 'not_found', tripId, ignored };
    const trip = snap.data() || {};
    if (opts.userId && trip.userId !== opts.userId) return { status: 'wrong_user', tripId, ignored };

    const { changes, replaced, rejected } = await planCorrection(trip, opts, check);
    if (rejected) return { status: 'rejected', tripId, before: trip, ignored, reason: rejected };
    if (Object.keys(changes).length === 0) return { status: 'unchanged', tripId, before: trip, changes, ignored };
    if (opts.dryRun) return { status: 'dry_run', tripId, before: trip, changes, ignored };

    const cacheRef = trip.userId ? db.collection(PUBLIC_PROFILE_CACHE).doc(trip.userId) : null;
    const cacheSnap = cacheRef ? await tx.get(cacheRef) : null;

    const update = {};
    for (const [field, value] of Object.entries(changes)) {
      update[field] = value === undefined ? FieldValue.delete() : value;
    }
    if (replaced) {
      update.correctedAt = FieldValue.serverTimestamp();
      update.correctionSource = clean(opts.source);
      update.correctionReason = clean(opts.reason);
    }
    tx.update(ref, update);
    if (cacheSnap?.exists) tx.update(cacheRef, { dirty: true, dirtyAt: deps.now ? deps.now() : Date.now() });
    return { status: 'updated', tripId, before: trip, changes, ignored };
  });
}

module.exports = {
  correctTrip,
  planCorrection,
  stopLinkFor,
  recomputeStopMatch,
  stopMatchInputsChanged,
  STOP_MATCH_INPUT_FIELDS,
  TYPED_NAME_FIELDS,
};
