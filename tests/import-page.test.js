import { beforeEach, describe, expect, it, vi } from 'vitest';

const signOut = vi.fn(async () => {});
const checkWhitelist = vi.fn();
const requestPhoneCode = vi.fn(async () => ({ success: true }));
const sendMagicLink = vi.fn(async () => {});
const getToken = vi.fn(async () => 'turnstile-token');
const signInFromLink = vi.fn();
const isLink = vi.fn(() => false);
let authListener = null;

vi.mock('../js/firebase.js', () => ({
    auth: {
        isSignInWithEmailLink: isLink,
        onAuthStateChanged: (cb) => { authListener = cb; },
    },
}));
vi.mock('../js/auth.js', () => ({ Auth: { checkWhitelist, signOut, requestPhoneCode, sendMagicLink, signInFromLink } }));
vi.mock('../js/shared/turnstile.js', () => ({
    createTurnstileClient: () => ({ getToken, load: async () => {} }),
}));
vi.mock('../js/presto/importer.js', () => ({ initPrestoImporter: vi.fn() }));
vi.mock('../js/presto/import-request.js', () => ({ initImportRequest: vi.fn() }));

const IDS = [
    'import-email-step', 'import-phone-step', 'import-code-step', 'import-check-email-step',
    'import-denied-step', 'import-loading-step', 'import-active', 'import-denied-message',
    'import-heading', 'import-email', 'btn-import-send-link', 'btn-import-use-email',
    'btn-import-use-phone', 'import-sent-to', 'import-status', 'import-phone', 'import-phone-wrap',
    'btn-import-request-code', 'import-code', 'btn-import-verify-code', 'import-turnstile', 'view-auth',
];

describe('/import page access', () => {
    beforeEach(async () => {
        vi.resetModules();
        signOut.mockClear();
        checkWhitelist.mockReset();
        requestPhoneCode.mockClear();
        getToken.mockClear();
        localStorage.clear();
        document.body.innerHTML = IDS.map(id => `<div id="${id}" class="hidden"></div>`).join('');
        sendMagicLink.mockClear();
        window.history.replaceState({}, '', '/import');
        const { initPrestoImporter } = await import('../js/presto/importer.js');
        initPrestoImporter.mockClear();
        await import('../js/pages/import.js');
    });

    it('opens the importer for any invited user, pilot or not, without signing them out', async () => {
        checkWhitelist.mockResolvedValue({ allowed: true, isAdmin: false, pilot: null });
        await authListener({ uid: 'u1', email: 'a@example.com' });
        const { initPrestoImporter } = await import('../js/presto/importer.js');
        await vi.waitFor(() => expect(initPrestoImporter).toHaveBeenCalled());
        expect(document.getElementById('import-active').classList.contains('hidden')).toBe(false);
        // The compact layout (one-line title, no card heading) is on while importing.
        expect(document.getElementById('view-auth').classList.contains('is-importing')).toBe(true);
        expect(signOut).not.toHaveBeenCalled();
    });

    it('still signs out an account that is not allowed at all', async () => {
        checkWhitelist.mockResolvedValue({ allowed: false, error: 'Access denied.' });
        await authListener({ uid: 'u1', email: 'a@example.com' });
        await vi.waitFor(() => expect(signOut).toHaveBeenCalled());
    });

    it('emails a link that comes back here, with its own Turnstile token', async () => {
        document.getElementById('import-email').value = 'a@example.com';
        document.getElementById('btn-import-send-link').click();
        await vi.waitFor(() => expect(document.getElementById('import-heading').textContent).toBe('Check your email'));
        expect(getToken).toHaveBeenCalledTimes(1);
        expect(sendMagicLink).toHaveBeenCalledWith('a@example.com', '/import', 'turnstile-token');
    });

    it('sends a fresh Turnstile token with a phone code request', async () => {
        document.getElementById('import-phone').value = '5195550143';
        document.getElementById('btn-import-request-code').click();
        await vi.waitFor(() => expect(requestPhoneCode).toHaveBeenCalled());
        expect(getToken).toHaveBeenCalledTimes(1);
        expect(requestPhoneCode).toHaveBeenCalledWith('+15195550143', 'turnstile-token');
    });
});

describe('/import opened from a sign-in link', () => {
    const $ = id => document.getElementById(id);
    const loading = () => document.documentElement.classList.contains('link-pending');
    const click = () => $('btn-import-send-link').click();
    const link = () => `${window.location.origin}/import?mode=signIn&oobCode=x&apiKey=k`;

    async function open(result) {
        vi.resetModules();
        vi.clearAllMocks();
        localStorage.clear();
        authListener = null;
        isLink.mockReturnValue(true);
        signInFromLink.mockResolvedValue(result);
        document.documentElement.className = '';
        document.body.innerHTML = IDS.map(id => `<${/email$/.test(id) ? 'input' : 'div'} id="${id}" class="hidden"></${/email$/.test(id) ? 'input' : 'div'}>`).join('');
        window.history.replaceState({}, '', link());
        await import('../js/pages/import.js');
        await vi.waitFor(() => expect(authListener).toBeTypeOf('function'));
    }

    it('keeps the loading screen up until the importer opens', async () => {
        await open({ email: 'a@example.com', error: null });
        expect(signInFromLink).toHaveBeenCalledWith(link(), undefined);
        expect(window.location.search).toBe('');
        expect(loading()).toBe(true);
        checkWhitelist.mockResolvedValue({ allowed: true });
        await authListener({ uid: 'u1', email: 'a@example.com' });
        expect(loading()).toBe(false);
        expect($('import-active').classList.contains('hidden')).toBe(false);
    });

    it('asks for the email here when nobody knows whose link it is', async () => {
        await open({ email: null, error: null });
        authListener(null);
        expect(loading()).toBe(false);
        expect($('import-heading').textContent).toBe('Confirm your email');
        expect($('btn-import-send-link').textContent).toContain('Log in');
        $('import-email').value = 'a@example.com';
        click();
        await vi.waitFor(() => expect(signInFromLink).toHaveBeenLastCalledWith(link(), 'a@example.com'));
        expect(sendMagicLink).not.toHaveBeenCalled();
    });

    it('can send a new link after an expired one', async () => {
        await open({ email: 'a@example.com', error: { code: 'auth/invalid-action-code' } });
        expect(loading()).toBe(false);
        expect($('import-status').textContent).toContain('expired or was already used');
        expect($('import-heading').textContent).toBe('Sign in to import');
        expect($('import-email').value).toBe('a@example.com');
        click();
        await vi.waitFor(() => expect(sendMagicLink).toHaveBeenCalledWith('a@example.com', '/import', 'turnstile-token'));
    });

    it('tries the same link again after a failed connection', async () => {
        await open({ email: 'a@example.com', error: { code: 'auth/network-request-failed' } });
        expect($('import-status').textContent).toContain('Could not reach TransitStats');
        click();
        await vi.waitFor(() => expect(signInFromLink).toHaveBeenLastCalledWith(link(), 'a@example.com'));
    });
});
