// A page left open across a release asks for code files the release replaced, and
// the click that needed them silently does nothing (#426). When a code file fails
// to load, reload once so the page picks up the new release. A short guard in
// sessionStorage stops a reload loop if the file is missing for another reason.

const RELOAD_KEY = 'transitstats_stale_build_reload';
const GUARD_MS = 30_000;
const MODULE_LOAD_FAILED = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

export function isModuleLoadFailure(reason) {
    const message = reason instanceof Error ? reason.message : String(reason ?? '');
    return MODULE_LOAD_FAILED.test(message);
}

/** Reloads the page unless it already did so in the last 30 s. Returns whether it reloaded. */
export function reloadForNewBuild(win = window, now = Date.now()) {
    try {
        const last = Number(win.sessionStorage.getItem(RELOAD_KEY) || 0);
        if (now - last < GUARD_MS) return false;
        win.sessionStorage.setItem(RELOAD_KEY, String(now));
    } catch {
        return false; // No storage: no loop guard, so don't risk reloading.
    }
    win.location.reload();
    return true;
}

export function installStaleBuildReload(win = window) {
    // Vite fires this when a lazily loaded code file can't be fetched.
    win.addEventListener('vite:preloadError', (event) => {
        if (reloadForNewBuild(win)) event.preventDefault();
    });
    win.addEventListener('unhandledrejection', (event) => {
        if (isModuleLoadFailure(event.reason)) reloadForNewBuild(win);
    });
}

if (typeof window !== 'undefined') installStaleBuildReload();
