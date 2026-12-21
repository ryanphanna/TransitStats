import { describe, expect, it } from 'vitest';
import { isModuleLoadFailure, reloadForNewBuild } from '../js/shared/stale-build.js';

function fakeWin(store = {}) {
    let reloads = 0;
    return {
        sessionStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
        location: { reload: () => { reloads += 1; } },
        get reloads() { return reloads; },
    };
}

describe('stale build reload (#426)', () => {
    it('recognises a code file that failed to load, in each browser', () => {
        expect(isModuleLoadFailure(new TypeError('Failed to fetch dynamically imported module: https://transitstats.fyi/assets/panel-abc.js'))).toBe(true);
        expect(isModuleLoadFailure(new TypeError('Importing a module script failed.'))).toBe(true);
        expect(isModuleLoadFailure(new TypeError('error loading dynamically imported module'))).toBe(true);
        expect(isModuleLoadFailure(new Error('x is undefined'))).toBe(false);
    });

    it('reloads once, then not again within 30 seconds', () => {
        const win = fakeWin();
        expect(reloadForNewBuild(win, 1_000_000)).toBe(true);
        expect(reloadForNewBuild(win, 1_010_000)).toBe(false);
        expect(reloadForNewBuild(win, 1_040_000)).toBe(true);
        expect(win.reloads).toBe(2);
    });

    it('never reloads without storage for the loop guard', () => {
        const win = { sessionStorage: { getItem: () => { throw new Error('blocked'); } }, location: { reload: () => { throw new Error('should not reload'); } } };
        expect(reloadForNewBuild(win)).toBe(false);
    });
});
