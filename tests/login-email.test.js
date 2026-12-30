// @vitest-environment jsdom
import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fb = vi.hoisted(() => ({ currentUser: null, isSignInWithEmailLink: vi.fn(), onAuthStateChanged: vi.fn() }));
const Auth = vi.hoisted(() => ({
    sendMagicLink: vi.fn(), redeemInvite: vi.fn(), signInFromLink: vi.fn(),
    requestPhoneCode: vi.fn(), checkWhitelist: vi.fn(), signOut: vi.fn(), syncSharedSession: vi.fn(), restoreSharedSession: vi.fn(),
}));
const turnstile = vi.hoisted(() => ({ getToken: vi.fn() }));
vi.mock('../js/firebase.js', () => ({ auth: fb }));
vi.mock('../js/auth.js', () => ({ Auth }));
vi.mock('../js/shared/error-report.js', () => ({}));
vi.mock('../js/shared/icons.js', () => ({ refreshIcons: vi.fn() }));
vi.mock('../js/shared/turnstile.js', () => ({ createTurnstileClient: () => ({ getToken: turnstile.getToken, load: async () => {} }) }));

const $ = id => document.getElementById(id);
const status = () => $('auth-status').textContent;
// What the card says once a link is sent, or null while the form is showing.
const sent = () => (hidden('auth-sent-step') ? null : $('auth-sent-message').textContent);
const loginSent = email => `If ${email} has an account, its sign-in link is on the way. New here? Use your invite code.`;
const joinSent = email => `We sent a sign-in link to ${email}`;
const hidden = id => $(id).classList.contains('hidden');

const loading = () => document.documentElement.classList.contains('link-pending');
const failure = code => ({ email: 'a@example.com', error: { code } });

async function open(address, { link = false, signIn = async () => ({ email: null, error: null }) } = {}) {
    vi.resetModules();
    vi.clearAllMocks();
    window.history.replaceState({}, '', address);
    document.body.innerHTML = /<dialog[\s\S]*<\/dialog>/.exec(fs.readFileSync('index.html', 'utf8'))[0];
    $('sign-in').open = true; // a closed dialog can't take focus
    fb.currentUser = { uid: 'u1', email: 'a@example.com' };
    fb.isSignInWithEmailLink.mockReturnValue(link);
    document.documentElement.className = '';
    Auth.sendMagicLink.mockResolvedValue();
    let tokens = 0;
    turnstile.getToken.mockImplementation(async () => `token-${tokens += 1}`); // each works once
    Auth.redeemInvite.mockResolvedValue({ success: true });
    Auth.signInFromLink.mockImplementation(signIn);
    window.gtag = vi.fn();
    await import('../js/pages/login.js');
}

