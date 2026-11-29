import { auth, db } from '../firebase.js';
import { Auth } from '../auth.js';
import { Profile } from '../profile.js';
import { UI } from '../ui-utils.js';
import { ModalManager } from './modal-engine.js';
import { refreshIcons } from './icons.js';
import { initPrestoImporter } from '../presto-importer.js';
import { downloadMyData } from './data-export.js';
import { createTurnstileClient } from './turnstile.js';
import { normalizePhone } from '../phone-fields.js';

const TABS = [
    { id: 'account', label: 'Account' },
    { id: 'profile', label: 'Profile' },
    { id: 'preferences', label: 'Preferences' },
    { id: 'import', label: 'Import' },
];

// Old tab names (links, other pages) open the tab their settings moved to.
const TAB_ALIASES = { sharing: 'profile', map: 'preferences' };

export function resolveSettingsTab(tabId) {
    const id = TAB_ALIASES[tabId] || tabId;
    return TABS.some(tab => tab.id === id) ? id : TABS[0].id;
}

let injected = false;
let initialized = false;

export function panelMarkup() {
    return `
        <div id="modal-settings" class="modal modal-settings hidden">
            <div class="modal-header">
                <h2>Settings</h2>
                <button class="btn-close" data-close-modal><i data-lucide="x"></i></button>
            </div>
            <div class="settings-panel-body">
                <nav class="settings-panel-nav">
                    ${TABS.map((tab, index) => `
                        <button type="button" class="settings-panel-tab ${index === 0 ? 'active' : ''}" data-settings-tab="${tab.id}">${tab.label}</button>
                    `).join('')}
                </nav>
                <div class="settings-panel-content">
                    <div class="settings-panel-pane active" data-settings-pane="account">
                        <div class="settings-group">
                            <div class="settings-row">
                                <div class="settings-label-group">
                                    <span class="settings-main-label">Email</span>
                                    <div class="settings-name-value-row">
                                        <span id="settings-email" class="settings-main-label settings-account-value text-xs">—</span>
                                        <button id="btn-link-email" class="btn btn-link settings-text-action hidden" title="Link an email to this account">Link email</button>
                                    </div>
                                </div>
                            </div>
                            <div id="link-email-editor" class="settings-row settings-link-email-editor hidden">
                                <div class="settings-label-group">
                                    <span class="settings-sub-label">Adding an email lets you sign in with it later (e.g. on the Import page) as the same account, instead of a separate one.</span>
                                    <input type="email" id="link-email-address" class="minimal-input" placeholder="Email address" autocomplete="email">
                                    <input type="password" id="link-email-password" class="minimal-input" placeholder="Choose a password" autocomplete="new-password">
                                    <div class="settings-link-email-actions">
                                        <button id="btn-save-link-email" class="btn btn-sm btn-primary">Link account</button>
                                        <button id="btn-cancel-link-email" class="btn btn-sm btn-ghost" type="button">Cancel</button>
                                    </div>
                                </div>
                            </div>
                            <div class="settings-row settings-password-row">
                                <div class="settings-label-group">
                                    <span class="settings-main-label">Password</span>
                                    <div class="settings-password-value-row">
                                        <span class="settings-sub-label settings-password-mask" aria-label="Password managed through email">••••••••</span>
                                        <button id="btn-reset-password" class="btn btn-link settings-text-action">Reset password</button>
                                    </div>
                                </div>
                            </div>
                            <div class="settings-row">
                                <div class="settings-label-group">
                                    <span class="settings-main-label">Phone</span>
                                    <div class="settings-name-value-row">
                                        <span id="settings-phone" class="settings-main-label settings-account-value text-xs">Loading...</span>
                                        <button id="btn-link-phone" class="btn btn-link settings-text-action hidden" type="button">Link</button>
                                        <button id="btn-unlink-phone" class="btn btn-link settings-text-action settings-danger-action hidden" type="button">Unlink</button>
                                    </div>
                                </div>
                            </div>
                            <div id="link-phone-editor" class="settings-row settings-link-email-editor hidden">
                                <div class="settings-label-group">
                                    <span class="settings-sub-label">Link your phone to log trips by text. We’ll text it a 6-digit code.</span>
                                    <input type="tel" id="link-phone-number" class="minimal-input" placeholder="Phone number" autocomplete="tel" inputmode="tel">
                                    <input type="text" id="link-phone-code" class="minimal-input hidden" placeholder="6-digit code" autocomplete="one-time-code" inputmode="numeric" maxlength="6">
                                    <div id="link-phone-turnstile"></div>
                                    <div class="settings-link-email-actions">
                                        <button id="btn-send-phone-code" class="btn btn-sm btn-primary" type="button">Text me a code</button>
                                        <button id="btn-verify-phone-code" class="btn btn-sm btn-primary hidden" type="button">Link phone</button>
                                        <button id="btn-cancel-link-phone" class="btn btn-sm btn-ghost" type="button">Cancel</button>
                                    </div>
                                </div>
                            </div>
                            <div class="settings-row">
                                <div class="settings-label-group">
                                    <span class="settings-main-label">Plan</span>
                                    <span id="settings-plan" class="settings-main-label settings-account-value text-xs">—</span>
                                </div>
                            </div>
                            <div class="settings-row">
                                <div class="settings-label-group">
                                    <span class="settings-main-label">Your data</span>
                                    <div class="settings-name-value-row">
                                        <span class="settings-sub-label">Your trips, profile and imported PRESTO rides, as a .zip (JSON and a trips spreadsheet)</span>
                                        <button id="btn-download-data" class="btn btn-link settings-text-action" type="button">Download</button>
                                    </div>
                                </div>
                            </div>
                            <div class="settings-row">
                                <div class="settings-label-group">
                                    <span class="settings-main-label">Delete account</span>
                                    <div class="settings-name-value-row">
                                        <span class="settings-sub-label">Removes your trips, profile, imports and phone link for good</span>
                                        <button id="btn-delete-account" class="btn btn-link settings-text-action settings-danger-action" type="button">Delete</button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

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
                    </div>

                    <div class="settings-panel-pane" data-settings-pane="preferences">
                        <div class="settings-group">
                            <!-- Primary agency only affects texted trips, so it shows once a phone is linked. -->
                            <div id="settings-agency-row" class="settings-row hidden">
                                <div class="settings-label-group">
                                    <span class="settings-main-label">Primary agency</span>
                                    <div class="settings-agency-value-row">
                                        <span id="settings-agency-display" class="settings-main-label settings-account-value">Automatic</span>
                                        <button id="btn-change-agency" class="btn btn-link settings-text-action" title="Change primary agency">Change</button>
                                    </div>
                                </div>
                                <div id="settings-agency-field" class="settings-agency-field hidden">
                                    <div class="settings-agency-search">
                                        <i data-lucide="search" class="settings-agency-search-icon" aria-hidden="true"></i>
                                        <input type="search" id="settings-agency" class="minimal-input settings-agency-input" autocomplete="off" placeholder="Search agencies" aria-label="Primary agency">
                                    </div>
                                    <button type="button" id="btn-clear-agency" class="btn btn-link settings-text-action" title="Use automatic detection">Use automatic</button>
                                </div>
                            </div>
                            <div class="settings-row">
                                <div class="settings-label-group">
                                    <span class="settings-main-label">Map stops</span>
                                    <span class="settings-sub-label">Choose boarding or exiting stops</span>
                                </div>
                                <div id="settings-map-stop-mode" class="map-view-switch" role="group" aria-label="Map stops">
                                    <button type="button" class="map-view-option active" data-map-stop-mode="boarding" aria-pressed="true">Boarding</button>
                                    <button type="button" class="map-view-option" data-map-stop-mode="exiting" aria-pressed="false">Exiting</button>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="settings-panel-pane" data-settings-pane="import">
                        <div id="presto-import-group" class="settings-group"></div>
                    </div>
                </div>
            </div>
        </div>
    `;
}

