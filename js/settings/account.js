// Settings → Account: email (and linking one), password reset, phone link, log out,
// data download and account deletion.
import { auth, db } from '../firebase.js';
import { Auth } from '../auth.js';
import { UI } from '../ui-utils.js';
import { normalizePhone } from '../profile/phone-fields.js';
import { linkedPhoneDisplay } from '../profile/fields.js';
import { downloadMyData } from '../shared/data-export.js';
import { createTurnstileClient } from '../shared/turnstile.js';
import { setupLogoutButton } from '../shared/logout-button.js';
import { armTwoTap, initDeleteAccountFlow } from './delete-account-flow.js';

export function accountPaneMarkup() {
    return `
                    <div class="settings-panel-pane active" data-settings-pane="account">
                        <div id="delete-account-flow" class="hidden"></div>
                        <div id="account-settings-group" class="settings-group">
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
                            <div class="settings-row settings-logout-row">
                                <div class="settings-label-group">
                                    <span class="settings-main-label">Log out</span>
                                    <div class="settings-name-value-row">
                                        <span class="settings-sub-label">Your trips stay saved</span>
                                        <button id="btn-settings-logout" class="btn btn-link settings-text-action" type="button">Log out</button>
                                    </div>
                                </div>
                            </div>
                            <div class="settings-row">
                                <div class="settings-label-group">
                                    <span class="settings-main-label">Your data</span>
                                    <div class="settings-name-value-row">
                                        <span class="settings-sub-label">All your trips and settings, as a .zip</span>
                                        <button id="btn-download-data" class="btn btn-link settings-text-action" type="button">Download</button>
                                    </div>
                                </div>
                            </div>
                            <div class="settings-row">
                                <div class="settings-label-group">
                                    <span class="settings-main-label">Delete account</span>
                                    <div class="settings-name-value-row">
                                        <span class="settings-sub-label">Removes your trips, profile, imports and phone link for good</span>
                                        <button id="btn-delete-account" class="btn btn-link settings-text-action settings-danger-action" type="button">Delete account</button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>`;
}

// Fills the Email and Phone rows from the loaded profile.
export function syncAccountRows(profile, email) {
    const emailEl = document.getElementById('settings-email');
    const phoneEl = document.getElementById('settings-phone');

    if (emailEl) emailEl.textContent = email || auth.currentUser?.email || '—';
    if (phoneEl) phoneEl.textContent = linkedPhoneDisplay(profile.phone, profile.data);
}

export function setupAccountSettings({ user, isAdmin, profile }) {
    setupEmailLink(user);
    setupPasswordReset(user);
    setupPhoneLink(user, profile);
    setupLogout();
    setupDownloadData(user);
    setupDeleteAccount({ isAdmin, user });
}

// Firebase counts an email-link sign-in as the 'password' provider too; only the account record it loads
// says whether a password exists. Without that record, assume one does.
export function hasPassword(user) {
    const record = user?.reloadUserInfo;
    return !record || Boolean(record.passwordHash);
}

// Phone-only accounts have no email in Firebase at all, so the password
// row (which only makes sense once there's an email/password to reset)
// stays hidden until one is linked. Linking uses the same Firebase
// 'password' provider as email-link sign-in, so the account is then
// reachable — as the same account — from either the homepage phone flow
// or an email sign-in (e.g. on /import) instead of creating a second,
// disconnected one.
function setupEmailLink(user) {
    const emailEl = document.getElementById('settings-email');
    const passwordRow = document.querySelector('.settings-password-row');
    const linkButton = document.getElementById('btn-link-email');
    const linkEditor = document.getElementById('link-email-editor');
    const linkEmailInput = document.getElementById('link-email-address');
    const linkPasswordInput = document.getElementById('link-email-password');
    const saveLinkButton = document.getElementById('btn-save-link-email');

    // Someone who joined by email link never set a password, so there is none to reset.
    if (!user.email || !hasPassword(user)) passwordRow?.classList.add('hidden');
    if (!user.email) {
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
}

function setupPasswordReset(user) {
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
}

function setupDeleteAccount({ isAdmin, user }) {
    const button = document.getElementById('btn-delete-account');
    if (!button) return;
    if (isAdmin) {
        // The server refuses too; this just says so before anything opens.
        button.addEventListener('click', () => UI.showNotification('Admin accounts can’t be deleted here.'));
        return;
    }
    const group = document.getElementById('account-settings-group');
    const flow = document.getElementById('delete-account-flow');
    const close = () => {
        flow.classList.add('hidden');
        flow.innerHTML = '';
        group.classList.remove('hidden');
    };
    button.addEventListener('click', () => {
        initDeleteAccountFlow({ container: flow, user, db, onClose: close });
        group.classList.add('hidden');
        flow.classList.remove('hidden');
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

function setupPhoneLink(user, profile) {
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
        const action = phoneRowAction({ authPhone: profile.phone, profile: profile.data, email: user.email });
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
            profile.data = { ...(profile.data || {}), linkedPhoneMasked: result.linkedPhoneMasked || 'Linked' };
            await profile.syncUI(user.email);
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
                if (profile.data) delete profile.data.linkedPhoneMasked;
                await profile.syncUI(user.email);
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

// Shown only on phones, where the header has no room for Log out.
function setupLogout() {
    setupLogoutButton(document.getElementById('btn-settings-logout'));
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
