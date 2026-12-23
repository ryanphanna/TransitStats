/**
 * Rate limiting, idempotency, and deduplication
 */
const crypto = require('crypto');
const { db, FieldValue, Timestamp } = require('./core');
const logger = require('../logger');
const { tripDayKey } = require('../trip-stats');

// Reply texts one number can draw per Toronto calendar day. A single "limit
// reached" notice follows the last one. Admins are exempt (lib/reply-limit.js).
const DAILY_REPLY_LIMIT = 50;
// Extra replies per day past that limit, only for a text that started or ended
// no ride, so the rider knows to answer or retry. Bounded so it can't be farmed.
const DAILY_UNSAVED_RIDE_REPLY_LIMIT = 10;

async function isRateLimited(phoneNumber) {
  if (process.env.TS_TEST_MODE) return false;
  const rateLimitRef = db.collection('rateLimits').doc(phoneNumber);
  const doc = await rateLimitRef.get();
  const now = new Date();

  const windowMs = 60 * 1000;
  const maxRequests = 8;

  // The doc also holds the daily reply count (countReply), so writes here merge,
  // and it can exist without this window's fields.
  if (!doc.exists) {
    await rateLimitRef.set({
      count: 1,
      resetAt: Timestamp.fromDate(new Date(now.getTime() + windowMs)),
    }, { merge: true });
    return false;
  }

  const data = doc.data();
  const resetAt = data.resetAt?.toDate();

  if (!resetAt || now >= resetAt) {
    await rateLimitRef.set({
      count: 1,
      resetAt: Timestamp.fromDate(new Date(now.getTime() + windowMs)),
    }, { merge: true });
    return false;
  }

  if (data.count >= maxRequests) {
    logger.warn('Rate limit exceeded: too many requests within 1 minute', { phoneNumber, count: data.count });
    return true;
  }

  await rateLimitRef.update({ count: FieldValue.increment(1) });
  return false;
}

/**
 * Count one reply text to a number for today (Toronto). In a transaction, so
 * of any number of overlapping replies exactly one gets 'last'.
 * @param {string} phoneNumber
 * @param {object} [options]
 * @param {boolean} [options.rideNotSaved] - no ride was started or ended without
 *   this reply, so it may use the extra allowance past the limit
 * @returns {Promise<'send'|'last'|'mute'>} 'last' for the reply that reaches
 *   the limit, 'mute' once nothing more may be sent
 */
async function countReply(phoneNumber, { rideNotSaved = false, now = new Date() } = {}) {
  const ref = db.collection('rateLimits').doc(phoneNumber);
  const day = tripDayKey(now, 'America/Toronto');
  return db.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data() || {};
    const sameDay = data.replyDay === day;
    const used = sameDay ? data.replyCount || 0 : 0;
    const extra = sameDay ? data.extraReplyCount || 0 : 0;
    if (used < DAILY_REPLY_LIMIT) {
      tx.set(ref, { replyDay: day, replyCount: used + 1, extraReplyCount: extra }, { merge: true });
      return used + 1 < DAILY_REPLY_LIMIT ? 'send' : 'last';
    }
    if (!rideNotSaved || extra >= DAILY_UNSAVED_RIDE_REPLY_LIMIT) return 'mute'; // writes nothing
    tx.set(ref, { extraReplyCount: extra + 1 }, { merge: true });
    return 'send';
  });
}

async function isGeminiRateLimited(phoneNumber, isPremium = false, isAdmin = false) {
  if (isAdmin) return false;
  const limit = isPremium ? 50 : 10;
  const rateLimitRef = db.collection('geminiRateLimits').doc(phoneNumber);
  const doc = await rateLimitRef.get();
  const now = new Date();

  if (!doc.exists) {
    await rateLimitRef.set({
      count: 1,
      resetAt: Timestamp.fromDate(new Date(now.getTime() + 60 * 60 * 1000)),
    });
    return false;
  }

  const data = doc.data();
  const resetAt = data.resetAt.toDate();

  if (now >= resetAt) {
    await rateLimitRef.set({
      count: 1,
      resetAt: Timestamp.fromDate(new Date(now.getTime() + 60 * 60 * 1000)),
    });
    return false;
  }

  if (data.count >= limit) {
    logger.info('Gemini rate limit exceeded', { From: phoneNumber, isPremium, isAdmin });
    return true;
  }

  await rateLimitRef.update({ count: FieldValue.increment(1) });
  return false;
}

