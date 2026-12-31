import { createRequire } from 'node:module';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildPrestoTrips } from '../js/shared/presto-trips.js';
import {
    computeSummaryStats,
    countAgencies,
    countedRides,
    countedTrips,
    durationSummary,
    finishedTrips,
    isCountedTrip,
    isHistoryTrip,
    isUnreadableText,
    ridingStreaks,
    routeGroups,
    routeId,
    routeKey,
    totalTripHours,
    tripAgency,
    tripLocalDay,
    tripsBetweenDays,
    tripsByAgency,
    tripsByDate,
    tripsByRoute,
    tripsByStop,
    weekStartKey,
    COUNT_UNREADABLE_TEXTS,
} from '../js/shared/trip-stats.js';
import { Stats } from '../js/stats.js';
import routeCases from './fixtures/route-keys.json';
import { PredictionEngine } from '../js/predict.js';

// ASK runs the generated CommonJS copies inside the Cloud Functions.
const require = createRequire(import.meta.url);
const claude = require('../functions/lib/claude.js');
const publicProfile = require('../functions/lib/public-profile.js');
const smsText = require('../functions/lib/sms-text.js');
const Module = require('node:module');

const originalTz = process.env.TZ;
beforeAll(() => { process.env.TZ = 'America/Toronto'; });
afterAll(() => { process.env.TZ = originalTz; });

const NOW = Date.parse('2026-11-09T17:00:00Z');
const ZONE = { timeZone: 'America/Toronto' };
const trip = (iso, extra = {}) => ({ userId: 'user-1', agency: 'TTC', startTime: new Date(iso), endTime: null, ...extra });
const finished = (iso, minutes, extra = {}) => trip(iso, {
    endTime: new Date(Date.parse(iso) + minutes * 60000), duration: minutes, ...extra,
});
// PRESTO rows carry Toronto wall-clock times read as UTC.
const presto = (wallClock, agency = 'TTC', userId = 'user-1') => ({
    userId, type: 'fare_payment', agency, amountCents: -330, occurredAtSortKey: Date.parse(`${wallClock}Z`),
});

// What the 13 real records look like: a text that could not be read, later discarded.
const unreadableDiscarded = { userId: 'user-1', source: 'sms_fallback', discarded: true, raw_text: 'hello', timestamp: new Date(NOW) };
const unreadablePending = { userId: 'user-1', source: 'sms_fallback', needs_review: true, raw_text: 'what' };

/** Months that have trips (ASK lists empty months between the first and last as 0). */
const ridden = (byMonth) => Object.fromEntries(Object.entries(byMonth).filter(([, n]) => n > 0));

describe('which records count as trips', () => {
    const readable = [
        finished('2026-09-12T09:00:00-04:00', 20),
        trip('2026-09-30T18:17:00-04:00', { incomplete: true }),
        trip('2026-09-13T09:00:00-04:00', { discarded: true }),
    ];
    const inProgress = trip(new Date(NOW - 60 * 60 * 1000).toISOString());
    const all = [...readable, unreadableDiscarded, unreadablePending, inProgress];

    it('recognises an unreadable text and nothing else', () => {
        expect(isUnreadableText(unreadableDiscarded)).toBe(true);
        expect(isUnreadableText(unreadablePending)).toBe(true);
        readable.forEach(record => expect(isUnreadableText(record)).toBe(false));
        // A fallback record that did get a route or an agency is a real trip.
        expect(isUnreadableText({ source: 'sms_fallback', route: '510' })).toBe(false);
        expect(isUnreadableText({ source: 'sms_fallback', agency: 'TTC' })).toBe(false);
        expect(isUnreadableText({ source: 'sms', discarded: true })).toBe(false);
    });

    it('leaves discarded unreadable texts out of totals by default', () => {
        expect(COUNT_UNREADABLE_TEXTS).toBe(false);
        expect(countedTrips(all, NOW)).toEqual(readable);
        expect(countedTrips(all, NOW, true)).toEqual(all.filter(record => isHistoryTrip(record, NOW)));
    });

    it('leaves them out of every total when the rule is switched off', () => {
        expect(countedTrips(all, NOW, false)).toEqual(readable);
        expect(isCountedTrip(unreadableDiscarded, NOW, false)).toBe(false);
        expect(countedRides(all, [], { now: NOW, countUnreadableTexts: false })).toHaveLength(3);
        expect(countedRides(all, [], { now: NOW, countUnreadableTexts: true })).toHaveLength(4);
    });

    it('never counts a trip in progress or an unreadable text still awaiting review', () => {
        [true, false].forEach(flag => {
            expect(isCountedTrip(inProgress, NOW, flag)).toBe(false);
            expect(isCountedTrip(unreadablePending, NOW, flag)).toBe(false);
        });
    });

    it('treats only trips with a recorded duration as finished', () => {
        expect(finishedTrips(readable)).toEqual([readable[0]]);
        expect(durationSummary(readable)).toEqual({ minutes: [20], count: 1, average: 20, shortest: 20, longest: 20 });
        expect(durationSummary([])).toEqual({ minutes: [], count: 0, average: null, shortest: null, longest: null });
        expect(totalTripHours([finished('2026-09-12T09:00:00-04:00', 45), ...readable])).toBe(1.1);
    });
});

