import { beforeEach, expect, it, vi } from 'vitest';

const docs = {};
const set = vi.fn(async () => {});
vi.mock('../js/firebase.js', () => ({
    auth: { currentUser: null },
    serverTimestamp: () => 'TS',
    db: {
        collection: name => ({
            doc: id => ({ get: async () => ({ exists: () => `${name}/${id}` in docs, data: () => docs[`${name}/${id}`] }), set }),
            where: () => ({ limit: () => ({ get: async () => { throw new Error('permission-denied'); } }) }), // as firestore.rules
        }),
    },
}));
vi.mock('../js/settings/sync.js', () => ({ syncSettingsUI: vi.fn() }));

import { syncSettingsUI } from '../js/settings/sync.js';
import { Profile } from '../js/profile/profile.js';

beforeEach(() => {
    Object.keys(docs).forEach(key => delete docs[key]);
    set.mockClear();
    syncSettingsUI.mockClear();
    Profile.data = null;
    Profile.phone = null;
});

it("doesn't give a new account an emoji link", async () => {
    await Profile.load({ uid: 'u1', email: 'a@example.com' });
    expect(set.mock.calls[0][0]).not.toHaveProperty('username');
    expect(syncSettingsUI).toHaveBeenCalled(); // the load finished, so Settings gets filled in
    expect(Profile.data.username).toBeFalsy();
});

it('ignores an old random link that was never reserved, so they can pick one', async () => {
    docs['profiles/u1'] = { username: 'bus-taco-panda' };
    await Profile.load({ uid: 'u1', email: 'a@example.com' });
    expect(Profile.data.username).toBeFalsy();
});

it('keeps a link that is really theirs', async () => {
    docs['profiles/u1'] = { username: 'bus-taco-panda' };
    docs['usernames/bus-taco-panda'] = { uid: 'u1' };
    await Profile.load({ uid: 'u1', email: 'a@example.com' });
    expect(Profile.data.username).toBe('bus-taco-panda');
});

it('uses a first name even when it matches the start of the email, but not the placeholder', () => {
    const user = { email: 'sam@example.com' };
    Profile.data = { displayName: 'sam' };
    expect(Profile.getDisplayName(user)).toBe('sam');
    Profile.data = { displayName: 'Traveler' };
    expect(Profile.getDisplayName(user)).toBe('');
});
