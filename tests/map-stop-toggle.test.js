import { describe, expect, it, vi } from 'vitest';

vi.mock('../js/firebase.js', () => ({
    auth: { currentUser: null },
    serverTimestamp: () => 'TS',
    db: { collection: () => ({}) },
}));
vi.mock('../js/presto-importer.js', () => ({ initPrestoImporter: vi.fn() }));
vi.mock('../js/shared/icons.js', () => ({ refreshIcons: vi.fn() }));

import { panelMarkup } from '../js/shared/settings-panel.js';
import { setupProfileListeners } from '../js/profile-settings-ui.js';

describe('Map stops toggle', () => {
    it('saves the clicked mode and marks it pressed', () => {
        document.body.innerHTML = panelMarkup();
        const profile = { updateSetting: vi.fn() };
        const events = [];
        window.addEventListener('ts:map-stop-mode', e => events.push(e.detail));
        setupProfileListeners(profile);

        const [boarding, exiting] = document.querySelectorAll('#settings-map-stop-mode button');
        exiting.click();
        expect(profile.updateSetting).toHaveBeenLastCalledWith('mapStopMode', 'exiting');
        expect(localStorage.getItem('transitstats-map-stop-mode')).toBe('exiting');
        expect(exiting.getAttribute('aria-pressed')).toBe('true');
        expect(boarding.getAttribute('aria-pressed')).toBe('false');

        boarding.click();
        expect(profile.updateSetting).toHaveBeenLastCalledWith('mapStopMode', 'boarding');
        expect(events).toEqual(['exiting', 'boarding']);
    });
});
