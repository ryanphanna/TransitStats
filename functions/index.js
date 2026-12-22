/**
 * Firebase Cloud Functions for TransitStats
 * Entry point — exports all cloud functions.
 * SMS webhook for Twilio-based trip tracking.
 */

const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

// Initialize Admin SDK if not already initialized
if (getApps().length === 0) {
  initializeApp({
    serviceAccountId: 'firebase-adminsdk-fbsvc@transitstats-21ba4.iam.gserviceaccount.com',
  });
}

const { onDocumentWritten, onDocumentCreated, onDocumentUpdated } = require('firebase-functions/v2/firestore');
const { defineSecret } = require('firebase-functions/params');

// Each deployed function runs in its own instance with FUNCTION_TARGET set to
// its name, but every instance loads this file. Loading only the module that
// instance serves keeps cold starts small (the SMS stack alone is most of the
// load time, and a profile view should not pay for it). With no target (deploy,
// emulator, tests) or a name not listed here, everything loads as before.
const HTTP_FUNCTIONS = {
  sms: () => require('./sms').sms,
  api: () => require('./api').api,
  authSession: () => require('./auth-session').authSession,
  deleteAccount: () => require('./delete-account').deleteAccount,
  atlasStops: () => require('./atlas-stops').atlasStops,
  atlasStopsMeta: () => require('./atlas-stops-meta').atlasStopsMeta,
  atlasRoutes: () => require('./atlas-routes').atlasRoutes,
  publicProfile: () => require('./lib/public-profile').publicProfile,
  myMap: () => require('./my-map').myMap,
  publicProfileOg: () => require('./lib/public-profile-og').publicProfileOg,
  publicProfilePage: () => require('./lib/public-profile-page').publicProfilePage,
  passPage: () => require('./lib/pass-page').passPage,
  passPreview: () => require('./lib/pass-page').passPreview,
};
const target = process.env.FUNCTION_TARGET;
// Background functions defined further down (they load their modules when they run).
const BACKGROUND_FUNCTIONS = [
  'onStopCreated', 'onTripFinalized', 'onPrestoTransactionWritten',
  'onInvitePhoneWritten', 'onProfileNameChanged',
];
const loadOnlyTarget = Boolean(target)
  && (Object.prototype.hasOwnProperty.call(HTTP_FUNCTIONS, target) || BACKGROUND_FUNCTIONS.includes(target));
for (const [name, load] of Object.entries(HTTP_FUNCTIONS)) {
  if (!loadOnlyTarget || name === target) exports[name] = load();
}

// sms: the Twilio webhook. api: the iOS companion app endpoint.
// authSession: shared parent-domain session used to move an authenticated user
// between surfaces without putting an ID token in a URL.
// deleteAccount: Settings → Account → Delete account (its own long timeout).
// atlasStops/atlasStopsMeta/atlasRoutes: public Atlas proxies for the maps.
// publicProfile/publicProfileOg/publicProfilePage: public profile stats — the
// only sanctioned way to read another user's trip data. Trips are not publicly
// readable via Firestore rules; these read them with the Admin SDK and return
// only aggregate/anonymized fields.

// Background trigger: fill Layer-2 facts (direction, routes, official-name alias)
// on newly created stop docs from Atlas R2 stops-meta. No-ops gracefully while
// the artifact doesn't exist yet; never changes an existing name. (lookupStop can also
// create a stop doc from Atlas for an unknown code; its name is the official Atlas name.)
exports.onStopCreated = onDocumentCreated('stops/{stopId}', async (event) => {
  const stop = event.data?.data();
  if (!stop) return;
  try {
    const { enrichStopDoc } = require('./lib/atlas-enrich');
    const db = getFirestore();
    const outcome = await enrichStopDoc(db, event.params.stopId, stop);
    console.log(`onStopCreated ${event.params.stopId}: ${outcome}`);
  } catch (err) {
    console.error('onStopCreated enrichment failed', err.message);
  }
});

// Background trigger: runs post-end finalization (learning, grading, journey linking, etc.)
// when a trip first receives endTime. Heavy side-effects are fully out of the SMS path.
// High-impact corrections set exclusion flags on the trip but do NOT auto-trigger
// re-finalization (prevents tainting accuracy metrics / models from known-bad data).
// Use triggerManualFinalization(tripId) for explicit reprocessing after corrections.
exports.onTripFinalized = onDocumentWritten({
  document: 'trips/{tripId}', timeoutSeconds: 120, memory: '512MiB',
}, async (event) => {
  const userId = event.data.after?.data()?.userId || event.data.before?.data()?.userId;
  // Any trip change (create, edit, delete) marks the rider's saved public profile as changed.
  const marked = await markPublicProfileChanged(userId, { force: true });
  await finalizeTripChange(event);
  // Last, so a slow or failing rebuild never delays or fails the finalization above.
  if (marked) await rebuildPublicProfileNow(userId);
});