async function shouldRespondToUnknown(phoneNumber) {
  const unknownRef = db.collection('unknownNumbers').doc(phoneNumber);
  const doc = await unknownRef.get();
  const now = new Date();

  if (!doc.exists) {
    await unknownRef.set({
      firstMessageAt: FieldValue.serverTimestamp(),
      messageCount: 1,
      resetAt: Timestamp.fromDate(new Date(now.getTime() + 60 * 60 * 1000)),
    });
    return true;
  }

  const data = doc.data();
  const resetAt = data.resetAt.toDate();

  if (now >= resetAt) {
    await unknownRef.set({
      firstMessageAt: FieldValue.serverTimestamp(),
      messageCount: 1,
      resetAt: Timestamp.fromDate(new Date(now.getTime() + 60 * 60 * 1000)),
    });
    return true;
  }

  await unknownRef.update({ messageCount: FieldValue.increment(1) });
  console.log('Ignoring repeat message from unknown number');
  return false;
}

async function checkIdempotency(messageSid) {
  if (process.env.TS_TEST_MODE) return false;
  if (!messageSid) return false;
  const msgRef = db.collection('processedMessages').doc(messageSid);
  try {
    await msgRef.create({
      processedAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromDate(new Date(Date.now() + 3600000)),
    });
    return false;
  } catch (e) {
    if (e.code === 6) return true;
    throw e;
  }
}

const senderKey = (phoneNumber) => crypto.createHash('sha256').update(String(phoneNumber)).digest('hex');

async function checkContentDuplicate(phoneNumber, body) {
  if (process.env.TS_TEST_MODE) return false;
  if (!phoneNumber || !body) return false;
  const key = crypto.createHash('sha256').update(phoneNumber + '|' + body).digest('hex');
  const sender = senderKey(phoneNumber);
  const ref = db.collection('processedMessages').doc('content_' + key);
  // Wide enough to absorb carrier-level SMS retries on spotty signal (subway,
  // tunnels, inclines), which can redeliver the same text a couple minutes
  // late with a new MessageSid, bypassing checkIdempotency.
  const WINDOW_MS = 300000;

  try {
    await ref.create({
      sender,
      processedAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromDate(new Date(Date.now() + WINDOW_MS)),
    });
    return false;
  } catch (e) {
    if (e.code === 6) {
      const doc = await ref.get();
      if (doc.exists) {
        const processedAt = doc.data().processedAt?.toDate?.();
        if (processedAt && (Date.now() - processedAt.getTime()) < WINDOW_MS) return true;
        await ref.set({
          sender,
          processedAt: FieldValue.serverTimestamp(),
          expiresAt: Timestamp.fromDate(new Date(Date.now() + WINDOW_MS)),
        });
      }
      return false;
    }
    throw e;
  }
}

/**
 * Undo checkIdempotency / checkContentDuplicate for a message whose processing threw, so the
 * retry (same MessageSid) or the rider's resend (same text) is processed instead of dropped.
 * Best effort: never throws.
 */
async function releaseDedupeMarkers(messageSid, phoneNumber, body, { sid = true, content = true } = {}) {
  if (process.env.TS_TEST_MODE) return;
  try {
    if (sid && messageSid) {
      await db.collection('processedMessages').doc(messageSid).delete();
    }
    if (content && phoneNumber && body) {
      const key = crypto.createHash('sha256').update(phoneNumber + '|' + body).digest('hex');
      await db.collection('processedMessages').doc('content_' + key).delete();
    }
  } catch (e) {
    console.warn('Could not release dedupe markers:', e.message);
  }
}

/**
 * After DISCARD, the rider's earlier texts may be sent again: texting the same ride afterwards is a
 * fresh start, not the carrier repeating itself. The DISCARD's own marker stays, so a repeat of it
 * can't delete the new ride. Best effort: never throws.
 */
async function forgetEarlierTexts(phoneNumber, body) {
  if (process.env.TS_TEST_MODE) return;
  try {
    const own = 'content_' + crypto.createHash('sha256').update(phoneNumber + '|' + body).digest('hex');
    const snap = await db.collection('processedMessages').where('sender', '==', senderKey(phoneNumber)).limit(50).get();
    await Promise.all(snap.docs.filter(doc => doc.id !== own).map(doc => doc.ref.delete()));
  } catch (e) {
    console.warn('Could not forget earlier texts:', e.message);
  }
}

module.exports = {
  forgetEarlierTexts,
  DAILY_REPLY_LIMIT,
  DAILY_UNSAVED_RIDE_REPLY_LIMIT,
  countReply,
  releaseDedupeMarkers,
  isRateLimited,
  isGeminiRateLimited,
  shouldRespondToUnknown,
  checkIdempotency,
  checkContentDuplicate,
};
