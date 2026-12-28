// A first name typed on the welcome page, kept in this browser until the profile has it: a card
// click leaves the page at once, so the save may not have finished.
import { checkFirstName } from '../shared/name-filter.js';

const KEY = 'ts.first-name';

export function stashFirstName(uid, name) {
    try { localStorage.setItem(KEY, JSON.stringify({ uid, name })); } catch { /* storage blocked: only the direct save */ }
}

/** The name this account is still waiting to have saved, or ''. */
export function stashedFirstName(uid) {
    try {
        const stash = JSON.parse(localStorage.getItem(KEY) || 'null');
        if (stash?.uid !== uid) return '';
        const checked = checkFirstName(stash.name);
        return checked.ok ? checked.name : '';
    } catch {
        return '';
    }
}

/** Forgets the stash once `name` is saved (a newer one stays), or whatever it holds when no name is given. */
export function clearFirstName(uid, name) {
    const stashed = stashedFirstName(uid);
    if (!stashed || (name && stashed !== name)) return;
    try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ }
}
