import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../js/firebase.js', () => ({
    auth: { currentUser: { uid: 'u1' } },
    serverTimestamp: () => 'TS',
    db: { collection: () => ({ where: () => ({ get: async () => ({ docs: [] }) }) }) },
}));

import { profilePaneMarkup, setupProfileTab, syncProfileBasics, syncProfileLinks } from '../js/settings/profile-tab.js';

const $ = selector => document.querySelector(selector);
const settle = () => new Promise(resolve => { setTimeout(resolve, 0); });

function open(isPublic) {
    document.body.innerHTML = profilePaneMarkup();
    const profile = {
        data: { username: 'bus-taco-panda', emojiUsername: 'bus-taco-panda', isPublic },
        getDisplayName: () => 'Sam',
        updateSetting: vi.fn(async (key, value) => { profile.data[key] = value; return true; }),
    };
    setupProfileTab(profile);
    syncProfileBasics(profile);
    syncProfileLinks(profile);
    return profile;
}

describe('the link and "Show my page"', () => {
    beforeEach(() => { document.body.innerHTML = ''; });

    it('shows the link only while the page is on, and keeps the emojis', async () => {
        open(true);
        expect($('#settings-public-link a').textContent).toContain('/user/bus-taco-panda');
        $('#settings-public-profile').click();
        await settle();
        expect($('#settings-public-link a')).toBeNull();
        expect($('#emoji-identity-picker').textContent).toBe('🚌🌮🐼');
        $('#settings-public-profile').click();
        await settle();
        expect($('#settings-public-link a')).not.toBeNull();
    });

    it('leaves the link alone if the switch fails to save', async () => {
        const profile = open(true);
        profile.updateSetting.mockResolvedValueOnce(false);
        $('#settings-public-profile').click();
        await settle();
        expect($('#settings-public-profile').checked).toBe(true);
        expect($('#settings-public-link a')).not.toBeNull();
    });
});