function showTab(requested) {
    const tabId = resolveSettingsTab(requested);
    document.querySelectorAll('.settings-panel-tab').forEach(tab => {
        tab.classList.toggle('active', tab.dataset.settingsTab === tabId);
    });
    document.querySelectorAll('.settings-panel-pane').forEach(pane => {
        pane.classList.toggle('active', pane.dataset.settingsPane === tabId);
    });
}

function injectPanel() {
    if (injected) return;
    injected = true;
    document.body.insertAdjacentHTML('beforeend', panelMarkup());
    refreshIcons();

    document.querySelectorAll('.settings-panel-tab').forEach(tab => {
        tab.addEventListener('click', () => showTab(tab.dataset.settingsTab));
    });
}

// Pages other than dashboard/routes don't call requireAuth() (the
// public profile page only checks Firebase auth state directly), so window.currentUser
// and window.isAdmin aren't guaranteed to be set. Reuse them when present;
// otherwise resolve isAdmin the same way requireAuth() does.
async function resolveAuthContext() {
    if (window.currentUser) {
        return { user: window.currentUser, isAdmin: !!window.isAdmin };
    }
    const user = auth.currentUser;
    if (!user) return null;
    const verification = await Auth.checkWhitelist(user.email || null, user.uid);
    return { user, isAdmin: !!verification.isAdmin };
}

