// The welcome page's optional first name box. It never holds up the three cards for long.
import { checkFirstName, nameProblem } from '../shared/name-filter.js';
import { clearFirstName, stashFirstName } from './first-name.js';

// How long a card click waits for the save before leaving anyway; the stash covers the rest.
export const SAVE_WAIT_MS = 1200;

export function initWelcomeName({ input, problem, cards, signedIn, profile, navigate }) {
    let user = null;
    let loaded = null;
    let saving = null;
    let savingName = '';
    let current = ''; // the name the profile already has
    let touched = false;

    void signedIn.then(async signedInUser => {
        if (!signedInUser) return;
        user = signedInUser;
        input.disabled = false;
        // Creates a brand-new account's profile, with every default.
        loaded = profile.load(user);
        await loaded;
        current = profile.getDisplayName(user);
        if (!touched) input.value = current;
    });

    /** The typed name when it still needs saving, else ''. */
    const unsaved = () => {
        const checked = checkFirstName(input.value);
        return user && checked.ok && checked.name !== current ? checked.name : '';
    };

    const save = () => {
        const name = unsaved();
        if (!name) return Promise.resolve();
        if (saving && savingName === name) return saving;
        savingName = name;
        stashFirstName(user.uid, name);
        saving = Promise.resolve(loaded).then(async () => {
            if (await profile.saveFirstName(user, name)) current = name;
            else saving = null; // let the next try run
        });
        return saving;
    };

    const commit = () => {
        const checked = checkFirstName(input.value);
        const rejected = !checked.ok && checked.reason !== 'empty';
        problem.textContent = rejected ? nameProblem(checked.reason) : '';
        input.setAttribute('aria-invalid', String(rejected));
        void save();
    };

    input.addEventListener('input', () => {
        touched = true;
        problem.textContent = '';
        input.removeAttribute('aria-invalid');
        if (!user) return;
        const name = unsaved();
        if (name) stashFirstName(user.uid, name);
        else clearFirstName(user.uid);
    });
    input.addEventListener('change', commit);
    input.addEventListener('keydown', event => { if (event.key === 'Enter') commit(); });

    cards.forEach(card => card.addEventListener('click', event => {
        // New tabs and windows leave this page open, so the save finishes by itself.
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !unsaved()) return;
        event.preventDefault();
        const wait = new Promise(resolve => { setTimeout(resolve, SAVE_WAIT_MS); });
        const go = () => navigate(card.href);
        void Promise.race([save(), wait]).then(go, go);
    }));
}
