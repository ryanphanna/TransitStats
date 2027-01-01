// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    addMapPointMarkers,
    addZoomGatedPopup,
    clusterMapPoints,
    formatStopPopup,
    getAtlasMapFitOptions,
    getUsageMarkerStyle,
    groupMapPoints,
} from '../js/map/map-presentation.js';

describe('groupMapPoints', () => {
    it('groups nearby saved coordinates into one weighted stop marker', () => {
        const grouped = groupMapPoints([
            { lat: 43.65321, lng: -79.38320, type: 'boarding', label: 'Union Station' },
            { lat: 43.65324, lng: -79.38318, type: 'boarding', label: 'Union Station' },
        ]);

        expect(grouped).toHaveLength(1);
        expect(grouped[0].usage).toBe(2);
    });

    it('keeps explicitly different stop identities separate', () => {
        const grouped = groupMapPoints([
            { lat: 43.65321, lng: -79.38320, type: 'boarding', key: 'ttc:union:43.6532:-79.3832' },
            { lat: 43.65321, lng: -79.38320, type: 'boarding', key: 'ttc:union-platform-2:43.6532:-79.3832' },
        ]);

        expect(grouped).toHaveLength(2);
    });
});

describe('getUsageMarkerStyle', () => {
    it('makes more-used stops darker without changing their size', () => {
        const lowUsage = getUsageMarkerStyle({ usage: 1 }, 64);
        const highUsage = getUsageMarkerStyle({ usage: 64 }, 64);

        expect(lowUsage.fillColor).not.toBe(highUsage.fillColor);
        expect(lowUsage.radius).toBe(highUsage.radius);
        expect(lowUsage.fillOpacity).toBeLessThan(highUsage.fillOpacity);
        expect(highUsage.fillColor).toBe('#066b4b');
    });

    it('uses a cluster peak rather than its arbitrary total for darkness', () => {
        const cluster = getUsageMarkerStyle({ usage: 200, intensityUsage: 6 }, 204);
        const stop = getUsageMarkerStyle({ usage: 6 }, 204);

        expect(cluster.fillColor).toBe(stop.fillColor);
    });
});

describe('clusterMapPoints', () => {
    const map = {
        project: ([lat, lng]) => ({ x: lng * 100, y: lat * 100 }),
    };

    it('shows every grouped stop at city zoom and above', () => {
        const points = [
            { lat: 1, lng: 1, type: 'boarding', usage: 1 },
            { lat: 1.01, lng: 1.01, type: 'boarding', usage: 1 },
        ];

        expect(clusterMapPoints(points, map, { zoom: 10 })).toHaveLength(2);
    });

    it('clusters only nearby stops below city zoom', () => {
        const points = [
            { lat: 1, lng: 1, type: 'boarding', usage: 1 },
            { lat: 1.01, lng: 1.01, type: 'boarding', usage: 1 },
        ];

        expect(clusterMapPoints(points, map, { zoom: 9 })).toHaveLength(1);
    });

    it('preserves the busiest stop usage when combining nearby stops', () => {
        const points = [
            { lat: 1, lng: 1, type: 'boarding', usage: 2 },
            { lat: 1.01, lng: 1.01, type: 'boarding', usage: 6 },
        ];

        const [cluster] = clusterMapPoints(points, map, { zoom: 9 });

        expect(cluster.usage).toBe(8);
        expect(cluster.peakUsage).toBe(6);
    });

    it('keeps more distinct locations visible in the wide view', () => {
        const points = [
            { lat: 1, lng: 1, type: 'boarding', usage: 1 },
            { lat: 1, lng: 1.15, type: 'boarding', usage: 1 },
        ];

        expect(clusterMapPoints(points, map, { zoom: 8 })).toHaveLength(2);
    });
});

describe('addZoomGatedPopup', () => {
    it('shows a pointer cursor while hovering a stop dot', () => {
        const events = {};
        const container = { style: { cursor: '' } };
        const marker = { on: (event, callback) => { events[event] = callback; } };
        const map = { getContainer: () => container, on: vi.fn() };

        addZoomGatedPopup(marker, map, 'Union Station');
        events.mouseover();
        expect(container.style.cursor).toBe('pointer');
        events.mouseout();
        expect(container.style.cursor).toBe('');
    });

    it('zooms toward a pin before opening its popup', () => {
        const events = {};
        const marker = {
            _transitStatsPointKey: 'boarding:43.65:-79.38',
            _transitStatsBaseStyle: { color: '#eaf8f2', weight: 1.25 },
            on: (event, callback) => { events[event] = callback; },
            setStyle: vi.fn(),
            closePopup: vi.fn(),
            getLatLng: () => [43.65, -79.38],
        };
        const map = {
            getZoom: () => 10,
            flyTo: vi.fn(),
        };

        addZoomGatedPopup(marker, map, 'Union Station');
        events.click();

        expect(map.flyTo).toHaveBeenCalledWith([43.65, -79.38], 12, { animate: true, duration: 0.35 });
        expect(marker.closePopup).toHaveBeenCalled();
    });

    it('opens a stop popup at the readable zoom threshold', () => {
        const events = {};
        const marker = {
            _transitStatsPointKey: 'boarding:43.65:-79.38',
            _transitStatsBaseStyle: { color: '#eaf8f2', weight: 1.25 },
            on: (event, callback) => { events[event] = callback; },
            setStyle: vi.fn(),
            closePopup: vi.fn(),
            bindPopup: vi.fn(),
            openPopup: vi.fn(),
            getLatLng: () => [43.65, -79.38],
        };
        const map = { getZoom: () => 14 };

        addZoomGatedPopup(marker, map, 'Union Station');
        events.click();

        expect(marker.bindPopup).toHaveBeenCalledWith('Union Station');
        expect(marker.openPopup).toHaveBeenCalled();
    });
});

