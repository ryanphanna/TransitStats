// @vitest-environment jsdom
import { tagOf } from '../js/pass/shapes.js';
import { describe, expect, it } from 'vitest';
import { buildModel, routesWanted } from '../js/pass/model.js';
import { drawSummaryList } from '../js/pass/summary-list.js';
import { seasonLines } from '../js/pass/seasons.js';
import { passFacts } from '../js/shared/pass-stats.js';

// A year of made-up rides, then the same summary numbers Stats.computeYearWrapped would give.
const ride = (month, day, hour, route = '510') => ({ startTime: new Date(Date.UTC(2026, month, day, hour + 4)), route, agency: 'TTC' });
const wrapped = (months, over = {}) => {
    const total = months.reduce((a, b) => a + b, 0);
    const busiest = Math.max(...months);
    return { year: 2026, trips: total, hours: 12, routes: 3, stops: 9, bestStreak: 4, monthCounts: months,
        busiestMonth: { monthIndex: months.indexOf(busiest), count: busiest }, throughMonthIndex: 11, throughDay: 31, ...over };
};
const route = { shapes: {}, names: {} };
const build = (trips, months, { name = 'Sam', ...over } = {}) => buildModel({ W: wrapped(months, over), facts: passFacts(trips), name, route });
const flat = months => months.map(() => 0);

