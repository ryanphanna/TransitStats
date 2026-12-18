import { describe, expect, it } from 'vitest';
import { Stats } from '../js/stats.js';

describe('Stats.computeTripPeriodCounts', () => {
    it('counts lifetime, last 30 days, and last 7 days', () => {
        const now = new Date(2026, 7, 13, 12); // Thursday, August 13, 2026
        const trips = [
            { startTime: new Date(2026, 7, 13, 8) },
            { startTime: new Date(2026, 7, 10, 8) },
            { startTime: new Date(2026, 7, 1, 8) },
            { startTime: new Date(2026, 6, 13, 8) },
            { startTime: new Date(2026, 7, 9, 8) },
            { startTime: new Date(2026, 7, 6, 11) }
        ];

        expect(Stats.computeTripPeriodCounts(trips, now)).toEqual({
            lifetime: 6,
            thisMonth: 5,
            thisWeek: 3,
            daysRidden: 6
        });
    });

    it('supports Firestore timestamps and ignores invalid dates for period counts', () => {
        const now = new Date(2026, 7, 13, 12);
        const trips = [
            { startTime: { toDate: () => new Date(2026, 7, 12, 8) } },
            { startTime: 'not a date' }
        ];

        expect(Stats.computeTripPeriodCounts(trips, now)).toEqual({
            lifetime: 2,
            thisMonth: 1,
            thisWeek: 1,
            daysRidden: 1
        });
    });

    it('counts multiple trips on the same day once', () => {
        const trips = [
            { startTime: new Date(2026, 7, 13, 8) },
            { startTime: new Date(2026, 7, 13, 17) },
            { startTime: new Date(2026, 7, 14, 8) }
        ];

        expect(Stats.computeTripPeriodCounts(trips, new Date(2026, 7, 14, 12)).daysRidden).toBe(2);
    });
});

describe('Stats calendar-month Wrapped helpers', () => {
    const trips = [
        { startTime: new Date(2026, 8, 2, 8), route: '501', startStopName: 'Spadina', endStopName: 'Bathurst', duration: 20 },
        { startTime: new Date(2026, 8, 2, 18), route: '501', startStopName: 'Bathurst', endStopName: 'Spadina', duration: 22 },
        { startTime: new Date(2026, 8, 3, 9), route: '2', startStopName: 'Spadina', endStopName: 'St George', duration: 8 },
        { startTime: new Date(2026, 7, 20, 9), route: '504', startStopName: 'King', endStopName: 'Queen', duration: 15 },
    ];

    it('filters trips to a calendar month', () => {
        expect(Stats.filterByCalendarMonth(trips, 2026, 8)).toHaveLength(3);
        expect(Stats.filterByCalendarMonth(trips, 2026, 7)).toHaveLength(1);
    });

    it('picks the previous calendar month, rolling back over the new year', () => {
        expect(Stats.previousMonth(new Date(2026, 10, 15))).toEqual({ year: 2026, monthIndex: 9 });
        expect(Stats.previousMonth(new Date(2027, 0, 1))).toEqual({ year: 2026, monthIndex: 11 });
        expect(Stats.previousMonth(new Date(2026, 2, 31))).toEqual({ year: 2026, monthIndex: 1 });
    });

    it('computes Wrapped highlights for a month', () => {
        const wrapped = Stats.computeWrapped(trips, 2026, 8);
        expect(wrapped.label).toBe('September 2026');
        expect(wrapped.trips).toBe(3);
        expect(wrapped.topRoute).toEqual({ name: '501', count: 2 });
        expect(wrapped.favoriteStop.name).toBe('Spadina');
        expect(wrapped.busiestDay).toEqual({
            date: '2026-09-02',
            count: 2,
            label: expect.stringContaining('Sep'),
        });
        expect(wrapped.bestStreak).toBeGreaterThanOrEqual(2);
    });

    it('assigns a trip that crosses midnight to the month it started in', () => {
        const crossing = [{
            startTime: new Date(2026, 7, 31, 23, 50),
            endTime: new Date(2026, 8, 1, 0, 10),
            route: '501',
            duration: 20,
        }];
        expect(Stats.computeWrapped(crossing, 2026, 7).trips).toBe(1);
        expect(Stats.computeWrapped(crossing, 2026, 8).trips).toBe(0);
    });

    it('returns an empty summary for a month with no trips', () => {
        const wrapped = Stats.computeWrapped(trips, 2026, 0);
        expect(wrapped).toMatchObject({
            trips: 0, hours: 0, routes: 0, stops: 0, daysRidden: 0, bestStreak: 0,
            topRoute: null, favoriteStop: null, busiestDay: null, peak: null,
        });
    });

    it('sums hours from trip durations in minutes', () => {
        expect(Stats.computeWrapped(trips, 2026, 8).hours).toBe(0.8);
    });

    it('adds imported rides but not ones that duplicate a logged trip', () => {
        const logged = [{ startTime: new Date(2026, 8, 2, 8, 0), route: '501', duration: 20 }];
        const imported = [
            { startTime: new Date(2026, 8, 2, 8, 5), agency: 'TTC' },   // same ride as the logged one
            { startTime: new Date(2026, 8, 4, 9, 0), agency: 'GO' },
        ];
        const merged = Stats.countedRides(logged, imported);
        expect(merged).toHaveLength(2);

        const wrapped = Stats.computeWrapped(merged, 2026, 8);
        expect(wrapped.trips).toBe(2);
        expect(wrapped.daysRidden).toBe(2);
        expect(wrapped.hours).toBe(0.3);      // imported rides add no duration
        expect(wrapped.topRoute).toEqual({ name: '501', count: 1 });
        expect(wrapped.favoriteStop).toBeNull();
    });

    it('lets each logged trip cancel only one imported ride', () => {
        const logged = [{ startTime: new Date(2026, 8, 2, 8, 0), route: '501', duration: 20 }];
        const imported = [
            { startTime: new Date(2026, 8, 2, 8, 12), agency: 'TTC' },
            { startTime: new Date(2026, 8, 2, 8, 3), agency: 'TTC' },   // closest, cancelled
            { startTime: new Date(2026, 8, 2, 8, 20), agency: 'TTC' },
        ];
        const merged = Stats.countedRides(logged, imported);
        expect(merged).toHaveLength(3);
        expect(merged.filter(t => t.agency === 'TTC').map(t => t.startTime.getMinutes()).sort((a, b) => a - b))
            .toEqual([12, 20]);
    });
});

