/**
 * Logging utility with PII redaction and optional trace correlation.
 *
 * All functions are backward-compatible. Pass `traceId` inside the data object
 * (or as the third argument to info/error for convenience) to get prefixed logs
 * that are easy to correlate across an SMS request.
 */

/**
 * Generate a short trace ID suitable for logs and Cloud Logging correlation.
 * 8 characters is enough to uniquely identify a request in practice.
 */
function generateTraceId() {
  // Use crypto.randomUUID when available (Node 19+ / Cloud Functions)
  try {
    const { randomUUID } = require('crypto');
    return randomUUID().replace(/-/g, '').slice(0, 8);
  } catch {
    return Date.now().toString(36).slice(-8);
  }
}

/**
 * Redact phone numbers (e.g., +16471234567 -> +1647***4567)
 * @param {string} phone - raw phone number
 * @returns {string} masked phone number
 */
function maskPhone(phone) {
  if (!phone || typeof phone !== 'string') return 'Unknown';
  if (phone.length < 5) return '***';
  return phone.substring(0, 5) + '***' + phone.substring(phone.length - 4);
}

/**
 * Redact an email address (e.g., ryan@example.com -> r***@example.com)
 * @param {string} email - raw email address
 * @returns {string} masked email address
 */
function maskEmail(email) {
  if (!email || typeof email !== 'string') return 'Unknown';
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return email.charAt(0) + '***' + email.substring(at);
}

