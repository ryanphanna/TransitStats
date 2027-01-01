// The numbers and the nickname on the Annual Pass page (/pass). Pure: no DOM, no network.
// Everything is worked out from the rider's own trips, each placed in its own time zone.
import { agencyKey } from './agency-aliases.js';
import { agencyInfo, sunPointForZone } from './agency-timezones.js';
import { cornerName } from './stop-names.js';
import {
    DAY_NAMES,
    agencyCounts,
    boardingStop,
    exitStop,
    finishedTrips,
    routeGroups,
    storedTripTimeZone,
    tripAgency,
    tripLocalDay,
    tripLocalHour,
    tripStartDate,
} from './trip-stats.js';

// ---- Cities -------------------------------------------------------------------------------

// Toronto is the fallback for a trip whose agency maps to no city here.
const TORONTO = { city: 'Toronto', lat: 43.65, lng: -79.38, flavour: 'Raccoon' };
const CITIES = {
    montreal: { city: 'Montreal', lat: 45.5, lng: -73.57, flavour: 'Bagel' },
    newYork: { city: 'New York', lat: 40.71, lng: -74.0, flavour: 'Bodega' },
    sanFrancisco: { city: 'San Francisco', lat: 37.77, lng: -122.42, flavour: 'Sourdough' },
    vancouver: { city: 'Vancouver', lat: 49.28, lng: -123.12, flavour: 'Umbrella' },
    chicago: { city: 'Chicago', lat: 41.88, lng: -87.63, flavour: 'Bean' },
    ottawa: { city: 'Ottawa', lat: 45.42, lng: -75.7, flavour: 'Tulip' },
    seattle: { city: 'Seattle', lat: 47.61, lng: -122.33, flavour: 'Espresso' },
    denver: { city: 'Denver', lat: 39.74, lng: -104.99, flavour: 'Omelette' },
    calgary: { city: 'Calgary', lat: 51.05, lng: -114.07, flavour: 'Caesar' },
};
// Keys are agencyKey() output (lowercase canonical names).
const AGENCY_CITY = new Map([
    ...['ttc', 'go transit', 'miway', 'yrt', 'brampton transit', 'durham transit', 'oakville transit', 'gtaa terminal link'].map(a => [a, TORONTO]),
    ...['stm', 'exo', 'cdpq infra'].map(a => [a, CITIES.montreal]),
    ...['nyc mta', 'mta'].map(a => [a, CITIES.newYork]),
    ...['muni', 'bart', 'caltrain', 'samtrans', 'ac transit', 'vta', 'golden gate transit'].map(a => [a, CITIES.sanFrancisco]),
    ...['translink'].map(a => [a, CITIES.vancouver]),
    ...['cta', 'chicago transit authority'].map(a => [a, CITIES.chicago]),
    ...['oc transpo'].map(a => [a, CITIES.ottawa]),
    ...['king county metro', 'sound transit', 'seattle streetcar'].map(a => [a, CITIES.seattle]),
    ...['rtd'].map(a => [a, CITIES.denver]),
    ...['calgary transit'].map(a => [a, CITIES.calgary]),
]);

/** The city an agency belongs to: { city, lat, lng, flavour }. Toronto when it isn't one we know. */
export function cityOfAgency(agency) {
    return AGENCY_CITY.get(agencyKey(agency)) || TORONTO;
}

/** True when the agency is one we know a city for (Toronto's own agencies included). */
export function knowsCity(agency) {
    return AGENCY_CITY.has(agencyKey(agency));
}

// ---- Sun ----------------------------------------------------------------------------------

/**
 * Sunrise and sunset on a local calendar day, as absolute times (ms), by the NOAA approximation.
 * The day is the one the trip started on in its own zone, so a sunset that falls after midnight
 * UTC (any summer evening in Toronto) is still that evening's. Returns null at the poles' extremes
 * through `alwaysDark` / `alwaysLight`.
 */
export function sunTimes(dayKey, lat, lng) {
    const [year, month, day] = dayKey.split('-').map(Number);
    const midnight = Date.UTC(year, month - 1, day);
    const dayOfYear = Math.floor((midnight - Date.UTC(year, 0, 0)) / 864e5);
    const rad = Math.PI / 180;
    const g = 2 * Math.PI / 365 * (dayOfYear - 1);
    const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const cosHa = Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(dec)) - Math.tan(lat * rad) * Math.tan(dec);
    if (cosHa > 1) return { alwaysDark: true };
    if (cosHa < -1) return { alwaysLight: true };
    const ha = Math.acos(cosHa) / rad;
    return {
        rise: midnight + (720 - 4 * (lng + ha) - eq) * 60000,
        set: midnight + (720 - 4 * (lng - ha) - eq) * 60000,
    };
}

