import '../shared/error-report.js';
import { requireAuth } from '../shared/auth-guard.js';
import { initHeader } from '../shared/header.js';
import { syncHeaderProfileLink } from '../shared/header-profile-link.js';
import { refreshIcons } from '../shared/icons.js';
import { ModalManager } from '../shared/modal-engine.js';
import { Profile } from '../profile/profile.js';
import { Utils } from '../utils.js';
import { UI } from '../ui-utils.js';
import { holdPhoneEdges } from '../map/phone-edges.js';
import { MapEngine } from '../map/map-engine.js';
import { DashboardData } from '../map/dashboard-data.js';
import { renderAtlasCard } from '../shared/atlas-card.js';
import { openSharePanel } from '../shared/share-panel.js';
import { openSettingsPanel } from '../settings/panel.js';
import { rematchUnmatchedPresto } from '../presto/rematch.js';

window.Utils = Utils;
window.refreshIcons = refreshIcons;

function setupShareMap() {
    const shareButton = document.getElementById('atlas-share-map');
    if (!shareButton) return;

    shareButton.addEventListener('click', () => {
        const username = Profile.data?.username;
        if (!username) {
            openSettingsPanel({ tab: 'profile', chooseLink: true });
            return;
        }
        if (!Profile.data?.isPublic) {
            UI.showNotification('Turn on your public profile first.');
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
    holdPhoneEdges();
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
    initHeader({ currentPage: 'dashboard', showProfile: true, showPass: true });
    syncHeaderProfileLink(Profile);
    setupShareMap();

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
