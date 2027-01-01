// GENERATED from js/shared/trip-stats.js by scripts/sync-shared.mjs. Do not edit.
// How trips are counted, for the website (dashboard, public profile, recap)
// and for ASK. Every total both sides show comes from the functions here, so
// the same trips give the same numbers everywhere: which records count, which
// are finished, how imported PRESTO rides join in, canonical agency names, and
// the tallies by agency, route, stop, day, month, year and weekday.
//
// Single source of truth: functions/lib/trip-stats.js is generated from this
// file by `npm run sync:shared` (a test fails if the copy drifts). Keep it to
// plain `export const` / `export function`, importing only from other shared
// modules.
const { agencyKey, canonicalAgency, stopBelongsToAgency } = require('./agency-aliases');
const { agencyInfo, timezoneForAgency } = require('./agency-timezones');
const { stopGroupName } = require('./stop-names');
const { isFarApart, validLocation } = require('./stop-locator');
const { summaryTrips } = require('./ride-merge');

// A trip with no end time stays "active" (off the history) for this long.
const ACTIVE_TRIP_WINDOW_MS = 6 * 60 * 60 * 1000;

// Amtrak and VIA trains can run for days (the Canadian is about 97 hours before delays).
const LONG_TRAIN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const LONG_TRAIN_AGENCIES = new Set(['Amtrak', 'VIA Rail']);

/** How long this trip stays active with no end time. */
function activeTripWindowMs(trip) {
    return LONG_TRAIN_AGENCIES.has(tripAgency(trip)) ? LONG_TRAIN_WINDOW_MS : ACTIVE_TRIP_WINDOW_MS;
}

// Trips with no stored timezone and no known agency are assumed to be in the Toronto area.
const DEFAULT_TRIP_TIME_ZONE = 'America/Toronto';

function agencyCountry(agency) {
    return typeof agency === 'string' ? agencyInfo(agency)?.country || null : null;
}