describe('imported PRESTO rides', () => {
    const logged = [finished('2026-09-12T09:00:00-04:00', 20, { route: '510' })];

    it('skips a ride that was also logged and adds the rest', () => {
        const rides = countedRides(logged, buildPrestoTrips([
            presto('2026-09-12T09:03:00'),                 // the logged ride, recorded again
            presto('2026-09-12T10:30:00'),
            presto('2026-09-13T08:00:00', 'Mississauga Transit'),
            { ...presto('2026-09-14T08:00:00'), type: 'load' }, // not a ride
        ]), { now: NOW });
        expect(rides).toHaveLength(3);
        expect(rides.filter(ride => ride.imported).map(ride => [tripAgency(ride), tripLocalDay(ride, ZONE).dayKey]))
            .toEqual([['TTC', '2026-09-12'], ['MiWay', '2026-09-13']]);
        // Imported rides add trips, agencies and days, but no routes, stops or durations.
        expect(computeSummaryStats(rides, { now: new Date(NOW) })).toMatchObject({
            totalTrips: 3, daysRidden: 2, agencies: 2, routes: 1, totalHours: 0.3,
        });
    });

    it('matches across spelling variants of one agency, never across agencies', () => {
        const toronto = [finished('2026-09-12T09:00:00-04:00', 20, { agency: 'Toronto Transit Commission' })];
        expect(countedRides(toronto, buildPrestoTrips([presto('2026-09-12T09:03:00', 'ttc')]), { now: NOW })).toHaveLength(1);
        expect(countedRides(toronto, buildPrestoTrips([presto('2026-09-12T09:03:00', 'MiWay')]), { now: NOW })).toHaveLength(2);
    });

    it('does not let an uncounted record cancel an imported ride', () => {
        const inProgress = trip(new Date(NOW - 10 * 60 * 1000).toISOString());
        const wallClockNow = new Date(NOW - 5 * 60 * 60 * 1000 - 8 * 60 * 1000).toISOString().slice(0, 19); // EST
        expect(countedRides([inProgress], buildPrestoTrips([presto(wallClockNow)]), { now: NOW })).toHaveLength(1);
    });
});

describe('canonical agency names', () => {
    const trips = ['TTC', ' ttc ', 'Toronto Transit Commission', 'NFTA', 'MFTA', 'NFTA Metro', 'GO', 'GO Transit', 'Some Shuttle', '', null, 42]
        .map(agency => ({ agency }));

    it('merges spelling variants and reports trips with no agency', () => {
        expect(tripsByAgency(trips)).toEqual({
            counts: [['TTC', 3], ['NFTA Metro', 3], ['GO Transit', 2], ['Some Shuttle', 1]],
            withoutAgency: 3,
        });
        expect(countAgencies(trips)).toBe(4);
        expect(computeSummaryStats(trips).agencies).toBe(4);
        expect(computeSummaryStats(trips).countries).toBe(2);
    });
});

describe('route labels', () => {
    it.each(routeCases.cases)('$agency "$route" counts as $key', ({ agency, route, key, id }) => {
        expect(routeKey(route, agency)).toBe(key);
        expect(routeId({ agency, route })).toBe(id);
    });

    it.each(routeCases.counts)('counts a list of rides by route', ({ rides, expected }) => {
        expect(routeGroups(rides).routes.map(({ agency, name, count }) => ({ agency, name, count }))).toEqual(expected);
        expect(tripsByRoute(rides).withoutRoute).toBe(rides.filter(ride => !ride.route).length);
    });
});

