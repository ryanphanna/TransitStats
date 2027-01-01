// The import page driven only through its screens: motion, Back/Forward, the preview map, and the
// order of reads and writes. Everything it talks to is faked, and each call lands in one log.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
    log: [], rows: new Map(), stops: [], points: [], writes: [],
    failRead: null, failCommit: null, failStops: false, holdCommit: null, onRead: null, reads: 0, commits: 0,
}));

vi.mock('../js/firebase.js', () => ({
    serverTimestamp: () => 'SERVER_TS',
    db: {
        collection: name => ({
            doc: id => ({ name, id }),
            where: (field, op, value) => ({
                get: async () => {
                    fake.log.push(`read ${name} ${field} ${op} ${value}`);
                    fake.reads += 1;
                    fake.onRead?.(fake.reads);
                    if (fake.failRead === fake.reads) throw new Error('unavailable');
                    const docs = [...fake.rows.values()].filter(row => row[field] === value).map(row => ({ data: () => row }));
                    return { size: docs.length, docs };
                },
            }),
        }),
        batch: () => {
            const ops = [];
            return {
                set: (ref, data, options) => ops.push({ ref, data, options }),
                commit: async () => {
                    fake.commits += 1;
                    fake.log.push(`commit ${ops.length}`);
                    if (fake.holdCommit) await fake.holdCommit;
                    if (fake.failCommit === fake.commits) throw new Error('unavailable');
                    fake.writes.push(...ops);
                    ops.forEach(({ ref, data }) => fake.rows.set(ref.id, data));
                },
            };
        },
    },
}));
vi.mock('../js/map/my-map.js', () => ({ markMyMapChanged: uid => fake.log.push(`mark ${uid}`) }));
vi.mock('../js/presto/rematch.js', () => ({
    loadPrestoStops: async records => {
        fake.log.push(`stops ${records.length}`);
        if (fake.failStops) throw new Error('offline');
        return fake.stops;
    },
}));
vi.mock('../js/map/map-engine.js', () => ({ MapEngine: { get points() { return fake.points; } } }));

import { initPrestoImporter } from '../js/presto/importer.js';

const HEADER = 'Date,TransitAgency,Location,Type,Amount';
const csv = (...rows) => [HEADER, ...rows].join('\n');
const fare = (date, location = 'BAY STATION', amount = '$-3.30', agency = 'Toronto Transit Commission') =>
    `${date},${agency},${location},Fare Payment,${amount}`;
const stop = (name, lat, lng = -79.4) => ({ id: name, name, agency: 'TTC', lat, lng });
const many = count => Array.from({ length: count }, (_, i) =>
    fare(`1/${1 + Math.floor(i / 60)}/2026 8:${String(i % 60).padStart(2, '0')}:00 AM`));
const MINE = 'read prestoTransactions userId == user_1';

const visible = element => !element.classList.contains('hidden');
// Waits on real work (hashing, imports) without touching the faked timers.
async function until(check) {
    for (let tries = 0; tries < 2000; tries += 1) {
        if (check()) return;
        await new Promise(resolve => { setImmediate(resolve); });
    }
    throw new Error(`Never happened: ${check}`);
}
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise(resolve => { setImmediate(resolve); }); };

function open({ page = false, onScreen } = {}) {
    document.body.innerHTML = `<div class="${page ? 'import-page' : ''}"><div id="presto-import-group" class="hidden"></div></div>`;
    initPrestoImporter({ user: { uid: 'user_1' }, onScreen });
    const group = document.getElementById('presto-import-group');
    const $ = selector => group.querySelector(selector);
    return {
        $, group,
        page: group.closest('.import-page'),
        input: $('#presto-file-input'),
        button: $('#presto-import-button'),
        status: $('#presto-import-status'),
        map: $('[data-review-map]'),
        on: name => visible($(`[data-screen="${name}"]`)),
        count: () => $('.presto-big').textContent,
        done: () => $('[data-done-text]').textContent,
        saving: () => $('[data-saving-text]').textContent,
        facts: () => [...group.querySelectorAll('[data-review-facts] li')].map(li => li.textContent),
    };
}

function pick(dom, ...texts) {
    const files = texts.map((text, i) => Object.assign(new File([text], `rides ${i + 1}.csv`), { text: async () => text }));
    Object.defineProperty(dom.input, 'files', { value: files, configurable: true });
    dom.input.dispatchEvent(new Event('change'));
}
async function review(dom, ...texts) {
    pick(dom, ...texts);
    await until(() => dom.on('review'));
}
const pop = (state, extra = {}) => window.dispatchEvent(Object.assign(new PopStateEvent('popstate', { state }), extra));
const clear = () => {
    Object.assign(fake, {
        log: [], rows: new Map(), stops: [], points: [], writes: [],
        failRead: null, failCommit: null, failStops: false, holdCommit: null, onRead: null, reads: 0, commits: 0,
    });
};
const resetCounts = () => Object.assign(fake, { log: [], reads: 0, commits: 0 });