function tripStartDate(trip) {
    const value = trip?.startTime;
    // No start time means no date. `new Date(null)` would be 1 January 1970.
    if (value === null || value === undefined) return null;
    const date = value.toDate ? value.toDate() : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function tripStartMs(trip) {
    const date = tripStartDate(trip);
    return date ? date.getTime() : NaN;
}

/** Still in progress: no end time, not discarded, and inside its window (6 hours; 7 days on Amtrak and VIA). */
function isActiveTrip(trip, now = Date.now()) {
    if (trip?.endTime || trip?.discarded) return false;
    return now - tripStartMs(trip) < activeTripWindowMs(trip);
}

/** Belongs in history: finished, discarded, or past its window. */
function isHistoryTrip(trip, now = Date.now()) {
    if (trip?.endTime || trip?.discarded) return true;
    return now - tripStartMs(trip) >= activeTripWindowMs(trip);
}

/**
 * A text that could not be read as a trip: saved from the fallback path with
 * no start time, route or agency.
 */
function isUnreadableText(trip) {
    return trip?.source === 'sms_fallback' && tripStartDate(trip) === null && !trip.route && !tripAgency(trip);
}

// Whether unreadable texts that reach history (the discarded ones) count as
// trips. They do not (CIV-1378): they have no route, stop or time, so they
// are left out of every total on the website and in ASK.
const COUNT_UNREADABLE_TEXTS = false;

/** A counted trip: in history and, unless unreadable texts count, not one of those. */
function isCountedTrip(trip, now = Date.now(), countUnreadableTexts = COUNT_UNREADABLE_TEXTS) {
    if (!isHistoryTrip(trip, now)) return false;
    return countUnreadableTexts || !isUnreadableText(trip);
}

/** The logged trips every total is based on. */
function countedTrips(trips, now = Date.now(), countUnreadableTexts = COUNT_UNREADABLE_TEXTS) {
    return (trips || []).filter(trip => isCountedTrip(trip, now, countUnreadableTexts));
}

/**
 * Everything that counts as a trip: counted logged trips plus the imported
 * PRESTO rides (from buildPrestoTrips) that were not also logged. Imported
 * rides carry only an agency and a start time.
 */
function countedRides(loggedTrips, prestoTrips = [], { now = Date.now(), countUnreadableTexts = COUNT_UNREADABLE_TEXTS } = {}) {
    return summaryTrips(countedTrips(loggedTrips, now, countUnreadableTexts), prestoTrips);
}

/** Finished trips: those with a recorded duration. Used for durations only, never for a trip count. */
function finishedTrips(trips) {
    return (trips || []).filter(trip => trip.duration > 0);
}

/**
 * The zone a trip is counted in: the one saved on it, else its agency's, else
 * Toronto. Never the server clock.
 */
function storedTripTimeZone(trip) {
    return trip?.timezone || timezoneForAgency(tripAgency(trip)) || DEFAULT_TRIP_TIME_ZONE;
}

const DAY_FORMATTERS = new Map();

function dayFormatter(timeZone) {
    if (!DAY_FORMATTERS.has(timeZone)) {
        let formatter;
        try {
            formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
        } catch {
            formatter = timeZone === DEFAULT_TRIP_TIME_ZONE ? null : dayFormatter(DEFAULT_TRIP_TIME_ZONE);
        }
        DAY_FORMATTERS.set(timeZone, formatter);
    }
    return DAY_FORMATTERS.get(timeZone);
}

const pad = value => String(value).padStart(2, '0');

/**
 * The calendar day a date falls on, as YYYY-MM-DD. With no timeZone it uses
 * the runtime's local time (the viewer's browser on the dashboard).
 */
function tripDayKey(date, timeZone = null) {
    if (!timeZone) return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    return dayFormatter(timeZone).format(date);
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Whole days since 1970 for a YYYY-MM-DD key, so days can be compared and stepped.
function dayNumber(dayKey) {
    const [year, month, day] = dayKey.split('-').map(Number);
    return Date.UTC(year, month - 1, day) / 86400000;
}

/** The Monday that starts a day's week, as YYYY-MM-DD. */
function weekStartKey(dayKey) {
    const number = dayNumber(dayKey);
    const weekday = new Date(number * 86400000).getUTCDay();
    return new Date((number - ((weekday + 6) % 7)) * 86400000).toISOString().slice(0, 10);
}

/**
 * Every trip is placed on the calendar day it happened in its own time zone
 * (storedTripTimeZone, which covers imported PRESTO rides), the
 * same on the dashboard, public profile and in ASK (CIV-1394). `timeZoneFor`
 * overrides that per trip (tests). `timeZone` is only the zone "today" is
 * read in; with none, "today" is the runtime's local day.
 */
function zoneOf(trip, { timeZoneFor = null } = {}) {
    return timeZoneFor ? timeZoneFor(trip) : storedTripTimeZone(trip);
}

const HOUR_FORMATTERS = new Map();

function hourFormatter(timeZone) {
    if (!HOUR_FORMATTERS.has(timeZone)) {
        let formatter;
        try {
            formatter = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' });
        } catch {
            formatter = timeZone === DEFAULT_TRIP_TIME_ZONE ? null : hourFormatter(DEFAULT_TRIP_TIME_ZONE);
        }
        HOUR_FORMATTERS.set(timeZone, formatter);
    }
    return HOUR_FORMATTERS.get(timeZone);
}

/**
 * The local calendar day a trip started on, or null when it has no start time:
 * `{ dayKey, month, year, weekday }` (YYYY-MM-DD, YYYY-MM, number, day name).
 */
function tripLocalDay(trip, options = {}) {
    const date = tripStartDate(trip);
    if (!date) return null;
    const dayKey = tripDayKey(date, zoneOf(trip, options));
    return {
        dayKey,
        month: dayKey.slice(0, 7),
        year: Number(dayKey.slice(0, 4)),
        weekday: DAY_NAMES[new Date(dayNumber(dayKey) * 86400000).getUTCDay()],
    };
}

/** The local hour (0-23) a trip started at in its own time zone, or null when it has no start time. */
function tripLocalHour(trip, options = {}) {
    const date = tripStartDate(trip);
    if (!date) return null;
    return Number(hourFormatter(zoneOf(trip, options)).format(date)) % 24;
}

/** Trips that started on the local days `fromDay` to `toDay` (YYYY-MM-DD), inclusive. */
function tripsBetweenDays(trips, fromDay, toDay, options = {}) {
    return (trips || []).filter(trip => {
        const local = tripLocalDay(trip, options);
        return local && local.dayKey >= fromDay && local.dayKey <= toDay;
    });
}

const tally = (counts, key) => { counts[key] = (counts[key] || 0) + 1; };

/** `[name, count]` pairs, most trips first. */
function sortedCounts(counts) {
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
}

/** Trip counts per day, week (by its Monday), month, year and weekday, and how many trips have no date. */
function tripsByDate(trips, options = {}) {
    const byDay = {};
    const byWeek = {};
    const byMonth = {};
    const byYear = {};
    const byWeekday = {};
    let withoutDate = 0;
    (trips || []).forEach(trip => {
        const local = tripLocalDay(trip, options);
        if (!local) { withoutDate++; return; }
        tally(byDay, local.dayKey);
        tally(byWeek, weekStartKey(local.dayKey));
        tally(byMonth, local.month);
        tally(byYear, local.year);
        tally(byWeekday, local.weekday);
    });
    return { byDay, byWeek, byMonth, byYear, byWeekday, withoutDate, daysRidden: Object.keys(byDay).length };
}

/**
 * Longest run of consecutive days ridden, and the current run (0 unless the
 * rider rode today or yesterday). `longestStart` and `longestEnd` are the first
 * run of that length, as YYYY-MM-DD (left out when there are no days).
 */
function ridingStreaks(trips, options = {}) {
    const days = Object.keys(tripsByDate(trips, options).byDay).map(dayNumber).sort((a, b) => a - b);
    let longest = 0;
    let longestLast = null;
    let run = 0;
    days.forEach((day, index) => {
        run = index > 0 && day - days[index - 1] === 1 ? run + 1 : 1;
        if (run > longest) { longest = run; longestLast = day; }
    });
    const dayKey = number => new Date(number * 86400000).toISOString().slice(0, 10);
    const today = dayNumber(tripDayKey(options.now ? new Date(options.now) : new Date(), options.timeZone || null));
    const last = days[days.length - 1];
    // A ride in a zone ahead of the viewer's can already be dated tomorrow.
    const current = last >= today - 1 && last <= today + 1 ? run : 0;
    return {
        longest,
        current,
        daysRidden: days.length,
        ...(longest ? { longestStart: dayKey(longestLast - longest + 1), longestEnd: dayKey(longestLast) } : {}),
    };
}

/** Rides started in the last 7 and 30 days, from their start dates. */
function recentWindowCounts(startDates, now = new Date()) {
    const sevenDaysAgo = new Date(now);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const thirtyDaysAgo = new Date(now);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    let thisWeek = 0;
    let thisMonth = 0;
    (startDates || []).forEach(date => {
        if (date >= sevenDaysAgo) thisWeek++;
        if (date >= thirtyDaysAgo) thisMonth++;
    });
    return { thisMonth, thisWeek };
}

/** Trip counts for lifetime, the last 30 and 7 days, and distinct days ridden. */
function computePeriodCounts(trips, { now = new Date(), timeZoneFor = null } = {}) {
    const startDates = [];
    const riddenDays = new Set();
    (trips || []).forEach(trip => {
        const date = tripStartDate(trip);
        if (!date) return;
        riddenDays.add(tripLocalDay(trip, { timeZoneFor }).dayKey);
        startDates.push(date);
    });

    return {
        lifetime: trips?.length || 0,
        ...recentWindowCounts(startDates, now),
        daysRidden: riddenDays.size,
    };
}

/** A trip's agency under its canonical name (spelling variants merge), or null when it has none. */
function tripAgency(trip) {
    const name = typeof trip?.agency === 'string' ? canonicalAgency(trip.agency) : '';
    return name || null;
}

/**
 * [agency, count] pairs for these agency names, most first. One agency under two spellings or
 * capitals counts once, shown as the spelling used most.
 */
function agencyCounts(names) {
    const groups = new Map();
    (names || []).forEach(name => {
        const key = agencyKey(name);
        if (!key) return;
        if (!groups.has(key)) groups.set(key, {});
        tally(groups.get(key), canonicalAgency(name));
    });
    return [...groups.values()]
        .map(spellings => [sortedCounts(spellings)[0][0], Object.values(spellings).reduce((a, b) => a + b, 0)])
        .sort((a, b) => b[1] - a[1]);
}

/** Trips per canonical agency, most first, and how many trips have no agency. */
function tripsByAgency(trips) {
    const names = (trips || []).map(tripAgency);
    return { counts: agencyCounts(names.filter(Boolean)), withoutAgency: names.filter(name => !name).length };
}

function countAgencies(trips) {
    return tripsByAgency(trips).counts.length;
}

function countCountries(trips) {
    return new Set((trips || [])
        .map(trip => agencyCountry(trip.agency))
        .filter(Boolean)).size;
}

// Agencies where a letter after the number names a route of its own, not a branch. Every other
// agency, and a ride with no agency, has its letters counted with the number (510A is 510).
// Test cases, shared with the iPhone app: tests/fixtures/route-keys.json.
const OWN_ROUTE_LETTERS = new Map([
    // Atlas route list: 61A to 61D are listed with no 61, and 51L, 53L, 71A to 71D beside 51, 53, 71.
    ['PRT', /./],
    // Atlas route list: 51A and 51B with no 51, 1T with no 1, 72M beside 72 on other streets.
    ['AC Transit', /./],
    // Atlas route list: 8A, 49B, 54A and 54B are listed with their own names (South Halsted, South Cicero).
    ['CTA', /./],
    // Atlas route list: R and X are rapid and express routes listed beside the local one (38R beside 38).
    ['Muni', /./],
    // Atlas route list: 10X (The High Line) is listed with no 10. 103B is a run of 103, so it merges.
    ['High Valley Transit', /^10x$/i],
    // ratp.fr/en/plans-lignes/metro lists 3bis and 7bis as lines apart from 3 and 7 (Atlas has no RATP list).
    ['RATP', /^[37]b$/i],
].map(([agency, letters]) => [agencyKey(agency), letters]));

// Two names one agency's route is saved under. Only certain pairs: a short form that can mean nothing else there.
const SAME_ROUTE = new Map([
    // GO's Lakeshore West line, and the Union Pearson Express.
    ['GO Transit', { lsw: 'Lakeshore West', up: 'UP Express' }],
].map(([agency, names]) => [agencyKey(agency), names]));

// Words after a route number that describe one run of that route, not another route.
const SERVICE_WORDS = /\b(shuttle|short[\s-]*turn|replacement|bus)\b|^\(?\s*to\s/i;

/**
 * The route a saved label counts as, for totals and rankings only (the ride keeps its label).
 * Branches, shuttles and short turns of a numbered route are that route ("510b Shuttle" is 510,
 * "Line 1" is 1), except where the agency's letters are routes of their own (PRT 61A).
 * Named routes (Lakeshore West, FX2, L5) are returned as typed, except a second name for one (GO's LSW).
 */
function routeKey(route, agency) {
    const typed = String(route ?? '').trim();
    const [, number, letter = '', rest = ''] = typed.match(/^(?:line\s+(?=\d))?(\d+)([a-z])?(?![a-z0-9])\s*(.*)$/i) || [];
    if (number && (!rest || (/^-?\s*[a-z(]/i.test(rest) && SERVICE_WORDS.test(rest)))) {
        const ownRoute = letter && OWN_ROUTE_LETTERS.get(agencyKey(agency))?.test(number + letter);
        return ownRoute ? number + letter.toUpperCase() : number;
    }
    const names = SAME_ROUTE.get(agencyKey(agency));
    if (names && Object.hasOwn(names, typed.toLowerCase())) return names[typed.toLowerCase()];
    const lettered = typed.match(/^(\d+)([a-z]+)$/i);
    return lettered ? lettered[1] + lettered[2].toUpperCase() : typed;
}

/**
 * A route is an agency plus a number: TTC 1 and STM 1 are two routes, and two spellings of one agency
 * (NFTA, NFTA Metro) are one. This is the identity every total and ranking counts by ('' with no route).
 */
function routeId(trip) {
    const key = routeKey(trip?.route, trip?.agency);
    return key ? `${agencyKey(tripAgency(trip))}|${key.toLowerCase()}` : '';
}

/**
 * The routes in these trips, most ridden first: `routes` is [{ id, name, agency, count }], and `of(trip)`
 * gives a trip's entry (null with no route). `name` is the route without its agency, in the spelling most
 * often typed, so two agencies' routes can share a name. Ties go by name, numbers in order, then agency.
 */
function routeGroups(trips) {
    const groups = new Map();
    (trips || []).forEach(trip => {
        const id = routeId(trip);
        if (!id) return;
        if (!groups.has(id)) groups.set(id, { id, count: 0, names: {}, agencies: {} });
        const group = groups.get(id);
        group.count++;
        tally(group.names, routeKey(trip.route, trip.agency));
        const agency = tripAgency(trip);
        if (agency) tally(group.agencies, agency);
    });
    const routes = [...groups.values()].map(({ id, count, names, agencies }) =>
        ({ id, name: sortedCounts(names)[0][0], agency: sortedCounts(agencies)[0]?.[0] || null, count }));
    routes.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'en', { numeric: true }) || a.id.localeCompare(b.id));
    const byId = new Map(routes.map(route => [route.id, route]));
    return { routes, of: trip => byId.get(routeId(trip)) || null };
}

/** Routes ridden (see routeGroups), most first, and how many trips have no route. */
function tripsByRoute(trips) {
    const { routes } = routeGroups(trips);
    const withRoute = routes.reduce((sum, route) => sum + route.count, 0);
    return { routes, withoutRoute: (trips || []).length - withRoute };
}

function countRoutes(trips) {
    return routeGroups(trips).routes.length;
}

function boardingStop(trip) {
    return trip?.startStopName || trip?.startStop || trip?.startStopCode || null;
}

function exitStop(trip) {
    return trip?.endStopName || trip?.endStop || trip?.endStopCode || null;
}

const isAllCaps = name => name === name.toUpperCase() && name !== name.toLowerCase();

/**
 * How the app tells which stop a trip endpoint is, for tripsByStop. A stop code
 * (in the code field, or typed as the name) picks the library stop with that
 * code at the trip's agency; otherwise the name goes through the app's stop
 * canonicalizer, which knows the library's names and aliases. Pass
 * PredictionEngine._canonicalizeStop on the web and PredictionEngineV3's on the
 * server (the same lookup the map and end-stop grading use). The agency is part
 * of the stop's identity, so stops sharing a name at two agencies stay apart.
 * A station's platforms count as the station (stopGroupName), unless the library
 * puts a platform too far from it to be the same place.
 * The name shown is the library stop's own name when there is one.
 * Returns (trip, side) => { key, name, agency, spelled } | null, side being
 * 'boarding' or 'exit'; spelled is what was typed, without a platform suffix.
 */
function stopIdentityResolver(stopsLibrary, canonicalize) {
    const byCode = new Map();
    const identity = (agency, canonical) => `${agencyKey(agency)}\u0000${canonical}`;
    // A name as matched (own) and as counted (grouped).
    const canonicalNames = (name, agency) => {
        const own = canonicalize(name, agency);
        const base = stopGroupName(own);
        // Looked up again, since the station's name can be another spelling of a library stop.
        return { own, grouped: base === own ? own : stopGroupName(canonicalize(base, agency)) };
    };
    const groups = new Map();
    const mixedCase = new Map();
    (stopsLibrary || []).forEach(stop => {
        if (!stop) return;
        const code = stop.code == null ? '' : String(stop.code).trim();
        if (code) {
            if (!byCode.has(code)) byCode.set(code, []);
            byCode.get(code).push(stop);
        }
        if (!stop.name) return;
        const short = stopGroupName(stop.name);
        if (!isAllCaps(short)) mixedCase.set(short.toLowerCase(), short);
        [stop.agency, ...(stop.agencies || [])].filter(Boolean).forEach(agency => {
            const { own, grouped } = canonicalNames(stop.name, agency);
            const key = identity(agency, grouped);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push({ stop, agency, own, platform: own !== grouped, location: validLocation(stop) });
        });
    });
    // Platforms far from their station share only its name, so each stays its own stop.
    const apart = new Set();
    groups.forEach(records => {
        const located = records.filter(record => record.location);
        const stations = located.filter(record => !record.platform);
        // With no station record, go by the platform most of the others are near.
        const near = record => located.filter(other => !isFarApart(record.location, other.location)).length;
        const anchors = stations.length ? stations : [...located].sort((a, b) => near(b) - near(a)).slice(0, 1);
        located.forEach(record => {
            if (record.platform && anchors.every(anchor => isFarApart(anchor.location, record.location))) {
                apart.add(identity(record.agency, record.own));
            }
        });
    });
    // The station's own record names the stop; with only platform records, their name without the suffix.
    const names = new Map();
    const ranks = new Map();
    groups.forEach((records, groupKey) => records.forEach(({ stop, agency, own, platform }) => {
        const alone = apart.has(identity(agency, own));
        const key = alone ? identity(agency, own) : groupKey;
        const stripped = platform && !alone;
        let name = stripped ? stopGroupName(stop.name) : stop.name;
        if (stripped && isAllCaps(name)) name = mixedCase.get(name.toLowerCase()) || name;
        const rank = (stripped ? 2 : 0) + (isAllCaps(name) ? 1 : 0);
        if (!names.has(key) || rank < ranks.get(key)) {
            names.set(key, name);
            ranks.set(key, rank);
        }
    }));
    const stopWithCode = (value, agency) => {
        const code = value == null ? '' : String(value).trim();
        return code ? (byCode.get(code) || []).find(stop => stop.name && stopBelongsToAgency(stop, agency)) : null;
    };
    return (trip, side) => {
        const label = side === 'boarding' ? boardingStop(trip) : exitStop(trip);
        if (!label) return null;
        const agency = trip.agency || null;
        const coded = stopWithCode(side === 'boarding' ? trip.startStopCode : trip.endStopCode, agency)
            || stopWithCode(label, agency);
        const { own, grouped } = canonicalNames(String(coded ? coded.name : label), agency);
        const alone = apart.has(identity(agency, own));
        const key = identity(agency, alone ? own : grouped);
        return {
            key,
            name: names.get(key) || null,
            agency: tripAgency(trip),
            spelled: alone ? String(label) : stopGroupName(label),
        };
    };
}

/**
 * The name to show for each stop the trips touch, as (trip, side) =>
 * { key, label } | null. With a resolver from stopIdentityResolver, spellings
 * of one stop share a key and show the library name (or else the spelling used
 * most); when two stops would show the same name, such as Union Station at TTC
 * and at GO, each gets its agency added: "Union Station (GO Transit)". Without
 * a resolver, stops are keyed and shown exactly as typed.
 */
function stopLabeler(trips, resolveStop = null) {
    const stops = new Map();
    const resolve = (trip, side) => {
        const label = side === 'boarding' ? boardingStop(trip) : exitStop(trip);
        if (!label) return null;
        const resolved = resolveStop ? resolveStop(trip, side) : null;
        const spelled = resolved?.spelled || label;
        return {
            label: spelled,
            stripped: spelled !== String(label),
            key: resolved ? resolved.key : label,
            name: resolved?.name || null,
            agency: resolved?.agency || null,
        };
    };
    (trips || []).forEach(trip => ['boarding', 'exit'].forEach(side => {
        const stop = resolve(trip, side);
        if (!stop) return;
        if (!stops.has(stop.key)) stops.set(stop.key, { name: stop.name, agency: stop.agency, spellings: new Map(), stripped: false });
        const entry = stops.get(stop.key);
        entry.stripped = entry.stripped || stop.stripped;
        entry.spellings.set(stop.label, (entry.spellings.get(stop.label) || 0) + 1);
    }));
    // Two agencies can differ only in letter case ("Oakville GO", "Oakville Go"): still the same name to read.
    const nameKey = shown => (resolveStop ? String(shown).toLowerCase() : shown);
    const keysByName = new Map();
    stops.forEach(entry => {
        // Where a platform suffix was dropped, "HAMILTON GO CENTRE" gives way to a mixed-case spelling.
        const capsLast = spelling => (entry.stripped && isAllCaps(String(spelling)) ? 1 : 0);
        entry.shown = entry.name || [...entry.spellings].sort((a, b) => capsLast(a[0]) - capsLast(b[0]) || b[1] - a[1])[0][0];
        keysByName.set(nameKey(entry.shown), (keysByName.get(nameKey(entry.shown)) || 0) + 1);
    });
    stops.forEach(entry => {
        entry.label = keysByName.get(nameKey(entry.shown)) > 1 && entry.agency ? `${entry.shown} (${entry.agency})` : entry.shown;
    });
    return (trip, side) => {
        const stop = resolve(trip, side);
        return stop ? { key: stop.key, label: (stops.get(stop.key) || { label: stop.label }).label } : null;
    };
}

/**
 * Uses per stop, most first: as a boarding stop, as an exit stop, and either
 * way (`all`, one entry per distinct stop the rider has touched). Entries are
 * [name, count], named by stopLabeler: with a resolver, spellings of the same
 * stop count as one; without one, stops are counted exactly as typed.
 */
function tripsByStop(trips, resolveStop = null) {
    const label = stopLabeler(trips, resolveStop);
    const groups = { boarding: new Map(), exit: new Map(), all: new Map() };
    const add = (group, stop) => {
        if (!group.has(stop.key)) group.set(stop.key, [stop.label, 0]);
        group.get(stop.key)[1]++;
    };
    (trips || []).forEach(trip => {
        const start = label(trip, 'boarding');
        const end = label(trip, 'exit');
        if (start) { add(groups.boarding, start); add(groups.all, start); }
        if (end) { add(groups.exit, end); add(groups.all, end); }
    });
    const counts = group => [...group.values()].sort((a, b) => b[1] - a[1]);
    return { boarding: counts(groups.boarding), exit: counts(groups.exit), all: counts(groups.all) };
}

/** Durations of the finished trips, in minutes: the list, how many, average, shortest and longest. */
function durationSummary(trips) {
    const minutes = finishedTrips(trips).map(trip => trip.duration);
    return {
        minutes,
        count: minutes.length,
        average: minutes.length ? Math.round(minutes.reduce((a, b) => a + b, 0) / minutes.length) : null,
        shortest: minutes.length ? Math.min(...minutes) : null,
        longest: minutes.length ? Math.max(...minutes) : null,
    };
}

const LONGEST_MIN_RIDES = 10;
const LONGEST_MAX_MINUTES = 6 * 60;
const median = list => { const s = [...list].sort((a, b) => a - b), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

/**
 * The longest trip by time, or null. Only trips with an end count (Forgot and imported rides have no
 * duration). An END texted hours late would look like a long ride, so a trip is skipped when it took
 * more than twice the rider's usual time on that route (once they've ridden it 3 or more times), and
 * anything over 6 hours is skipped outright. Too few ended trips and there's no answer.
 */
function longestTrip(trips) {
    const finished = finishedTrips(trips).filter(trip => trip.duration <= LONGEST_MAX_MINUTES && routeId(trip));
    if (finished.length < LONGEST_MIN_RIDES) return null;
    const byRoute = new Map();
    finished.forEach(trip => { const id = routeId(trip); if (!byRoute.has(id)) byRoute.set(id, []); byRoute.get(id).push(trip.duration); });
    const usual = new Map([...byRoute].filter(([, d]) => d.length >= 3).map(([id, d]) => [id, median(d)]));
    const fair = finished.filter(trip => { const u = usual.get(routeId(trip)); return u === undefined || trip.duration <= u * 2; });
    return fair.sort((a, b) => b.duration - a.duration)[0] || null;
}

/** The earliest trip with a route and a start time, or null. */
function firstTrip(trips) {
    return (trips || []).filter(trip => routeId(trip) && tripStartDate(trip))
        .sort((a, b) => tripStartDate(a) - tripStartDate(b))[0] || null;
}

function totalTripHours(trips) {
    const minutes = durationSummary(trips).minutes.reduce((sum, duration) => sum + duration, 0);
    return Math.round((minutes / 60) * 10) / 10;
}

/** Every summary tile, from the output of countedRides. */
function computeSummaryStats(trips, options = {}) {
    const period = computePeriodCounts(trips, options);
    return {
        totalTrips: period.lifetime,
        thisMonth: period.thisMonth,
        thisWeek: period.thisWeek,
        daysRidden: period.daysRidden,
        totalHours: totalTripHours(trips),
        agencies: countAgencies(trips),
        routes: countRoutes(trips),
        countries: countCountries(trips),
    };
}

module.exports = { ACTIVE_TRIP_WINDOW_MS, LONG_TRAIN_WINDOW_MS, activeTripWindowMs, DEFAULT_TRIP_TIME_ZONE, agencyCountry, tripStartDate, isActiveTrip, isHistoryTrip, isUnreadableText, COUNT_UNREADABLE_TEXTS, isCountedTrip, countedTrips, countedRides, finishedTrips, storedTripTimeZone, tripDayKey, DAY_NAMES, weekStartKey, tripLocalDay, tripLocalHour, tripsBetweenDays, sortedCounts, tripsByDate, ridingStreaks, recentWindowCounts, computePeriodCounts, tripAgency, agencyCounts, tripsByAgency, countAgencies, countCountries, routeKey, routeId, routeGroups, tripsByRoute, countRoutes, boardingStop, exitStop, stopIdentityResolver, stopLabeler, tripsByStop, durationSummary, longestTrip, firstTrip, totalTripHours, computeSummaryStats };