// Phone numbers in E.164 (+16471234567) or North American (647-123-4567) form,
// and email addresses. Dates and times don't match: E.164 needs the leading +.
const PHONE_IN_TEXT = /\+\d{10,15}\b|\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g;
const EMAIL_IN_TEXT = /[^\s@"'<>()[\]]+@[^\s@"'<>()[\]]+\.[a-z]{2,}/gi;

/**
 * Replace phone numbers and emails inside free text (error messages, stacks) with
 * their masked forms, so a Twilio "invalid To number +1647..." message can't leak.
 * @param {string} text
 * @returns {string}
 */
function maskText(text) {
  if (typeof text !== 'string') return text;
  return text.replace(EMAIL_IN_TEXT, maskEmail).replace(PHONE_IN_TEXT, m => maskPhone(m.replace(/[^\d+]/g, '')));
}

/**
 * Summarize a request body for error logs without its contents: only the
 * field names, so From/Body/email values never reach the logs.
 * @param {*} body - req.body
 * @returns {{ fields: string[] }}
 */
function describeRequest(body) {
  const fields = body && typeof body === 'object' ? Object.keys(body).sort() : [];
  return { fields };
}

/**
 * Normalize a data object for logging: apply PII redaction and extract traceId.
 * @param {object} data
 * @returns {{ logData: object, traceId: string|null }}
 */
function normalizeLogData(data = {}) {
  const logData = { ...data };

  // Extract traceId if present (support both camelCase and snake_case)
  const traceId = logData.traceId || logData.trace_id || null;
  if (traceId) {
    delete logData.traceId;
    delete logData.trace_id;
  }

  // Automatically mask known PII fields
  if (logData.phoneNumber) logData.phoneNumber = maskPhone(logData.phoneNumber);
  if (logData.phone) logData.phone = maskPhone(logData.phone);
  if (logData.From) logData.From = maskPhone(logData.From);
  if (logData.email) logData.email = maskEmail(logData.email);
  if (logData.Email) logData.Email = maskEmail(logData.Email);

  // Error text can quote a phone or email (Twilio and mail errors do).
  for (const key of ['error', 'reason', 'stack', 'details']) {
    if (typeof logData[key] === 'string') logData[key] = maskText(logData[key]);
  }

  // Redact message body/content if it might contain private info
  if (logData.body) logData.body = `[REDACTED (Length: ${logData.body.length})]`;
  if (logData.Body) logData.Body = `[REDACTED (Length: ${logData.Body.length})]`;

  return { logData, traceId };
}

/**
 * Format a log prefix including optional short trace ID.
 */
function formatPrefix(level, traceId) {
  if (traceId) {
    return `[${level}][t:${traceId}]`;
  }
  return `[${level}]`;
}

/**
 * Log information with optional PII masking and trace correlation.
 * @param {string} message
 * @param {object} [data]
 * @param {string} [traceId] - optional convenience param
 */
function info(message, data = {}, traceId = null) {
  let finalTrace = traceId;
  let logData;

  if (typeof data === 'string' && !traceId) {
    // allow info(msg, traceId) calls for convenience
    finalTrace = data;
    logData = {};
  } else {
    const normalized = normalizeLogData(data);
    logData = normalized.logData;
    if (!finalTrace) finalTrace = normalized.traceId;
  }

  const prefix = formatPrefix('INFO', finalTrace);
  console.log(`${prefix} ${message}`, Object.keys(logData).length ? logData : '');
}

/**
 * Log error events with optional trace correlation.
 * Plain-object payloads are always PII-masked; Error instances are logged as-is.
 * @param {string} message
 * @param {Error|object} [err]
 * @param {string} [traceId]
 */
function error(message, err = {}, traceId = null) {
  let finalTrace = traceId;
  let errorPayload = err;

  if (typeof err === 'string' && !traceId) {
    finalTrace = err;
    errorPayload = {};
  } else if (err && typeof err === 'object' && !(err instanceof Error)) {
    const normalized = normalizeLogData(err);
    errorPayload = normalized.logData;
    if (!finalTrace) finalTrace = normalized.traceId;
  }

  const prefix = formatPrefix('ERROR', finalTrace);
  console.error(toErrorReportLine(`${prefix} ${message}`, errorPayload));
}

// Google Cloud Error Reporting picks up a one-line JSON log carrying this @type,
// groups it by its stack trace (or by message when there is none) and emails on
// new kinds of error. Cloud Logging shows `message` as the entry's summary.
const ERROR_REPORT_TYPE = 'type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent';

/**
 * Build the single JSON line an error is logged as.
 * @param {string} event - prefixed event text, e.g. "[ERROR][t:abc] CRITICAL SMS DISPATCH ERROR"
 * @param {Error|object} payload - already PII-masked plain object, or an Error
 * @returns {string}
 */
function toErrorReportLine(event, payload) {
  const details = payload instanceof Error
    ? { error: payload.message, stack: payload.stack }
    : { ...(payload && typeof payload === 'object' ? payload : {}) };
  // An Error nested as a field would serialize to {}: keep its message, and its stack if none yet.
  for (const [key, value] of Object.entries(details)) {
    if (value instanceof Error) {
      details[key] = value.message;
      if (!details.stack) details.stack = value.stack;
    }
  }
  const stack = typeof details.stack === 'string' && details.stack ? details.stack : null;
  delete details.stack;
  const entry = {
    ...details,
    severity: 'ERROR',
    '@type': ERROR_REPORT_TYPE,
    // A stack must lead the message for Error Reporting to group by where it was thrown.
    message: stack ? `${stack}\n(${event})` : event,
    event,
  };
  try {
    return JSON.stringify(entry);
  } catch {
    // Circular or otherwise unserializable details: keep the report, drop the details.
    return JSON.stringify({ severity: 'ERROR', '@type': ERROR_REPORT_TYPE, message: entry.message, event });
  }
}

/**
 * Log warning events with PII masking and optional trace correlation.
 * @param {string} message
 * @param {object|string} [data] - details to log (a string is treated as a traceId)
 * @param {string} [traceId] - optional convenience param
 */
function warn(message, data = {}, traceId = null) {
  let finalTrace = traceId;
  let logData;

  if (typeof data === 'string' && !traceId) {
    finalTrace = data;
    logData = {};
  } else {
    const normalized = normalizeLogData(data || {});
    logData = normalized.logData;
    if (!finalTrace) finalTrace = normalized.traceId;
  }

  const prefix = formatPrefix('WARN', finalTrace);
  console.warn(`${prefix} ${message}`, Object.keys(logData).length ? logData : '');
}

module.exports = {
  info,
  error,
  warn,
  maskPhone,
  maskEmail,
  maskText,
  describeRequest,
  generateTraceId,
};
