// The import's data work on its own, without the page.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ log: [], failCommit: 0, commits: 0 }));
vi.mock('../js/firebase.js', () => ({
    serverTimestamp: () => 'SERVER_TS',
    db: {
        collection: name => ({ doc: id => `${name}/${id}` }),
        batch: () => {
            const refs = [];
            return {
                set: ref => refs.push(ref),
                commit: async () => {
                    fake.commits += 1;
                    if (fake.failCommit === fake.commits) throw new Error('unavailable');
                    fake.log.push(`commit ${refs.length} from ${refs[0]}`);
                },
            };
        },
    },
}));
vi.mock('../js/map/my-map.js', () => ({ markMyMapChanged: uid => fake.log.push(`mark ${uid}`) }));

import { fingerprint, toRecord } from '../js/presto/parse.js';
import { importResult, noRidesText, previewFares, readFiles, rowsToSave, saveRows, usableFares, withoutSavedFares } from '../js/presto/import-rides.js';

const fare = (Date, Location = 'BAY STATION', Amount = '$-3.30', TransitAgency = 'Toronto Transit Commission') =>
    toRecord({ Date, TransitAgency, Location, Type: 'Fare Payment', Amount }, 2, 'rides.csv');
const file = (...rows) => ({ name: 'rides.csv', text: async () => ['Date,TransitAgency,Location,Type,Amount', ...rows].join('\n') });
const bay = { id: 'bay', name: 'Bay Station', agency: 'TTC', lat: 43.67, lng: -79.39 };

beforeEach(() => Object.assign(fake, { log: [], failCommit: 0, commits: 0 }));

describe('which fares are new', () => {
    it('cancels a fare with a refund from another file picked with it', async () => {
        const records = await readFiles([
            file('1/1/2026 8:00:00 AM,Toronto Transit Commission,BAY,Fare Payment,$-3.30'),
            file('1/2/2026 8:00:00 AM,Toronto Transit Commission,BAY,Refund,$3.30'),
        ]);
        expect(usableFares(records)).toEqual([]);
        expect(noRidesText(records)).toBe("No rides to import in this file (it has 1 Refund). Check it's the right export.");
        expect(noRidesText([])).toBe("No rides to import in this file. Check it's the right export.");
    });

    it('drops saved fares and repeats within the files, keeping the order', async () => {
        const [first, second, third] = ['1/1/2026 8:00:00 AM', '1/2/2026 8:00:00 AM', '1/3/2026 8:00:00 AM'].map(date => fare(date));
        const saved = [{ ...second, fingerprint: await fingerprint(second) }];
        expect(await withoutSavedFares([third, first, second, { ...first }], saved)).toEqual([third, first]);
    });
});

describe('what a review would add', () => {
    it('counts rides and keeps the matched stops', () => {
        const fares = [fare('1/1/2026 8:00:00 AM'), fare('1/2/2026 8:00:00 AM', 'NOWHERE AT ALL')];
        const preview = previewFares([], fares, [bay]);
        expect(preview).toMatchObject({ added: 2, placed: 1, total: 2 });
        expect(preview.matchedStops.map(stop => stop.name)).toEqual(['Bay Station']);
        expect(previewFares([], fares, null)).toEqual({ added: 2, placed: 0, total: 2, matchedStops: [] });
    });
});

describe('saving rows', () => {
    it('writes 400 at a time, saying how many are saved before each batch', async () => {
        const rows = Array.from({ length: 801 }, (_, i) => ({ fingerprint: i }));
        await saveRows('u', rows, start => fake.log.push(`start ${start}`));
        expect(fake.log).toEqual([
            'start 0', 'commit 400 from prestoTransactions/u_0', 'mark u',
            'start 400', 'commit 400 from prestoTransactions/u_400', 'mark u',
            'start 800', 'commit 1 from prestoTransactions/u_800', 'mark u',
        ]);
    });

    it('stops at the batch that fails, without marking it', async () => {
        fake.failCommit = 2;
        const rows = Array.from({ length: 900 }, (_, i) => ({ fingerprint: i }));
        await expect(saveRows('u', rows)).rejects.toThrow('unavailable');
        expect(fake.commits).toBe(2);
        expect(fake.log.filter(line => line === 'mark u')).toHaveLength(1);
    });

    it('leaves the match for later when the stops did not load', async () => {
        const [row] = await rowsToSave('u', [fare('1/1/2026 8:00:00 AM')], null);
        expect(row).toMatchObject({ stopMatchStatus: 'pending', userId: 'u', importedAt: 'SERVER_TS' });
        expect(row).not.toHaveProperty('matchedStop');
    });
});

describe('the done screen', () => {
    const matched = date => ({ ...fare(date), stopMatchStatus: 'matched' });
    const [a, b, c] = ['1/1/2026 8:00:00 AM', '1/2/2026 8:00:00 AM', '1/3/2026 8:00:00 AM'].map(matched);

    it('says what was added, what repeated and the total', () => {
        expect(importResult({ before: [], after: [a], rows: [a], stopsLoaded: true })).toEqual({ added: 1, text: 'It is on your map.' });
        expect(importResult({ before: [a], after: [a, b, c], rows: [a, b, c], stopsLoaded: true }))
            .toEqual({ added: 2, text: 'All 2 are on your map. 1 ride was already imported. You now have 3 PRESTO rides in all.' });
        expect(importResult({ before: [], after: [a], rows: [a], stopsLoaded: false }).text).toBe("We'll place them on your map soon.");
        expect(importResult({ before: [a], after: [a], rows: [a], stopsLoaded: true }))
            .toEqual({ added: 0, text: 'Every ride in this file was already imported. You have 1 PRESTO ride in all.' });
    });
});
