import { beforeEach, describe, expect, it, vi } from 'vitest';

const writes = vi.fn();
let failWrites = false;

vi.mock('../js/firebase.js', () => ({
    auth: { currentUser: { uid: 'u1' }, onAuthStateChanged: () => {} },
    serverTimestamp: () => 'TS',
    db: {
        transaction: run => run({
            get: async () => ({ exists: () => false, data: () => undefined }),
            set: (ref, data) => writes(ref.path, data),
        }),
        batch: () => ({ update: () => {}, commit: async () => {} }),
        collection: name => ({
            doc: id => ({
                path: `${name}/${id}`,
                get: async () => ({ exists: () => false }),
                set: async data => {
                    if (failWrites) throw new Error('unavailable');
                    writes(`${name}/${id}`, data);
                },
            }),
            where: () => ({ get: async () => ({ docs: [] }) }),
        }),
    },
}));

import { UI } from '../js/ui-utils.js';
import { Profile } from '../js/profile/profile.js';
import { createSharePrompt } from '../js/presto/share-prompt.js';
import { sharingAfterImport } from '../js/presto/share-after-import.js';

const user = { uid: 'u1' };
const $ = selector => document.querySelector(selector);
const shown = () => !$('#import-share').classList.contains('hidden');
const linkShown = () => $('[data-share-done] a')?.textContent;
const settle = () => new Promise(resolve => { setTimeout(resolve, 0); });
let notify;

beforeEach(() => {
    writes.mockClear();
    failWrites = false;
    document.body.innerHTML = '<div id="import-share" class="hidden"></div>';
    notify = vi.spyOn(UI, 'showNotification').mockImplementation(() => {});
    Profile.data = { isPublic: false, username: 'bus-taco-panda', usernameType: 'emoji' };
    vi.spyOn(Profile, 'load').mockResolvedValue();
});

const make = (options = {}) => createSharePrompt({ container: $('#import-share'), user, ...options });

describe('the offer to share after an import', () => {
    it('asks a private rider, in these words', async () => {
        await make().offer();
        expect(shown()).toBe(true);
        expect($('#import-share h2').textContent).toBe('Want to share your map?');
        expect($('#import-share p').textContent).toBe('Make your profile public and anyone with the link can see your map and totals, never individual trips.');
        expect(writes).not.toHaveBeenCalled();
    });

    it('says nothing when the page is already public, or the profile never loaded', async () => {
        Profile.data.isPublic = true;
        await make().offer();
        expect(shown()).toBe(false);
        Profile.data = null;
        await make().offer();
        expect(shown()).toBe(false);
    });

    it('makes the page public on the button, then shows its link', async () => {
        await make().offer();
        $('[data-share-yes]').click();
        await settle();
        expect(writes).toHaveBeenCalledWith('profiles/u1', expect.objectContaining({ isPublic: true }));
        expect(linkShown()).toBe('https://transitstats.fyi/user/bus-taco-panda');
    });

    it('stays private and keeps the offer when saving fails', async () => {
        failWrites = true;
        await make().offer();
        $('[data-share-yes]').click();
        await settle();
        expect(notify).toHaveBeenCalledWith('Failed to save: unavailable');
        expect(Profile.data.isPublic).toBe(false);
        expect(linkShown()).toBeUndefined();
        expect($('[data-share-yes]').disabled).toBe(false);
    });

    it('goes away on Not now, and stays away', async () => {
        const prompt = make();
        await prompt.offer();
        $('[data-share-no]').click();
        expect(shown()).toBe(false);
        await prompt.offer();
        expect(shown()).toBe(false);
        expect(writes).not.toHaveBeenCalled();
    });

    it('opens the Settings link steps for someone with no link, and Cancel comes back', async () => {
        Profile.data = { isPublic: false, displayName: 'Sam' };
        await make().offer();
        $('[data-share-yes]').click();
        expect($('.emoji-link-flow')).not.toBeNull();
        expect(writes).not.toHaveBeenCalled();
        $('[data-link-cancel]').click();
        expect($('.emoji-link-flow')).toBeNull();
        expect($('[data-share-ask]').classList.contains('hidden')).toBe(false);
        expect(writes).not.toHaveBeenCalled();
    });

    it('shows the new link once the steps are finished', async () => {
        Profile.data = { isPublic: false, displayName: 'Sam' };
        const reserve = vi.fn(async (profile, username) => {
            Object.assign(profile.data, { username, isPublic: true });
            return 'saved';
        });
        await make({ linkDeps: { isTaken: async () => false, reserve } }).offer();
        $('[data-share-yes]').click();
        ['bus', 'taco', 'panda'].forEach(key => $(`[data-key="${key}"]`).click());
        await settle();
        $('[data-link-continue]').click();
        $('[data-link-save]').click();
        await settle();
        $('[data-link-done]').click();
        expect(linkShown()).toBe('https://transitstats.fyi/user/bus-taco-panda');
    });

    it('saves a real link from this page, which has no Settings panel', async () => {
        Profile.data = { isPublic: false, displayName: 'Sam' };
        await make().offer();
        $('[data-share-yes]').click();
        ['bus', 'taco', 'panda'].forEach(key => $(`[data-key="${key}"]`).click());
        await settle();
        $('[data-link-continue]').click();
        $('[data-link-save]').click();
        await settle();
        expect(writes).toHaveBeenCalledWith('profiles/u1', expect.objectContaining({ isPublic: true, username: 'bus-taco-panda' }));
        $('[data-link-done]').click();
        expect(linkShown()).toBe('https://transitstats.fyi/user/bus-taco-panda');
    });

    it('appears only on the finished step of the import page', async () => {
        const onScreen = sharingAfterImport(user);
        await onScreen('review');
        expect(shown()).toBe(false);
        await onScreen('done');
        expect(shown()).toBe(true);
        await onScreen('file'); // "Add another file"
        expect(shown()).toBe(false);
    });
});
