// Settings → Profile: first name, public page switch, emoji identity link and
// the admin-only custom link.
import { checkFirstName, NAME_MAX_LENGTH } from '../shared/name-filter.js';
import { UI } from '../ui-utils.js';
import { Identity } from '../identity.js';
import { reserveCustomUsername, reserveUsername, syncIdentityPicker } from './identity-picker.js';
import { db, auth } from '../firebase.js';
import { getEmojiUsername, isEmojiUsername } from '../profile-fields.js';

export function profilePaneMarkup() {
    return `
                    <div id="public-profile-settings" class="settings-panel-pane settings-public-profile-group" data-settings-pane="profile">
                        <div id="sharing-settings" class="settings-group">
                            <div class="settings-row">
                                <div class="settings-label-group">
                                    <span class="settings-main-label">First name</span><span class="settings-hint text-xxs text-muted">Shown on your public profile</span>
                                    <div class="settings-name-value-row">
                                        <span id="settings-name-display" class="settings-main-label settings-account-value">Not set</span>
                                        <input type="text" id="settings-name" class="minimal-input hidden" placeholder="First name" maxlength="30" autocomplete="given-name">
                                        <button id="btn-change-name" class="btn btn-link settings-text-action" title="Change first name">Change</button>
                                        <button id="btn-save-name" class="btn btn-link settings-text-action hidden" title="Save first name">Save</button>
                                    </div>
                                </div>
                            </div>
                            <div id="settings-sharing-content">
                                <div id="emoji-popover" class="emoji-popover hidden">
                                    <div class="emoji-grid"></div>
                                </div>
                                <div class="settings-section-heading">Public page</div>
                                <div class="settings-row">
                                    <div class="settings-label-group">
                                        <span class="settings-main-label">Show my page</span>
                                        <span class="settings-sub-label">Allow others to view your shared stats page</span>
                                    </div>
                                    <input type="checkbox" id="settings-public-profile" aria-label="Show my page: allow others to view your shared stats page">
                                </div>
                                <div class="settings-row settings-identity-row">
                                    <span class="settings-main-label">Emoji link</span>
                                    <div id="emoji-identity-picker" class="emoji-picker-container">
                                        <div class="emoji-slots">
                                            <div class="emoji-slot" data-index="0">❓</div>
                                            <div class="emoji-slot" data-index="1">❓</div>
                                            <div class="emoji-slot" data-index="2">❓</div>
                                        </div>
                                        <button id="btn-save-identity" class="btn btn-sm btn-primary">Save identity</button>
                                    </div>
                                    <span id="settings-identity-help" class="settings-sub-label">Choose carefully — this identity can’t be changed later.</span>
                                    <div id="settings-username-display" class="settings-main-label settings-account-value text-xxs text-muted"></div>
                                    <div id="settings-public-link" class="settings-profile-link-slot hidden"></div>
                                </div>
                                <div id="settings-admin-username" class="settings-row settings-admin-username-row hidden">
                                    <div class="settings-label-group">
                                        <span class="settings-main-label">Custom link</span>
                                        <div class="settings-custom-username-value-row">
                                            <span id="settings-custom-username-display" class="settings-main-label settings-account-value">Not set</span>
                                            <button id="btn-change-custom-username" class="btn btn-link settings-text-action">Change</button>
                                        </div>
                                        <div id="settings-custom-link" class="settings-profile-link-slot hidden"></div>
                                    </div>
                                    <div id="settings-custom-username-editor" class="settings-custom-username-editor hidden">
                                        <input id="settings-custom-username" class="minimal-input" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="e.g. r" aria-label="Custom link">
                                        <button id="btn-save-custom-username" class="btn btn-link settings-text-action">Save</button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>`;
}