beforeEach(() => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline'))));

describe('logging in by email', () => {
    it('emails a link that comes back to the page the rider wanted', async () => {
        await open('/?next=%2Fpass', 'token-1');
        $('auth-phone').value = 'a@example.com';
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(sent()).toBe(loginSent('a@example.com')));
        expect(Auth.sendMagicLink).toHaveBeenCalledWith('a@example.com', '/?next=%2Fpass', 'token-1');
    });

    it('texts a code when the same field holds a phone number', async () => {
        await open('/');
        Auth.requestPhoneCode.mockResolvedValue({ isAdmin: true });
        $('auth-phone').value = '519 555 0143';
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(Auth.requestPhoneCode).toHaveBeenCalledWith('+15195550143', 'token-1'));
        expect(Auth.sendMagicLink).not.toHaveBeenCalled();
    });

    it('sends a person with an invite code to the welcome page', async () => {
        await open('/');
        $('btn-auth-invite-mode').click();
        $('auth-invite-code').value = 'CODE';
        $('auth-phone').value = 'a@example.com';
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(Auth.sendMagicLink).toHaveBeenCalledWith('a@example.com', '/?next=%2Fwelcome', 'token-2'));
    });

    it('shows only the loading screen until the app opens', async () => {
        const location = { href: '', search: '', replace: vi.fn() };
        let finish;
        Auth.checkWhitelist.mockResolvedValue({ allowed: true });
        await open('/?next=%2Fpass&oobCode=x', { link: true, signIn: () => new Promise((resolve) => { finish = resolve; }) });
        await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
        expect(loading()).toBe(true);
        expect(window.location.search).toBe('?next=%2Fpass');
        vi.stubGlobal('location', location);
        finish({ email: 'a@example.com', error: null });
        await vi.waitFor(() => expect(location.replace).toHaveBeenCalledWith('/pass'));
        vi.unstubAllGlobals();
        expect(Auth.syncSharedSession).toHaveBeenCalled();
        expect(loading()).toBe(true);
        // Firebase announcing the new user must not send them anywhere else.
        await vi.waitFor(() => expect(fb.onAuthStateChanged).toHaveBeenCalled());
        fb.onAuthStateChanged.mock.calls[0][0]({ uid: 'u1' });
        expect(status()).toBe('');
    });

    it('asks for the email when nobody knows whose link it is, then uses the original link', async () => {
        await open('/?next=%2Fpass&oobCode=x', { link: true });
        const url = `${window.location.origin}/?next=%2Fpass&oobCode=x`;
        await vi.waitFor(() => expect(loading()).toBe(false));
        expect($('auth-heading').textContent).toBe('Confirm your email');
        expect(hidden('auth-email-step')).toBe(false);
        expect(window.location.search).toBe('?next=%2Fpass');
        Auth.signInFromLink.mockResolvedValue({ email: 'wrong@example.com', error: { code: 'auth/invalid-email' } });
        $('auth-email').value = 'wrong@example.com';
        $('btn-auth-email-login').click();
        await vi.waitFor(() => expect(status()).toBe("That isn't the email this link was sent to."));
        expect(Auth.signInFromLink).toHaveBeenLastCalledWith(url, 'wrong@example.com');
        expect($('btn-auth-email-login').textContent).toContain('Log in');
    });

    it('keeps the link and the email ready after a failed connection', async () => {
        await open('/?oobCode=x', { link: true, signIn: async () => failure('auth/network-request-failed') });
        await vi.waitFor(() => expect(loading()).toBe(false));
        expect(status()).toContain('Could not reach TransitStats');
        expect($('auth-email').value).toBe('a@example.com');
        $('btn-auth-email-login').click();
        expect(Auth.signInFromLink).toHaveBeenLastCalledWith(`${window.location.origin}/?oobCode=x`, 'a@example.com');
    });

    it('turns away an email nobody invited, and says why', async () => {
        Auth.checkWhitelist.mockResolvedValue({ allowed: false });
        await open('/?oobCode=x', { link: true, signIn: async () => ({ email: 'a@example.com', error: null }) });
        await vi.waitFor(() => expect(status()).toContain("isn't on TransitStats yet"));
        expect(Auth.signOut).toHaveBeenCalled();
        expect(Auth.syncSharedSession).not.toHaveBeenCalled();
        expect(hidden('auth-phone-step')).toBe(false);
        await vi.waitFor(() => expect(loading()).toBe(false));
    });

    it('offers a new link when the old one is used up', async () => {
        await open('/?oobCode=x', { link: true, signIn: async () => failure('auth/invalid-action-code') });
        await vi.waitFor(() => expect(status()).toContain('expired or was already used'));
        await vi.waitFor(() => expect(loading()).toBe(false));
        expect($('auth-phone').value).toBe('a@example.com');
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(Auth.sendMagicLink).toHaveBeenCalledWith('a@example.com', '/?next=%2Fdashboard', 'token-1'));
    });
});

const button = () => $('btn-auth-request-code').textContent.trim();
const joining = () => $('auth-phone-step').classList.contains('is-joining');

