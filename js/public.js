import './shared/error-report.js';
import {
    addMapPointMarkers,
    fitMapToDensePoints,
    getAtlasMapFitOptions,
} from './map/map-presentation.js';
import { createMapSurface, DEFAULT_MAP_CENTER, DEFAULT_MAP_OVERVIEW_ZOOM } from './map/map-surface.js';
import { holdPhoneEdges } from './map/phone-edges.js';
import { refreshIcons } from './shared/icons.js';
import { getPublicProfileUrl } from './shared/function-urls.js';
import { openSharePanel } from './shared/share-panel.js';
import {
    setAtlasStats,
    getAtlasPageTitle,
    renderAtlasCard,
    setAtlasDisplayName,
} from './shared/atlas-card.js';

const PUBLIC_PROFILE_CACHE_PREFIX = 'transitstats-public-profile:';
const PUBLIC_PROFILE_CACHE_TTL_MS = 5 * 60 * 1000;
let publicMapState = null;
let publicMapRefitFrame = null;
let publicHeaderRendered = false;

holdPhoneEdges();

function shareCurrentPage() {
    const pathMatch = window.location.pathname.match(/^\/user\/([^/]+)\/?$/i);
    const username = pathMatch
        ? decodeURIComponent(pathMatch[1])
        : new URLSearchParams(window.location.search).get('user');
    const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);
    openSharePanel({
        username,
        url: window.location.href,
        title: document.title,
        heading: 'Share this map',
        origin: isLocal ? 'https://transitstats.fyi' : window.location.origin,
    });
}

function updatePublicNavigation(user) {
    const signedIn = Boolean(user);
    const branding = document.querySelector('.public-branding');
    const cardAction = document.querySelector('.atlas-card-cta');

    if (branding) branding.href = signedIn ? '/dashboard' : '/';

    // Viewing your own public profile while signed in: the card keeps a
    // real action instead of going empty, matching the dashboard's card,
    // which always keeps "Share your map" in place.
    if (signedIn && cardAction && cardAction.tagName === 'A') {
        const shareButton = document.createElement('button');
        shareButton.id = 'atlas-share-map';
        shareButton.className = 'atlas-card-cta';
        shareButton.type = 'button';
        shareButton.innerHTML = 'Share your map <span aria-hidden="true">→</span>';
        shareButton.addEventListener('click', shareCurrentPage);
        cardAction.replaceWith(shareButton);
    }
    if (signedIn && !publicHeaderRendered) {
        publicHeaderRendered = true;
        // The signed-in header brings Firebase, settings and the importer, so
        // visitors who aren't signed in never download it.
        void Promise.all([import('./shared/header.js'), isOwnProfile(user)]).then(([{ initHeader }, own]) => {
            initHeader({ currentPage: 'dashboard', shareAction: true, showDashboard: own });
            // The header brings its own logo; the visitor's logo underneath would show as a second one.
            document.querySelector('.public-branding')?.remove();
            document.getElementById('btn-header-share')?.addEventListener('click', shareCurrentPage);
        }).catch((error) => console.warn('Public profile header unavailable:', error.message));
    }
    if (signedIn || !cardAction) return;

    cardAction.href = '/';
    cardAction.innerHTML = 'Make your own map <span aria-hidden="true">→</span>';
}

// True when the signed-in user is looking at their own profile.
async function isOwnProfile(user) {
    const pathMatch = window.location.pathname.match(/^\/user\/([^/]+)\/?$/i);
    const pageUsername = pathMatch ? decodeURIComponent(pathMatch[1]) : new URLSearchParams(window.location.search).get('user');
    if (!pageUsername) return false;
    try {
        const { Profile } = await import('./profile/profile.js');
        await Profile.load(user);
        const [{ isOwnProfilePage }, { db }] = await Promise.all([import('./profile/fields.js'), import('./firebase.js')]);
        return await isOwnProfilePage(Profile.data, user.uid, pageUsername, async name => {
            const entry = await db.collection('usernames').doc(name).get();
            return entry.exists() ? entry.data() : null;
        });
    } catch (error) {
        console.warn('Own profile check unavailable:', error.message);
        return false;
    }
}

