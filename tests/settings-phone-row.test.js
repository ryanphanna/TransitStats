import { beforeEach, describe, expect, it, vi } from 'vitest';

let profileData = {};
const queriedCollections = [];
vi.mock('../js/firebase.js', () => ({
    auth: { currentUser: null },
    serverTimestamp: () => 'TS',
    db: {
        collection: (name) => {
            queriedCollections.push(name);
            return {
                doc: () => ({ get: async () => ({ exists: () => true, data: () => profileData }) }),
                where: () => ({ limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }),
            };
        },
    },
}));

import { Profile } from '../js/profile.js';
import { hasLinkedPhone, linkedPhoneDisplay } from '../js/profile-fields.js';

function page() {
    document.body.innerHTML = `
        <span id="settings-phone">Loading...</span>
        <div id="settings-agency-no-phone" class="hidden"></div>
        <div id="settings-agency-row"></div>`;
}

describe('Settings phone row', () => {
    beforeEach(() => {
        page();
        Profile.data = null;
        Profile.phone = null;
        queriedCollections.length = 0;
    });

    it('shows the masked phone a rider linked by text, without reading phoneNumbers', async () => {
        profileData = { username: 'bus-taco-panda', linkedPhoneMasked: '(•••) •••-0143' };
        await Profile.load({ uid: 'u1', email: 'rider@example.com', phoneNumber: null });

        expect(document.getElementById('settings-phone').textContent).toBe('(•••) •••-0143');
        expect(Profile.hasPhone()).toBe(true);
        expect(document.getElementById('settings-agency-row').classList.contains('hidden')).toBe(false);
        expect(document.getElementById('settings-agency-no-phone').classList.contains('hidden')).toBe(true);
        expect(queriedCollections).not.toContain('phoneNumbers');
    });

    it('says Not linked and hides the primary agency when no phone is linked', async () => {
        profileData = { username: 'bus-taco-panda' };
        await Profile.load({ uid: 'u1', email: 'rider@example.com', phoneNumber: null });

        expect(document.getElementById('settings-phone').textContent).toBe('Not linked');
        expect(Profile.hasPhone()).toBe(false);
        expect(document.getElementById('settings-agency-row').classList.contains('hidden')).toBe(true);
    });

    it('prefers the sign-in phone, shown in full', () => {
        expect(linkedPhoneDisplay('+15195550143', { linkedPhoneMasked: '(•••) •••-9999' })).toBe('(519) 555-0143');
        expect(hasLinkedPhone('+15195550143', {})).toBe(true);
        expect(hasLinkedPhone(null, { linkedPhoneMasked: '' })).toBe(false);
    });
});
