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

    it('the Annual Pass is admin-only like Recap', () => {
        expect(read('pass.html')).toContain('<title>TransitStats — Annual Pass</title>');
        expect(read('js/pages/pass.js')).toMatch(/leaveIfNotAdmin\(auth\.isAdmin\)/);
        expect(read('js/wrapped/ticket-page.js')).toMatch(/leaveIfNotAdmin\(auth\.isAdmin\)/);
    });

    it('the stats card no longer links to the recap', () => {
        expect(read('js/shared/atlas-card.js')).not.toMatch(/Wrapped|\/recap/);
    });
});

describe('header Recap link', () => {
    beforeEach(() => { document.body.innerHTML = '<div id="app-root"></div>'; });

    it('shows a Recap nav link, styled like the other nav items, when signed in', () => {
        initHeader({ currentPage: 'dashboard', showRecap: true });
        const link = document.querySelector('.header-actions a[href="/recap"]');
        expect(link).not.toBeNull();
        expect(link.classList.contains('header-action-link')).toBe(true);
        expect(link.textContent.trim()).toBe('Recap');
        expect(link.classList.contains('active')).toBe(false);
    });

    it('marks Recap active on the recap page', () => {
        initHeader({ currentPage: 'recap', showRecap: true });
        expect(document.querySelector('a[href="/recap"]').classList.contains('active')).toBe(true);
    });

    it('is hidden when not signed in', () => {
        initHeader({ currentPage: 'dashboard' });
        expect(document.querySelector('a[href="/recap"]')).toBeNull();
    });

    it('Recap and the Annual Pass are admin-only until opened to everyone (PLA-653)', () => {
        const read = file => fs.readFileSync(path.resolve(file), 'utf8');
        expect(read('js/pages/dashboard.js')).toMatch(/showRecap: isAdmin === true/);
        expect(read('js/pages/recap.js')).toMatch(/adminOnly: true/);
    });

    it('does not show a non-admin the Recap button', () => {
        initHeader({ currentPage: 'dashboard', showRecap: false });
        expect(document.querySelector('a[href="/recap"]')).toBeNull();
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

    it('Recap and the Annual Pass check admin before loading profile or trips', () => {
        for (const file of ['js/wrapped/ticket-page.js', 'js/pages/pass.js']) {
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
