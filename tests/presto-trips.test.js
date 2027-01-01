import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildPrestoTrips, GO_MAX_TRIP_GAP_MS } from '../js/shared/presto-trips.js';
import { unmatchedImportedRides } from '../js/shared/ride-merge.js';
import { SHARED_MODULES, generated } from '../scripts/sync-shared.mjs';

const H = 60 * 60 * 1000;
const go = (hours, amountCents, label = 'x') => ({
    type: 'fare_payment', agency: 'GO Transit', occurredAtSortKey: hours * H, amountCents, location: label,
});
const tapOn = (hours, label) => go(hours, -552, label);
const tapOff = (hours, label) => go(hours, 264, label);

describe('buildPrestoTrips GO pairing', () => {
    it('pairs a tap-on with its tap-off', () => {
        const [trip, ...rest] = buildPrestoTrips([tapOn(1, 'A'), tapOff(2, 'B')]);
        expect(rest).toHaveLength(0);
        expect(trip.startRecord.location).toBe('A');
        expect(trip.endRecord.location).toBe('B');
    });

    it('pairs rows labelled GO or Metrolinx too (CIV-1463)', () => {
        const trips = buildPrestoTrips([
            { ...tapOn(1, 'A'), agency: 'Metrolinx' }, { ...tapOff(2, 'B'), agency: 'GO' },
        ]);
        expect(trips).toHaveLength(1);
        expect(trips[0].endRecord.location).toBe('B');
    });

    it('one missed tap-off does not shift every later pair', () => {
        const trips = buildPrestoTrips([
            tapOn(1, 'A'), tapOff(2, 'B'),
            tapOn(10, 'C'),                 // tap-off never recorded
            tapOn(20, 'D'), tapOff(21, 'E'),
            tapOn(30, 'F'), tapOff(31, 'G'),
        ]);
        expect(trips.map(t => [t.startRecord.location, t.endRecord?.location ?? null])).toEqual([
            ['A', 'B'], ['C', null], ['D', 'E'], ['F', 'G'],
        ]);
    });

    it('does not pair across a gap longer than the maximum trip time', () => {
        const trips = buildPrestoTrips([tapOn(1, 'A'), tapOff(1 + GO_MAX_TRIP_GAP_MS / H + 1, 'B')]);
        expect(trips).toHaveLength(2);
        expect(trips[0].endRecord).toBeNull();
        // The stray exit still counts as a trip rather than vanishing.
        expect(trips[1].startRecord.location).toBe('B');
    });

    it('keeps two back-to-back charges as two boarding-only trips', () => {
        const trips = buildPrestoTrips([tapOn(1, 'A'), tapOn(1.5, 'B')]);
        expect(trips).toHaveLength(2);
        expect(trips.every(t => t.endRecord === null)).toBe(true);
    });

    it('keeps a lone exit adjustment as its own trip', () => {
        const trips = buildPrestoTrips([tapOff(1, 'A')]);
        expect(trips).toHaveLength(1);
        expect(trips[0].startRecord.location).toBe('A');
    });

    it('pairs rows that have no amounts (older fixtures)', () => {
        const noAmount = hours => ({ type: 'fare_payment', agency: 'GO Transit', occurredAtSortKey: hours * H });
        expect(buildPrestoTrips([noAmount(1), noAmount(2)])).toHaveLength(1);
    });

    it('sorts unordered input and leaves other agencies as single-tap trips', () => {
        const trips = buildPrestoTrips([
            tapOff(2, 'B'),
            { type: 'fare_payment', agency: 'TTC', occurredAtSortKey: 5 * H, amountCents: -330 },
            tapOn(1, 'A'),
        ]);
        expect(trips).toHaveLength(2);
        expect(trips.find(t => t.agency === 'TTC').endRecord).toBeNull();
        expect(trips.find(t => t.agency === 'GO Transit').endRecord.location).toBe('B');
    });

    it('ignores card loads and handles empty input', () => {
        expect(buildPrestoTrips([{ type: 'epurse_load', agency: 'GO Transit', occurredAtSortKey: 1 }])).toHaveLength(0);
        expect(buildPrestoTrips()).toEqual([]);
    });
});

describe('generated CommonJS copies for functions', () => {
    it.each(SHARED_MODULES)('functions/lib/%s.js is in sync (run `npm run sync:shared`)', (name) => {
        const copy = readFileSync(resolve(process.cwd(), `functions/lib/${name}.js`), 'utf8');
        expect(copy).toBe(generated(name));
    });
});

describe('buildPrestoTrips Transaction History rows', () => {
    const row = (hours, amountCents, Type) => ({ ...go(hours, amountCents), raw: { Type } });

    it('keeps a $0.00 tap-on as its own ride', () => {
        const trips = buildPrestoTrips([row(1, -300, 'Tap On'), row(2, -0, 'Tap On'), row(3, 0, 'Free Transfer'), row(4, 0, 'Transit Pass Tap')]);
        expect(trips).toHaveLength(4);
        expect(trips.every(t => t.endRecord === null)).toBe(true);
    });

    it('still lets a Usage Report exit complete a history boarding', () => {
        const trips = buildPrestoTrips([row(1, 0, 'Tap On'), row(2, 264, 'Fare Payment')]);
        expect(trips).toHaveLength(1);
        expect(trips[0].endRecord).not.toBeNull();
    });
});

