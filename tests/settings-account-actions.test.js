import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../js/firebase.js', () => ({
    auth: { currentUser: null },
    serverTimestamp: () => 'TS',
    db: { collection: () => ({}) },
}));
vi.mock('../js/presto/importer.js', () => ({ initPrestoImporter: vi.fn() }));
vi.mock('../js/shared/icons.js', () => ({ refreshIcons: vi.fn() }));

import { panelMarkup } from '../js/settings/panel.js';
import { phoneRowAction, setupAccountSettings } from '../js/settings/account.js';
import { Auth } from '../js/auth.js';
import { armTwoTap } from '../js/settings/delete-account-flow.js';

function paneOf(id) {
    return document.getElementById(id)?.closest('[data-settings-pane]')?.dataset.settingsPane;
}

describe('Settings → Account actions', () => {
    beforeEach(() => {
        document.body.innerHTML = panelMarkup();
        vi.useFakeTimers();
    });
    afterEach(() => vi.useRealTimers());

    it('puts Download and Delete account on the Account tab', () => {
        expect(paneOf('btn-download-data')).toBe('account');
        expect(paneOf('btn-delete-account')).toBe('account');
        expect(document.getElementById('btn-delete-account').classList.contains('settings-danger-action')).toBe(true);
    });

    it('Log out is on the Account tab and takes one click', async () => {
        // Never finishes, so the page doesn't try to navigate.
        const signOut = vi.spyOn(Auth, 'signOut').mockReturnValue(new Promise(() => {}));
        setupAccountSettings({ user: { email: 'a@b.ca' }, isAdmin: false, profile: { data: {} } });
        const button = document.getElementById('btn-settings-logout');
        expect(paneOf('btn-settings-logout')).toBe('account');
        button.click();
        expect(button.textContent).toBe('Logging out…');
        expect(button.disabled).toBe(true);
        expect(signOut).toHaveBeenCalledTimes(1);
        signOut.mockRestore();
    });

    it('needs a second tap within 3 seconds', async () => {
        const button = document.getElementById('btn-delete-account');
        const onConfirm = vi.fn();
        armTwoTap(button, { label: 'Delete', onConfirm });

        button.click();
        expect(button.textContent).toBe('Tap again to confirm');
        expect(button.classList.contains('confirming')).toBe(true);
        expect(onConfirm).not.toHaveBeenCalled();

        vi.advanceTimersByTime(3001);
        expect(button.textContent).toBe('Delete');
        button.click(); // arms again, does not run
        expect(onConfirm).not.toHaveBeenCalled();

        button.click();
        await Promise.resolve();
        expect(onConfirm).toHaveBeenCalledTimes(1);
        expect(button.textContent).toBe('Delete');
    });

    it('offers Link or Unlink on the phone row, never for a sign-in phone or a phone-only account', () => {
        expect(paneOf('btn-link-phone')).toBe('account');
        expect(paneOf('btn-unlink-phone')).toBe('account');
        expect(paneOf('link-phone-turnstile')).toBe('account');
        const masked = { linkedPhoneMasked: '(•••) •••-0101' };
        expect(phoneRowAction({ authPhone: null, profile: {}, email: 'a@b.c' })).toBe('link');
        expect(phoneRowAction({ authPhone: null, profile: masked, email: 'a@b.c' })).toBe('unlink');
        expect(phoneRowAction({ authPhone: null, profile: masked, email: null })).toBe(null);
        expect(phoneRowAction({ authPhone: '+15195550101', profile: masked, email: 'a@b.c' })).toBe(null);
    });
});

describe('the password row', () => {
    it('is only for accounts with a password, and stays when the record is missing', async () => {
        const { hasPassword } = await import('../js/settings/account.js');
        expect(hasPassword({ reloadUserInfo: { emailLinkSignin: true } })).toBe(false);
        expect(hasPassword({ reloadUserInfo: { passwordHash: 'x' } })).toBe(true);
        expect(hasPassword({})).toBe(true);
    });
});
