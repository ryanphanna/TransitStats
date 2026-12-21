// Uncaught browser errors and the saved auth-loss breadcrumb go to the API
// ("client_error"), which logs them for Google Cloud Error Reporting.
// Imported first by every page entry so errors while other modules load are caught.
import { getFunctionUrl } from './function-urls.js';
import './stale-build.js';

const MAX_REPORTS = 5;
const AUTH_BREADCRUMB_KEY = 'transitstats_auth_breadcrumb';
const BREADCRUMB_SENT_KEY = 'transitstats_auth_breadcrumb_sent';

// Noise that carries no usable detail or isn't ours.
const IGNORED_MESSAGES = [/^Script error\.?$/i, /ResizeObserver loop/i];
const IGNORED_SOURCES = /^(chrome|moz|safari(-web)?)-extension:/i;

function pathOf(url, base) {
    if (!url) return null;
    try {
        const parsed = new URL(url, base);
        return parsed.origin === new URL(base).origin ? parsed.pathname : `${parsed.origin}${parsed.pathname}`;
    } catch {
        return null;
    }
}

export function createErrorReporter({
    win = window,
    endpoint = getFunctionUrl('api', import.meta.env, 'VITE_API_URL'),
    send = null,
    enabled = !['localhost', '127.0.0.1'].includes(win.location?.hostname),
} = {}) {
    const seen = new Set();
    let sent = 0;
    const base = win.location?.href || 'https://transitstats.fyi/';
    const build = win.document?.querySelector?.('meta[name="transitstats-build"]')?.content || null;

    const post = send || (body => {
        // keepalive lets a report finish even if the page is navigating away.
        // A failed send is dropped silently: reporting its own failure could loop.
        win.fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            keepalive: true,
        }).catch(() => {});
    });

    function report(fields) {
        if (!enabled || sent >= MAX_REPORTS) return false;
        const message = String(fields.message || '').slice(0, 300);
        if (IGNORED_MESSAGES.some(re => re.test(message))) return false;
        if (fields.source && IGNORED_SOURCES.test(fields.source)) return false;
        const key = `${fields.kind}|${message}|${fields.source || ''}|${fields.line || ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        sent += 1;
        try {
            post({
                action: 'client_error',
                report: {
                    ...fields,
                    message,
                    stack: fields.stack ? String(fields.stack).slice(0, 4000) : null,
                    source: pathOf(fields.source, base),
                    page: pathOf(base, base),
                    build,
                },
            });
        } catch {
            // Never let reporting throw into the page.
        }
        return true;
    }

    function onError(event) {
        const err = event?.error;
        report({
            kind: 'error',
            message: err?.message || event?.message,
            stack: err?.stack,
            source: event?.filename,
            line: event?.lineno,
            column: event?.colno,
        });
    }

    function onRejection(event) {
        const reason = event?.reason;
        report({
            kind: 'unhandledrejection',
            message: reason instanceof Error ? reason.message : String(reason ?? 'Unhandled rejection'),
            stack: reason instanceof Error ? reason.stack : null,
        });
    }

    // Upload the auth-loss breadcrumb (js/shared/auth-guard.js) once per new crumb.
    function sendAuthBreadcrumb() {
        if (!enabled) return false;
        try {
            const raw = win.localStorage?.getItem(AUTH_BREADCRUMB_KEY);
            if (!raw || win.localStorage.getItem(BREADCRUMB_SENT_KEY) === raw) return false;
            win.localStorage.setItem(BREADCRUMB_SENT_KEY, raw);
            post({ action: 'client_error', report: { kind: 'auth_breadcrumb', page: pathOf(base, base), breadcrumb: JSON.parse(raw) } });
            return true;
        } catch {
            return false;
        }
    }

    return { report, onError, onRejection, sendAuthBreadcrumb };
}

let installed = false;

export function installErrorReporting(options) {
    if (installed || typeof window === 'undefined') return null;
    installed = true;
    const reporter = createErrorReporter(options);
    window.addEventListener('error', reporter.onError);
    window.addEventListener('unhandledrejection', reporter.onRejection);
    reporter.sendAuthBreadcrumb();
    return reporter;
}

installErrorReporting();
