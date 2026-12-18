// Keeps the dashboard's card and map filled: what this browser showed last time at once, then the
// server's copy, then again whenever the rider's rides change.
import { db } from '../firebase.js';
import { MapEngine } from './map-engine.js';
import { dropOldSavedData, fetchMyMap, readSavedMap } from './my-map.js';
import { setAtlasCardEmptyState, setAtlasCardLoaded, setAtlasStats } from '../shared/atlas-card.js';
import { UI } from '../ui-utils.js';

const RETRY_MS = [1500, 4000, 10000];
// A trip is marked changed and recounted on the server a moment after it's saved.
const AFTER_CHANGE_MS = 2500;
const REFRESH_WHEN_BACK_MS = 5 * 60 * 1000;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export const DashboardData = {
    userId: null,
    _loadedAt: 0,
    _request: 0,
    _timer: null,

    start(userId) {
        this.userId = userId;
        dropOldSavedData();
        const saved = readSavedMap(userId);
        // Old totals ("last 7 days") would be wrong after a day away; old dots are still right.
        if (saved?.fresh && saved.stats?.lifetime > 0) this.showStats(saved.stats);
        if (saved) MapEngine.setPoints(saved.points);
        this._watch();
        return this.refresh();
    },

    showStats(stats) {
        setAtlasStats(stats);
        setAtlasCardLoaded();
        setAtlasCardEmptyState(!stats.lifetime);
    },

    /** Loads the server's copy, trying again a few times. Only the latest call may draw. */
    async refresh() {
        const request = ++this._request;
        for (let attempt = 0; ; attempt += 1) {
            try {
                const { stats, points } = await fetchMyMap(this.userId);
                if (request !== this._request) return false;
                this._loadedAt = Date.now();
                this.showStats(stats);
                MapEngine.setPoints(points);
                return true;
            } catch (error) {
                if (request !== this._request) return false;
                if (attempt < RETRY_MS.length) {
                    await wait(RETRY_MS[attempt]);
                    if (request !== this._request) return false;
                    continue;
                }
                console.error('Dashboard: rides could not be loaded:', error);
                // Never the "No rides yet" prompt here: that would send someone with a bad connection to import.
                const saved = readSavedMap(this.userId);
                if (!this._loadedAt && saved?.stats) this.showStats(saved.stats);
                if (!this._loadedAt) UI.showNotification('Your latest rides could not be loaded. Check your connection and refresh.');
                return false;
            }
        }
    },

    refreshSoon(delay = AFTER_CHANGE_MS) {
        clearTimeout(this._timer);
        this._timer = setTimeout(() => this.refresh(), delay);
    },

    _watch() {
        // The newest trips are enough to notice a ride started, ended, fixed or removed by text.
        let known = null;
        db.collection('trips').where('userId', '==', this.userId).orderBy('startTime', 'desc').limit(3).onSnapshot(
            { includeMetadataChanges: true }, // so the server's first answer counts even when nothing changed
            (snap) => {
                if (snap.metadata?.fromCache || snap.metadata?.hasPendingWrites) return;
                const now = JSON.stringify(snap.docs.map(doc => [doc.id, doc.data()]));
                if (known !== null && now !== known) this.refreshSoon();
                known = now;
            },
            error => console.warn('Dashboard: not watching for new rides:', error),
        );
        window.addEventListener('ts:rides-changed', () => this.refreshSoon());
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && Date.now() - this._loadedAt > REFRESH_WHEN_BACK_MS) void this.refresh();
        });
    },
};
