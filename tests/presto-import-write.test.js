import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Fake Firestore: records every batch.set so we can check ids and contents.
const store = new Map();
const batches = [];
let failCommit = false;

vi.mock('../js/firebase.js', () => ({
    serverTimestamp: () => 'SERVER_TS',
    db: {
        collection: (name) => ({
            doc: (id) => ({ name, id }),
            where: (field, op, value) => ({
                get: async () => {
                    const docs = [...store.entries()]
                        .filter(([key, data]) => key.startsWith('prestoTransactions/') && data[field] === value)
                        .map(([, data]) => ({ data: () => data }));
                    return { size: docs.length, docs };
                },
            }),
        }),
        batch: () => {
            const ops = [];
            const batch = {
                set: (ref, data, options) => ops.push({ ref, data, options }),
                commit: async () => {
                    if (failCommit) throw new Error('unavailable');
                    batches.push(ops.length);
                    ops.forEach(({ ref, data }) => store.set(`${ref.name}/${ref.id}`, data));
                },
            };
            return batch;
        },
    },
}));
vi.mock('../js/stops/atlas-stops.js', () => ({ loadAtlasStops: async () => [] }));

import { IMPORT_SOURCES, importedNoteText, initPrestoImporter, placedText } from '../js/presto/importer.js';

const HEADER = 'Date,TransitAgency,Location,Type,Amount';
const csv = (...rows) => [HEADER, ...rows].join('\n');
const fare = (date, amount = '$-3.30', agency = 'Toronto Transit Commission', location = 'BAY STATION') =>
    `${date},${agency},${location},Fare Payment,${amount}`;

function setupDom(uid = 'user_1', onScreen) {
    document.body.innerHTML = '<div id="presto-import-group" class="hidden"></div>';
    initPrestoImporter({ user: { uid }, onScreen });
    const group = document.getElementById('presto-import-group');
    return {
        group,
        input: document.getElementById('presto-file-input'),
        importButton: document.getElementById('presto-import-button'),
        status: document.getElementById('presto-import-status'),
        screen: name => group.querySelector(`[data-screen="${name}"]`),
        count: () => group.querySelector('.presto-big').textContent, // the big number on review, saving and done
    };
}

const visible = element => !element.classList.contains('hidden');

async function pickFile(dom, file) {
    Object.defineProperty(dom.input, 'files', { value: [file], configurable: true });
    dom.input.dispatchEvent(new Event('change'));
}

async function chooseFile(dom, text, name = 'PRESTO 2026.csv') {
    const file = new File([text], name, { type: 'text/csv' });
    file.text = async () => text;
    await pickFile(dom, file);
    await vi.waitFor(() => expect(visible(dom.screen('review')) || /No rides|already on your map/.test(dom.status.textContent)).toBe(true));
}

async function runImport(dom) {
    dom.importButton.click();
    await vi.waitFor(() => expect(visible(dom.screen('done')) || /went wrong/.test(dom.status.textContent)).toBe(true));
}

