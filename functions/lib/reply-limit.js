/**
 * Daily limit on reply texts (each one costs money). Only the reply is muted:
 * the text that asked for it has been processed as usual. A reply sent with
 * { rideNotSaved: true } (a question or a rejection that left no ride started
 * or ended) gets a small extra allowance past the limit.
 *
 * The dispatcher runs each inbound text inside limitReplies(), so only answers
 * to texts are counted. Sign-in and phone-link codes, the welcome text and web
 * requests are sent outside it and are never counted or muted.
 */
const { AsyncLocalStorage } = require('async_hooks');
const logger = require('./logger');

const textContext = new AsyncLocalStorage();

/** Run fn with its reply texts counted against the recipient's daily limit. */
function limitReplies(fn) {
  return textContext.run(true, fn);
}

/** Run fn with its reply texts neither counted nor muted (HELP). */
function withoutReplyLimit(fn) {
  return textContext.run(false, fn);
}

/**
 * What to do with a reply about to be sent to this number: 'send' it, send it
 * as the 'last' one (the notice follows), or 'mute' it. Any failure means
 * 'send', so a database hiccup never mutes a rider.
 */
async function replyVerdict(phoneNumber, { rideNotSaved = false } = {}) {
  if (!textContext.getStore()) return 'send';
  // Test runs send many texts from one number; only the limit's own tests count them.
  if (process.env.TS_TEST_MODE && !process.env.TS_TEST_REPLY_LIMIT) return 'send';
  try {
    // Loaded here so that requiring this file touches no database.
    const { countReply, getUserByPhone, isEmailAdmin } = require('./db');
    const verdict = await countReply(phoneNumber, { rideNotSaved });
    if (verdict === 'send') return 'send';
    // Looked up only past the limit, so ordinary replies cost no extra read.
    const link = await getUserByPhone(phoneNumber);
    if (link && await isEmailAdmin(link.email)) return 'send';
    // The notice speaks of saved trips, so an unlinked number gets none.
    if (!link && verdict === 'last') return 'send';
    return verdict;
  } catch (error) {
    logger.error('Reply limit check failed, sending anyway', {
      to: logger.maskPhone(phoneNumber), error: error?.message,
    });
    return 'send';
  }
}

module.exports = { limitReplies, withoutReplyLimit, replyVerdict };