// Where the sun is taken from: the agency's place, else one in the trip's time zone, else Toronto.
function sunPoint(trip) {
    const info = agencyInfo(trip.agency);
    if (info && info.lat !== null) return info;
    return sunPointForZone(storedTripTimeZone(trip)) || TORONTO;
}

/** After local sunset or before local sunrise, in the trip's own zone and its agency's place. */
export function isAfterDark(trip) {
    const date = tripStartDate(trip);
    const local = tripLocalDay(trip);
    if (!date || !local) return false;
    const { lat, lng } = sunPoint(trip);
    const sun = sunTimes(local.dayKey, lat, lng);
    if (sun.alwaysDark) return true;
    if (sun.alwaysLight) return false;
    const at = date.getTime();
    return at > sun.set || at < sun.rise;
}

// ---- Clock --------------------------------------------------------------------------------

const MINUTE_FORMATTERS = new Map();
function minuteFormatter(timeZone) {
    if (!MINUTE_FORMATTERS.has(timeZone)) {
        let formatter;
        try {
            formatter = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
        } catch {
            formatter = minuteFormatter('America/Toronto');
        }
        MINUTE_FORMATTERS.set(timeZone, formatter);
    }
    return MINUTE_FORMATTERS.get(timeZone);
}

/** { h, m } of a trip's start on its own local clock, or null with no start time. */
export function tripLocalClock(trip) {
    const date = tripStartDate(trip);
    if (!date) return null;
    const parts = minuteFormatter(storedTripTimeZone(trip)).formatToParts(date);
    return {
        h: Number(parts.find(p => p.type === 'hour').value) % 24,
        m: Number(parts.find(p => p.type === 'minute').value),
    };
}

// Same form as the other times in the Pass ("before 7 am"): whole hours drop the minutes, so "11 pm" and "2:08 am".
export const formatClock = ({ h, m }) => `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'am' : 'pm'}`;

// Minutes since 6 pm, going round past midnight: 6 pm is 0, 2 am is 480.
const lateness = ({ h, m }) => ((h * 60 + m) - 18 * 60 + 1440) % 1440;

/**
 * The latest ride: the latest start between 6 pm and 4 am (counting round past midnight).
 * { at: '2:08 am', trip } or null when no ride started in that stretch.
 */
export function latestRide(trips) {
    let best = null;
    let bestScore = -1;
    for (const trip of trips || []) {
        const clock = tripLocalClock(trip);
        if (!clock) continue;
        const score = lateness(clock);
        if (score >= 10 * 60) continue; // 6 pm + 10 h = 4 am
        if (score > bestScore) { best = { at: formatClock(clock), trip }; bestScore = score; }
    }
    return best;
}

// ---- Routes -------------------------------------------------------------------------------

/**
 * The routes of these rides (routeGroups in trip-stats: an agency plus a number). `of(trip)` gives the Pass's
 * entry { key, agency, id }: `key` is the name shown, and `id` tells apart two agencies' routes of one name
 * (it is the name itself unless another agency shares it). Pictures and lines are filed under `id`.
 */
function passRoutes(trips) {
    const { routes, of } = routeGroups(trips);
    const shared = new Map();
    routes.forEach(route => shared.set(route.name, (shared.get(route.name) || 0) + 1));
    const entries = new Map(routes.map(route => [route.id, {
        key: route.name,
        agency: route.agency,
        id: shared.get(route.name) > 1 ? `${route.name}|${agencyKey(route.agency)}` : route.name,
    }]));
    return trip => { const route = of(trip); return route ? entries.get(route.id) : null; };
}

/** Rides per route, most first: [{ key, count, agency, id }]. Rides with no route are left out. */
export function mergedRoutes(trips, routeOf = passRoutes(trips)) {
    const routes = new Map();
    for (const trip of trips || []) {
        const route = routeOf(trip);
        if (!route) continue;
        if (!routes.has(route.id)) routes.set(route.id, { ...route, count: 0 });
        routes.get(route.id).count++;
    }
    return [...routes.values()].sort((a, b) => b.count - a.count);
}

const topRoute = (trips, routeOf) => mergedRoutes(trips, routeOf)[0] || null;

