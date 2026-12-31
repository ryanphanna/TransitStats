import { describe, expect, it, vi } from 'vitest';

vi.mock('../js/firebase.js', () => ({
    auth: { currentUser: null },
    serverTimestamp: () => 'TS',
    db: { collection: () => ({}) },
}));
vi.mock('../js/shared/icons.js', () => ({ refreshIcons: vi.fn() }));

import { panelMarkup } from '../js/settings/panel.js';
import { setupPreferences, syncPreferences } from '../js/settings/preferences.js';

describe('Map stops tiles', () => {
    it('saves the clicked mode and marks it pressed', () => {
        document.body.innerHTML = panelMarkup();
        const profile = { updateSetting: vi.fn() };
        const events = [];
        window.addEventListener('ts:map-stop-mode', e => events.push(e.detail));
        setupPreferences(profile);

        const [boarding, exiting] = document.querySelectorAll('#settings-map-stop-mode button');
        expect([boarding.textContent, exiting.textContent]).toEqual(['Boarding', 'Exiting']);
        expect(boarding.className).toContain('settings-tile');
        expect(document.querySelector('#settings-map-stop-mode .map-view-option')).toBeNull();
        expect(boarding.getAttribute('aria-pressed')).toBe('true');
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

describe('saved map stop choice before Settings is opened', () => {
    const KEY = 'transitstats-map-stop-mode';

    it.each([
        ['exiting', null, 'exiting'],
        ['boarding', 'exiting', 'boarding'],
        [undefined, 'exiting', 'exiting'],
    ])('saved %s, browser %s: the map gets %s', (saved, remembered, expected) => {
        document.body.innerHTML = '';
        localStorage.clear();
        if (remembered) localStorage.setItem(KEY, remembered);
        const listener = vi.fn();
        window.addEventListener('ts:map-stop-mode', listener);
        syncPreferences({ data: { mapStopMode: saved } });
        window.removeEventListener('ts:map-stop-mode', listener);

        expect(listener.mock.calls[0][0].detail).toBe(expected);
        expect(localStorage.getItem(KEY)).toBe(expected);
    });
});
