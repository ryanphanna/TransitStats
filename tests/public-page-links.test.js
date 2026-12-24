import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../js/firebase.js', () => ({
    auth: { currentUser: { uid: 'u1' } },
    serverTimestamp: () => 'TS',
    db: { collection: () => ({ where: () => ({ get: async () => ({ docs: [] }) }) }) },
}));

import { closeFinishedEmojiLinkFlow, openEmojiLinkFlow, profilePaneMarkup, setupProfileTab, syncProfileBasics, syncProfileLinks } from '../js/settings/profile-tab.js';

const $ = selector => document.querySelector(selector);
const settle = () => new Promise(resolve => { setTimeout(resolve, 0); });

function open(isPublic, link = 'bus-taco-panda') {
    document.body.innerHTML = profilePaneMarkup();
    const profile = {
        data: { username: link, emojiUsername: link, isPublic },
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

    it('keeps the header’s Profile link matching the switch, without a reload', async () => {
        const profile = open(false);
        document.body.insertAdjacentHTML('beforeend', '<a id="header-profile-link" class="hidden"></a>');
        $('#settings-public-profile').click();
        await settle();
        expect($('#header-profile-link').classList.contains('hidden')).toBe(false);
        expect($('#header-profile-link').getAttribute('href')).toBe('/user/bus-taco-panda');
        $('#settings-public-profile').click();
        await settle();
        expect($('#header-profile-link').classList.contains('hidden')).toBe(true);
        expect(profile.data.isPublic).toBe(false);
    });

    it('goes to the emoji link steps when there’s no link to show yet', () => {
        const profile = open(false, null);
        $('#settings-public-profile').click();
        expect($('#settings-public-profile').checked).toBe(false);
        expect(profile.updateSetting).not.toHaveBeenCalled();
        expect($('#emoji-link-flow').classList.contains('hidden')).toBe(false);
        expect($('.emoji-link-grid')).not.toBeNull();
    });

    it('drops a finished emoji link step when Settings opens again, but keeps an unfinished one', () => {
        openEmojiLinkFlow(open(false, null));
        closeFinishedEmojiLinkFlow();
        expect($('#emoji-link-flow').classList.contains('hidden')).toBe(false);
        document.querySelectorAll('.presto-steps li').forEach(item => item.classList.toggle('is-current', item.dataset.step === '2'));
        closeFinishedEmojiLinkFlow();
        expect($('#emoji-link-flow').classList.contains('hidden')).toBe(true);
        expect($('#sharing-settings').classList.contains('hidden')).toBe(false);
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
