import { auth, authPersistenceReady, db } from './firebase.js';
import { getFunctionUrl } from './shared/function-urls.js';
import { track } from './shared/track.js';

/**
 * TransitStats V2 Authentication Module
 */
const SHARED_SESSION_SYNC_KEY = 'transitstats_shared_session_sync'; // shared/session.js reads this too
// Re-mint before the Firebase ID token's typical 1h expiry so a suspended
// tab still has a valid shared cookie when IndexedDB comes back empty.
const SHARED_SESSION_REFRESH_MS = 45 * 60 * 1000;
// focus + visibilitychange fire together on a tab return; each sync also runs
// recordLoginActivity server-side, so coalesce them into one call.
const SHARED_SESSION_MIN_INTERVAL_MS = 30 * 1000;

const SHARED_SESSION_TIMEOUT_MS = 8000;
const SIGN_OUT_SYNC_WAIT_MS = 4000;
// Longer than the server's own worst case, which tries two ways to send.
const SIGN_IN_LINK_TIMEOUT_MS = 40000;
const LINK_EMAIL_TIMEOUT_MS = 10000;

function withTimeout(promise, ms) {
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Timed out')), ms); });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function fetchWithTimeout(url, init, ms, controller = new AbortController()) {
    const timer = setTimeout(() => controller.abort(), ms);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

export const Auth = {
    phoneApiUrl: getFunctionUrl('api', import.meta.env, 'VITE_API_URL'),
    deleteAccountUrl: getFunctionUrl('deleteAccount', import.meta.env, 'VITE_DELETE_ACCOUNT_URL'),
    sharedSessionUrl: '/auth/session',
    _restorePromise: null,
    // True only when the last cookie check got a definite "no session" answer
    // (401/403/404 or no token). Network errors and 5xx leave it false so the
    // auth guard keeps waiting instead of treating a flake as a sign-out.
    lastRestoreFoundNoSession: false,
    _keepAliveBound: false,
    _keepAliveTimer: null,
    _lastKeepAliveSyncAt: 0,

    // --- Whitelist Check ---
    async checkWhitelist(email, userId = null) {
        const denied = { allowed: false, error: 'Access denied. This app is invite-only.' };
        const lookup = async () => {
            if (email) {
                const doc = await db.collection('allowedUsers').doc(email.toLowerCase()).get();
                if (!doc.exists()) return denied;
                return { allowed: true, isAdmin: doc.data().isAdmin === true, pilot: doc.data().pilot || null };
            }
            if (!userId) return denied;
            // Phone-authenticated users arrive with a Firebase custom token and
            // no email. The phoneNumbers collection is intentionally not
            // readable by regular users, so use the signed-in user's profile
            // for the client-side admin flag instead of querying that mapping.
            const profile = await db.collection('profiles').doc(userId).get();
            return {
                allowed: true,
                isAdmin: profile.exists() && profile.data().isAdmin === true,
                pilot: (profile.exists() && profile.data().pilot) || null,
            };
        };
        let refreshed = false;
        for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
                return await lookup();
            } catch (err) {
                if (err?.code === 'permission-denied') {
                    // Rules deny the read when the email isn't verified or invited, but also
                    // for a moment when the sign-in token the request carried is stale (e.g. a
                    // tab coming back after a while). Renew the token once and ask again before
                    // treating it as an answer: a stale token must never sign out a real rider.
                    if (refreshed || !auth.currentUser) return denied;
                    refreshed = true;
                    try { await auth.currentUser.getIdToken(true); } catch { /* the retry decides */ }
                    attempt -= 1; // the renewal retry doesn't use up the network retry
                    continue;
                }
                // Retry once before giving up — guards against transient network errors
                // on page load signing out valid users.
                console.error(attempt ? 'Whitelist check failed after retry:' : 'Whitelist check failed, retrying:', err);
            }
        }
        return { allowed: false, retryable: true, error: 'Verification failed. Try again.' };
    },

    // --- Core Methods ---
    // The server emails the link and answers the same for every email (functions/lib/sign-in-email.js).
    // Bot-check tokens work once, so each call needs a fresh one.
    async sendMagicLink(email, redirectPath, turnstileToken) {
        const failed = 'Could not send the link. Please try again.';
        let response;
        try {
            response = await fetchWithTimeout(this.phoneApiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'request_sign_in_link', email, returnPath: redirectPath, turnstileToken }),
            }, SIGN_IN_LINK_TIMEOUT_MS);
        } catch {
            throw new Error(failed);
        }
        if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            const error = new Error(data.error || failed);
            if (data.code === 'invalid-email') error.code = 'auth/invalid-email';
            throw error;
        }
        localStorage.setItem('emailForSignIn', email);
    },

    savedLinkEmail() {
        return localStorage.getItem('emailForSignIn');
    },

    // Whose link this is, from the server; null if it can't say (functions/lib/link-emails.js).
    async lookUpLinkEmail(url) {
        try {
            const response = await fetchWithTimeout(this.phoneApiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'sign_in_link_email', oobCode: new URL(url).searchParams.get('oobCode') }),
            }, LINK_EMAIL_TIMEOUT_MS);
            return response.ok ? (await response.json()).email || null : null;
        } catch {
            return null;
        }
    },

    // Signs in with an emailed link: as the email typed, or else the one this browser asked with, or
    // else the one the server remembers. Never throws. No email means it has to be typed.
    async signInFromLink(url, typedEmail = null) {
        const sources = typedEmail ? [() => typedEmail] : [() => this.savedLinkEmail(), () => this.lookUpLinkEmail(url)];
        let result = { email: null, error: null };
        for (const source of sources) {
            const email = await source();
            if (!email || email === result.email) continue;
            try {
                await auth.signInWithEmailLink(email, url);
                localStorage.removeItem('emailForSignIn');
                return { email, error: null };
            } catch (error) {
                result = { email, error };
                if (error.code !== 'auth/invalid-email') break; // only a different email could help
            }
        }
        return result;
    },

    async sendPasswordReset(email) {
        if (!email) throw new Error('Email required');
        await auth.sendPasswordResetEmail(email.toLowerCase());
    },

    // Attaches an email/password credential to the currently signed-in
    // account (used for phone-only accounts, which have no email in Firebase
    // at all). Firebase enforces one account per email address, so once
    // linked, signing in later with that email - by password or by magic
    // link, both use the same underlying 'password' provider - resolves to
    // this same account instead of creating a separate, disconnected one.
    async linkEmail(email, password) {
        await auth.linkEmailPassword(email.toLowerCase(), password);
    },

    // A new person's invite code: puts their email on the invite list (functions/lib/invite-codes.js).
    async redeemInvite(code, email, turnstileToken) {
        let response;
        try {
            response = await fetch(this.phoneApiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'redeem_invite', code, email, turnstileToken }),
            });
        } catch {
            throw new Error('Could not reach TransitStats. Please check your connection and try again.');
        }
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Could not use that invite code.');
        return data;
    },

    async requestPhoneCode(phoneNumber, turnstileToken) {
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 15000);
        let response;
        try {
            response = await fetch(this.phoneApiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'request_otp', phoneNumber, turnstileToken }),
                signal: controller.signal,
            });
        } catch (error) {
            if (error.name === 'AbortError') throw new Error('The request took too long. Please try again.');
            throw new Error('Could not reach TransitStats. Please check your connection and try again.');
        } finally {
            window.clearTimeout(timeout);
        }
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Could not send a verification code.');
        return data;
    },

    // Settings → Account actions (delete account, link/unlink phone). The
    // server acts only on the uid in this ID token.
    async accountAction(action, payload = {}, url = this.phoneApiUrl) {
        const user = auth.currentUser;
        if (!user) throw new Error('Please sign in again.');
        const token = await user.getIdToken();
        let response;
        try {
            response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ ...payload, action }),
            });
        } catch {
            throw new Error('Could not reach TransitStats. Please check your connection and try again.');
        }
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
        return data;
    },

    async deleteAccount() {
        return this.accountAction('delete_account', {}, this.deleteAccountUrl);
    },

    async verifyPhoneCode(phoneNumber, code) {
        const response = await fetch(this.phoneApiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'verify_otp', phoneNumber, code })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'That code could not be verified.');
        if (!data.token) throw new Error('Verification succeeded but sign-in could not be completed.');
        await authPersistenceReady;
        await auth.signInWithCustomToken(data.token);
        track('login_done', { method: 'phone' }); // before the next await: the page may be moving on
        await this.syncSharedSession(auth.currentUser);
        return data;
    },

    _recordSharedSessionSync(ok, extra = {}) {
        try {
            localStorage.setItem(SHARED_SESSION_SYNC_KEY, JSON.stringify({
                ok: Boolean(ok),
                at: new Date().toISOString(),
                ...extra,
            }));
        } catch {
            // Diagnostics only — never block auth on storage failures.
        }
    },

    getLastSharedSessionSync() {
        try {
            return JSON.parse(localStorage.getItem(SHARED_SESSION_SYNC_KEY) || 'null');
        } catch {
            return null;
        }
    },

    // Syncs can now run in the background, so they are tracked: signOut waits for them
    // so a late cookie POST can never land after the DELETE and resurrect the session.
    _pendingSyncs: new Set(),
    _syncAborts: new Set(),
    _signingOut: false,

    syncSharedSession(user = auth.currentUser) {
        // Nothing may mint a cookie once sign-out has started.
        if (!user || this._signingOut) return Promise.resolve(false);
        const controller = new AbortController();
        this._syncAborts.add(controller);
        const pending = this._syncSharedSessionNow(user, controller);
        this._pendingSyncs.add(pending);
        const forget = () => {
            this._pendingSyncs.delete(pending);
            this._syncAborts.delete(controller);
        };
        pending.then(forget, forget);
        return pending;
    },

    async _syncSharedSessionNow(user, controller) {
        // A sync only ever mints a cookie for the user it started for.
        const stillCurrent = () => !this._signingOut && auth.currentUser?.uid === user.uid;
        let lastError;
        let lastStatus = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
                if (!stillCurrent()) return false;
                // Always force-refresh: a cached token near expiry can mint a
                // cookie that dies while the tab is idle overnight.
                const idToken = await withTimeout(user.getIdToken(true), SHARED_SESSION_TIMEOUT_MS);
                if (!stillCurrent()) return false;
                const response = await fetchWithTimeout(this.sharedSessionUrl, {
                    method: 'POST',
                    credentials: 'include',
                    headers: { Authorization: `Bearer ${idToken}` }
                }, SHARED_SESSION_TIMEOUT_MS, controller);
                lastStatus = response.status;
                if (!response.ok) throw new Error(`Shared session request failed (${response.status})`);
                this._recordSharedSessionSync(true, { status: response.status, attempt: attempt + 1 });
                return true;
            } catch (error) {
                lastError = error;
                if (!stillCurrent()) break;
                if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
            }
        }

        // SSO is additive: a surface can still use its local Firebase session
        // while a not-yet-deployed or unavailable handoff endpoint recovers.
        this._recordSharedSessionSync(false, {
            status: lastStatus,
            error: lastError?.message || 'unknown error',
        });
        console.warn('Shared session unavailable:', lastError?.message || 'unknown error');
        return false;
    },

    /**
     * Keep the shared-session cookie alive while a signed-in tab sits open.
     * Idle Firebase IndexedDB often comes back empty after overnight suspend;
     * a fresh cookie is the only backstop on the next refresh.
     */
    startSharedSessionKeepAlive(user = auth.currentUser) {
        if (this._keepAliveBound || typeof window === 'undefined') return;
        this._keepAliveBound = true;

        const sync = () => {
            const current = auth.currentUser || user;
            if (!current) return;
            const now = Date.now();
            if (now - this._lastKeepAliveSyncAt < SHARED_SESSION_MIN_INTERVAL_MS) return;
            this._lastKeepAliveSyncAt = now;
            void this.syncSharedSession(current);
        };

        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') sync();
        });
        window.addEventListener('focus', sync);
        this._keepAliveTimer = window.setInterval(sync, SHARED_SESSION_REFRESH_MS);
    },

    async restoreSharedSession() {
        if (auth.currentUser) return auth.currentUser;
        if (!this._restorePromise) {
            this._restorePromise = (async () => {
                this.lastRestoreFoundNoSession = false;
                try {
                    const response = await fetch(this.sharedSessionUrl, { credentials: 'include' });
                    if (!response.ok) {
                        this.lastRestoreFoundNoSession = [401, 403, 404].includes(response.status);
                        return null;
                    }
                    // A 200 that isn't JSON (the Vite dev server answers unknown paths with
                    // index.html) is not the session API: definitely no session here.
                    if (!(response.headers?.get?.('content-type') || '').includes('json')) {
                        this.lastRestoreFoundNoSession = true;
                        return null;
                    }
                    const data = await response.json();
                    if (!data.token) {
                        this.lastRestoreFoundNoSession = true;
                        return null;
                    }
                    await auth.signInWithCustomToken(data.token);
                    return auth.currentUser;
                } catch (error) {
                    return null;
                }
            })().finally(() => {
                this._restorePromise = null;
            });
        }
        return this._restorePromise;
    },

    async clearSharedSession() {
        try {
            await fetchWithTimeout(this.sharedSessionUrl, {
                method: 'DELETE',
                credentials: 'include'
            }, SIGN_OUT_SYNC_WAIT_MS);
        } catch (error) {
            console.warn('Shared session could not be cleared:', error.message);
        }
    },

    async signOut() {
        console.warn('[auth] Signing out current session.', { path: window.location.pathname });
        // From here no sync may start or finish minting a cookie.
        this._signingOut = true;
        try {
            this._syncAborts.forEach(controller => controller.abort());
            // Let in-flight syncs settle so the DELETE is the last word, but never hang sign-out on a stalled network.
            await Promise.race([
                Promise.allSettled([...this._pendingSyncs]),
                new Promise(resolve => setTimeout(resolve, SIGN_OUT_SYNC_WAIT_MS)),
            ]);
            await this.clearSharedSession();
            // The map's remembered view points at this rider's area.
            try {
                localStorage.removeItem('transitstats-map-last-view');
                if (auth.currentUser) localStorage.removeItem(`ts_my_map_${auth.currentUser.uid}`);
            } catch { /* storage unavailable */ }
            return await auth.signOut();
        } finally {
            this._signingOut = false;
        }
    },

    getErrorMessage(code) {
        switch (code) {
            case 'auth/wrong-password':
            case 'auth/user-not-found': return 'Incorrect email or password.';
            case 'auth/invalid-email': return 'Invalid email address.';
            case 'auth/user-disabled': return 'Account disabled.';
            case 'auth/email-already-in-use':
            case 'auth/credential-already-in-use': return 'That email is already linked to a different account.';
            case 'auth/weak-password': return 'Choose a stronger password (at least 6 characters).';
            case 'auth/requires-recent-login': return 'Please sign in again before linking an email.';
            default: return 'Authentication failed. Please try again.';
        }
    }
};
