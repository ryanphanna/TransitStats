import { db } from '../firebase.js';
import { preparePrestoStops, prestoMatchFields } from '../presto-stop-matcher.js';
import { PredictionEngine } from '../predict.js';
import { loadAtlasStops } from '../atlas-stops.js';

// Each fare row is matched to the stop library (the same matcher the map uses)
// when it is imported, and the result is saved on the row. The preview runs
// the same match so its count is what actually gets saved.
// Atlas (each agency's full stop list) fills in stops the library doesn't have.
const stopReads = new Map();
export function loadPrestoStops(records) {
    const agencies = [...new Set(records.map(record => record.agency).filter(Boolean))].sort();
    const key = agencies.join('|');
    if (!stopReads.has(key)) {
        const cached = PredictionEngine.stopsLibrary;
        const read = Promise.all([
            Promise.resolve().then(() => (Array.isArray(cached) && cached.length
                ? cached
                : db.collection('stops').get().then(snap => snap.docs.map(doc => ({ id: doc.id, ...doc.data() }))))),
            Promise.resolve().then(() => loadAtlasStops(agencies)).catch(() => []),
        ]).then(([firestoreStops, atlasStops]) => preparePrestoStops({ firestoreStops, atlasStops }));
        read.catch(() => { if (stopReads.get(key) === read) stopReads.delete(key); });
        stopReads.set(key, read);
    }
    return stopReads.get(key);
}

// The "later" step: rides saved without a stop usually need a manual fix (a
// stop alias or a new library stop, same as trips flagged for review). Once that
// fix lands, they are tried again at most once a day when the dashboard loads. Only rows that now match are written.
const REMATCH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const rematchStarted = new Set();
export async function rematchUnmatchedPresto(userId, { now = Date.now() } = {}) {
    if (!userId || rematchStarted.has(userId)) return 0;
    rematchStarted.add(userId);
    const stampKey = `ts_presto_rematch_${userId}`;
    try {
        if (now - Number(localStorage.getItem(stampKey) || 0) < REMATCH_INTERVAL_MS) return 0;
    } catch { /* storage blocked: just run */ }
    try {
        // Only the rows still waiting are read, not every ride.
        const snap = await db.collection('prestoTransactions')
            .where('userId', '==', userId).where('stopMatchStatus', 'in', ['unmatched', 'ambiguous', 'pending']).get();
        const waiting = snap.docs.filter(doc => doc.data().type === 'fare_payment');
        if (!waiting.length) return 0;
        const stops = await loadPrestoStops(waiting.map(doc => doc.data()));
        const updates = waiting
            .map(doc => ({ doc, fields: prestoMatchFields(doc.data(), stops) }))
            .filter(({ fields }) => fields.stopMatchStatus === 'matched');
        for (let start = 0; start < updates.length; start += 400) {
            const batch = db.batch();
            updates.slice(start, start + 400).forEach(({ doc, fields }) => batch.update(doc.ref, fields));
            await batch.commit();
        }
        try { localStorage.setItem(stampKey, String(now)); } catch { /* ignore */ }
        return updates.length;
    } catch (error) {
        console.warn('PRESTO re-match skipped:', error);
        return 0;
    }
}
