// Who is signed in, and whether they're an admin. The one place every page and Settings tab asks.
// Pages behind a sign-in get this from requireAuth(); pages anyone can open call loadAccount().
import { auth } from '../firebase.js';

let account = null; // { user, isAdmin, pilot }

export function setAccount({ user, isAdmin = false, pilot = null }) {
    account = { user, isAdmin: isAdmin === true, pilot };
    return account;
}

export function clearAccount() {
    account = null;
}

/** The checked account, or null when nobody is, or someone else is now signed in. */
function currentAccount() {
    if (!account) return null;
    return auth.currentUser && auth.currentUser.uid !== account.user.uid ? null : account;
}

export function currentUser() {
    return currentAccount()?.user || auth.currentUser || null;
}

/** False until the account has been checked, so nothing admin-only shows by accident. */
export function isAdmin() {
    return currentAccount()?.isAdmin === true;
}

// auth.js notes each sign-in under this key, so browsers that never signed in don't ask the server.
// Localhost always asks: `npm run dev:me` signs in that way.
function mayHaveSharedSession() {
    if (import.meta.env?.DEV) return true;
    try { return Boolean(localStorage.getItem('transitstats_shared_session_sync')); } catch { return false; }
}

/** The signed-in user on a page anyone can open: this browser's sign-in, else the shared one. */
export async function restoreUser() {
    if (auth.currentUser) return auth.currentUser;
    if (!mayHaveSharedSession()) return null;
    const { Auth } = await import('../auth.js');
    return Auth.restoreSharedSession();
}

/** { user, isAdmin, pilot } for the signed-in user, checked once; null when nobody is signed in. */
export async function loadAccount() {
    if (currentAccount()) return currentAccount();
    const user = await restoreUser();
    if (!user) return null;
    const { Auth } = await import('../auth.js');
    const checked = await Auth.checkWhitelist(user.email || null, user.uid);
    // Couldn't check (offline, say): not an admin for now, and ask again next time.
    if (checked.retryable) return { user, isAdmin: false, pilot: null };
    return setAccount({ user, isAdmin: checked.isAdmin, pilot: checked.pilot });
}