async function initPanelData() {
    if (initialized) return;
    const context = await resolveAuthContext();
    if (!context) return;
    initialized = true;

    const { user, isAdmin } = context;
    await Profile.load(user);
    await Profile.loadAgencies(user);
    await Profile.init();

    // Admins already get every premium perk (see hasPremiumAccess on the
    // backend), so the plan shown here reflects what the account actually
    // gets, not just the raw isPremium flag.
    const planEl = document.getElementById('settings-plan');
    if (planEl) planEl.textContent = isAdmin ? 'Admin' : (Profile.data?.isPremium ? 'Premium' : 'Free');

    // PRESTO import is open to every signed-in (invited) user.
    initPrestoImporter({ user });

    // Phone-only accounts have no email in Firebase at all, so the password
    // row (which only makes sense once there's an email/password to reset)
    // stays hidden until one is linked. Linking uses the same Firebase
    // 'password' provider as email-link sign-in, so the account is then
    // reachable — as the same account — from either the homepage phone flow
    // or an email sign-in (e.g. on /import) instead of creating a second,
    // disconnected one.
    const emailEl = document.getElementById('settings-email');
    const passwordRow = document.querySelector('.settings-password-row');
    const linkButton = document.getElementById('btn-link-email');
    const linkEditor = document.getElementById('link-email-editor');
    const linkEmailInput = document.getElementById('link-email-address');
    const linkPasswordInput = document.getElementById('link-email-password');
    const saveLinkButton = document.getElementById('btn-save-link-email');

    if (!user.email) {
        passwordRow?.classList.add('hidden');
        linkButton?.classList.remove('hidden');
    }

    linkButton?.addEventListener('click', () => {
        linkButton.classList.add('hidden');
        linkEditor?.classList.remove('hidden');
        linkEmailInput?.focus();
    });

    document.getElementById('btn-cancel-link-email')?.addEventListener('click', () => {
        linkEditor?.classList.add('hidden');
        linkButton?.classList.remove('hidden');
        if (linkEmailInput) linkEmailInput.value = '';
        if (linkPasswordInput) linkPasswordInput.value = '';
    });

    saveLinkButton?.addEventListener('click', async () => {
        const email = linkEmailInput?.value.trim();
        const password = linkPasswordInput?.value || '';
        if (!email || !password) {
            UI.showNotification('Enter an email and password.');
            return;
        }
        saveLinkButton.disabled = true;
        saveLinkButton.textContent = 'Linking…';
        try {
            await Auth.linkEmail(email, password);
            if (emailEl) emailEl.textContent = email;
            linkEditor?.classList.add('hidden');
            passwordRow?.classList.remove('hidden');
            UI.showNotification('Email linked to your account.', 'success');
        } catch (error) {
            UI.showNotification(Auth.getErrorMessage(error.code));
        } finally {
            saveLinkButton.disabled = false;
            saveLinkButton.textContent = 'Link account';
        }
    });

    document.getElementById('btn-reset-password')?.addEventListener('click', async () => {
        const button = document.getElementById('btn-reset-password');
        if (!user.email || button?.disabled) return;
        button.disabled = true;
        button.textContent = 'Sending…';
        try {
            await Auth.sendPasswordReset(user.email);
            UI.showNotification('Password reset email sent.', 'success');
        } catch (error) {
            UI.showNotification(error.message || 'Could not send password reset email.');
        } finally {
            button.disabled = false;
            button.textContent = 'Reset password';
        }
    });

    setupPhoneLink(user);
    setupDownloadData(user);
    setupDeleteAccount({ isAdmin });

    refreshIcons();
}

