/**
 * The website's "email me a sign-in link" (api.js action `request_sign_in_link`).
 *
 * The answer must never say whether an email has an account. So every email goes through the same
 * bot check and limits, only someone who could get in is actually sent anything, and everyone gets
 * the same answer after the same least wait, even when no email could be sent.
 *
 * "Could get in" means an entry in allowedUsers: the invite list, which a redeemed invite code also
 * writes to and which the website and auth-session.js check at sign-in. A Firebase account that
 * isn't on it would only be signed straight back out.
 */
const { Timestamp } = require('firebase-admin/firestore');
const { getTrustedClientIp, limitKey } = require('./otp');
const { normalizeEmail, isEmail } = require('./invite-codes');
const { safeEmailLinkPath } = require('./return-path');
const { signInLinkEmail } = require('./sms-text');

const SITE_ORIGIN = 'https://transitstats.fyi';
const LIMITS_COLLECTION = 'signInEmailLimits';
const LIMIT_WINDOW_MS = 60 * 60 * 1000;
const EMAIL_HOURLY_LIMIT = 5;
const IP_HOURLY_LIMIT = 20;
// Longer than a normal send, so how long the answer takes doesn't give an account away.
const LEAST_WAIT_MS = 2000;

const emailLimitId = email => `email-${limitKey(email)}`;

function createSignInEmailHandler({
  db, passesTurnstile, sendSignInLink, logger, leastWaitMs = LEAST_WAIT_MS, now = Date.now,
}) {
  /** Counts this request against its email and its IP address. False when either is used up. */
  async function withinLimits(req, email) {
    const limits = [
      [db.collection(LIMITS_COLLECTION).doc(emailLimitId(email)), EMAIL_HOURLY_LIMIT],
      [db.collection(LIMITS_COLLECTION).doc(`ip-${limitKey(getTrustedClientIp(req))}`), IP_HOURLY_LIMIT],
    ];
    return db.runTransaction(async transaction => {
      const recent = [];
      for (const [ref] of limits) {
        const snapshot = await transaction.get(ref);
        const sentAt = snapshot.exists ? snapshot.data().sentAt : [];
        recent.push((Array.isArray(sentAt) ? sentAt : []).filter(value => Number(value) > now() - LIMIT_WINDOW_MS));
      }
      if (limits.some(([, most], i) => recent[i].length >= most)) return false;
      limits.forEach(([ref], i) => transaction.set(ref, {
        sentAt: [...recent[i], now()], updatedAt: Timestamp.now(),
      }));
      return true;
    });
  }

  async function sendIfAllowed(email, returnPath, traceId) {
    if (!(await db.collection('allowedUsers').doc(email).get()).exists) return;
    const sent = await sendSignInLink(email, {
      url: `${SITE_ORIGIN}${safeEmailLinkPath(returnPath)}`,
      message: signInLinkEmail,
    });
    logger.info('Sign-in link requested', { sent, traceId }, traceId);
  }

  return async function handleRequestSignInLink(req, res, traceId) {
    const email = normalizeEmail(req.body?.email);
    if (!isEmail(email)) {
      res.status(400).json({ error: 'Enter a valid email address.', code: 'invalid-email' });
      return;
    }
    if (!(await passesTurnstile(req, res, traceId))) return;
    if (!(await withinLimits(req, email))) {
      logger.warn('Sign-in link blocked: hourly limit reached', { traceId }, traceId);
      res.status(429).json({ error: 'Too many sign-in emails. Try again in an hour.' });
      return;
    }
    // Any failure from here on is logged but answered the same: an error would mark a real account.
    await Promise.all([
      sendIfAllowed(email, req.body?.returnPath, traceId).catch(error => {
        logger.error('Sign-in link request failed', { reason: String(error?.code || 'unknown'), traceId }, traceId);
      }),
      new Promise(resolve => setTimeout(resolve, leastWaitMs)),
    ]);
    res.status(200).json({ success: true });
  };
}

module.exports = {
  createSignInEmailHandler, emailLimitId, LIMITS_COLLECTION, EMAIL_HOURLY_LIMIT, IP_HOURLY_LIMIT,
};
