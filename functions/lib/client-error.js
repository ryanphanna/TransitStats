/**
 * Browser error reports (POST /api, action "client_error").
 *
 * The web app's js/shared/error-report.js sends uncaught errors and the saved
 * auth-loss breadcrumb here, so they reach Cloud Logging / Error Reporting.
 * No sign-in is needed (the public profile page has none), so everything is
 * size-capped, scrubbed of emails and phone-like numbers, and rate-limited
 * per instance. Only whitelisted fields are logged, never the raw body.
 */

const MAX_FIELD = 300;
const MAX_STACK = 4000;
const WINDOW_MS = 60 * 1000;
const MAX_PER_WINDOW = 30;

const BREADCRUMB_FIELDS = [
  'reason', 'timestamp', 'path', 'hasCurrentUser', 'sharedSessionStatus', 'sharedSessionError',
  'lastSharedSessionSync', 'authPersistence', 'firestorePersistence',
];

// Error text can carry user data (an email in a failed lookup, a phone in a URL).
function scrub(value, max = MAX_FIELD) {
  if (value == null) return null;
  return String(value)
    .replace(/[^\s@"'<>()]+@[^\s@"'<>()]+\.[a-z]{2,}/gi, '[email]')
    .replace(/\+?\d[\d\s().-]{7,}\d/g, '[number]')
    .slice(0, max);
}

// Path only: query strings and #fragments can hold tokens or names.
function pathOnly(value) {
  if (!value) return null;
  try {
    return scrub(new URL(String(value), 'https://transitstats.fyi').pathname);
  } catch {
    return null;
  }
}

function createClientErrorHandler({ logger, now = () => Date.now() }) {
  let windowStart = 0;
  let count = 0;

  function allow() {
    const t = now();
    if (t - windowStart > WINDOW_MS) {
      windowStart = t;
      count = 0;
    }
    count += 1;
    return count <= MAX_PER_WINDOW;
  }

  return function handleClientError(req, res, traceId) {
    const report = req.body?.report;
    if (!report || typeof report !== 'object') {
      res.status(400).json({ error: 'Missing report' });
      return;
    }
    if (!allow()) {
      res.status(429).json({ error: 'Too many reports' });
      return;
    }

    const page = pathOnly(report.page);
    if (report.kind === 'auth_breadcrumb' && report.breadcrumb && typeof report.breadcrumb === 'object') {
      const crumb = {};
      for (const key of BREADCRUMB_FIELDS) {
        const value = report.breadcrumb[key];
        if (value == null) continue;
        if (typeof value === 'boolean') crumb[key] = value;
        else if (key === 'path') crumb[key] = pathOnly(value);
        // Timestamps look like long numbers to scrub(); they hold no user data.
        else if (key === 'timestamp' || key === 'lastSharedSessionSync') crumb[key] = String(value).slice(0, 40);
        else crumb[key] = scrub(value);
      }
      logger.warn('CLIENT AUTH BREADCRUMB', { page, breadcrumb: crumb, traceId }, traceId);
      res.status(204).send('');
      return;
    }

    const message = scrub(report.message) || 'Unknown error';
    const stack = scrub(report.stack, MAX_STACK);
    logger.error('CLIENT ERROR', {
      error: message,
      // Error Reporting needs a stack to group on; fall back to the message line.
      stack: stack || `Error: ${message}\n    at ${pathOnly(report.source) || page || 'unknown'}`,
      kind: report.kind === 'unhandledrejection' ? 'unhandledrejection' : 'error',
      page,
      source: pathOnly(report.source),
      line: Number.isFinite(report.line) ? report.line : null,
      column: Number.isFinite(report.column) ? report.column : null,
      build: scrub(report.build, 64),
      userAgent: scrub(req.headers?.['user-agent'], 200),
      traceId,
    }, traceId);
    res.status(204).send('');
  };
}

module.exports = { createClientErrorHandler, scrub, pathOnly };