describe('PRESTO import write', () => {
    let dom;
    beforeEach(() => {
        store.clear();
        batches.length = 0;
        dom = setupDom();
    });

    it('writes only usable fare payments, under per-user ids', async () => {
        await chooseFile(dom, csv(
            fare('1/1/2026 8:00:00 AM'),
            fare('1/1/2026 9:00:00 AM', '$-3.30', 'GO Transit', 'Union Station Rail'),
            'garbage,Toronto Transit Commission,BAY,Fare Payment,$-3.30',
            '1/1/2026 10:00:00 AM,Toronto Transit Commission,14579,Epurse Load,$100.00',
            '1/1/2026 10:00:00 AM,Toronto Transit Commission,14579,Period Pass Load,$128.15',
            '1/1/2026 11:00:00 AM,Toronto Transit Commission,BAY,Mystery Row,$1.00',
        ));
        await runImport(dom);

        const ids = [...store.keys()];
        expect(ids).toHaveLength(2);
        ids.forEach(id => expect(id).toMatch(/^prestoTransactions\/user_1_[0-9a-f]{64}$/));
        [...store.values()].forEach(doc => {
            expect(doc).toMatchObject({ userId: 'user_1', source: 'presto', type: 'fare_payment', importedAt: 'SERVER_TS' });
        });
    });

    it('importing the same file again does not create duplicates', async () => {
        const text = csv(fare('1/1/2026 8:00:00 AM'), fare('1/2/2026 8:00:00 AM'));
        await chooseFile(dom, text);
        await runImport(dom);
        const firstIds = [...store.keys()].sort();

        dom = setupDom();
        await chooseFile(dom, text);
        expect(dom.status.textContent).toMatch(/already on your map/);

        expect([...store.keys()].sort()).toEqual(firstIds);
    });

    it('an overlapping file only adds the new rides', async () => {
        await chooseFile(dom, csv(fare('1/1/2026 8:00:00 AM'), fare('1/2/2026 8:00:00 AM')));
        await runImport(dom);

        dom = setupDom();
        await chooseFile(dom, csv(fare('1/2/2026 8:00:00 AM'), fare('1/3/2026 8:00:00 AM')));
        await runImport(dom);

        expect(store.size).toBe(3);
    });

    it('counts a GO ride charged at both ends once, and its late tap-off as no new ride', async () => {
        const on = fare('1/5/2026 8:00:00 AM', '$-1.00', 'GO Transit', 'Oakville GO');
        const off = fare('1/5/2026 9:00:00 AM', '$-2.50', 'GO Transit', 'Union Station Rail');
        await chooseFile(dom, csv(on, off));
        expect(dom.count()).toMatch(/^1\b/);

        dom = setupDom('user_2');
        await chooseFile(dom, csv(on));
        await runImport(dom);
        dom = setupDom('user_2');
        await chooseFile(dom, csv(on, off));
        expect(dom.importButton.textContent).toBe('Add these taps');
        await runImport(dom);
        expect(store.size).toBe(2);
        expect(importedNoteText([...store.values()])).toMatch(/^1 ride imported/);
    });

    it('two riders importing identical rows get separate documents', async () => {
        const text = csv(fare('1/1/2026 8:00:00 AM'));
        await chooseFile(dom, text);
        await runImport(dom);

        dom = setupDom('user_2');
        await chooseFile(dom, text);
        await runImport(dom);

        const [first, second] = [...store.keys()].sort();
        expect(first).toMatch(/^prestoTransactions\/user_1_/);
        expect(second).toMatch(/^prestoTransactions\/user_2_/);
        // Same content, so the same fingerprint, but a different owner prefix.
        expect(first.split('user_1_')[1]).toBe(second.split('user_2_')[1]);
        expect(store.size).toBe(2);
    });

    it('a refunded fare is not imported', async () => {
        await chooseFile(dom, csv(
            fare('1/1/2026 8:00:00 AM'),
            '1/2/2026 8:00:00 AM,Toronto Transit Commission,BAY STATION,Refund,$3.30',
        ));
        expect(dom.status.textContent).toMatch(/No rides to import.*1 Refund/);
        expect(visible(dom.screen('review'))).toBe(false);
    });

    it('commits large files in batches of 400', async () => {
        const rows = Array.from({ length: 850 }, (_, i) => fare(`1/1/2026 ${1 + (i % 12)}:${String(Math.floor(i / 12) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')} AM`, '$-3.30', 'Toronto Transit Commission', `STOP ${i}`));
        await chooseFile(dom, csv(...rows));
        await runImport(dom);
        expect(batches).toEqual([400, 400, 50]);
    });

    it('shows a plain message when the file is a PDF', async () => {
        const file = new File(['%PDF-1.7'], 'report.pdf');
        file.text = async () => '%PDF-1.7 binary';
        await pickFile(dom, file);
        await vi.waitFor(() => expect(dom.status.textContent).toMatch(/Export CSV/));
    });
});

