import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const supplementsPath = path.join(projectRoot, 'js', 'stop-supplements.json');
const supplements = JSON.parse(fs.readFileSync(supplementsPath, 'utf8'));

assert.deepEqual(Object.keys(supplements).sort(), ['local', 'oldTrips']);

let totalStops = 0;
for (const [group, agencies] of Object.entries(supplements)) {
    assert.equal(typeof agencies, 'object', `${group} must be an object`);
    const agencyStopKeys = new Set();

    for (const [agency, stops] of Object.entries(agencies)) {
        assert.ok(agency.trim(), `${group} contains an empty agency name`);
        assert.ok(Array.isArray(stops), `${group}/${agency} must be an array`);

        for (const stop of stops) {
            assert.ok(stop.code === undefined || (typeof stop.code === 'string' && stop.code.trim()),
                `${group}/${agency} has an invalid code`);
            assert.equal(typeof stop.name, 'string', `${group}/${agency} has a non-string name`);
            assert.ok(stop.name.trim(), `${group}/${agency} has an empty name`);
            assert.equal(typeof stop.lat, 'number', `${group}/${agency}/${stop.code} has an invalid latitude`);
            assert.equal(typeof stop.lng, 'number', `${group}/${agency}/${stop.code} has an invalid longitude`);
            assert.ok(stop.lat >= -90 && stop.lat <= 90, `${group}/${agency}/${stop.code} latitude is out of range`);
            assert.ok(stop.lng >= -180 && stop.lng <= 180, `${group}/${agency}/${stop.code} longitude is out of range`);
            assert.ok(stop.aliases === undefined || Array.isArray(stop.aliases),
                `${group}/${agency}/${stop.code || stop.name} aliases must be an array`);
            assert.ok((stop.aliases || []).every(alias => typeof alias === 'string' && alias.trim()),
                `${group}/${agency}/${stop.code || stop.name} contains an invalid alias`);

            const identity = stop.code || `${stop.name}\u0000${stop.lat}\u0000${stop.lng}`;
            const key = `${agency}\u0000${identity}`;
            assert.ok(!agencyStopKeys.has(key), `${group} contains duplicate ${agency}/${identity}`);
            agencyStopKeys.add(key);
            totalStops += 1;
        }
    }
}

console.log(`Validated ${totalStops} normalized stop supplements.`);

// --- TTC codes must exist in Atlas and sit where Atlas says (PLA-566) ---
const ATLAS_TTC_META_URL = 'https://data.transitatlas.fyi/atlas/ttc-stops-meta.json';
const MAX_ATLAS_DISTANCE_M = 150;

// Known offenders still waiting on Ryan's call (PLA-159). Remove an entry once it is fixed.
const ATLAS_CHECK_ALLOWLIST = new Map([
    ['4913', 'Hamilton stop (Jane / Norwood) filed under TTC, awaiting Ryan'],
    ['2714', 'York/Hamilton stop (Main / Kenilworth) filed under TTC, awaiting Ryan'],
    ['1434', 'Lime Ridge Terminal (Hamilton) filed under TTC, awaiting Ryan'],
]);

function distanceMeters(lat1, lng1, lat2, lng2) {
    const rad = Math.PI / 180;
    const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
        + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
    return 6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

let atlasStops = null;
try {
    const res = await fetch(ATLAS_TTC_META_URL, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    atlasStops = (await res.json()).stops;
    if (!Array.isArray(atlasStops)) throw new Error('unexpected file shape');
} catch (err) {
    console.warn(`WARNING: skipped the Atlas TTC code check (could not fetch ${ATLAS_TTC_META_URL}: ${err.message})`);
}

if (atlasStops) {
    const byCode = new Map();
    for (const e of atlasStops) {
        if (!e.code) continue;
        const key = String(e.code).trim();
        if (!byCode.has(key)) byCode.set(key, []);
        byCode.get(key).push(e);
    }
    const offenders = [];
    // Supplements exist for stops Atlas does not list, so a code missing from Atlas is only reported:
    // nothing can be copied from an entry that is not there. The bug was a code that WAS there but far away.
    const missing = [];
    let checked = 0;
    for (const stop of supplements.local.TTC || []) {
        if (!stop.code) continue;
        checked += 1;
        const entries = byCode.get(stop.code.trim());
        if (!entries) {
            missing.push(stop.code);
            continue;
        }
        const nearest = Math.min(...entries.map(e => distanceMeters(stop.lat, stop.lng, e.lat, e.lon ?? e.lng)));
        if (!(nearest <= MAX_ATLAS_DISTANCE_M)) {
            offenders.push({ code: stop.code, why: `nearest Atlas entry is ${Math.round(nearest)} m away`, name: stop.name });
        }
    }
    const failing = offenders.filter(o => !ATLAS_CHECK_ALLOWLIST.has(o.code));
    const stale = [...ATLAS_CHECK_ALLOWLIST.keys()].filter(c => !offenders.some(o => o.code === c));
    assert.equal(failing.length, 0,
        `TTC supplement codes that do not match Atlas:\n${failing.map(o => `  ${o.code} (${o.name}): ${o.why}`).join('\n')}`);
    assert.equal(stale.length, 0, `Allowlist entries that now pass, remove them: ${stale.join(', ')}`);
    if (missing.length) console.log(`Note: ${missing.length} TTC codes are not in Atlas data (supplement-only): ${missing.join(', ')}`);
    console.log(`Checked ${checked} TTC codes against Atlas (${ATLAS_CHECK_ALLOWLIST.size} allowlisted).`);
}