describe('the invite code box', () => {
    const enter = id => $(id).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    it('opens and closes on the same card, keeping what was typed', async () => {
        await open('/');
        expect(joining()).toBe(false);
        expect(button()).toBe('Log in');
        $('btn-auth-invite-mode').click();
        expect(joining()).toBe(true);
        expect(button()).toBe('Join');
        expect($('auth-phone').placeholder).toBe('Email');
        expect($('auth-phone-label').textContent).toBe('Email');
        expect($('btn-auth-invite-mode').getAttribute('aria-expanded')).toBe('true');
        expect($('auth-heading').textContent).toBe('Get started or log in');
        expect(document.activeElement.id).toBe('auth-phone');
        $('auth-phone').value = 'a@example.com';
        $('btn-auth-invite-back').click();
        expect(joining()).toBe(false);
        expect(button()).toBe('Log in');
        expect($('auth-phone').value).toBe('a@example.com');
        expect($('auth-phone').placeholder).toBe('Phone or email');
        expect($('auth-phone-label').textContent).toBe('Phone or email');
        expect($('btn-auth-invite-mode').getAttribute('aria-expanded')).toBe('false');
        $('btn-auth-invite-mode').click();
        expect($('auth-phone').value).toBe('a@example.com');
        expect(document.activeElement.id).toBe('auth-invite-code');
    });

    it.each(['btn-auth-request-code', 'auth-phone', 'auth-invite-code'])('joins once with the code and email from %s, and only then sends the link', async (from) => {
        await open('/');
        let finish;
        Auth.redeemInvite.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
        $('btn-auth-invite-mode').click();
        $('auth-phone').value = 'a@example.com';
        $('auth-invite-code').value = 'CODE';
        const send = () => (from.startsWith('btn') ? $(from).click() : enter(from));
        send();
        send();
        expect($('btn-auth-invite-back').disabled).toBe(true);
        expect(button()).toBe('Checking…');
        await vi.waitFor(() => expect(Auth.redeemInvite).toHaveBeenCalledWith('CODE', 'a@example.com', 'token-1'));
        expect(Auth.sendMagicLink).not.toHaveBeenCalled();
        finish({ success: true });
        await vi.waitFor(() => expect(sent()).toBe(joinSent('a@example.com')));
        expect(Auth.redeemInvite).toHaveBeenCalledTimes(1);
        expect(Auth.sendMagicLink).toHaveBeenCalledTimes(1);
        expect(Auth.requestPhoneCode).not.toHaveBeenCalled();
        expect($('btn-auth-invite-back').disabled).toBe(false);
        expect(button()).toBe('Join');
    });

    it('works on a second try when the link failed after the code was taken', async () => {
        await open('/');
        // The second bot check came back empty, so the server refused to send the link.
        turnstile.getToken.mockResolvedValueOnce('token-a').mockResolvedValueOnce('');
        Auth.sendMagicLink.mockRejectedValueOnce(new Error('Security check failed. Please refresh the page and try again.'));
        $('btn-auth-invite-mode').click();
        $('auth-phone').value = 'a@example.com';
        $('auth-invite-code').value = 'CODE';
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(status()).toContain('Security check failed'));
        expect(Auth.sendMagicLink).toHaveBeenLastCalledWith('a@example.com', '/?next=%2Fwelcome', '');
        expect(button()).toBe('Join');
        expect($('btn-auth-request-code').disabled).toBe(false);
        expect($('auth-invite-code').value).toBe('CODE');

        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(sent()).toBe(joinSent('a@example.com')));
        expect(Auth.redeemInvite).toHaveBeenCalledTimes(2);
        expect(Auth.sendMagicLink).toHaveBeenLastCalledWith('a@example.com', '/?next=%2Fwelcome', 'token-2');
    });

    it('sends no link when the code is turned down', async () => {
        await open('/');
        Auth.redeemInvite.mockRejectedValue(new Error('That invite code has been used up.'));
        $('btn-auth-invite-mode').click();
        $('auth-phone').value = 'a@example.com';
        $('auth-invite-code').value = 'CODE';
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(status()).toBe('That invite code has been used up.'));
        expect(Auth.sendMagicLink).not.toHaveBeenCalled();
        expect($('btn-auth-request-code').disabled).toBe(false);
        expect(button()).toBe('Join');
    });

    it.each([['519 555 0143', 'CODE'], ['', 'CODE'], ['a@example.com', '']])('sends nothing for "%s" and code "%s"', async (email, code) => {
        await open('/');
        $('btn-auth-invite-mode').click();
        $('auth-phone').value = email;
        $('auth-invite-code').value = code;
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(status()).toBe('Enter your invite code and email.'));
        for (const send of [Auth.redeemInvite, Auth.sendMagicLink, Auth.requestPhoneCode]) expect(send).not.toHaveBeenCalled();
    });

    it('goes back to plain log-in once closed, by email or phone', async () => {
        for (const typed of ['a@example.com', '519 555 0143']) {
            await open('/');
            Auth.requestPhoneCode.mockResolvedValue({ isAdmin: true });
            $('btn-auth-invite-mode').click();
            $('auth-phone').value = typed;
            $('auth-invite-code').value = 'CODE';
            $('btn-auth-invite-back').click();
            $('btn-auth-request-code').click();
            const sent = typed.includes('@') ? Auth.sendMagicLink : Auth.requestPhoneCode;
            await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
            expect(Auth.redeemInvite).not.toHaveBeenCalled();
        }
    });

    it("lifts a phone number's wait while open, and brings it back when closed", async () => {
        await open('/');
        const { persistPhoneCooldown, clearPhoneCooldown } = await import('../js/shared/phone-cooldown.js');
        persistPhoneCooldown('+15195550143');
        $('auth-phone').value = '519 555 0143';
        $('auth-phone').dispatchEvent(new Event('input'));
        expect($('btn-auth-request-code').disabled).toBe(true);
        $('btn-auth-invite-mode').click();
        expect($('btn-auth-request-code').disabled).toBe(false);
        expect(button()).toBe('Join');
        $('btn-auth-invite-back').click();
        expect(button()).toMatch(/^Try again in \d+s$/);
        clearPhoneCooldown('+15195550143');
        await vi.waitFor(() => expect(button()).toBe('Log in'), { timeout: 2500 }); // the next tick of the wait
        expect($('btn-auth-request-code').disabled).toBe(false);
    });
});

