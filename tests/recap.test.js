// @vitest-environment jsdom

import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../js/firebase.js', () => ({ auth: {}, authPersistenceReady: Promise.resolve(), authPersistenceStatus: 'ok', firestorePersistenceStatus: 'ok', db: {} }));
vi.mock('../js/auth.js', () => ({ Auth: { signOut: vi.fn() } }));
vi.mock('../js/settings/panel.js', () => ({ openSettingsPanel: vi.fn() }));
vi.mock('../js/shared/icons.js', () => ({ refreshIcons: vi.fn() }));

import { initHeader } from '../js/shared/header.js';
import { leaveIfNotAdmin } from '../js/shared/auth-guard.js';

const root = path.resolve(process.cwd());
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

describe('Recap page', () => {
    it('is named Recap, with no "Wrapped" wording visible to users', () => {
        const html = read('recap.html');
        expect(html).toContain('<title>TransitStats — Recap</title>');
        expect(read('js/pages/recap.js')).toMatch(/\} recap`/);
        expect(html).not.toMatch(/Wrapped</);
        expect(html).not.toMatch(/aria-label="[^"]*Wrapped/);
        const js = read('js/pages/recap.js');
        const strings = js.match(/(['"`])(?:(?!\1)[^\\\n])*\1/g) || [];
        expect(strings.filter(str => /Wrapped/.test(str.replace(/\$\{[^}]*\}/g, '')))).toEqual([]);
        expect(js).toContain('Recap card downloaded.');
    });

    it('is served at /recap, and /pass is the yearly Annual Pass (the old /wrapped forwards to it)', () => {
        const firebase = JSON.parse(read('firebase.json'));
        const hosting = firebase.hosting[0];
        expect(hosting.rewrites).toContainEqual({ source: '/recap', destination: '/recap.html' });
        expect(hosting.rewrites).toContainEqual({ source: '/pass', destination: '/pass.html' });
        expect(hosting.rewrites.filter(r => r.source.startsWith('/wrapped'))).toEqual([]);
        expect(hosting.redirects).toContainEqual({ source: '/wrapped', destination: '/pass', type: 301 });
        expect(hosting.redirects).toContainEqual({ source: '/wrapped/**', destination: '/pass', type: 301 });
        const vite = read('vite.config.js');
        expect(vite).toContain("recap: './recap.html'");
        expect(vite).toContain("pass: './pass.html'");
        expect(vite).not.toContain("wrapped: './wrapped.html'");
        expect(vite).toContain("'/recap', '/pass']");
    });

    it('Recap stays admin-only; the Annual Pass is open to every rider', () => {
        expect(read('pass.html')).toContain('<title>TransitStats — Annual Pass</title>');
        expect(read('js/pages/pass.js')).not.toMatch(/leaveIfNotAdmin/);
        expect(read('js/wrapped/ticket-page.js')).toMatch(/leaveIfNotAdmin\(auth\.isAdmin\)/);
    });

    it('the stats card no longer links to the recap', () => {
        expect(read('js/shared/atlas-card.js')).not.toMatch(/Wrapped|\/recap/);
    });
});

