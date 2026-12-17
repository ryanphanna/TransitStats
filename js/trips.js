import { db, firestorePersistenceReady } from './firebase.js';
import { currentUser } from './shared/session.js';
import { TripController } from './trips/TripController.js';
import { TripStatsView } from './trips/TripStatsView.js';
import { MapEngine } from './map-engine.js';
import { PredictionEngine } from './predict.js';
import { buildPrestoTrips } from './presto-stop-matcher.js';
import { rematchUnmatchedPresto } from './presto/rematch.js';
import { setAtlasCardEmptyState, setAtlasCardLoaded, setAtlasStats } from './shared/atlas-card.js';

// A saved copy this recent is shown right away; an older one (back after weeks away) would show
// old totals and "0 in the last 7 days", so the card keeps its loading look until the server answers.
const SAVED_COPY_FRESH_MS = 24 * 60 * 60 * 1000;
// With no answer by then (offline, slow network), the saved copy is better than nothing.
const SAVED_COPY_WAIT_MS = 15000;
const syncedKey = userId => `ts_trips_synced_${userId}`;

export function isSavedCopyFresh(userId, now = Date.now()) {
    try {
        return now - Number(localStorage.getItem(syncedKey(userId)) || 0) < SAVED_COPY_FRESH_MS;
    } catch {
        return false;
    }
}

function markSynced(userId) {
    try { localStorage.setItem(syncedKey(userId), String(Date.now())); } catch { /* storage blocked */ }
}

// The card's last numbers, so the next visit shows them at once while every ride loads.
const cardKey = userId => `ts_card_${userId}`;

function readSavedCard(userId, now = Date.now()) {
    try {
        const saved = JSON.parse(localStorage.getItem(cardKey(userId)) || 'null');
        return saved?.stats?.lifetime > 0 && now - saved.at < SAVED_COPY_FRESH_MS ? saved.stats : null;
    } catch {
        return null;
    }
}

function saveCard(userId, stats) {
    try { localStorage.setItem(cardKey(userId), JSON.stringify({ at: Date.now(), stats })); } catch { /* storage blocked */ }
}

/**
 * TransitStats Trips Orchestrator
 */
export const Trips = {
    _readyPromise: null,
    _resolveReady: null,
    _prestoTrips: [],
    // Until both listeners have answered once, "no trips" only means "not loaded yet".
    _tripsLoaded: false,
    _prestoLoaded: false,
    loadError: false,
    _showingSavedCard: false,

    /** Fills the card with the numbers this browser last showed this rider, if they're recent. */
    showSavedCard(userId) {
        const stats = readSavedCard(userId);
        if (!stats || (this._tripsLoaded && this._prestoLoaded)) return false;
        this._showingSavedCard = true;
        setAtlasStats(stats);
        setAtlasCardLoaded();
        return true;
    },

    async init() {
        this._readyPromise = new Promise(resolve => { this._resolveReady = resolve; });

        // Let Firestore finish opening its local cache before attaching the
        // trip listener, so repeat visits can render cached trips immediately.
        await firestorePersistenceReady;
        
        // Connect to Firestore
        const userId = currentUser()?.uid;
        if (userId) {
            setTimeout(() => {
                if (this._tripsLoaded || !TripController.allTrips.length) return;
                this._tripsLoaded = true;
                this.sync(TripController.allTrips, TripController.activeTrip);
            }, SAVED_COPY_WAIT_MS);
            TripController.listen(
                userId,
                (trips, active) => {
                    this.loadError = false;
                    if (!TripController.fromCache) markSynced(userId);
                    if (!TripController.fromCache || isSavedCopyFresh(userId)) this._tripsLoaded = true;
                    this.sync(trips, active);
                    if (this._resolveReady) {
                        this._resolveReady();
                        this._resolveReady = null;
                    }
                },
                () => {
                    // A broken listener must not hang dashboard init forever —
                    // downstream setup (Stats, Profile agencies, icons) still
                    // needs to run, just against whatever data is already local.
                    this.loadError = true;
                    this._tripsLoaded = true;
                    this.sync(TripController.allTrips, TripController.activeTrip);
                    if (this._resolveReady) {
                        this._resolveReady();
                        this._resolveReady = null;
                    }
                },
            );
            this._listenPrestoTrips(userId);
        }

        // Stop metadata is enrichment, not a prerequisite for showing the
        // rider's trips. Let the map render saved coordinates first and load
        // the larger fallback library in the background.
        void this.loadStopsLibrary();
    },

    // Imported PRESTO activity lives in its own collection and has no
    // duration/route/stop shape, so it's kept out of TripController's stream
    // (which the trip feed and richer metrics assume is logged trips) and
    // fed separately into the map and the summary counts in sync().
    _listenPrestoTrips(userId) {
        db.collection('prestoTransactions').where('userId', '==', userId).onSnapshot(
            snap => {
                const records = snap.docs.map(doc => doc.data());
                this._prestoTrips = buildPrestoTrips(records);
                this._prestoLoaded = true;
                MapEngine.updatePrestoTrips(this._prestoTrips);
                this.sync(TripController.allTrips, TripController.activeTrip);
                rematchUnmatchedPresto(userId, snap.docs);
            },
            err => {
                console.error('PRESTO trips sync failed:', err);
                this._prestoLoaded = true;
                this.sync(TripController.allTrips, TripController.activeTrip);
            },
        );
    },

    async loadStopsLibrary() {
        const CACHE_KEY = 'ts_stops_library';
        const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours

        try {
            // 1. Try Cache
            const cached = localStorage.getItem(CACHE_KEY);
            if (cached) {
                const { data, timestamp } = JSON.parse(cached);
                if (Date.now() - timestamp < CACHE_TTL) {
                    PredictionEngine.stopsLibrary = data;
                    MapEngine.setStopSources({ firestoreStops: data });
                    this.sync(TripController.allTrips, TripController.activeTrip);
                    MapEngine.renderMarkers();
                    return;
                }
            }

            // 2. Fallback to Network
            const snap = await db.collection('stops').get();
            const data = snap.docs.map(doc => doc.data());
            
            PredictionEngine.stopsLibrary = data;
            MapEngine.setStopSources({ firestoreStops: data });
            this.sync(TripController.allTrips, TripController.activeTrip);
            MapEngine.renderMarkers();

            // 3. Save to Cache
            localStorage.setItem(CACHE_KEY, JSON.stringify({
                data,
                timestamp: Date.now()
            }));
        } catch (err) {
            console.error("Library sync failed:", err);
        }
    },

    /**
     * Primary Sync Loop - Re-renders all dependent views when data changes
     */
    sync(trips, active) {
        const loaded = this._tripsLoaded && this._prestoLoaded;
        // Half-loaded totals must not replace the saved ones already on the card.
        if (loaded || !this._showingSavedCard) {
            const stats = TripStatsView.render(trips, this._prestoTrips);
            const userId = currentUser()?.uid;
            if (loaded && userId && stats && !this.loadError && !TripController.fromCache) saveCard(userId, stats);
        }

        // Update Global Map
        MapEngine.updateTrips(trips);

        // A load error must never be mistaken for "no rides yet" — the CTA
        // stays hidden whenever the trip listener is broken.
        if (loaded) setAtlasCardLoaded();
        const isEmpty = trips.length === 0 && this._prestoTrips.length === 0;
        setAtlasCardEmptyState(loaded && isEmpty && !this.loadError);

    },
};