describe('sending from the log-in box', () => {
    it('says the same thing after sending a link, whoever the email belongs to', async () => {
        const said = [];
        for (const email of ['member@example.com', 'stranger@example.com']) {
            await open('/');
            $('auth-phone').value = email;
            $('btn-auth-request-code').click();
            await vi.waitFor(() => expect(sent()).toBe(loginSent(email)));
            said.push($('sign-in').textContent.replace(email, 'EMAIL'));
        }
        expect(said[1]).toBe(said[0]);
        expect(Auth.checkWhitelist).not.toHaveBeenCalled();
    });

    it('holds the invite button while a code is being sent', async () => {
        await open('/');
        let fail;
        Auth.requestPhoneCode.mockReturnValue(new Promise((resolve, reject) => { fail = reject; }));
        $('auth-phone').value = '519 555 0143';
        $('btn-auth-request-code').click();
        expect($('btn-auth-invite-mode').disabled).toBe(true);
        await vi.waitFor(() => expect(fail).toBeTypeOf('function'));
        fail(new Error('No luck'));
        await vi.waitFor(() => expect($('btn-auth-invite-mode').disabled).toBe(false));
        expect(button()).toBe('Log in');
    });

    it('goes back to Log in when an email link fails to send', async () => {
        await open('/');
        Auth.sendMagicLink.mockRejectedValue(new Error('offline'));
        $('auth-phone').value = 'a@example.com';
        $('btn-auth-request-code').click();
        expect(button()).toBe('Sending…');
        await vi.waitFor(() => expect(status()).toContain('Could not send the link'));
        await vi.waitFor(() => expect(button()).toBe('Log in'));
    });
});

