import '../shared/error-report.js';
import { requireAuth } from '../shared/auth-guard.js';
import { initHeader } from '../shared/header.js';
import { refreshIcons } from '../shared/icons.js';
import { ModalManager } from '../shared/modal-engine.js';
import { Profile } from '../profile/profile.js';
import { Utils } from '../utils.js';
import { UI } from '../ui-utils.js';
import { MapEngine } from '../map/map-engine.js';
import { DashboardData } from '../map/dashboard-data.js';
import { renderAtlasCard } from '../shared/atlas-card.js';
import { openSharePanel } from '../shared/share-panel.js';
import { openPhoneLink, openSettingsPanel } from '../settings/panel.js';
import { rematchUnmatchedPresto } from '../presto/rematch.js';

window.Utils = Utils;
window.refreshIcons = refreshIcons;

function setupShareMap() {
    const shareButton = document.getElementById('atlas-share-map');
    if (!shareButton) return;

    shareButton.addEventListener('click', () => {
        const username = Profile.data?.username;
        if (!username || !Profile.data?.isPublic) {
            UI.showNotification(username ? 'Turn on your public profile first.' : 'Set up your public identity first.');
            openSettingsPanel({ tab: 'profile' });
            return;
        }

        openSharePanel({
            username,
            url: `${window.location.origin}/user/${encodeURIComponent(username)}`,
            title: `${Profile.getDisplayName() || 'My'} TransitStats map`,
        });
    });
}

async function init() {
    // Keep the page visibly active while Firebase restores a persisted session.
    // The card is replaced with the signed-in content after auth resolves.
    renderAtlasCard({ loading: true });
    if (window.L) {
        MapEngine.init();
    }

    const { user, isAdmin } = await requireAuth();
    // Exit guesses for trips with no exit recorded are admin-only.
    MapEngine.setShowEstimatedExits(isAdmin === true);
    ModalManager.init();

    await Profile.load(user);
    renderAtlasCard({ signedIn: true, loading: true });
    const profileHref = Profile.data?.isPublic && Profile.data?.username
        ? `/user/${encodeURIComponent(Profile.data.username)}`
        : '';
    initHeader({ currentPage: 'dashboard', profileHref, showPass: true });
    setupShareMap();
    if (window.location.hash === '#connect-phone') {
        window.history.replaceState(window.history.state, '', window.location.pathname);
        void openPhoneLink();
    }

    void DashboardData.start(user.uid).then(() => rematchUnmatchedPresto(user.uid)).then((matched) => {
        if (matched) DashboardData.refreshSoon();
    });

    refreshIcons();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
