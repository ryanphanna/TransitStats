import { db } from './firebase.js';
import { PredictionEngine } from './predict.js';

const CACHE_KEY = 'ts_stops_library';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * The stop library, for pages that group rides by stop in the browser (Recap and Wrapped).
 * The dashboard doesn't need it: the server places its stops (js/map/dashboard-data.js).
 */
export async function loadStopsLibrary() {
    try {
        const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
        if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
            PredictionEngine.stopsLibrary = cached.data;
            return;
        }
        const snap = await db.collection('stops').get();
        const data = snap.docs.map(doc => doc.data());
        PredictionEngine.stopsLibrary = data;
        localStorage.setItem(CACHE_KEY, JSON.stringify({ data, timestamp: Date.now() }));
    } catch (err) {
        console.error('Library sync failed:', err);
    }
}
