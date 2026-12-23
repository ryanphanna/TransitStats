import { db, auth, serverTimestamp } from '../firebase.js';
import { UI } from '../ui-utils.js';
import { hasLinkedPhone } from './fields.js';
import { syncSettingsUI } from '../settings/sync.js';

export { displayAgencyName, formatPhoneNumber } from './fields.js';

/**
 * The signed-in user's profile: loading, creating and saving it. The settings
 * panel's controls live in js/settings/.
 */
export const Profile = {
    data: null,
    phone: null,
    currentTriplet: [null, null, null], // the emoji link being picked
    activeSlot: null,

    getDisplayName(user = auth.currentUser) {
        const displayName = this.data?.displayName || user?.displayName || '';
        const emailPrefix = user?.email?.split('@')[0] || '';
        return displayName && displayName !== emailPrefix ? displayName : '';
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

            if (!this.data?.username) {
                const usernameSnap = await db.collection('usernames')
                    .where('uid', '==', user.uid)
                    .limit(1)
                    .get();
                if (!usernameSnap.empty) {
                    this.data = {
                        ...this.data,
                        username: usernameSnap.docs[0].id,
                    };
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
        const defaultData = {
            userId: user.uid,
            displayName: user.displayName || 'Traveler',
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
            return defaultData;
        } catch (err) {
            console.error('Failed to initialize profile:', err);
            return defaultData;
        }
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
