/**
 * "Delete account" (Settings → Account). Removes everything stored for the
 * signed-in rider, then their Firebase Auth user. Only ever the caller's uid:
 * the uid comes from the verified ID token, never from the request body.
 *
 * Safe to run again after a partial failure: every step deletes what is still
 * there and skips what is already gone, and the Auth user goes last, so a
 * retry from the same signed-in session can finish the job.
 */

const { FieldValue: AdminFieldValue } = require('firebase-admin/firestore');
const { emailLimitRefs } = require('./email-limits');
const { linkEmailQuery } = require('./link-emails');

const BATCH_SIZE = 400;

// Collections whose docs carry the rider's uid in a `userId` field.
const USER_ID_COLLECTIONS = [
  'trips',
  'prestoTransactions',
  'templates',
  'predictionStats',
  'queryLogs',
  'networkGraph', // per-rider graphs only; the shared graphs have no userId
  'mlTasks',
  'nameChanges',
  'importRequests', // "add my export" requests: free text the rider typed
  'mlShadowGrades', // per-rider prediction grades (scripts/weekly-shadow-grade.js)
  'phoneLinkVerification', // a link asked for and never finished, on a number that isn't linked
];

// Collections keyed by the rider's uid.
const UID_DOC_COLLECTIONS = [
  'predictionAccuracy',
  'habits',
  'conversations',
  'loginActivity',
  'profiles',
  'publicProfileCache', // saved public profile totals and map points
];

// Collections keyed by a phone number (or the app's `web:{uid}` identity).
// smsOptOuts is kept on purpose: it records that a number replied STOP, which
// must keep holding after the account is gone.
const PHONE_DOC_COLLECTIONS = [
  'smsState',
  'smsVerification',
  'phoneLoginVerification',
  'phoneLoginOtpLimits',
  'phoneLoginActivity',
  'phoneLinkVerification',
  'rateLimits',
  'geminiRateLimits',
];

async function deleteQueryInChunks(db, query) {
  let deleted = 0;
  for (;;) {
    const snap = await query.limit(BATCH_SIZE).get();
    if (snap.empty) return deleted;
    const batch = db.batch();
    snap.docs.forEach(doc => batch.delete(doc.ref));
    await batch.commit();
    deleted += snap.docs.length;
    if (snap.docs.length < BATCH_SIZE) return deleted;
  }
}

// A texted REGISTER that was never finished holds the account's email, under a
// number that isn't linked, so deleting by linked phone would miss it.
const pendingRegisterQuery = (db, email) => db.collection('smsVerification').where('email', '==', email);

async function isAdminAccount(db, uid, email, emailVerified) {
  if (email && emailVerified) {
    const allowed = await db.collection('allowedUsers').doc(String(email).toLowerCase()).get();
    if (allowed.exists && allowed.data()?.isAdmin === true) return true;
  }
  const profile = await db.collection('profiles').doc(uid).get();
  return profile.exists && profile.data()?.isAdmin === true;
}

// Usernames are kept reserved: the doc stays (so nobody can claim the old
// profile link; firestore.rules never lets a client overwrite or delete one)
// but loses its uid and is marked released, which the public profile treats as
// not found. Repeats are harmless: a released doc no longer matches the query.
async function releaseUsernames(db, uid, FieldValue) {
  let released = 0;
  for (;;) {
    const snap = await db.collection('usernames').where('uid', '==', uid).limit(BATCH_SIZE).get();
    if (snap.empty) return released;
    const batch = db.batch();
    snap.docs.forEach(doc => batch.set(doc.ref, {
      uid: FieldValue.delete(),
      released: true,
      releasedAt: FieldValue.serverTimestamp(),
    }, { merge: true }));
    await batch.commit();
    released += snap.docs.length;
    if (snap.docs.length < BATCH_SIZE) return released;
  }
}

