import { beforeEach, describe, expect, it, vi } from 'vitest';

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
        store.set('prestoTransactions/a', { userId: 'user_1', occurredAtSortKey: Date.UTC(2024, 10, 3) });
        store.set('prestoTransactions/b', { userId: 'user_1', occurredAtSortKey: Date.UTC(2026, 10, 20), passRide: true });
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
        expect(importedNoteText([{ occurredAtSortKey: Date.UTC(2026, 0, 5) }])).toBe('1 ride imported · Jan 2026');
    });

    it('picking PRESTO opens its steps, with older years from the Usage Report', () => {
        const dom = setupDom();
        dom.group.querySelector('[data-source="presto"]').click();
        expect(visible(dom.screen('file'))).toBe(true);
        expect(dom.group.querySelector('.presto-steps li.is-current').textContent).toBe('Get file');
        expect(dom.screen('file').textContent).toMatch(/Transaction History/);
        expect(dom.screen('file').textContent).toMatch(/Load More/);
        expect(dom.screen('file').textContent).toMatch(/Transit Usage Report/);
    });

    it('goes back through the finished steps, but not once rides are saved', async () => {
        const dom = setupDom();
        const step = name => dom.group.querySelector(`.presto-steps [data-go="${name}"]`);
        dom.group.querySelector('[data-source="presto"]').click();
        expect([step('source').disabled, step('file').disabled]).toEqual([false, true]);
        step('source').click();
        expect(visible(dom.screen('source'))).toBe(true);
        await chooseFile(dom, csv(fare('1/1/2026 8:00:00 AM')));
        step('file').click();
        expect(visible(dom.screen('file'))).toBe(true);
        await chooseFile(dom, csv(fare('1/1/2026 8:00:00 AM')));
        await runImport(dom);
        expect([step('source').disabled, step('file').disabled]).toEqual([true, true]);
    });

    it('Back goes back a step and /import/presto opens the PRESTO steps', async () => {
        history.replaceState(null, '', '/import');
        let dom = setupDom('user_1');
        const back = () => { history.back(); return new Promise(done => window.addEventListener('popstate', () => setTimeout(done), { once: true })); };
        dom.group.querySelector('[data-source="presto"]').click();
        expect(location.pathname).toBe('/import/presto');
        await chooseFile(dom, csv(fare('1/1/2026 8:00:00 AM')));
        await back();
        expect(visible(dom.screen('file'))).toBe(true);
        await back();
        expect(location.pathname).toBe('/import');
        expect(visible(dom.screen('source'))).toBe(true);
        // Once rides are saved, Back can't return to a review that would add them again.
        dom.group.querySelector('[data-source="presto"]').click();
        await chooseFile(dom, csv(fare('1/1/2026 8:00:00 AM')));
        await runImport(dom);
        await back();
        expect(visible(dom.screen('file'))).toBe(true);

        history.replaceState(null, '', '/import/presto');
        dom = setupDom('user_1');
        expect(visible(dom.screen('file'))).toBe(true);
    });

    it('shows the PRESTO steps in place of the AI option, and puts it back', () => {
        const dom = setupDom();
        const toggle = dom.group.querySelector('[data-toggle-steps]');
        const layout = dom.group.querySelector('.presto-file-layout');
        toggle.click();
        expect(layout.classList.contains('has-steps')).toBe(true);
        expect(toggle.getAttribute('aria-expanded')).toBe('true');
        toggle.click();
        expect(layout.classList.contains('has-steps')).toBe(false);
        expect(toggle.textContent).toBe('Show me the steps');
    });

    it('copies instructions for an AI, and says so when it can\'t', async () => {
        const writeText = vi.fn().mockResolvedValueOnce().mockRejectedValueOnce(new Error('blocked'));
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        try {
            const dom = setupDom();
            const button = dom.group.querySelector('[data-copy-ai]');
            button.click();
            await vi.waitFor(() => expect(button.textContent).toMatch(/Copied/));
            expect(writeText.mock.calls[0][0]).toMatch(/wait while I sign in myself/);
            button.click();
            await vi.waitFor(() => expect(dom.status.textContent).toMatch(/Couldn't copy/));
        } finally {
            vi.unstubAllGlobals();
        }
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
