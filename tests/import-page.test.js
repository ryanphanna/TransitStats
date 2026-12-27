import { beforeEach, describe, expect, it, vi } from 'vitest';

const signOut = vi.fn(async () => {});
const checkWhitelist = vi.fn();
const requestPhoneCode = vi.fn(async () => ({ success: true }));
const sendMagicLink = vi.fn(async () => {});
const getToken = vi.fn(async () => 'turnstile-token');
let authListener = null;

vi.mock('../js/firebase.js', () => ({
    auth: {
        isSignInWithEmailLink: () => false,
        onAuthStateChanged: (cb) => { authListener = cb; },
    },
}));
vi.mock('../js/auth.js', () => ({ Auth: { checkWhitelist, signOut, requestPhoneCode, sendMagicLink } }));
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
