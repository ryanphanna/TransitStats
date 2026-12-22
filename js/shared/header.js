import { openSettingsPanel } from '../settings/panel.js';
import { refreshIcons } from './icons.js';
import { setupLogoutButton } from './logout-button.js';

/**
 * Shared Header Component
 * Injects navigation into the page.
 */
export function initHeader({ currentPage = '', profileHref = '', shareAction = false, showPass = false, showDashboard = false } = {}) {
    _render(currentPage, profileHref, shareAction, showPass, showDashboard);
}

function _render(currentPage, profileHref, shareAction, showPass, showDashboard) {
    const root = document.getElementById('app-root');
    if (!root) return;

    const logoHref = '/dashboard';

    const headerHtml = `
        <header class="header">
            <div class="header-container">
                <a href="${logoHref}" class="logo">
                     <div class="logo-icon"><i data-lucide="zap"></i></div>
                     <span class="logo-text">TransitStats</span>
                </a>

                <div class="header-actions">
                    ${showDashboard ? `
                        <a href="/dashboard" class="header-action-link" title="Dashboard">
                            <span>Dashboard</span>
                        </a>` : ''}
                    ${shareAction ? `
                        <button id="btn-header-share" class="header-action-link" title="Share your map" type="button">
                            <span>Share</span>
                        </button>` : ''}
                    ${showPass ? `
                        <a href="/pass" class="header-action-link ${currentPage === 'pass' ? 'active' : ''}" title="Annual Pass">
                            <span>Pass</span>
                        </a>` : ''}
                    ${profileHref ? `
                        <a href="${profileHref}" class="header-action-link ${currentPage === 'profile' ? 'active' : ''}" title="Profile">
                            <span>Profile</span>
                        </a>` : ''}
                    <button id="btn-header-settings" class="header-action-link" title="Settings" type="button">
                        <span>Settings</span>
                    </button>
                    <button id="btn-header-logout" class="header-action-link header-logout" type="button">
                        <span>Log out</span>
                    </button>
                </div>
            </div>
        </header>
    `;

    root.insertAdjacentHTML('afterbegin', headerHtml);
    refreshIcons();

    document.getElementById('btn-header-settings')?.addEventListener('click', () => openSettingsPanel());

    setupLogoutButton(document.getElementById('btn-header-logout'));
}
