// "Download my data" (Settings → Account). Reads the rider's own trips,
// profile and imported PRESTO rides with their own Firestore access (the
// rules already let a rider read these) and saves one .zip holding:
//   transitstats-data.json  everything, every field
//   trips.csv               one row per trip, the main columns
// The zip is written here (stored, not compressed) so no library is needed and
// the browser saves a single file instead of asking to allow two downloads.

import { timezoneForAgency } from './agency-timezones.js';

// Admin flags on the profile are not the rider's data.
const PROFILE_EXCLUDED_FIELDS = new Set(['isAdmin', 'pilot']);

/** Firestore values -> plain JSON (timestamps become ISO strings). */
export function toPlain(value) {
    if (value === null || value === undefined) return value ?? null;
    if (Array.isArray(value)) return value.map(toPlain);
    if (typeof value !== 'object') return value;
    if (typeof value.toDate === 'function') {
        const date = value.toDate();
        return Number.isNaN(date?.getTime?.()) ? null : date.toISOString();
    }
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
    if (typeof value.latitude === 'number' && typeof value.longitude === 'number' && Object.keys(value).length <= 2) {
        return { latitude: value.latitude, longitude: value.longitude };
    }
    if (typeof value.path === 'string' && typeof value.id === 'string' && value.firestore) return value.path;
    const out = {};
    for (const [key, inner] of Object.entries(value)) out[key] = toPlain(inner);
    return out;
}

export function exportableProfile(profile) {
    if (!profile) return null;
    const out = {};
    for (const [key, value] of Object.entries(profile)) {
        if (!PROFILE_EXCLUDED_FIELDS.has(key)) out[key] = toPlain(value);
    }
    return out;
}

function toDate(value) {
    if (!value) return null;
    if (typeof value.toDate === 'function') return value.toDate();
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

// Dates and times are shown where the trip happened (its stored timezone, else
// its agency's), falling back to this browser's timezone.
function formatParts(date, timeZone) {
    if (!date) return { date: '', time: '' };
    const options = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
    let parts;
    try {
        parts = new Intl.DateTimeFormat('en-CA', { ...options, ...(timeZone ? { timeZone } : {}) }).formatToParts(date);
    } catch {
        parts = new Intl.DateTimeFormat('en-CA', options).formatToParts(date);
    }
    const get = type => parts.find(part => part.type === type)?.value || '';
    return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

const TRIP_CSV_COLUMNS = [
    'date', 'start_time', 'end_time', 'route', 'direction', 'agency',
    'start_stop_name', 'start_stop_code', 'end_stop_name', 'end_stop_code',
    'duration_minutes', 'notes', 'trip_id',
];

function csvCell(value) {
    if (value === null || value === undefined) return '';
    let text = String(value);
    // Spreadsheet apps run cells starting with these as formulas.
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function tripsToCsv(trips) {
    const sorted = [...trips].sort((a, b) => (toDate(a.startTime)?.getTime() || 0) - (toDate(b.startTime)?.getTime() || 0));
    const rows = sorted.map(trip => {
        const start = formatParts(toDate(trip.startTime), trip.timezone || timezoneForAgency(trip.agency));
        const end = formatParts(toDate(trip.endTime), trip.timezone || timezoneForAgency(trip.agency));
        return [
            start.date,
            start.time,
            end.time,
            trip.route,
            trip.direction,
            trip.agency,
            trip.startStopName || trip.startStop,
            trip.startStopCode,
            trip.endStopName || trip.endStop,
            trip.endStopCode,
            Number.isFinite(Number(trip.duration)) && trip.duration !== null && trip.duration !== '' ? Number(trip.duration) : '',
            trip.notes,
            trip.id,
        ].map(csvCell).join(',');
    });
    return [TRIP_CSV_COLUMNS.join(','), ...rows].join('\r\n') + '\r\n';
}

// --- Minimal zip writer (stored entries, no compression) ---

let crcTable = null;
function crc32(bytes) {
    if (!crcTable) {
        crcTable = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
            crcTable[n] = c >>> 0;
        }
    }
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

function dosDateTime(date) {
    const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
    const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    return { time, day };
}

/** files: [{ name, text }] -> Uint8Array of a .zip */
export function buildZip(files, now = new Date()) {
    const encoder = new TextEncoder();
    const { time, day } = dosDateTime(now);
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const file of files) {
        const name = encoder.encode(file.name);
        const data = encoder.encode(file.text);
        const crc = crc32(data);
        const local = new Uint8Array(30 + name.length);
        const lv = new DataView(local.buffer);
        lv.setUint32(0, 0x04034B50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(6, 0x0800, true); // UTF-8 names
        lv.setUint16(8, 0, true); // stored
        lv.setUint16(10, time, true);
        lv.setUint16(12, day, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, data.length, true);
        lv.setUint32(22, data.length, true);
        lv.setUint16(26, name.length, true);
        local.set(name, 30);

        const central = new Uint8Array(46 + name.length);
        const cv = new DataView(central.buffer);
        cv.setUint32(0, 0x02014B50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint16(12, time, true);
        cv.setUint16(14, day, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, data.length, true);
        cv.setUint32(24, data.length, true);
        cv.setUint16(28, name.length, true);
        cv.setUint32(42, offset, true);
        central.set(name, 46);

        locals.push(local, data);
        centrals.push(central);
        offset += local.length + data.length;
    }
    const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054B50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);

    const out = new Uint8Array(offset + centralSize + end.length);
    let position = 0;
    for (const part of [...locals, ...centrals, end]) {
        out.set(part, position);
        position += part.length;
    }
    return out;
}

/** Reads the rider's own data. Every read is filtered to their uid. */
export async function collectMyData(db, user) {
    const [profileDoc, tripsSnap, prestoSnap] = await Promise.all([
        db.collection('profiles').doc(user.uid).get(),
        db.collection('trips').where('userId', '==', user.uid).get(),
        db.collection('prestoTransactions').where('userId', '==', user.uid).get(),
    ]);
    const profileExists = typeof profileDoc.exists === 'function' ? profileDoc.exists() : profileDoc.exists;
    const trips = tripsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    const prestoTransactions = prestoSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    return {
        profile: profileExists ? profileDoc.data() : null,
        trips,
        prestoTransactions,
    };
}

export function buildExportFiles({ profile, trips, prestoTransactions }, { user, now = new Date() } = {}) {
    const json = {
        exportedAt: now.toISOString(),
        account: { userId: user?.uid || null, email: user?.email || null },
        profile: exportableProfile(profile),
        trips: trips.map(toPlain),
        prestoTransactions: prestoTransactions.map(toPlain),
    };
    return [
        { name: 'transitstats-data.json', text: JSON.stringify(json, null, 2) },
        { name: 'trips.csv', text: tripsToCsv(trips) },
    ];
}

function exportFileName(now = new Date()) {
    const pad = value => String(value).padStart(2, '0');
    return `transitstats-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.zip`;
}

export async function downloadMyData({ db, user, doc = document, win = window }) {
    const data = await collectMyData(db, user);
    const now = new Date();
    const zip = buildZip(buildExportFiles(data, { user, now }), now);
    const blob = new Blob([zip], { type: 'application/zip' });
    const url = win.URL.createObjectURL(blob);
    const link = doc.createElement('a');
    link.href = url;
    link.download = exportFileName(now);
    link.rel = 'noopener';
    doc.body.appendChild(link);
    link.click();
    link.remove();
    win.setTimeout(() => win.URL.revokeObjectURL(url), 60 * 1000);
    return { trips: data.trips.length, prestoTransactions: data.prestoTransactions.length };
}
