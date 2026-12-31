/**
 * Gemini AI helper for stop-sign photos, plus the recent-trips summary and date helper used for the ASK prompt.
 * Trip text parsing, ASK answers and agency time zones are called through claude.js.
 */
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { defineSecret } = require('firebase-functions/params');
const logger = require('./logger');
const { routeGroups } = require('./trip-stats');
const { askStopNames } = require('./stop-display');
const { timezoneForAgency } = require('./agency-timezones');

const geminiApiKey = defineSecret('GEMINI_API_KEY');
// Google reroutes retired model names to another model without an error; logPhotoUsage warns when that happens.
const GEMINI_MODEL = 'gemini-3.5-flash-lite';

function getTimezoneDateParts(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    weekday: 'long',
  }).formatToParts(date).reduce((acc, part) => {
    if (part.type !== 'literal') acc[part.type] = part.value;
    return acc;
  }, {});

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: parts.weekday,
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

/**
 * Retry helper with exponential backoff
 * @param {Function} fn - Function to retry
 * @param {number} maxRetries - Maximum number of retries
 * @param {number} baseDelay - Initial delay in milliseconds
 * @returns {Promise<any>} Result of function
 */
async function retryWithBackoff(fn, maxRetries = 3, baseDelay = 1000, traceId = null) {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const isLastAttempt = attempt === maxRetries - 1;

      // Don't retry on permanent errors
      if (error.message && (
        error.message.includes('API key') ||
        error.message.includes('unauthorized') ||
        error.message.includes('no longer available') ||
        error.message.includes('404') ||
        (error.message.includes('invalid') && !error.message.includes('invalid response'))
      )) {
        throw error;
      }

      if (isLastAttempt) {
        throw error;
      }

      // Exponential backoff: 1s, 2s, 4s
      const delay = baseDelay * Math.pow(2, attempt);
      logger.info('Gemini retrying', { attempt: attempt + 1, maxRetries, delayMs: delay }, traceId);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

/**
 * Aggregate trip data into summary stats for AI context
 * @param {Array} trips - List of trip objects
 * @param {string} [defaultTimezone]
 * @param {Function} [resolveStop] - stop resolver (claude.loadAskStopResolver); spellings of
 *   one stop then group as one, under its shown name. Without it, stops group as typed.
 * @returns {object} Aggregated stats
 */
function aggregateTripStats(trips, defaultTimezone = 'America/Toronto', resolveStop = null) {
  // Only ASK reads these stats, so stops carry the names it is told (stop-display.js).
  const { label, display, short } = askStopNames(trips, resolveStop);
  const recentStops = new Set();
  const stopName = (trip, side) => {
    const stop = label(trip, side);
    return stop ? display(stop.label) : 'Unknown';
  };
  const routeMap = {};
  const pairMap = {};
  const boardingStopMap = {};
  const exitStopMap = {};
  const hourMap = {};
  const dayOfWeekMap = {};
  let windowStart = null;
  let windowEnd = null;

  const { of: routeOf } = routeGroups(trips);

  trips.forEach((trip) => {
    const group = routeOf(trip);
    const route = group ? (group.agency ? `${group.name} (${group.agency})` : group.name) : 'Unknown';
    const dur = trip.duration || 0;
    ['boarding', 'exit'].forEach((side) => {
      const stop = label(trip, side);
      if (stop) recentStops.add(short(stop.label));
    });
    const startStop = stopName(trip, 'boarding');
    const endStop = stopName(trip, 'exit');
    const pairKey = `${startStop} → ${endStop}`;

    // Respect per-trip timezone, then the agency's, then the provided default
    const tripTimezone = trip.timezone || timezoneForAgency(trip.agency) || defaultTimezone;

    if (!routeMap[route]) routeMap[route] = { count: 0, durations: [] };
    routeMap[route].count++;
    if (dur > 0) routeMap[route].durations.push(dur);

    if (!pairMap[pairKey]) pairMap[pairKey] = { route, count: 0, durations: [] };
    pairMap[pairKey].count++;
    if (dur > 0) pairMap[pairKey].durations.push(dur);

    if (startStop !== 'Unknown') {
      boardingStopMap[startStop] = (boardingStopMap[startStop] || 0) + 1;
    }
    if (endStop !== 'Unknown') {
      exitStopMap[endStop] = (exitStopMap[endStop] || 0) + 1;
    }

    if (trip.startTime) {
      const date = trip.startTime.toDate ? trip.startTime.toDate() : new Date(trip.startTime);
      const parts = getTimezoneDateParts(date, tripTimezone);
      hourMap[parts.hour] = (hourMap[parts.hour] || 0) + 1;
      dayOfWeekMap[parts.weekday] = (dayOfWeekMap[parts.weekday] || 0) + 1;
      if (!windowStart || date < windowStart) windowStart = date;
      if (!windowEnd || date > windowEnd) windowEnd = date;
    }
  });

  const avg = (arr) => arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null;

  const routeStats = Object.entries(routeMap).map(([route, data]) => ({
    route,
    count: data.count,
    avgDuration: avg(data.durations),
    minDuration: data.durations.length ? Math.min(...data.durations) : null,
    maxDuration: data.durations.length ? Math.max(...data.durations) : null,
  })).sort((a, b) => b.count - a.count).slice(0, 10);

  const pairStats = Object.entries(pairMap).map(([pair, data]) => ({
    pair,
    route: data.route,
    count: data.count,
    avgDuration: avg(data.durations),
    minDuration: data.durations.length ? Math.min(...data.durations) : null,
    maxDuration: data.durations.length ? Math.max(...data.durations) : null,
  })).sort((a, b) => b.count - a.count).slice(0, 20);

  const boardingStops = Object.entries(boardingStopMap)
    .map(([stop, count]) => ({ stop, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const exitStops = Object.entries(exitStopMap)
    .map(([stop, count]) => ({ stop, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const timeOfDay = { morning: 0, midday: 0, afternoon: 0, evening: 0, night: 0 };
  Object.entries(hourMap).forEach(([hour, count]) => {
    const h = parseInt(hour);
    if (h >= 6 && h <= 9) timeOfDay.morning += count;
    else if (h >= 10 && h <= 14) timeOfDay.midday += count;
    else if (h >= 15 && h <= 18) timeOfDay.afternoon += count;
    else if (h >= 19 && h <= 22) timeOfDay.evening += count;
    else timeOfDay.night += count;
  });

  // A plain list with no counts, so it always takes the short names.
  const allStops = Array.from(recentStops).sort();

  return {
    total: trips.length,
    routeStats, pairStats, boardingStops, exitStops, timeOfDay, allStops,
    dayOfWeek: dayOfWeekMap,
    windowStart: windowStart ? windowStart.toLocaleDateString('en-CA', { timeZone: defaultTimezone }) : null,
    windowEnd: windowEnd ? windowEnd.toLocaleDateString('en-CA', { timeZone: defaultTimezone }) : null,
  };
}

/**
 * Construct stop input from an AI parse result
 * Prefer stop_id (code) if available, otherwise stop_name
 * @param {object} result - AI parse result object
 * @returns {string|null} Stop input string or null
 */
function constructStopInput(result) {
  if (!result) return null;
  return result.stop_id || result.stop_name || null;
}

// Numbers riders text TO for stop times (e.g. TTC poles: "Text 11985 to 898882").
// The texting number is never the stop code, however often the model returns it as one.
const TEXTING_NUMBERS = new Set(['898882']);

/** A stop code worth keeping, or null when the value is a texting number or a phone number (10+ digits). */
function acceptableStopCode(code) {
  if (code === null || code === undefined) return null;
  const value = String(code).trim();
  if (!value) return null;
  const digits = value.replace(/\D/g, '');
  if (TEXTING_NUMBERS.has(digits) || digits.length >= 10) return null;
  return value;
}

// A written-out phone number ("416-555-0123", "(416) 555-0123"), so its pieces
// aren't taken for stop codes.
const WRITTEN_PHONE = /\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/g;

/** First number (3+ digits) in a focused-pass reply that could be a stop code, or null. */
function stopCodeFromFocusedText(text) {
  for (const match of String(text || '').replace(WRITTEN_PHONE, ' ').match(/\d{3,}/g) || []) {
    const code = acceptableStopCode(match);
    if (code) return code;
  }
  return null;
}

/** Log the tokens one photo call used, and warn if Google answered with a model other than the one named. */
function logPhotoUsage(response, pass, traceId) {
  const usage = response.usageMetadata || {};
  const served = response.modelVersion || null;
  logger.info('Gemini photo usage', {
    pass,
    model: served || GEMINI_MODEL,
    inputTokens: usage.promptTokenCount ?? null,
    outputTokens: usage.candidatesTokenCount ?? null,
    thinkingTokens: usage.thoughtsTokenCount ?? 0,
  }, traceId);
  if (served && !served.startsWith(GEMINI_MODEL)) {
    logger.warn('Gemini answered with a different model', { asked: GEMINI_MODEL, served }, traceId);
  }
}

/**
 * Parse a transit stop sign photo and extract stop/route information.
 * @param {string} imageBase64 - Base64-encoded image data
 * @param {string} mimeType - Image MIME type (e.g. 'image/jpeg')
 * @returns {Promise<{stopCode: string|null, stopName: string|null, routes: Array<{route: string, agency: string|null}>}|null>}
 */
async function parseStopSignImage(imageBase64, mimeType, traceId = null) {
  const genAI = new GoogleGenerativeAI(geminiApiKey.value());
  const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });

  const prompt = `Analyze this photo of a transit stop sign, pole, or shelter. Extract stop information and return ONLY valid JSON with no other text:
{
  "stopCode": "numeric stop ID or code if visible (often on 'Next Vehicle' or 'SMS' stickers, e.g. 'Text 12345'), otherwise null",
  "stopName": "intersection, station name, or landmark if visible, otherwise null",
  "routes": [
    { "route": "route identifier as a string (e.g. '510', 'Line 1', 'Blue')", "agency": "transit agency name if determinable, otherwise null" }
  ]
}

Rules:
1. Only include routes clearly visible on the signage.
2. If multiple route numbers are shown, list all of them.
3. For stop codes, look for numeric IDs of any length (typically 3-6 digits, e.g. '110', '8128', '11985'), especially near 'Next Vehicle' or text-messaging instructions. The number you text TO is not the stop code: in "Text 11985 to 898882" the stop code is 11985, not 898882.
4. If no transit stop information is found, return null.`;

  const result = await retryWithBackoff(async () => {
    return model.generateContent([
      { inlineData: { data: imageBase64, mimeType } },
      { text: prompt },
    ]);
  }, 3, 1000, traceId);

  logPhotoUsage(result.response, 'full', traceId);

  const text = result.response.text().trim();
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return null;

  let parsed;
  try {
    parsed = JSON.parse(jsonMatch[0]);
    if (!parsed || !Array.isArray(parsed.routes)) return null;
    parsed.routes = parsed.routes.filter(r => r.route && typeof r.route === 'string');
    if (parsed.routes.length === 0) return null;
  } catch {
    return null;
  }

  // A texting number or phone number returned as the code counts as missing, so
  // the focused second pass below still runs.
  parsed.stopCode = acceptableStopCode(parsed.stopCode);

  // If routes were found but stop code is missing, do a focused second pass
  // specifically looking for the small "Next Vehicle" SMS sticker text.
  if (!parsed.stopCode) {
    try {
      const focusedPrompt = `Look carefully at this transit stop pole photo. Find any small sticker or label with the words "Next Vehicle", "Text stop", or "SMS". These stickers contain a short numeric stop code (usually 4-6 digits) and the number you text TO (e.g. "Text 11985 to 898882" — the stop code would be 11985). The number you text TO is not the stop code. Return ONLY the numeric stop code as plain text, or the word null if you cannot find one.`;
      const focusedResult = await retryWithBackoff(async () => {
        return model.generateContent([
          { inlineData: { data: imageBase64, mimeType } },
          { text: focusedPrompt },
        ]);
      }, 3, 1000, traceId);
      logPhotoUsage(focusedResult.response, 'stop-code', traceId);
      const focusedText = focusedResult.response.text().trim();
      const focusedCode = stopCodeFromFocusedText(focusedText);
      if (focusedCode) parsed.stopCode = focusedCode;
    } catch {
      // Non-fatal — proceed without stop code
    }
  }

  return parsed;
}

module.exports = {
  getTimezoneDateParts,
  retryWithBackoff,
  aggregateTripStats,
  constructStopInput,
  parseStopSignImage,
};