async function finalizeTripChange(event) {
  const before = event.data.before?.data();
  const after = event.data.after?.data();
  if (!before || !after) return;
  const finalization = require('./lib/finalization');

  const tripId = event.params.tripId;
  const justEnded = before.endTime == null && after.endTime != null;

  // An agency change (a correction, or any later edit) moves the trip to the new agency's
  // timezone, for active and ended trips alike. The follow-up write leaves the agency unchanged,
  // so this trigger does not loop.
  const timezoneUpdate = finalization.timezoneUpdateAfterAgencyChange(before, after);

  if (justEnded) {
    if (timezoneUpdate) await applyTripUpdate(event, tripId, timezoneUpdate);
    console.log(`[Background] Running finalization for trip ${tripId} (reason: ended)`);

    try {
      // after.data() never includes the doc's own ID — runPostEndFinalization
      // and everything it calls (gradeAllPredictions, the backgroundFinalizedAt
      // write) key off tripData.id, so it must be merged in here explicitly.
      await finalization.runPostEndFinalization({ id: tripId, ...after });
    } catch (err) {
      console.error(`[Background] Finalization failed for ${tripId}`, err);
    }
    return;
  }

  // A correction to the start/end stop or agency of an ended trip: re-check the stop match
  // so a corrected trip is not left permanently unmatched (or matched on stale data).
  const update = { ...timezoneUpdate };
  if (after.endTime != null) {
    try {
      const result = await finalization.refreshStopMatchAfterCorrection(before, after);
      if (result.changed) {
        update.stop_matched = result.matched;
        console.log(`[Background] stop_matched for trip ${tripId} is now ${result.matched} (after a correction)`);
      }
    } catch (err) {
      console.error(`[Background] Stop match refresh failed for ${tripId}`, err);
    }
  }
  if (Object.keys(update).length > 0) await applyTripUpdate(event, tripId, update);
}

// Returns true when this call marked a saved copy as changed (false: none exists, already
// marked, or the mark failed). Never throws.
async function markPublicProfileChanged(userId, options) {
  try {
    const { markPublicProfileCacheDirty } = require('./lib/public-profile-cache');
    return await markPublicProfileCacheDirty(getFirestore(), userId, Date.now(), options);
  } catch (err) {
    console.error('Marking the public profile copy as changed failed', err.message);
    return false;
  }
}

// Recomputes the rider's saved public profile right away so the next view is fast.
// One rebuild at a time per instance: each loads the rider's whole history, so a burst of
// trip changes (a bulk edit) running one each ran the instance out of memory and lost the
// events it was handling. Events arriving while one runs share a single follow-up.
// Never throws: a failed rebuild leaves the copy marked and the next view recomputes it.
let profileRebuildQueue = null;
function rebuildPublicProfileNow(userId) {
  if (!profileRebuildQueue) {
    profileRebuildQueue = require('./lib/coalesce').createCoalescedQueue(rebuildPublicProfileIfStale);
  }
  return profileRebuildQueue(userId);
}

// Only rebuilds while the copy is still marked changed (an earlier rebuild may have covered it).
async function rebuildPublicProfileIfStale(userId) {
  try {
    const { isPublicProfileCacheStale } = require('./lib/public-profile-cache');
    if (!(await isPublicProfileCacheStale(getFirestore(), userId))) return;
    const { rebuildPublicProfileCache } = require('./lib/public-profile');
    console.log(`rebuildPublicProfileNow ${userId}: ${await rebuildPublicProfileCache(userId)}`);
  } catch (err) {
    console.error(`rebuildPublicProfileNow ${userId} failed`, err.message);
  }
}

// A PRESTO import, edit or delete marks the rider's saved public profile as changed and
// nothing more: an import writes thousands of rows, so the next profile view recomputes once
// instead of every row triggering a rebuild.
exports.onPrestoTransactionWritten = onDocumentWritten('prestoTransactions/{transactionId}', async (event) => {
  await markPublicProfileChanged(event.data.after?.data()?.userId || event.data.before?.data()?.userId);
});

async function applyTripUpdate(event, tripId, update) {
  try {
    await event.data.after.ref.update(update);
  } catch (err) {
    console.error(`[Background] Trip update after a correction failed for ${tripId}`, err);
  }
}

// Tue  5 May 2026 10:55:13 EDT
// Tue  5 May 2026 11:08:01 EDT
// Tue  5 May 2026 11:19:21 EDT

// When an admin adds or changes `phone` on an allowedUsers entry, send the
// welcome text once for that number (skipped for opted-out numbers).
exports.onInvitePhoneWritten = onDocumentWritten({
  document: 'allowedUsers/{email}',
  secrets: [
    defineSecret('TWILIO_AUTH_TOKEN'),
    defineSecret('TWILIO_ACCOUNT_SID'),
    defineSecret('TWILIO_PHONE_NUMBER'),
  ],
}, async (event) => {
  const { sendSmsReply } = require('./lib/twilio');
  const { createInviteHandlers } = require('./lib/sms-invite');
  const { getAuth } = require('firebase-admin/auth');
  const { shouldRespondToUnknown, FieldValue } = require('./lib/db');
  const invites = createInviteHandlers({
    db: getFirestore(), adminAuth: getAuth(), sendSmsReply, shouldRespondToUnknown, FieldValue,
    logger: require('./lib/logger'),
  });
  try {
    const outcome = await invites.onInvitePhoneWritten({
      email: event.params.email,
      before: event.data?.before?.data(),
      after: event.data?.after?.data(),
    });
    const { info, maskEmail } = require('./lib/logger');
    info(`onInvitePhoneWritten ${maskEmail(event.params.email)}: ${outcome}`);
  } catch (error) {
    console.error('onInvitePhoneWritten failed', error.message);
  }
});

// Admin-only history of profile name changes. Written here (Admin SDK) rather
// than by the browser so it can't be skipped; firestore.rules denies client
// access to `nameChanges` except admin reads.
exports.onProfileNameChanged = onDocumentUpdated('profiles/{uid}', async (event) => {
  const before = event.data?.before?.data()?.displayName ?? null;
  const after = event.data?.after?.data()?.displayName ?? null;
  if (before === after) return;
  try {
    const { FieldValue } = require('./lib/db');
    await getFirestore().collection('nameChanges').add({
      userId: event.params.uid,
      oldName: before,
      newName: after,
      changedAt: FieldValue.serverTimestamp(),
    });
  } catch (error) {
    console.error('onProfileNameChanged failed', error.message);
  }
});
