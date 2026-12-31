import { describe, expect, it } from 'vitest';
import {
    boardRouteName,
    cityOfAgency,
    busiestDay,
    firstRide,
    longestRide,
    formatNickname,
    habitStat,
    isAfterDark,
    latestRide,
    mergedRoutes,
    passFacts,
    pickHabit,
    seasonTotals,
    shortRouteName,
    sunTimes,
} from '../js/shared/pass-stats.js';
import { routeKey } from '../js/shared/trip-stats.js';

// Times are written in Toronto's UTC offset: -4 in summer (EDT), -5 in winter (EST).
const at = (iso, extra = {}) => ({ startTime: new Date(iso), agency: 'TTC', route: '510', ...extra });
const summer = (day, hour, minute = 0, extra) => ({ startTime: new Date(Date.UTC(2026, 6, day, hour + 4, minute)), agency: 'TTC', route: '510', ...extra });

describe('after dark', () => {
    it('uses local sunset, so a summer evening past midnight UTC is still light at 8:45 pm', () => {
        const june21 = h => at(`2026-06-22T${h}Z`); // 8:45 pm EDT is 00:45 UTC the next day
        expect(isAfterDark(june21('00:45:00'))).toBe(false);
        expect(isAfterDark(june21('01:15:00'))).toBe(true); // 9:15 pm
    });
    it('is dark before sunrise and light at noon, in winter too', () => {
        expect(isAfterDark(at('2026-01-15T10:00:00Z'))).toBe(true);  // 5 am EST
        expect(isAfterDark(at('2026-01-15T17:00:00Z'))).toBe(false); // noon EST
        expect(isAfterDark(at('2026-01-15T22:30:00Z'))).toBe(true);  // 5:30 pm EST, after a 5 pm sunset
        expect(isAfterDark(at('2026-01-15T21:00:00Z'))).toBe(false); // 4 pm
    });
    it('uses the trip\'s own zone for its day', () => {
        const vancouver = { startTime: new Date('2026-06-22T05:00:00Z'), agency: 'TransLink', timezone: 'America/Vancouver' }; // 10 pm PDT on June 21
        expect(isAfterDark(vancouver)).toBe(true);
        expect(isAfterDark({ ...vancouver, startTime: new Date('2026-06-22T03:30:00Z') })).toBe(false); // 8:30 pm PDT, sunset ~9:20
    });
    it('copes with polar days and nights', () => {
        expect(sunTimes('2026-06-21', 80, 0).alwaysLight).toBe(true);
        expect(sunTimes('2026-12-21', 80, 0).alwaysDark).toBe(true);
    });
});

describe('latest ride', () => {
    it('counts round past midnight and ignores rides between 4 am and 6 pm', () => {
        const rides = [summer(3, 8), summer(3, 23, 10), at('2026-07-04T06:08:00Z') /* 2:08 am */, at('2026-07-04T08:30:00Z') /* 4:30 am */];
        expect(latestRide(rides).at).toBe('2:08 am');
    });
    it('is null when nothing is that late', () => {
        expect(latestRide([summer(3, 8), summer(3, 15)])).toBeNull();
    });
});

describe('routes', () => {
    it('merges branches and Line names into their route', () => {
        expect(routeKey('510A')).toBe('510');
        expect(routeKey('Line 1')).toBe('1');
        expect(routeKey('GO 2')).toBe('GO 2');
        const merged = mergedRoutes([{ route: '510A', agency: 'TTC' }, { route: '510B', agency: 'TTC' }, { route: '510', agency: 'TTC' }, { route: '29', agency: 'TTC' }, { route: '' }]);
        expect(merged).toEqual([{ key: '510', id: '510', count: 3, agency: 'TTC' }, { key: '29', id: '29', count: 1, agency: 'TTC' }]);
        const two = mergedRoutes([{ route: '1', agency: 'TTC' }, { route: '1', agency: 'TTC' }, { route: '1', agency: 'STM' }]);
        expect(two).toEqual([{ key: '1', id: '1|ttc', count: 2, agency: 'TTC' }, { key: '1', id: '1|stm', count: 1, agency: 'STM' }]);
    });
    it('shortens real TTC route names', () => {
        expect(shortRouteName('Yonge-University Line')).toBe('Yonge');
        expect(shortRouteName('Bloor-Danforth Line')).toBe('Bloor');
        expect(shortRouteName('Spadina')).toBe('Spadina');
        // A short first part is part of the name, not a place.
        expect(shortRouteName('B-Line')).toBe('B-Line');
        expect(shortRouteName('Sheppard Line')).toBe('Sheppard');
        expect(shortRouteName('')).toBe('');
        expect(boardRouteName('Yonge-University Line')).toBe('Yonge–University');
    });
});

