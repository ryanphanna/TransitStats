import { expect, it, vi } from 'vitest';

vi.mock('../js/firebase.js', () => ({ auth: { currentUser: null }, serverTimestamp: () => 'TS', db: { collection: () => ({}) } }));
vi.mock('../js/presto/importer.js', () => ({ initPrestoImporter: vi.fn() }));
vi.mock('../js/shared/icons.js', () => ({ refreshIcons: vi.fn() }));
vi.mock('../js/shared/session.js', () => ({ loadAccount: async () => ({ user: { uid: 'u1', email: 'a@example.com' }, isAdmin: false }) }));
vi.mock('../js/shared/turnstile.js', () => ({ createTurnstileClient: () => ({ load: async () => {}, getToken: async () => 'token' }) }));
vi.mock('../js/profile/profile.js', () => ({ Profile: { phone: null, data: {}, load: async () => {} } }));
vi.mock('../js/settings/profile-tab.js', () => ({ profilePaneMarkup: () => '', setupProfileTab: vi.fn() }));
vi.mock('../js/settings/preferences.js', () => ({ preferencesPaneMarkup: () => '', setupPreferences: vi.fn() }));
vi.mock('../js/settings/identity-picker.js', () => ({ initializeIdentityPicker: vi.fn() }));

import { openPhoneLink } from '../js/settings/panel.js';

it('opens Settings with the phone form ready', async () => {
    await openPhoneLink();
    expect(document.getElementById('modal-settings').classList.contains('hidden')).toBe(false);
    expect(document.getElementById('link-phone-editor').classList.contains('hidden')).toBe(false);
    expect(document.activeElement.id).toBe('link-phone-number');
});