describe('Stats.computeYearWrapped', () => {
    const trips = [
        { startTime: new Date(2026, 0, 5, 8), route: '501', startStopName: 'Spadina', endStopName: 'King', duration: 20 },
        { startTime: new Date(2026, 2, 3, 8), route: '501', startStopName: 'Spadina', endStopName: 'King', duration: 20 },
        { startTime: new Date(2026, 2, 4, 8), route: '504', startStopName: 'King', endStopName: 'Queen', duration: 10 },
        { startTime: new Date(2025, 11, 31, 23), route: '2', duration: 30 },
    ];

    it('shows this year in December and last year before then', () => {
        expect(Stats.wrappedYear(new Date(2026, 11, 10))).toBe(2026);
        expect(Stats.wrappedYear(new Date(2027, 0, 2))).toBe(2026);
        expect(Stats.wrappedYear(new Date(2026, 10, 30))).toBe(2025);
    });

    it('totals one calendar year with a ride count per month', () => {
        const wrapped = Stats.computeYearWrapped(trips, 2026, new Date(2027, 0, 5));
        expect(wrapped).toMatchObject({ kind: 'year', year: 2026, label: '2026', trips: 3, daysRidden: 3 });
        expect(wrapped.monthCounts).toEqual([1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        expect(wrapped.topRoute).toEqual({ name: '501', count: 2 });
        expect(wrapped.favoriteStop.name).toBe('King');
        expect(wrapped.busiestMonth).toEqual({ monthIndex: 2, label: 'March', count: 2 });
        expect(wrapped.hours).toBe(0.8);
    });

    it('stamps a finished year Dec 31 and a running year today', () => {
        expect(Stats.computeYearWrapped(trips, 2026, new Date(2027, 1, 1))).toMatchObject({ throughMonthIndex: 11, throughDay: 31 });
        expect(Stats.computeYearWrapped(trips, 2026, new Date(2026, 11, 10))).toMatchObject({ throughMonthIndex: 11, throughDay: 10 });
    });

    it('returns an empty summary for a year with no trips', () => {
        const wrapped = Stats.computeYearWrapped(trips, 2024);
        expect(wrapped).toMatchObject({ trips: 0, daysRidden: 0, topRoute: null, favoriteStop: null, busiestMonth: null });
        expect(wrapped.monthCounts).toEqual(Array(12).fill(0));
    });
});

describe('route names on the cards', () => {
    it('shows a TTC subway line as "Line 1", and other agencies\' route 1 as typed', () => {
        const trips = [
            { startTime: new Date(2026, 0, 5, 8), route: '1', agency: 'ttc' },
            { startTime: new Date(2026, 0, 6, 8), route: '1', agency: 'TTC' },
            { startTime: new Date(2026, 0, 7, 8), route: '510', agency: 'TTC' },
            { startTime: new Date(2026, 0, 8, 8), route: '2', agency: 'MiWay' },
        ];
        const names = Stats.computeYearWrapped(trips, 2026, new Date(2027, 0, 5)).topRoutes.map(route => route.name);
        expect(names[0]).toBe('Line 1');
        expect(names.slice(1).sort()).toEqual(['2', '510']);
    });
});
