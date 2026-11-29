import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { deleteAccount, signOut, showNotification, downloadMyData } = vi.hoisted(() => ({
    deleteAccount: vi.fn(),
    signOut: vi.fn(),
    showNotification: vi.fn(),
    downloadMyData: vi.fn(),
}));

vi.mock('../js/auth.js', () => ({ Auth: { deleteAccount, signOut } }));
vi.mock('../js/ui-utils.js', () => ({ UI: { showNotification } }));
vi.mock('../js/shared/data-export.js', () => ({ downloadMyData }));

import { initDeleteAccountFlow } from '../js/settings/delete-account-flow.js';

const q = selector => document.querySelector(selector);
const visibleStep = () => [...document.querySelectorAll('[data-delete-screen]')]
    .find(screen => !screen.classList.contains('hidden'))?.dataset.deleteScreen;

describe('Delete account flow', () => {
    const user = { uid: 'u1' };
    const db = {};
    let onClose;

    beforeEach(() => {
        vi.useFakeTimers();
        document.body.innerHTML = '<div id="flow"></div>';
        onClose = vi.fn();
        deleteAccount.mockReset().mockResolvedValue();
        signOut.mockReset().mockResolvedValue();
        showNotification.mockReset();
        downloadMyData.mockReset().mockResolvedValue();
        initDeleteAccountFlow({ container: q('#flow'), user, db, onClose });
    });
    afterEach(() => vi.useRealTimers());

    it('lists exactly what is deleted on step 1', () => {
        const items = [...document.querySelectorAll('.delete-account-list li')].map(li => li.textContent);
        expect(items).toEqual(['Your trips', 'Imported rides', 'Your profile', 'Phone link', 'Public page']);
        expect(visibleStep()).toBe('0');
        expect(q('.presto-steps li[data-step="0"]').classList.contains('is-current')).toBe(true);
    });

    it('moves between the two steps and cancels', () => {
        q('[data-delete-continue]').click();
        expect(visibleStep()).toBe('1');
        expect(q('.presto-steps li[data-step="0"]').classList.contains('is-done')).toBe(true);
        expect(q('.presto-steps li[data-step="1"]').classList.contains('is-current')).toBe(true);
        q('[data-delete-back]').click();
        expect(visibleStep()).toBe('0');
        q('[data-delete-cancel]').click();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('Download your data first calls the export with the user', async () => {
        q('[data-delete-download]').click();
        await vi.advanceTimersByTimeAsync(0);
        expect(downloadMyData).toHaveBeenCalledWith({ db, user });
        expect(deleteAccount).not.toHaveBeenCalled();
    });

    it('needs a second tap within 3 seconds to delete', async () => {
        q('[data-delete-continue]').click();
        const button = q('[data-delete-confirm]');
        button.click();
        expect(button.textContent).toBe('Tap again to confirm');
        expect(deleteAccount).not.toHaveBeenCalled();

        vi.advanceTimersByTime(3001);
        expect(button.textContent).toBe('Delete my account');
        button.click();
        expect(deleteAccount).not.toHaveBeenCalled();

        button.click();
        await vi.advanceTimersByTimeAsync(0);
        expect(deleteAccount).toHaveBeenCalledTimes(1);
        expect(signOut).toHaveBeenCalledTimes(1);
    });

    it('shows the error and stays on step 2 when deleting fails', async () => {
        deleteAccount.mockRejectedValue(new Error('nope'));
        q('[data-delete-continue]').click();
        const button = q('[data-delete-confirm]');
        button.click();
        button.click();
        await vi.advanceTimersByTimeAsync(0);
        expect(showNotification).toHaveBeenCalledWith('nope');
        expect(signOut).not.toHaveBeenCalled();
        expect(visibleStep()).toBe('1');
        expect(button.disabled).toBe(false);
        expect(button.textContent).toBe('Delete my account');
    });
});
