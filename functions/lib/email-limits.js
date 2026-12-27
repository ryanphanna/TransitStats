/**
 * How many emails someone can have sent, counted over the last hour. Sign-in links and text codes
 * have separate counters, so using up one never blocks the other. Counters are kept under a hash.
 */
const { Timestamp } = require('firebase-admin/firestore');
const { limitKey } = require('./otp');

const LIMITS_COLLECTION = 'emailLimits';
const LIMIT_WINDOW_MS = 60 * 60 * 1000;
const LINK_HOURLY_LIMIT = 5;
const CODE_HOURLY_LIMIT = 5;
// High, because a whole campus, office or mobile network can share one address.
const IP_HOURLY_LIMIT = 60;

const emailKey = email => limitKey(String(email || '').trim().toLowerCase());
const linkLimitId = email => `link-${emailKey(email)}`;
const codeLimitId = email => `code-${emailKey(email)}`;

/**
 * Counts one request against every counter given, or against none of them if any is used up.
 * @param {object} db
 * @param {Array<[string, number]>} counters - document id and the most allowed in an hour
 * @returns {Promise<boolean>} whether the request is within the limits
 */
async function countRequest(db, counters, now = Date.now()) {
  const limits = counters.map(([id, most]) => ({ ref: db.collection(LIMITS_COLLECTION).doc(id), most }));
  return db.runTransaction(async transaction => {
    for (const limit of limits) {
      const snapshot = await transaction.get(limit.ref);
      const sentAt = snapshot.exists ? snapshot.data().sentAt : [];
      limit.recent = (Array.isArray(sentAt) ? sentAt : []).filter(value => Number(value) > now - LIMIT_WINDOW_MS);
    }
    if (limits.some(({ recent, most }) => recent.length >= most)) return false;
    limits.forEach(({ ref, recent }) => transaction.set(ref, {
      sentAt: [...recent, now], updatedAt: Timestamp.now(),
    }));
    return true;
  });
}

const countLinkRequest = (db, email, ip, now) => countRequest(db, [
  [linkLimitId(email), LINK_HOURLY_LIMIT], [`ip-${limitKey(ip)}`, IP_HOURLY_LIMIT],
], now);

/** Has its own counter, so opening links never uses up asking for them. */
const countLinkLookup = (db, ip, now) => countRequest(db, [[`lookup-${limitKey(ip)}`, IP_HOURLY_LIMIT]], now);

/** For every emailed code: REGISTER, invite confirmation and unlock. */
const countCodeRequest = (db, email, now) => countRequest(db, [[codeLimitId(email), CODE_HOURLY_LIMIT]], now);

/** Every counter kept for one email, for account deletion. */
const emailLimitRefs = (db, email) => [linkLimitId(email), codeLimitId(email)]
  .map(id => db.collection(LIMITS_COLLECTION).doc(id));

module.exports = {
  countLinkRequest, countLinkLookup, countCodeRequest, emailLimitRefs, linkLimitId, codeLimitId,
  LINK_HOURLY_LIMIT, CODE_HOURLY_LIMIT, IP_HOURLY_LIMIT,
};
