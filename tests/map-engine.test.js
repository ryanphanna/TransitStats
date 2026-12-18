// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const draw = vi.hoisted(() => ({ addMapPointMarkers: vi.fn(), fitMapToDensePoints: vi.fn(() => true), getAtlasMapFitOptions: () => ({}) }));
const map = vi.hoisted(() => ({ handlers: {}, on(name, fn) { this.handlers[name] = fn; }, getCenter: () => ({ lat: 1, lng: 2 }), getZoom: () => 11 }));
vi.mock('../js/map/map-presentation.js', () => draw);
vi.mock('../js/map/map-surface.js', () => ({ createMapSurface: () => ({ map, markers: {}, renderer: {} }), DEFAULT_MAP_CENTER: [0, 0], DEFAULT_MAP_OVERVIEW_ZOOM: 6 }));

import { MapEngine } from '../js/map/map-engine.js';

const points = [
    { lat: 1, lng: 1, type: 'start', usage: 3 },
    { lat: 2, lng: 2, type: 'end', usage: 1 },
    { lat: 3, lng: 3, type: 'end', usage: 1, estimated: true },
];
const drawn = () => draw.addMapPointMarkers.mock.lastCall[0].points.map(point => point.lat);

describe('dashboard map', () => {
    beforeEach(() => {
        document.body.innerHTML = '<div id="main-map"></div>';
        Object.assign(MapEngine, { map: null, points: [], filter: 'boarding', _hasFitted: false, _isDragging: false, _showEstimatedExits: false });
        draw.addMapPointMarkers.mockClear();
        draw.fitMapToDensePoints.mockClear();
        MapEngine.init();
    });

    it('shows boardings, or exits when chosen, and guessed exits only to admins', () => {
        MapEngine.setPoints(points);
        expect(drawn()).toEqual([1]);
        MapEngine.setFilter('exiting');
        expect(drawn()).toEqual([2]);
        MapEngine.setShowEstimatedExits(true);
        expect(drawn()).toEqual([2, 3]);
    });

    it('fits once, and never moves the map after the rider has dragged it', () => {
        MapEngine.setPoints(points);
        MapEngine.setPoints(points);
        expect(draw.fitMapToDensePoints).toHaveBeenCalledTimes(1);

        MapEngine._hasFitted = false;
        map.handlers.dragstart();
        MapEngine.setPoints(points); // arrives mid-drag
        map.handlers.dragend();
        expect(draw.fitMapToDensePoints).toHaveBeenCalledTimes(1);
        expect(drawn()).toEqual([1]);
    });
});