beforeEach(() => {
    clear();
    window.history.replaceState(null, '', '/import');
    window.gtag = (kind, name, params) => fake.log.push(`track ${name}${params ? ` ${JSON.stringify(params)}` : ''}`);
});
afterEach(() => {
    delete window.gtag;
    delete window.L;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('saving an import', () => {
    it('reads, saves and counts in this order', async () => {
        fake.stops = [stop('Bay Station', 43.67)];
        const dom = open();
        resetCounts();
        await review(dom, csv(...many(801)));
        expect(fake.log).toEqual(['track import_file_picked', MINE, 'stops 801']);
        resetCounts();
        dom.button.click();
        expect(dom.button.disabled).toBe(true);
        dom.button.click(); // a second press does nothing
        await until(() => dom.on('done'));
        expect(fake.log).toEqual([
            'stops 801', MINE,
            'commit 400', 'mark user_1', 'commit 400', 'mark user_1', 'commit 1', 'mark user_1',
            'track import_done', MINE,
        ]);
        expect(dom.button.disabled).toBe(false);
        expect(dom.count()).toBe('801 rides added');
        expect(dom.done()).toBe('All 801 are on your map.');
    });

    it('writes the same id and row as always', async () => {
        fake.stops = [stop('Bay Station', 43.67)];
        const dom = open();
        await review(dom, csv(fare('1/5/2026 8:00:00 AM')));
        dom.button.click();
        await until(() => dom.on('done'));
        expect(fake.writes).toHaveLength(1);
        const [{ ref, data, options }] = fake.writes;
        // Saved rows are found again by this fingerprint, so it must never change.
        expect(data.fingerprint).toBe('05fbfb674c5b37efff35c71f37be1aedb6c54fe2943d1374d4fb35903faf0182');
        expect(ref).toEqual({ name: 'prestoTransactions', id: `user_1_${data.fingerprint}` });
        expect(options).toEqual({ merge: true });
        expect(data).toEqual({
            source: 'presto', sourceFileName: 'rides 1.csv', sourceRowNumber: 2,
            occurredAtLocal: '1/5/2026 8:00:00 AM', occurredAtSortKey: Date.UTC(2026, 0, 5, 8),
            agency: 'TTC', agencySource: 'Toronto Transit Commission', type: 'fare_payment', amountCents: -330,
            location: 'BAY STATION', locationLabel: 'BAY STATION', locationAliasApplied: false,
            stopMatchStatus: 'matched',
            matchedStop: { id: 'Bay Station', name: 'Bay Station', code: null, location: { lat: 43.67, lng: -79.4 } },
            raw: { Date: '1/5/2026 8:00:00 AM', TransitAgency: 'Toronto Transit Commission', Location: 'BAY STATION', Type: 'Fare Payment', Amount: '$-3.30' },
            fingerprint: data.fingerprint, userId: 'user_1', importedAt: 'SERVER_TS',
        });
    });

    it('says how far along it is', async () => {
        const dom = open();
        await review(dom, csv(...many(850)));
        const seen = [];
        const progress = dom.$('.presto-progress');
        let release;
        const hold = () => { fake.holdCommit = new Promise(resolve => { release = resolve; }); };
        hold();
        dom.button.click();
        expect(dom.saving()).toBe('Matching rides to stops…');
        for (let batch = 1; batch <= 3; batch += 1) {
            await until(() => fake.commits === batch);
            seen.push([dom.saving(), progress.getAttribute('value')]);
            const go = release;
            hold();
            go();
        }
        await until(() => dom.on('done'));
        expect(seen).toEqual([
            ['Saving your rides…', null],
            ['Saved 400 of 850', String(400 / 850)],
            ['Saved 800 of 850', String(800 / 850)],
        ]);
        expect(progress.getAttribute('value')).toBe('1');
    });

    it('keeps the rides after a batch fails, so they can be tried again', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const dom = open();
        await review(dom, csv(...many(450)));
        resetCounts();
        fake.failCommit = 2;
        dom.button.click();
        await until(() => /went wrong/.test(dom.status.textContent));
        expect(fake.log).toEqual(['stops 450', MINE, 'commit 400', 'mark user_1', 'commit 50']);
        expect(dom.status.textContent).toBe("Something went wrong partway through. It's safe to try again: rides already saved won't be added twice.");
        expect(visible(dom.status)).toBe(true);
        expect(dom.on('review')).toBe(true);
        expect(dom.count()).toBe('450 new rides to add');
        await until(() => !dom.button.disabled);
        dom.button.click();
        await until(() => dom.on('done'));
        expect(fake.rows.size).toBe(450);
        expect(dom.count()).toBe('50 rides added');
        expect(dom.done()).toBe("We can't place these on the map yet, but we'll keep trying. 400 rides were already imported. You now have 450 PRESTO rides in all.");
    });

    it('has counted the import as done even if the last read fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const dom = open();
        await review(dom, csv(fare('1/5/2026 8:00:00 AM')));
        resetCounts();
        fake.failRead = 2;
        dom.button.click();
        await until(() => /went wrong/.test(dom.status.textContent));
        expect(fake.log).toEqual(['stops 1', MINE, 'commit 1', 'mark user_1', 'track import_done', MINE]);
        expect(dom.on('review')).toBe(true);
    });

    it('still saves when the stops cannot be loaded', async () => {
        fake.failStops = true;
        const dom = open();
        await review(dom, csv(fare('1/5/2026 8:00:00 AM')));
        expect(dom.facts()).toEqual(['Jan 2026']);
        dom.button.click();
        await until(() => dom.on('done'));
        expect(dom.done()).toBe("We'll place them on your map soon.");
        expect(fake.writes[0].data.stopMatchStatus).toBe('pending');
        expect(fake.writes[0].data).not.toHaveProperty('matchedStop');
    });

    it('owns up to rides another tab saved after the review', async () => {
        fake.stops = [stop('Bay Station', 43.67)];
        const dom = open();
        const [first, ...rest] = many(4);
        await review(dom, csv(first));
        dom.button.click();
        await until(() => dom.on('done'));
        const other = [...fake.rows.entries()];
        fake.rows.clear();
        await review(dom, csv(first, ...rest));
        other.forEach(([id, row]) => fake.rows.set(id, row));
        dom.button.click();
        await until(() => dom.on('done'));
        expect(dom.count()).toBe('3 rides added');
        expect(dom.done()).toBe('All 3 are on your map. 1 ride was already imported. You now have 4 PRESTO rides in all.');
    });
});