describe('once the link is sent', () => {
    const junkShown = () => !$('auth-sent-junk').closest('.hidden');

    const formShown = () => !hidden('auth-phone-step') && hidden('auth-sent-step') && !hidden('auth-turnstile')
        && $('auth-heading').textContent === 'Get started or log in';

    async function send({ code = '', email = 'a@example.com' } = {}) {
        await open('/');
        if (code) $('btn-auth-invite-mode').click();
        $('auth-invite-code').value = code;
        $('auth-phone').value = email;
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(sent()).toBe((code ? joinSent : loginSent)(email)));
    }

    it.each(['', 'CODE'])('swaps the form for the message, and moves focus to it (code "%s")', async (code) => {
        await send({ code });
        expect($('auth-heading').textContent).toBe('Check your email');
        expect(sent()).toBe(code ? 'We sent a sign-in link to a@example.com'
            : 'If a@example.com has an account, its sign-in link is on the way. New here? Use your invite code.');
        for (const id of ['auth-phone-step', 'auth-email-step', 'auth-code-step', 'auth-turnstile', 'auth-status']) expect(hidden(id), id).toBe(true);
        expect(document.activeElement.id).toBe('auth-sent-step');
        expect($('auth-sent-junk').textContent).toBe('Not there? Check your junk folder or use a different email.');
        expect($('auth-sent-junk').contains($('btn-auth-other-email'))).toBe(true);
        expect($('btn-auth-other-email').type).toBe('button');
        expect(junkShown()).toBe(true);
    });

    it.each(['', 'CODE'])('brings the form back as it was, and sends again with a new bot check (code "%s")', async (code) => {
        await send({ code });
        const used = turnstile.getToken.mock.calls.length;
        $('btn-auth-other-email').click();
        expect(formShown()).toBe(true);
        expect(junkShown()).toBe(false);
        expect(joining()).toBe(Boolean(code));
        expect(button()).toBe(code ? 'Join' : 'Log in');
        expect($('auth-phone').value).toBe('a@example.com');
        expect($('auth-invite-code').value).toBe(code);
        expect(document.activeElement.id).toBe('auth-phone');

        $('auth-phone').value = 'b@example.com';
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(sent()).toBe((code ? joinSent : loginSent)('b@example.com')));
        expect(Auth.sendMagicLink).toHaveBeenLastCalledWith('b@example.com', expect.any(String), `token-${used * 2}`);
    });

    it.each([true, false])('uses the right words after switching mode (Join first: %s)', async (joinFirst) => {
        await send({ code: joinFirst ? 'CODE' : '' });
        $('btn-auth-other-email').click();
        $(joinFirst ? 'btn-auth-invite-back' : 'btn-auth-invite-mode').click();
        $('auth-invite-code').value = 'CODE';
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(sent()).toBe((joinFirst ? loginSent : joinSent)('a@example.com')));
    });

    it.each(['', 'CODE'])('shows the email as plain text (code "%s")', async (code) => {
        // Log in only accepts something shaped like an email, which this still is.
        const nasty = '<img/src=x>@example.com';
        await send({ code, email: nasty });
        expect($('auth-sent-step').querySelector('img')).toBe(null);
    });

    it.each(['', 'CODE'])('keeps the form when the send fails (code "%s")', async (code) => {
        await open('/');
        Auth.sendMagicLink.mockRejectedValue(new Error('No luck'));
        if (code) $('btn-auth-invite-mode').click();
        $('auth-invite-code').value = code;
        $('auth-phone').value = 'a@example.com';
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(hidden('auth-status')).toBe(false));
        expect(formShown()).toBe(true);
    });

    it('opens on the form again after closing', async () => {
        await send();
        $('sign-in').open = false;
        $('sign-in').dispatchEvent(new Event('close'));
        expect(formShown()).toBe(true);
    });

    it('stays on the form when closed before the send finishes', async () => {
        await open('/');
        let finish;
        Auth.sendMagicLink.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
        $('auth-phone').value = 'a@example.com';
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(Auth.sendMagicLink).toHaveBeenCalled());
        $('sign-in').open = false;
        finish();
        await vi.waitFor(() => expect(button()).toBe('Log in'));
        expect(formShown()).toBe(true);
    });
});

describe('an invite link', () => {
    it('opens the card with the code in, ready for the email, and sends nothing', async () => {
        await open('/?code=%20TEST-1234%20');
        expect(joining()).toBe(true);
        expect(button()).toBe('Join');
        expect($('auth-phone').placeholder).toBe('Email');
        expect($('auth-invite-code').value).toBe('TEST-1234');
        expect(document.activeElement.id).toBe('auth-phone');
        expect(Auth.redeemInvite).not.toHaveBeenCalled();
        expect(Auth.sendMagicLink).not.toHaveBeenCalled();
    });

    it('treats the code as plain text and caps its length', async () => {
        const nasty = `"><img src=x onerror=alert(1)>${'A'.repeat(500)}`;
        await open(`/?code=${encodeURIComponent(nasty)}`);
        expect($('auth-invite-code').value).toBe(nasty.slice(0, 32));
        expect(document.querySelector('img')).toBe(null);
    });

    it('stays closed when the code is blank', async () => {
        await open('/?code=%20');
        expect(joining()).toBe(false);
    });

    it('never gets in the way of a sign-in link', async () => {
        await open('/?next=%2Fpass&code=TEST-1234&mode=signIn&oobCode=x', { link: true });
        expect($('auth-heading').textContent).toBe('Confirm your email');
        expect(joining()).toBe(false);
        expect(hidden('auth-phone-step')).toBe(true);
        expect(window.location.search).toBe('?next=%2Fpass');
    });

    it('still sends someone already signed in to the dashboard', async () => {
        await open('/?code=TEST-1234');
        const location = { search: window.location.search, href: window.location.href };
        vi.stubGlobal('location', location);
        Auth.checkWhitelist.mockResolvedValue({ allowed: true });
        await fb.onAuthStateChanged.mock.calls[0][0]({ uid: 'u1', getIdToken: async () => 'token' });
        expect(location.href).toBe('/dashboard');
        vi.unstubAllGlobals();
    });
});

