// PRESTO usage-report CSV: parsing, classifying and summarising rows. Pure code, no Firebase.

const AGENCY_ALIASES = new Map([
    ['Toronto Transit Commission', 'TTC'],
    ['Mississauga Transit', 'MiWay'],
    ['Hamilton Street Railway', 'HSR'],
    ['York Region Transit', 'YRT'],
]);

const LOCATION_ALIASES = new Map([
    ['Toronto- New USBT', 'Union Station Bus Terminal'],
]);

const PDF_ERROR = 'That looks like the PDF version of the report. In PRESTO, open Transit Usage Report, pick a year, click Get Report, then choose Export CSV (not Download PDF) and upload that file.';
const DATE_FORMAT_EXAMPLE = '4/1/2026 2:01:25 PM';

export function parseCsv(rawText) {
    // Spreadsheet and browser exports often start with a UTF-8 byte order mark,
    // which would otherwise glue itself onto the first header ("\uFEFFDate").
    const text = String(rawText || '').replace(/^\uFEFF/, '');
    if (text.startsWith('%PDF')) throw new Error(PDF_ERROR);
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;

    for (let index = 0; index < text.length; index += 1) {
        const character = text[index];
        if (quoted) {
            if (character === '"' && text[index + 1] === '"') {
                field += '"';
                index += 1;
            } else if (character === '"') {
                quoted = false;
            } else {
                field += character;
            }
        } else if (character === '"') {
            quoted = true;
        } else if (character === ',') {
            row.push(field);
            field = '';
        } else if (character === '\n') {
            row.push(field.replace(/\r$/, ''));
            rows.push(row);
            row = [];
            field = '';
        } else {
            field += character;
        }
    }

    if (field || row.length > 0) {
        row.push(field.replace(/\r$/, ''));
        rows.push(row);
    }

    const [rawHeaders, ...values] = rows;
    const headers = rawHeaders?.map(header => header.trim());
    // Transaction History comes in two layouts (a PRESTO card's and a
    // contactless bank card's), both naming the usage report's columns differently.
    const cardHistory = headers?.includes('Service Provider Name') && headers.includes('Type') && headers.includes('Date');
    const contactlessHistory = headers?.includes('TransactionDateTime') && headers.includes('TapType');
    const usageReport = !cardHistory && headers?.includes('Date') && headers.includes('Type');
    if (!usageReport && !cardHistory && !contactlessHistory) {
        throw new Error('This does not look like a PRESTO Transit Usage Report or Transaction History export.');
    }
    return values
        .filter(value => value.length === headers.length && value.some(Boolean))
        .map(value => Object.fromEntries(headers.map((header, index) => [header, value[index]])))
        .map(row => {
            if (cardHistory) return { ...row, TransitAgency: row['Service Provider Name'], __history: true };
            if (contactlessHistory) return { ...row, Date: row.TransactionDateTime, Type: row.TapType, __history: true };
            return row;
        });
}

export function parseAmountCents(value) {
    const amount = Number(String(value || '').replace(/[$,]/g, ''));
    return Number.isFinite(amount) ? Math.round(amount * 100) : null;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** Transaction History dates: "21 May 2026 07:34 a.m." (no seconds). */
function parseHistoryDate(value) {
    const match = String(value || '').match(/^(\d{1,2}) ([A-Za-z]+) (\d{4}) (\d{1,2}):(\d{2}) ([ap])\.?m\.?$/i);
    const month = match ? MONTHS.findIndex(name => name.startsWith(match[2].toLowerCase().slice(0, 3))) : -1;
    if (!match || month < 0) return null;
    let hour = Number(match[4]);
    if (match[6].toLowerCase() === 'p' && hour !== 12) hour += 12;
    if (match[6].toLowerCase() === 'a' && hour === 12) hour = 0;
    return { local: value, sortKey: Date.UTC(Number(match[3]), month, Number(match[1]), hour, Number(match[5]), 0) };
}

export function parseDate(value) {
    const history = parseHistoryDate(value);
    if (history) return history;
    const match = String(value || '').match(
        /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2}) (AM|PM)$/i,
    );
    if (!match) return null;
    let hour = Number(match[4]);
    if (match[7].toUpperCase() === 'PM' && hour !== 12) hour += 12;
    if (match[7].toUpperCase() === 'AM' && hour === 12) hour = 0;
    return {
        local: value,
        sortKey: Date.UTC(Number(match[3]), Number(match[1]) - 1, Number(match[2]), hour, Number(match[5]), Number(match[6])),
    };
}

