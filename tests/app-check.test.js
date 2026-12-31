// public/app-check.html is what the iPhone app loads to run the bot check (TurnstileCheck.swift).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');
const page = read('public/app-check.html');
// The inline script's body is what gets run. Plain string search: an HTML regex is easy to get wrong.
const open = page.indexOf('<script>');
const close = page.indexOf('</script>', open);
if (open < 0 || close < 0) throw new Error('app-check.html has no inline script');
const script = page.slice(open + '<script>'.length, close);
const loginPage = read('js/shared/turnstile.js');
const value = (source, pattern) => pattern.exec(source)?.[1];

// The message types the app's receive() acts on, and how many keys each body must have.
const APP_SIZES = { ready: 1, token: 2, interactive: 1, error: 2, unsupported: 1, expired: 1, timeout: 1, unreachable: 1 };

function run({ inApp = true } = {}) {
    const sent = [];
    const added = [];
    let options;
    const window = inApp ? { webkit: { messageHandlers: { turnstile: { postMessage: message => sent.push(message) } } } } : {};
    window.turnstile = { render: (target, given) => { options = given; } };
    const document = { createElement: () => ({}), head: { appendChild: element => added.push(element) } };
    const start = new Function('window', 'document', `${script}\nreturn start;`)(window, document);
    return { sent, added, start, options: () => options };
}

describe('the app\'s bot check page', () => {
    it('uses the same site key and action as the login page and the server', () => {
        const key = value(loginPage, /PRODUCTION_SITE_KEY = '([^']+)'/);
        const action = value(loginPage, /TURNSTILE_ACTION = '([^']+)'/);
        expect(key).toBeTruthy();
        expect(value(page, /sitekey: '([^']+)'/)).toBe(key);
        expect(value(page, /action: '([^']+)'/)).toBe(action);
        expect(value(read('functions/lib/turnstile.js'), /TURNSTILE_ACTION = '([^']+)'/)).toBe(action);
    });

    it('sends every message in the shape the app accepts', () => {
        const check = run();
        check.start();
        const options = check.options();
        options.callback('made-up-token');
        options['before-interactive-callback']();
        expect(options['error-callback'](110200)).toBe(true);
        options['unsupported-callback']();
        options['expired-callback']();
        options['timeout-callback']();
        check.added[0].onerror();

        expect(check.sent.map(message => message.type).sort()).toEqual(Object.keys(APP_SIZES).sort());
        for (const message of check.sent) expect(Object.keys(message), message.type).toHaveLength(APP_SIZES[message.type]);
        expect(check.sent).toContainEqual({ type: 'token', token: 'made-up-token' });
        expect(check.sent).toContainEqual({ type: 'error', code: '110200' });
    });

    it('does nothing in an ordinary browser', () => {
        const check = run({ inApp: false });
        expect(check.added).toEqual([]);
        expect(check.sent).toEqual([]);
    });

    it('stays out of search, and is never cached', () => {
        expect(page).toContain('<meta name="robots" content="noindex">');
        const { headers } = JSON.parse(read('firebase.json')).hosting[0];
        const uncached = headers.filter(rule => rule.headers.some(header => header.value.startsWith('no-cache'))).map(rule => rule.source);
        expect(uncached.some(source => /[{,]app-check[,}]/.test(source))).toBe(true);
    });
});
