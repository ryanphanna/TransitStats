/**
 * Claude AI helper functions: trip text parsing, plus ASK answers (claude-ask.js) and agency time zones
 * (agency-timezone.js), which callers import from here.
 * Stop-sign photo reading stays on Gemini (gemini.js).
 */
const { VALID_INTENTS, VALID_SENTIMENTS } = require('./constants');
const logger = require('./logger');
const {
  anthropicApiKey,
  CLAUDE_MODEL,
  CLAUDE_EFFORT,
  SHORT_CALL_OPTIONS,
  getClient,
  claudeErrorKind,
  finishedText,
} = require('./claude-client');
const {
  answerQueryWithClaude,
  buildQueryToolExecutors,
  QUERY_TOOLS,
  loadAskStopResolver,
  ASK_PRESTO_FIELDS,
} = require('./claude-ask');
const { lookupAgencyTimezone } = require('./agency-timezone');

// Output caps include the model's own reasoning, so they sit well above the short replies expected.
const MAX_TOKENS_PARSE = 2000;

/**
 * Sanitize AI output to prevent prompt injection attacks and invalid data.
 * @param {object} parsed - AI result object
 * @returns {object|null} Sanitized result
 */
function sanitizeParsedOutput(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;

  const MAX_FIELD_LENGTH = 100;

  // Strip HTML tags from a string (recursive to prevent bypass)
  const stripHtml = (str) => {
    if (typeof str !== 'string') return str;
    let oldStr;
    do {
      oldStr = str;
      str = str.replace(/<[^>]*>/g, '');
    } while (str !== oldStr);
    return str.trim();
  };

  // Sanitize and cap a string field
  const sanitizeField = (val, maxLen = MAX_FIELD_LENGTH) => {
    if (val == null) return null;
    if (typeof val !== 'string') return null;
    return stripHtml(val).slice(0, maxLen) || null;
  };

  // Validate intent
  const intent = VALID_INTENTS.includes(parsed.intent) ? parsed.intent : 'OTHER';

  // Validate sentiment
  const sentiment = VALID_SENTIMENTS.includes(parsed.sentiment) ? parsed.sentiment : 'NEUTRAL';

  // Sanitize tags array
  const tags = Array.isArray(parsed.tags) ?
    parsed.tags.filter((t) => typeof t === 'string').map((t) => stripHtml(t).slice(0, 30)).slice(0, 5) :
    [];

  return {
    intent,
    route: sanitizeField(parsed.route, 50),
    stop_name: sanitizeField(parsed.stop_name),
    stop_id: sanitizeField(parsed.stop_id, 20),
    direction: sanitizeField(parsed.direction, 30),
    agency: sanitizeField(parsed.agency, 50),
    vehicle: sanitizeField(parsed.vehicle, 30),
    sentiment,
    tags,
    question: sanitizeField(parsed.question, 300),
    notes: sanitizeField(parsed.notes, 300),
  };
}

const NULLABLE_STRING = { type: ['string', 'null'] };
const TRIP_TEXT_SCHEMA = {
  type: 'object',
  properties: {
    intent: { type: 'string', enum: VALID_INTENTS },
    route: NULLABLE_STRING,
    stop_name: NULLABLE_STRING,
    stop_id: NULLABLE_STRING,
    direction: NULLABLE_STRING,
    agency: NULLABLE_STRING,
    vehicle: NULLABLE_STRING,
    sentiment: { type: 'string', enum: VALID_SENTIMENTS },
    tags: { type: 'array', items: { type: 'string' } },
    question: NULLABLE_STRING,
  },
  required: [
    'intent', 'route', 'stop_name', 'stop_id', 'direction', 'agency', 'vehicle', 'sentiment', 'tags', 'question',
  ],
  additionalProperties: false,
};

/**
 * Parse natural language trip text using Claude
 * @param {string} text - Raw SMS text
 * @returns {Promise<object|null>} Parsed and sanitized data or null if failed
 */
