import { db, auth, serverTimestamp } from '../firebase.js';
import { UI } from '../ui-utils.js';
import { hasLinkedPhone } from './fields.js';
import { clearFirstName, stashedFirstName } from './first-name.js';
import { syncSettingsUI } from '../settings/sync.js';

export { displayAgencyName, formatPhoneNumber } from './fields.js';

/**
 * The signed-in user's profile: loading, creating and saving it. The settings
 * panel's controls live in js/settings/.
 */
export const Profile = {
    data: null,
    phone: null,

    getDisplayName(user = auth.currentUser) {
        const displayName = this.data?.displayName || user?.displayName || '';
        // "Traveler" is what an account is called until its rider picks a name.
        return displayName === 'Traveler' ? '' : displayName;
    },

    /** True when a phone is linked, by phone sign-in or by text. */
    hasPhone() {
        return hasLinkedPhone(this.phone, this.data);
    },

    /**
     * Load the profile and the signed-in phone.
     */
    async load(user) {
        if (!user) return;
        
        try {
            // Check cache first to avoid redundant reads
            if (this.data && this.hasPhone()) {
                // The settings panel is built after the dashboard first loads the
                // profile, so its controls still need filling from the cached data.
                this.syncUI(user.email);
                return;
            }

            const profileDoc = await db.collection('profiles').doc(user.uid).get();

            if (profileDoc.exists()) {
                this.data = profileDoc.data();
                this.applyStashedName(user);
            } else {
                // Auto-initialize profile if it doesn't exist
                this.data = await this.ensureProfile(user);
            }

            // A phone used to sign in. A phone linked by texting REGISTER only
            // shows up as the masked copy on the profile (see hasPhone()).
            this.phone = user.phoneNumber || null;

            // Accounts made before 2026-12-23 were given a random emoji link that was never
            // reserved, so it leads nowhere. Treat them as not having picked one.
            if (this.data?.username && !this.data.usernameType) {
                const reserved = await db.collection('usernames').doc(this.data.username).get();
                if (!reserved.exists() || reserved.data()?.uid !== user.uid) {
                    this.data = { ...this.data, username: null };
                }
            }

            this.syncUI(user.email);
        } catch (err) {
            console.error('Profile load error:', err);
        }
    },

    /**
     * Ensure a profile document exists for the user.
     */
    async ensureProfile(user) {
        const stashed = stashedFirstName(user.uid);
        const defaultData = {
            userId: user.uid,
            displayName: stashed || user.displayName || 'Traveler',
            defaultAgency: null,
            defaultAgencyMode: 'automatic',
            primaryAgency: null,
            isPremium: false,
            isAdmin: false,
            isPublic: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        };

        try {
            await db.collection('profiles').doc(user.uid).set(defaultData, { merge: true });
            if (stashed) clearFirstName(user.uid, stashed);
            return defaultData;
        } catch (err) {
            console.error('Failed to initialize profile:', err);
            return defaultData;
        }
    },

    /**
     * Saves the welcome page's first name (already stashed by the caller) without a notice. A missing profile is created with every
     * default, never as a name on its own. False leaves the stash for a later load().
     */
    async saveFirstName(user, name) {
        try {
            const ref = db.collection('profiles').doc(user.uid);
            if (!(await ref.get()).exists()) {
                this.data = await this.ensureProfile(user);
                return !stashedFirstName(user.uid);
            }
            await this.writeFirstName(user.uid, name);
            return true;
        } catch (err) {
            console.error('First name save failed:', err);
            return false;
        }
    },

    async writeFirstName(uid, name) {
        await db.collection('profiles').doc(uid).set({ displayName: name, updatedAt: serverTimestamp() }, { merge: true });
        this.data = { ...this.data, displayName: name };
        clearFirstName(uid, name);
    },

    /**
     * A welcome-page name that never landed: it's newer than the profile's, since saving a name here
     * or in Settings clears it. Not awaited, so a slow save holds nothing up.
     */
    applyStashedName(user) {
        const name = stashedFirstName(user.uid);
        if (!name) return;
        if (this.data.displayName === name) {
            clearFirstName(user.uid);
            return;
        }
        this.writeFirstName(user.uid, name).catch(err => console.error('First name save failed:', err));
        this.data = { ...this.data, displayName: name };
    },

    /**
     * Update the settings controls with current profile state (see
     * js/settings/sync.js).
     */
    async syncUI(email) {
        // If we don't have data, try to load it from the current auth state
        if (!this.data && auth.currentUser) {
            await this.load(auth.currentUser);
        }

        syncSettingsUI(this, email);
    },

    /**
     * Save a setting to Firestore and update local state.
     */
    async updateSetting(key, value) {
        return this.updateSettings({ [key]: value });
    },

    async updateSettings(changes) {
        const user = auth.currentUser;
        if (!user) return false;

        try {
            await db.collection('profiles').doc(user.uid).set({
                ...changes,
                updatedAt: serverTimestamp()
            }, { merge: true });
            
            if ('displayName' in changes) clearFirstName(user.uid);

            // Update local state
            if (!this.data) this.data = {};
            Object.assign(this.data, changes);
            
            UI.showNotification('Saved.', 'success');
            return true;
        } catch (err) {
            console.error('Save failed:', err);
            UI.showNotification('Failed to save: ' + err.message);
            return false;
        }
    },
};
