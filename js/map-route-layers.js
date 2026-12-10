// Dashboard map views. "Stops" is the normal dashboard map; "Trips"
// draws trips along Atlas route shapes (repeated trips darker) and "Routes
// ridden" shows every route of the rider's main agency in grey with the
// ridden stretches in colour. Only one view is shown at a time, and route
// data is fetched only when a route view is opened.
import { MapEngine } from './map-engine.js';
import { loadAgencyRouteList, loadAgencyRouteShapes, loadAtlasRoutes } from './atlas-routes.js';
import { fitMapToDensePoints, getAtlasMapFitOptions } from './map-presentation.js';
import { getTripRouteLabel, getTripStopLabel } from './trip-display.js';
import {
    buildCorridorPopup,
    clipTripToRoute,
    countRiddenRoutes,
    getCorridorStyle,
    getDensestCorridorViewport,
    pickRiddenAgency,
    routeMatches,
} from './map-corridors.js';
import { tripAgency } from './shared/trip-stats.js';

export const MAP_VIEWS = Object.freeze([
    { id: 'stops', label: 'Stops' },
    { id: 'trips', label: 'Trips' },
    { id: 'ridden', label: 'Routes' },
]);

/** The view a URL asks for (`?view=trips|ridden`); anything else is the stop map. */
export function parseMapView(search = '') {
    const view = new URLSearchParams(search).get('view');
    return view === 'trips' || view === 'ridden' ? view : 'stops';
}

/**
 * What a route view says once its lines are drawn: `count` goes inside the
 * selected Views button (`short`, with `value` + `label` as its spoken
 * name), and `status` is a short message for failure or nothing to draw,
 * shown in a pill above the switch. While loading (and for Stops) nothing.
 */
export function describeMapView({ view, state = 'loading', agency = '', counts = null } = {}) {
    const none = { count: null, status: '' };
    if (view === 'trips') {
        if (state === 'empty') return { ...none, status: 'No trips with a known route yet' };
        if (state === 'loading') return none;
        if (state === 'error') return { ...none, status: 'Route lines didn’t load. Tap Trips to retry.' };
        // Guessed exits (admin-only) stay dashed on the map but out of the count.
        const { complete = 0 } = counts || {};
        return { ...none, count: { value: formatCount(complete), label: complete === 1 ? 'trip' : 'trips', short: formatCount(complete) } };
    }
    if (view === 'ridden') {
        if (state === 'empty' || !agency) return { ...none, status: 'No trips yet, so no routes ridden' };
        if (state === 'loading') return none;
        if (state === 'error') return { ...none, status: `${agency} routes didn’t load. Tap Routes to retry.` };
        const { ridden = 0, total = 0 } = counts || {};
        const label = `/ ${formatCount(total)} ${agency} ${total === 1 ? 'route' : 'routes'}`;
        return { ...none, count: { value: formatCount(ridden), label, short: `${formatCount(ridden)}/${formatCount(total)}` } };
    }
    return none;
}

const COUNT_FORMAT = new Intl.NumberFormat('en-CA');
function formatCount(value) {
    return COUNT_FORMAT.format(Number(value) || 0);
}

function lineCoordinates(geometry) {
    if (geometry?.type === 'LineString') return geometry.coordinates || [];
    if (geometry?.type === 'MultiLineString') return (geometry.coordinates || []).flat();
    return [];
}

/**
 * The grey network only needs each street once. Atlas sends a shape per
 * direction and service pattern (759 for the TTC); a shape whose every point
 * lies within ~50 m of a longer shape of the same route adds nothing visible,
 * so it is dropped. Exact and reversed duplicates go the same way.
 */
export function collapseCoveredShapes(features = []) {
    const byRoute = new Map();
    features.forEach(feature => {
        const key = `${feature.__agency || ''}|${feature.properties?.routeShortName || feature.properties?.routeId || ''}`;
        if (!byRoute.has(key)) byRoute.set(key, []);
        byRoute.get(key).push(feature);
    });
    const cell = ([lng, lat]) => `${Math.round(lng * 2000)},${Math.round(lat * 2000)}`;
    const kept = [];
    byRoute.forEach(shapes => {
        const covered = new Set();
        shapes
            .map(feature => ({ feature, coordinates: lineCoordinates(feature.geometry) }))
            .sort((a, b) => b.coordinates.length - a.coordinates.length)
            .forEach(({ feature, coordinates }) => {
                const cells = coordinates.map(cell);
                if (cells.length > 0 && cells.every(key => covered.has(key))) return;
                cells.forEach(key => covered.add(key));
                kept.push(feature);
            });
    });
    return kept;
}

