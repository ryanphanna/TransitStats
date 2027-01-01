// Which import screen is showing: its step in the browser's history, the motion between screens,
// and where the keyboard lands. What each screen holds is importer.js's job.
import { show } from './show.js';

const PRESTO_PATH = '/import/presto';
const OUTCOME_SCREENS = ['review', 'saving', 'done'];
// "file" is the choice of how to get the file; "get" is that way's cards, with where to add it.
const STEP_FOR_SCREEN = { source: 0, file: 1, get: 1, review: 2, saving: 2, done: 3 };

let onPopState = null;

// Where the keyboard and screen readers land on arriving at a screen: its heading, not a button.
// Done has its own, or focus would stay where saving left it and say nothing.
function focusTarget(name) {
    if (name === 'done') return '[data-done-text]';
    return OUTCOME_SCREENS.includes(name) ? '.presto-big' : `[data-screen="${name}"] .presto-title`;
}

/**
 * Each step is a browser history entry, so Back goes back a step, and
 * /import/presto opens on the PRESTO steps.
 *
 * `resetCopyButton` runs when the "get" screen is drawn, `onDrawn(name)` after any screen is.
 */
export function createImportSteps({ group, page, hasRides, resetCopyButton, onDrawn }) {
    const $ = selector => group.querySelector(selector);
    const statusElement = $('#presto-import-status');
    const input = $('#presto-file-input');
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
        if (from && from !== name) $(focusTarget(name))?.focus({ preventScroll: true });
        onDrawn(name);
    };

    // Resolves once the screen is showing. On /import the old cards clear first, then the new
    // ones arrive (import.css); review, saving and done share a card, so they change in place.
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

    const stepFromAddress = () => (window.location.pathname === PRESTO_PATH ? 'file' : 'source');

    /** Follows Back and Forward, and shows the first screen. */
    const start = () => {
        if (onPopState) window.removeEventListener('popstate', onPopState);
        onPopState = event => {
            if (screenName === 'saving') return;
            let name = event.state?.importStep || stepFromAddress();
            // Review and done only make sense while this page still has their rides.
            if (name === 'done' || (name === 'review' && !hasRides())) name = 'get';
            if (name === 'get' || name === 'file') input.value = '';
            // Some browsers slide the page themselves on a back swipe.
            showScreen(name, { fromAddress: true, skipMotion: Boolean(event.hasUAVisualTransition), way: event.state?.way });
        };
        window.addEventListener('popstate', onPopState);
        window.history.replaceState(null, '', window.location.pathname);
        showScreen(stepFromAddress());
    };

    return {
        start,
        showScreen,
        // The screen last asked for, which may still be arriving. Asked again after every wait.
        isOn: (name, pickedWay = way) => screenName === name && way === pickedWay,
        isOnOutcome: () => OUTCOME_SCREENS.includes(screenName),
    };
}
