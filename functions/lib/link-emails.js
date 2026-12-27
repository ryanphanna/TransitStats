/**
 * Which email a sign-in link was sent to, so the link signs someone in from any browser without
 * asking (api.js action `sign_in_link_email`).
 *
 * Kept under a hash of the link's own one-time code (Firebase's oobCode), so the link needs nothing
 * added to it and the record can't be turned back into a link. Firebase still checks the code itself.
 * Links that Firebase emails for us have no record: the website asks for the email instead.
 */
const { Timestamp } = require('firebase-admin/firestore');
const { getTrustedClientIp, limitKey } = require('./otp');
const { countLinkLookup } = require('./email-limits');
const { normalizeEmail } = require('./invite-codes');

const LINKS_COLLECTION = 'signInLinks';
// Firebase doesn't publish how long its links last; 6 hours is the reported figure. If it differs,
// the website asks for the email or says the link has expired.
const LINK_LIFETIME_MS = 6 * 60 * 60 * 1000;
const CLEANUP_BATCH = 20;
const LONGEST_CODE = 512;

const links = db => db.collection(LINKS_COLLECTION);
const linkRef = (db, code) => links(db).doc(limitKey(code));

/** Remembers a link's email, and clears out some expired records while it's there. */
async function saveLinkEmail(db, link, email, now = Date.now()) {
  const code = new URL(link).searchParams.get('oobCode');
  if (!code) return;
  await linkRef(db, code).set({
    email: normalizeEmail(email), expiresAt: Timestamp.fromMillis(now + LINK_LIFETIME_MS),
  });
  const expired = await links(db).where('expiresAt', '<=', Timestamp.fromMillis(now)).limit(CLEANUP_BATCH).get();
  await Promise.all(expired.docs.map(doc => doc.ref.delete()));
}

/** Every record kept for one email, for account deletion. */
const linkEmailQuery = (db, email) => links(db).where('email', '==', normalizeEmail(email));

function createLinkEmailHandler({ db, logger, now = Date.now }) {
  // Unknown, expired and malformed codes all get { email: null }.
  return async function handleLinkEmail(req, res, traceId) {
    const code = req.body?.oobCode;
    const usable = typeof code === 'string' && code.length > 0 && code.length <= LONGEST_CODE;
    const [allowed, snapshot] = await Promise.all([
      countLinkLookup(db, getTrustedClientIp(req), now()),
      linkRef(db, usable ? code : 'none').get(),
    ]);
    if (!allowed) {
      logger.warn('Sign-in link lookup blocked: hourly limit reached', { traceId }, traceId);
      res.status(429).json({ error: 'Too many tries. Try again in an hour.' });
      return;
    }
    const record = usable && snapshot.exists ? snapshot.data() : null;
    res.status(200).json({ email: record && record.expiresAt.toMillis() > now() ? record.email : null });
  };
}

module.exports = { saveLinkEmail, linkEmailQuery, createLinkEmailHandler, LINKS_COLLECTION, LINK_LIFETIME_MS };
