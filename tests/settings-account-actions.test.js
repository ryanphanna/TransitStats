import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../js/firebase.js', () => ({
    auth: { currentUser: null },
    serverTimestamp: () => 'TS',
    db: { collection: () => ({}) },
}));
vi.mock('../js/presto-importer.js', () => ({ initPrestoImporter: vi.fn() }));
vi.mock('../js/shared/icons.js', () => ({ refreshIcons: vi.fn() }));

import { armTwoTap, panelMarkup } from '../js/shared/settings-panel.js';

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
});