// Two-step destructive button: the first tap arms it ("Tap again to confirm",
// red) for 3 seconds; a second tap inside that window runs onConfirm.
export function armTwoTap(button, { label, onConfirm, confirmMs = 3000 }) {
    let timer = null;
    const disarm = () => {
        clearTimeout(timer);
        timer = null;
        button.classList.remove('confirming');
        button.textContent = label;
    };
    button.addEventListener('click', async () => {
        if (button.disabled) return;
        if (!timer) {
            button.classList.add('confirming');
            button.textContent = 'Tap again to confirm';
            timer = setTimeout(disarm, confirmMs);
            return;
        }
        disarm();
        await onConfirm();
    });
    return { disarm };
}

function setupDeleteAccount({ isAdmin }) {
    const button = document.getElementById('btn-delete-account');
    if (!button) return;
    if (isAdmin) {
        // The server refuses too; this just says so before anything is armed.
        button.addEventListener('click', () => UI.showNotification('Admin accounts can’t be deleted here.'));
        return;
    }
    armTwoTap(button, {
        label: 'Delete',
        onConfirm: async () => {
            button.disabled = true;
            button.textContent = 'Deleting…';
            try {
                await Auth.deleteAccount();
            } catch (error) {
                UI.showNotification(error.message || 'Could not delete your account. Please try again.');
                button.disabled = false;
                button.textContent = 'Delete';
                return;
            }
            try {
                await Auth.signOut();
            } catch (error) {
                console.warn('Sign-out after account deletion failed:', error);
            }
            window.location.href = '/';
        },
    });
}

// Which phone action the row offers. A phone from a phone sign-in (Firebase
// Auth) can't be unlinked here; a phone-only account has no email to fall
// back on, so it gets neither.
export function phoneRowAction({ authPhone, profile, email }) {
    if (authPhone) return null;
    const masked = profile?.linkedPhoneMasked;
    if (typeof masked === 'string' && masked) return email ? 'unlink' : null;
    return email ? 'link' : null;
}

