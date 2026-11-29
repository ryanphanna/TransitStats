import { checkFirstName, NAME_MAX_LENGTH } from './shared/name-filter.js';
import { UI } from './ui-utils.js';
import { Identity } from './identity.js';
import { createAgencyAutocomplete } from './agency-autocomplete.js';
import { reserveCustomUsername, reserveUsername } from './profile-identity.js';
import { db, auth } from './firebase.js';
import { setMapStopToggle } from './profile-fields.js';

export function setupProfileListeners(profile) {
    const agencySelect = document.getElementById('settings-agency');
    const agencyField = document.getElementById('settings-agency-field');
    const agencyDisplay = document.getElementById('settings-agency-display');
    const changeAgencyButton = document.getElementById('btn-change-agency');
    const customUsernameDisplay = document.getElementById('settings-custom-username-display');
    const customUsernameInput = document.getElementById('settings-custom-username');
    const changeCustomUsernameButton = document.getElementById('btn-change-custom-username');
    const saveCustomUsernameButton = document.getElementById('btn-save-custom-username');
    const customUsernameEditor = document.getElementById('settings-custom-username-editor');
    const publicProfile = document.getElementById('settings-public-profile');
    const mapStopToggle = document.getElementById('settings-map-stop-mode');

    if (agencySelect) {
        profile.agencyAutocomplete = createAgencyAutocomplete({
            input: agencySelect,
            options: profile.agencyOptions,
            allowCustom: false,
            onCommit: value => profile.updateAgencyPreference(value).then(() => {
                agencyField?.classList.add('hidden');
                agencyDisplay?.classList.remove('hidden');
                changeAgencyButton?.classList.remove('hidden');
                profile.syncAgencyOptions();
            }),
            onInvalid: () => UI.showNotification('Choose an agency from the suggestions.'),
        });
        document.getElementById('btn-clear-agency')?.addEventListener('click', () => {
            profile.agencyAutocomplete?.clear();
            agencyField?.classList.add('hidden');
            agencyDisplay?.classList.remove('hidden');
            changeAgencyButton?.classList.remove('hidden');
        });
    }

    changeAgencyButton?.addEventListener('click', () => {
        agencyField?.classList.remove('hidden');
        agencyDisplay?.classList.add('hidden');
        changeAgencyButton.classList.add('hidden');
        agencySelect?.focus();
    });

    changeCustomUsernameButton?.addEventListener('click', () => {
        customUsernameDisplay?.classList.add('hidden');
        changeCustomUsernameButton.classList.add('hidden');
        customUsernameEditor?.classList.remove('hidden');
        customUsernameInput?.focus();
        customUsernameInput?.select();
    });

    saveCustomUsernameButton?.addEventListener('click', async () => {
        await reserveCustomUsername(profile, customUsernameInput?.value || '');
    });

    const nameInput = document.getElementById('settings-name');
    const nameDisplay = document.getElementById('settings-name-display');
    const changeNameButton = document.getElementById('btn-change-name');
    const saveNameButton = document.getElementById('btn-save-name');

    changeNameButton?.addEventListener('click', () => {
        nameInput?.classList.remove('hidden');
        nameDisplay?.classList.add('hidden');
        changeNameButton.classList.add('hidden');
        saveNameButton?.classList.remove('hidden');
        nameInput?.focus();
        nameInput?.select();
    });

    saveNameButton?.addEventListener('click', async () => {
        const checked = checkFirstName(nameInput?.value);
        if (checked.reason === 'empty') return;
        if (!checked.ok) {
            UI.showNotification(checked.reason === 'too-long' ? `Keep it under ${NAME_MAX_LENGTH} characters` : 'Pick a different name');
            return;
        }
        const name = checked.name;
        if (!await profile.updateSetting('displayName', name)) return;
        nameDisplay.textContent = name;
        nameInput.classList.add('hidden');
        nameDisplay.classList.remove('hidden');
        saveNameButton.classList.add('hidden');
        changeNameButton?.classList.remove('hidden');
    });

    publicProfile?.addEventListener('change', async event => {
        const isPublic = event.target.checked;
        if (!await profile.updateSetting('isPublic', isPublic)) {
            event.target.checked = !isPublic;
            return;
        }

        try {
            UI.showNotification(`Syncing ${isPublic ? 'public' : 'private'} state to all trips...`, 'info');
            const user = auth.currentUser;
            const tripsSnap = await db.collection('trips').where('userId', '==', user.uid).get();
            for (let start = 0; start < tripsSnap.docs.length; start += 500) {
                const batch = db.batch();
                tripsSnap.docs.slice(start, start + 500).forEach(doc => {
                    batch.update(doc.ref, { isPublic });
                });
                await batch.commit();
            }
            UI.showNotification('All trips updated.', 'success');
        } catch (error) {
            console.error('Trip sync failed:', error);
            UI.showNotification('Failed to sync trips: ' + error.message);
        }
    });

    mapStopToggle?.addEventListener('click', event => {
        const button = event.target.closest('[data-map-stop-mode]');
        if (!button) return;
        const mode = button.dataset.mapStopMode === 'exiting' ? 'exiting' : 'boarding';
        setMapStopToggle(mapStopToggle, mode);
        localStorage.setItem('transitstats-map-stop-mode', mode);
        window.dispatchEvent(new CustomEvent('ts:map-stop-mode', { detail: mode }));
        profile.updateSetting('mapStopMode', mode);
    });

    document.getElementById('btn-save-identity')?.addEventListener('click', () => {
        reserveUsername(profile, Identity.toSlug(profile.currentTriplet));
    });

    document.addEventListener('click', event => {
        if (!event.target.closest('.emoji-slot') && !event.target.closest('.emoji-popover')) {
            document.getElementById('emoji-popover')?.classList.add('hidden');
        }
    });
}
