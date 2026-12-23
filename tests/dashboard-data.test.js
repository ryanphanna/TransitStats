// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const live = vi.hoisted(() => ({ trips: null }));
vi.mock('../js/firebase.js', () => {
    const query = { where: () => query, orderBy: () => query, limit: () => query, onSnapshot: (options, onNext) => { live.trips = onNext; } };
    return { auth: { currentUser: { uid: 'me', getIdToken: async () => 'token' } }, db: { collection: () => query } };
});
vi.mock('../js/map/map-engine.js', () => ({ MapEngine: { setPoints: vi.fn() } }));
vi.mock('../js/ui-utils.js', () => ({ UI: { showNotification: vi.fn() } }));

import { DashboardData } from '../js/map/dashboard-data.js';
import { MapEngine } from '../js/map/map-engine.js';
import { markMyMapChanged, savedMapKey } from '../js/map/my-map.js';
import { renderAtlasCard } from '../js/shared/atlas-card.js';
import { UI } from '../js/ui-utils.js';

const HOUR = 60 * 60 * 1000;
const dots = [{ lat: 43.6, lng: -79.4, type: 'start', usage: 2, labels: ['Union Station'] }];
const answer = (lifetime, points = dots) => ({ ok: true, json: async () => ({ stats: { lifetime }, points }) });
const save = (lifetime, age) => localStorage.setItem(savedMapKey('me'), JSON.stringify({ at: Date.now() - age, stats: { lifetime }, points: dots }));
const total = () => document.getElementById('stat-trips-lifetime').textContent;
const loading = () => document.querySelector('[data-atlas-card]').classList.contains('is-loading');
const promptShown = () => !document.getElementById('atlas-empty-cta').classList.contains('hidden');
const snapshot = (rows, metadata = {}) => live.trips({ metadata, docs: rows.map(([id, data]) => ({ id, data: () => data })) });

describe('dashboard data', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        localStorage.clear();
        document.body.innerHTML = '<section data-atlas-card></section>';
        renderAtlasCard({ signedIn: true, loading: true });
        Object.assign(DashboardData, { _loadedAt: 0, _request: 0, _timer: null });
        MapEngine.setPoints.mockReset();
        UI.showNotification.mockReset();
        vi.stubGlobal('fetch', vi.fn(async () => answer(4017)));
    });

    it('loads the map once, sends the sign-in, and remembers the answer', async () => {
        await DashboardData.start('me');
        expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/myMap$/), { headers: { Authorization: 'Bearer token' } });
        expect(total()).toBe('4,017');
        expect(loading()).toBe(false);
        expect(MapEngine.setPoints).toHaveBeenLastCalledWith(dots);
        expect(JSON.parse(localStorage.getItem(savedMapKey('me'))).stats.lifetime).toBe(4017);
    });

    it('right after an import, drops the old totals and asks for a new count once', async () => {
        save(0, HOUR);
        markMyMapChanged('me');
        const done = DashboardData.start('me');
        expect(loading()).toBe(true);
        await done;
        expect(fetch).toHaveBeenLastCalledWith(expect.stringMatching(/\/myMap\?fresh=1$/), expect.anything());
        expect(total()).toBe('4,017');
        await DashboardData.refresh();
        expect(fetch).toHaveBeenLastCalledWith(expect.stringMatching(/\/myMap$/), expect.anything());
    });

    it('starts with what it showed last time; after a day away only the dots', async () => {
        save(4000, HOUR);
        const done = DashboardData.start('me');
        expect(total()).toBe('4,000');
        await done;
        expect(total()).toBe('4,017');

        renderAtlasCard({ signedIn: true, loading: true });
        save(3000, 48 * HOUR);
        const later = DashboardData.start('me');
        expect(loading()).toBe(true);
        expect(MapEngine.setPoints).toHaveBeenLastCalledWith(dots);
        await later;
    });

    it('shows the import prompt only for a rider with no rides, never when loading fails', async () => {
        fetch.mockResolvedValue(answer(0, []));
        await DashboardData.start('me');
        expect(promptShown()).toBe(true);

        localStorage.clear();
        renderAtlasCard({ signedIn: true, loading: true });
        DashboardData._loadedAt = 0;
        fetch.mockResolvedValue({ ok: false, status: 500 });
        const failing = DashboardData.start('me');
        await vi.runAllTimersAsync();
        await failing;
        expect(fetch.mock.calls.length).toBeGreaterThan(3);
        expect(promptShown()).toBe(false);
        expect(UI.showNotification).toHaveBeenCalledTimes(1);
    });

    it('asks again when the newest rides change, not on the first answer or the saved copy', async () => {
        await DashboardData.start('me');
        fetch.mockClear();
        snapshot([['a', { route: '510' }]], { fromCache: true });
        snapshot([['a', { route: '510' }]]);
        await vi.advanceTimersByTimeAsync(5000);
        expect(fetch).not.toHaveBeenCalled();
        snapshot([['b', { route: '1' }], ['a', { route: '510' }]]);
        await vi.advanceTimersByTimeAsync(5000);
        expect(fetch).toHaveBeenCalledTimes(1);
        window.dispatchEvent(new Event('ts:rides-changed')); // a PRESTO import
        await vi.advanceTimersByTimeAsync(5000);
        expect(fetch.mock.calls.length).toBeGreaterThan(1);
    });
});