async function parseWithClaude(text, traceId = null) {
  if (process.env.TS_TEST_MODE) return null; // Use heuristic parser in tests
  const apiKey = anthropicApiKey.value();
  if (!apiKey) {
    logger.error('Anthropic API key not configured', {}, traceId);
    return null;
  }

  // Truncate input to prevent prompt injection via very long messages
  const truncatedText = text.length > 500 ? text.slice(0, 500) : text;

  const prompt = `Analyze this SMS from a transit tracker user. Determine the intent and extract data.
    Text: "${truncatedText}"
    
    Possible Intents:
    - START_TRIP: The rider is on a vehicle they just boarded, is boarding or changing to one now, or gives a
      route and a stop as a log entry ("12 from Elm"). Not when they are still waiting for it, missed it, or
      it never came.
    - END_TRIP: The rider's own ride is over. They say they got off or were put off, left the vehicle ("left the
      12 at Elm"), are walking now, or have reached a place ("I'm here, Elm", "here at Elm", "reached Elm").
      Short forms count, with or without a stop ("off", "off at Elm"). So does a text that opens with END or
      STOP as a command and then names a place, whatever else it says. Extract the stop if present.
    - DISCARD_TRIP: The rider wants the active trip cancelled or deleted. Not when a bus or train was cancelled.
    - INCOMPLETE_TRIP: The rider forgot to end their trip earlier.
    - QUERY: The rider is asking a question about their history.
    - OTHER: Everything else, including comments about a ride: how it is going, what the vehicle, the driver
      or other people did, waiting, a closed stop, something left behind on board, and getting off or arriving that is still to come
      ("almost", "soon", "next", "about to", "going to").

    Go by what the rider themselves did; a text that names nobody is about the rider. If they got on or got
    off, that decides the intent, even when the text also complains, explains why, or says how long they waited.
    If they only describe the ride, the vehicle or the stop, it is a comment (OTHER), even when it names a route
    or a stop. END_TRIP closes the rider's trip at once, so if they are still on board, or you can't tell
    whether they are off yet, choose OTHER.

    Extraction Rules:
    - Direction: Normalize: "Northbound", "Southbound", "Eastbound", "Westbound", "Inbound", "Outbound", "Clockwise", "Counterclockwise", "Up Valley", "Down Valley".
    - Route: Extract ONLY the route identifier explicitly mentioned (e.g., "504", "Line 1", "510a").
      Routes are typically 1-3 digits or "Line X". Never infer or guess a route —
      if none is clearly stated, return null.
    - Stop ID: A number explicitly labeled as a stop ("stop 815", "from stop 11986") in the message.
      If ambiguous, prefer stop_name over stop_id. Never put a route number in stop_id.
    - Stop Name: Extract the full location name.
    - Ignore conversational text: "Just boarded", "I'm on", "taking", etc.
    - Agency: Extract the transit agency name if explicitly mentioned (e.g., "LA Metro", "BART", "TTC").
      If not mentioned, return null — do not guess.
    - Sentiment: Determine if POSITIVE, NEGATIVE, or NEUTRAL.
    - Tags: Extract 1-3 keyword tags (e.g., "crowded", "delayed", "clean").
    - Vehicle: Extract the vehicle number or identifier if explicitly mentioned (e.g. "bus 7109", "car 123", "vehicle 456").

    Examples:
    - "Just boarded Route 1 NB" -> intent: "START_TRIP", route: "1", direction: "Northbound"
    - "B Line Wilshire/Vermont LA Metro" -> intent: "START_TRIP", route: "B", stop_name: "Wilshire/Vermont", agency: "LA Metro"
    - "Crammed 12 from Elm" -> intent: "START_TRIP", route: "12", stop_name: "Elm", tags: ["crowded"]
    - "Changing to the 12 at Elm, what a slow day" -> intent: "START_TRIP", route: "12", stop_name: "Elm"
    - "On the 12 from Elm headed westbound" -> intent: "START_TRIP", route: "12", stop_name: "Elm", direction: "Westbound"
    - "Boarded 510 from Spadina (Vehicle 4412)" -> intent: "START_TRIP", route: "510", stop_name: "Spadina", vehicle: "4412"
    - "Hopped out at Elm" -> intent: "END_TRIP", stop_name: "Elm"
    - "Operator made us all leave at Elm so I'm on foot" -> intent: "END_TRIP", stop_name: "Elm"
    - "Here at Elm station" -> intent: "END_TRIP", stop_name: "Elm station"
    - "Nearly at Elm" -> intent: "OTHER"
    - "Going to get out at Elm" -> intent: "OTHER"
    - "12 turned back early at Elm" -> intent: "OTHER"
    - "Driver made everybody leave the bus" -> intent: "OTHER"
    - "Still waiting on the 12 at Elm" -> intent: "OTHER"
    - "How many trips have I taken in total ever?" -> intent: "QUERY", question: "How many trips have I taken in total ever?"
    - "How many trips have I taken in 2026 so far?" -> intent: "QUERY", question: "How many trips have I taken in 2026 so far?"
    - "How many trips have I made between Queens Park and York University?" -> intent: "QUERY", question: "How many trips have I made between Queens Park and York University?"
    - "How often do I take the 505?" -> intent: "QUERY", question: "How often do I take the 505?"
    - "LMK the number of trips I've taken in the last month" -> intent: "QUERY", question: "LMK the number of trips I've taken in the last month"
    - "What's my most used route?" -> intent: "QUERY", question: "What's my most used route?"
    - "Tell me my stats" -> intent: "QUERY", question: "Tell me my stats"
    - Any message starting with "How many", "How often", "What", "When", "Which", "Tell me", "Show me", or containing a "?" is QUERY, not START_TRIP.

    Return ONLY JSON:
    {
      "intent": "START_TRIP" | "END_TRIP" | "DISCARD_TRIP" | "INCOMPLETE_TRIP" | "QUERY" | "OTHER",
      "route": "string" | null,
      "stop_name": "string" | null,
      "stop_id": "string" | null,
      "direction": "string" | null,
      "agency": "string" | null,
      "vehicle": "string" | null,
      "sentiment": "POSITIVE" | "NEGATIVE" | "NEUTRAL",
      "tags": ["string"],
      "question": "string" | null
    }`;

  try {
    const message = await getClient(apiKey).messages.create({
      model: CLAUDE_MODEL,
      max_tokens: MAX_TOKENS_PARSE,
      output_config: {
        effort: CLAUDE_EFFORT,
        format: { type: 'json_schema', schema: TRIP_TEXT_SCHEMA },
      },
      messages: [{ role: 'user', content: prompt }],
    }, SHORT_CALL_OPTIONS);

    const raw = finishedText(message, 'parse', traceId);
    if (!raw) return null;

    // Sanitize output to prevent prompt injection
    const sanitized = sanitizeParsedOutput(JSON.parse(raw));

    // Log successful API call for monitoring
    logger.info('Claude API call successful', {
      intent: sanitized?.intent,
      hasRoute: !!sanitized?.route,
      hasStop: !!(sanitized?.stop_name || sanitized?.stop_id),
    }, traceId);

    return sanitized;
  } catch (error) {
    logger.error('Claude parsing error', {
      kind: claudeErrorKind(error), error: error.message, stack: error.stack,
    }, traceId);
    // Return null to fall back to heuristic parsing
    return null;
  }
}

module.exports = {
  answerQueryWithClaude,
  buildQueryToolExecutors,
  QUERY_TOOLS,
  loadAskStopResolver,
  ASK_PRESTO_FIELDS,
  parseWithClaude,
  lookupAgencyTimezone,
};
