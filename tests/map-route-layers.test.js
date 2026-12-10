// @vitest-environment jsdom

import fs from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../js/firebase.js', () => ({ auth: { currentUser: null }, db: {} }));
vi.mock('../js/atlas-routes.js', () => ({
    loadAtlasRoutes: vi.fn(() => new Promise(() => {})),
    loadAgencyRouteList: vi.fn(() => new Promise(() => {})),
    loadAgencyRouteShapes: vi.fn(() => Promise.resolve([])),
}));

const atlasRoutes = await import('../js/atlas-routes.js');
const { MapEngine } = await import('../js/map-engine.js');
const { MapRouteViews, collapseCoveredShapes, describeMapView, parseMapView } = await import('../js/map-route-layers.js');

// Just enough Leaflet for the control and layer bookkeeping.
function fakeLayer() {
    return {
        onMap: false,
        addTo() { this.onMap = true; return this; },
        remove() { this.onMap = false; return this; },
        clearLayers() {},
    };
}
function installFakeLeaflet() {
    globalThis.L = {
        layerGroup: fakeLayer,
        control: () => ({
            addTo(map) { map._controls.appendChild(this.onAdd(map)); return this; },
        }),
        DomUtil: {
            create(tag, className, parent) {
                const el = document.createElement(tag);
                el.className = className;
                parent?.appendChild(el);
                return el;
            },
        },
        DomEvent: {
            on: (el, type, fn) => el.addEventListener(type, fn),
            stop: () => {},
            disableClickPropagation: () => {},
            disableScrollPropagation: () => {},
        },
    };
}

describe('parseMapView', () => {
    it('reads ?view=trips and ?view=ridden, anything else is the stop map', () => {
        expect(parseMapView('?view=trips')).toBe('trips');
        expect(parseMapView('?view=ridden&ts_internal=1')).toBe('ridden');
        expect(parseMapView('?view=heatmap')).toBe('stops');
        expect(parseMapView('')).toBe('stops');
    });
});

describe('describeMapView', () => {
    it('shows the Routes ridden count as a short pill once drawn', () => {
        const ready = describeMapView({ view: 'ridden', state: 'ready', agency: 'TTC', counts: { ridden: 41, total: 160 } });
        expect(ready).toEqual({ count: { value: '41', label: '/ 160 TTC routes', short: '41/160' }, status: '' });
    });

    it('hides the pill while loading and shows failures instead of failing silently', () => {
        const hidden = { count: null, status: '' };
        expect(describeMapView({ view: 'ridden', state: 'loading', agency: 'TTC' })).toEqual(hidden);
        expect(describeMapView({ view: 'trips', state: 'loading' })).toEqual(hidden);
        expect(describeMapView({ view: 'ridden', state: 'error', agency: 'TTC' }).status).toMatch(/didn’t load/);
        expect(describeMapView({ view: 'trips', state: 'error' }).status).toMatch(/didn’t load/);
        expect(describeMapView({ view: 'ridden', state: 'empty' }).status).toBe('No trips yet, so no routes ridden');
    });

    it('shows Trip lines as a plain trip count, no key and no estimated-exit wording', () => {
        const caption = describeMapView({ view: 'trips', state: 'ready', counts: { complete: 1043, estimated: 17 } });
        expect(caption).toEqual({ count: { value: '1,043', label: 'trips', short: '1,043' }, status: '' });
        expect(describeMapView({ view: 'trips', state: 'ready', counts: { complete: 1 } }).count.label).toBe('trip');
    });

    it('has no caption for the stop map', () => {
        expect(describeMapView({ view: 'stops' })).toEqual({ count: null, status: '' });
    });
});

describe('collapseCoveredShapes', () => {
    const shape = (route, coordinates) => ({ __agency: 'TTC', properties: { routeShortName: route }, geometry: { type: 'LineString', coordinates } });

    it('drops duplicate, reversed and contained shapes of the same route, keeps other routes and branches', () => {
        const main = shape('510', [[-79.40, 43.64], [-79.39, 43.645], [-79.38, 43.65]]);
        const reversed = shape('510', [[-79.38, 43.65], [-79.39, 43.645], [-79.40, 43.64]]);
        const shortTurn = shape('510', [[-79.40, 43.64], [-79.39, 43.645]]);
        const branch = shape('510', [[-79.40, 43.64], [-79.41, 43.63]]);
        const otherRoute = shape('504', [[-79.40, 43.64], [-79.39, 43.645]]);
        expect(collapseCoveredShapes([shortTurn, main, reversed, branch, otherRoute])).toEqual([main, branch, otherRoute]);
    });
});

