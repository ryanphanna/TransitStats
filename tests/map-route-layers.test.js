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
    it('says what Routes ridden shows, with the count once drawn', () => {
        const ready = describeMapView({ view: 'ridden', state: 'ready', agency: 'TTC', counts: { ridden: 41, total: 160 } });
        expect(ready).toEqual({ legend: 'ridden', count: { value: '41', label: 'of 160 TTC routes ridden' }, status: '' });
    });

    it('shows loading and failure instead of failing silently', () => {
        expect(describeMapView({ view: 'ridden', state: 'loading', agency: 'TTC' }).status).toBe('Loading TTC routes…');
        expect(describeMapView({ view: 'ridden', state: 'error', agency: 'TTC' }).status).toMatch(/didn’t load/);
        expect(describeMapView({ view: 'trips', state: 'loading' }).status).toBe('Loading route lines…');
        expect(describeMapView({ view: 'trips', state: 'error' }).status).toMatch(/didn’t load/);
        expect(describeMapView({ view: 'ridden', state: 'empty' }).status).toBe('No trips yet, so no routes ridden');
    });

    it('keys Trip lines by shade with a plain trip count, no estimated-exit wording', () => {
        const caption = describeMapView({ view: 'trips', state: 'ready', counts: { complete: 1043, estimated: 17 } });
        expect(caption).toEqual({ legend: 'trips', count: { value: '1,043', label: 'trips' }, status: '' });
        expect(describeMapView({ view: 'trips', state: 'ready', counts: { complete: 1 } }).count.label).toBe('trip');
    });

    it('has no caption for the stop map', () => {
        expect(describeMapView({ view: 'stops' })).toEqual({ legend: '', count: null, status: '' });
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
        Object.assign(MapRouteViews, { view: 'stops', _control: null, _buttons: [], _tripLines: null, _tripLinesRequest: null, _ridden: null, _riddenRequest: null, _networkDrawn: null, _corridors: null });
    });

    it('opens on the stop map, unchanged, without fetching routes', () => {
        MapRouteViews.init({ getTrips: () => trips });
        expect(markers.onMap).toBe(true);
        expect(document.querySelector('.map-view-caption').classList.contains('hidden')).toBe(true);
        expect([...document.querySelectorAll('.map-view-option')].map(b => b.textContent)).toEqual(['Stops', 'Trip lines', 'Routes ridden']);
        expect(atlasRoutes.loadAtlasRoutes).not.toHaveBeenCalled();
        expect(atlasRoutes.loadAgencyRouteList).not.toHaveBeenCalled();
    });

    it('Routes ridden hides stops, fetches routes and says it is loading; Stops brings them back', () => {
        MapRouteViews.init({ getTrips: () => trips });
        document.querySelector('[data-map-view="ridden"]').click();
        expect(markers.onMap).toBe(false);
        expect(atlasRoutes.loadAgencyRouteList).toHaveBeenCalledWith('TTC');
        expect(document.querySelector('.map-view-status').textContent).toBe('Loading TTC routes…');
        expect([...document.querySelectorAll('.map-view-key')].map(key => key.textContent)).toEqual(['All routes', 'Ridden']);
        expect(document.querySelectorAll('.map-view-swatch')).toHaveLength(2);
        expect(location.search).toBe('?view=ridden');

        document.querySelector('[data-map-view="stops"]').click();
        expect(markers.onMap).toBe(true);
        expect(location.search).toBe('');
        expect(document.querySelector('.map-view-caption').classList.contains('hidden')).toBe(true);
    });

    it('opens the view the URL asks for', () => {
        MapRouteViews.init({ getTrips: () => trips, initialView: 'trips' });
        expect(markers.onMap).toBe(false);
        expect(atlasRoutes.loadAtlasRoutes).toHaveBeenCalledTimes(1);
        expect(document.querySelector('[data-map-view="trips"]').getAttribute('aria-pressed')).toBe('true');
        expect(document.querySelector('.map-view-status').textContent).toBe('Loading route lines…');
    });

    it('fits Routes ridden to its lines once per switch, clear of the hero card, and holds the stop map fit meanwhile', async () => {
        const network = [{ type: 'Feature', __agency: 'TTC', properties: { routeShortName: '510' }, geometry: { type: 'LineString', coordinates: [[-79.4, 43.6], [-79.3, 43.7]] } }];
        atlasRoutes.loadAgencyRouteList.mockResolvedValue([{ routeShortName: '510' }]);
        atlasRoutes.loadAgencyRouteShapes.mockResolvedValue(network);
        const networkBounds = { isValid: () => true };
        L.geoJSON = vi.fn(() => ({ addTo() { return this; }, getBounds: () => networkBounds }));
        MapEngine.getTripEndpointLocations = () => [];
        MapEngine.map.fitBounds = vi.fn();
        MapEngine._isFirstLoad = false;
        MapEngine._deferInitialView = false;

        MapRouteViews.init({ getTrips: () => trips, initialView: 'ridden' });
        expect(MapEngine.autoFitSuspended).toBe(true);
        await vi.waitFor(() => expect(MapEngine.map.fitBounds).toHaveBeenCalledTimes(1));
        expect(MapEngine.map.fitBounds).toHaveBeenCalledWith(networkBounds, expect.objectContaining({ maxZoom: 12, padding: [60, 60] }));

        // A trips refresh keeps the rider's view and doesn't rebuild the grey network.
        const drawn = L.geoJSON.mock.calls.length;
        MapRouteViews.refresh();
        expect(MapEngine.map.fitBounds).toHaveBeenCalledTimes(1);
        expect(L.geoJSON.mock.calls.length).toBe(drawn);

        // Leaving and coming back fits again.
        document.querySelector('[data-map-view="stops"]').click();
        expect(MapEngine.autoFitSuspended).toBe(false);
        document.querySelector('[data-map-view="ridden"]').click();
        expect(MapEngine.map.fitBounds).toHaveBeenCalledTimes(2);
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