// Every boarding in Transaction History is a ride: a pass tap, a paid fare, a
// free transfer onto another vehicle, or a GO tap-on (its tap-off is the same
// ride, so it's skipped). Paid fares can also come from the Transit Usage
// Report, so the import skips any already saved (see withoutCrossExportDuplicates).
const HISTORY_RIDE_TYPES = new Set(['Transit Pass Tap', 'Fare Payment', 'Free Transfer', 'Tap On']);
function classifyHistoryType(value) {
    return HISTORY_RIDE_TYPES.has(value) ? 'fare_payment' : 'history_other';
}

// The two PRESTO exports write the same paid fare differently (Usage Report:
// stop code, seconds, negative amount; Transaction History: stop name, minutes,
// positive amount, and GO taps sometimes a minute apart), so their fingerprints
// differ. The same agency within two minutes identifies the same fare.
const SAME_FARE_WINDOW_MS = 2 * 60 * 1000;

function exportKind(record) {
    const raw = record?.raw || {};
    return 'Service Provider Name' in raw || 'TransactionDateTime' in raw ? 'history' : 'usage';
}

// Drops rides that the other PRESTO export already covers. Usage Report rows
// win over Transaction History rows for the same fare; a ride already saved
// wins over a new one. Repeats within one export are left alone (two fares a
// minute apart can be real), and re-importing the same export still lands on
// the same document ids.
// Only paid fares appear in both exports; pass taps and free transfers are
// only in Transaction History, so they are never treated as repeats.
function isPaidFare(record) {
    const type = record?.raw?.Type;
    return record?.type === 'fare_payment' && (type === 'Fare Payment' || (exportKind(record) === 'history' && type === 'Tap On'));
}

export function withoutCrossExportDuplicates(records, savedRows = []) {
    const timesByAgencyKind = new Map();
    const add = record => {
        if (!isPaidFare(record) || !Number.isFinite(record?.occurredAtSortKey)) return;
        const key = `${record.agency}|${exportKind(record)}`;
        if (!timesByAgencyKind.has(key)) timesByAgencyKind.set(key, []);
        timesByAgencyKind.get(key).push(record.occurredAtSortKey);
    };
    savedRows.filter(row => row.type === 'fare_payment').forEach(add);
    records.filter(record => exportKind(record) === 'usage').forEach(add);
    return records.filter(record => {
        if (!isPaidFare(record) || !Number.isFinite(record.occurredAtSortKey)) return true;
        const other = exportKind(record) === 'usage' ? 'history' : 'usage';
        const times = timesByAgencyKind.get(`${record.agency}|${other}`) || [];
        return !times.some(time => Math.abs(time - record.occurredAtSortKey) <= SAME_FARE_WINDOW_MS);
    });
}

export function classifyType(value) {
    if (value === 'Fare Payment') return 'fare_payment';
    if (value === 'Period Pass Load') return 'period_pass_load';
    if (value === 'Epurse Load') return 'epurse_load';
    if (/refund/i.test(String(value || ''))) return 'refund';
    return 'unknown';
}

// An unreadable amount stays null so the row is flagged, not imported as $0.
function negativeCents(cents) {
    return Number.isFinite(cents) ? -Math.abs(cents) : cents;
}

export function toRecord(row, rowNumber, fileName) {
    const date = parseDate(row.Date);
    const rawLocation = row.Location || null;
    return {
        source: 'presto',
        sourceFileName: fileName,
        sourceRowNumber: rowNumber,
        occurredAtLocal: row.Date || null,
        occurredAtSortKey: date?.sortKey || null,
        agency: AGENCY_ALIASES.get(row.TransitAgency) || row.TransitAgency || null,
        agencySource: row.TransitAgency || null,
        type: row.__history ? classifyHistoryType(row.Type) : classifyType(row.Type),
        ...(row.__history && row.Type === 'Transit Pass Tap' ? { passRide: true } : {}),
        // Transaction History lists a fare as a positive amount; the Usage Report
        // (and the rest of the app) stores charges as negative.
        amountCents: row.__history && (row.Type === 'Fare Payment' || row.Type === 'Tap On')
            ? negativeCents(parseAmountCents(row.Amount))
            : parseAmountCents(row.Amount),
        location: rawLocation,
        locationLabel: LOCATION_ALIASES.get(rawLocation) || rawLocation,
        locationAliasApplied: LOCATION_ALIASES.has(rawLocation),
        // Stop resolution is deliberately deferred. The raw PRESTO activity
        // remains importable even when a location is ambiguous or unknown.
        stopMatchStatus: 'pending',
        raw: Object.fromEntries(Object.entries(row).filter(([key]) => key !== '__history')),
    };
}

