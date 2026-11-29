import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadAgencyRouteList, loadAtlasRoutes } from '../js/atlas-routes.js';

function deferredFetch() {
    const pending = [];
    const fetchMock = vi.fn(url => new Promise(resolve => {
        pending.push({ url, resolve: () => resolve({ ok: true, json: async () => ({ features: [], routes: [] }) }) });
    }));
    return { fetchMock, pending };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

afterEach(() => vi.unstubAllGlobals());

describe('Atlas route requests', () => {
    it('keeps at most three requests in flight and lets an urgent one jump the queue', async () => {
        const { fetchMock, pending } = deferredFetch();
        vi.stubGlobal('fetch', fetchMock);

        const trips = Array.from({ length: 10 }, (_, i) => ({ agency: `Agency ${i}`, route: '1' }));
        const all = loadAtlasRoutes(trips);
        await tick();
        expect(fetchMock).toHaveBeenCalledTimes(3);

        const list = loadAgencyRouteList('TTC');
        pending.shift().resolve();
        await tick();
        expect(fetchMock).toHaveBeenCalledTimes(4);
        expect(fetchMock.mock.calls[3][0]).toContain('agency=TTC&all=true');

        while (pending.length) {
            pending.shift().resolve();
            await tick();
        }
        await Promise.all([all, list]);
        expect(fetchMock).toHaveBeenCalledTimes(11);
    });

    it('retries a request the server turned away once', async () => {
        vi.useFakeTimers();
        const fetchMock = vi.fn()
            .mockRejectedValueOnce(new TypeError('Failed to fetch'))
            .mockResolvedValueOnce({ ok: true, json: async () => ({ routes: [{ routeShortName: '510' }] }) });
        vi.stubGlobal('fetch', fetchMock);

        const result = loadAgencyRouteList('TTC');
        await vi.advanceTimersByTimeAsync(1000);
        await expect(result).resolves.toEqual([{ routeShortName: '510' }]);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        vi.useRealTimers();
    });
});
