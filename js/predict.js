/**
 * TransitStats - browser stop canonicalizer.
 * Predictions run server-side (functions/lib/predict_v3.js); the browser only
 * needs the stops library and stop-name canonicalizing for the map.
 */
import { agencyKey } from './shared/agency-aliases.js';
import { buildStopNameIndex, canonicalStopName } from './shared/stop-names.js';

export const PredictionEngine = {
    /**
     * Stops library for name canonicalization. Replacing it resets the caches
     * built from the previous library.
     */
    _stopsLibrary: [],
    _stopsIndex: new Map(),
    _normCache: new Map(),

    get stopsLibrary() {
        return this._stopsLibrary;
    },

    set stopsLibrary(library) {
        this._stopsLibrary = library;
        this._stopsIndex = new Map();
        this._normCache = new Map();
    },

    /** Canonical stop name (js/shared/stop-names.js); null for no name. Each answer is remembered. */
    _canonicalizeStop(name, agency = null) {
        if (!name) return null;
        const cacheKey = `${agency ? agencyKey(agency) : ''}\u0000${name}`;
        if (this._normCache.has(cacheKey)) return this._normCache.get(cacheKey);

        if (this._stopsIndex.size === 0 && this.stopsLibrary && this.stopsLibrary.length > 0) {
            this._stopsIndex = buildStopNameIndex(this.stopsLibrary);
        }
        const result = canonicalStopName(name, this._stopsIndex, agency);
        this._normCache.set(cacheKey, result);
        return result;
    },
};
