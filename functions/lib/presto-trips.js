// GENERATED from js/shared/presto-trips.js by scripts/sync-shared.mjs. Do not edit.
// Turns imported PRESTO fare rows into trips. Single source of truth for the
// app and the public profile function (functions/lib/presto-trips.js is
// generated from this file by `npm run sync:shared`). Depends only on agency-aliases.
const { agencyKey } = require('./agency-aliases');

// Longest plausible gap between a GO tap-on and its tap-off.
const GO_MAX_TRIP_GAP_MS = 4 * 60 * 60 * 1000;

function isGoTransitRecord(record) {
    return agencyKey(record?.agency || record?.agencySource || '') === 'go transit';
}

// Row types in PRESTO's Transaction History that are always a boarding: its tap-offs
// have their own type, which the import leaves out, and a tap-on can cost $0.00.
const BOARDING_TYPES = new Set(['Transit Pass Tap', 'Free Transfer', 'Tap On']);

// In the Usage Report, GO taps on (a charge, negative) and off (usually an adjustment, zero
// or positive; see isChargedExit for the other kind). A row with no amount is assumed to be
// an exit.
function looksLikeExit(record) {
    if (BOARDING_TYPES.has(record?.raw?.Type)) return false;
    return !(Number.isFinite(record?.amountCents) && record.amountCents < 0);
}

// Transaction History rows, by the columns only that export has (it has "Fare Payment" rows too).
function isHistoryRow(record) {
    const raw = record?.raw || {};
    return 'Service Provider Name' in raw || 'TransactionDateTime' in raw;
}

function isUsageReportCharge(record) {
    return record?.raw?.Type === 'Fare Payment' && !isHistoryRow(record)
        && Number.isFinite(record.amountCents) && record.amountCents < 0;
}

// Where a tap was, for comparing two taps; empty when PRESTO gave no place (blank or all zeros).
function placeOf(record) {
    const place = String(record?.location || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    return /^0*$/.test(place) ? '' : place;
}

// A tap's time, or null when the row has none (missing, unreadable or zero).
function timeOf(record) {
    const time = Number(record?.occurredAtSortKey);
    return Number.isFinite(time) && time > 0 ? time : null;
}

// GO can take a base fare at tap-on and the rest at tap-off, so in the Usage Report a second
// charge at a different place ends the open ride. It is a boarding after all when the next row
// gives money back in time: only a tap-off does that, so the charge before it was the tap-on.
function isChargedExit(open, record, next) {
    if (!isUsageReportCharge(open) || !isUsageReportCharge(record)) return false;
    const from = placeOf(open);
    const to = placeOf(record);
    if (!from || !to || from === to) return false;
    const nextIsRefund = next && looksLikeExit(next) && next.amountCents > 0
        && timeOf(next) - timeOf(record) <= GO_MAX_TRIP_GAP_MS;
    return !nextIsRefund;
}

/**
 * PRESTO lists every tap as its own row. Non-GO agencies tap once per trip.
 * GO taps on and off, so its rows are paired in time order: an exit row
 * completes the open boarding only if it comes within GO_MAX_TRIP_GAP_MS and
 * is not itself a new boarding. This way one missed tap-off leaves that single
 * trip boarding-only instead of shifting every later pair. A GO row with no
 * time can't be put in order, so it stays its own ride and is never paired.
 */
function buildPrestoTrips(records = []) {
    const trips = [];
    const goRecords = [];

    for (const record of records) {
        if (record?.type !== 'fare_payment') continue;
        if (isGoTransitRecord(record) && timeOf(record) !== null) {
            goRecords.push(record);
        } else {
            trips.push({ source: 'presto', agency: record.agency, startRecord: record, endRecord: null });
        }
    }

    goRecords.sort((a, b) => timeOf(a) - timeOf(b));

    let open = null;
    const close = (startRecord, endRecord = null) => {
        trips.push({ source: 'presto', agency: startRecord.agency, startRecord, endRecord });
    };

    for (const [index, record] of goRecords.entries()) {
        if (!open) {
            // An exit with no boarding still happened as a trip; keep it.
            if (looksLikeExit(record) && Number.isFinite(record.amountCents) && record.amountCents > 0) {
                close(record);
            } else {
                open = record;
            }
            continue;
        }

        const gap = timeOf(record) - timeOf(open);
        if (gap <= GO_MAX_TRIP_GAP_MS && (looksLikeExit(record) || isChargedExit(open, record, goRecords[index + 1]))) {
            close(open, record);
            open = null;
        } else {
            close(open);
            open = record;
        }
    }
    if (open) close(open);

    return trips;
}

module.exports = { GO_MAX_TRIP_GAP_MS, buildPrestoTrips };
