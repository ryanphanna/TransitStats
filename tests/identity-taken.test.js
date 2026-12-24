import { beforeEach, describe, expect, it, vi } from 'vitest';

const existing = new Set();
const batchSet = vi.fn();
let stored = {}; // the profile as saved, which another tab may have changed
let failWith = null;
const read = id => (id === 'u1'
    ? { exists: () => true, data: () => stored }
    : { exists: () => existing.has(id), data: () => (existing.has(id) ? { uid: 'someone' } : undefined) });
vi.mock('../js/firebase.js', () => ({
    auth: { currentUser: { uid: 'u1', email: 'a@example.com' } },
    serverTimestamp: () => 'TS',
    db: {
        collection: () => ({
            where: () => ({ get: async () => ({ docs: [] }) }),
            doc: (id) => ({ id, get: async () => read(id) }),
        }),
        transaction: async run => {
            const result = await run({ get: async document => read(document.id), set: batchSet });
            if (failWith) throw failWith();
            return result;
        },
    },
}));

import { initEmojiLinkFlow, TAKEN_MESSAGE } from '../js/settings/emoji-link-flow.js';
import { isEmojiUsername } from '../js/profile/fields.js';
import { Identity } from '../js/profile/identity.js';

const $ = selector => document.querySelector(selector);
const settle = () => new Promise(resolve => { setTimeout(resolve, 0); });
const step = () => $('.presto-steps .is-current').textContent;

function open(data = {}, name = 'Sam') {
    document.body.innerHTML = '<div id="flow"></div>';
    stored = { ...data };
    const profile = { data, syncUI: vi.fn(async () => {}), getDisplayName: () => name };
    const onClose = vi.fn();
    initEmojiLinkFlow({ container: $('#flow'), profile, origin: 'https://transitstats.fyi', onClose });
    return { profile, onClose };
}

async function pick(...keys) {
    keys.forEach(key => $(`[data-key="${key}"]`).click());
    await settle();
}

describe('choosing an emoji link', () => {
    beforeEach(() => {
        existing.clear();
        batchSet.mockClear();
        failWith = null;
    });

    it('goes pick, confirm, done, and saves only on the confirm step', async () => {
        const { profile, onClose } = open();
        expect($('[data-link-continue]').disabled).toBe(true);
        await pick('bus', 'taco');
        expect($('[data-link-continue]').disabled).toBe(true);
        await pick('panda');
        expect($('[data-link-status]').textContent).toBe('transitstats.fyi/user/bus-taco-panda is free');

        $('[data-link-continue]').click();
        expect(step()).toBe('Confirm');
        expect($('[data-link-screen="1"]').textContent).toContain('Anyone with this link can see your page.');
        expect(batchSet).not.toHaveBeenCalled();

        $('[data-link-save]').click();
        await settle();
        expect(step()).toBe('Done');
        expect(batchSet).toHaveBeenCalledTimes(2);
        expect(profile.data.username).toBe('bus-taco-panda');
        expect(profile.data.isPublic).toBe(true); // a link always opens for other people
        expect(profile.syncUI).toHaveBeenCalled();
        $('[data-link-done]').click();
        expect(onClose).toHaveBeenCalled();
    });

    it.each(['bus-taco-panda', 'bus_taco_panda'])('says %s is taken before saving, and swapping one emoji fixes it', async name => {
        existing.add(name);
        open();
        await pick('bus', 'taco', 'panda');
        expect($('[data-link-status]').textContent).toBe(TAKEN_MESSAGE);
        expect($('[data-link-continue]').disabled).toBe(true);
        await pick('fox');
        expect($('[data-link-status]').textContent).toContain('bus-taco-fox is free');
        $('[data-slot="0"]').click();
        await pick('train');
        expect($('[data-link-status]').textContent).toContain('train-taco-fox is free');
    });

    it('goes back to picking if someone takes it in the meantime', async () => {
        const { profile } = open();
        await pick('bus', 'taco', 'panda');
        $('[data-link-continue]').click();
        existing.add('bus-taco-panda');
        $('[data-link-save]').click();
        await settle();
        expect(step()).toBe('Pick');
        expect($('[data-link-status]').textContent).toBe(TAKEN_MESSAGE);
        expect(batchSet).not.toHaveBeenCalled();
        expect(profile.data.username).toBeUndefined();
    });

    it('never replaces a link that is already saved', async () => {
        const { onClose } = open({ username: 'cat-dog-bee', usernameType: 'emoji' });
        await pick('bus', 'taco', 'panda');
        $('[data-link-continue]').click();
        $('[data-link-save]').click();
        await settle();
        expect(batchSet).not.toHaveBeenCalled();
        expect(onClose).toHaveBeenCalled();
    });

    it('keeps the link another tab saved, and shows it', async () => {
        const { profile, onClose } = open();
        await pick('bus', 'taco', 'panda');
        $('[data-link-continue]').click();
        stored = { username: 'cat-dog-bee', emojiUsername: 'cat-dog-bee', usernameType: 'emoji' };
        $('[data-link-save]').click();
        await settle();
        expect(batchSet).not.toHaveBeenCalled();
        expect(profile.data.username).toBe('cat-dog-bee');
        expect(onClose).toHaveBeenCalled();
    });

    it('still lets someone pick when their old link was never reserved', async () => {
        const { profile } = open();
        await pick('bus', 'taco', 'panda');
        $('[data-link-continue]').click();
        stored = { username: 'cat-dog-bee' };
        $('[data-link-save]').click();
        await settle();
        expect(step()).toBe('Done');
        expect(profile.data.username).toBe('bus-taco-panda');
    });

    it('says it’s taken when someone else saves it at the same moment', async () => {
        const { profile } = open();
        await pick('bus', 'taco', 'panda');
        $('[data-link-continue]').click();
        failWith = () => {
            existing.add('bus-taco-panda');
            return Object.assign(new Error('refused'), { code: 'permission-denied' });
        };
        $('[data-link-save]').click();
        await settle();
        expect(step()).toBe('Pick');
        expect($('[data-link-status]').textContent).toBe(TAKEN_MESSAGE);
        expect(profile.data.username).toBeUndefined();
    });

    it('asks for a first name when there isn’t one, and saves it with the link', async () => {
        const { profile } = open({ displayName: 'Traveler' }, '');
        await pick('bus', 'taco', 'panda');
        $('[data-link-continue]').click();
        expect($('[data-link-name]').classList.contains('hidden')).toBe(false);
        $('[data-link-save]').click();
        await settle();
        expect($('[data-link-name-status]').textContent).toBe('Add your first name.');
        expect(batchSet).not.toHaveBeenCalled();
        $('#emoji-link-name').value = '  Alex ';
        $('[data-link-save]').click();
        await settle();
        expect(step()).toBe('Done');
        expect(profile.data.displayName).toBe('Alex');
        expect(batchSet.mock.calls[1][1].displayName).toBe('Alex');
    });

    it('doesn’t ask for a name it already has', async () => {
        open();
        await pick('bus', 'taco', 'panda');
        $('[data-link-continue]').click();
        expect($('[data-link-name]').classList.contains('hidden')).toBe(true);
        $('[data-link-save]').click();
        await settle();
        expect(batchSet.mock.calls[1][1]).not.toHaveProperty('displayName');
    });

    it('only offers emojis whose link is recognized later', () => {
        for (const { key } of Identity.getLibrary()) expect(isEmojiUsername(`${key}-${key}-${key}`), key).toBe(true);
    });
});
