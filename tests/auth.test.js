import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const snapshots = new Map();
const getIdToken = vi.fn(async () => 'fresh-id-token');

vi.mock('../js/firebase.js', () => ({
    auth: {
        get currentUser() {
            return globalThis.__authCurrentUser || null;
        },
        signOut: async () => {},
        signInWithEmailLink: (...args) => globalThis.__signInWithEmailLink(...args),
    },
    authPersistenceReady: Promise.resolve(),
    db: {
        collection(name) {
            return {
                doc(id) {
                    return {
                        async get() {
                            const hit = snapshots.get(`${name}/${id}`);
                            if (hit instanceof Error) throw hit;
                            return hit || {
                                exists: () => false,
                                data: () => undefined,
                            };
                        },
                    };
                },
            };
        },
    },
}));

import { Auth } from '../js/auth.js';

describe('Auth.checkWhitelist', () => {
    beforeEach(() => snapshots.clear());

    it('allows a phone-authenticated user without a profile', async () => {
        await expect(Auth.checkWhitelist(null, 'missing-profile')).resolves.toEqual({
            allowed: true,
            isAdmin: false,
            pilot: null,
        });
    });

    it('reads admin and pilot flags from an existing phone profile', async () => {
        snapshots.set('profiles/admin-user', {
            exists: () => true,
            data: () => ({ isAdmin: true, pilot: 'presto' }),
        });

        await expect(Auth.checkWhitelist(null, 'admin-user')).resolves.toEqual({
            allowed: true,
            isAdmin: true,
            pilot: 'presto',
        });
    });

    it('denies an email that is not on the whitelist', async () => {
        await expect(Auth.checkWhitelist('not-invited@example.com')).resolves.toEqual({
            allowed: false,
            error: 'Access denied. This app is invite-only.',
        });
    });
});

describe('Auth.checkWhitelist permission-denied', () => {
    it('treats a denied read as not allowed, without retrying', async () => {
        const denied = Object.assign(new Error('denied'), { code: 'permission-denied' });
        snapshots.set('allowedUsers/unverified@example.com', denied);
        const result = await Auth.checkWhitelist('unverified@example.com');
        expect(result).toEqual({ allowed: false, error: 'Access denied. This app is invite-only.' });
        expect(result.retryable).toBeUndefined();
    });

    it('renews a stale sign-in token and asks again before saying no', async () => {
        const denied = Object.assign(new Error('denied'), { code: 'permission-denied' });
        const allowed = { exists: () => true, data: () => ({ isAdmin: true }) };
        snapshots.set('allowedUsers/stale@example.com', denied);
        getIdToken.mockClear();
        getIdToken.mockImplementationOnce(async () => { snapshots.set('allowedUsers/stale@example.com', allowed); return 'fresh'; });
        globalThis.__authCurrentUser = { uid: 'u', getIdToken };
        const result = await Auth.checkWhitelist('stale@example.com');
        globalThis.__authCurrentUser = null;
        expect(getIdToken).toHaveBeenCalledWith(true);
        expect(result).toEqual({ allowed: true, isAdmin: true, pilot: null });
    });

    it('still says no when the renewed token is denied too', async () => {
        const denied = Object.assign(new Error('denied'), { code: 'permission-denied' });
        snapshots.set('allowedUsers/notinvited@example.com', denied);
        getIdToken.mockClear();
        globalThis.__authCurrentUser = { uid: 'u', getIdToken };
        const result = await Auth.checkWhitelist('notinvited@example.com');
        globalThis.__authCurrentUser = null;
        expect(getIdToken).toHaveBeenCalledTimes(1);
        expect(result).toEqual({ allowed: false, error: 'Access denied. This app is invite-only.' });
    });

    it('still marks other failures as retryable', async () => {
        snapshots.set('allowedUsers/flaky@example.com', new Error('network'));
        const result = await Auth.checkWhitelist('flaky@example.com');
        expect(result.retryable).toBe(true);
    });
});

