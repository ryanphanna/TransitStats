// Settings panel shell: the modal, its tabs and opening it. Each tab's
// markup and controls live in its own module in this folder.
import { auth } from '../firebase.js';
import { Auth } from '../auth.js';
import { Profile } from '../profile.js';
import { ModalManager } from '../shared/modal-engine.js';
import { refreshIcons } from '../shared/icons.js';
import { initPrestoImporter } from '../presto-importer.js';
import { accountPaneMarkup, setupAccountSettings } from './account.js';
import { initializeIdentityPicker } from './identity-picker.js';
import { planPaneMarkup, syncPlan } from './plan.js';
import { preferencesPaneMarkup, setupPreferences } from './preferences.js';
import { profilePaneMarkup, setupProfileTab } from './profile-tab.js';

const TABS = [
    { id: 'account', label: 'Account' },
    { id: 'profile', label: 'Profile' },
    { id: 'preferences', label: 'Preferences' },
    { id: 'plan', label: 'Plan', adminOnly: true },
    { id: 'import', label: 'Import' },
];

// The Plan tab is admin-only; set once the account is known.
let viewerIsAdmin = false;

// Old tab names (links, other pages) open the tab their settings moved to.
const TAB_ALIASES = { sharing: 'profile', map: 'preferences' };

export function setViewerIsAdmin(isAdmin) {
    viewerIsAdmin = !!isAdmin;
    document.querySelectorAll('.settings-panel-tab').forEach(tab => {
        const config = TABS.find(t => t.id === tab.dataset.settingsTab);
        if (config?.adminOnly) tab.classList.toggle('hidden', !viewerIsAdmin);
    });
}

export function resolveSettingsTab(tabId) {
    const id = TAB_ALIASES[tabId] || tabId;
    return TABS.some(tab => tab.id === id && (!tab.adminOnly || viewerIsAdmin)) ? id : TABS[0].id;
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
                        <button type="button" class="settings-panel-tab ${index === 0 ? 'active' : ''} ${tab.adminOnly ? 'hidden' : ''}" data-settings-tab="${tab.id}">${tab.label}</button>
                    `).join('')}
                </nav>
                <div class="settings-panel-content">${accountPaneMarkup()}
${profilePaneMarkup()}
${preferencesPaneMarkup()}
${planPaneMarkup()}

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
    // The tabs read these too (the custom link row, for one), as they do after requireAuth().
    window.currentUser = user;
    window.isAdmin = !!verification.isAdmin;
    return { user, isAdmin: window.isAdmin };
}

async function initPanelData() {
    if (initialized) return;
    const context = await resolveAuthContext();
    if (!context) return;
    initialized = true;

    const { user, isAdmin } = context;
    setViewerIsAdmin(isAdmin);
    await Profile.load(user);
    setupProfileTab(Profile);
    setupPreferences(Profile);
    initializeIdentityPicker(Profile);

    syncPlan({ isAdmin, profile: Profile });

    // PRESTO import is open to every signed-in (invited) user.
    initPrestoImporter({ user });

    setupAccountSettings({ user, isAdmin, profile: Profile });

    refreshIcons();
}

export async function openSettingsPanel({ tab } = {}) {
    injectPanel();
    ModalManager.init();
    await initPanelData();
    if (tab) showTab(tab);
    ModalManager.open('modal-settings');
}