async function initializePublicNavigation() {
    // Public profiles do not need Firestore or auth to render. Keep this
    // optional navigation enhancement off the critical loading path.
    const { auth, authPersistenceReady } = await import('./firebase.js');
    auth.onAuthStateChanged(updatePublicNavigation);
    try {
        await authPersistenceReady;
        await auth.authStateReady();
        updatePublicNavigation(auth.currentUser);
        const { restoreUser } = await import('./shared/session.js');
        await restoreUser(); // onAuthStateChanged updates the page
    } catch (error) {
        console.warn('Public profile auth state unavailable:', error.message);
        updatePublicNavigation(null);
    }
}

function getPublicProfileCacheKey(username) {
    return `${PUBLIC_PROFILE_CACHE_PREFIX}${username.trim().toLowerCase()}`;
}

function readCachedPublicProfile(username) {
    try {
        const cached = JSON.parse(localStorage.getItem(getPublicProfileCacheKey(username)) || 'null');
        if (!cached?.data || Date.now() - cached.cachedAt >= PUBLIC_PROFILE_CACHE_TTL_MS) return null;
        return cached.data;
    } catch (error) {
        console.warn('Public profile cache unavailable:', error);
        return null;
    }
}

function writeCachedPublicProfile(username, data) {
    try {
        localStorage.setItem(getPublicProfileCacheKey(username), JSON.stringify({
            cachedAt: Date.now(),
            data,
        }));
    } catch (error) {
        console.warn('Public profile cache could not be saved:', error);
    }
}

function readEmbeddedPublicProfile() {
    const element = document.getElementById('public-profile-data');
    if (!element) return null;
    try {
        const data = JSON.parse(element.textContent || 'null');
        return data && typeof data === 'object' && Array.isArray(data.points) ? data : null;
    } catch (error) {
        console.warn('Embedded public profile unreadable:', error);
        return null;
    }
}

function clearCachedPublicProfile(username) {
    try {
        localStorage.removeItem(getPublicProfileCacheKey(username));
    } catch (error) {
        console.warn('Public profile cache could not be cleared:', error);
    }
}

// Public Profile Logic
document.addEventListener('DOMContentLoaded', async () => {
    // Public profiles use the light presentation consistently; the signed-in
    // dashboard can still follow each rider's theme preference.
    document.documentElement.dataset.theme = 'light';
    document.body.classList.remove('dark');
    renderAtlasCard({ publicProfile: true, loading: true });
    const scheduleNavigation = window.requestIdleCallback || ((callback) => setTimeout(callback, 1000));
    scheduleNavigation(() => void initializePublicNavigation());
    refreshIcons();
    const pathMatch = window.location.pathname.match(/^\/user\/([^/]+)\/?$/i);
    const params = new URLSearchParams(window.location.search);
    const username = pathMatch ? decodeURIComponent(pathMatch[1]) : params.get('user');

    if (!username) {
        showError('Profile not found', 'No public profile was specified.');
        return;
    }

    const normalizedUsername = username.trim().toLowerCase();
    // /user/<name> pages arrive with the profile already in them (the
    // publicProfilePage function adds it), so no second request is needed.
    const embeddedData = pathMatch ? readEmbeddedPublicProfile() : null;
    if (embeddedData) {
        writeCachedPublicProfile(normalizedUsername, embeddedData);
        renderPublicProfile(embeddedData);
        return;
    }
    const cachedData = readCachedPublicProfile(normalizedUsername);
    if (cachedData) renderPublicProfile(cachedData);

    try {
        // Trips are never publicly readable from Firestore (see firestore.rules) —
        // this endpoint reads them server-side with the Admin SDK and returns only
        // aggregate/anonymized fields (totals + lat/lng points, no route/stop/userId).
        const res = await fetch(`${getPublicProfileUrl()}?user=${encodeURIComponent(normalizedUsername)}`, {
            cache: 'default',
        });
        const errorData = res.ok ? null : await res.json().catch(() => ({}));
        if (errorData?.code === 'COMING_SOON') {
            clearCachedPublicProfile(normalizedUsername);
            showError('Public profiles are coming soon.', 'Public profiles are not available to everyone yet.');
            return;
        }
        if (res.status === 404) {
            clearCachedPublicProfile(normalizedUsername);
            showError('Profile not found', 'That profile link does not point to an available TransitStats profile.');
            return;
        }
        if (res.status === 403) {
            clearCachedPublicProfile(normalizedUsername);
            showError('This profile is private', 'The owner has not enabled public sharing for this map.');
            return;
        }
        if (!res.ok) {
            if (cachedData) {
                console.warn('Public profile refresh failed; keeping cached profile.');
                return;
            }
            showError('We could not load this profile', errorData.error || 'Please try again later.');
            return;
        }

        const data = await res.json();
        writeCachedPublicProfile(normalizedUsername, data);
        renderPublicProfile(data);

    } catch (error) {
        if (cachedData) {
            console.warn('Public profile refresh failed; keeping cached profile.', error);
            return;
        }
        console.error('Error loading profile:', error);
        showError('We could not load this profile', 'Please try again later.');
    }
});