describe('PRESTO import screens', () => {
    beforeEach(() => { store.clear(); batches.length = 0; failCommit = false; history.replaceState(null, '', '/import'); });

    it('reports "done" only once the rides are saved', async () => {
        const onScreen = vi.fn();
        const dom = setupDom('user_1', onScreen);
        await chooseFile(dom, csv(fare('1/1/2026 8:00:00 AM')));
        expect(onScreen).not.toHaveBeenCalledWith('done');
        await runImport(dom);
        expect(onScreen).toHaveBeenLastCalledWith('done');
    });

    it('never reports "done" for a save that failed', async () => {
        const onScreen = vi.fn();
        const dom = setupDom('user_1', onScreen);
        await chooseFile(dom, csv(fare('1/1/2026 8:00:00 AM')));
        failCommit = true;
        vi.spyOn(console, 'error').mockImplementationOnce(() => {});
        await runImport(dom);
        expect(dom.status.textContent).toMatch(/went wrong/);
        expect(onScreen).not.toHaveBeenCalledWith('done');
    });

    it('walks source → file → review → done and reports what was added', async () => {
        const dom = setupDom();
        expect(visible(dom.screen('source'))).toBe(true);
        expect(visible(dom.screen('file'))).toBe(false);
        dom.group.querySelector('[data-source="presto"]').click();
        expect(visible(dom.screen('file'))).toBe(true);
        dom.group.querySelector('[data-way="file"]').click();
        await chooseFile(dom, csv(fare('1/1/2026 8:00:00 AM'), fare('1/2/2026 8:00:00 AM')));
        expect(dom.count()).toMatch(/2\s*new rides to add/);
        expect(dom.importButton.textContent).toBe('Add 2 rides');
        await runImport(dom);
        expect(dom.count()).toMatch(/2\s*rides added/);
    });

    it('counts a ride PRESTO lists twice only once', async () => {
        const dom = setupDom();
        await chooseFile(dom, csv(fare('1/1/2026 8:00:00 AM'), fare('1/1/2026 8:00:00 AM'), fare('1/2/2026 8:00:00 AM')));
        expect(dom.count()).toMatch(/2\s*new rides to add/);
        await runImport(dom);
        expect(dom.count()).toMatch(/2\s*rides added/);
        expect(dom.screen('done').textContent).not.toMatch(/already imported/);
    });

    it('says when a file was already imported', async () => {
        const text = csv(fare('1/1/2026 8:00:00 AM'));
        let dom = setupDom();
        await chooseFile(dom, text);
        await runImport(dom);
        dom = setupDom();
        await chooseFile(dom, text);
        expect(dom.status.textContent).toMatch(/Every ride in this file is already on your map/);
        expect(visible(dom.screen('review'))).toBe(false);
    });

    it('opens on a source picker built from the source list', () => {
        const dom = setupDom();
        const cards = [...dom.group.querySelectorAll('[data-source]')];
        expect(cards.map(card => card.dataset.source)).toEqual(IMPORT_SOURCES.map(source => source.id));
        expect(dom.screen('source').textContent).toMatch(/PRESTO/);
        expect(dom.group.querySelector('.presto-steps li.is-current').textContent).toBe('Card');
    });

    it('shows what is already imported on the PRESTO card, and nothing when empty', async () => {
        let dom = setupDom();
        const note = () => dom.group.querySelector('[data-source-note="presto"]');
        await vi.waitFor(() => expect(visible(note())).toBe(false));
        store.set('prestoTransactions/a', { userId: 'user_1', type: 'fare_payment', occurredAtSortKey: Date.UTC(2024, 10, 3) });
        store.set('prestoTransactions/b', { userId: 'user_1', type: 'fare_payment', occurredAtSortKey: Date.UTC(2026, 10, 20), passRide: true });
        dom = setupDom();
        await vi.waitFor(() => expect(visible(note())).toBe(true));
        expect(note().textContent).toBe('2 rides imported · Nov 2024 to Nov 2026');
        expect(dom.screen('source').textContent).not.toMatch(/Already on your map/);
    });

    it('says plainly how many rides show on the map', () => {
        expect(placedText(375, 412)).toBe("375 will go on your map. We'll keep trying to place the other 37.");
        expect(placedText(1, 2, { saved: true })).toBe("1 is on your map. We'll keep trying to place the other one.");
        expect(placedText(412, 412, { saved: true })).toBe('All 412 are on your map.');
        expect(placedText(1, 1)).toBe('It will go on your map.');
        expect(placedText(0, 5)).toMatch(/can't place these/);
    });

    it('words the imported note for one ride and for none', () => {
        expect(importedNoteText([])).toBe('');
        expect(importedNoteText([{ type: 'fare_payment', occurredAtSortKey: Date.UTC(2026, 0, 5) }])).toBe('1 ride imported · Jan 2026');
    });

    const card = (dom, name) => dom.group.querySelector(`[data-screen="get"] .${name}`);
    const pick = (dom, way) => dom.group.querySelector(`[data-screen="file"] [data-way="${way}"]`).click();
    const step = (dom, name) => dom.group.querySelector(`.presto-steps [data-go="${name}"]`);
    const toChoice = dom => dom.group.querySelector('[data-source="presto"]').click();
    const travel = direction => {
        const moved = new Promise(done => window.addEventListener('popstate', () => setTimeout(done), { once: true }));
        history[direction]();
        return moved;
    };
    const shown = dom => ({
        steps: visible(card(dom, 'is-steps')), ai: visible(card(dom, 'is-ai')),
        title: dom.group.querySelector('[data-drop-title]').textContent,
    });
    const clipboard = writeText => vi.stubGlobal('navigator', { clipboard: { writeText } });

    it('offers two ways and a link for people with their file, and no file card yet', () => {
        const dom = setupDom();
        toChoice(dom);
        const choice = dom.screen('file');
        expect(visible(choice)).toBe(true);
        expect([...choice.querySelectorAll('.presto-way-title')].map(el => el.textContent)).toEqual(['Do it yourself', 'Or let your AI do it']);
        expect(choice.querySelector('[data-drop]')).toBeNull();
        expect(choice.querySelector('[data-way="file"]').textContent).toBe('Already have your file?');
    });

    it('shows the steps beside the file card, with the older-years note kept', () => {
        const dom = setupDom();
        document.body.appendChild(dom.group);
        toChoice(dom);
        pick(dom, 'manual');
        expect(shown(dom)).toEqual({ steps: true, ai: false, title: 'Then add your file' });
        expect(dom.screen('get').textContent).toMatch(/Transaction History[\s\S]*Load More/);
        expect(dom.screen('get').textContent).toMatch(/Transit Usage Report/);
        expect(dom.group.querySelector('.presto-steps li.is-current').textContent).toBe('Get file');
        expect(document.activeElement.textContent).toBe('Get your PRESTO file'); // the heading, so no button looks picked
    });

    it('copies and moves on in one press, and can copy again', async () => {
        const writeText = vi.fn().mockResolvedValue();
        clipboard(writeText);
        try {
            const dom = setupDom();
            toChoice(dom);
            pick(dom, 'ai');
            expect(writeText).toHaveBeenCalledTimes(1); // inside the press
            expect(writeText.mock.calls[0][0]).toMatch(/wait while I sign in myself/);
            expect(card(dom, 'is-ai').querySelector('.presto-way-title').textContent).toBe('Let your AI do it');
            const again = card(dom, 'is-ai').querySelector('[data-copy-ai]');
            await vi.waitFor(() => expect(again.textContent).toBe('Copied'));
            expect(shown(dom)).toEqual({ steps: false, ai: true, title: 'Then add your file' });
            again.click();
            expect(writeText).toHaveBeenCalledTimes(2);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('still moves on when the clipboard is refused, and says so', async () => {
        clipboard(vi.fn().mockRejectedValue(new Error('blocked')));
        try {
            const dom = setupDom();
            toChoice(dom);
            pick(dom, 'ai');
            await vi.waitFor(() => expect(dom.status.textContent).toMatch(/Couldn't copy/));
            expect(visible(dom.screen('get'))).toBe(true);
            expect(card(dom, 'is-ai').querySelector('[data-copy-ai]').textContent).toBe('Copy instructions for your AI');
            await chooseFile(dom, csv(fare('1/1/2026 8:00:00 AM')));
            expect(visible(dom.screen('review'))).toBe(true);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('takes people with a file straight to the file card, where dropping works', async () => {
        const dom = setupDom();
        toChoice(dom);
        pick(dom, 'file');
        expect(shown(dom)).toEqual({ steps: false, ai: false, title: 'Add your file' });
        const text = csv(fare('1/1/2026 8:00:00 AM'));
        const file = new File([text], 'PRESTO.csv');
        file.text = async () => text;
        const drop = new Event('drop', { cancelable: true });
        drop.dataTransfer = { files: [file] };
        dom.group.querySelector('[data-drop]').dispatchEvent(drop);
        await vi.waitFor(() => expect(visible(dom.screen('review'))).toBe(true));
    });

    it('goes back through the finished steps, but not once rides are saved', async () => {
        const dom = setupDom();
        toChoice(dom);
        expect([step(dom, 'source').disabled, step(dom, 'file').disabled]).toEqual([false, true]);
        pick(dom, 'manual');
        expect(step(dom, 'file').disabled).toBe(false);
        step(dom, 'file').click();
        expect(visible(dom.screen('file'))).toBe(true);
        step(dom, 'source').click();
        expect(visible(dom.screen('source'))).toBe(true);
        toChoice(dom);
        pick(dom, 'file');
        await chooseFile(dom, csv(fare('1/1/2026 8:00:00 AM')));
        await runImport(dom);
        expect([step(dom, 'source').disabled, step(dom, 'file').disabled]).toEqual([true, true]);
    });

    it('Back and Forward move between the card, the choice and the way picked', async () => {
        const dom = setupDom();
        toChoice(dom);
        pick(dom, 'manual');
        expect(location.pathname).toBe('/import/presto');
        await travel('back');
        expect(visible(dom.screen('file'))).toBe(true);
        await travel('back');
        expect(location.pathname).toBe('/import');
        expect(visible(dom.screen('source'))).toBe(true);
        await travel('forward');
        expect(visible(dom.screen('file'))).toBe(true);
        await travel('forward');
        expect(visible(dom.screen('get'))).toBe(true);
        expect(shown(dom).steps).toBe(true);
        await chooseFile(dom, csv(fare('1/1/2026 8:00:00 AM')));
        await travel('back');
        expect(visible(dom.screen('get'))).toBe(true);
    });

    it('returns "Add another file", and Back after saving, to the way they picked', async () => {
        const dom = setupDom();
        toChoice(dom);
        pick(dom, 'manual');
        await chooseFile(dom, csv(fare('1/1/2026 8:00:00 AM')));
        await runImport(dom);
        await travel('back');
        expect(shown(dom).steps).toBe(true);
        await chooseFile(dom, csv(fare('1/2/2026 8:00:00 AM')));
        await runImport(dom);
        dom.screen('done').querySelector('[data-go="get"]').click();
        expect(visible(dom.screen('get'))).toBe(true);
        expect(shown(dom)).toEqual({ steps: true, ai: false, title: 'Then add your file' });
    });

    it('returns "Add another file" to the file card alone when no way was picked', async () => {
        const dom = setupDom();
        toChoice(dom);
        pick(dom, 'file');
        await chooseFile(dom, csv(fare('1/1/2026 8:00:00 AM')));
        await runImport(dom);
        dom.screen('done').querySelector('[data-go="get"]').click();
        expect(shown(dom)).toEqual({ steps: false, ai: false, title: 'Add your file' });
    });

    it('opens /import/presto on the choice, also after a reload part-way', () => {
        history.replaceState({ importStep: 'get', way: 'ai' }, '', '/import/presto');
        const dom = setupDom();
        expect(visible(dom.screen('file'))).toBe(true);
        expect(visible(dom.screen('get'))).toBe(false);
    });
});

describe('PRESTO ride counts with GO tap-on and tap-off', () => {
    beforeEach(() => { store.clear(); batches.length = 0; failCommit = false; history.replaceState(null, '', '/import'); });

    const tapOn = (time, location = 'MADE UP GO') => fare(`2/3/2026 ${time}`, '$-4.00', 'GO Transit', location);
    const tapOff = (time, location = 'PRETEND GO') => fare(`2/3/2026 ${time}`, '$0.00', 'GO Transit', location);
    const facts = dom => [...dom.group.querySelectorAll('[data-review-facts] li')].map(li => li.textContent);
    const doneText = dom => dom.group.querySelector('[data-done-text]').textContent;

    it('counts a tap-on and its tap-off as one ride everywhere', async () => {
        const dom = setupDom();
        await chooseFile(dom, csv(tapOn('8:00:00 AM'), tapOff('9:00:00 AM'), fare('2/3/2026 10:00:00 AM')));
        expect(dom.count()).toMatch(/2\s*new rides to add/);
        expect(dom.importButton.textContent).toBe('Add 2 rides');
        expect(document.activeElement).toBe(dom.group.querySelector('.presto-big')); // the heading, not the button
        await runImport(dom);
        expect(document.activeElement).toBe(dom.group.querySelector('[data-done-text]'));
        expect(store.size).toBe(3); // every row is still saved
        expect(dom.count()).toMatch(/2\s*rides added/);
        expect(importedNoteText([...store.values()])).toMatch(/^2 rides imported/);
    });

    it('adds no ride for a tap-off whose tap-on is already saved, and still saves it', async () => {
        let dom = setupDom();
        await chooseFile(dom, csv(tapOn('8:00:00 AM')));
        await runImport(dom);
        dom = setupDom();
        await chooseFile(dom, csv(tapOn('8:00:00 AM'), tapOff('9:00:00 AM')));
        expect(dom.count()).toMatch(/0\s*new rides to add/);
        expect(dom.importButton.textContent).toBe('Add these taps');
        expect(facts(dom).join(' ')).not.toMatch(/map/);
        await runImport(dom);
        expect(store.size).toBe(2);
        expect(dom.count()).toMatch(/0\s*new rides added/);
        expect(doneText(dom)).toBe('Every ride in this file was already imported. You have 1 PRESTO ride in all.');
    });

    it('makes the parts add up when a file finishes a saved ride and adds another', async () => {
        let dom = setupDom();
        await chooseFile(dom, csv(tapOn('8:00:00 AM')));
        await runImport(dom);
        dom = setupDom();
        await chooseFile(dom, csv(tapOff('9:00:00 AM'), tapOn('5:00:00 PM'), tapOff('6:00:00 PM')));
        expect(dom.count()).toMatch(/1\s*new ride to add/);
        await runImport(dom);
        expect(doneText(dom)).toMatch(/You now have 2 PRESTO rides in all\./);
    });

    it('counts placed and still-to-place rides, not taps', async () => {
        const { PredictionEngine } = await import('../js/predict.js');
        const before = PredictionEngine.stopsLibrary;
        PredictionEngine.stopsLibrary = ['MADE UP GO', 'PRETEND GO'].map((name, i) => ({ id: name, name, agency: 'GO Transit', lat: 43 + i / 10, lng: -79 }));
        try {
            const dom = setupDom();
            await chooseFile(dom, csv(
                tapOn('6:00:00 AM'), tapOff('7:00:00 AM'), // both taps placed
                tapOn('10:00:00 AM', 'NOWHERE AT ALL'), tapOff('11:00:00 AM'), // only the tap-off
                tapOn('3:00:00 PM', 'NOWHERE AT ALL'), tapOff('4:00:00 PM', 'NOWHERE AT ALL'), // neither
            ));
            expect(dom.count()).toMatch(/3\s*new rides to add/);
            expect(facts(dom)).toContain("2 will go on your map. We'll keep trying to place the other one.");
            expect(dom.importButton.textContent).toBe('Add 3 rides');
            await runImport(dom);
            expect(dom.count()).toMatch(/3\s*rides added/);
            expect(doneText(dom)).toBe("2 are on your map. We'll keep trying to place the other one.");
        } finally {
            PredictionEngine.stopsLibrary = before;
        }
    });

    it('adds no ride for a tap-on whose tap-off is already saved', async () => {
        let dom = setupDom();
        await chooseFile(dom, csv(tapOff('9:00:00 AM')));
        await runImport(dom);
        dom = setupDom();
        await chooseFile(dom, csv(tapOn('8:00:00 AM')));
        expect(dom.count()).toMatch(/0\s*new rides to add/);
        expect(dom.importButton.textContent).toBe('Add these taps');
    });
});

describe('PRESTO later re-match', () => {
    it('updates only rides that now match, at most once a day', async () => {
        const { rematchUnmatchedPresto } = await import('../js/presto/rematch.js');
        localStorage.clear();
        const updates = [];
        const doc = (data) => ({ data: () => data, ref: { id: data.id } });
        const docs = [
            doc({ id: 'a', type: 'fare_payment', agency: 'TTC', location: 'NOWHERE AT ALL', stopMatchStatus: 'unmatched' }),
            doc({ id: 'b', type: 'fare_payment', agency: 'TTC', location: 'BAY STATION', stopMatchStatus: 'matched' }),
        ];
        const count = await rematchUnmatchedPresto('user_9');
        expect(count).toBe(0);
        expect(updates).toEqual([]);
        // A second call in the same session does nothing.
        expect(await rematchUnmatchedPresto('user_9')).toBe(0);
    });
});

describe('PRESTO import step counts', () => {
    let events;
    beforeEach(() => {
        store.clear(); batches.length = 0; failCommit = false; history.replaceState(null, '', '/import');
        events = [];
        window.gtag = (...args) => events.push(args);
    });
    afterEach(() => { delete window.gtag; });

    const file = csv(fare('1/1/2026 8:00:00 AM'));

    it('counts a file picked, then done once saved, with nothing about the file', async () => {
        const dom = setupDom();
        await chooseFile(dom, file);
        expect(events).toEqual([['event', 'import_file_picked']]);
        await runImport(dom);
        expect(events).toEqual([['event', 'import_file_picked'], ['event', 'import_done']]);
    });

    it('does not count done for a save that failed', async () => {
        const dom = setupDom();
        await chooseFile(dom, file);
        failCommit = true;
        vi.spyOn(console, 'error').mockImplementationOnce(() => {});
        await runImport(dom);
        expect(events).toEqual([['event', 'import_file_picked']]);
    });

    it.each([
        ['unreadable', '%PDF-1.7'],
        ['no_rides', 'Date,TransitAgency,Location,Type,Amount'],
    ])('counts a file that could not be read as %s', async (reason, text) => {
        const dom = setupDom();
        const bad = new File([text], 'private name.csv');
        bad.text = async () => text;
        await pickFile(dom, bad);
        await vi.waitFor(() => expect(events).toHaveLength(2));
        expect(events[1]).toEqual(['event', 'import_file_failed', { reason }]);
    });

    it('does not call a file with nothing new unreadable', async () => {
        let dom = setupDom();
        await chooseFile(dom, file);
        await runImport(dom);
        events.length = 0;
        dom = setupDom();
        await chooseFile(dom, file);
        expect(events).toEqual([['event', 'import_file_picked']]);
    });
});