describe('MapRouteViews', () => {
    let markers;
    const trips = [{ agency: 'TTC', route: '510', startStopName: 'A', endStopName: 'B', startTime: new Date('2026-01-01T12:00:00Z'), endTime: new Date('2026-01-01T12:30:00Z') }];

    beforeEach(() => {
        installFakeLeaflet();
        vi.clearAllMocks();
        history.replaceState(null, '', '/dashboard');
        const controls = document.createElement('div');
        document.body.replaceChildren(controls);
        markers = fakeLayer().addTo();
        MapEngine.map = {
            _controls: controls,
            getCenter: () => ({ lat: 43.65, lng: -79.38 }),
            getZoom: () => 13,
            setView: vi.fn(),
        };
        MapEngine.layers.markers = markers;
        Object.assign(MapRouteViews, { view: 'stops', _control: null, _buttons: [], _tripLines: null, _tripLinesRequest: null, _ridden: null, _riddenRequest: null, _networkDrawn: null, _corridorCaches: { trips: null, ridden: null }, _clean: { trips: false, ridden: false } });
    });

    it('gives non-admins the plain stop map: no switch, no pill, and the URL view is ignored', () => {
        MapRouteViews.init({ getTrips: () => trips, initialView: 'ridden' });
        MapRouteViews.init({ isAdmin: false, getTrips: () => trips, initialView: 'trips' });
        MapRouteViews.refresh();
        expect(document.querySelector('.map-view-control')).toBeNull();
        expect(document.querySelector('.map-view-caption')).toBeNull();
        expect(markers.onMap).toBe(true);
        expect(MapEngine.autoFitSuspended).toBe(false);
        expect(atlasRoutes.loadAtlasRoutes).not.toHaveBeenCalled();
        expect(atlasRoutes.loadAgencyRouteList).not.toHaveBeenCalled();
    });

    it('opens on the stop map, unchanged, without fetching routes', () => {
        MapRouteViews.init({ isAdmin: true, getTrips: () => trips });
        expect(markers.onMap).toBe(true);
        expect(document.querySelector('.map-view-caption').classList.contains('hidden')).toBe(true);
        expect([...document.querySelectorAll('.map-view-option')].map(b => b.textContent)).toEqual(['Stops', 'Trips', 'Routes']);
        expect(atlasRoutes.loadAtlasRoutes).not.toHaveBeenCalled();
        expect(atlasRoutes.loadAgencyRouteList).not.toHaveBeenCalled();
    });

    it('Routes ridden hides stops, fetches routes and hides the pill while loading; Stops brings them back', () => {
        MapRouteViews.init({ isAdmin: true, getTrips: () => trips });
        document.querySelector('[data-map-view="ridden"]').click();
        expect(markers.onMap).toBe(false);
        expect(atlasRoutes.loadAgencyRouteList).toHaveBeenCalledWith('TTC');
        expect(document.querySelector('.map-view-caption').classList.contains('hidden')).toBe(true);
        expect(document.querySelector('.map-view-key, .map-view-swatch, .map-view-legend')).toBeNull();
        expect(location.search).toBe('?view=ridden');

        document.querySelector('[data-map-view="stops"]').click();
        expect(markers.onMap).toBe(true);
        expect(location.search).toBe('');
        expect(document.querySelector('.map-view-caption').classList.contains('hidden')).toBe(true);
    });

    it('opens the view the URL asks for', () => {
        MapRouteViews.init({ isAdmin: true, getTrips: () => trips, initialView: 'trips' });
        expect(markers.onMap).toBe(false);
        expect(atlasRoutes.loadAtlasRoutes).toHaveBeenCalledTimes(1);
        expect(document.querySelector('[data-map-view="trips"]').getAttribute('aria-pressed')).toBe('true');
        expect(document.querySelector('.map-view-caption').classList.contains('hidden')).toBe(true);
        expect(document.querySelector('.map-view-legend')).toBeNull();
    });

    it('fits Routes ridden to its lines once when the page opens on it, clear of the hero card, and holds the stop map fit meanwhile', async () => {
        const network = [{ type: 'Feature', __agency: 'TTC', properties: { routeShortName: '510' }, geometry: { type: 'LineString', coordinates: [[-79.4, 43.6], [-79.3, 43.7]] } }];
        atlasRoutes.loadAgencyRouteList.mockResolvedValue([{ routeShortName: '510' }]);
        atlasRoutes.loadAgencyRouteShapes.mockResolvedValue(network);
        const networkBounds = { isValid: () => true };
        L.geoJSON = vi.fn(() => ({ addTo() { return this; }, getBounds: () => networkBounds }));
        MapEngine.getTripEndpointLocations = () => [];
        MapEngine.map.fitBounds = vi.fn();
        MapEngine._isFirstLoad = false;
        MapEngine._deferInitialView = false;

        MapRouteViews.init({ isAdmin: true, getTrips: () => trips, initialView: 'ridden' });
        expect(MapEngine.autoFitSuspended).toBe(true);
        await vi.waitFor(() => expect(MapEngine.map.fitBounds).toHaveBeenCalledTimes(1));
        expect(MapEngine.map.fitBounds).toHaveBeenCalledWith(networkBounds, expect.objectContaining({ maxZoom: 12, padding: [60, 60] }));

        // A trips refresh keeps the rider's view and doesn't rebuild the grey network.
        const drawn = L.geoJSON.mock.calls.length;
        MapRouteViews.refresh();
        expect(MapEngine.map.fitBounds).toHaveBeenCalledTimes(1);
        expect(L.geoJSON.mock.calls.length).toBe(drawn);

        // Switching views never moves the map: no new fit, no view restore.
        document.querySelector('[data-map-view="stops"]').click();
        expect(MapEngine.autoFitSuspended).toBe(false);
        document.querySelector('[data-map-view="ridden"]').click();
        expect(MapEngine.map.fitBounds).toHaveBeenCalledTimes(1);
        expect(MapEngine.map.setView).not.toHaveBeenCalled();
    });

    it('switching back and forth reuses each view\'s drawn lines instead of rebuilding them', async () => {
        const network = [{ type: 'Feature', __agency: 'TTC', properties: { routeShortName: '510' }, geometry: { type: 'LineString', coordinates: [[-79.4, 43.6], [-79.3, 43.7]] } }];
        atlasRoutes.loadAgencyRouteList.mockResolvedValue([{ routeShortName: '510' }]);
        atlasRoutes.loadAgencyRouteShapes.mockResolvedValue(network);
        atlasRoutes.loadAtlasRoutes.mockResolvedValue(network);
        L.geoJSON = vi.fn(() => ({ addTo() { return this; }, getBounds: () => ({ isValid: () => true }) }));
        const endpoints = vi.fn(() => []);
        MapEngine.getTripEndpointLocations = endpoints;
        MapEngine.map.fitBounds = vi.fn();
        MapEngine._isFirstLoad = false;
        MapEngine._deferInitialView = false;
        const tripsNow = trips;

        MapRouteViews.init({ isAdmin: true, getTrips: () => tripsNow, initialView: 'ridden' });
        await vi.waitFor(() => expect(document.querySelector('[data-map-view="ridden"] .map-view-option-count').classList.contains('hidden')).toBe(false));
        document.querySelector('[data-map-view="trips"]').click();
        await vi.waitFor(() => expect(atlasRoutes.loadAtlasRoutes).toHaveBeenCalled());
        await vi.waitFor(() => expect(document.querySelector('[data-map-view="trips"] .map-view-option-count').textContent).toBe('0'));

        const work = () => [endpoints.mock.calls.length, L.geoJSON.mock.calls.length, atlasRoutes.loadAtlasRoutes.mock.calls.length, atlasRoutes.loadAgencyRouteShapes.mock.calls.length];
        const before = work();
        const fits = MapEngine.map.fitBounds.mock.calls.length;
        for (const view of ['ridden', 'trips', 'stops', 'trips', 'ridden', 'stops', 'ridden']) {
            document.querySelector(`[data-map-view="${view}"]`).click();
        }
        expect(work()).toEqual(before);
        expect(MapEngine.map.setView).not.toHaveBeenCalled();
        expect(MapEngine.map.fitBounds).toHaveBeenCalledTimes(fits);
        expect(document.querySelector('[data-map-view="ridden"]').getAttribute('aria-label')).toMatch(/\/ 1 TTC route/);
        expect(document.querySelector('[data-map-view="trips"] .map-view-option-count').classList.contains('hidden')).toBe(true);
    });
});

describe('old trip map page', () => {
    it('redirects to the dashboard', () => {
        const hosting = JSON.parse(fs.readFileSync('firebase.json', 'utf8')).hosting;
        const redirects = (Array.isArray(hosting) ? hosting : [hosting]).flatMap(site => site.redirects || []);
        for (const source of ['/route-heatmap', '/route-heatmap.html']) {
            expect(redirects).toContainEqual(expect.objectContaining({ source, destination: '/dashboard' }));
        }
    });
});
