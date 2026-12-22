/**
 * The IANA time zone an agency runs in: the shared table first, then the saved lookups, then Claude.
 */
const logger = require('./logger');
const { timezoneForAgency } = require('./constants');
const {
  anthropicApiKey,
  CLAUDE_MODEL,
  CLAUDE_EFFORT,
  SHORT_CALL_OPTIONS,
  getClient,
  claudeErrorKind,
  finishedText,
} = require('./claude-client');

// Output caps include the model's own reasoning, so they sit well above the short replies expected.
const MAX_TOKENS_TIMEZONE = 1000;

// Ambiguous agency names that should never be cached — Claude looks them up fresh each time
const AMBIGUOUS_AGENCIES = new Set(['MTA', 'Metro', 'Transit']);

const TIMEZONE_SCHEMA = {
  type: 'object',
  properties: { timezone: { type: 'string' } },
  required: ['timezone'],
  additionalProperties: false,
};

/**
 * True when the runtime recognises the string as an IANA time zone.
 * @param {string} timeZone
 * @returns {boolean}
 */
function isValidTimeZone(timeZone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Look up the IANA timezone for a transit agency.
 * Checks the shared agency table (constants.js) first, then Firestore cache, then asks Claude.
 * Caches Claude results to Firestore so each agency is only looked up once.
 * @param {string} agency
 * @returns {Promise<string>} IANA timezone string (e.g. 'America/Los_Angeles')
 */
async function lookupAgencyTimezone(agency, traceId = null) {
  if (!agency) return 'America/Toronto';

  // Normalize first so aliases always resolve to canonical names
  const { normalizeAgency } = require('./utils');
  const canonical = normalizeAgency(agency);

  // 1. Shared agency table (constants.js AGENCY_TIMEZONE)
  const known = timezoneForAgency(canonical);
  if (known) return known;

  // 2. Firestore cache (skip for ambiguous names — they can't be cached safely)
  const { getFirestore, FieldValue } = require('firebase-admin/firestore');
  const db = getFirestore();
  const isAmbiguous = AMBIGUOUS_AGENCIES.has(canonical);
  if (!isAmbiguous) {
    try {
      const doc = await db.collection('agencyTimezones').doc(canonical).get();
      if (doc.exists && doc.data().timezone) return doc.data().timezone;
    } catch (e) {
      logger.error('agencyTimezones cache read error', { error: e.message }, traceId);
    }
  }

  // 3. Ask Claude
  const apiKey = anthropicApiKey.value();
  if (!apiKey) return 'America/Toronto';

  try {
    const message = await getClient(apiKey).messages.create({
      model: CLAUDE_MODEL,
      max_tokens: MAX_TOKENS_TIMEZONE,
      output_config: {
        effort: CLAUDE_EFFORT,
        format: { type: 'json_schema', schema: TIMEZONE_SCHEMA },
      },
      messages: [{
        role: 'user',
        content: `What is the IANA timezone for the public transit agency "${canonical}"? ` +
          `Reply with only the IANA timezone string (e.g. America/Los_Angeles), nothing else.`,
      }],
    }, SHORT_CALL_OPTIONS);
    const raw = finishedText(message, 'timezone', traceId);
    const parsed = raw ? JSON.parse(raw) : null;
    const tz = parsed && typeof parsed.timezone === 'string' ?
      parsed.timezone.trim().replace(/['"]/g, '') :
      '';

    // Only a real IANA zone is used or cached; anything else falls back below.
    if (tz && tz.includes('/') && isValidTimeZone(tz)) {
      if (!isAmbiguous) {
        await db.collection('agencyTimezones').doc(canonical).set({
          timezone: tz,
          discoveredAt: FieldValue.serverTimestamp(),
        });
        logger.info('Agency timezone discovered and cached', { agency: canonical, timezone: tz }, traceId);
      } else {
        logger.info('Agency timezone resolved (not cached, ambiguous)', { agency: canonical, timezone: tz }, traceId);
      }
      return tz;
    }
  } catch (e) {
    logger.error('Agency timezone Claude lookup error', { kind: claudeErrorKind(e), error: e.message }, traceId);
  }

  return 'America/Toronto';
}

module.exports = {
  lookupAgencyTimezone,
  isValidTimeZone,
};