it('shows just the escaped stop name, with no boarding or exit prefix (#406)', () => {
    expect(formatStopPopup('Union <Station>', { type: 'boarding' }))
        .toBe('Union &lt;Station&gt;');
    expect(formatStopPopup('Spadina & Bloor', { type: 'exiting' }))
        .toBe('Spadina / Bloor');
    expect(formatStopPopup('Aga Khan Park & Museum Station', { type: 'exiting' }))
        .toBe('Aga Khan Park &amp; Museum Station');
});

it('gives a stop used both ways the same popup on each of its markers (#406)', () => {
    const grouped = groupMapPoints([
        { lat: 42.94, lng: -78.85, type: 'boarding', key: 'nfta:hertel-main', label: 'Hertel Avenue & Main Street' },
        { lat: 42.94, lng: -78.85, type: 'exiting', key: 'nfta:hertel-main', label: 'Hertel Avenue & Main Street' },
    ], point => point.label);

    const popups = grouped.map(point => [...point.labels].map(label => formatStopPopup(label, point)).join('<br>'));
    expect(new Set(popups)).toEqual(new Set(['Hertel Avenue / Main Street']));
});

it('lists a corner once in a popup when its spellings differ only by the sign', () => {
    const circleMarker = vi.fn(() => ({ setStyle: vi.fn(), on: vi.fn(), bindPopup: vi.fn() }));
    vi.stubGlobal('L', { circleMarker });
    const map = {
        getZoom: () => 14, getBounds: () => ({ contains: () => true, pad: () => ({ contains: () => true }) }), on: vi.fn(), off: vi.fn(),
    };
    addMapPointMarkers({ map, markers: { clearLayers: vi.fn(), addLayer: vi.fn() },
        points: [{ lat: 43.66, lng: -79.37, type: 'start', labels: ['Carlton & Dundas', 'Carlton at Dundas', 'Union Station'] }] });
    const marker = circleMarker.mock.results[0].value;
    marker.getLatLng = () => [43.66, -79.37];
    marker.openPopup = vi.fn();
    marker.on.mock.calls.find(([event]) => event === 'click')[1]();
    expect(marker.bindPopup).toHaveBeenCalledWith('Carlton / Dundas<br>Union Station');
    vi.unstubAllGlobals();
});

describe('estimated exits', () => {
    it('keeps an estimated exit apart from a real exit at the same stop', () => {
        const grouped = groupMapPoints([
            { lat: 43.66, lng: -79.38, type: 'exiting', key: 'ttc:college', label: 'College' },
            { lat: 43.66, lng: -79.38, type: 'exiting', key: 'ttc:college', label: 'College', estimated: true },
        ]);

        expect(grouped).toHaveLength(2);
        expect(grouped.filter(point => point.estimated)).toHaveLength(1);
        expect(grouped.find(point => !point.estimated).usage).toBe(1);
    });

    it('draws an estimated exit as a dashed outline', () => {
        const style = getUsageMarkerStyle({ usage: 5, estimated: true }, 5);
        expect(style.dashArray).toBeTruthy();
        expect(getUsageMarkerStyle({ usage: 5 }, 5).dashArray).toBeUndefined();
    });

    it('labels an estimated exit in the popup and escapes the stop name', () => {
        expect(formatStopPopup('Spadina & Bloor', { type: 'exiting', estimated: true }))
            .toBe('Estimated exit (no exit recorded): Spadina / Bloor');
    });
});

describe('getAtlasMapFitOptions', () => {
    afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); });

    const layout = ({ wide, card }) => {
        vi.stubGlobal('matchMedia', () => ({ matches: wide }));
        document.body.innerHTML = '<div class="leaflet-container"></div><div class="atlas-identity-card"></div>';
        document.querySelector('.leaflet-container').getBoundingClientRect = () => ({ top: 0, bottom: 714 });
        document.querySelector('.atlas-identity-card').getBoundingClientRect = () => card;
        return getAtlasMapFitOptions();
    };

    it('frames stops beside the card on a wide screen', () => {
        expect(layout({ wide: true, card: { width: 292 } })).toEqual({ maxZoom: 13, paddingTopLeft: [376, 60] });
    });

    it('frames stops below or above the card on a phone, never behind it', () => {
        expect(layout({ wide: false, card: { top: 76, bottom: 245 } })).toMatchObject({ paddingTopLeft: [24, 261], paddingBottomRight: [24, 64] });
        expect(layout({ wide: false, card: { top: 536, bottom: 714 } })).toMatchObject({ paddingTopLeft: [24, 64], paddingBottomRight: [24, 194] });
    });
});
