import { db, serverTimestamp } from '../firebase.js';
import { prestoMatchFields } from './stop-matcher.js';
import { Utils } from '../utils.js';
import { markMyMapChanged } from '../map/my-map.js';
import { loadPrestoStops } from './rematch.js';
import { buildPrestoTrips } from '../shared/presto-trips.js';
import {
    assertDatesReadable, classifyType, fingerprint, isRecordUsable, markRefundedFares, money, parseAmountCents, parseCsv, parseDate,
    summarize, toRecord, withoutCrossExportDuplicates,
} from './parse.js';

function show(element, visible) {
    element?.classList.toggle('hidden', !visible);
}

function status(element, message, type = '') {
    if (!element) return;
    element.textContent = message;
    element.className = `presto-import-status ${type}`;
    show(element, true);
    // On a phone a problem can land below the screen.
    if (!type) element.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
}

// The import flow is a few screens, one per phase: pick a source, get the
// file, review it, save, done. The /import
// page supplies an empty #presto-import-group and this fills it.
const PRESTO_URL = 'https://www.prestocard.ca/en/sign-in';
const HOWTO_STEPS = [
    'Sign in to PRESTO and open <strong>Transaction History</strong>',
    'Pick the card you ride with most',
    'Click <strong>Filter</strong>, then <strong>Custom Date Range</strong>. Go back two years and click <strong>Apply</strong>',
    'Click <strong>Load More</strong> until the button is gone',
    'Click <strong>Export CSV</strong>',
];

// The same steps for an AI that can use the rider's browser. It assumes nothing
// is open yet, and the rider signs in and uploads the file themselves.
export const AI_INSTRUCTIONS = `Help me download my PRESTO card rides as a CSV file, using my browser.

1. Open https://www.prestocard.ca/en/sign-in and wait while I sign in myself. Don't ask for my password.
2. Open Transaction History (in the menu, under Reports).
3. My cards are at the top, including any credit or debit card I tap with. If there's more than one, ask me which one I ride with most and use only that one.
4. Click Filter and choose Custom Date Range. Set From to two years ago today and To to today, then click Apply. The dates are MM/DD/YYYY; type only the numbers, because the slashes fill themselves in.
5. Scroll to the bottom and click Load More until that button is gone. PRESTO only exports the rides showing on the page.
6. Click Export CSV. If my browser asks where to save the file, let me do that.
7. Tell me when it's done. I'll add the file at https://transitstats.fyi/import, and I can add my other cards later.

Don't buy anything, load money or change anything on my PRESTO account.`;

// Where rides can be imported from: one card each on the first screen.
// Adding a source is one entry here (status 'live' can be picked; anything
// else shows as "Coming soon") plus its own get-file screen.
export const IMPORT_SOURCES = [
    { id: 'presto', name: 'PRESTO', description: 'The transit card for Toronto, Hamilton, Ottawa and nearby.', status: 'live' },
];

const STEP_LABELS = ['Card', 'Get file', 'Review', 'Done'];
// Finished steps are buttons that go back to these screens.
const STEP_SCREENS = ['source', 'file'];
const OUTCOME_SCREENS = ['review', 'saving', 'done'];
// "file" is the choice of how to get the file; "get" is that way's cards, with where to add it.
const STEP_FOR_SCREEN = { source: 0, file: 1, get: 1, review: 2, saving: 2, done: 3 };
const COPY_LABEL = 'Copy instructions for your AI';