describe('Auth.syncSharedSession', () => {
    beforeEach(() => {
        getIdToken.mockClear();
        localStorage.clear();
        globalThis.__authCurrentUser = { uid: 'user_1', getIdToken };
        global.fetch = vi.fn(async () => ({ ok: true, status: 204 }));
    });

    it('always force-refreshes the ID token before minting the cookie', async () => {
        await expect(Auth.syncSharedSession(globalThis.__authCurrentUser)).resolves.toBe(true);
        expect(getIdToken).toHaveBeenCalledWith(true);
        expect(Auth.getLastSharedSessionSync()).toMatchObject({ ok: true, status: 204 });
    });

    it('records a failed sync without throwing', async () => {
        global.fetch = vi.fn(async () => ({ ok: false, status: 500 }));
        await expect(Auth.syncSharedSession(globalThis.__authCurrentUser)).resolves.toBe(false);
        expect(Auth.getLastSharedSessionSync()).toMatchObject({ ok: false, status: 500 });
    });
});

describe('Auth.startSharedSessionKeepAlive', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-10-14T12:00:00Z'));
        localStorage.clear();
        globalThis.__authCurrentUser = { uid: 'user_1', getIdToken };
        global.fetch = vi.fn(async () => ({ ok: true, status: 204 }));
        Auth._keepAliveBound = false;
        Auth._lastKeepAliveSyncAt = 0;
    });

    afterEach(() => {
        window.clearInterval(Auth._keepAliveTimer);
        vi.useRealTimers();
    });

    it('coalesces focus and visibilitychange on one tab return into one session call', async () => {
        Auth.startSharedSessionKeepAlive(globalThis.__authCurrentUser);
        window.dispatchEvent(new Event('focus'));
        document.dispatchEvent(new Event('visibilitychange'));
        await vi.advanceTimersByTimeAsync(0);
        expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('syncs again on a later return and on the 45-minute tick', async () => {
        Auth.startSharedSessionKeepAlive(globalThis.__authCurrentUser);
        window.dispatchEvent(new Event('focus'));
        await vi.advanceTimersByTimeAsync(60 * 1000);
        window.dispatchEvent(new Event('focus'));
        await vi.advanceTimersByTimeAsync(0);
        expect(global.fetch).toHaveBeenCalledTimes(2);

        await vi.advanceTimersByTimeAsync(45 * 60 * 1000);
        expect(global.fetch.mock.calls.length).toBeGreaterThanOrEqual(3);
    });
});

describe('Auth.restoreSharedSession no-session detection', () => {
    beforeEach(() => { globalThis.__authCurrentUser = null; });

    afterEach(() => {
        vi.unstubAllGlobals();
        globalThis.__authCurrentUser = null;
    });

    it('treats a 200 HTML answer (dev server fallback) as a definite no-session', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } })));
        expect(await Auth.restoreSharedSession()).toBeNull();
        expect(Auth.lastRestoreFoundNoSession).toBe(true);
    });

    it('keeps a 5xx as inconclusive so the grace period still applies', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } })));
        expect(await Auth.restoreSharedSession()).toBeNull();
        expect(Auth.lastRestoreFoundNoSession).toBe(false);
    });
});