function setupPhoneLink(user) {
    const linkButton = document.getElementById('btn-link-phone');
    const unlinkButton = document.getElementById('btn-unlink-phone');
    const editor = document.getElementById('link-phone-editor');
    const numberInput = document.getElementById('link-phone-number');
    const codeInput = document.getElementById('link-phone-code');
    const sendButton = document.getElementById('btn-send-phone-code');
    const verifyButton = document.getElementById('btn-verify-phone-code');
    if (!linkButton || !unlinkButton || !editor) return;

    const turnstile = createTurnstileClient({ container: document.getElementById('link-phone-turnstile') });
    let pendingPhone = null;

    const syncButtons = () => {
        const action = phoneRowAction({ authPhone: Profile.phone, profile: Profile.data, email: user.email });
        const editing = !editor.classList.contains('hidden');
        linkButton.classList.toggle('hidden', action !== 'link' || editing);
        unlinkButton.classList.toggle('hidden', action !== 'unlink');
    };

    const resetEditor = () => {
        pendingPhone = null;
        editor.classList.add('hidden');
        numberInput.value = '';
        codeInput.value = '';
        numberInput.disabled = false;
        codeInput.classList.add('hidden');
        verifyButton.classList.add('hidden');
        sendButton.classList.remove('hidden');
        sendButton.textContent = 'Text me a code';
        syncButtons();
    };

    linkButton.addEventListener('click', () => {
        editor.classList.remove('hidden');
        syncButtons();
        turnstile.load().catch(() => {});
        numberInput.focus();
    });
    document.getElementById('btn-cancel-link-phone')?.addEventListener('click', resetEditor);

    sendButton.addEventListener('click', async () => {
        const phoneNumber = normalizePhone(numberInput.value);
        if (phoneNumber.replace(/\D/g, '').length < 10) {
            UI.showNotification('Enter a valid phone number.');
            return;
        }
        sendButton.disabled = true;
        sendButton.textContent = 'Sending…';
        try {
            const turnstileToken = await turnstile.getToken();
            await Auth.accountAction('link_phone_request', { phoneNumber, turnstileToken });
            pendingPhone = phoneNumber;
            numberInput.disabled = true;
            codeInput.classList.remove('hidden');
            verifyButton.classList.remove('hidden');
            sendButton.classList.add('hidden');
            codeInput.focus();
        } catch (error) {
            UI.showNotification(error.message);
            sendButton.textContent = 'Text me a code';
        } finally {
            sendButton.disabled = false;
        }
    });

    verifyButton.addEventListener('click', async () => {
        const code = codeInput.value.trim();
        if (!pendingPhone || !/^\d{6}$/.test(code)) {
            UI.showNotification('Enter the 6-digit code we texted you.');
            return;
        }
        verifyButton.disabled = true;
        verifyButton.textContent = 'Linking…';
        try {
            const result = await Auth.accountAction('link_phone_verify', { phoneNumber: pendingPhone, code });
            Profile.data = { ...(Profile.data || {}), linkedPhoneMasked: result.linkedPhoneMasked || 'Linked' };
            await Profile.syncUI(user.email);
            resetEditor();
            UI.showNotification('Phone linked. Text a route and stop to log a trip.', 'success');
        } catch (error) {
            UI.showNotification(error.message);
        } finally {
            verifyButton.disabled = false;
            verifyButton.textContent = 'Link phone';
        }
    });

    armTwoTap(unlinkButton, {
        label: 'Unlink',
        onConfirm: async () => {
            unlinkButton.disabled = true;
            unlinkButton.textContent = 'Unlinking…';
            try {
                await Auth.accountAction('unlink_phone');
                if (Profile.data) delete Profile.data.linkedPhoneMasked;
                await Profile.syncUI(user.email);
                UI.showNotification('Phone unlinked.', 'success');
            } catch (error) {
                UI.showNotification(error.message);
            } finally {
                unlinkButton.disabled = false;
                unlinkButton.textContent = 'Unlink';
                syncButtons();
            }
        },
    });

    syncButtons();
}

function setupDownloadData(user) {
    const button = document.getElementById('btn-download-data');
    button?.addEventListener('click', async () => {
        if (button.disabled) return;
        button.disabled = true;
        button.textContent = 'Preparing…';
        try {
            await downloadMyData({ db, user });
        } catch (error) {
            console.error('Data download failed:', error);
            UI.showNotification('Could not download your data. Please try again.');
        } finally {
            button.disabled = false;
            button.textContent = 'Download';
        }
    });
}

export async function openSettingsPanel({ tab } = {}) {
    injectPanel();
    ModalManager.init();
    await initPanelData();
    if (tab) showTab(tab);
    ModalManager.open('modal-settings');
}