describe('calendar days across a clock change', () => {
    // Toronto, 8 March 2026: 02:00 EST jumps to 03:00 EDT (a 23-hour day).
    // Toronto, 1 November 2026: 02:00 EDT falls back to 01:00 EST (a 25-hour day).
    const trips = [
        trip('2026-03-07T23:59:30-05:00'),
        trip('2026-03-08T00:00:30-05:00'),
        trip('2026-03-08T01:59:30-05:00'),
        trip('2026-03-08T03:00:30-04:00'),
        trip('2026-03-08T23:59:30-04:00'),
        trip('2026-03-09T00:00:30-04:00'),
        trip('2026-10-31T23:59:30-04:00'),
        trip('2026-11-01T01:30:00-04:00'),
        trip('2026-11-01T01:30:00-05:00'), // the hour that repeats
        trip('2026-11-01T23:59:30-05:00'),
        trip('2026-11-02T00:00:30-05:00'),
        { userId: 'user-1', discarded: true }, // no start time: counted, on no day
    ];
    const expected = {
        '2026-03-07': 1, '2026-03-08': 4, '2026-03-09': 1, '2026-10-31': 1, '2026-11-01': 3, '2026-11-02': 1,
    };

    it('puts each trip on its local day, in a named zone or the local one', () => {
        [ZONE, {}, { timeZoneFor: () => 'America/Toronto' }].forEach(options => {
            const dates = tripsByDate(trips, options);
            expect(dates.byDay).toEqual(expected);
            expect(dates.withoutDate).toBe(1);
            expect(dates.daysRidden).toBe(6);
            expect(dates.byMonth).toEqual({ '2026-03': 6, '2026-10': 1, '2026-11': 4 });
            expect(dates.byYear).toEqual({ 2026: 11 });
            expect(dates.byWeekday).toEqual({ Saturday: 2, Sunday: 7, Monday: 2 });
            expect(dates.byWeek).toEqual({ '2026-03-02': 5, '2026-03-09': 1, '2026-10-26': 4, '2026-11-02': 1 });
        });
        expect(tripsBetweenDays(trips, '2026-03-08', '2026-03-08', ZONE)).toHaveLength(4);
        expect(tripsBetweenDays(trips, '2026-10-31', '2026-11-01', ZONE)).toHaveLength(4);
        expect(weekStartKey('2026-11-01')).toBe('2026-10-26');
        expect(weekStartKey('2026-11-02')).toBe('2026-11-02');
    });

    it('counts streaks in whole days even when a day is 23 or 25 hours long', () => {
        expect(ridingStreaks(trips, { ...ZONE, now: new Date('2026-11-03T12:00:00-05:00') }))
            .toEqual({ longest: 3, current: 3, daysRidden: 6, longestStart: '2026-03-07', longestEnd: '2026-03-09' });
        expect(ridingStreaks(trips, { ...ZONE, now: new Date('2026-11-04T00:30:00-05:00') }).current).toBe(0);
        expect(ridingStreaks([], ZONE)).toEqual({ longest: 0, current: 0, daysRidden: 0 });
    });
});