describe('Annual Pass copy', () => {
    const months = [5, 5, 5, 20, 5, 5, 5, 5, 5, 5, 5, 5];
    const trips = [ride(3, 6, 12), ride(3, 7, 23)];

    it('leaves the name out when there is none, and escapes it when there is', () => {
        expect(build(trips, months, { name: '' }).introSay.startsWith('This was your year')).toBe(true);
        expect(build(trips, months, { name: '' }).sumLabel).toBe('Your 2026');
        const model = build(trips, months, { name: '<img src=x onerror=alert(1)>' });
        expect(model.introSay).not.toContain('<img');
        expect(model.introSay).toContain('&lt;img');
    });
    it('says plurals right for 0 and 1', () => {
        const one = build(trips, months, { hours: 0.4, routes: 1, stops: 1 });
        expect(one.introSay).toContain('<b>1 route</b>');
        expect(one.introSay).toContain('<b>1 stop</b>');
        expect(one.introSay).toContain('less than an hour');
    });
    it('handles no rides after dark', () => {
        expect(build([ride(3, 6, 12)], months).nightSay).toContain('None of your rides');
    });
    it('gives the ranked-list picture its own numbers, not the summary picture\'s', () => {
        const few = [0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0];
        const trips = [ride(3, 6, 12), ride(3, 7, 12), { ...ride(3, 8, 12, '504'), duration: 20 }];
        const m = build(trips, few);
        expect(m.listPic).toContain('<b>2 routes</b> ridden.');
        expect(m.listPic).toContain('<b>April</b> was the busiest month.');
        expect(m.listPic).toContain('the <b>510</b> came out on top.');
        expect(m.listPic).not.toContain('hours');
        expect(build([ride(3, 6, 12)], few).listPic).not.toContain('came out on top');
    });
    it('names a numbered route in a sentence: "the 510 Spadina"', () => {
        const named = { shapes: {}, names: { 510: 'Spadina' } };
        const m = buildModel({ W: wrapped(months), facts: passFacts([ride(3, 7, 23)]), name: 'Sam', route: named });
        expect(m.nightSay).toContain('the 510 Spadina');
    });
    it('says "Just getting started" under 10 rides only', () => {
        const few = [0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0];
        expect(build([ride(3, 6, 12)], few).introSay).toContain('Just getting started.');
        expect(build([ride(3, 6, 12)], months).introSay).not.toContain('Just getting started.');
    });
    it('adds the daytime line for 1 to 4 rides after dark, but not on top of "Just getting started"', () => {
        expect(build([ride(3, 7, 23)], months).nightSay).toContain('Mostly a daytime rider.');
        expect(build([ride(3, 7, 23)], [0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0]).nightSay).not.toContain('Mostly a daytime rider.');
        const many = Array.from({ length: 5 }, (_, i) => ride(3, 7 + i, 23));
        expect(build(many, months).nightSay).not.toContain('Mostly a daytime rider.');
    });
    it('names the latest ride, or leaves that clause out', () => {
        expect(build([ride(3, 7, 23)], months).nightSay).toContain('your latest was at <b>11 pm</b>');
        expect(build([ride(3, 7, 23)], months).nightSay).toContain('It was on <b>the 510</b>');
    });
    it('says the latest ride in one time form, minutes only when there are some', () => {
        const at = (h, m) => ({ startTime: new Date(Date.UTC(2026, 3, 7, h + 4, m)), route: '510', agency: 'TTC' });
        expect(build([at(2, 8)], months).nightSay).toContain('<b>2:08 am</b>');
        expect(build([at(23, 0)], months).nightSay).toContain('<b>11 pm</b>');
    });
    it('words the night routes for one ride, all on one route, and several routes', () => {
        const one = build([ride(3, 7, 23)], months).nightSay;
        expect(one).toContain('<b>1 of your rides</b> was after dark. It was on <b>the 510</b>');
        const all = build([ride(3, 7, 23), ride(3, 8, 23)], months).nightSay;
        expect(all).toContain('All of them were on <b>the 510</b>');
        const mixed = build([ride(3, 7, 23), ride(3, 8, 23), ride(3, 9, 23, '29')], months).nightSay;
        expect(mixed).toContain('More of them were on <b>the 510</b> than on any other route');
        expect(mixed).not.toContain('than any other');
    });
    it('capitalises "Less than an hour" at the start of a sentence, and says "N a day" when the average is exactly N', () => {
        const light = build(trips, months, { hours: 0.4 });
        expect(light.sumSay).toContain('<b>Less than an hour</b> on board.');
        expect(light.introSay).toContain('<b>less than an hour</b> on board');
        const exact = build(trips, [5, 5, 5, 5, 5, 5, 5, 5, 30, 5, 5, 5]);   // 30 rides in 30-day September
        expect(exact.finalSay).toContain("That's <b>1 a day</b>.");
        expect(build(trips, [5, 5, 5, 5, 5, 5, 5, 5, 45, 5, 5, 5]).finalSay).toContain("more than <b>1 a day</b>");
    });
    it('does not repeat December when it was the busiest month', () => {
        const dec = [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 40];
        const model = build(trips, dec);
        expect(model.decSay).toBe('Then <b>back to winter</b>.');
        expect(model.finalSay).toContain('<b>December</b>');
        expect(model.finalSay).toContain('Winter was your busiest season');
    });
    it('winter wins when December pushes it past the rest', () => {
        const winter = [50, 30, 5, 5, 5, 5, 5, 5, 5, 5, 5, 40];
        expect(build(trips, winter).decSay).toContain('making winter your busiest season');
    });
    it('shows the winter line without December, and the busiest season elsewhere', () => {
        const model = build(trips, months);
        expect(model.seasonSay[0]).toContain('<b>10 rides</b> in January and February.');
        expect(model.seasonSay[1]).toContain('your busiest season');
    });
    it('varies each season\'s ending but never its count, its months or the busiest-season claim', () => {
        const model = build(trips, months);
        model.seasonSays.forEach((variants, i) => {
            expect(variants).toHaveLength(i === 1 ? 1 : 5);   // the busiest season keeps one line
            const count = model.seasonSay[i].match(/<b>[^<]*rides?<\/b>/)[0];
            variants.forEach(v => expect(v).toContain(count));
        });
        model.seasonSays[0].forEach(v => expect(v).toContain('January and February'));
        expect(new Set(model.seasonSays[2]).size).toBe(5);
        const decCount = model.decSay.match(/<b>\d+ rides?<\/b> in December/)[0];
        model.decSays.forEach(v => expect(v).toContain(decCount));
        build(trips, [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 40]).decSays.forEach(v => expect(v).not.toContain('December'));
    });
    it('says where the rider was in their year when a season has no rides', () => {
        const says = (counts, over) => { const x = build(trips, counts, over); return [...x.seasonSay, x.decSay].map(s => s.replace(/<\/?b>/g, '')); };
        expect(says([0, 0, 0, 0, 0, 0, 0, 0, 5, 30, 7, 9])).toEqual(['Winter. Your first ride was still to come.', 'Spring. Still waiting at the stop.',
            'Summer. Still no bus in sight.', 'Fall. 42 rides, your first and busiest season.', 'Then back to winter. 9 rides in December.']);
        expect(says([0, 0, 0, 0, 0, 0, 0, 0, 0, 30, 0, 0])[3]).toBe('Fall. 30 rides, and your year on transit begins.');
        expect(says([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8]).slice(3)).toEqual(['Fall. Any minute now.', 'Then back to winter. And there it was, your first ride.']);
        expect(says([10, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).slice(1)).toEqual(['Spring. You took a break from transit.', 'Summer. Still on a break.',
            'Fall. Still on a break.', 'Then back to winter. A quiet December, but winter was still your busiest season, with 19 rides.']);
        expect(says([5, 5, 5, 20, 5, 5, 5, 5, 5, 5, 5, 0], { throughDay: 24 })[4]).toBe('Then back to winter. A quiet December so far.');
        expect(says([0, 0, 9, 9, 9, 0, 0, 0, 5, 5, 5, 5]).join(' ')).not.toContain('No rides');
    });
    it('names the rider in those lines on a shared story', () => {
        const shared = (name, counts) => buildModel({ W: wrapped(counts), facts: passFacts(trips), name, route, forFriend: true }).seasonSay;
        expect(shared('Sam', [0, 0, 5, 5, 5, 0, 0, 0, 5, 5, 5, 5])[0]).toContain('Sam’s first ride was still to come.');
        expect(shared('Sam', [0, 0, 5, 5, 5, 0, 0, 0, 5, 5, 5, 5])[2]).toContain('Sam took a break from transit.');
        expect(shared('', [0, 0, 5, 5, 5, 0, 0, 0, 5, 5, 5, 5])[2]).toContain('They took a break from transit.');
    });
    it('picks one wording per playback, and plays an older shared story as it was saved', () => {
        const model = build(trips, months);
        expect(seasonLines(model, () => 0)).toEqual({ seasonSay: model.seasonSay, decSay: model.decSay });
        expect(seasonLines(model, () => 0.99).seasonSay[2]).toBe(model.seasonSays[2][4]);
        const old = { seasonSay: model.seasonSay, decSay: model.decSay };
        expect(seasonLines(old, () => 0.99)).toEqual(old);
    });
    it.each(['Vancouver', 'San Francisco', 'Seattle'])('never mentions snow or cold in %s, where winter is rain', city => {
        // Rides spread evenly but for August, so winter and spring get their varied endings.
        const model = { ...build(trips, [3, 3, 3, 3, 3, 3, 3, 9, 3, 3, 3, 3]), skylineCity: city };
        for (let k = 0; k < 1; k += 0.2) {
            const { seasonSay, decSay } = seasonLines(model, () => k + 0.01);
            expect([...seasonSay, decSay].join(' ')).not.toMatch(/snow|cold|bundled/);
        }
        expect(seasonLines({ ...model, skylineCity: 'Toronto' }, () => 0.21).seasonSay[1]).toContain('as the snow melted');
    });
    it('puts the longest ride, busiest day and first ride on the tunnel posters', () => {
        const model = build(trips, months);
        expect(model.ads.map(a => a.kicker)).toEqual(expect.arrayContaining([expect.stringMatching(/^First ride of \d{4}$/)]));
        model.ads.forEach(a => { expect(a.big).toBeTruthy(); expect(a.foot).toMatch(/[.?]$/); });
    });
    it('says "your top route" for one route, and counts rides on one agency without "agencies"', () => {
        const model = build([ride(3, 6, 12)], months);
        expect(model.sumSay).toContain('this was <b>your top route</b>');
        expect(model.sumSay).not.toContain('agencies');
    });
    it('leaves out a streak of one day and a Dec 31 stamp', () => {
        expect(build(trips, months, { bestStreak: 1 }).sumSay).not.toContain('in a row');
        expect(build(trips, months).through).toBe('');
        expect(build(trips, months, { throughMonthIndex: 11, throughDay: 21 }).through).toBe('Dec 21');
    });
    it('pads the ticket number, and falls back to the route number for a place word', () => {
        const model = build([ride(3, 7, 23, '19'), ...Array.from({ length: 11 }, () => ride(3, 7, 23, '19'))], months);
        expect(model.ticketNo).toBe('000075');
        expect(model.nickname.text).toBe('The 19 Night Raccoon');
    });
    it('gives routes with no map line a neutral badge', () => {
        const model = build(trips, months);
        expect(model.top5[0]).toMatchObject({ key: '510', color: '#5b6472', hasShape: false });
        expect(model.stripeColor).toBe('#5b6472');
    });
    it('asks Atlas for the board, the stripe and the nickname place', () => {
        const { wanted, shapesFor } = routesWanted(passFacts([ride(3, 6, 12, '29'), ride(3, 7, 23, '510')]));
        expect(wanted.map(w => w.key).sort()).toEqual(['29', '510']);
        expect([...shapesFor].sort()).toEqual(['29', '510']);
    });
    it('keeps two agencies\' route of one number apart on the board', () => {
        const model = build([ride(3, 6, 12, '1'), ride(3, 7, 12, '1'), { ...ride(3, 8, 12, '1'), agency: 'STM' }], months);
        expect(model.top5.map(r => [r.key, r.count])).toEqual([['1|ttc', 2], ['1|stm', 1]]);
        expect(model.order).toEqual(['1|ttc', '1|stm']);
        expect(model.top5.map(r => tagOf(r.key))).toEqual(['1', '1']);
    });
    it('never shows the agency filing suffix in the summary list', () => {
        document.body.innerHTML = '<div class="s4"><div class="pic"><div id="echo"></div></div></div>';
        const model = build([ride(3, 6, 12, '1'), { ...ride(3, 8, 12, '1'), agency: 'STM' }], months);
        expect(drawSummaryList(model)).toBe(true);
        const text = document.querySelector('.pic').textContent;
        expect(text).not.toContain('|');
        expect([...document.querySelectorAll('li span:first-child')].map(el => el.textContent)).toEqual(['1', '1']);
    });
    it('words the share picture for viewers: never "your", same facts as the screen', () => {
        const many = Array.from({ length: 6 }, (_, n) => ride(3, 6, 12, String(10 + n)));
        const two = [ride(3, 6, 12, '510'), { ...ride(3, 6, 12, '7'), agency: 'GO Transit' }];
        for (const set of [[ride(3, 6, 12)], many, two]) {
            for (const over of [{}, { bestStreak: 1 }, { bestStreak: 49 }]) {
                const model = build(set, months, over);
                expect(model.sumPic.toLowerCase()).not.toContain('your');
                expect(model.sumPic.replace(/<\/?b>/g, '')).toBe(model.sumSay.replace(/<\/?b>/g, '').replace('your best', 'best').replace(/your top/, 'the top'));
            }
        }
        expect(build([ride(3, 6, 12)], months).sumPic).toContain('And this was the <b>top route</b>.');
        expect(build(many, months).sumPic).toContain('in a row at best.');
        expect(build(many, months).sumPic).toContain('And these were the <b>top 5 routes</b>.');
    });
    it('exposes only the rider\'s own mascot, and none for an unknown city', () => {
        expect(build([ride(3, 7, 23)], months).mascot).toBe('Raccoon');
        const plain = buildModel({ W: wrapped(months), facts: passFacts([{ ...ride(3, 7, 23), agency: 'Some Town Transit' }]), name: 'Sam', route });
        expect(plain.mascot).toBe(null);
    });
    it('picks the picture emoji from the city, or from the habit where the city has no flavour', () => {
        expect(build([ride(3, 7, 23)], months).nickEmoji).toBe('🦝');
        const plain = buildModel({ W: wrapped(months), facts: passFacts([{ ...ride(3, 7, 23), agency: 'Some Town Transit' }]), name: 'Sam', route });
        expect(plain.nickEmoji).toBe('🚌');
    });
});

describe('a year that came from a PRESTO file', () => {
    const resolveStop = (trip, side) => (side === 'boarding' && trip.startStopName ? { key: trip.startStopName, name: trip.startStopName } : null);
    const imported = (i, stop, hour = 12) => ({ startTime: new Date(Date.UTC(2026, 6, 1 + (i % 28), hour + 4)), agency: 'TTC', imported: true, startStopName: stop });
    const months = [0, 0, 0, 0, 0, 0, 12, 0, 0, 0, 0, 0];
    const buildYear = trips => buildModel({ W: wrapped(months, { hours: 0, daysRidden: 9 }), facts: passFacts(trips, { resolveStop }), name: '', route });
    const trips = [...Array.from({ length: 8 }, (_, i) => imported(i, 'Spadina Station')), ...Array.from({ length: 4 }, (_, i) => imported(i + 8, '<b>Union</b> Station'))];
    const everyWord = m => [m.introSay, m.nightSay, m.sumSay, m.sumPic, m.listPic, m.ticketSay, ...m.ads.flatMap(a => [a.big, a.foot])].join(' ');

    it('never mentions routes or time on board, which the file does not have', () => {
        const m = buildYear(trips);
        expect(everyWord(m)).not.toMatch(/route|hour|minute|on board|undefined|NaN/i);
        expect(m.introSay).toBe('This was your year on transit. <b>9 days</b> of riding and <b>2 stops</b>.');
        expect(m.sumSay).toContain('these were <b>your top 2 stops</b>');
    });
    it('ranks stops, most rides first, with no badge or map line', () => {
        const m = buildYear(trips);
        expect(m.rankedBy).toBe('stops');
        expect(m.top5.map(r => [r.key, r.name, r.count, r.hasShape])).toEqual([['', 'Spadina Station', 8, false], ['', '<b>Union</b> Station', 4, false]]);
        expect(m.nickname.text).toBe('The Spadina Raccoon');
        expect(m.listPic).toContain('<b>Spadina Station</b> came out on top');
    });
    it('writes a street corner one way, whichever sign the ride has', () => {
        const m = buildYear([...Array.from({ length: 8 }, (_, i) => imported(i, 'Carlton & Dundas')), ...Array.from({ length: 4 }, (_, i) => imported(i + 8, 'Union Station'))]);
        expect(m.top5.map(r => r.name)).toEqual(['Carlton / Dundas', 'Union Station']);
        expect(m.stationName).toBe('Carlton / Dundas');
        expect(m.nickname.text).toBe('The Carlton Raccoon');
        expect(everyWord(m)).not.toContain('&amp;');
    });
    it('counts a station used on two agencies once', () => {
        const both = [...trips, { ...imported(3, 'Spadina Station'), agency: 'GO Transit' }];
        expect(passFacts(both, { resolveStop: (t, side) => { const r = resolveStop(t, side); return r && { ...r, key: `${t.agency}${r.key}` }; } }).topStops[0]).toEqual({ name: 'Spadina Station', count: 9 });
    });
    it('still ranks stops with a few logged rides, and routes once most rides are logged', () => {
        expect(buildYear([...trips, ride(6, 3, 12)]).rankedBy).toBe('stops');
        expect(buildYear([...trips, ...Array.from({ length: 13 }, (_, i) => ride(6, 1 + i, 12))]).rankedBy).toBe('routes');
    });
    it('works when no ride matched a stop', () => {
        const m = buildYear(trips.map(t => ({ ...t, startStopName: undefined })));
        expect(m.top5).toEqual([]);
        expect(m.sumSay).toMatch(/12 rides<\/b>\./);
        expect(everyWord(m)).not.toMatch(/top 0|0 stops|undefined/);
        expect(m.nickname.text).toBe('The Raccoon');
    });
    it('leaves no stray full stop when there is nothing to add about the night rides', () => {
        const winter = { startTime: new Date(Date.UTC(2026, 11, 7, 11, 30)), agency: 'TTC', imported: true };   // 6:30 am, before sunrise
        expect(buildYear([winter]).nightSay).toBe('<b>1 of your rides</b> was after dark. Mostly a daytime rider.');
    });
});
