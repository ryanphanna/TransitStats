// Dev-only sample of a brand-new person, for /welcome?demo=1 and /import?demo=1
// (&step=file for the get-your-file screen). Made-up data, kept
// in memory: nothing is signed in or saved. Only imported behind import.meta.env.DEV.
import { initPrestoImporter } from '../presto/importer.js';
import { sharingAfterImport } from '../presto/share-after-import.js';
import { refreshIcons } from '../shared/icons.js';

const user = { uid: 'sample-new-rider' };
const NAME_KEY = 'ts.sample-first-name';

function sampleProfile() {
    return {
        data: null,
        async load() { this.data ??= { displayName: sessionStorage.getItem(NAME_KEY) || 'Traveler', isPublic: false, username: null }; },
        getDisplayName() { return this.data?.displayName === 'Traveler' ? '' : this.data?.displayName || ''; },
        // Kept for this tab only, so the sample import knows the name typed on the sample welcome page.
        async saveFirstName(_user, name) { this.data.displayName = name; sessionStorage.setItem(NAME_KEY, name); return true; },
    };
}

export function demoWelcome() {
    sessionStorage.removeItem(NAME_KEY); // a new person each time
    // The next page stays in the sample too.
    document.querySelector('.welcome-card[href="/import"]').href = '/import?demo=1';
    return { signedIn: Promise.resolve(user), profile: sampleProfile() };
}

export function demoImport({ showStep }) {
    const profile = sampleProfile();
    const publish = async (target, isPublic) => { target.data.isPublic = isPublic; return true; };
    const offer = sharingAfterImport(user, {
        profile,
        publish,
        linkDeps: {
            isTaken: async () => false,
            reserve: async (target, username, displayName) => {
                Object.assign(target.data, { username, usernameType: 'emoji', isPublic: true }, displayName && { displayName });
                return 'saved';
            },
        },
    });

    document.getElementById('view-auth').classList.add('is-importing');
    showStep('active');
    const wantsFile = window.location.pathname === '/import/presto'
        || new URLSearchParams(window.location.search).get('step') === 'file';
    // The importer rewrites the address; keep the sample in it so a reload doesn't leave.
    ['pushState', 'replaceState'].forEach(method => {
        const original = window.history[method].bind(window.history);
        window.history[method] = (state, title, url) => original(state, title, url && `${String(url).split('?')[0]}?demo=1`);
    });
    initPrestoImporter({ user, onScreen: offer });
    const group = document.getElementById('presto-import-group');

    // &step=file lands on "Get your file", at the choice of how.
    if (wantsFile) {
        group.querySelector('[data-source="presto"]').click();
        refreshIcons();
        return;
    }

    // Jump to the finished screen, as after adding a first file.
    group.querySelectorAll('.presto-screen').forEach(screen => screen.classList.toggle('hidden', screen.dataset.screen !== 'done'));
    group.querySelector('[data-outcome]').classList.remove('hidden');
    group.querySelectorAll('.presto-steps li').forEach((item, index) => {
        item.classList.toggle('is-current', index === 3);
        item.classList.toggle('is-done', index < 3);
    });
    group.querySelector('[data-review-count]').textContent = '128';
    group.querySelector('[data-review-noun]').textContent = 'rides added';
    group.querySelector('[data-done-text]').textContent = 'All 128 are on your map.';
    refreshIcons();
    void offer('done');
}