describe('the website and ASK give the same totals from the same records', () => {
    const tripDocs = [
        finished('2026-09-12T09:00:00-04:00', 20, { route: '510', startStopName: 'Spadina', endStopName: 'Union' }),
        finished('2026-09-13T18:00:00-04:00', 10, { agency: 'GO', route: 'LW', startStopName: 'Union', endStopName: 'Exhibition' }),
        finished('2026-09-30T23:59:59.500-04:00', 12, { agency: ' ttc ', route: '506', startStopName: 'Main', endStopName: 'Coxwell' }),
        trip('2026-09-30T18:17:00-04:00', { route: '506', startStopName: 'Spadina', incomplete: true }),
        trip('2026-10-01T00:00:30-04:00', { agency: 'MFTA', route: '1', startStopCode: '1234' }),
        trip('2026-11-01T01:30:00-05:00', { agency: 'NFTA', route: '1', startStop: 'Dundas' }),
        trip('2024-03-18T18:14:00-04:00', { agency: 'MiWay', source: 'legacy-notion', startStopName: 'Sherbourne' }),
        unreadableDiscarded,
        unreadablePending,
        trip(new Date(NOW - 60 * 60 * 1000).toISOString(), { route: '510' }), // in progress
        finished('2026-09-15T08:00:00-04:00', 30, { userId: 'user-2', agency: 'STM', route: '24' }),
    ];
    const prestoDocs = [
        presto('2026-09-12T09:03:00'),                 // also logged
        presto('2026-09-14T08:00:00'),
        presto('2026-11-08T08:00:00', 'Mississauga Transit'),
        presto('2026-09-16T08:00:00', 'TTC', 'user-2'),
    ];
    // Firestore stand-in: serves each collection's documents for the asked user only.
    const makeDb = (trips, prestoRows) => ({
        collection: name => {
            const filters = [];
            let fields = null;
            const chain = {
                where: (field, op, value) => { filters.push([field, op, value]); return chain; },
                select: (...names) => { fields = names; return chain; },
                orderBy: () => chain,
                limit: () => chain,
                add: async () => ({}),
                get: async () => {
                    expect(filters).toEqual([['userId', '==', 'user-1']]);
                    const docs = (name === 'trips' ? trips : prestoRows).filter(doc => doc.userId === 'user-1');
                    const pick = data => (fields ? Object.fromEntries(fields.filter(f => f in data).map(f => [f, data[f]])) : data);
                    return { docs: docs.map(data => ({ data: () => pick(data) })) };
                },
            };
            return chain;
        },
    });
    const db = makeDb(tripDocs, prestoDocs);
    // Both sides resolve stops through the same library.
    const stopsLibrary = [{ agency: 'TTC', name: 'Spadina Station', aliases: ['Spadina'] }];
    const sum = counts => Object.values(counts).reduce((a, b) => a + b, 0);
    afterEach(() => {
        PredictionEngine.stopsLibrary = [];
        vi.useRealTimers();
        process.env.TZ = 'America/Toronto';
    });

    /**
     * Every shared figure, three ways: the dashboard (in the viewer's own time
     * zone), the ASK tools (asked in that same zone) and the public profile.
     */
    async function compareEverything(timeZone, countUnreadableTexts) {
        // The dashboard reads the browser's clock and zone; ASK reads the clock
        // itself to tell a trip in progress from a finished one.
        process.env.TZ = timeZone;
        vi.useFakeTimers({ toFake: ['Date'], now: NOW });
        const mine = tripDocs.filter(doc => doc.userId === 'user-1');
        const minePresto = prestoDocs.filter(doc => doc.userId === 'user-1');

        // Website: the dashboard keeps history trips, then counts them with imported rides.
        const history = mine.filter(doc => isHistoryTrip(doc, NOW));
        const rides = countedRides(history, buildPrestoTrips(minePresto), { now: NOW, countUnreadableTexts });
        const tiles = computeSummaryStats(rides, { now: new Date(NOW) });
        PredictionEngine.stopsLibrary = stopsLibrary;
        const metrics = Stats.computeMetrics(rides);
        const streaks = Stats.calculateStreaks(rides);

        // ASK: the tools, reading the same records through their own loader.
        const tools = claude.buildQueryToolExecutors(db, 'user-1', timeZone, { countUnreadableTexts, stopsLibrary });
        const all = await tools.get_all_time_stats();
        const agencies = await tools.get_agency_stats({ start_date: null, end_date: null });
        const routes = await tools.get_all_time_route_stats();
        const stops = await tools.get_unique_stops();
        const monthly = await tools.get_monthly_trip_counts();
        const streak = await tools.get_riding_streak();
        const durations = await tools.get_average_trip_duration({ route: null });

        // Public profile: the calculation behind the public page.
        const profile = publicProfile.publicProfileRides(mine, minePresto, { now: NOW, countUnreadableTexts }).stats;

        // The unreadable text is the one counted record with no date.
        const undated = countUnreadableTexts ? 1 : 0;
        expect(tiles.totalTrips).toBe(9 + undated);
        expect(all.totalTrips).toBe(tiles.totalTrips);
        expect(metrics.trips).toBe(tiles.totalTrips);
        expect(monthly.total_trips).toBe(tiles.totalTrips);
        expect(profile.totalTrips).toBe(tiles.totalTrips);

        expect(tiles.agencies).toBe(4);
        expect(all.uniqueAgencies).toBe(tiles.agencies);
        expect(agencies.agency_count).toBe(tiles.agencies);
        expect(profile.agencies).toBe(tiles.agencies);
        expect(profile.countries).toBe(tiles.countries);
        expect(agencies.total_trips).toBe(tiles.totalTrips);
        expect(agencies.trips_by_agency).toEqual(tripsByAgency(rides).counts);
        expect(agencies.trips_by_agency[0]).toEqual(['TTC', 4]);
        expect(agencies.trips_without_agency).toBe(undated);

        expect(all.uniqueRoutes).toBe(tiles.routes);
        expect(profile.routes).toBe(tiles.routes);
        expect(routes.route_count).toBe(metrics.routes);
        // ASK names each route's agency, "506 (TTC)"; the counts are the dashboard's.
        const withoutAgency = counts => Object.fromEntries(counts.map(([name, count]) => [name.replace(/ \([^)]*\)$/, ''), count]));
        const named = list => Object.fromEntries(list.map(({ name, agency, count }) => [`${name} (${agency || 'no agency'})`, count]));
        const askRoutes = withoutAgency(routes.top_routes);
        expect(Object.fromEntries(routes.top_routes)).toEqual(named(tripsByRoute(rides).routes));
        expect(askRoutes).toMatchObject(Object.fromEntries(metrics.topRoutes.map(({ name, count }) => [name, count])));

        expect(all.uniqueStops).toBe(metrics.stops);
        expect(stops.unique_stop_count).toBe(metrics.stops);
        // Union at TTC and Union at GO are two stops, told apart by agency; Spadina shows its library name.
        expect(stops.stops.filter(name => name.startsWith('Union'))).toEqual(['Union (GO Transit)', 'Union (TTC)']);
        expect(metrics.topStops[0]).toEqual({ name: 'Spadina Station', count: 2 });

        expect(streak.days_ridden).toBe(tiles.daysRidden);
        expect(streak.longest_streak_days).toBe(streaks.best);
        expect(sum(monthly.by_month)).toBe(tiles.totalTrips - undated);
        // ASK also lists empty months as 0; the months with trips must match the site.
        expect(ridden(monthly.by_month)).toEqual(tripsByDate(rides).byMonth);
        expect(monthly.by_month['2026-09']).toBe(Stats.filterByCalendarMonth(rides, 2026, 8).length);
        // The public profile counts days in each trip's stored zone (Toronto
        // here), whatever zone the viewer is in.
        expect(profile.daysRidden).toBe(tripsByDate(rides, ZONE).daysRidden);
        expect(profile.thisMonth).toBe(computeSummaryStats(rides, { now: new Date(NOW), timeZoneFor: () => 'America/Toronto' }).thisMonth);

        // Date-range tools, against the dashboard's own month filter and the shared day rule.
        const september = ['2026-09-01', '2026-09-30'];
        const septemberRides = tripsBetweenDays(rides, ...september);
        const period = { start_date: september[0], end_date: september[1] };
        const range = await tools.get_trips_for_date_range(period);
        expect(range.count).toBe(Stats.filterByCalendarMonth(rides, 2026, 8).length);
        expect(range.count).toBe(septemberRides.length);
        expect(await tools.get_route_stats_for_period(period)).toEqual(named(tripsByRoute(septemberRides).routes));
        const periodAgencies = await tools.get_agency_stats(period);
        expect(periodAgencies.total_trips).toBe(range.count);
        expect(periodAgencies.trips_by_agency).toEqual(tripsByAgency(septemberRides).counts);
        const lastDay = await tools.get_trips_for_date({ date: '2026-09-30' });
        expect(lastDay.count).toBe(tripsByDate(rides).byDay['2026-09-30']);
        const details = await tools.get_trip_details_for_date({ date: '2026-09-30' });
        expect(details.trips).toHaveLength(lastDay.count);

        expect(all.timedTrips).toBe(finishedTrips(rides).length);
        expect(durations.timed_trips * durations.average_minutes / 60).toBeCloseTo(tiles.totalHours, 1);
        expect(profile.totalHours).toBe(tiles.totalHours);
        return { tiles, profile, range, lastDay, monthly };
    }

    it('agrees on every shared figure', async () => {
        const { tiles, profile, range, lastDay, monthly } = await compareEverything('America/Toronto', COUNT_UNREADABLE_TEXTS);
        expect(tiles.totalTrips).toBe(9);
        expect(profile.daysRidden).toBe(tiles.daysRidden);
        expect(profile.thisMonth).toBe(tiles.thisMonth);
        expect(profile.thisWeek).toBe(tiles.thisWeek);
        expect(range.count).toBe(5);
        expect(monthly.by_month['2026-11']).toBe(2);
        expect(lastDay.count).toBe(2);
    });

    it('gives the same days wherever the viewer is (CIV-1394)', async () => {
        // These trips were taken in Toronto, so a viewer in Vancouver sees them
        // on their Toronto days: 00:00:30 on 1 October stays in October.
        const { tiles, profile, range, lastDay, monthly } = await compareEverything('America/Vancouver', COUNT_UNREADABLE_TEXTS);
        expect(tiles.totalTrips).toBe(9);
        expect(range.count).toBe(5);
        expect(lastDay.count).toBe(2);
        expect(monthly.by_month['2026-11']).toBe(2);
        expect(profile.daysRidden).toBe(tiles.daysRidden);
    });

    it('puts a trip on the day it happened in its own time zone, in all three places (CIV-1394)', async () => {
        // 11:30 PM on 30 September in Los Angeles is already 1 October in Toronto,
        // where the viewer is.
        const laTrip = finished('2026-09-30T23:30:00-07:00', 15, {
            agency: 'LA Metro', route: 'E', timezone: 'America/Los_Angeles', startStopName: '7th St', endStopName: 'Santa Monica',
        });
        const docs = [...tripDocs, laTrip];
        vi.useFakeTimers({ toFake: ['Date'], now: NOW });
        const mine = docs.filter(doc => doc.userId === 'user-1');
        const minePresto = prestoDocs.filter(doc => doc.userId === 'user-1');
        const rides = countedRides(mine.filter(doc => isHistoryTrip(doc, NOW)), buildPrestoTrips(minePresto), { now: NOW });
        const tools = claude.buildQueryToolExecutors(makeDb(docs, prestoDocs), 'user-1', 'America/Toronto', { stopsLibrary: [] });
        const profile = publicProfile.publicProfileRides(mine, minePresto, { now: NOW }).stats;

        expect(tripLocalDay(laTrip).dayKey).toBe('2026-09-30');
        // Dashboard and recap.
        const septemberOnSite = Stats.filterByCalendarMonth(rides, 2026, 8);
        expect(septemberOnSite).toContain(laTrip);
        expect(Stats.computeWrapped(rides, 2026, 8).dayCounts[29]).toBe(3);
        expect(Stats.computePeakTimes([laTrip])).toEqual({ Morning: 0, Day: 0, Evening: 0, Night: 1 });
        // ASK.
        const lastDay = await tools.get_trip_details_for_date({ date: '2026-09-30' });
        expect(lastDay.trips.map(t => t.time)).toContain('11:30 PM');
        expect((await tools.get_trips_for_date({ date: '2026-10-01' })).count).toBe(1);
        expect((await tools.get_trips_for_date_range({ start_date: '2026-09-01', end_date: '2026-09-30' })).count)
            .toBe(septemberOnSite.length);
        expect(ridden((await tools.get_monthly_trip_counts()).by_month)).toEqual(tripsByDate(rides).byMonth);
        // Public profile.
        const tiles = computeSummaryStats(rides, { now: new Date(NOW) });
        expect(profile.daysRidden).toBe(tiles.daysRidden);
        expect((await tools.get_riding_streak()).days_ridden).toBe(tiles.daysRidden);
    });

    it('agrees on every shared figure with unreadable texts left out', async () => {
        for (const timeZone of ['America/Toronto', 'America/Vancouver']) {
            const { tiles, profile } = await compareEverything(timeZone, false);
            expect(tiles.totalTrips).toBe(9);
            expect(profile.totalTrips).toBe(9);
        }
        // And the switch is what makes the difference, in all three places.
        const on = await compareEverything('America/Toronto', true);
        expect(on.tiles.totalTrips).toBe(10);
        expect(on.profile.totalTrips).toBe(10);
    });

    describe('a rider with imported rides and no logged trips', () => {
        const importedOnly = [
            presto('2026-09-14T08:00:00'),
            presto('2026-09-14T17:30:00'),
            presto('2026-11-08T08:00:00', 'Mississauga Transit'),
            { ...presto('2026-09-15T08:00:00'), type: 'load' }, // not a ride
        ];

        /** The ASK handler with its outside services replaced. */
        function loadHandler(handlerDb) {
            const calls = { replies: [], asked: [] };
            const path = require.resolve('../functions/lib/handlers-query.js');
            delete require.cache[path];
            const real = Module._load;
            Module._load = function load(request, parent, isMain) {
                if (parent?.id === path) {
                    if (request === './twilio') return { sendSmsReply: async (_to, message) => { calls.replies.push(message); } };
                    if (request === './db') {
                        return {
                            db: handlerDb,
                            getUserProfile: async () => ({ isPremium: true }),
                            isEmailAdmin: async () => false,
                            isGeminiRateLimited: async () => false,
                            getConversationHistory: async () => [],
                            saveConversationTurn: async () => {},
                            FieldValue: { serverTimestamp: () => null },
                        };
                    }
                    if (request === './claude') {
                        return {
                            ...claude,
                            answerQueryWithClaude: async (...args) => { calls.asked.push(args); return 'answer'; },
                            loadAskStopResolver: () => claude.loadAskStopResolver([]),
                        };
                    }
                }
                return real(request, parent, isMain);
            };
            try {
                return { handleQuery: require(path).handleQuery, calls };
            } finally {
                Module._load = real;
                delete require.cache[path];
            }
        }

        it('has the question answered from the imported rides, not turned away', async () => {
            vi.useFakeTimers({ toFake: ['Date'], now: NOW });
            const riderDb = makeDb([], importedOnly);
            const { handleQuery, calls } = loadHandler(riderDb);
            await handleQuery('+15550000000', { userId: 'user-1', email: 'rider@example.com' }, 'How many trips have I taken?');

            expect(calls.replies).toEqual(['answer']);
            expect(calls.asked).toHaveLength(1);
            const [userId, , trips, stats, , timezone] = calls.asked[0];
            expect(userId).toBe('user-1');
            expect(trips).toEqual([]);
            expect(stats.total).toBe(0);
            expect(timezone).toBe('America/Toronto');

            // What the tools then tell ASK for this rider.
            const tools = claude.buildQueryToolExecutors(riderDb, 'user-1', timezone, { stopsLibrary: [] });
            const all = await tools.get_all_time_stats();
            const rides = countedRides([], buildPrestoTrips(importedOnly), { now: NOW });
            expect(all.totalTrips).toBe(3);
            expect(all.totalTrips).toBe(computeSummaryStats(rides, { now: new Date(NOW) }).totalTrips);
            expect(all.uniqueAgencies).toBe(2);
            expect((await tools.get_trips_for_date({ date: '2026-09-14' })).count).toBe(2);
            expect(publicProfile.publicProfileRides([], importedOnly, { now: NOW }).stats.totalTrips).toBe(3);
        });

        it('still tells a rider with nothing at all that there are no trips', async () => {
            for (const rows of [[], [{ ...presto('2026-09-15T08:00:00'), type: 'load' }]]) {
                const { handleQuery, calls } = loadHandler(makeDb([], rows));
                await handleQuery('+15550000000', { userId: 'user-1', email: 'rider@example.com' }, 'How many trips?');
                expect(calls.asked).toEqual([]);
                expect(calls.replies).toEqual([smsText.NO_COMPLETED_TRIPS]);
            }
        });
    });
});

