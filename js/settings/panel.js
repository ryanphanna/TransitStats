// Settings panel shell: the modal, its tabs and opening it. Each tab's
// markup and controls live in its own module in this folder.
import { loadAccount } from '../shared/session.js';
import { Profile } from '../profile/profile.js';
import { ModalManager } from '../shared/modal-engine.js';
import { refreshIcons } from '../shared/icons.js';
import { accountPaneMarkup, setupAccountSettings } from './account.js';
import { planPaneMarkup, syncPlan } from './plan.js';
import { preferencesPaneMarkup, setupPreferences } from './preferences.js';
import { closeFinishedEmojiLinkFlow, openEmojiLinkFlow, profilePaneMarkup, setupProfileTab } from './profile-tab.js';

const TABS = [
    { id: 'account', label: 'Account' },
    { id: 'profile', label: 'Profile' },
    { id: 'preferences', label: 'Preferences' },
    { id: 'plan', label: 'Plan', adminOnly: true },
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
                        <a class="settings-panel-tab" href="/import">Import</a>
                </nav>
                <div class="settings-panel-content">${accountPaneMarkup()}
${profilePaneMarkup()}
${preferencesPaneMarkup()}
${planPaneMarkup()}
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

    document.querySelectorAll('[data-settings-tab]').forEach(tab => {
        tab.addEventListener('click', () => showTab(tab.dataset.settingsTab));
    });
}

async function initPanelData() {
    if (initialized) return;
    const context = await loadAccount();
    if (!context) return;
    initialized = true;

    const { user, isAdmin } = context;
    setViewerIsAdmin(isAdmin);
    await Profile.load(user);
    setupProfileTab(Profile);
    setupPreferences(Profile);

    syncPlan({ isAdmin, profile: Profile });

    setupAccountSettings({ user, isAdmin, profile: Profile });

    refreshIcons();
}

/** `chooseLink` goes straight to the emoji link steps, for someone who has no link yet. */
export async function openSettingsPanel({ tab, chooseLink = false } = {}) {
    injectPanel();
    ModalManager.init();
    await initPanelData();
    closeFinishedEmojiLinkFlow();
    if (tab) showTab(tab);
    if (chooseLink && initialized && !Profile.data?.username) openEmojiLinkFlow(Profile);
    ModalManager.open('modal-settings');
}
