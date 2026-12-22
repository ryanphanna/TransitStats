/**
 * What every Claude call shares: the API key, model, one client, and how a reply is read.
 * Used by claude.js, claude-ask.js and agency-timezone.js.
 */
const Anthropic = require('@anthropic-ai/sdk');
const { defineSecret } = require('firebase-functions/params');
const logger = require('./logger');

const anthropicApiKey = defineSecret('ANTHROPIC_API_KEY');
const CLAUDE_MODEL = 'claude-haiku-5-5';
// Effort is set on every request: "low" is what the comparison test measured for these short tasks.
const CLAUDE_EFFORT = 'low';

// Time limits. The sms and api functions run with the default 60 s limit, and a
// timed-out attempt is retried, so the worst case per call is about
// timeout x (maxRetries + 1) plus a short backoff.
// Trip parsing and time zone lookups: about 17 s at worst, which leaves the
// rule-based fallback time to run and reply.
const SHORT_CALL_OPTIONS = { timeout: 8000, maxRetries: 1 };

let cachedClient = null;
let cachedClientKey = null;

/**
 * One client per API key. The SDK retries rate limits, server errors and
 * connection failures itself. Every call passes its own timeout and retry
 * count (see the time limits above); the values here are only a backstop.
 * @param {string} apiKey
 * @returns {Anthropic}
 */
function getClient(apiKey) {
  if (!cachedClient || cachedClientKey !== apiKey) {
    cachedClient = new Anthropic({ apiKey, maxRetries: 2, timeout: 20000 });
    cachedClientKey = apiKey;
  }
  return cachedClient;
}

/**
 * Short label for a failed Claude call, for logs.
 * @param {Error} error
 * @returns {string}
 */
function claudeErrorKind(error) {
  if (error instanceof Anthropic.AuthenticationError) return 'auth';
  if (error instanceof Anthropic.PermissionDeniedError) return 'permission';
  if (error instanceof Anthropic.BadRequestError) return 'bad_request';
  if (error instanceof Anthropic.RateLimitError) return 'rate_limit';
  if (error instanceof Anthropic.APIUserAbortError) return 'deadline';
  if (error instanceof Anthropic.APIConnectionTimeoutError) return 'timeout';
  if (error instanceof Anthropic.APIConnectionError) return 'connection';
  if (error instanceof Anthropic.APIError) return `api_${error.status}`;
  return 'error';
}

/**
 * Text of a finished reply, or null when the model stopped for any other
 * reason (refusal, cut off at max_tokens, etc.).
 * @param {object} message - Claude Messages API response
 * @param {string} feature - Label for logs
 * @returns {string|null}
 */
function finishedText(message, feature, traceId = null) {
  if (message.stop_reason !== 'end_turn') {
    logger.error('Claude reply not usable', {
      feature,
      stopReason: message.stop_reason,
      category: message.stop_details ? message.stop_details.category : undefined,
    }, traceId);
    return null;
  }
  return message.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();
}

module.exports = {
  anthropicApiKey,
  CLAUDE_MODEL,
  CLAUDE_EFFORT,
  SHORT_CALL_OPTIONS,
  getClient,
  claudeErrorKind,
  finishedText,
};
