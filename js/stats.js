import {
    agencyCountry,
    computePeriodCounts,
    countCountries,
    countedRides,
    ridingStreaks,
    totalTripHours,
    tripsByDate,
    tripsByRoute,
    tripsByStop,
    stopIdentityResolver,
    tripLocalDay,
    tripLocalHour,
    tripStartDate,
} from './shared/trip-stats.js';
import { PredictionEngine } from './predict.js';

// TTC riders type "1" for Line 1 Yonge-University; on a card a bare "1" reads like a bus.
const SUBWAY_LINES = { TTC: new Set(['1', '2', '4', '5', '6']) };

/** The agency a route was ridden with most, for routes typed the same way. */
function routeAgency(trips, routeName) {
    const key = String(routeName).trim().toLowerCase();
    const tally = new Map();
    trips.forEach(trip => {
        if (String(trip.route || '').trim().toLowerCase() !== key || !trip.agency) return;
        const agency = canonicalAgency(trip.agency);
        tally.set(agency, (tally.get(agency) || 0) + 1);
    });
    return [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

export function routeDisplayName(name, agency) {
    return SUBWAY_LINES[agency]?.has(String(name)) ? `Line ${name}` : name;
}
import { canonicalAgency } from './shared/agency-aliases.js';

/** The agency ridden most: { name, count }, or null when no ride names one. */
function topAgencyOf(trips) {
    const counts = new Map();
    trips.forEach(trip => {
        const name = canonicalAgency(String(trip.agency || trip.startRecord?.agency || '').trim());
        if (name) counts.set(name, (counts.get(name) || 0) + 1);
    });
    const [top] = [...counts].sort((a, b) => b[1] - a[1]);
    return top ? { name: top[0], count: top[1] } : null;
}

// Stops resolve the way the map resolves them: through the loaded stops
// library (names, aliases, codes), so spellings of one stop count once.
let appStopResolver = null;
let appStopLibrary = null;
function resolveAppStop(trip, side) {
    const library = PredictionEngine.stopsLibrary || [];
    if (library !== appStopLibrary || !appStopResolver) {
        appStopLibrary = library;
        appStopResolver = stopIdentityResolver(library, (name, agency) => PredictionEngine._canonicalizeStop(name, agency));
    }
    return appStopResolver(trip, side);
}

/**
 * TransitStats V2 Stats Module
 * Pure logic for processing trip data into dashboard metrics.
 */
export const Stats = {
    getAgencyCountry(agency) {
        return agencyCountry(agency);
    },

    getCountriesRidden(trips) {
        return countCountries(trips);
    },

    getTripDate(trip) {
        return tripStartDate(trip);
    },

    computeTripPeriodCounts(trips, now = new Date()) {
        return computePeriodCounts(trips, { now });
    },

    /**
     * Compute all dashboard metrics from a list of trips.
     */
    computeMetrics(trips) {
        if (!trips || trips.length === 0) {
            return {
                trips: 0,
                routes: 0,
                hours: 0,
                stops: 0,
                topRoutes: [],
                topStops: []
            };
        }

        // Routes and stops are tallied by the shared counting module. "Stops"
        // is every distinct stop the rider has touched, boarding or exiting.
        const routes = tripsByRoute(trips).counts;
        const stops = tripsByStop(trips, resolveAppStop).all;
        const top = counts => counts.slice(0, 5).map(([name, count]) => ({ name, count }));

        return {
            trips: trips.length,
            routes: routes.length,
            hours: totalTripHours(trips),
            stops: stops.length,
            topRoutes: top(routes).map(route => ({ ...route, name: routeDisplayName(route.name, routeAgency(trips, route.name)) })),
            topStops: top(stops)
        };
    },

    /**
     * The trips a recap counts: counted logged trips plus the imported PRESTO
     * rides that were not also logged. Imported rides carry only a start time
     * and agency, so they add trips/days/streaks but no hours, routes, or stops.
     */
    countedRides(loggedTrips, importedRides) {
        return countedRides(loggedTrips, importedRides);
    },

    /**
     * Keep trips whose start date falls in a calendar month, in each trip's
     * own time zone. monthIndex is 0–11 (JavaScript Date month).
     */
    filterByCalendarMonth(trips, year, monthIndex) {
        const y = Number(year);
        const m = Number(monthIndex);
        if (!Number.isInteger(y) || !Number.isInteger(m) || m < 0 || m > 11) return [];
        return (trips || []).filter(trip => {
            const local = tripLocalDay(trip);
            return local !== null && local.year === y && Number(local.month.slice(5)) === m + 1;
        });
    },

    /** The calendar month before `now`, as { year, monthIndex } (January rolls back to December). */
    previousMonth(now = new Date()) {
        const date = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        return { year: date.getFullYear(), monthIndex: date.getMonth() };
    },

    formatMonthLabel(year, monthIndex, { style = 'long' } = {}) {
        const date = new Date(year, monthIndex, 1);
        if (isNaN(date.getTime())) return '';
        const month = date.toLocaleString('en-US', { month: style });
        return `${month} ${year}`;
    },

    computeBusiestDay(trips) {
        const top = Object.entries(tripsByDate(trips).byDay).sort(([, a], [, b]) => b - a)[0];
        if (!top) return null;
        const [iso, count] = top;
        const [y, m, d] = iso.split('-').map(Number);
        const label = new Date(y, m - 1, d).toLocaleDateString('en-US', {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
        });
        return { date: iso, count, label };
    },

    computePeakBucket(trips) {
        const buckets = this.computePeakTimes(trips || []);
        const top = Object.entries(buckets).sort(([, a], [, b]) => b - a)[0];
        if (!top || top[1] === 0) return null;
        return { name: top[0], count: top[1] };
    },

    /**
     * Calendar-month Wrapped summary for shareable cards.
     */
    computeWrapped(trips, year, monthIndex) {
        const monthTrips = this.filterByCalendarMonth(trips, year, monthIndex);
        const metrics = this.computeMetrics(monthTrips);
        const streaks = this.calculateStreaks(monthTrips);
        const busiestDay = this.computeBusiestDay(monthTrips);
        const peak = this.computePeakBucket(monthTrips);
        const period = this.computeTripPeriodCounts(monthTrips);
        const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
        const dayCounts = Array(daysInMonth).fill(0);
        monthTrips.forEach(trip => {
            const local = tripLocalDay(trip);
            if (local) dayCounts[Number(local.dayKey.slice(8)) - 1]++;
        });

        return {
            year,
            monthIndex,
            label: this.formatMonthLabel(year, monthIndex),
            shortLabel: this.formatMonthLabel(year, monthIndex, { style: 'short' }),
            trips: metrics.trips,
            hours: metrics.hours,
            routes: metrics.routes,
            stops: metrics.stops,
            daysRidden: period.daysRidden,
            daysInMonth,
            dayCounts,
            topRoute: metrics.topRoutes[0] || null,
            topRoutes: metrics.topRoutes,
            favoriteStop: metrics.topStops[0] || null,
            topAgency: topAgencyOf(monthTrips),
            bestStreak: streaks.best,
            busiestDay,
            peak,
        };
    },

    /** The year Transit Wrapped shows: this year from December on, otherwise last year. */
    wrappedYear(now = new Date()) {
        return now.getMonth() === 11 ? now.getFullYear() : now.getFullYear() - 1;
    },

    /**
     * Calendar-year Transit Wrapped summary for the annual-pass card.
     * `now` sets how far a year still in progress is counted (its stamp date).
     */
    computeYearWrapped(trips, year, now = new Date()) {
        const y = Number(year);
        const yearTrips = Number.isInteger(y)
            ? (trips || []).filter(trip => tripLocalDay(trip)?.year === y)
            : [];
        const metrics = this.computeMetrics(yearTrips);
        const streaks = this.calculateStreaks(yearTrips);
        const period = this.computeTripPeriodCounts(yearTrips);
        const monthCounts = Array(12).fill(0);
        yearTrips.forEach(trip => {
            monthCounts[Number(tripLocalDay(trip).month.slice(5)) - 1]++;
        });
        const busiestCount = Math.max(...monthCounts);
        const busiestIndex = monthCounts.indexOf(busiestCount);
        // A finished year is stamped Dec 31; one still running is stamped today.
        const done = now.getFullYear() > y;
        const through = done ? new Date(y, 11, 31) : now;

        return {
            kind: 'year',
            year: y,
            label: String(y),
            trips: metrics.trips,
            hours: metrics.hours,
            routes: metrics.routes,
            stops: metrics.stops,
            daysRidden: period.daysRidden,
            monthCounts,
            topRoute: metrics.topRoutes[0] || null,
            topRoutes: metrics.topRoutes,
            favoriteStop: metrics.topStops[0] || null,
            topAgency: topAgencyOf(yearTrips),
            bestStreak: streaks.best,
            busiestMonth: busiestCount > 0 ? {
                monthIndex: busiestIndex,
                label: new Date(y, busiestIndex, 1).toLocaleString('en-US', { month: 'long' }),
                count: busiestCount,
            } : null,
            throughMonthIndex: through.getMonth(),
            throughDay: through.getDate(),
        };
    },

    calculateStreaks(trips) {
        const streaks = ridingStreaks(trips);
        return { current: streaks.current, best: streaks.longest };
    },

    /**
     * Group trips by time of day buckets.
     */
    computePeakTimes(trips) {
        const buckets = { 'Morning': 0, 'Day': 0, 'Evening': 0, 'Night': 0 };
        trips.forEach(t => {
            const hour = tripLocalHour(t);
            if (hour === null) return;
            if (hour >= 5 && hour < 11) buckets['Morning']++;
            else if (hour >= 11 && hour < 17) buckets['Day']++;
            else if (hour >= 17 && hour < 21) buckets['Evening']++;
            else buckets['Night']++;
        });
        return buckets;
    },

/**
     * Compute trips per day for the last N weeks to fit a GitHub-style grid.
     */
/**
     * Compute trips per day for the last N days.
     */
init() {
    }
};
