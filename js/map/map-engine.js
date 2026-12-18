// The dashboard's map: draws the rider's points (js/map/dashboard-data.js) and remembers the view.
import { createMapSurface, DEFAULT_MAP_CENTER, DEFAULT_MAP_OVERVIEW_ZOOM } from './map-surface.js';
import { addMapPointMarkers, fitMapToDensePoints, getAtlasMapFitOptions } from './map-presentation.js';

const LAST_VIEW_KEY = 'transitstats-map-last-view';
const STOP_MODE_KEY = 'transitstats-map-stop-mode';

function readLastMapView() {
    try {
        const view = JSON.parse(localStorage.getItem(LAST_VIEW_KEY) || 'null');
        const [lat, lng] = view?.center || [];
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(view.zoom)) return null;
        return { center: [lat, lng], zoom: view.zoom };
    } catch {
        return null;
    }
}

function saveLastMapView(map) {
    try {
        const { lat, lng } = map.getCenter();
        localStorage.setItem(LAST_VIEW_KEY, JSON.stringify({ center: [lat, lng], zoom: map.getZoom() }));
    } catch {
        // Storage can be unavailable (private mode); the map just opens on the overview.
    }
}

function readStopMode() {
    try { return localStorage.getItem(STOP_MODE_KEY) === 'exiting' ? 'exiting' : 'boarding'; } catch { return 'boarding'; }
}

export const MapEngine = {
    map: null,
    points: [],
    filter: readStopMode(),
    _markers: null,
    _renderer: null,
    _hasFitted: false,
    _isDragging: false,
    _renderQueued: false,
    // Exit guesses for rides with no recorded exit are an admin-only
    // suggestion. Off by default so a page that never sets this stays safe.
    _showEstimatedExits: false,

    init() {
        if (this.map) return;
        const container = document.getElementById('main-map');
        if (!container || container._leaflet_id) return;

        // Reopen where the map last settled on the rider's stops, so coming
        // back to the dashboard doesn't flash a zoomed-out region first.
        const lastView = readLastMapView();
        const isDark = document.body.classList.contains('dark')
            || document.documentElement.dataset.theme === 'dark';
        try {
            const surface = createMapSurface({
                containerId: 'main-map',
                center: lastView?.center || DEFAULT_MAP_CENTER,
                zoom: lastView?.zoom ?? DEFAULT_MAP_OVERVIEW_ZOOM,
                tileTheme: isDark ? 'dark_all' : 'light_all',
            });
            this.map = surface.map;
            this._markers = surface.markers;
            this._renderer = surface.renderer;
        } catch (err) {
            console.error('MapEngine: Failed to initialize Leaflet:', err);
            return;
        }
        this.map.on('dragstart', () => {
            this._isDragging = true;
            this._hasFitted = true; // the rider chose a view: don't move the map under them
        });
        this.map.on('dragend', () => {
            this._isDragging = false;
            if (this._renderQueued) this.render();
        });
        this.render();
    },

    /** points: [{ lat, lng, type: 'start'|'end', usage, labels, estimated }] */
    setPoints(points) {
        this.points = Array.isArray(points) ? points : [];
        this.render();
    },

    setFilter(filter) {
        const next = filter === 'exiting' ? 'exiting' : 'boarding';
        if (next === this.filter && this.map) return;
        this.filter = next;
        try { localStorage.setItem(STOP_MODE_KEY, next); } catch { /* storage unavailable */ }
        this.render();
    },

    /**
     * Admins see a guessed exit (drawn as an estimate) for rides with no exit
     * recorded; everyone else sees no exit at all for those rides.
     */
    setShowEstimatedExits(enabled) {
        if ((enabled === true) === this._showEstimatedExits) return;
        this._showEstimatedExits = enabled === true;
        this.render();
    },

    visiblePoints() {
        const type = this.filter === 'exiting' ? 'end' : 'start';
        return this.points.filter(point => point.type === type && (this._showEstimatedExits || !point.estimated));
    },

    render() {
        if (!this.map || !this._markers) return;
        if (this._isDragging) {
            this._renderQueued = true;
            return;
        }
        this._renderQueued = false;
        const points = this.visiblePoints();
        addMapPointMarkers({ map: this.map, markers: this._markers, renderer: this._renderer, points });

        // Fit once, to the region ridden most, not to every continent at once.
        if (this._hasFitted || points.length === 0) return;
        if (fitMapToDensePoints(this.map, points, getAtlasMapFitOptions())) {
            this._hasFitted = true;
            saveLastMapView(this.map);
        }
    },
};

// Settings (and the saved profile) change the map's boarding/exiting mode
// without importing the map; it listens here so the open map follows along.
if (typeof window !== 'undefined') {
    window.addEventListener('ts:map-stop-mode', event => {
        if (MapEngine.map) MapEngine.setFilter(event.detail);
        else MapEngine.filter = event.detail === 'exiting' ? 'exiting' : 'boarding';
    });
}
