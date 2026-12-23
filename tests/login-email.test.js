// @vitest-environment jsdom
import fs from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fb = vi.hoisted(() => ({ currentUser: null, isSignInWithEmailLink: vi.fn(), onAuthStateChanged: vi.fn() }));
const Auth = vi.hoisted(() => ({
    sendMagicLink: vi.fn(), redeemInvite: vi.fn(), savedLinkEmail: vi.fn(), completeMagicLinkSignIn: vi.fn(),
    requestPhoneCode: vi.fn(), checkWhitelist: vi.fn(), signOut: vi.fn(), syncSharedSession: vi.fn(), restoreSharedSession: vi.fn(),
}));
vi.mock('../js/firebase.js', () => ({ auth: fb }));
vi.mock('../js/auth.js', () => ({ Auth }));
vi.mock('../js/shared/error-report.js', () => ({}));
vi.mock('../js/shared/icons.js', () => ({ refreshIcons: vi.fn() }));
vi.mock('../js/shared/turnstile.js', () => ({ createTurnstileClient: () => ({ getToken: async () => 'token', load: async () => {} }) }));

const $ = id => document.getElementById(id);
const status = () => $('auth-status').textContent;
const hidden = id => $(id).classList.contains('hidden');

async function open(address, { link = false, savedEmail = null } = {}) {
    vi.resetModules();
    vi.clearAllMocks();
    window.history.replaceState({}, '', address);
    document.body.innerHTML = /<dialog[\s\S]*<\/dialog>/.exec(fs.readFileSync('index.html', 'utf8'))[0];
    fb.currentUser = { uid: 'u1', email: 'a@example.com' };
    fb.isSignInWithEmailLink.mockReturnValue(link);
    Auth.savedLinkEmail.mockReturnValue(savedEmail);
    Auth.sendMagicLink.mockResolvedValue();
    Auth.redeemInvite.mockResolvedValue({ success: true });
    Auth.completeMagicLinkSignIn.mockResolvedValue();
    await import('../js/pages/login.js');
}

beforeEach(() => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline'))));

describe('logging in by email', () => {
    it('emails a link that comes back to the page the rider wanted', async () => {
        await open('/?next=%2Fpass');
        $('auth-phone').value = 'a@example.com';
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(status()).toBe("Check a@example.com for your sign-in link. New here? You'll need an invite code to join."));
        expect(Auth.sendMagicLink).toHaveBeenCalledWith('a@example.com', '/?next=%2Fpass');
    });

    it('texts a code when the same field holds a phone number', async () => {
        await open('/');
        Auth.requestPhoneCode.mockResolvedValue({ isAdmin: true });
        $('auth-phone').value = '519 555 0143';
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(Auth.requestPhoneCode).toHaveBeenCalledWith('+15195550143', 'token'));
        expect(Auth.sendMagicLink).not.toHaveBeenCalled();
    });

    it('sends a person with an invite code to the welcome page', async () => {
        await open('/');
        $('btn-auth-invite-mode').click();
        $('auth-invite-code').value = 'CODE';
        $('auth-invite-email').value = 'a@example.com';
        $('btn-auth-invite-redeem').click();
        await vi.waitFor(() => expect(Auth.sendMagicLink).toHaveBeenCalledWith('a@example.com', '/?next=%2Fwelcome'));
    });

    it('asks for the email when the link opens in another browser, then uses the original link', async () => {
        await open('/?next=%2Fpass&oobCode=x', { link: true });
        const url = `${window.location.origin}/?next=%2Fpass&oobCode=x`;
        expect($('auth-heading').textContent).toBe('Confirm your email');
        expect(window.location.search).toBe('?next=%2Fpass');
        Auth.completeMagicLinkSignIn.mockRejectedValue({ code: 'auth/invalid-email' });
        $('auth-email').value = 'wrong@example.com';
        $('btn-auth-email-login').click();
        await vi.waitFor(() => expect(status()).toBe("That isn't the email this link was sent to."));
        expect(Auth.completeMagicLinkSignIn).toHaveBeenCalledWith('wrong@example.com', url);
        expect($('btn-auth-email-login').textContent).toContain('Log in');
    });

    it('turns away an email nobody invited, and says why', async () => {
        Auth.checkWhitelist.mockResolvedValue({ allowed: false });
        await open('/?oobCode=x', { link: true, savedEmail: 'a@example.com' });
        await vi.waitFor(() => expect(status()).toContain("isn't on TransitStats yet"));
        expect(Auth.signOut).toHaveBeenCalled();
        expect(Auth.syncSharedSession).not.toHaveBeenCalled();
        expect(hidden('auth-phone-step')).toBe(false);
    });

    it('offers a new link when the old one is used up', async () => {
        await open('/', {});
        vi.resetModules();
        document.body.innerHTML = /<dialog[\s\S]*<\/dialog>/.exec(fs.readFileSync('index.html', 'utf8'))[0];
        fb.isSignInWithEmailLink.mockReturnValue(true);
        Auth.savedLinkEmail.mockReturnValue('a@example.com');
        Auth.completeMagicLinkSignIn.mockRejectedValue({ code: 'auth/invalid-action-code' });
        await import('../js/pages/login.js');
        await vi.waitFor(() => expect(status()).toContain('expired or was already used'));
        expect($('auth-phone').value).toBe('a@example.com');
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(Auth.sendMagicLink).toHaveBeenCalledWith('a@example.com', '/?next=%2Fdashboard'));
    });
});