function monthLabel(sortKey) {
    if (!Number.isFinite(sortKey)) return null;
    return new Date(sortKey).toLocaleDateString('en-CA', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function rangeLabel(records) {
    const keys = records.map(record => record.occurredAtSortKey).filter(Number.isFinite);
    if (!keys.length) return null;
    const first = monthLabel(Math.min(...keys));
    const last = monthLabel(Math.max(...keys));
    return first === last ? first : `${first} to ${last}`;
}

function plural(count, word) {
    return `${count.toLocaleString('en-CA')} ${word}${count === 1 ? '' : 's'}`;
}

// The page counts rides, not rows (GO Transit taps on and off), paired as the dashboard pairs them.
// What `records` add is the difference they make to the saved rides, so the parts add up: a tap-off
// for a tap-on that's already saved completes that ride and adds none.
function countRides(saved, records) {
    const before = buildPrestoTrips(saved).length;
    const rides = buildPrestoTrips([...saved, ...records]);
    const added = Math.max(0, rides.length - before);
    // A new ride shows on the map if either of its taps was matched to a stop.
    const old = new Set(saved);
    const matched = rides.filter(ride => {
        const taps = [ride.startRecord, ride.endRecord].filter(Boolean);
        return !taps.some(tap => old.has(tap)) && taps.some(tap => tap.stopMatchStatus === 'matched');
    }).length;
    return { added, total: rides.length, placed: Math.min(added, matched) };
}

// How many of these rides show on the map; the rest are saved and retried daily (rematch.js).
export function placedText(placed, total, { saved = false } = {}) {
    const missing = total - placed;
    const count = placed.toLocaleString('en-CA');
    if (!placed) return "We can't place these on the map yet, but we'll keep trying.";
    const first = saved
        ? `${missing ? count : total === 1 ? 'It' : `All ${count}`} ${placed === 1 ? 'is' : 'are'} on your map.`
        : `${missing ? count : total === 1 ? 'It' : `All ${count}`} will go on your map.`;
    if (!missing) return first;
    return `${first} We'll keep trying to place the other ${missing === 1 ? 'one' : missing.toLocaleString('en-CA')}.`;
}

function sourceCardMarkup(source) {
    const live = source.status === 'live';
    return `
        <button type="button" class="import-source" data-source="${Utils.hide(source.id)}"${live ? '' : ' disabled'}>
            <span class="import-source-text">
                <span class="import-source-name">${Utils.hide(source.name)}</span>
                <span class="import-source-desc">${Utils.hide(source.description)}</span>
                <span class="import-source-note hidden" data-source-note="${Utils.hide(source.id)}"></span>
            </span>
            ${live ? '<span class="import-source-go" aria-hidden="true">→</span>' : '<span class="import-source-pill">Coming soon</span>'}
        </button>`;
}

// Drawn for the cards the rider picks from.
const WAY_PICTURES = {
    manual: '<svg class="presto-way-picture" viewBox="0 0 400 150" aria-hidden="true"><rect x="90" y="24" width="220" height="150" rx="14" fill="#f6f1e4"/><path d="M90 48V38a14 14 0 0 1 14-14h192a14 14 0 0 1 14 14v10Z" fill="#102a2a"/><g fill="#7cc04b"><circle cx="106" cy="36" r="4"/><circle cx="120" cy="36" r="4"/><circle cx="134" cy="36" r="4"/></g><g fill="#b9c4b4"><rect x="110" y="64" width="120" height="10" rx="5"/><rect x="110" y="86" width="150" height="10" rx="5"/></g><rect x="110" y="108" width="84" height="24" rx="8" fill="#0f9f6e"/><path d="M182 116l34 14-14 5-6 14Z" fill="#102a2a" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg>',
    steps: '<svg class="presto-way-picture" viewBox="0 0 400 150" aria-hidden="true"><g fill="#f6f1e4"><circle cx="120" cy="38" r="15"/><circle cx="120" cy="77" r="15"/><circle cx="120" cy="116" r="15"/><rect x="150" y="31" width="140" height="14" rx="7"/><rect x="150" y="70" width="110" height="14" rx="7"/><rect x="150" y="109" width="126" height="14" rx="7"/></g><g fill="#102a2a" font-size="17" font-weight="900" text-anchor="middle" font-family="Inter, Helvetica, Arial, sans-serif"><text x="120" y="44">1</text><text x="120" y="83">2</text><text x="120" y="122">3</text></g></svg>',
    ai: '<svg class="presto-way-picture" viewBox="0 0 400 150" aria-hidden="true"><rect x="80" y="26" width="176" height="44" rx="20" fill="#0f9f6e"/><rect x="100" y="43" width="120" height="10" rx="5" fill="#fff"/><rect x="150" y="84" width="170" height="44" rx="20" fill="#f6f1e4"/><rect x="170" y="101" width="92" height="10" rx="5" fill="#102a2a"/><path d="M292 92l4 10 10 4-10 4-4 10-4-10-10-4 10-4Z" fill="#0f9f6e"/></svg>',
    file: '<svg class="presto-way-picture" viewBox="0 0 400 150" aria-hidden="true"><g transform="rotate(-6 200 75)"><path d="M158 18h62l30 30v80a12 12 0 0 1-12 12h-80a12 12 0 0 1-12-12V30a12 12 0 0 1 12-12Z" fill="#f6f1e4"/><path d="M220 18l30 30h-22a8 8 0 0 1-8-8Z" fill="#c9b98f"/><text x="198" y="78" text-anchor="middle" fill="#102a2a" font-size="24" font-weight="900" font-family="Inter, Helvetica, Arial, sans-serif">CSV</text><g fill="#0f9f6e"><rect x="164" y="92" width="68" height="8" rx="4"/><rect x="164" y="108" width="46" height="8" rx="4"/></g></g></svg>',
};

// Offered on the choice screen and again beside the file card; only the button's job differs.
function aiCardMarkup(title, buttonAttributes) {
    return `
                    <div class="presto-way is-ai">
                        ${WAY_PICTURES.ai}
                        <div class="presto-way-words">
                            <h4 class="presto-way-title">${title}</h4>
                            <p class="presto-way-text">If it can use your browser, it can get the file for you. You just sign in.</p>
                            <button type="button" class="presto-way-button" ${buttonAttributes}>${COPY_LABEL}</button>
                        </div>
                    </div>`;
}

function importerMarkup() {
    return `
        <div class="presto-flow">
            <ol class="presto-steps" aria-label="Import progress">
                ${STEP_LABELS.map((label, index) => `<li data-step="${index}">${STEP_SCREENS[index] ? `<button type="button" data-go="${STEP_SCREENS[index]}" disabled>${label}</button>` : label}</li>`).join('')}
            </ol>

            <section class="presto-screen" data-screen="source">
                <h3 class="presto-title">Where are your rides from?</h3>
                <div class="import-sources">
                    ${IMPORT_SOURCES.map(sourceCardMarkup).join('')}
                </div>
            </section>

            <section class="presto-screen hidden" data-screen="file">
                <h3 class="presto-title">Export your PRESTO rides</h3>
                <div class="presto-file-layout">
                    <div class="presto-way is-manual">
                        ${WAY_PICTURES.manual}
                        <div class="presto-way-words">
                            <h4 class="presto-way-title">Do it yourself</h4>
                            <p class="presto-way-text">Download it from PRESTO's website. If you ride a lot, you'll be clicking "Load More" for a while.</p>
                            <button type="button" class="presto-way-button" data-way="manual">Show me the steps</button>
                        </div>
                    </div>${aiCardMarkup('Or let your AI do it', 'data-way="ai"')}
                </div>
                <button type="button" class="btn btn-link presto-have-file" data-way="file">Already have your file?</button>
            </section>

            <section class="presto-screen hidden" data-screen="get">
                <h3 class="presto-title">Get your PRESTO file</h3>
                <div class="presto-file-layout">
                    <div class="presto-way is-steps">
                        ${WAY_PICTURES.steps}
                        <div class="presto-way-words">
                            <h4 class="presto-way-title">On PRESTO's website</h4>
                            <ol class="presto-howto">
                                ${HOWTO_STEPS.map(step => `<li>${step}</li>`).join('')}
                            </ol>
                            <a class="presto-way-button" href="${PRESTO_URL}" target="_blank" rel="noopener">Open PRESTO</a>
                        </div>
                    </div>${aiCardMarkup('Let your AI do it', 'data-copy-ai aria-live="polite"')}
                    <label class="presto-way presto-drop" data-drop>
                        ${WAY_PICTURES.file}
                        <input id="presto-file-input" type="file" accept=".csv,text/csv" multiple>
                        <span class="presto-way-words">
                            <span class="presto-way-title" data-drop-title>Then add your file</span>
                            <span class="presto-drop-text">Drop your file here. Nothing is saved until you confirm.</span>
                            <span class="presto-way-button">Choose file</span>
                        </span>
                    </label>
                </div>
                <p class="presto-note">For rides from more than two years ago, also add each year's <strong>Transit Usage Report</strong> from PRESTO.</p>
            </section>

            <!-- Review, saving and done share one card, so only its words and button change. -->
            <section class="presto-outcome hidden" data-outcome>
                <div class="presto-result">
                    <p class="presto-big"><strong data-review-count></strong> <span data-review-noun></span></p>
                    <div class="presto-screen hidden" data-screen="review">
                        <ul class="presto-facts" data-review-facts></ul>
                        <div class="presto-actions">
                            <button id="presto-import-button" class="btn btn-primary" type="button"></button>
                        </div>
                    </div>
                    <div class="presto-screen hidden" data-screen="saving">
                        <p class="presto-lede" data-saving-text></p>
                        <div class="presto-actions"><progress class="presto-progress" max="1"></progress></div>
                    </div>
                    <div class="presto-screen hidden" data-screen="done">
                        <p class="presto-lede" data-done-text></p>
                        <div class="presto-actions">
                            <button type="button" class="btn btn-ghost" data-go="get">Add another file</button>
                            <a class="btn btn-primary" href="/dashboard">See your map</a>
                        </div>
                    </div>
                </div>
                <div class="presto-map hidden" data-review-map></div>
            </section>

            <p id="presto-import-status" class="presto-import-status hidden" role="status" aria-live="polite"></p>
        </div>`;
}

const PRESTO_PATH = '/import/presto';
let onPopState = null;

// Each step is a browser history entry, so Back goes back a step, and
// /import/presto opens on the PRESTO steps.
export function initPrestoImporter({ user, onScreen }) {
    const group = document.getElementById('presto-import-group');
    if (!group) return;
    group.innerHTML = importerMarkup();
    show(group, true);

    const $ = selector => group.querySelector(selector);
    const input = $('#presto-file-input');
    const importButton = $('#presto-import-button');
    const statusElement = $('#presto-import-status');
    const drop = $('[data-drop]');
    let pendingRecords = [];
    let fareRecords = [];
    let newRides = 0;

    let screenName = null;
    let drawn = null;
    let way = 'file'; // how they're getting the file: 'manual', 'ai', or 'file' when they have it
    const updateAddress = name => {
        // Saving isn't a step to come back to; "done" takes the review step's place.
        if (name === 'saving') return;
        const current = window.history.state?.importStep;
        const method = !current || current === name || name === 'done' ? 'replaceState' : 'pushState';
        const state = { importStep: name, ...(name === 'get' && { way }) };
        window.history[method](state, '', name === 'source' ? '/import' : PRESTO_PATH);
    };

    let copiedTimer = null;
    const resetCopyButton = () => {
        clearTimeout(copiedTimer);
        $('[data-copy-ai]').textContent = COPY_LABEL;
    };

    // Where the keyboard goes on arriving at a screen.
    const focusTarget = (name, from) => {
        if (name === 'source') return '[data-source]:not(:disabled)';
        if (name === 'file') return `[data-screen="file"] [data-way="${from === 'get' ? way : 'manual'}"]`;
        if (name === 'get') return { manual: '.is-steps a', ai: '[data-copy-ai]', file: '#presto-file-input' }[way];
        if (name === 'review') return '#presto-import-button';
        if (name === 'done') return '[data-screen="done"] a';
        return null;
    };

    const drawScreen = name => {
        group.querySelectorAll('.presto-screen').forEach(screen => show(screen, screen.dataset.screen === name));
        show($('[data-outcome]'), OUTCOME_SCREENS.includes(name));
        const stepIndex = STEP_FOR_SCREEN[name];
        group.querySelectorAll('.presto-steps li').forEach(item => {
            const index = Number(item.dataset.step);
            item.classList.toggle('is-current', index === stepIndex);
            item.classList.toggle('is-done', index < stepIndex);
            // No going back while rides are saving, or once they're saved.
            const button = item.querySelector('button');
            // On a way's screen, "Get file" goes back to the choice.
            const reachable = index < stepIndex || (name === 'get' && index === stepIndex);
            if (button) button.disabled = !reachable || name === 'saving' || name === 'done';
        });
        show(statusElement, false);
        if (name === 'get') {
            show($('[data-screen="get"] .is-steps'), way === 'manual');
            show($('[data-screen="get"] .is-ai'), way === 'ai');
            $('[data-drop-title]').textContent = way === 'file' ? 'Add your file' : 'Then add your file';
            resetCopyButton();
        }
        const from = drawn;
        drawn = name;
        // Not on the page's first screen: nobody has asked to move yet.
        if (from && from !== name) {
            const selector = focusTarget(name, from);
            if (selector) $(selector)?.focus({ preventScroll: true });
        }
        if (!OUTCOME_SCREENS.includes(name)) clearPreviewMap();
        if (name === 'source') refreshImported();
        onScreen?.(name);
    };

    // Resolves once the screen is showing. On /import the old cards clear first, then the new
    // ones arrive (import.css); review, saving and done share a card, so they change in place.
    const page = group.closest('.import-page');
    const showScreen = async (name, { fromAddress = false, skipMotion = false, way: picked } = {}) => {
        if (picked) way = picked;
        const inPlace = OUTCOME_SCREENS.includes(screenName) && OUTCOME_SCREENS.includes(name);
        const animates = page && !skipMotion && screenName && screenName !== name && !inPlace
            && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        screenName = name;
        if (!fromAddress) updateAddress(name);
        if (animates) {
            page.classList.add('is-clearing');
            await new Promise(resolve => { setTimeout(resolve, 130); });
        }
        page?.classList.remove('is-clearing');
        drawScreen(screenName); // the latest one asked for, if there was a second click meanwhile
        if (animates) window.scrollTo(0, 0);
    };

    // A muted line on the PRESTO card: what's already imported, or nothing.
    const refreshImported = async () => {
        const line = $('[data-source-note="presto"]');
        try {
            const snap = await db.collection('prestoTransactions').where('userId', '==', user.uid).get();
            const text = importedNoteText(snap.docs.map(doc => doc.data()));
            line.textContent = text;
            show(line, Boolean(text));
        } catch {
            show(line, false);
        }
    };

    const showCount = (count, noun, ending) => {
        $('[data-review-count]').textContent = count.toLocaleString('en-CA');
        $('[data-review-noun]').textContent = `${noun}${count === 1 ? '' : 's'} ${ending}`;
    };

    // Has to start in the press itself, or the browser refuses it.
    const copyInstructions = () => {
        try {
            return navigator.clipboard.writeText(AI_INSTRUCTIONS).then(() => true, () => false);
        } catch {
            return Promise.resolve(false);
        }
    };
    const showCopyResult = copied => {
        if (!copied) {
            status(statusElement, "Couldn't copy the instructions. Try again.");
            return;
        }
        show(statusElement, false);
        resetCopyButton();
        $('[data-copy-ai]').textContent = 'Copied';
        copiedTimer = setTimeout(resetCopyButton, 3000);
    };
    const pickWay = async picked => {
        input.value = '';
        const copying = picked === 'ai' ? copyInstructions() : null;
        await showScreen('get', { way: picked });
        if (!copying) return;
        const copied = await copying;
        if (screenName === 'get' && way === 'ai') showCopyResult(copied);
    };

    group.addEventListener('click', event => {
        const source = event.target.closest('[data-source]');
        if (source && !source.disabled) {
            // PRESTO is the only live source; a new one would pick its own screen here.
            input.value = '';
            showScreen('file');
            return;
        }
        const choice = event.target.closest('[data-way]');
        if (choice) {
            pickWay(choice.dataset.way);
            return;
        }
        if (event.target.closest('[data-copy-ai]')) {
            copyInstructions().then(showCopyResult);
            return;
        }
        const go = event.target.closest('[data-go]');
        if (go) {
            input.value = '';
            showScreen(go.dataset.go);
        }
    });

    ['dragenter', 'dragover'].forEach(type => drop.addEventListener(type, event => { event.preventDefault(); drop.classList.add('is-over'); }));
    ['dragleave', 'drop'].forEach(type => drop.addEventListener(type, () => drop.classList.remove('is-over')));
    drop.addEventListener('drop', event => {
        event.preventDefault();
        if (event.dataTransfer?.files?.length) review([...event.dataTransfer.files]);
    });
    input.addEventListener('change', () => { if (input.files.length) review([...input.files]); });

    let previewMap = null;
    const clearPreviewMap = () => {
        if (previewMap) previewMap.remove();
        previewMap = null;
    };
    // A small map of the stops this file adds; stops not already on the
    // rider's map are highlighted. Skipped if Leaflet
    // didn't load.
    async function drawPreviewMap(matchedStops, savedRows) {
        const container = $('[data-review-map]');
        const points = matchedStops.filter(stop => Number.isFinite(stop?.location?.lat) && Number.isFinite(stop?.location?.lng));
        if (typeof window.L === 'undefined' || !points.length) return show(container, false);
        const known = new Set();
        const keyOf = loc => `${loc.lat.toFixed(3)},${loc.lng.toFixed(3)}`;
        try {
            savedRows.forEach(row => { const loc = row.matchedStop?.location; if (Number.isFinite(loc?.lat)) known.add(keyOf(loc)); });
            const { MapEngine } = await import('../map/map-engine.js');
            MapEngine.points.forEach(point => known.add(keyOf(point)));
        } catch { /* no comparison: every stop shows as new */ }
        const unique = new Map();
        points.forEach(stop => unique.set(keyOf(stop.location), stop));
        const fresh = [...unique.keys()].filter(key => !known.has(key)).length;
        show(container, true);
        clearPreviewMap();
        previewMap = window.L.map(container, { zoomControl: false, scrollWheelZoom: false });
        previewMap.attributionControl.setPrefix(false);
        window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            opacity: 0.58,
            className: 'minimal-basemap',
            attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
        }).addTo(previewMap);
        const style = getComputedStyle(group);
        const accent = style.getPropertyValue('--accent').trim() || '#16a34a';
        const muted = style.getPropertyValue('--text-secondary').trim() || '#888';
        const latLngs = [];
        unique.forEach((stop, key) => {
            const isNew = !known.has(key); // on a first import, that's all of them
            const ll = [stop.location.lat, stop.location.lng];
            latLngs.push(ll);
            window.L.circleMarker(ll, { radius: isNew ? 5 : 3.5, weight: 0, fillOpacity: isNew ? 0.95 : 0.5, fillColor: isNew ? accent : muted })
                .bindTooltip(Utils.hide(stop.name || ''), { direction: 'top' })
                .addTo(previewMap);
        });
        previewMap.fitBounds(latLngs, { padding: [16, 16], maxZoom: 14 });
        if (known.size && fresh) {
            const facts = $('[data-review-facts]');
            facts.insertAdjacentHTML('beforeend', `<li><strong>${Utils.hide(plural(fresh, 'new stop'))}</strong> on your map, shown in colour</li>`);
        }
    }

    async function review(files) {
        status(statusElement, `Reading ${files.length === 1 ? files[0].name : `${files.length} files`}…`, 'info');
        let matched;
        let saved;
        try {
            const recordsByFile = await Promise.all(files.map(async file => {
                const rows = parseCsv(await file.text());
                return rows.map((row, index) => toRecord(row, index + 2, file.name));
            }));
            pendingRecords = markRefundedFares(recordsByFile.flat());
            assertDatesReadable(pendingRecords);
            fareRecords = pendingRecords.filter(record => record.type === 'fare_payment' && !record.refunded && isRecordUsable(record));
            if (!fareRecords.length) {
                const summary = summarize(pendingRecords);
                const skipped = Object.entries(summary.skipped).map(([label, count]) => `${count} ${label}`).join(', ');
                throw new Error(`No rides to import in this file${skipped ? ` (it has ${skipped})` : ''}. Check it's the right export.`);
            }
            // Without the saved rides there's no way to skip fares already imported
            // from the other PRESTO export, so a failed read stops the review.
            saved = await db.collection('prestoTransactions').where('userId', '==', user.uid).get()
                .then(snap => snap.docs.map(doc => doc.data()))
                .catch(() => { throw new Error("Couldn't check which rides are already on your map. Try again in a moment."); });
            // Rides already saved (same ride from this export, or the same paid
            // fare from the other export) aren't counted or written again.
            const savedFingerprints = new Set(saved.map(row => row.fingerprint).filter(Boolean));
            const fingerprints = await Promise.all(fareRecords.map(record => fingerprint(record)));
            // PRESTO's Transaction History can list the same ride twice (same
            // time, place and balance); it saves as one ride, so count it once.
            const seen = new Set();
            fareRecords = withoutCrossExportDuplicates(
                fareRecords.filter((record, index) => {
                    const key = fingerprints[index];
                    if (savedFingerprints.has(key) || seen.has(key)) return false;
                    seen.add(key);
                    return true;
                }),
                saved,
            );
            if (!fareRecords.length) throw new Error('Every ride in this file is already on your map.');
            const stops = await loadPrestoStops(fareRecords).catch(() => null);
            const fields = stops ? fareRecords.map(record => prestoMatchFields(record, stops)) : [];
            matched = fields.filter(field => field.stopMatchStatus === 'matched');
            const counts = countRides(saved, fareRecords.map((record, index) => ({ ...record, ...fields[index] })));
            newRides = counts.added;

            showCount(newRides, 'new ride', 'to add');
            const facts = [
                rangeLabel(fareRecords),
                stops && newRides ? placedText(counts.placed, newRides) : null,
            ];
            $('[data-review-facts]').innerHTML = facts.filter(Boolean).map(fact => `<li>${Utils.hide(fact)}</li>`).join('');
            // Only the other tap of rides already saved: nothing new to count, but still worth saving.
            importButton.textContent = newRides ? `Add ${plural(newRides, 'ride')}` : 'Add these taps';
            // Hold the map's place from the start, so it doesn't pop in after the cards.
            show($('[data-review-map]'), matched.length > 0 && typeof window.L !== 'undefined');
            await showScreen('review');
        } catch (error) {
            pendingRecords = [];
            fareRecords = [];
            input.value = '';
            status(statusElement, error.message || 'Could not read this PRESTO file.');
            return;
        }
        // Drawing the map is heavy enough to freeze the cards while they arrive, so it waits for them.
        if (page) {
            await new Promise(resolve => { setTimeout(resolve, 520); });
            if (!OUTCOME_SCREENS.includes(screenName)) return; // they've gone back meanwhile
        }
        // The map is a nice-to-have: if it fails, hide it and keep the import.
        try {
            await drawPreviewMap(matched.map(fields => fields.matchedStop), saved);
        } catch (error) {
            console.warn('PRESTO preview map skipped:', error);
            clearPreviewMap();
            show($('[data-review-map]'), false);
        }
    }

    importButton.addEventListener('click', async () => {
        if (!fareRecords.length || importButton.disabled) return;
        importButton.disabled = true;
        const progress = $('.presto-progress');
        const savingText = $('[data-saving-text]');
        showScreen('saving');
        try {
            savingText.textContent = 'Matching rides to stops…';
            progress.removeAttribute('value');
            const stops = await loadPrestoStops(fareRecords).catch(() => null);
            const records = await Promise.all(fareRecords.map(async record => ({
                ...record,
                ...(stops ? prestoMatchFields(record, stops) : {}),
                fingerprint: await fingerprint(record),
                userId: user.uid,
                importedAt: serverTimestamp(),
            })));
            const before = await db.collection('prestoTransactions').where('userId', '==', user.uid).get();
            const savedRows = before.docs.map(doc => doc.data());
            const toSave = countRides(savedRows, records).added;
            for (let start = 0; start < records.length; start += 400) {
                if (start) progress.value = start / records.length;
                savingText.textContent = start
                    ? `Saved ${countRides(savedRows, records.slice(0, start)).added.toLocaleString('en-CA')} of ${toSave.toLocaleString('en-CA')}`
                    : 'Saving your rides…';
                const batch = db.batch();
                records.slice(start, start + 400).forEach(record => {
                    // Doc ids are uid + content fingerprint: one user's re-imports
                    // overwrite instead of duplicating, and two riders with an
                    // identical fare never collide on the same document.
                    const ref = db.collection('prestoTransactions').doc(`${user.uid}_${record.fingerprint}`);
                    batch.set(ref, record, { merge: true });
                });
                await batch.commit();
                markMyMapChanged(user.uid);
            }
            progress.value = 1;
            const after = await db.collection('prestoTransactions').where('userId', '==', user.uid).get();
            const afterRows = after.docs.map(doc => doc.data());
            const total = buildPrestoTrips(afterRows).length;
            const added = Math.max(0, total - buildPrestoTrips(savedRows).length);
            const { placed } = countRides(savedRows, records);
            // Rows another tab saved between the review and now.
            const repeats = records.length > after.size - before.size ? Math.max(0, buildPrestoTrips(records).length - added) : 0;
            $('[data-done-text]').textContent = added > 0
                ? [
                    stops ? placedText(Math.min(placed, added), added, { saved: true }) : "We'll place them on your map soon.",
                    repeats > 0 ? `${plural(repeats, 'ride')} ${repeats === 1 ? 'was' : 'were'} already imported.` : '',
                    total > added ? `You now have ${plural(total, 'PRESTO ride')} in all.` : '',
                ].filter(Boolean).join(' ')
                : `Every ride in this file was already imported. You have ${plural(total, 'PRESTO ride')} in all.`;
            showCount(added, added > 0 ? 'ride' : 'new ride', 'added');
            pendingRecords = [];
            fareRecords = [];
            showScreen('done');
        } catch (error) {
            console.error('PRESTO import failed:', error);
            showCount(newRides, 'new ride', 'to add');
            await showScreen('review');
            status(statusElement, "Something went wrong partway through. It's safe to try again: rides already saved won't be added twice.");
        } finally {
            importButton.disabled = false;
        }
    });

    if (onPopState) window.removeEventListener('popstate', onPopState);
    const stepFromAddress = () => (window.location.pathname === PRESTO_PATH ? 'file' : 'source');
    onPopState = event => {
        if (screenName === 'saving') return;
        let name = event.state?.importStep || stepFromAddress();
        // Review and done only make sense while this page still has their rides.
        if (name === 'done' || (name === 'review' && !fareRecords.length)) name = 'get';
        if (name === 'get' || name === 'file') input.value = '';
        // Some browsers slide the page themselves on a back swipe.
        showScreen(name, { fromAddress: true, skipMotion: Boolean(event.hasUAVisualTransition), way: event.state?.way });
    };
    window.addEventListener('popstate', onPopState);
    window.history.replaceState(null, '', window.location.pathname);
    showScreen(stepFromAddress());
}

export function importedNoteText(rows) {
    if (!rows?.length) return '';
    const range = rangeLabel(rows);
    const rides = buildPrestoTrips(rows).length;
    return `${plural(rides, 'ride')} imported${range ? ` · ${range}` : ''}`;
}
