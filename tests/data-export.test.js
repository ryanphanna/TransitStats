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

    it('packs the JSON and CSV into a valid zip, fast enough for 4,000 trips', () => {
        const trips = Array.from({ length: 4000 }, (_, i) => ({
            id: `t${i}`, userId: 'u1', route: String(i % 50), agency: 'TTC',
            startTime: ts(new Date(Date.UTC(2025, 0, 1) + i * 3600e3).toISOString()),
            endTime: ts(new Date(Date.UTC(2025, 0, 1) + i * 3600e3 + 900e3).toISOString()),
            startStopName: 'Union', endStopName: 'Bloor', duration: 15, timezone: 'America/Toronto',
        }));
        const started = Date.now();
        const files = buildExportFiles({ profile: { isAdmin: true, displayName: 'R' }, trips, prestoTransactions: [] }, { user: { uid: 'u1', email: 'r@example.com' } });
        const unpacked = readZip(buildZip(files));
        expect(Date.now() - started).toBeLessThan(5000);

        const json = JSON.parse(unpacked['transitstats-data.json']);
        expect(json.trips).toHaveLength(4000);
        expect(json.profile).toEqual({ displayName: 'R' });
        expect(json.account).toEqual({ userId: 'u1', email: 'r@example.com' });
        expect(unpacked['trips.csv'].trim().split('\r\n')).toHaveLength(4001);
    });
});