export async function fingerprint(record) {
    const input = JSON.stringify([
        record.occurredAtLocal,
        record.agencySource,
        record.location,
        record.type,
        record.amountCents,
    ]);
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

// If NO ride row has a readable date, the export is in a date format we don't
// handle; say so plainly instead of reporting every row as "needs review".
export function assertDatesReadable(records) {
    const fares = records.filter(record => record.type === 'fare_payment');
    if (fares.length === 0 || fares.some(record => Number.isFinite(record.occurredAtSortKey))) return;
    const sample = fares[0].occurredAtLocal || 'blank';
    throw new Error(`We couldn't read the dates in this file (for example "${sample}"). The importer expects dates like ${DATE_FORMAT_EXAMPLE}. Export the Transit Usage Report as CSV straight from PRESTO without opening and re-saving it.`);
}

function sameAgency(a, b) {
    return String(a.agency || a.agencySource || '').toLowerCase() === String(b.agency || b.agencySource || '').toLowerCase();
}

/**
 * A refund row that exactly reverses an earlier fare (same agency, same
 * amount, refund after the fare) cancels it: the fare isn't a ride we should
 * import or total. One refund cancels at most one fare, the closest earlier
 * one. Returns new records; cancelled fares get `refunded: true`.
 */
export function markRefundedFares(records) {
    const marked = records.map(record => ({ ...record }));
    const fares = marked.filter(record => record.type === 'fare_payment' && Number.isFinite(record.occurredAtSortKey) && record.amountCents < 0);
    marked
        .filter(record => record.type === 'refund' && Number.isFinite(record.occurredAtSortKey) && record.amountCents > 0)
        .sort((a, b) => a.occurredAtSortKey - b.occurredAtSortKey)
        .forEach(refund => {
            const target = fares
                .filter(fare => !fare.refunded && sameAgency(fare, refund)
                    && fare.amountCents === -refund.amountCents
                    && fare.occurredAtSortKey <= refund.occurredAtSortKey)
                .sort((a, b) => b.occurredAtSortKey - a.occurredAtSortKey)[0];
            if (target) target.refunded = true;
        });
    return marked;
}

export function isRecordUsable(record) {
    return Number.isFinite(record.occurredAtSortKey) && record.amountCents !== null;
}

export function summarize(records) {
    const refundedFares = records.filter(record => record.type === 'fare_payment' && record.refunded);
    const farePayments = records.filter(record => record.type === 'fare_payment' && !record.refunded);
    // Everything that isn't a fare or a card load is skipped on import. Count
    // those by the label PRESTO used so people can see what was left out.
    const skipped = {};
    records
        .filter(record => !['fare_payment', 'epurse_load', 'period_pass_load'].includes(record.type))
        .forEach(record => {
            const base = String(record.raw?.Type || 'Unlabelled').trim() || 'Unlabelled';
            skipped[base] = (skipped[base] || 0) + 1;
        });
    // Epurse loads fund the reloadable balance that fares are paid from, so
    // they're comparable to fareChargedCents. Period pass loads pay for a
    // separate all-you-can-ride subscription and have no per-fare relationship
    // at all. Combining them into one "loaded" total invites comparing it
    // against fares charged and concluding there's a large stray balance that
    // doesn't actually exist.
    const epurseLoads = records.filter(record => record.type === 'epurse_load');
    const passLoads = records.filter(record => record.type === 'period_pass_load');
    const dates = records
        .filter(record => Number.isFinite(record.occurredAtSortKey))
        .sort((left, right) => left.occurredAtSortKey - right.occurredAtSortKey);
    const agencies = {};
    records.forEach(record => {
        if (record.agency) agencies[record.agency] = (agencies[record.agency] || 0) + 1;
    });
    return {
        rows: records.length,
        farePayments: farePayments.length,
        passRides: farePayments.filter(record => record.passRide).length,
        epurseLoads: epurseLoads.length,
        passLoads: passLoads.length,
        // GO's tap-in/tap-out pairs can include a small positive adjustment at
        // exit, so this is the net amount actually charged, not a sum of charges.
        fareChargedCents: -farePayments.reduce((total, record) => total + (record.amountCents || 0), 0),
        epurseLoadedCents: epurseLoads.reduce((total, record) => total + (record.amountCents || 0), 0),
        passLoadedCents: passLoads.reduce((total, record) => total + (record.amountCents || 0), 0),
        first: dates[0]?.occurredAtLocal || null,
        last: dates.at(-1)?.occurredAtLocal || null,
        agencies,
        // Only fare payments are ever persisted (see the import handler below),
        // so an invalid Period Pass Load or Epurse Load row would be discarded
        // either way — it must not block importable fare payments.
        invalidRows: farePayments.filter(record => !isRecordUsable(record)).length,
        refundedFares: refundedFares.length,
        refundedCents: -refundedFares.reduce((total, record) => total + (record.amountCents || 0), 0),
        skipped,
    };
}

export function money(cents) {
    const amount = Math.abs(cents) / 100;
    return `${cents < 0 ? '-' : ''}$${amount.toFixed(2)}`;
}