describe('seasons', () => {
    it('adds December to winter but opens the year with Jan + Feb', () => {
        const months = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120];
        expect(seasonTotals(months)).toEqual({ totals: [150, 120, 210, 300], winterSoFar: 30, december: 120, top: 3 });
    });
});

describe('busiest day', () => {
    const on = (day, n) => Array.from({ length: n }, (_, i) => ({ route: '510', agency: 'TTC', startTime: new Date(`2026-06-${day}T${15 + i}:00:00Z`) }));
    it('is the day with the most rides, the earlier one on a tie', () => {
        expect(busiestDay([...on('09', 4), ...on('07', 4), ...on('08', 3)])).toEqual({ dayKey: '2026-06-07', count: 4 });
    });
    it('goes by the day where the ride was, not UTC', () => {
        const late = { route: '510', agency: 'TTC', startTime: new Date('2026-06-08T03:30:00Z') }; // 11:30 pm on June 7 in Toronto
        expect(busiestDay([...on('07', 2), late])).toEqual({ dayKey: '2026-06-07', count: 3 });
    });
    it('says nothing when no day had 3 rides', () => {
        expect(busiestDay(on('07', 2))).toBeNull();
        expect(busiestDay([])).toBeNull();
    });
});

describe('longest and first ride', () => {
    const r = (route, duration, day = 6) => summer(day, 9, 0, { route, duration });
    const base = Array.from({ length: 9 }, (_, i) => r('510', 20 + i, 7 + i));
    it('picks the longest ended ride once there are 10', () => {
        expect(longestRide(base)).toBeNull();
        expect(longestRide([...base, r('Pacific Surfliner', 174)])).toMatchObject({ key: 'Pacific Surfliner', minutes: 174 });
    });
    it('skips rides with no end, an END texted hours late, and anything over 6 hours', () => {
        const late = r('510', 150);    // the 510 usually takes about 24 minutes
        const days = r('504', 9 * 60);
        const noEnd = { ...r('7', 0), duration: null };
        expect(longestRide([...base, late, days, noEnd])).toMatchObject({ key: '510', minutes: 28 });
    });
    it('first ride is the earliest ride of the year, on its local day', () => {
        expect(firstRide([r('504', 10, 9), at('2026-01-01T05:30:00Z', { route: '505' }), r('510', 10, 7)])).toEqual({ key: '505', agency: 'TTC', id: '505', dayKey: '2026-01-01' });
        expect(firstRide([])).toBeNull();
    });
});