/** The year's first ride with a route: its route and local day ("2026-01-01"). */
export function firstRide(trips, routeOf = passRoutes(trips)) {
    const first = (trips || []).filter(t => routeOf(t) && tripStartDate(t))
        .sort((a, b) => tripStartDate(a) - tripStartDate(b))[0];
    const day = first && tripLocalDay(first);
    return day ? { ...routeOf(first), dayKey: day.dayKey } : null;
}

// ---- Busiest day ---------------------------------------------------------------------------

export const BUSIEST_DAY_MIN = 3;
/** The day with the most rides, the earlier one on a tie. A day of one or two rides (there and back) isn't busy: null. */
export function busiestDay(trips) {
    const days = new Map();
    (trips || []).forEach(trip => { const day = tripLocalDay(trip)?.dayKey; if (day) days.set(day, (days.get(day) || 0) + 1); });
    const [dayKey, count] = [...days].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0] || [];
    return count >= BUSIEST_DAY_MIN ? { dayKey, count } : null;
}

// ---- Longest ride -------------------------------------------------------------------------

export const LONGEST_MIN_RIDES = 10, LONGEST_MAX_MINUTES = 6 * 60;
const median = list => { const s = [...list].sort((a, b) => a - b), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
/**
 * The rider's longest ride by time. Only rides with an end count (Forgot and imported rides have no
 * duration). An END texted hours late would look like a long ride, so a ride is skipped when it took
 * more than twice the rider's usual time on that route (once they've ridden it 3 or more times), and
 * anything over 6 hours is skipped outright. Too few ended rides and there's no answer.
 */
export function longestRide(trips, resolveStop = null, routeOf = passRoutes(trips)) {
    const finished = (trips || []).filter(t => t.duration > 0 && t.duration <= LONGEST_MAX_MINUTES && routeOf(t));
    if (finished.length < LONGEST_MIN_RIDES) return null;
    const byRoute = new Map();
    finished.forEach(t => { const k = routeOf(t).id; if (!byRoute.has(k)) byRoute.set(k, []); byRoute.get(k).push(t.duration); });
    const usual = new Map([...byRoute].filter(([, d]) => d.length >= 3).map(([k, d]) => [k, median(d)]));
    const fair = finished.filter(t => { const u = usual.get(routeOf(t).id); return u === undefined || t.duration <= u * 2; });
    const best = fair.sort((a, b) => b.duration - a.duration)[0];
    if (!best) return null;
    const name = side => (resolveStop && resolveStop(best, side)?.name) || null;
    return { ...routeOf(best), minutes: Math.round(best.duration), from: name('boarding'), to: name('exit') };
}

/** A line's full name as the board shows it: "Yonge-University Line" is "Yonge–University". */
export function boardRouteName(longName) {
    return String(longName || '').trim().replace(/\s+Line$/i, '').replace(/\s*-\s*/g, '–');
}

/** A stop's name as a place word in a nickname: "Spadina Station" is "Spadina", "Union Station GO" is "Union". */
export function shortStopName(name) {
    const full = String(name || '').trim();
    return full.replace(/\s+(at|\/)\s+.*$/i, '').replace(/\s+(Station|GO|Terminal|Bus)\b.*$/i, '').trim() || full;
}

/** A short place word from a route's long name: "Yonge-University Line" is "Yonge", "Spadina" stays. */
export function shortRouteName(longName) {
    const name = String(longName || '').trim().replace(/\s+Line$/i, '');
    const first = name.split(/\s*[-–—/]\s*/)[0].trim();
    // A one- or two-letter first part is part of the name, not a place: "B-Line" stays "B-Line".
    return first.length <= 2 ? name : first;
}

// ---- Seasons ------------------------------------------------------------------------------

/**
 * Rides per season from the twelve month counts. Winter is Dec + Jan + Feb, but the winter line opens
 * the year before December has happened, so `winterSoFar` is Jan + Feb only.
 * `top` is the index (0 winter, 1 spring, 2 summer, 3 fall) of the busiest season, the first on a tie.
 */
export function seasonTotals(months) {
    const m = months || Array(12).fill(0);
    const sum = (a, b) => m.slice(a, b + 1).reduce((x, y) => x + y, 0);
    const totals = [sum(0, 1) + m[11], sum(2, 4), sum(5, 7), sum(8, 10)];
    return { totals, winterSoFar: sum(0, 1), december: m[11], top: totals.indexOf(Math.max(...totals)) };
}

// ---- Nickname -----------------------------------------------------------------------------

export const HABIT_BARS = {
    night: 0.3,       // share of rides after dark
    early: 0.2,       // share of rides starting 4 to 7 am
    weekend: 0.4,     // share of rides on Saturday or Sunday
    commuting: 0.4,   // share of weekday rides on the same stop pair
    loyal: 0.5,       // share of rides on one route
    exploring: 50,    // different routes
    longHaul: 40,     // average minutes
    transferring: 0.4, // share of rides in a linked journey
};
// Fewer rides than this is too little to call a habit.
export const MIN_RIDES_FOR_HABIT = 10;

// Order matters: it settles a tie between two habits with the same ratio.
const HABIT_ORDER = ['night', 'early', 'weekend', 'commuting', 'loyal', 'exploring', 'longHaul', 'transferring'];

// The describing word before the city's flavour ("Night Raccoon"), and the plain name where a city has none.
const HABIT_WORD = { night: 'Night', early: 'Early', weekend: 'Weekend', commuting: 'Commuting', loyal: 'Loyal', exploring: 'Exploring', longHaul: 'Long-haul', transferring: 'Transferring', regular: '' };
const HABIT_PLAIN = { night: 'Night Owl', early: 'Early Bird', weekend: 'Weekender', commuting: 'Commuter', loyal: 'Loyalist', exploring: 'Explorer', longHaul: 'Long Hauler', transferring: 'Transferer', regular: 'Regular' };

/** The stop pair of a ride, either direction counting the same, or null when a stop is missing. */
function stopPairKey(trip, resolveStop) {
    if (!boardingStop(trip) || !exitStop(trip)) return null;
    const keyOf = side => (resolveStop ? resolveStop(trip, side)?.key : null) ?? `${agencyKey(trip.agency)}\u0000${String(side === 'boarding' ? boardingStop(trip) : exitStop(trip)).trim().toLowerCase()}`;
    const a = keyOf('boarding');
    const b = keyOf('exit');
    return a <= b ? `${a}\u0001${b}` : `${b}\u0001${a}`;
}

/**
 * Every fact the Annual Pass needs from one year of the rider's rides (already filtered to the year).
 * `resolveStop(trip, side)` is the app's stop resolver (stopIdentityResolver), used for the commute.
 */
export function passFacts(trips, { resolveStop = null } = {}) {
    const rides = trips || [];
    const total = rides.length;
    const night = rides.filter(isAfterDark);
    const routeOf = passRoutes(rides);
    const nightTop = topRoute(night, routeOf);
    const routes = mergedRoutes(rides, routeOf);
    const recent = rides
        .filter(trip => routeOf(trip) && tripStartDate(trip))
        .sort((a, b) => tripStartDate(b) - tripStartDate(a))[0] || null;
    // One agency under two spellings (NFTA, NFTA Metro) counts once.
    const agencies = new Set(rides.map(trip => agencyKey(tripAgency(trip))).filter(Boolean));

    // Which agency's city the rider lives in: the one with most rides.
    const mainAgency = agencyCounts(rides.map(tripAgency))[0]?.[0] || null;

    // Early is 4 to 7 am: anything before 4 am is still last night (the same cutoff as the latest ride).
    const early = rides.filter(trip => { const h = tripLocalHour(trip); return h !== null && h >= 4 && h < 7; });
    const weekend = rides.filter(trip => { const d = tripLocalDay(trip)?.weekday; return d === DAY_NAMES[0] || d === DAY_NAMES[6]; });
    const weekday = rides.filter(trip => { const d = tripLocalDay(trip)?.weekday; return d && d !== DAY_NAMES[0] && d !== DAY_NAMES[6]; });
    const pairs = new Map();
    weekday.forEach(trip => {
        const key = stopPairKey(trip, resolveStop);
        if (!key) return;
        if (!pairs.has(key)) pairs.set(key, []);
        pairs.get(key).push(trip);
    });
    const commutePairRides = [...pairs.values()].sort((a, b) => b.length - a.length)[0] || [];
    const journeys = new Map();
    rides.forEach(trip => { if (trip.journeyId) journeys.set(trip.journeyId, (journeys.get(trip.journeyId) || 0) + 1); });
    const linked = rides.filter(trip => trip.journeyId && journeys.get(trip.journeyId) >= 2);
    const finished = finishedTrips(rides);
    const averageMinutes = finished.length ? finished.reduce((s, t) => s + t.duration, 0) / finished.length : 0;

    // The stop the rider used most (boarding or leaving), by the app's own stop resolver: only a stop it can
    // name counts, and one used just once isn't "most used".
    const stopUse = new Map();
    if (resolveStop) rides.forEach(trip => ['boarding', 'exit'].forEach(side => {
        const r = resolveStop(trip, side);
        if (!r?.name) return;
        const e = stopUse.get(r.key) || { name: r.name, count: 0 };
        e.count++; stopUse.set(r.key, e);
    }));
    const topStop = [...stopUse.values()].sort((a, b) => b.count - a.count)[0];

    // PRESTO files carry no routes and no ride times. When most of the year came from one, the few routes and
    // minutes that were logged say little about it, so the story ranks stops and leaves those numbers out.
    const byStop = routes.length === 0 || rides.filter(trip => trip.imported).length * 2 > total;
    const stopRides = new Map();
    let firstNamed = null;
    if (byStop && resolveStop) [...rides].sort((a, b) => tripStartDate(a) - tripStartDate(b)).forEach(trip => {
        // An import saves the matched stop's own name, so it's good even when our stop list doesn't have the stop.
        const nameOf = r => r?.name || (trip.imported ? r?.spelled : null) || null;
        const stops = new Map(['boarding', 'exit'].map(side => resolveStop(trip, side))
            // By name, so Union Station on the TTC and on GO is one row.
            .filter(nameOf).map(r => [nameOf(r).toLowerCase(), nameOf(r)]));
        stops.forEach((name, key) => { const e = stopRides.get(key) || { name, count: 0 }; e.count++; stopRides.set(key, e); });
        const from = nameOf(resolveStop(trip, 'boarding')), day = tripLocalDay(trip);
        if (!firstNamed && from && day) firstNamed = { name: from, dayKey: day.dayKey };
    });
    const topStops = [...stopRides.values()].sort((a, b) => b.count - a.count).slice(0, 5);

    return {
        total,
        byStop,
        topStops,
        stopCount: stopRides.size,
        firstStop: firstNamed,
        topStop: topStop && topStop.count >= 2 ? { name: topStop.name, count: topStop.count } : null,
        night: night.length,
        nightTop: nightTop && { ...nightTop },
        latest: latestRide(rides),
        routes,
        top5: routes.slice(0, 5),
        agencyCount: agencies.size,
        mainAgency,
        recentRoute: recent && routeOf(recent),
        longest: longestRide(rides, resolveStop, routeOf),
        firstRide: firstRide(rides, routeOf),
        busiestDay: busiestDay(rides),
        habits: {
            night: { count: night.length, of: total, place: nightTop },
            early: { count: early.length, of: total, place: topRoute(early, routeOf) },
            weekend: { count: weekend.length, of: total, place: topRoute(weekend, routeOf) },
            commuting: { count: commutePairRides.length, of: weekday.length, place: topRoute(commutePairRides, routeOf) },
            loyal: { count: routes[0]?.count || 0, of: total, place: routes[0] || null },
            exploring: { count: routes.length, place: null },
            longHaul: { minutes: Math.round(averageMinutes), place: routes[0] || null },
            transferring: { count: linked.length, of: total, place: topRoute(linked, routeOf) },
        },
    };
}

function habitRatio(name, h) {
    if (name === 'exploring') return h.count / HABIT_BARS.exploring;
    if (name === 'longHaul') return h.minutes / HABIT_BARS.longHaul;
    return h.of > 0 ? (h.count / h.of) / HABIT_BARS[name] : 0;
}

/** The habit furthest past its bar, or null when none clears it (or there are too few rides to say). */
function bestHabit(facts, names) {
    if (facts.total < MIN_RIDES_FOR_HABIT) return null;
    let best = null;
    for (const name of names) {
        const ratio = habitRatio(name, facts.habits[name]);
        if (ratio >= 1 && (!best || ratio > best.ratio)) best = { habit: name, ratio };
    }
    return best;
}

/**
 * The habit that wins: the biggest value/bar ratio that reaches 1, the earlier habit on a tie.
 * { habit, place } where place is { key, agency } for a route, or null (Exploring uses the city;
 * a rider with no habit is a Regular on their top route).
 */
export function pickHabit(facts) {
    // With most rides imported, no route is the rider's own and the average time covers only a few rides.
    if (facts.byStop) return { habit: bestHabit(facts, HABIT_ORDER.filter(n => !['loyal', 'longHaul'].includes(n)))?.habit || 'regular', place: null };
    if (facts.total < MIN_RIDES_FOR_HABIT) return { habit: 'regular', place: facts.routes[0] || null };
    // Loyal is only a fallback: riding one route a lot says less than any other habit, so it wins
    // only when no other habit clears its bar.
    let best = bestHabit(facts, HABIT_ORDER.filter(n => n !== 'loyal'));
    if (!best && habitRatio('loyal', facts.habits.loyal) >= 1) best = { habit: 'loyal', ratio: 1 };
    const habit = best ? best.habit : 'regular';
    const place = habit === 'exploring' ? null : (best ? facts.habits[habit].place : facts.routes[0]) || facts.routes[0] || null;
    return { habit, place: place ? { key: place.key, agency: place.agency } : null };
}

/**
 * The nickname text. `placeWord` is the route's short name (or its number), null for none.
 * A city with a flavour ends every nickname with it: "The Spadina Night Raccoon". Other cities use plain names:
 * "The Spadina Night Owl". Returns { text, lines } where lines splits it in two for the ticket.
 */
// Describing words go before the place ("The Loyal Spadina Raccoon"); Night and Weekend work like part
// of the noun, so they go after it ("The Spadina Night Raccoon"). Plain names are nouns: "The Yonge Commuter".
const DESCRIBES_FIRST = new Set(['early', 'commuting', 'loyal', 'longHaul', 'transferring']);
export function formatNickname({ habit, placeWord, city }) {
    const flavoured = !!city?.flavour;
    const place = habit === 'exploring' ? (flavoured ? '' : city?.city || '') : placeWord || '';
    const habitWord = flavoured ? HABIT_WORD[habit] : HABIT_PLAIN[habit];
    const noun = flavoured ? city.flavour : '';
    const words = flavoured && DESCRIBES_FIRST.has(habit)
        ? ['The', habitWord, place, noun]
        : ['The', place, habitWord, noun];
    const parts = words.filter(Boolean);
    const text = parts.join(' ');
    // Two lines for the ticket: "The" and the next word, then the rest.
    const first = parts.slice(0, 2).join(' ');
    const rest = parts.slice(2).join(' ');
    return { text, lines: rest ? [first, rest] : [first] };
}

/**
 * The ticket's line under the name: one stat about the winning habit, as parts to join: { text, bold }.
 * `routeLabel(place)` gives a route as it reads in a sentence ("the 510", "Line 1").
 */
export function habitStat(facts, pick, routeLabel) {
    const h = facts.habits[pick.habit];
    const route = pick.place ? routeLabel(pick.place) : null;
    const rides = n => `${n.toLocaleString('en-US')} ${n === 1 ? 'ride' : 'rides'}`;
    const b = text => ({ text, bold: true });
    const t = text => ({ text, bold: false });
    const withRoute = (lead, many, one) => (route ? (many ? [...lead, t(', more on '), b(route), t(' than any other route'), t('.')] : [...lead, t(` ${one} `), b(route), t('.')]) : [...lead, t('.')]);
    switch (pick.habit) {
        case 'night': return withRoute([b(rides(h.count)), t(' after dark')], h.count > 1, 'on');
        case 'early': return withRoute([b(rides(h.count)), t(' before 7 am')], h.count > 1, 'on');
        case 'weekend': return withRoute([b(rides(h.count)), t(' on weekends')], h.count > 1, 'on');
        case 'commuting': return route
            ? [b(rides(h.count)), t(' between the same two stops, on '), b(route), t('.')]
            : [b(rides(h.count)), t(' between the same two stops.')];
        case 'loyal': return [b(rides(h.count)), t(' on '), b(route || 'one route'), t('.')];
        case 'exploring': return [b(`${h.count.toLocaleString('en-US')} different routes`), t(' in one year.')];
        case 'longHaul': return [b(`${h.minutes} minutes`), t(' on an average ride.')];
        case 'transferring': return route
            ? [b(rides(h.count)), t(' were part of a transfer, most on '), b(route), t('.')]
            : [b(rides(h.count)), t(' were part of a transfer.')];
        default: if (facts.topStops?.length) return [b(rides(facts.total)), t(', '), b(String(facts.topStops[0].count)), t(' at '), b(cornerName(facts.topStops[0].name)), t('.')];
            return route
            ? [b(rides(facts.total)), t(', most on '), b(route), t('.')]
            : [b(rides(facts.total)), t('.')];
    }
}