describe('stops are counted by the stop they resolve to, as on the map', () => {
    const library = [
        { agency: 'TTC', code: '14239', name: 'Spadina Station', aliases: ['Spadina Stn'] },
        { agency: 'TTC', name: 'Union Station', aliases: [] },
        { agency: 'GO Transit', name: 'Union Station', aliases: ['Union GO'] },
    ];
    const ride = (extra) => finished('2026-09-12T09:00:00-04:00', 10, extra);
    afterEach(() => { PredictionEngine.stopsLibrary = []; });

    it('counts case and spelling variants, aliases and stop codes as one stop', () => {
        PredictionEngine.stopsLibrary = library;
        const rides = [
            ride({ startStopName: 'Spadina Station', endStopName: 'union station' }),
            ride({ startStopName: 'spadina station ', endStopName: 'Union Station' }),
            ride({ startStopName: 'Spadina Stn', endStopName: 'UNION STATION' }),
            ride({ startStopCode: '14239', endStopName: 'Union Station' }),
            ride({ startStopName: '14239', startStopCode: '14239' }),
        ];
        // As typed, these were 7 different stops.
        expect(tripsByStop(rides).all).toHaveLength(7);
        const metrics = Stats.computeMetrics(rides);
        expect(metrics.stops).toBe(2);
        expect(metrics.topStops).toEqual([
            { name: 'Spadina Station', count: 5 },
            { name: 'Union Station', count: 4 },
        ]);
    });

    it('keeps stops that share a name at two agencies apart', () => {
        PredictionEngine.stopsLibrary = library;
        const rides = [
            ride({ startStopName: 'Union Station' }),
            ride({ agency: 'GO Transit', startStopName: 'Union GO' }),
            ride({ agency: 'GO', startStopName: 'union station' }),
        ];
        expect(tripsByStop(rides).all).toHaveLength(3); // as typed: three spellings
        expect(Stats.computeMetrics(rides).topStops).toEqual([
            { name: 'Union Station (GO Transit)', count: 2 },
            { name: 'Union Station (TTC)', count: 1 },
        ]);
    });

    it('matches a stop code only at its own agency, and shows the usual spelling of an unknown stop', () => {
        PredictionEngine.stopsLibrary = library;
        const rides = [
            ride({ agency: 'MiWay', startStopCode: '14239', startStopName: '14239' }),
            ride({ startStopName: 'Bathurst' }),
            ride({ startStopName: 'bathurst' }),
            ride({ startStopName: 'Bathurst' }),
        ];
        expect(Stats.computeMetrics(rides).topStops).toEqual([
            { name: 'Bathurst', count: 3 },
            { name: '14239', count: 1 },
        ]);
    });

    it('gives ASK the same stops as the recap', async () => {
        PredictionEngine.stopsLibrary = library;
        const rides = [
            ride({ startStopName: 'Spadina Stn', endStopName: 'union station' }),
            ride({ startStopCode: '14239', endStopName: 'Union Station' }),
            ride({ agency: 'GO Transit', startStopName: 'Union GO', endStopName: 'Exhibition' }),
        ];
        const db = {
            collection: (name) => {
                const chain = {
                    where: () => chain,
                    select: () => chain,
                    get: async () => ({ docs: (name === 'trips' ? rides : []).map(data => ({ data: () => data })) }),
                };
                return chain;
            },
        };
        const tools = claude.buildQueryToolExecutors(db, 'user-1', 'America/Toronto', { stopsLibrary: library });
        const metrics = Stats.computeMetrics(rides);
        expect((await tools.get_all_time_stats()).uniqueStops).toBe(metrics.stops);
        expect(metrics.stops).toBe(4);
        expect((await tools.get_all_time_stop_stats()).topBoardingStops)
            .toEqual([['Spadina Station', 2], ['Union Station (GO Transit)', 1]]);
        expect((await tools.get_unique_stops()).stops)
            .toEqual(['Exhibition', 'Spadina Station', 'Union Station (GO Transit)', 'Union Station (TTC)']);
    });
});

describe('places and dates', () => {
    it('counts countries and agencies whatever the capitals', () => {
        const trips = ['STIB-MIVB', 'stib-mivb', 'PRT', 'Flagship Cruises & Events', 'ratp'].map(agency => ({ agency }));
        expect(computeSummaryStats(trips).countries).toBe(3);
        expect(countAgencies(trips)).toBe(4);
        expect(tripsByAgency(trips).counts[0]).toEqual(['STIB-MIVB', 2]);
    });

    it('keeps the current streak when the latest ride is already tomorrow for the viewer', () => {
        const trips = ['2026-05-02T16:00:00Z', '2026-05-03T16:00:00Z', '2026-05-04T01:00:00Z']
            .map((startTime, i) => ({ startTime, timezone: i === 2 ? 'Europe/Paris' : 'America/Toronto' }));
        const options = { now: '2026-05-04T02:00:00Z', timeZone: 'America/Toronto' };
        expect(ridingStreaks(trips, options).current).toBe(3);
        expect(ridingStreaks(trips, { ...options, now: '2026-05-08T02:00:00Z' }).current).toBe(0);
    });
});