describe('nickname', () => {
    // 20 rides, spread so only the habit under test clears its bar.
    const ride = (extra = {}, day = 6, hour = 13) => summer(day, hour, 0, extra); // July 6 2026 is a Monday
    const plain = (n, extra) => Array.from({ length: n }, (_, i) => ride({ route: `${100 + i}`, ...extra }, 6 + (i % 4)));
    const pick = (trips, options) => pickHabit(passFacts(trips, options));

    it('night owl: 30% after dark, place is the top night route', () => {
        const trips = [...plain(14), ...Array.from({ length: 6 }, () => summer(7, 23, 0, { route: '510' }))];
        expect(pick(trips)).toMatchObject({ habit: 'night', place: { key: '510' } });
    });
    it('early: 20% before 7 am', () => {
        const trips = [...plain(14), ...Array.from({ length: 6 }, () => summer(7, 6, 0, { route: '501' }))];
        expect(pick(trips)).toMatchObject({ habit: 'early', place: { key: '501' } });
    });
    it('early does not count rides after midnight', () => {
        const trips = [...plain(14), ...Array.from({ length: 6 }, () => summer(7, 1, 0, { route: '501' }))];
        expect(pick(trips).habit).not.toBe('early');
    });
    it('weekend: 40% on Sat/Sun', () => {
        const trips = [...plain(12), ...Array.from({ length: 8 }, () => summer(11, 13, 0, { route: '504' }))]; // July 11 is a Saturday
        expect(pick(trips)).toMatchObject({ habit: 'weekend', place: { key: '504' } });
    });
    it('commuting: 40% of weekday rides on one stop pair, either direction', () => {
        const commute = Array.from({ length: 10 }, (_, i) => ride({ route: '505', startStopName: i % 2 ? 'A' : 'B', endStopName: i % 2 ? 'B' : 'A' }, 6 + (i % 4)));
        const other = Array.from({ length: 10 }, (_, i) => ride({ route: `${200 + i}`, startStopName: `S${i}`, endStopName: `T${i}` }, 6 + (i % 4)));
        expect(pick([...commute, ...other])).toMatchObject({ habit: 'commuting', place: { key: '505' } });
    });
    it('commuting uses the app\'s stop resolver, so spellings of one stop are one stop', () => {
        const resolveStop = (trip, side) => ({ key: String(side === 'boarding' ? trip.startStopName : trip.endStopName).toLowerCase().replace(/ station$/, '') });
        const commute = Array.from({ length: 10 }, (_, i) => ride({ route: '505', startStopName: i % 2 ? 'Union Station' : 'union', endStopName: 'Kipling' }, 6 + (i % 4)));
        const other = Array.from({ length: 10 }, (_, i) => ride({ route: `${200 + i}`, startStopName: `S${i}`, endStopName: `T${i}` }, 6 + (i % 4)));
        expect(pick([...commute, ...other], { resolveStop }).habit).toBe('commuting');
    });
    it('loyal: half the rides on one route', () => {
        const trips = [...plain(10), ...Array.from({ length: 10 }, () => ride({ route: '29' }))];
        expect(pick(trips)).toMatchObject({ habit: 'loyal', place: { key: '29' } });
    });
    it('exploring: 50+ routes, with no route as the place', () => {
        const trips = plain(55);
        expect(pick(trips)).toMatchObject({ habit: 'exploring', place: null });
    });
    it('long-haul: average of 40+ minutes, from finished trips only', () => {
        const trips = [...plain(15, { duration: 50 }), ...plain(5)];
        expect(pick(trips).habit).toBe('longHaul');
    });
    it('transferring: 40% in a journey with 2+ trips', () => {
        const linked = Array.from({ length: 8 }, (_, i) => ride({ route: '60', journeyId: `j${Math.floor(i / 2)}` }));
        const lone = Array.from({ length: 12 }, (_, i) => ride({ route: `${300 + i}`, journeyId: `solo${i}` }));
        expect(pick([...linked, ...lone])).toMatchObject({ habit: 'transferring', place: { key: '60' } });
    });
    it('loyal only wins when no other habit clears its bar', () => {
        // 100% on one route (ratio 2) still loses to 40% after dark (ratio 1.33).
        const trips = [...Array.from({ length: 12 }, () => ride({ route: '29' })), ...Array.from({ length: 8 }, () => summer(7, 23, 0, { route: '29' }))];
        expect(pick(trips)).toMatchObject({ habit: 'night', place: { key: '29' } });
    });
    it('the biggest ratio wins among the other habits', () => {
        // 60 routes (ratio 1.2) and 40% after dark (ratio 1.33): night wins.
        const trips = [...plain(60), ...Array.from({ length: 40 }, (_, i) => summer(7, 23, 0, { route: `${100 + i}` }))];
        expect(pick(trips).habit).toBe('night');
    });
    it('no habit clears its bar: a Regular on the top route', () => {
        expect(pick(plain(20))).toMatchObject({ habit: 'regular', place: { key: '100' } });
    });
    it('too few rides is a Regular, and no routes at all has no place', () => {
        expect(pick([summer(7, 23, 0)])).toMatchObject({ habit: 'regular' });
        expect(pick([summer(7, 23, 0, { route: '' })]).place).toBeNull();
    });

    it('names it by city: flavour last, habit as the describing word', () => {
        const toronto = cityOfAgency('TTC');
        expect(formatNickname({ habit: 'night', placeWord: 'Spadina', city: toronto }).text).toBe('The Spadina Night Raccoon');
        expect(formatNickname({ habit: 'exploring', placeWord: null, city: toronto }).text).toBe('The Exploring Raccoon');
        expect(formatNickname({ habit: 'commuting', placeWord: 'Yonge', city: toronto }).text).toBe('The Commuting Yonge Raccoon');
        expect(formatNickname({ habit: 'loyal', placeWord: 'Spadina', city: toronto }).text).toBe('The Loyal Spadina Raccoon');
        expect(formatNickname({ habit: 'weekend', placeWord: 'Dufferin', city: toronto }).text).toBe('The Dufferin Weekend Raccoon');
        expect(formatNickname({ habit: 'loyal', placeWord: 'Spadina', city: toronto }).lines).toEqual(['The Loyal', 'Spadina Raccoon']);
        expect(formatNickname({ habit: 'regular', placeWord: 'Spadina', city: toronto }).text).toBe('The Spadina Raccoon');
        expect(formatNickname({ habit: 'night', placeWord: 'Spadina', city: toronto }).lines).toEqual(['The Spadina', 'Night Raccoon']);
        expect(formatNickname({ habit: 'regular', placeWord: 'Spadina', city: toronto }).lines).toEqual(['The Spadina', 'Raccoon']);
        expect(formatNickname({ habit: 'exploring', placeWord: null, city: toronto }).lines).toEqual(['The Exploring', 'Raccoon']);
    });
    it('knows the six cities and their one thing', () => {
        const flavour = agency => cityOfAgency(agency).flavour;
        expect([flavour('TTC'), flavour('STM'), flavour('NYC MTA'), flavour('Muni'), flavour('BART'), flavour('TransLink'), flavour('CTA')])
            .toEqual(['Raccoon', 'Bagel', 'Bodega', 'Sourdough', 'Sourdough', 'Umbrella', 'Bean']);
    });
    it('other cities use plain names', () => {
        const other = { city: 'Elsewhere', flavour: null };
        expect(formatNickname({ habit: 'night', placeWord: '19', city: other }).text).toBe('The 19 Night Owl');
        expect(formatNickname({ habit: 'regular', placeWord: 'Dufferin', city: other }).text).toBe('The Dufferin Regular');
        expect(formatNickname({ habit: 'exploring', placeWord: null, city: other }).text).toBe('The Elsewhere Explorer');
        expect(formatNickname({ habit: 'longHaul', placeWord: 'GO', city: other }).text).toBe('The GO Long Hauler');
    });
    it('writes the ticket line', () => {
        const trips = [...Array.from({ length: 14 }, (_, i) => summer(6, 13, 0, { route: `${100 + i}` })), ...Array.from({ length: 6 }, () => summer(7, 23, 0, { route: '510' }))];
        const facts = passFacts(trips);
        const parts = habitStat(facts, pickHabit(facts), place => `the ${place.key}`);
        expect(parts.map(p => p.text).join('')).toBe('6 rides after dark, more on the 510 than any other route.');
        expect(parts.filter(p => p.bold).map(p => p.text)).toEqual(['6 rides', 'the 510']);
    });
});

