// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://transitstats.fyi/"}
import { readFileSync, readdirSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';

// Runs the Analytics snippet every page shares, then sends hits the way Google's script does.
// All codes, emails and addresses are made up.
const SNIPPET = /<script>(\s*\(function \(\) \{\s*var ID = 'G-Z8L60LPC8G'[\s\S]*?)<\/script\s*>/;
const fetched = vi.fn(async () => ({}));
const beaconed = vi.fn(() => true);
const HIT = 'https://www.google-analytics.com/g/collect';
const param = (text, name) => new URLSearchParams(text).get(name);
const own = 'https://transitstats.fyi/?utm_source=li&code=MADEUP&email=MADEUP%40x.test&next=%2FMADEUP&utm_campaign=fall#MADEUP';
const cleaned = 'https://transitstats.fyi/?utm_source=li&utm_campaign=fall';

beforeAll(() => {
    window.fetch = fetched;
    navigator.sendBeacon = beaconed;
    new Function(SNIPPET.exec(readFileSync('index.html', 'utf8'))[1])();
});

describe('what Analytics is sent', () => {
    it('cleans our own addresses in the page, referrer and form fields, and leaves outside ones', () => {
        const query = new URLSearchParams({ v: '2', dl: own, dr: 'https://www.linkedin.com/feed/?x=1', 'ep.form_destination': own, 'ep.link_url': 'https://outside.test/a?b=1' });
        window.fetch(`${HIT}?${query}`, { method: 'POST', keepalive: true });
        const [url, options] = fetched.mock.lastCall;
        expect(url).not.toContain('MADEUP');
        expect(param(url.split('?')[1], 'dl')).toBe(cleaned);
        expect(param(url.split('?')[1], 'ep.form_destination')).toBe(cleaned);
        expect(param(url.split('?')[1], 'dr')).toBe('https://www.linkedin.com/feed/?x=1');
        expect(param(url.split('?')[1], 'ep.link_url')).toBe('https://outside.test/a?b=1');
        expect(options).toEqual({ method: 'POST', keepalive: true });
    });

    it('cleans every event in a batched body, the next page’s referrer included', () => {
        const body = [`en=page_view&dr=${encodeURIComponent(own)}`, `en=view_search_results&ep.search_term=MADEUP&dl=${encodeURIComponent(own)}`].join('\r\n');
        window.fetch(`${HIT}?v=2`, { method: 'POST', body });
        const [first, second] = fetched.mock.lastCall[1].body.split('\r\n');
        expect(param(first, 'dr')).toBe(cleaned);
        expect(second).not.toContain('MADEUP');
        expect(param(second, 'en')).toBe('view_search_results');
        navigator.sendBeacon(`${HIT}?v=2&dl=${encodeURIComponent(own)}`, body);
        expect(beaconed.mock.lastCall.join(' ')).not.toContain('MADEUP');
    });

    it('drops a value it can’t read', () => {
        window.fetch(`${HIT}?v=2&dl=%E0%A4%A`);
        expect(fetched.mock.lastCall[0]).toBe(`${HIT}?v=2`);
    });

    it('leaves every other request exactly as it was', () => {
        const options = { method: 'POST', body: `next=${own}` };
        window.fetch('/auth/session?code=MADEUP', options);
        expect(fetched.mock.lastCall).toEqual(['/auth/session?code=MADEUP', options]);
    });

    it.each([
        ['/pass/madeupshare01', '/pass/shared'],
        ['/pass-preview/madeupshare01-1700000000.jpg', '/pass-preview/shared'],
        ['/user/made-up-name', '/user/profile'],
        ['/user/Made%20Up/', '/user/profile'],
        ['/pass', '/pass'],
        ['/import/presto', '/import/presto'],
        ['/privacy', '/privacy'],
    ])('sends %s as %s, as page, referrer and link', (path, sent) => {
        const address = `https://transitstats.fyi${path}`;
        window.fetch(`${HIT}?${new URLSearchParams({ dl: address, dr: address, 'ep.link_url': address })}`);
        const query = fetched.mock.lastCall[0].split('?')[1];
        for (const name of ['dl', 'dr', 'ep.link_url']) expect(param(query, name)).toBe(`https://transitstats.fyi${sent}`);
    });

    it.each(['/user/made-up-name', '/public'])('sends the title of %s as "Public profile", and leaves the page’s own', path => {
        window.history.pushState({}, '', path);
        document.title = 'Zelda’s TransitStats';
        const body = `en=page_view&dt=${encodeURIComponent(document.title)}`;
        window.fetch(`${HIT}?v=2&dt=${encodeURIComponent(document.title)}`, { body });
        const [url, options] = fetched.mock.lastCall;
        expect(param(url.split('?')[1], 'dt')).toBe('Public profile');
        expect(param(options.body, 'dt')).toBe('Public profile');
        expect(document.title).toBe('Zelda’s TransitStats');
        window.history.pushState({}, '', '/');
    });

    it('leaves other pages’ titles as they are', () => {
        window.fetch(`${HIT}?dt=${encodeURIComponent('Privacy Policy — TransitStats')}`);
        expect(param(fetched.mock.lastCall[0].split('?')[1], 'dt')).toBe('Privacy Policy — TransitStats');
    });

    it('is the same snippet on every page that loads Analytics', () => {
        const snippets = readdirSync('.').filter(page => page.endsWith('.html'))
            .map(page => SNIPPET.exec(readFileSync(page, 'utf8'))?.[1]).filter(Boolean);
        expect(snippets.length).toBeGreaterThanOrEqual(8);
        expect(new Set(snippets).size).toBe(1);
    });
});