describe('header Pass link', () => {
    beforeEach(() => { document.body.innerHTML = '<div id="app-root"></div>'; });

    it('shows a Pass nav link, styled like the other nav items, when signed in', () => {
        initHeader({ currentPage: 'dashboard', showPass: true });
        const link = document.querySelector('.header-actions a[href="/pass"]');
        expect(link).not.toBeNull();
        expect(link.classList.contains('header-action-link')).toBe(true);
        expect(link.textContent.trim()).toMatch(/^Your \d{4}$/);
        expect(link.classList.contains('active')).toBe(false);
    });

    it.each([
        ['January keeps the year just finished', new Date(2027, 0, 1, 12), 2026],
        ['December moves to the year ending', new Date(2027, 11, 1, 12), 2027],
    ])('names the year the Pass page tells: %s', (_, today, year) => {
        vi.useFakeTimers({ now: today });
        try {
            initHeader({ currentPage: 'dashboard', showPass: true });
        } finally {
            vi.useRealTimers();
        }
        const link = document.querySelector('a[href="/pass"]');
        expect(link.textContent.trim()).toBe(`Your ${year}`);
        expect(link.getAttribute('aria-label')).toBe(`Your ${year} Annual Pass`);
        expect(link.hasAttribute('title')).toBe(false);
    });

    it('puts a party popper before the year, hidden from screen readers', () => {
        initHeader({ currentPage: 'dashboard', showPass: true });
        const link = document.querySelector('a[href="/pass"]');
        const icon = link.firstElementChild;
        expect(icon.matches('.header-pass-icon[data-lucide="party-popper"]')).toBe(true);
        // Only registered icons are drawn.
        expect(read('js/shared/icons.js')).toMatch(/const icons = \{[^}]*\bPartyPopper\b/);
        expect(icon.getAttribute('aria-hidden')).toBe('true');
        expect(link.getAttribute('aria-label')).toMatch(/^Your \d{4} Annual Pass$/);
    });

    it('pops the confetti once per hover, and not again until it has finished', () => {
        initHeader({ currentPage: 'dashboard', showPass: true });
        const link = document.querySelector('a[href="/pass"]');
        const confetti = link.querySelector('.header-pass-confetti');
        expect(confetti.getAttribute('aria-hidden')).toBe('true');
        expect(confetti.children).toHaveLength(8);
        const ended = (name) => {
            const event = new Event('animationend', { bubbles: true });
            event.animationName = name;
            confetti.firstElementChild.dispatchEvent(event);
        };

        link.dispatchEvent(new Event('pointerenter'));
        expect(link.classList.contains('popping')).toBe(true);
        link.dispatchEvent(new Event('pointerleave'));
        ended('passWiggle');
        expect(link.classList.contains('popping')).toBe(true); // leaving doesn't cut it off
        ended('passConfetti');
        expect(link.classList.contains('popping')).toBe(false);
    });

    it('only animates the confetti for a mouse, with motion allowed', () => {
        const css = read('styles/components/header.css');
        const gated = css.split('@media (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) {')[1].split('\n}')[0];
        expect(gated).toContain('passWiggle');
        expect(gated).toContain('passConfetti');
        expect(css.match(/animation: pass(Wiggle|Confetti)/g)).toHaveLength(2);
    });

    it('drops the shine once it has crossed, so it cannot replay', () => {
        initHeader({ currentPage: 'dashboard', showPass: true });
        const shine = document.querySelector('.header-pass-shine');
        shine.dispatchEvent(new Event('animationend'));
        expect(document.querySelector('.header-pass-shine')).toBeNull();
    });

    it('marks Pass active on the pass page', () => {
        initHeader({ currentPage: 'pass', showPass: true });
        expect(document.querySelector('a[href="/pass"]').classList.contains('active')).toBe(true);
    });

    it('is hidden when not signed in', () => {
        initHeader({ currentPage: 'dashboard' });
        expect(document.querySelector('a[href="/pass"]')).toBeNull();
    });

    it('the Pass button shows for every rider; Recap stays admin-only', () => {
        const read = file => fs.readFileSync(path.resolve(file), 'utf8');
        expect(read('js/pages/dashboard.js')).toMatch(/showPass: true/);
        expect(read('js/pages/recap.js')).toMatch(/adminOnly: true/);
    });

    it('leaves the Pass button out when asked to', () => {
        initHeader({ currentPage: 'dashboard', showPass: false });
        expect(document.querySelector('a[href="/pass"]')).toBeNull();
    });

    it('sends a non-admin on /recap to the dashboard, but not an admin', () => {
        const replace = vi.fn();
        Object.defineProperty(window, 'location', { value: { replace }, configurable: true, writable: true });
        expect(leaveIfNotAdmin(false)).toBe(true);
        expect(leaveIfNotAdmin(undefined)).toBe(true);
        expect(replace).toHaveBeenCalledWith('/dashboard');
        replace.mockClear();
        expect(leaveIfNotAdmin(true)).toBe(false);
        expect(replace).not.toHaveBeenCalled();
    });

    it('Recap checks admin before loading profile or trips', () => {
        for (const file of ['js/wrapped/ticket-page.js']) {
            const js = read(file);
            expect(js.indexOf('leaveIfNotAdmin(auth.isAdmin)')).toBeGreaterThan(-1);
            expect(js.indexOf('leaveIfNotAdmin(auth.isAdmin)')).toBeLessThan(js.indexOf('Profile.load(user)'));
        }
    });
});

describe('Recap for riders with only imported rides', () => {
    it('names the agency ridden most, counting spellings of one agency together', async () => {
        const { Stats } = await import('../js/stats.js');
        const ride = (day, agency) => ({ startTime: new Date(2026, 8, day, 12), agency });
        const recap = Stats.computeWrapped([ride(1, 'GO'), ride(2, 'GO Transit'), ride(3, 'TTC')], 2026, 8);
        expect(recap.topAgency).toEqual({ name: 'GO Transit', count: 2 });
        expect(Stats.computeWrapped([], 2026, 8).topAgency).toBeNull();
    });
});