function createAccountDeleter({ db, adminAuth, logger, FieldValue = AdminFieldValue }) {
  const log = logger || { info() {}, warn() {}, error() {} };

  /**
   * @returns {Promise<{ status: 'deleted'|'admin', counts?: object }>}
   */
  async function deleteAccount({ uid, email = '', emailVerified = false, traceId = null }) {
    if (typeof uid !== 'string' || !uid) throw new Error('deleteAccount needs a uid');

    // Admin accounts can't be deleted from the website (no accidental loss of
    // the account that runs the service). Done by hand in the console instead.
    if (await isAdminAccount(db, uid, email, emailVerified)) return { status: 'admin' };

    const counts = {};
    for (const name of USER_ID_COLLECTIONS) {
      counts[name] = await deleteQueryInChunks(db, db.collection(name).where('userId', '==', uid));
    }
    // Shared Annual Pass links are public and carry `ownerId`, not `userId`.
    counts.passShares = await deleteQueryInChunks(db, db.collection('passShares').where('ownerId', '==', uid));
    counts.usernamesReleased = await releaseUsernames(db, uid, FieldValue);

    // Each linked phone: its per-number records, its invite (allowedUsers
    // entries for that phone or for the link's email, plus the welcome-text
    // marker) and the link itself go in one batch, so a retry never finds the
    // link gone but its records left behind. Without the invite, texting from
    // the number afterwards doesn't set the account up again.
    const phoneSnap = await db.collection('phoneNumbers').where('userId', '==', uid).get();
    let invitesRemoved = 0;
    for (const phoneDoc of phoneSnap.docs) {
      const phone = phoneDoc.id;
      const batch = db.batch();
      PHONE_DOC_COLLECTIONS.forEach(name => batch.delete(db.collection(name).doc(phone)));
      batch.delete(db.collection('smsWelcomes').doc(phone));
      const inviteIds = new Set();
      const linkEmail = String(phoneDoc.data()?.email || '').toLowerCase();
      if (linkEmail) {
        inviteIds.add(linkEmail);
        await deleteQueryInChunks(db, linkEmailQuery(db, linkEmail));
        await deleteQueryInChunks(db, pendingRegisterQuery(db, linkEmail));
        emailLimitRefs(db, linkEmail).forEach(ref => batch.delete(ref));
      }
      const invites = await db.collection('allowedUsers').where('phone', '==', phone).limit(10).get();
      invites.docs.forEach(doc => inviteIds.add(doc.id));
      inviteIds.forEach(id => batch.delete(db.collection('allowedUsers').doc(id)));
      invitesRemoved += inviteIds.size;
      batch.delete(db.collection('phoneNumbers').doc(phone));
      await batch.commit();
    }
    counts.phoneNumbers = phoneSnap.docs.length;

    // The app's own identity (`web:{uid}`), the uid-keyed docs, and the invite
    // for the account's email. Only a verified email counts: an unverified one
    // could be anyone's address, and must not remove their invite.
    const uidBatch = db.batch();
    PHONE_DOC_COLLECTIONS.forEach(name => uidBatch.delete(db.collection(name).doc(`web:${uid}`)));
    UID_DOC_COLLECTIONS.forEach(name => uidBatch.delete(db.collection(name).doc(uid)));
    if (email && emailVerified) {
      await deleteQueryInChunks(db, linkEmailQuery(db, email));
      await deleteQueryInChunks(db, pendingRegisterQuery(db, String(email).toLowerCase()));
      uidBatch.delete(db.collection('allowedUsers').doc(String(email).toLowerCase()));
      emailLimitRefs(db, email).forEach(ref => uidBatch.delete(ref));
      invitesRemoved += 1;
    }
    await uidBatch.commit();
    counts.invites = invitesRemoved;

    try {
      await adminAuth.deleteUser(uid);
    } catch (error) {
      if (error?.code !== 'auth/user-not-found') throw error;
    }

    log.info('Account deleted', { uid, counts, traceId }, traceId);
    return { status: 'deleted', counts };
  }

  return { deleteAccount };
}

module.exports = {
  createAccountDeleter,
  USER_ID_COLLECTIONS,
  UID_DOC_COLLECTIONS,
  PHONE_DOC_COLLECTIONS,
  BATCH_SIZE,
};
