import { describe, expect, it } from 'vitest';
import { createErrorReporter } from '../js/shared/error-report.js';

function fakeWin(href = 'https://transitstats.fyi/dashboard?ts_internal=1#map', storage = {}) {
    return {
        location: new URL(href),
        document: { querySelector: () => ({ content: 'sha123' }) },
        localStorage: {
            getItem: k => (k in storage ? storage[k] : null),
            setItem: (k, v) => { storage[k] = v; },
        },
        storage,
    };
}

function setup(win = fakeWin()) {
    const sent = [];
    const reporter = createErrorReporter({ win, endpoint: 'x', send: b => sent.push(b), enabled: true });
    return { sent, reporter, win };
}

describe('error reporter', () => {
    it('sends an uncaught error with path-only URLs and the build id', () => {
        const { sent, reporter } = setup();
        const error = new TypeError('x is undefined');
        reporter.onError({ error, filename: 'https://transitstats.fyi/assets/index.js?v=1', lineno: 3, colno: 9 });
        expect(sent).toHaveLength(1);
        expect(sent[0].action).toBe('client_error');
        expect(sent[0].report).toMatchObject({
            kind: 'error', message: 'x is undefined', page: '/dashboard', source: '/assets/index.js', line: 3, build: 'sha123',
        });
        expect(sent[0].report.stack).toContain('TypeError');
    });

    it('sends unhandled rejections, including non-Error reasons', () => {
        const { sent, reporter } = setup();
        reporter.onRejection({ reason: new Error('boom') });
        reporter.onRejection({ reason: 'plain string' });
        expect(sent.map(s => s.report.message)).toEqual(['boom', 'plain string']);
        expect(sent[1].report.stack).toBeNull();
    });

    it('drops duplicates, noise and extension errors, and stops after 5 reports', () => {
        const { sent, reporter } = setup();
        reporter.onError({ message: 'Script error.' });
        reporter.onError({ message: 'ResizeObserver loop limit exceeded' });
        reporter.onError({ message: 'ext', filename: 'chrome-extension://abc/x.js' });
        reporter.onError({ message: 'same', lineno: 1 });
        reporter.onError({ message: 'same', lineno: 1 });
        expect(sent).toHaveLength(1);
        for (let i = 0; i < 10; i += 1) reporter.onError({ message: `e${i}` });
        expect(sent).toHaveLength(5);
    });

    it('never throws when sending fails', () => {
        const reporter = createErrorReporter({ win: fakeWin(), endpoint: 'x', send: () => { throw new Error('net'); }, enabled: true });
        expect(() => reporter.onError({ message: 'a' })).not.toThrow();
    });

    it('does nothing when disabled (local dev)', () => {
        const sent = [];
        const reporter = createErrorReporter({ win: fakeWin(), endpoint: 'x', send: b => sent.push(b), enabled: false });
        reporter.onError({ message: 'a' });
        expect(reporter.sendAuthBreadcrumb()).toBe(false);
        expect(sent).toHaveLength(0);
    });

    it('uploads the saved auth breadcrumb once per new crumb', () => {
        const crumb = JSON.stringify({ reason: 'not-allowed', path: '/dashboard' });
        const win = fakeWin(undefined, { transitstats_auth_breadcrumb: crumb });
        const { sent, reporter } = setup(win);
        expect(reporter.sendAuthBreadcrumb()).toBe(true);
        expect(reporter.sendAuthBreadcrumb()).toBe(false);
        expect(sent).toHaveLength(1);
        expect(sent[0].report).toMatchObject({ kind: 'auth_breadcrumb', page: '/dashboard', breadcrumb: { reason: 'not-allowed' } });
        win.storage.transitstats_auth_breadcrumb = JSON.stringify({ reason: 'other' });
        expect(reporter.sendAuthBreadcrumb()).toBe(true);
    });
});