describe('reviewing files', () => {
    it('names one file, counts several, and reads them together', async () => {
        const dom = open();
        pick(dom, csv(fare('1/5/2026 8:00:00 AM')));
        expect(dom.status.textContent).toBe('Reading rides 1.csv…');
        expect(dom.status.className).toBe('presto-import-status info');
        await until(() => dom.on('review'));
        pick(dom, csv(fare('1/5/2026 8:00:00 AM')), csv(fare('3/5/2026 8:00:00 AM')));
        expect(dom.status.textContent).toBe('Reading 2 files…');
        await until(() => dom.count() === '2 new rides to add');
        expect(dom.facts()).toEqual(['Jan 2026 to Mar 2026', "We can't place these on the map yet, but we'll keep trying."]);
    });

    it('stops if the saved rides cannot be read, and does not call the file unreadable', async () => {
        const dom = open();
        resetCounts();
        fake.failRead = 1;
        dom.input.value = '';
        pick(dom, csv(fare('1/5/2026 8:00:00 AM')));
        await until(() => /Couldn't check/.test(dom.status.textContent));
        expect(dom.status.textContent).toBe("Couldn't check which rides are already on your map. Try again in a moment.");
        expect(dom.status.className.trim()).toBe('presto-import-status');
        expect(dom.on('review')).toBe(false);
        expect(fake.log).toEqual(['track import_file_picked', MINE]);
        pop({ importStep: 'review' }); // no rides to review
        expect(dom.on('get')).toBe(true);
    });

    it('lists what it skipped when a file has no rides', async () => {
        const dom = open();
        pick(dom, csv('1/5/2026 8:00:00 AM,Toronto Transit Commission,BAY,Refund,$1.00', '1/5/2026 8:00:00 AM,Toronto Transit Commission,BAY,Autoload,$20.00'));
        await until(() => /No rides/.test(dom.status.textContent));
        expect(dom.status.textContent).toBe("No rides to import in this file (it has 1 Refund, 1 Autoload). Check it's the right export.");
        expect(fake.log).toContain('track import_file_failed {"reason":"no_rides"}');
    });
});

describe('moving between screens', () => {
    const still = matches => vi.stubGlobal('matchMedia', vi.fn(() => ({ matches })));
    beforeEach(() => {
        still(false);
        vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    it('clears the old cards for 130 ms, then shows the last screen asked for', async () => {
        const onScreen = vi.fn();
        const dom = open({ page: true, onScreen });
        expect(dom.on('source')).toBe(true); // the first screen does not wait
        expect(onScreen.mock.calls).toEqual([['source']]);
        dom.$('[data-source]').click();
        expect(dom.page.classList.contains('is-clearing')).toBe(true);
        dom.$('[data-way="manual"]').click(); // meanwhile
        await vi.advanceTimersByTimeAsync(129);
        expect(dom.on('source')).toBe(true);
        expect(window.scrollTo).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(dom.page.classList.contains('is-clearing')).toBe(false);
        expect(dom.on('get')).toBe(true);
        expect(dom.on('file')).toBe(false);
        expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
        expect(onScreen.mock.calls.map(([name]) => name)).toEqual(['source', 'get', 'get']);
        expect(document.activeElement.textContent).toBe('Get your PRESTO file');
    });

    it('does not wait for people who asked for less motion, or whose browser slid the page', () => {
        const dom = open({ page: true });
        pop({ importStep: 'file' }, { hasUAVisualTransition: true });
        expect(dom.on('file')).toBe(true);
        still(true);
        dom.$('[data-way="manual"]').click();
        expect(dom.on('get')).toBe(true);
        expect(window.scrollTo).not.toHaveBeenCalled();
    });

    it('adds a history entry for a new step and replaces it otherwise', async () => {
        const push = vi.spyOn(window.history, 'pushState');
        const replace = vi.spyOn(window.history, 'replaceState');
        const dom = open();
        dom.$('[data-source]').click();
        dom.$('[data-way="manual"]').click();
        await review(dom, csv(fare('1/5/2026 8:00:00 AM')));
        dom.button.click();
        await until(() => dom.on('done'));
        expect(replace.mock.calls).toEqual([
            [null, '', '/import'], [{ importStep: 'source' }, '', '/import'], [{ importStep: 'done' }, '', '/import/presto'],
        ]);
        expect(push.mock.calls).toEqual([
            [{ importStep: 'file' }, '', '/import/presto'],
            [{ importStep: 'get', way: 'manual' }, '', '/import/presto'],
            [{ importStep: 'review' }, '', '/import/presto'],
        ]);
    });

    it('ignores Back while rides are saving, and never goes back to done', async () => {
        const dom = open();
        await review(dom, csv(fare('1/5/2026 8:00:00 AM')));
        let release;
        fake.holdCommit = new Promise(resolve => { release = resolve; });
        dom.button.click();
        pop({ importStep: 'file' });
        expect(dom.on('saving')).toBe(true);
        expect([...dom.group.querySelectorAll('.presto-steps button')].every(button => button.disabled)).toBe(true);
        release();
        await until(() => dom.on('done'));
        pop({ importStep: 'file' });
        pop({ importStep: 'done' });
        expect(dom.on('get')).toBe(true);
    });

    it('comes forward to a review that still has its rides', async () => {
        const dom = open();
        await review(dom, csv(fare('1/5/2026 8:00:00 AM')));
        pop({ importStep: 'get', way: 'manual' });
        expect(dom.on('get')).toBe(true);
        pop({ importStep: 'review' });
        expect(dom.on('review')).toBe(true);
        expect(document.activeElement).toBe(dom.$('.presto-big'));
    });

    it('opening it again leaves one Back listener', () => {
        const first = vi.fn();
        open({ onScreen: first });
        const dom = open();
        first.mockClear();
        pop({ importStep: 'file' });
        expect(dom.on('file')).toBe(true);
        expect(first).not.toHaveBeenCalled();
    });

    it('says Copied for three seconds, and nothing if they have left meanwhile', async () => {
        let copied;
        vi.stubGlobal('navigator', { clipboard: { writeText: () => new Promise((resolve, reject) => { copied = { resolve, reject }; }) } });
        const dom = open();
        dom.$('[data-source]').click();
        dom.$('[data-way="ai"]').click();
        const button = dom.$('[data-copy-ai]');
        copied.resolve();
        await settle();
        expect(button.textContent).toBe('Copied');
        vi.advanceTimersByTime(2999);
        expect(button.textContent).toBe('Copied');
        vi.advanceTimersByTime(1);
        expect(button.textContent).toBe('Copy instructions for your AI');

        for (const leave of [() => pop({ importStep: 'file' }), () => pop({ importStep: 'get', way: 'manual' })]) {
            pop({ importStep: 'file' });
            dom.$('[data-way="ai"]').click();
            leave();
            copied.reject(new Error('blocked'));
            await settle();
            expect(visible(dom.status)).toBe(false);
        }
    });
});

describe('the preview map', () => {
    let map;
    let markers;
    beforeEach(() => {
        markers = [];
        map = { attributionControl: { setPrefix: vi.fn() }, fitBounds: vi.fn(), remove: vi.fn() };
        const marker = { bindTooltip(text) { markers.at(-1).push(text); return this; }, addTo() { return this; } };
        window.L = {
            map: vi.fn(() => map),
            tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
            circleMarker: vi.fn((at, style) => { markers.push([at, style]); return marker; }),
        };
        fake.stops = [stop('Bay Station', 43.67), stop('College Station', 43.66), stop('Museum Station', 43.65)];
    });
    const rides = csv(fare('1/5/2026 8:00:00 AM'), fare('1/5/2026 9:00:00 AM'), fare('1/5/2026 10:00:00 AM', 'COLLEGE STATION'), fare('1/5/2026 11:00:00 AM', 'MUSEUM STATION'));

    it('draws each stop once, with the new ones in colour', async () => {
        fake.points = [{ lat: 43.67, lng: -79.4 }];
        fake.rows.set('x', { userId: 'user_1', type: 'fare_payment', occurredAtSortKey: 1, matchedStop: { location: { lat: 43.66, lng: -79.4 } } });
        const dom = open();
        await review(dom, rides);
        await until(() => map.fitBounds.mock.calls.length);
        expect(visible(dom.map)).toBe(true);
        expect(markers.map(([at, style, name]) => [at[0], style.radius, style.fillOpacity, style.fillColor, name])).toEqual([
            [43.67, 3.5, 0.5, '#888', 'Bay Station'],
            [43.66, 3.5, 0.5, '#888', 'College Station'],
            [43.65, 5, 0.95, '#16a34a', 'Museum Station'],
        ]);
        expect(window.L.map).toHaveBeenCalledWith(dom.map, { zoomControl: false, scrollWheelZoom: false });
        expect(map.fitBounds).toHaveBeenCalledWith([[43.67, -79.4], [43.66, -79.4], [43.65, -79.4]], { padding: [16, 16], maxZoom: 14 });
        expect(dom.facts().at(-1)).toBe('1 new stop on your map, shown in colour');
        expect(map.remove).not.toHaveBeenCalled();
        pop({ importStep: 'get' });
        expect(map.remove).toHaveBeenCalledTimes(1);
    });

    it('does not point out new stops on a first import, when they all are', async () => {
        const dom = open();
        await review(dom, rides);
        await until(() => map.fitBounds.mock.calls.length);
        expect(markers.every(([, style]) => style.radius === 5)).toBe(true);
        expect(dom.facts()).toEqual(['Jan 2026', 'All 4 will go on your map.']);
    });

    it('is left out without Leaflet or without a placed stop', async () => {
        fake.stops = [];
        let dom = open();
        await review(dom, rides);
        await settle();
        expect(visible(dom.map)).toBe(false);
        expect(window.L.map).not.toHaveBeenCalled();
        delete window.L;
        fake.stops = [stop('Bay Station', 43.67)];
        dom = open();
        await review(dom, rides);
        await settle();
        expect(visible(dom.map)).toBe(false);
    });

    it('is hidden if it fails, and the import carries on', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        map.fitBounds.mockImplementation(() => { throw new Error('no size'); });
        const dom = open();
        await review(dom, rides);
        await until(() => warn.mock.calls.length);
        expect(visible(dom.map)).toBe(false);
        expect(map.remove).toHaveBeenCalledTimes(1);
        dom.button.click();
        await until(() => dom.on('done'));
        expect(fake.rows.size).toBe(4);
    });

    it('waits 520 ms on /import for the cards to arrive, and is skipped if they go back first', async () => {
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const dom = open({ page: true });
        await review(dom, rides);
        await settle();
        expect(visible(dom.map)).toBe(true); // its place is held
        await vi.advanceTimersByTimeAsync(519);
        await settle();
        expect(window.L.map).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        await until(() => map.fitBounds.mock.calls.length);

        window.L.map.mockClear();
        await review(open({ page: true }), rides);
        await settle();
        pop({ importStep: 'get' });
        await vi.advanceTimersByTimeAsync(520);
        await settle();
        expect(window.L.map).not.toHaveBeenCalled();
    });
});
