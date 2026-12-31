import { describe, expect, it } from 'vitest';
import {
    buildExportFiles,
    buildZip,
    collectMyData,
    exportableProfile,
    toPlain,
    tripsToCsv,
} from '../js/shared/data-export.js';

const ts = iso => ({ toDate: () => new Date(iso) });

// Reads a stored-only zip back into { name: text }.
function readZip(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const decoder = new TextDecoder();
    const files = {};
    let position = 0;
    while (view.getUint32(position, true) === 0x04034B50) {
        const size = view.getUint32(position + 18, true);
        const nameLength = view.getUint16(position + 26, true);
        const name = decoder.decode(bytes.subarray(position + 30, position + 30 + nameLength));
        const start = position + 30 + nameLength;
        files[name] = decoder.decode(bytes.subarray(start, start + size));
        position = start + size;
    }
    expect(view.getUint32(bytes.length - 22, true)).toBe(0x06054B50);
    return files;
}

describe('Download my data', () => {
    it('turns Firestore timestamps into ISO strings, deeply', () => {
        expect(toPlain({ a: ts('2026-01-02T03:04:05Z'), list: [ts('2026-01-01T00:00:00Z')], n: 3 }))
            .toEqual({ a: '2026-01-02T03:04:05.000Z', list: ['2026-01-01T00:00:00.000Z'], n: 3 });
    });

    it('leaves admin flags out of the profile', () => {
        expect(exportableProfile({ displayName: 'Ry', isAdmin: true, pilot: true, isPremium: false }))
            .toEqual({ displayName: 'Ry', isPremium: false });
    });

    it('writes one CSV row per trip in the trip timezone, oldest first, with safe cells', () => {
        const csv = tripsToCsv([
            {
                id: 't2', route: '504', agency: 'TTC', timezone: 'America/Toronto',
                startTime: ts('2026-03-02T14:00:00Z'), endTime: ts('2026-03-02T14:25:00Z'),
                startStopName: 'King, Spadina', startStopCode: '1234', endStopName: '=HYPERLINK("x")',
                duration: 25, notes: 'said "hi"',
            },
            { id: 't1', route: '1', startTime: ts('2026-01-01T12:00:00Z'), endTime: null, timezone: 'UTC' },
        ]);
        const lines = csv.trim().split('\r\n');
        expect(lines[0]).toBe('date,start_time,end_time,route,direction,agency,start_stop_name,start_stop_code,end_stop_name,end_stop_code,duration_minutes,notes,trip_id');
        expect(lines[1]).toBe('2026-01-01,12:00,,1,,,,,,,,,t1');
        expect(lines[2]).toBe('2026-03-02,09:00,09:25,504,,TTC,"King, Spadina",1234,"\'=HYPERLINK(""x"")",,25,"said ""hi""",t2');
    });

    it('writes a trip with no timezone in its agency\'s zone', () => {
        const csv = tripsToCsv([{ id: 't3', agency: 'BART', startTime: ts('2026-03-02T06:00:00Z'), endTime: null }]);
        expect(csv.split('\r\n')[1]).toBe('2026-03-01,22:00,,,,BART,,,,,,,t3');
    });

    it('reads only the signed-in rider\'s own docs', async () => {
        const queries = [];
        const db = {
            collection: name => ({
                doc: id => ({ get: async () => ({ exists: () => true, data: () => ({ name, id }) }) }),
                where: (field, op, value) => {
                    queries.push([name, field, op, value]);
                    return { get: async () => ({ docs: [{ id: `${name}-1`, data: () => ({ userId: value }) }] }) };
                },
            }),
        };
        const data = await collectMyData(db, { uid: 'u1' });
        expect(queries).toEqual([['trips', 'userId', '==', 'u1'], ['prestoTransactions', 'userId', '==', 'u1']]);
        expect(data.profile).toEqual({ name: 'profiles', id: 'u1' });
        expect(data.trips).toEqual([{ id: 'trips-1', userId: 'u1' }]);
    });

    const manyTrips = count => Array.from({ length: count }, (_, i) => ({
        id: `t${i}`, userId: 'u1', route: String(i % 50), agency: 'TTC',
        startTime: ts(new Date(Date.UTC(2025, 0, 1) + i * 3600e3).toISOString()),
        endTime: ts(new Date(Date.UTC(2025, 0, 1) + i * 3600e3 + 900e3).toISOString()),
        startStopName: 'Union', endStopName: 'Bloor', duration: 15, timezone: 'America/Toronto',
    }));
    const zipTrips = trips => buildZip(buildExportFiles({ profile: { isAdmin: true, displayName: 'R' }, trips, prestoTransactions: [] }, { user: { uid: 'u1', email: 'r@example.com' } }));

    // Generous timeouts: these two do real work, and a busy machine must not fail them.
    it('packs the JSON and CSV into a valid zip for 4,000 trips', () => {
        const unpacked = readZip(zipTrips(manyTrips(4000)));

        const json = JSON.parse(unpacked['transitstats-data.json']);
        expect(json.trips).toHaveLength(4000);
        expect(json.profile).toEqual({ displayName: 'R' });
        expect(json.account).toEqual({ userId: 'u1', email: 'r@example.com' });
        expect(unpacked['trips.csv'].trim().split('\r\n')).toHaveLength(4001);
    }, 60_000);

    // Speed is checked as growth, not seconds: four times the trips should cost about four
    // times the CPU. Quadratic work would cost about sixteen times. CPU time and the best of
    // several alternating runs keep other work on the machine out of the comparison.
    it('takes time in proportion to the number of trips', () => {
        const cpuMs = trips => {
            const before = process.cpuUsage();
            zipTrips(trips);
            const used = process.cpuUsage(before);
            return (used.user + used.system) / 1000;
        };
        const small = manyTrips(1000);
        const large = manyTrips(4000);
        cpuMs(small); // warm up
        let bestSmall = Infinity;
        let bestLarge = Infinity;
        for (let run = 0; run < 3; run++) {
            bestSmall = Math.min(bestSmall, cpuMs(small));
            bestLarge = Math.min(bestLarge, cpuMs(large));
        }
        expect(bestLarge / bestSmall).toBeLessThan(10);
    }, 120_000);
});

describe('Download my data time zone', () => {
    it('uses the same zone as the stats, never the browser\'s', () => {
        const before = process.env.TZ;
        process.env.TZ = 'Asia/Tokyo';
        try {
            const startTime = ts('2026-06-01T16:00:00Z');
            const csv = tripsToCsv([
                { id: 'a', agency: 'Some Small Agency', startTime },
                { id: 'b', agency: 'Some Small Agency', timezone: 'Not/AZone', startTime },
            ]);
            expect(csv.split('\r\n').slice(1, 3).map(row => row.split(',').slice(0, 2)))
                .toEqual([['2026-06-01', '12:00'], ['2026-06-01', '12:00']]);
        } finally {
            if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
        }
    });
});