describe('shared-session sync vs sign-out', () => {
    beforeEach(() => {
        getIdToken.mockClear();
        globalThis.__authCurrentUser = { uid: 'user_1', getIdToken };
    });
    afterEach(() => {
        vi.restoreAllMocks();
        globalThis.__authCurrentUser = null;
    });

    it('signOut waits for an in-flight cookie POST so the DELETE always lands last', async () => {
        const calls = [];
        let releasePost;
        global.fetch = vi.fn((url, init) => {
            calls.push(init.method);
            if (init.method === 'POST') return new Promise(resolve => { releasePost = () => resolve({ ok: true, status: 204 }); });
            return Promise.resolve({ ok: true, status: 204 });
        });
        const sync = Auth.syncSharedSession(globalThis.__authCurrentUser);
        await vi.waitFor(() => expect(calls).toEqual(['POST']));

        const signedOut = Auth.signOut();
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(calls).toEqual(['POST']);

        releasePost();
        await sync;
        await signedOut;
        expect(calls).toEqual(['POST', 'DELETE']);
    });

    it('a sync never mints a cookie for a user who is no longer signed in', async () => {
        global.fetch = vi.fn(async () => ({ ok: true, status: 204 }));
        const user = globalThis.__authCurrentUser;
        getIdToken.mockImplementationOnce(async () => {
            globalThis.__authCurrentUser = { uid: 'user_2', getIdToken };
            return 'token';
        });
        await expect(Auth.syncSharedSession(user)).resolves.toBe(false);
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('refuses to start a cookie sync once sign-out has begun (keep-alive during the DELETE)', async () => {
        let releaseDelete;
        const calls = [];
        global.fetch = vi.fn((url, init) => {
            calls.push(init.method);
            return new Promise(resolve => { releaseDelete = () => resolve({ ok: true, status: 204 }); });
        });
        const signedOut = Auth.signOut();
        await vi.waitFor(() => expect(calls).toEqual(['DELETE']));

        await expect(Auth.syncSharedSession(globalThis.__authCurrentUser)).resolves.toBe(false);
        expect(calls).toEqual(['DELETE']);

        releaseDelete();
        await signedOut;
        expect(Auth._signingOut).toBe(false);
    });

    it('sign-out still completes when the token refresh and network stall', async () => {
        vi.useFakeTimers();
        try {
            getIdToken.mockImplementationOnce(() => new Promise(() => {}));
            // Like the real fetch, a stalled request rejects once its abort signal fires.
            global.fetch = vi.fn((url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))));
            void Auth.syncSharedSession(globalThis.__authCurrentUser);
            const done = vi.fn();
            Auth.signOut().then(done);
            await vi.advanceTimersByTimeAsync(10000);
            expect(done).toHaveBeenCalled();
            expect(Auth._signingOut).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('Auth.sendMagicLink', () => {
    beforeEach(() => localStorage.clear());
    const answer = (status, body) => vi.fn(async () => ({ ok: status === 200, status, json: async () => body }));

    it('asks the server to email the link, and remembers the email as typed', async () => {
        global.fetch = answer(200, { success: true });
        await Auth.sendMagicLink('Rider@Example.com', '/?next=%2Fpass', 'token');
        const [url, init] = global.fetch.mock.calls[0];
        expect(url).toBe(Auth.phoneApiUrl);
        expect(JSON.parse(init.body)).toEqual({
            action: 'request_sign_in_link', email: 'Rider@Example.com', returnPath: '/?next=%2Fpass', turnstileToken: 'token',
        });
        expect(Auth.savedLinkEmail()).toBe('Rider@Example.com');
    });

    it('keeps the code the pages use for a bad email', async () => {
        global.fetch = answer(400, { error: 'Enter a valid email address.', code: 'invalid-email' });
        await expect(Auth.sendMagicLink('x', '/', 'token')).rejects.toMatchObject({ code: 'auth/invalid-email' });
        expect(Auth.savedLinkEmail()).toBe(null);
    });

    it('fails, and remembers nothing, when limited or offline', async () => {
        global.fetch = answer(429, { error: 'Too many sign-in emails. Try again in an hour.' });
        await expect(Auth.sendMagicLink('a@example.com', '/', 'token')).rejects.toThrow('Too many sign-in emails');
        global.fetch = vi.fn(async () => { throw new TypeError('offline'); });
        await expect(Auth.sendMagicLink('a@example.com', '/', 'token')).rejects.toThrow('Could not send the link');
        expect(Auth.savedLinkEmail()).toBe(null);
    });
});

describe('Auth.signInFromLink', () => {
    const LINK = 'https://transitstats.fyi/?next=%2Fpass&mode=signIn&oobCode=CODE-1&apiKey=KEY';
    const wrongEmail = Object.assign(new Error('wrong'), { code: 'auth/invalid-email' });
    let signIn;
    const serverKnows = (email, status = 200) => {
        global.fetch = vi.fn(async () => ({ ok: status === 200, status, json: async () => ({ email }) }));
    };

    beforeEach(() => {
        localStorage.clear();
        signIn = globalThis.__signInWithEmailLink = vi.fn(async () => {});
        serverKnows(null);
    });

    it('uses the email this browser asked with, and asks the server nothing', async () => {
        localStorage.setItem('emailForSignIn', 'a@example.com');
        await expect(Auth.signInFromLink(LINK)).resolves.toEqual({ email: 'a@example.com', error: null });
        expect(signIn).toHaveBeenCalledWith('a@example.com', LINK);
        expect(global.fetch).not.toHaveBeenCalled();
        expect(Auth.savedLinkEmail()).toBe(null);
    });

    it('counts a phone sign-in once the code is accepted, and not a restored session', async () => {
        const firebase = (await import('../js/firebase.js')).auth;
        firebase.signInWithCustomToken = async () => {};
        window.gtag = vi.fn();
        const answer = (ok, body) => { global.fetch = vi.fn(async () => ({ ok, status: ok ? 200 : 400, headers: { get: () => 'application/json' }, json: async () => body })); };
        answer(false, { error: 'Wrong code.' });
        await expect(Auth.verifyPhoneCode('+15195550143', '000000')).rejects.toThrow('Wrong code.');
        answer(true, { token: 'custom' });
        await Auth.restoreSharedSession();
        expect(window.gtag).not.toHaveBeenCalled();
        await Auth.verifyPhoneCode('+15195550143', '123456');
        expect(window.gtag.mock.calls).toEqual([['event', 'login_done', { method: 'phone' }]]);
        delete window.gtag;
        delete firebase.signInWithCustomToken;
    });

    it('asks the server in a new browser', async () => {
        serverKnows('a@example.com');
        await expect(Auth.signInFromLink(LINK)).resolves.toEqual({ email: 'a@example.com', error: null });
        expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ action: 'sign_in_link_email', oobCode: 'CODE-1' });
        expect(signIn).toHaveBeenCalledWith('a@example.com', LINK);
    });

    it("tries the link's own email when this browser saved a different one", async () => {
        localStorage.setItem('emailForSignIn', 'old@example.com');
        serverKnows('a@example.com');
        signIn.mockRejectedValueOnce(wrongEmail);
        await expect(Auth.signInFromLink(LINK)).resolves.toEqual({ email: 'a@example.com', error: null });
        expect(signIn).toHaveBeenCalledTimes(2);
    });

    it('has no email when the server does not know, refuses or cannot be reached', async () => {
        const nobody = { email: null, error: null };
        await expect(Auth.signInFromLink(LINK)).resolves.toEqual(nobody);
        serverKnows('a@example.com', 429);
        await expect(Auth.signInFromLink(LINK)).resolves.toEqual(nobody);
        global.fetch = vi.fn(async () => { throw new TypeError('offline'); });
        await expect(Auth.signInFromLink(LINK)).resolves.toEqual(nobody);
        expect(signIn).not.toHaveBeenCalled();
    });

    it('hands back an expired link or a typed mistake without trying anyone else', async () => {
        serverKnows('b@example.com');
        localStorage.setItem('emailForSignIn', 'a@example.com');
        const expired = Object.assign(new Error('expired'), { code: 'auth/invalid-action-code' });
        signIn.mockRejectedValue(expired);
        await expect(Auth.signInFromLink(LINK)).resolves.toEqual({ email: 'a@example.com', error: expired });
        signIn.mockRejectedValue(wrongEmail);
        await expect(Auth.signInFromLink(LINK, 'typo@example.com')).resolves.toEqual({ email: 'typo@example.com', error: wrongEmail });
        expect(global.fetch).not.toHaveBeenCalled();
    });
});
