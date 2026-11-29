/**
 * "Delete account" (Settings → Account). Removes everything stored for the
 * signed-in rider, then their Firebase Auth user. Only ever the caller's uid:
 * the uid comes from the verified ID token, never from the request body.
 *
 * Safe to run again after a partial failure: every step deletes what is still
 * there and skips what is already gone, and the Auth user goes last, so a
 * retry from the same signed-in session can finish the job.
 */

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
];

// Collections keyed by the rider's uid.
const UID_DOC_COLLECTIONS = [
  'predictionAccuracy',
  'habits',
  'conversations',
  'loginActivity',
  'profiles',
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

async function isAdminAccount(db, uid, email, emailVerified) {
  if (email && emailVerified) {
    const allowed = await db.collection('allowedUsers').doc(String(email).toLowerCase()).get();
    if (allowed.exists && allowed.data()?.isAdmin === true) return true;
  }
  const profile = await db.collection('profiles').doc(uid).get();
  return profile.exists && profile.data()?.isAdmin === true;
}

function createAccountDeleter({ db, adminAuth, logger }) {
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
    counts.usernames = await deleteQueryInChunks(db, db.collection('usernames').where('uid', '==', uid));

    // Each linked phone: its per-number records and the link itself go in one
    // batch, so a retry never finds the link gone but its records left behind.
    const phoneSnap = await db.collection('phoneNumbers').where('userId', '==', uid).get();
    const phones = [...phoneSnap.docs.map(doc => doc.id), `web:${uid}`];
    for (const phone of phones) {
      const batch = db.batch();
      PHONE_DOC_COLLECTIONS.forEach(name => batch.delete(db.collection(name).doc(phone)));
      if (!phone.startsWith('web:')) batch.delete(db.collection('phoneNumbers').doc(phone));
      await batch.commit();
    }
    counts.phoneNumbers = phoneSnap.docs.length;

    const uidBatch = db.batch();
    UID_DOC_COLLECTIONS.forEach(name => uidBatch.delete(db.collection(name).doc(uid)));
    await uidBatch.commit();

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