describe('buildPrestoTrips GO rides charged at both ends', () => {
    const usage = (hours, amountCents, label) => ({ ...go(hours, amountCents, label), raw: { Type: 'Fare Payment' } });
    const history = (hours, amountCents, label, Type = 'Tap On') => ({
        ...go(hours, amountCents, label), raw: { Type, 'Service Provider Name': 'GO Transit' },
    });
    const pairs = records => buildPrestoTrips(records).map(t => [t.startRecord.location, t.endRecord?.location ?? null]);

    it('ends the ride with a second charge at another station', () => {
        expect(pairs([usage(1, -100, 'A'), usage(2, -250, 'B')])).toEqual([['A', 'B']]);
    });

    it('pairs a day of there and back within four hours as two rides', () => {
        expect(pairs([usage(1, -100, 'A'), usage(2, -250, 'B'), usage(2.5, -100, 'B'), usage(3.5, -250, 'A')]))
            .toEqual([['A', 'B'], ['B', 'A']]);
    });

    it.each([
        ['the same station', 'A Station', 'a  station'],
        ['no place on the second', 'A', null],
        ['no place on the first', '', 'B'],
        ['an all-zero code', 'A', '00000'],
    ])('keeps two charges as two rides with %s', (_, from, to) => {
        const trips = buildPrestoTrips([usage(1, -100, from), usage(2, -250, to)]);
        expect(trips).toHaveLength(2);
        expect(trips.every(t => t.endRecord === null)).toBe(true);
    });

    it('pairs at exactly the longest trip time and not past it', () => {
        const longest = GO_MAX_TRIP_GAP_MS / H;
        expect(pairs([usage(1, -100, 'A'), usage(1 + longest, -250, 'B')])).toEqual([['A', 'B']]);
        expect(pairs([usage(1, -100, 'A'), usage(1.01 + longest, -250, 'B')])).toEqual([['A', null], ['B', null]]);
    });

    it('reads a missed tap-off then a boarding elsewhere as one ride, and recovers after the gap', () => {
        // Really A (no tap-off), then C to D: the rows can't tell, so C ends the first ride.
        expect(pairs([usage(1, -100, 'A'), usage(2, -100, 'C'), usage(3, -250, 'D'), usage(20, -100, 'E'), usage(21, -250, 'F')]))
            .toEqual([['A', 'C'], ['D', null], ['E', 'F']]);
    });

    it('treats the second charge as a boarding when money comes back at the next tap', () => {
        expect(pairs([usage(1, -500, 'A'), usage(2, -500, 'C'), usage(3, 200, 'D')])).toEqual([['A', null], ['C', 'D']]);
        // Too late to belong to the second charge.
        expect(pairs([usage(1, -500, 'A'), usage(2, -500, 'C'), usage(9, 200, 'D')])).toEqual([['A', 'C'], ['D', null]]);
    });

    it('does not end a ride that began with an uncharged row', () => {
        expect(pairs([usage(1, 0, 'A'), usage(2, -250, 'B')])).toEqual([['A', null], ['B', null]]);
    });

    it('leaves Transaction History rows as they were, alone or mixed', () => {
        const apart = [['A', null], ['B', null]];
        expect(pairs([history(1, -100, 'A'), history(2, -250, 'B')])).toEqual(apart);
        expect(pairs([history(1, -100, 'A', 'Fare Payment'), history(2, -250, 'B', 'Fare Payment')])).toEqual(apart);
        const contactless = (hours, label) => ({ ...go(hours, -100, label), raw: { Type: 'Fare Payment', TransactionDateTime: 'x' } });
        expect(pairs([contactless(1, 'A'), contactless(2, 'B')])).toEqual(apart);
        expect(pairs([history(1, -100, 'A'), usage(2, -250, 'B')])).toEqual(apart);
        expect(pairs([usage(1, -100, 'A'), history(2, -250, 'B')])).toEqual(apart);
    });

    it.each([['missing', undefined], ['null', null], ['zero', 0], ['unreadable', 'nope']])('never pairs rows whose time is %s', (_, key) => {
        const undated = record => {
            const copy = { ...record, occurredAtSortKey: key };
            if (key === undefined) delete copy.occurredAtSortKey;
            return copy;
        };
        const charges = ['A', 'B', 'C', 'D'].map(place => undated(usage(1, -100, place)));
        expect(pairs(charges)).toEqual([['A', null], ['B', null], ['C', null], ['D', null]]);
        // The older refund, zero and no-amount exits need a time too.
        expect(pairs([undated(usage(1, -500, 'A')), undated(usage(1, 200, 'B')), undated(usage(1, 0, 'C')), undated(go(1, undefined, 'D'))]))
            .toEqual([['A', null], ['B', null], ['C', null], ['D', null]]);
        // Mixed in with dated rows (one early enough to sit near zero), they change none of the dated pairs.
        const dated = [usage(1, -100, 'E'), usage(2, -250, 'F'), usage(20, -500, 'G'), usage(21, 200, 'H')];
        const mixed = pairs([undated(usage(1, 200, 'A')), dated[0], undated(usage(1, -100, 'B')), dated[1], dated[2], undated(usage(1, 0, 'C')), dated[3]]);
        expect(mixed).toHaveLength(5);
        expect(mixed).toEqual(expect.arrayContaining([['A', null], ['B', null], ['C', null], ['E', 'F'], ['G', 'H']]));
    });

    it('leaves nothing extra when the same ride was also logged', () => {
        const at = (hour, minute) => Date.UTC(2026, 0, 6, hour, minute) / H;
        const logged = [{ agency: 'GO Transit', startTime: new Date('2026-01-06T09:02:00-05:00') }];
        const imported = buildPrestoTrips([usage(at(9, 0), -100, 'A'), usage(at(10, 15), -250, 'B')]);
        expect(imported).toHaveLength(1);
        expect(unmatchedImportedRides(logged, imported)).toEqual([]);
    });
});
