// The import's data work: which fares in the files are new, how many rides they make, saving them,
// and the words that say so. No page here; importer.js shows it.
import { db, serverTimestamp } from '../firebase.js';
import { prestoMatchFields } from './stop-matcher.js';
import { markMyMapChanged } from '../map/my-map.js';
import { buildPrestoTrips } from '../shared/presto-trips.js';
import {
    assertDatesReadable, fingerprint, isRecordUsable, markRefundedFares, parseCsv,
    summarize, toRecord, withoutCrossExportDuplicates,
} from './parse.js';

const BATCH_SIZE = 400;

function monthLabel(sortKey) {
    if (!Number.isFinite(sortKey)) return null;
    return new Date(sortKey).toLocaleDateString('en-CA', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function rangeLabel(records) {
    const keys = records.map(record => record.occurredAtSortKey).filter(Number.isFinite);
    if (!keys.length) return null;
    const first = monthLabel(Math.min(...keys));
    const last = monthLabel(Math.max(...keys));
    return first === last ? first : `${first} to ${last}`;
}

export function plural(count, word) {
    return `${count.toLocaleString('en-CA')} ${word}${count === 1 ? '' : 's'}`;
}

// The page counts rides, not rows (GO Transit taps on and off), paired as the dashboard pairs them.
// What `records` add is the difference they make to the saved rides, so the parts add up: a tap-off
// for a tap-on that's already saved completes that ride and adds none.
export function countRides(saved, records) {
    const before = buildPrestoTrips(saved).length;
    const rides = buildPrestoTrips([...saved, ...records]);
    const added = Math.max(0, rides.length - before);
    // A new ride shows on the map if either of its taps was matched to a stop.
    const old = new Set(saved);
    const matched = rides.filter(ride => {
        const taps = [ride.startRecord, ride.endRecord].filter(Boolean);
        return !taps.some(tap => old.has(tap)) && taps.some(tap => tap.stopMatchStatus === 'matched');
    }).length;
    return { added, total: rides.length, placed: Math.min(added, matched) };
}

// How many of these rides show on the map; the rest are saved and retried daily (rematch.js).
export function placedText(placed, total, { saved = false } = {}) {
    const missing = total - placed;
    const count = placed.toLocaleString('en-CA');
    if (!placed) return "We can't place these on the map yet, but we'll keep trying.";
    const first = saved
        ? `${missing ? count : total === 1 ? 'It' : `All ${count}`} ${placed === 1 ? 'is' : 'are'} on your map.`
        : `${missing ? count : total === 1 ? 'It' : `All ${count}`} will go on your map.`;
    if (!missing) return first;
    return `${first} We'll keep trying to place the other ${missing === 1 ? 'one' : missing.toLocaleString('en-CA')}.`;
}

export function importedNoteText(rows) {
    if (!rows?.length) return '';
    const range = rangeLabel(rows);
    const rides = buildPrestoTrips(rows).length;
    return `${plural(rides, 'ride')} imported${range ? ` · ${range}` : ''}`;
}

/** Every PRESTO row this rider has saved. */
export function readSavedRows(uid) {
    return db.collection('prestoTransactions').where('userId', '==', uid).get()
        .then(snap => snap.docs.map(doc => doc.data()));
}

/** Every row of the picked files, with refunded fares marked. */
export async function readFiles(files) {
    const recordsByFile = await Promise.all(files.map(async file => {
        const rows = parseCsv(await file.text());
        return rows.map((row, index) => toRecord(row, index + 2, file.name));
    }));
    const records = markRefundedFares(recordsByFile.flat());
    assertDatesReadable(records);
    return records;
}

/** The rows that are rides we can save. */
export function usableFares(records) {
    return records.filter(record => record.type === 'fare_payment' && !record.refunded && isRecordUsable(record));
}

export function noRidesText(records) {
    const summary = summarize(records);
    const skipped = Object.entries(summary.skipped).map(([label, count]) => `${count} ${label}`).join(', ');
    return `No rides to import in this file${skipped ? ` (it has ${skipped})` : ''}. Check it's the right export.`;
}

/**
 * Rides already saved (same ride from this export, or the same paid
 * fare from the other export) aren't counted or written again.
 */
export async function withoutSavedFares(fares, saved) {
    const savedFingerprints = new Set(saved.map(row => row.fingerprint).filter(Boolean));
    const fingerprints = await Promise.all(fares.map(record => fingerprint(record)));
    // PRESTO's Transaction History can list the same ride twice (same
    // time, place and balance); it saves as one ride, so count it once.
    const seen = new Set();
    return withoutCrossExportDuplicates(
        fares.filter((record, index) => {
            const key = fingerprints[index];
            if (savedFingerprints.has(key) || seen.has(key)) return false;
            seen.add(key);
            return true;
        }),
        saved,
    );
}

/** What these fares would add, and the stops they were matched to. `stops` is null if they didn't load. */
export function previewFares(saved, fares, stops) {
    const fields = stops ? fares.map(record => prestoMatchFields(record, stops)) : [];
    return {
        ...countRides(saved, fares.map((record, index) => ({ ...record, ...fields[index] }))),
        matchedStops: fields.filter(field => field.stopMatchStatus === 'matched').map(field => field.matchedStop),
    };
}

/** The rows to write for these fares. `stops` is null if they didn't load. */
export function rowsToSave(uid, fares, stops) {
    return Promise.all(fares.map(async record => ({
        ...record,
        ...(stops ? prestoMatchFields(record, stops) : {}),
        fingerprint: await fingerprint(record),
        userId: uid,
        importedAt: serverTimestamp(),
    })));
}

/** Writes the rows a batch at a time; `onBatch` hears how many are saved before each one. */
export async function saveRows(uid, rows, onBatch) {
    for (let start = 0; start < rows.length; start += BATCH_SIZE) {
        onBatch?.(start);
        const batch = db.batch();
        rows.slice(start, start + BATCH_SIZE).forEach(row => {
            // Doc ids are uid + content fingerprint: one user's re-imports
            // overwrite instead of duplicating, and two riders with an
            // identical fare never collide on the same document.
            const ref = db.collection('prestoTransactions').doc(`${uid}_${row.fingerprint}`);
            batch.set(ref, row, { merge: true });
        });
        await batch.commit();
        markMyMapChanged(uid);
    }
}

/** How many rides were added, and the done screen's words, from the saved rows before and after. */
export function importResult({ before, after, rows, stopsLoaded }) {
    const total = buildPrestoTrips(after).length;
    const added = Math.max(0, total - buildPrestoTrips(before).length);
    const { placed } = countRides(before, rows);
    // Rows another tab saved between the review and now.
    const repeats = rows.length > after.length - before.length ? Math.max(0, buildPrestoTrips(rows).length - added) : 0;
    const text = added > 0
        ? [
            stopsLoaded ? placedText(Math.min(placed, added), added, { saved: true }) : "We'll place them on your map soon.",
            repeats > 0 ? `${plural(repeats, 'ride')} ${repeats === 1 ? 'was' : 'were'} already imported.` : '',
            total > added ? `You now have ${plural(total, 'PRESTO ride')} in all.` : '',
        ].filter(Boolean).join(' ')
        : `Every ride in this file was already imported. You have ${plural(total, 'PRESTO ride')} in all.`;
    return { added, text };
}