// The divider colour, as long as it is solid (a see-through colour would
// stack darker where shapes overlap); dark mode's divider is see-through.
function networkGrey() {
    const isDark = document.body.classList.contains('dark') || document.documentElement.dataset.theme === 'dark';
    const token = getComputedStyle(document.documentElement).getPropertyValue('--border-outer').trim();
    if (!isDark && /^#[\da-f]{3,6}$/i.test(token)) return token;
    return isDark ? '#3a4b48' : '#d5e1dd';
}

function tripRouteSignature(trips = []) {
    return [...new Set(trips
        .map(trip => `${String(trip.agency || '').trim()}|${String(trip.route || '').trim()}`)
        .filter(key => !key.startsWith('|') && !key.endsWith('|')))].sort().join(',');
}

export const MapRouteViews = {
    view: 'stops',
    _getTrips: () => [],
    _control: null,
    _buttons: [],
    _status: null,
    _caption: null,
    // Each route view keeps its own drawn lines; switching only adds/removes them.
    _corridorLayers: { trips: null, ridden: null },
    _corridorCaches: { trips: null, ridden: null },
    _clean: { trips: false, ridden: false }, // drawn and unchanged since
    _cleanTrips: { trips: null, ridden: null }, // the trips array each was drawn from
    _captions: { trips: {}, ridden: {} },
    _networkBounds: null,
    _networkLayer: null,
    _tripLines: null, // { signature, features } once loaded
    _tripLinesRequest: null, // { signature, promise }
    _tripLinesFailed: null, // signature that last failed
    _ridden: null, // { agency, routes, features }
    _riddenRequest: null,
    _riddenFailed: null, // agency that last failed
    // The route view still owed its one fit since it was opened:
    // { view, done: null | 'corridors' | 'network', center, zoom }.
    _fit: null,

    /**
     * Adds the Views switch to the dashboard map and opens `initialView`.
     * Admin-only for now: anyone else gets the plain stop map, no switch and no
     * route data, whatever the URL asks for.
     */
    init({ getTrips, initialView = 'stops', isAdmin = false } = {}) {
        if (isAdmin !== true || !MapEngine.map || this._control) return;
        this._getTrips = typeof getTrips === 'function' ? getTrips : () => MapEngine.trips || [];
        this._networkLayer = L.layerGroup();
        this._corridorLayers = { trips: L.layerGroup(), ridden: L.layerGroup() };
        this._corridorCaches = { trips: null, ridden: null };
        this._clean = { trips: false, ridden: false };
        this._cleanTrips = { trips: null, ridden: null };
        this._captions = { trips: {}, ridden: {} };
        // One canvas for every route line: hundreds of shapes as SVG paths
        // made panning and zooming lag.
        this._renderer = typeof L.canvas === 'function' ? L.canvas({ padding: 0.5 }) : undefined;
        this._addControl();
        this.setView(initialView, { updateUrl: false, fit: true });
    },

    _addControl() {
        const control = L.control({ position: 'bottomright' });
        control.onAdd = () => {
            const container = L.DomUtil.create('div', 'map-view-control');
            const caption = L.DomUtil.create('div', 'map-view-caption hidden', container);
            caption.setAttribute('aria-live', 'polite');
            this._status = L.DomUtil.create('p', 'map-view-status', caption);
            this._caption = caption;

            const group = L.DomUtil.create('div', 'map-view-switch', container);
            group.setAttribute('role', 'group');
            group.setAttribute('aria-label', 'Map view');
            this._buttons = MAP_VIEWS.map(({ id, label }) => {
                const button = L.DomUtil.create('button', 'map-view-option', group);
                button.type = 'button';
                button.dataset.mapView = id;
                button.dataset.label = label;
                const name = document.createElement('span');
                name.textContent = label;
                const count = document.createElement('span');
                count.className = 'map-view-option-count hidden';
                button.append(name, count);
                L.DomEvent.on(button, 'click', event => {
                    L.DomEvent.stop(event);
                    this.setView(id);
                });
                return button;
            });
            L.DomEvent.disableClickPropagation(container);
            L.DomEvent.disableScrollPropagation(container);
            return container;
        };
        control.addTo(MapEngine.map);
        this._control = control;
    },

    setView(view, { updateUrl = true, fit = false } = {}) {
        const next = MAP_VIEWS.some(option => option.id === view) ? view : 'stops';
        const map = MapEngine.map;
        if (!map) return;
        this.view = next;

        this._buttons.forEach(button => {
            const active = button.dataset.mapView === next;
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', String(active));
        });

        if (updateUrl) {
            const params = new URLSearchParams(location.search);
            if (next === 'stops') params.delete('view');
            else params.set('view', next);
            const query = params.toString();
            history.replaceState(history.state, '', location.pathname + (query ? `?${query}` : '') + location.hash);
        }

        // Each view's lines are built once and kept; a switch only takes layers
        // on and off the map and never moves it. The one fit is when the page
        // opens straight into a route view.
        this._fit = fit && next !== 'stops' ? { view: next, done: null } : null;
        if (!fit) MapEngine._isFirstLoad = false;
        if (next !== 'ridden') this._networkLayer.remove();
        MapEngine.autoFitSuspended = next !== 'stops';

        if (next === 'stops') {
            this._corridorLayers.trips.remove();
            this._corridorLayers.ridden.remove();
            MapEngine.layers.markers?.addTo(map);
            this._setCaption({});
            return;
        }

        // Opening a view again retries a load that failed before.
        if (next === 'trips') this._tripLinesFailed = null;
        if (next === 'ridden') this._riddenFailed = null;
        // Route views replace the stop map; markers would bury the route colour.
        MapEngine.layers.markers?.remove();
        const other = next === 'trips' ? 'ridden' : 'trips';
        this._corridorLayers[other].remove();
        if (next === 'ridden') this._networkLayer.addTo(map);
        this._corridorLayers[next].addTo(map);

        // Nothing changed since this view was drawn: show it as it was, no rebuild.
        const stillGood = this._clean[next]
            && this._cleanTrips[next] === this._getTrips()
            && (next !== 'ridden' || this._networkDrawn?.grey === networkGrey());
        if (stillGood) {
            this._setCaption(this._captions[next]);
            return;
        }
        this._renderOpenView();
    },

    _clearCorridors(view) {
        this._corridorLayers[view].clearLayers();
        this._corridorCaches[view] = null;
        this._clean[view] = false;
    },

    _clearNetwork() {
        this._networkLayer.clearLayers();
        this._networkDrawn = null;
    },

    /**
     * Redraws the open route view with the latest trips (call after trips or
     * stops change). Lines whose inputs haven't changed are left as drawn.
     */
    refresh() {
        // The data may have changed: the view not on screen redraws when next opened.
        this._clean = { trips: false, ridden: false };
        this._renderOpenView();
    },

    _renderOpenView() {
        if (this.view === 'trips') this._renderTripLines();
        else if (this.view === 'ridden') this._renderRidden();
    },

    _setCaption(caption = {}) {
        const { count = null, status = '' } = caption;
        if (this._captions[this.view]) this._captions[this.view] = caption;
        if (!this._caption) return;
        // Like Atlas's mode tabs: the count sits in the selected button.
        this._buttons.forEach(button => {
            const own = button.dataset.mapView === this.view ? count : null;
            const badge = button.querySelector('.map-view-option-count');
            badge.textContent = own?.short || '';
            badge.classList.toggle('hidden', !own);
            if (own) button.setAttribute('aria-label', `${button.dataset.label}, ${own.value} ${own.label}`);
            else button.removeAttribute('aria-label');
        });
        this._status.textContent = status;
        this._status.classList.toggle('hidden', !status);
        this._caption.classList.toggle('hidden', !status);
    },

    _renderTripLines() {
        const trips = this._getTrips() || [];
        const signature = tripRouteSignature(trips);
        if (!signature) {
            this._clearCorridors('trips');
            this._setCaption(describeMapView({ view: 'trips', state: 'empty' }));
            return;
        }
        if (this._tripLines?.signature !== signature) {
            if (this._tripLinesFailed === signature) {
                this._setCaption(describeMapView({ view: 'trips', state: 'error' }));
                return;
            }
            if (!this._tripLines) this._setCaption(describeMapView({ view: 'trips', state: 'loading' }));
            this._loadTripLines(trips, signature);
            if (!this._tripLines) return;
        }

        const clipped = this._drawCorridors('trips', trips, this._tripLines.features);
        const values = [...clipped.values()];
        const complete = values.filter(corridor => !corridor.estimated).reduce((total, corridor) => total + corridor.count, 0);
        this._setCaption(describeMapView({ view: 'trips', state: 'ready', counts: { complete } }));
        this._clean.trips = true;
        this._cleanTrips.trips = trips;
        this._fitView('trips', clipped);
    },

    _loadTripLines(trips, signature) {
        if (this._tripLinesRequest?.signature === signature) return;
        const promise = loadAtlasRoutes(trips)
            .then(features => {
                // loadAtlasRoutes drops agencies that fail; none at all means nothing loaded.
                if (features.length === 0) throw new Error('No route shapes returned');
                this._tripLines = { signature, features };
                this._tripLinesFailed = null;
            })
            .catch(error => {
                console.warn('Route geometry unavailable:', error);
                this._tripLinesFailed = signature;
            })
            .finally(() => {
                if (this._tripLinesRequest?.promise === promise) this._tripLinesRequest = null;
                if (this.view === 'trips') this._renderTripLines();
            });
        this._tripLinesRequest = { signature, promise };
    },

    _renderRidden() {
        const trips = this._getTrips() || [];
        const agency = pickRiddenAgency(trips);
        if (!agency) {
            this._clearNetwork();
            this._clearCorridors('ridden');
            this._setCaption(describeMapView({ view: 'ridden', state: 'empty' }));
            return;
        }
        if (this._ridden?.agency !== agency) {
            this._clearNetwork();
            this._clearCorridors('ridden');
            if (this._riddenFailed === agency) {
                this._setCaption(describeMapView({ view: 'ridden', state: 'error', agency }));
                return;
            }
            this._setCaption(describeMapView({ view: 'ridden', state: 'loading', agency }));
            this._loadRidden(agency);
            return;
        }

        const ridden = this._ridden;
        // The grey network is drawn once per loaded agency (and theme), not on every refresh.
        const grey = networkGrey();
        if (this._networkDrawn?.ridden !== ridden || this._networkDrawn?.grey !== grey) {
            this._networkLayer.clearLayers();
            L.geoJSON({ type: 'FeatureCollection', features: collapseCoveredShapes(ridden.features) }, {
                renderer: this._renderer,
                interactive: false,
                smoothFactor: 1.5,
                // Atlas has several shapes per route (directions, days), so the grey is
                // drawn fully opaque; see-through lines would stack darker where they overlap.
                // Same thin width as the ridden stretches: only colour tells them apart.
                style: { color: grey, weight: 1.5, opacity: 1 },
            }).addTo(this._networkLayer);
            this._networkDrawn = { ridden, grey };
        }

        // Trips are compared by canonical agency so "ttc" and "TTC" both draw.
        const agencyTrips = trips
            .filter(trip => tripAgency(trip) === agency)
            .map(trip => ({ ...trip, agency }));
        const clipped = this._drawCorridors('ridden', agencyTrips, ridden.features, { emphasis: true });
        this._setCaption(describeMapView({
            view: 'ridden',
            state: 'ready',
            agency,
            counts: countRiddenRoutes(ridden.routes, trips, agency),
        }));
        this._clean.ridden = true;
        this._cleanTrips.ridden = trips;

        this._fitView('ridden', clipped, ridden.features);
    },

    _loadRidden(agency) {
        if (this._riddenRequest?.agency === agency) return;
        const promise = (async () => {
            const routes = await loadAgencyRouteList(agency);
            const names = [...new Set(routes.map(route => String(route.routeShortName || '').trim()).filter(Boolean))];
            const features = await loadAgencyRouteShapes(agency, names);
            this._ridden = { agency, routes, features };
            this._riddenFailed = null;
        })()
            .catch(error => {
                console.warn('Ridden routes unavailable:', error);
                this._riddenFailed = agency;
            })
            .finally(() => {
                if (this._riddenRequest?.promise === promise) this._riddenRequest = null;
                if (this.view === 'ridden') this._renderRidden();
            });
        this._riddenRequest = { agency, promise };
    },

    /**
     * Draws trips along their route shapes. Trip syncs and stop loads call
     * this often; when the trips' endpoints and the shapes are unchanged the
     * drawn lines are kept as they are instead of being clipped and redrawn.
     */
    _drawCorridors(view, trips, features, { emphasis = false } = {}) {
        const endpoints = MapEngine.getTripEndpointLocations(trips);
        const signature = endpoints.map(({ trip, boarding, exiting }) => [
            trip.id || '', trip.agency || '', trip.route || '', trip.startStopCode || '', trip.endStopCode || '',
            boarding?.location?.lat, boarding?.location?.lng, exiting?.location?.lat, exiting?.location?.lng,
            exiting?.estimated === true ? exiting.label || '~' : '',
        ].join('|')).join('\n');
        const cached = this._corridorCaches[view];
        if (cached && cached.features === features && cached.emphasis === emphasis && cached.signature === signature) {
            return cached.clipped;
        }

        this._corridorLayers[view].clearLayers();
        // Shapes per agency + route, looked up once instead of scanning every shape per trip.
        const indexes = new Map(features.map((feature, index) => [feature, index]));
        const candidatesFor = new Map();
        const candidates = trip => {
            const key = `${trip.agency}|${trip.route}`;
            if (!candidatesFor.has(key)) {
                candidatesFor.set(key, features.filter(feature => feature.__agency === trip.agency
                    && routeMatches(feature.properties?.routeShortName || feature.properties?.routeId, trip.route)));
            }
            return candidatesFor.get(key);
        };
        const clipped = new Map();
        endpoints.forEach(({ trip, boarding, exiting }) => {
            const start = boarding?.location;
            const end = exiting?.location;
            if (!start || !end) return;
            // Only admins ever get a guessed exit; it is drawn dashed and kept
            // out of the trip count so it never reads as a real ride.
            const estimated = exiting.estimated === true;
            let match = null;
            for (const feature of candidates(trip)) {
                const line = clipTripToRoute(feature, trip, start, end);
                if (line) { match = { feature, line }; break; }
            }
            if (!match) return;
            const { feature, line } = match;
            const key = [estimated ? 'estimated' : 'recorded', indexes.get(feature), trip.startStopCode || '', trip.endStopCode || '', estimated ? exiting.label || '' : ''].join(':');
            const existing = clipped.get(key);
            if (existing) existing.count += 1;
            else clipped.set(key, {
                line,
                count: 1,
                start,
                end,
                estimated,
                agency: feature.__agency || trip.agency,
                route: feature.properties?.routeShortName || getTripRouteLabel(trip),
                startLabel: getTripStopLabel(trip, 'boarding', boarding),
                endLabel: getTripStopLabel(trip, 'exiting', exiting),
            });
        });
        const maxCount = Math.max(1, ...[...clipped.values()].filter(item => !item.estimated).map(item => item.count));
        clipped.forEach(corridor => {
            const layer = L.polyline(corridor.line, {
                ...getCorridorStyle(corridor.count, maxCount, { estimated: corridor.estimated, emphasis }),
                renderer: this._renderer,
                interactive: true,
                smoothFactor: 1.5,
                lineCap: 'round',
                lineJoin: 'round',
            });
            layer.bindPopup(buildCorridorPopup(corridor));
            layer.addTo(this._corridorLayers[view]);
        });
        this._corridorCaches[view] = { features, emphasis, signature, clipped };
        return clipped;
    },

    /**
     * Fits the map to a route view's drawn lines once per switch into it: the
     * densest trip lines, else (Routes ridden) the whole grey network. Padded
     * like the stop map so the hero card doesn't cover the lines. A network fit
     * is upgraded once ridden stretches can be drawn (e.g. after Atlas stops
     * load), unless the rider has moved the map since.
     */
    _fitView(view, clipped, networkFeatures = null) {
        const fit = this._fit;
        const map = MapEngine.map;
        if (!fit || fit.view !== view || !map) return;
        if (fit.done) {
            const untouched = map.getZoom() === fit.zoom
                && Math.abs(map.getCenter().lat - fit.center.lat) < 1e-6
                && Math.abs(map.getCenter().lng - fit.center.lng) < 1e-6;
            if (fit.done !== 'network' || clipped.size === 0 || !untouched) return;
        }
        const options = getAtlasMapFitOptions(12);
        if (this._fitToCorridors(clipped, options)) {
            fit.done = 'corridors';
        } else if (!fit.done && networkFeatures?.length) {
            if (this._networkBounds?.features !== networkFeatures) {
                this._networkBounds = { features: networkFeatures, bounds: L.geoJSON({ type: 'FeatureCollection', features: networkFeatures }).getBounds() };
            }
            const { bounds } = this._networkBounds;
            if (!bounds.isValid()) return;
            map.fitBounds(bounds, { padding: [60, 60], animate: false, ...options });
            fit.done = 'network';
        } else {
            return;
        }
        fit.center = map.getCenter();
        fit.zoom = map.getZoom();
    },

    _fitToCorridors(clipped, options = { maxZoom: 12 }) {
        if (clipped.size === 0) return false;
        const viewportPoints = [...clipped.values()].filter(corridor => !corridor.estimated).flatMap(({ start, end, count }) => [
            { ...start, usage: count },
            { ...end, usage: count },
        ]);
        return fitMapToDensePoints(MapEngine.map, getDensestCorridorViewport(viewportPoints), options);
    },
};
