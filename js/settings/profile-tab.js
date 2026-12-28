// Settings → Profile: first name, public page switch, emoji identity link and
// the admin-only custom link.
import { checkFirstName, nameProblem } from '../shared/name-filter.js';
import { UI } from '../ui-utils.js';
import { isAdmin } from '../shared/session.js';
import { syncHeaderProfileLink } from '../shared/header-profile-link.js';
import { openSharePanel } from '../shared/share-panel.js';
import { initEmojiLinkFlow } from './emoji-link-flow.js';
import { reserveCustomUsername, syncIdentityRow } from './identity-picker.js';
import { setPagePublic } from './public-page.js';
import { getEmojiUsername, isEmojiUsername } from '../profile/fields.js';

export function profilePaneMarkup() {
    return `
                    <div id="public-profile-settings" class="settings-panel-pane settings-public-profile-group" data-settings-pane="profile">
                        <div id="emoji-link-flow" class="hidden"></div>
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
                                    <button id="btn-choose-identity" type="button" class="btn btn-link settings-text-action">Choose your link</button>
                                    <div id="emoji-identity-picker"></div>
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

// Localhost shows live links: profiles aren't served there.
export function profileOrigin() {
    const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);
    return isLocal ? 'https://transitstats.fyi' : window.location.origin;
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
            UI.showNotification(nameProblem(checked.reason));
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
        // Without a link there's no page to show; saving one turns the page on.
        if (isPublic && !profile.data?.username) {
            event.target.checked = false;
            openEmojiLinkFlow(profile);
            return;
        }
        if (!await setPagePublic(profile, isPublic)) {
            event.target.checked = !isPublic;
            return;
        }
        syncProfileLinks(profile);
    });

    document.getElementById('btn-choose-identity')?.addEventListener('click', () => openEmojiLinkFlow(profile));
}

/** Swaps the Profile tab for the emoji link steps until they're finished or cancelled. */
export function openEmojiLinkFlow(profile) {
    const flow = document.getElementById('emoji-link-flow');
    const settings = document.getElementById('sharing-settings');
    initEmojiLinkFlow({
        container: flow,
        profile,
        origin: profileOrigin(),
        onClose: () => {
            flow.classList.add('hidden');
            flow.innerHTML = '';
            settings.classList.remove('hidden');
        },
    });
    settings.classList.add('hidden');
    flow.classList.remove('hidden');
}

/** Leaves the emoji link steps if they were finished but Settings was closed without pressing Done. */
export function closeFinishedEmojiLinkFlow() {
    const flow = document.getElementById('emoji-link-flow');
    if (flow?.querySelector('[data-step="2"].is-current')) flow.querySelector('[data-link-done]').click();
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

/** A page's address with its Share button; empties and hides the slot without one. */
export function renderProfileLink(container, value, profile) {
    if (!container) return;
    container.innerHTML = '';
    container.classList.toggle('hidden', !value);
    if (!value) return;
    const baseUrl = profileOrigin();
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
    shareButton.type = 'button';
    shareButton.textContent = 'Share';
    linkBox.append(link, shareButton);
    container.append(linkBox);

    shareButton.addEventListener('click', () => {
        openSharePanel({
            username: value,
            url,
            title: `${profile.getDisplayName() || 'My'} TransitStats`,
            origin: baseUrl,
        });
    });
}

// Custom link (admins), the emoji link and both page links. The links only show while the page does:
// with the page off, they'd open for nobody.
export function syncProfileLinks(profile) {
    syncHeaderProfileLink(profile);
    const publicLinkEl = document.getElementById('settings-public-link');
    const username = profile.data?.username;
    const emojiUsername = getEmojiUsername(profile.data || {});
    const customUsername = username && !isEmojiUsername(username) ? username : '';
    const adminUsernameEl = document.getElementById('settings-admin-username');
    const customUsernameDisplayEl = document.getElementById('settings-custom-username-display');
    const customUsernameInputEl = document.getElementById('settings-custom-username');
    const customUsernameEditorEl = document.getElementById('settings-custom-username-editor');
    const changeCustomUsernameButtonEl = document.getElementById('btn-change-custom-username');
    if (adminUsernameEl) adminUsernameEl.classList.toggle('hidden', !isAdmin());
    if (isAdmin()) {
        if (customUsernameDisplayEl) customUsernameDisplayEl.textContent = customUsername ? `@${customUsername}` : 'Not set';
        if (customUsernameInputEl) customUsernameInputEl.value = customUsername;
        customUsernameDisplayEl?.classList.remove('hidden');
        customUsernameEditorEl?.classList.add('hidden');
        changeCustomUsernameButtonEl?.classList.remove('hidden');
    }

    syncIdentityRow({ username, emojiUsername });

    const customLinkEl = document.getElementById('settings-custom-link');
    const isPublic = Boolean(profile.data?.isPublic);
    renderProfileLink(customLinkEl, isPublic ? customUsername : '', profile);
    renderProfileLink(publicLinkEl, isPublic ? emojiUsername : '', profile);
}
