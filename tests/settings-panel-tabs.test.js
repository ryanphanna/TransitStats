import { describe, expect, it, vi } from 'vitest';

vi.mock('../js/firebase.js', () => ({
    auth: { currentUser: null },
    serverTimestamp: () => 'TS',
    db: { collection: () => ({}) },
}));
vi.mock('../js/presto-importer.js', () => ({ initPrestoImporter: vi.fn() }));
vi.mock('../js/shared/icons.js', () => ({ refreshIcons: vi.fn() }));

import { panelMarkup, resolveSettingsTab, setViewerIsAdmin } from '../js/shared/settings-panel.js';

function paneOf(id) {
    return document.getElementById(id)?.closest('[data-settings-pane]')?.dataset.settingsPane;
}

describe('settings panel tabs', () => {
    document.body.innerHTML = panelMarkup();

    it('has Account, Profile, Preferences, Plan and Import, in that order', () => {
        const tabs = [...document.querySelectorAll('.settings-panel-tab')].map(tab => tab.textContent.trim());
        expect(tabs).toEqual(['Account', 'Profile', 'Preferences', 'Plan', 'Import']);
        const panes = [...document.querySelectorAll('[data-settings-pane]')].map(pane => pane.dataset.settingsPane);
        expect(panes).toEqual(['account', 'profile', 'preferences', 'plan', 'import']);
    });

    it('puts each setting in its new tab, keeping its element id', () => {
        for (const id of ['settings-email', 'settings-phone', 'btn-reset-password']) {
            expect(paneOf(id)).toBe('account');
        }
        for (const id of ['settings-name', 'settings-admin-username', 'settings-public-profile', 'emoji-identity-picker', 'emoji-popover', 'settings-public-link', 'settings-custom-link']) {
            expect(paneOf(id)).toBe('profile');
        }
        for (const id of ['settings-agency-row', 'settings-agency', 'settings-map-stop-mode']) {
            expect(paneOf(id)).toBe('preferences');
        }
        expect(paneOf('settings-plan')).toBe('plan');
        expect(paneOf('presto-import-group')).toBe('import');
    });

    it('shows the Plan tab and opens it for admins only', () => {
        const planTab = document.querySelector('[data-settings-tab="plan"]');
        setViewerIsAdmin(true);
        expect(planTab.classList.contains('hidden')).toBe(false);
        expect(resolveSettingsTab('plan')).toBe('plan');
        setViewerIsAdmin(false);
        expect(planTab.classList.contains('hidden')).toBe(true);
        expect(resolveSettingsTab('plan')).toBe('account');
    });

    it('starts with primary agency hidden until a linked phone shows it', () => {
        expect(document.getElementById('settings-agency-row').classList.contains('hidden')).toBe(true);
    });

    it('opens old tab names on the tab their settings moved to', () => {
        expect(resolveSettingsTab('sharing')).toBe('profile');
        expect(resolveSettingsTab('map')).toBe('preferences');
        expect(resolveSettingsTab('import')).toBe('import');
        expect(resolveSettingsTab('nope')).toBe('account');
    });
});