describe('facts', () => {
    it('counts after-dark rides, the agencies and the most recent route', () => {
        const trips = [summer(1, 23, 0, { route: '510' }), summer(2, 23, 0, { route: '510' }), summer(3, 12, 0, { route: '501', agency: 'GO' }), summer(4, 12, 0, { route: '504A' })];
        const facts = passFacts(trips);
        expect(facts.night).toBe(2);
        expect(facts.nightTop).toMatchObject({ key: '510', count: 2 });
        expect(facts.agencyCount).toBe(2);
        expect(facts.recentRoute).toEqual({ key: '504', agency: 'TTC', id: '504' });
        expect(facts.mainAgency).toBe('TTC');
    });

    it('counts one agency under two spellings once (NFTA, NFTA Metro)', () => {
        const trips = [summer(1, 12, 0, { agency: 'NFTA' }), summer(2, 12, 0, { agency: 'NFTA Metro' }), summer(3, 12, 0)];
        expect(passFacts(trips).agencyCount).toBe(2);
    });

    it('counts Oakville and Oakville Transit as one agency', () => {
        const trips = [summer(1, 12, 0, { agency: 'Oakville' }), summer(2, 12, 0, { agency: 'Oakville Transit' })];
        expect(passFacts(trips).agencyCount).toBe(1);
    });

    it('finds the most-used stop the app can name, and none when it is not known or used only once', () => {
        const trip = (a, b) => ({ startTime: new Date(Date.UTC(2026, 3, 7, 16)), route: '510', agency: 'TTC', startStopName: a, endStopName: b });
        const names = { 'Union': 'Union Station', 'Spadina': 'Spadina Station' };
        const resolveStop = (t, side) => { const raw = side === 'boarding' ? t.startStopName : t.endStopName; return names[raw] ? { key: raw, name: names[raw] } : { key: raw, name: null }; };
        expect(passFacts([trip('Union', 'Spadina'), trip('Union', 'X'), trip('Y', 'Union')], { resolveStop }).topStop).toEqual({ name: 'Union Station', count: 3 });
        expect(passFacts([trip('Union', 'X')], { resolveStop }).topStop).toBe(null);
        expect(passFacts([trip('X', 'Y'), trip('X', 'Y')], { resolveStop }).topStop).toBe(null);
        expect(passFacts([trip('Union', 'X'), trip('Union', 'X')]).topStop).toBe(null);
    });
});

describe('after dark away from the Pass cities', () => {
    const ride = (agency, iso, timezone) => ({ agency, startTime: new Date(iso), timezone });

    it('uses the sunset where the agency runs', () => {
        expect(isAfterDark(ride('RATP', '2026-07-01T07:00:00Z', 'Europe/Paris'))).toBe(false); // 9 am
        expect(isAfterDark(ride('RATP', '2026-07-01T21:00:00Z', 'Europe/Paris'))).toBe(true); // 11 pm
        expect(isAfterDark(ride('LA Metro', '2026-07-02T01:30:00Z', 'America/Los_Angeles'))).toBe(false); // 6:30 pm
    });

    it("goes by the ride's time zone for an unlisted agency or a national one", () => {
        for (const agency of ['Some Shuttle', 'Amtrak']) {
            expect(isAfterDark(ride(agency, '2026-07-02T01:30:00Z', 'America/Los_Angeles'))).toBe(false);
        }
    });
});