// jsdom can't navigate, so the address is stood in for, to see where the page goes.
describe('an invite link opened in a browser with a saved login', () => {
    const user = getIdToken => ({ uid: 'u1', email: 'a@example.com', getIdToken });
    const alive = () => vi.fn().mockResolvedValue('token');
    const dead = code => vi.fn().mockRejectedValue(Object.assign(new Error(code), { code }));
    let address;
    afterEach(() => vi.unstubAllGlobals());

    async function arrive(saved, access = { allowed: true }) {
        await open('/?code=PASS26');
        address = { pathname: '/', search: '?code=PASS26', href: 'stayed' };
        vi.stubGlobal('location', address);
        Auth.checkWhitelist.mockResolvedValue(access);
        Auth.restoreSharedSession.mockResolvedValue(null);
        document.documentElement.classList.add('auth-pending');
        await fb.onAuthStateChanged.mock.calls[0][0](saved);
    }
    const wentToApp = () => address.href === '/dashboard';
    const stayed = () => {
        expect(address.href).toBe('stayed');
        expect($('auth-invite-code').value).toBe('PASS26');
        expect(document.documentElement.classList.contains('auth-pending')).toBe(false);
    };

    it('stays with the code filled in when the account is gone', async () => {
        await arrive(user(dead('auth/user-token-expired')));
        expect(Auth.signOut).toHaveBeenCalled();
        stayed();
    });

    it('stays with the code filled in when the account is no longer invited', async () => {
        await arrive(user(alive()), { allowed: false });
        expect(Auth.signOut).toHaveBeenCalled();
        stayed();
    });

    it('still asks the invite list when the login cannot be renewed', async () => {
        await arrive(user(dead('auth/invalid-refresh-token')), { allowed: false });
        stayed();
    });

    it('takes a working login to the app', async () => {
        await arrive(user(alive()));
        expect(wentToApp()).toBe(true);
        expect(Auth.signOut).not.toHaveBeenCalled();
    });

    it.each([
        ['the network is down', dead('auth/network-request-failed'), { allowed: false, retryable: true }],
        ['the invite list cannot be read just now', alive(), { allowed: false, retryable: true }],
    ])('never signs out when %s', async (name, getIdToken, access) => {
        await arrive(user(getIdToken), access);
        expect(wentToApp()).toBe(true);
        expect(Auth.signOut).not.toHaveBeenCalled();
    });
});

describe('step counts', () => {
    const join = () => {
        $('btn-auth-invite-mode').click();
        $('auth-phone').value = 'a@example.com';
        $('auth-invite-code').value = 'CODE';
        $('btn-auth-request-code').click();
    };

    it('counts join_link_sent once the code is accepted and the link sent', async () => {
        await open('/');
        join();
        await vi.waitFor(() => expect(sent()).toBe(joinSent('a@example.com')));
        expect(window.gtag.mock.calls).toEqual([['event', 'join_link_sent']]);
    });

    it('counts login_link_sent with nothing about the account', async () => {
        await open('/');
        $('auth-phone').value = 'a@example.com';
        $('btn-auth-request-code').click();
        await vi.waitFor(() => expect(sent()).toBe(loginSent('a@example.com')));
        expect(window.gtag.mock.calls).toEqual([['event', 'login_link_sent']]);
    });

    it.each(['redeemInvite', 'sendMagicLink'])('counts nothing when %s fails', async failing => {
        await open('/');
        Auth[failing].mockRejectedValue(new Error('no'));
        join();
        await vi.waitFor(() => expect(status()).toBe('no'));
        expect(window.gtag).not.toHaveBeenCalled();
    });
});

describe('counting a finished email sign-in', () => {
    const linkSignIn = allowed => {
        const signIn = async () => ({ email: 'a@example.com', error: null });
        Auth.checkWhitelist.mockResolvedValue({ allowed });
        return open('/?mode=signIn&oobCode=C', { link: true, signIn });
    };

    it('counts login_done once the invite list lets them in', async () => {
        await linkSignIn(true);
        expect(window.gtag.mock.calls).toEqual([['event', 'login_done', { method: 'email' }]]);
    });

    it('counts nothing for an email that is turned away', async () => {
        await linkSignIn(false);
        expect(Auth.signOut).toHaveBeenCalled();
        expect(window.gtag).not.toHaveBeenCalled();
    });
});