export function setupProfileTab(profile) {
    const customUsernameDisplay = document.getElementById('settings-custom-username-display');
    const customUsernameInput = document.getElementById('settings-custom-username');
    const changeCustomUsernameButton = document.getElementById('btn-change-custom-username');
    const saveCustomUsernameButton = document.getElementById('btn-save-custom-username');
    const customUsernameEditor = document.getElementById('settings-custom-username-editor');
    const publicProfile = document.getElementById('settings-public-profile');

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

    document.getElementById('btn-save-identity')?.addEventListener('click', () => {
        reserveUsername(profile, Identity.toSlug(profile.currentTriplet));
    });

    document.addEventListener('click', event => {
        if (!event.target.closest('.emoji-slot') && !event.target.closest('.emoji-popover')) {
            document.getElementById('emoji-popover')?.classList.add('hidden');
        }
    });
}

// First name and the public page switch.
export function syncProfileBasics(profile) {
    const publicProfileEl = document.getElementById('settings-public-profile');

    const nameEl = document.getElementById('settings-name');
    if (nameEl) nameEl.value = profile.getDisplayName();
    const nameDisplayEl = document.getElementById('settings-name-display');
    if (nameDisplayEl && nameEl?.classList.contains('hidden')) {
        nameDisplayEl.textContent = profile.getDisplayName() || 'Not set';
    }

    if (publicProfileEl) {
        publicProfileEl.checked = !!profile.data?.isPublic;
    }
}

// Custom link (admins), the emoji identity picker and both page links.
export function syncProfileLinks(profile) {
    const publicLinkEl = document.getElementById('settings-public-link');
    const username = profile.data?.username;
    const emojiUsername = getEmojiUsername(profile.data || {});
    const customUsername = username && !isEmojiUsername(username) ? username : '';
    const adminUsernameEl = document.getElementById('settings-admin-username');
    const customUsernameDisplayEl = document.getElementById('settings-custom-username-display');
    const customUsernameInputEl = document.getElementById('settings-custom-username');
    const customUsernameEditorEl = document.getElementById('settings-custom-username-editor');
    const changeCustomUsernameButtonEl = document.getElementById('btn-change-custom-username');
    if (adminUsernameEl) adminUsernameEl.classList.toggle('hidden', !window.isAdmin);
    if (window.isAdmin) {
        if (customUsernameDisplayEl) customUsernameDisplayEl.textContent = customUsername ? `@${customUsername}` : 'Not set';
        if (customUsernameInputEl) customUsernameInputEl.value = customUsername;
        customUsernameDisplayEl?.classList.remove('hidden');
        customUsernameEditorEl?.classList.add('hidden');
        changeCustomUsernameButtonEl?.classList.remove('hidden');
    }

    syncIdentityPicker(profile, { username, emojiUsername });

    const customLinkEl = document.getElementById('settings-custom-link');
    const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);
    const baseUrl = isLocal ? 'https://transitstats.fyi' : window.location.origin;
    const renderProfileLink = (container, value) => {
        if (!container) return;
        container.innerHTML = '';
        container.classList.toggle('hidden', !value);
        if (!value) return;
        const url = `${baseUrl}/user/${encodeURIComponent(value)}`;

        const linkBox = document.createElement('div');
        linkBox.className = 'public-link-box';

        const link = document.createElement('a');
        link.className = 'public-url settings-profile-url';
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = url;

        const shareButton = document.createElement('button');
        shareButton.className = 'btn btn-link settings-text-action';
        shareButton.textContent = navigator.share ? 'Share' : 'Copy';
        linkBox.append(link, shareButton);
        container.append(linkBox);

        shareButton.addEventListener('click', async () => {
            if (navigator.share) {
                try {
                    await navigator.share({
                        title: `${profile.getDisplayName() || 'My'} TransitStats`,
                        url,
                    });
                    return;
                } catch (error) {
                    if (error?.name === 'AbortError') return;
                }
            }

            try {
                if (!navigator.clipboard?.writeText) return;
                await navigator.clipboard.writeText(url);
                UI.showNotification('Link copied.', 'success');
            } catch {
                // Sharing is optional; avoid surfacing a generic failure toast.
            }
        });
    };
    renderProfileLink(customLinkEl, customUsername);
    renderProfileLink(publicLinkEl, emojiUsername);
}