function renderPublicProfile(data) {
    if (data.canonicalUsername) {
        const canonicalPath = `/user/${encodeURIComponent(data.canonicalUsername)}`;
        if (window.location.pathname !== canonicalPath) {
            window.history.replaceState({}, document.title, canonicalPath);
        }
    }

    // Render Profile Header
    const displayName = data.displayName || 'Traveler';
    setAtlasDisplayName(displayName);
    document.title = getAtlasPageTitle(displayName);

    // Render the same dashboard facts as the signed-in card.
    setAtlasStats({
        lifetime: data.totalTrips ?? 0,
        month: data.thisMonth ?? 0,
        week: data.thisWeek ?? 0,
        days: data.daysRidden ?? 0,
        agencies: data.agencies ?? 0,
        countries: data.countries ?? 0,
    });
    const atlasCard = document.querySelector('[data-atlas-card]');
    atlasCard?.classList.remove('is-loading');
    atlasCard?.setAttribute('aria-busy', 'false');

    // Render Map
    const refitPublicMap = initPublicMap(data.points, data.mapStopMode);
    document.querySelector('.public-view')?.classList.remove('is-loading');
    document.getElementById('public-map-loading')?.remove();
    // The map can be measured before the loading state is removed. Refit
    // once the public profile has its final viewport so no city is lost.
    if (publicMapRefitFrame) cancelAnimationFrame(publicMapRefitFrame);
    publicMapRefitFrame = refitPublicMap
        ? requestAnimationFrame(() => {
            publicMapRefitFrame = null;
            refitPublicMap();
        })
        : null;
}

function showError(title, message) {
    document.querySelector('.public-view')?.classList.remove('is-loading');
    document.querySelector('.dashboard-map')?.setAttribute('hidden', '');
    document.querySelector('.dashboard-map-wash')?.setAttribute('hidden', '');
    document.getElementById('public-map-loading')?.remove();
    document.querySelector('.dashboard-atlas-hero-inner')?.setAttribute('hidden', '');

    const error = document.getElementById('public-error');
    if (!error) {
        console.error(title, message);
        return;
    }

    document.getElementById('public-error-title').textContent = title;
    document.getElementById('public-error-message').textContent = message;
    error.hidden = false;
}

function initPublicMap(points, mapStopMode = 'boarding') {
    if (!publicMapState) {
        publicMapState = {
            surface: createMapSurface({
                containerId: 'publicMap',
                center: DEFAULT_MAP_CENTER,
                zoom: DEFAULT_MAP_OVERVIEW_ZOOM,
                tileTheme: 'light_all',
            }),
            hasFitted: false,
            hasUserInteracted: false,
            isFitting: false,
        };
        const { map } = publicMapState.surface;
        map.on('dragstart zoomstart', () => {
            if (!publicMapState.isFitting) publicMapState.hasUserInteracted = true;
        });
    }
    const { surface } = publicMapState;
    const { map, markers, renderer } = surface;
    let refit = null;

    if (Array.isArray(points)) {
        const visibleType = mapStopMode === 'exiting' ? 'end' : 'start';
        const visiblePoints = points.filter(point => point.type === visibleType);
        addMapPointMarkers({
            map,
            markers,
            renderer,
            points: visiblePoints,
        });

        if (!publicMapState.hasUserInteracted && visiblePoints.length > 0) {
            refit = () => {
                publicMapState.isFitting = true;
                fitMapToDensePoints(map, visiblePoints, getAtlasMapFitOptions());
                requestAnimationFrame(() => {
                    if (publicMapState) publicMapState.isFitting = false;
                });
            };
            if (!publicMapState.hasFitted) {
                refit();
                publicMapState.hasFitted = true;
            }
        }
    }

    return refit;
}
