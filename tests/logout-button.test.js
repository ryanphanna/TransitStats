import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../js/firebase.js', () => ({
    auth: { currentUser: null },
    serverTimestamp: () => 'TS',
    db: { collection: () => ({}) },
}));
vi.mock('../js/presto/importer.js', () => ({ initPrestoImporter: vi.fn() }));
vi.mock('../js/shared/icons.js', () => ({ refreshIcons: vi.fn() }));

import { initHeader } from '../js/shared/header.js';
import { Auth } from '../js/auth.js';
import { UI } from '../js/ui-utils.js';

describe('Header Log out', () => {
    let button, signOut, location;

    beforeEach(() => {
        vi.useFakeTimers();
        location = { href: '/dashboard' };
        vi.spyOn(window, 'location', 'get').mockReturnValue(location);
        signOut = vi.spyOn(Auth, 'signOut').mockResolvedValue();
        document.body.innerHTML = '<div id="app-root"></div>';
        initHeader();
        button = document.getElementById('btn-header-logout');
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('visibly changes on the first click and resets after 3 seconds', () => {
        button.click();
        expect(button.textContent).toBe('Tap again to confirm');
        expect(button.classList.contains('confirming')).toBe(true);
        expect(button.hasAttribute('aria-label')).toBe(false);
        vi.advanceTimersByTime(3000);
        expect(button.textContent.trim()).toBe('Log out');
        expect(button.classList.contains('confirming')).toBe(false);
        expect(signOut).not.toHaveBeenCalled();
    });

    it('says Logging out…, signs out once and goes home', async () => {
        let finish;
        signOut.mockReturnValue(new Promise(resolve => { finish = resolve; }));
        button.click();
        button.click();
        expect(button.textContent).toBe('Logging out…');
        expect(button.disabled).toBe(true);
        button.click();
        button.dispatchEvent(new MouseEvent('click'));
        expect(signOut).toHaveBeenCalledTimes(1);
        expect(location.href).toBe('/dashboard');
        finish();
        await vi.advanceTimersByTimeAsync(0);
        expect(location.href).toBe('/');
    });

    it('restores the button when sign-out fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const notify = vi.spyOn(UI, 'showNotification').mockImplementation(() => {});
        signOut.mockRejectedValue(new Error('offline'));
        button.click();
        button.click();
        await vi.advanceTimersByTimeAsync(0);
        expect(button.textContent).toBe('Log out');
        expect(button.disabled).toBe(false);
        expect(notify).toHaveBeenCalledWith('Could not log out. Please try again.');
        expect(location.href).toBe('/dashboard');
        button.click();
        expect(button.textContent).toBe('Tap again to confirm');
    });
});
