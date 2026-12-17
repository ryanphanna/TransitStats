import { Utils } from './utils.js';
import { getUsageMarkerStyle } from './shared/map-dots.js';

export { getUsageMarkerStyle };

// At 14, one stop is readable without opening labels over the city overview.
const STOP_POPUP_MIN_ZOOM = 14;

export function addMapZoomControl(map) {
    const control = L.control({ position: 'bottomright' });
    control.onAdd = targetMap => {
        const container = L.DomUtil.create('div', 'atlas-zoom-control');
        // Plus on top, minus below.
        const zoomIn = L.DomUtil.create('button', 'atlas-zoom-button atlas-zoom-button-in', container);
        const zoomOut = L.DomUtil.create('button', 'atlas-zoom-button atlas-zoom-button-out', container);

        zoomOut.type = 'button';
        zoomOut.textContent = '−';
        zoomOut.setAttribute('aria-label', 'Zoom out');
        zoomIn.type = 'button';
        zoomIn.textContent = '+';
        zoomIn.setAttribute('aria-label', 'Zoom in');

        L.DomEvent.disableClickPropagation(container);
        L.DomEvent.on(zoomOut, 'click', event => {
            L.DomEvent.stop(event);
            targetMap.zoomOut();
        });
        L.DomEvent.on(zoomIn, 'click', event => {
            L.DomEvent.stop(event);
            targetMap.zoomIn();
        });
        return container;
    };
    control.addTo(map);
}

/** The credit OpenStreetMap's licence asks for, as a small label in the bottom right corner. */
export function addMapCredit(map) {
    const control = L.control({ position: 'bottomright' });
    control.onAdd = () => {
        const link = L.DomUtil.create('a', 'map-credit');
        link.href = 'https://www.openstreetmap.org/copyright';
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = '© OpenStreetMap';
        L.DomEvent.disableClickPropagation(link);
        return link;
    };
    control.addTo(map);

    // On phones a public profile's card sits over the map's bottom edge; the stylesheet lifts the corner by its height.
    const card = document.querySelector('.atlas-identity-card');
    if (!card || typeof ResizeObserver === 'undefined') return;
    new ResizeObserver(() => {
        map.getContainer().style.setProperty('--map-card-height', `${card.offsetHeight}px`);
    }).observe(card);
}

function normalizeType(type) {
    return type === 'end' || type === 'exiting' ? 'exiting' : 'boarding';
}

function prioritizeVisiblePoints(points, map) {
    if (!map?.getBounds) return points;
    const visibleBounds = map.getBounds().pad(0.4);
    return [...points].sort((first, second) => {
        const firstVisible = visibleBounds.contains([first.lat, first.lng]);
        const secondVisible = visibleBounds.contains([second.lat, second.lng]);
        return Number(secondVisible) - Number(firstVisible);
    });
}

function scheduleMarkerBatch(callback) {
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        return { type: 'idle', id: window.requestIdleCallback(callback, { timeout: 120 }) };
    }
    return { type: 'timeout', id: setTimeout(callback, 0) };
}

function cancelMarkerBatch(handle) {
    if (!handle) return;
    if (handle.type === 'idle' && typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(handle.id);
    } else {
        clearTimeout(handle.id);
    }
}

export function groupMapPoints(points = [], getLabel = () => null) {
    const grouped = new Map();

    points.forEach(point => {
        const lat = Number(point.lat);
        const lng = Number(point.lng ?? point.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

        const type = normalizeType(point.type);
        const estimated = point.estimated === true;
        const usage = Math.max(1, Number(point.usage ?? point.count ?? 1));
        // Saved coordinates can differ by a few metres for the same stop.
        // Round the fallback identity so those points still become one
        // usage-weighted marker instead of hundreds of overlapping markers.
        const locationKey = point.key || `${lat.toFixed(4)}:${lng.toFixed(4)}`;
        const key = `${estimated ? 'estimated:' : ''}${type}:${locationKey}`;
        const label = getLabel(point);
        const existing = grouped.get(key);
        if (existing) {
            existing.usage += usage;
            if (label) existing.labels.add(label);
            return;
        }

        grouped.set(key, {
            lat,
            lng,
            type,
            usage,
            labels: new Set(label ? [label] : []),
            ...(estimated ? { estimated: true } : {}),
        });
    });

    return [...grouped.values()];
}

export function clusterMapPoints(points = [], map, { zoom = map?.getZoom?.() } = {}) {
    const currentZoom = Number.isFinite(zoom) ? zoom : 13;
    if (!map || currentZoom >= 10) return points;

    // Keep more geographic detail visible in the wide view without changing
    // marker size or making city-level clusters compete with each other.
    const cellSize = currentZoom <= 8 ? 12 : 14;
    const clusters = new Map();

    points.forEach(point => {
        const projected = map.project([point.lat, point.lng], currentZoom);
        const cellX = Math.floor(projected.x / cellSize);
        const cellY = Math.floor(projected.y / cellSize);
        // Estimated exits cluster on their own so a guess never inflates a
        // real stop's marker at the city overview.
        const key = `${point.estimated ? 'estimated:' : ''}${point.type}:${cellX}:${cellY}`;
        const usage = Math.max(1, Number(point.usage) || 1);
        const existing = clusters.get(key);

        if (existing) {
            existing.lat += point.lat * usage;
            existing.lng += point.lng * usage;
            existing.usage += usage;
            existing.peakUsage = Math.max(existing.peakUsage, usage);
            point.labels?.forEach(label => existing.labels.add(label));
            return;
        }

        clusters.set(key, {
            lat: point.lat * usage,
            lng: point.lng * usage,
            type: point.type,
            usage,
            peakUsage: usage,
            labels: new Set(point.labels || []),
            ...(point.estimated ? { estimated: true } : {}),
        });
    });

    return [...clusters.values()].map(cluster => ({
        ...cluster,
        lat: cluster.lat / cluster.usage,
        lng: cluster.lng / cluster.usage,
    }));
}

export function formatStopPopup(value, point = {}) {
    if (point.type === 'exiting' && point.estimated) {
        return `Estimated exit (no exit recorded): ${Utils.hide(String(value ?? ''))}`;
    }
    // Just the stop name: the map's boarding/exiting filter already says
    // which way the stop was used, and a stop can be both (#406).
    return Utils.hide(String(value ?? ''));
}

export function addMapPointMarkers({
    map,
    markers,
    renderer,
    points = [],
    getLabel = point => point.label,
    baseRadius = 4.5,
    formatPopup = formatStopPopup,
} = {}) {
    if (!markers) return [];
    const grouped = groupMapPoints(points, getLabel);
    const renderMarkers = () => {
        map?._transitStatsMarkerBatch && cancelMarkerBatch(map._transitStatsMarkerBatch);
        if (map) map._transitStatsMarkerBatchGeneration = (map._transitStatsMarkerBatchGeneration || 0) + 1;
        const renderGeneration = map?._transitStatsMarkerBatchGeneration;
        const visibleGroups = clusterMapPoints(grouped, map);
        // Keep marker meaning stable as the map zooms. Cluster totals are used
        // for their weighted position, but darkness represents the busiest
        // stop in the cluster rather than the arbitrary number of stops that
        // happened to fit in one screen cell.
        const maxUsage = Math.max(...grouped.map(point => point.usage), 1);
        const prioritizedGroups = prioritizeVisiblePoints(visibleGroups, map);
        markers.clearLayers();

        const addMarker = point => {
            const style = getUsageMarkerStyle({
                ...point,
                intensityUsage: point.peakUsage ?? point.usage,
            }, maxUsage, { baseRadius });
            const marker = L.circleMarker([point.lat, point.lng], {
                renderer,
                ...style,
            });
            marker._transitStatsBaseStyle = style;
            marker._transitStatsPointKey = `${point.type}:${point.lat.toFixed(5)}:${point.lng.toFixed(5)}`;
            if (map?._transitStatsSelectedMarkerKey === marker._transitStatsPointKey) {
                marker.setStyle({ color: '#045337', weight: 3, fillOpacity: 0.95 });
            }
            const popup = [...point.labels].map(value => formatPopup(value, point)).filter(Boolean).join('<br>');
            if (map) addZoomGatedPopup(marker, map, popup);
            markers.addLayer(marker);
        };

        let renderedCount = 0;
        const renderBatch = count => {
            const end = Math.min(renderedCount + count, prioritizedGroups.length);
            while (renderedCount < end) addMarker(prioritizedGroups[renderedCount++]);
            if (renderedCount < prioritizedGroups.length && map && renderGeneration === map._transitStatsMarkerBatchGeneration) {
                map._transitStatsMarkerBatch = scheduleMarkerBatch(() => {
                    map._transitStatsMarkerBatch = null;
                    renderBatch(64);
                });
            }
        };

        renderBatch(map ? 48 : prioritizedGroups.length);

        return visibleGroups;
    };

    if (map) {
        if (map.__transitStatsMarkerZoomHandler) {
            map.off('zoomend', map.__transitStatsMarkerZoomHandler);
        }
        if (map.__transitStatsMarkerShowHandler) {
            markers.off?.('add', map.__transitStatsMarkerShowHandler);
        }
        // While the markers are off the map (a route view is open), don't
        // re-cluster them on every zoom; catch up once they are shown again.
        let staleZoom = false;
        const onZoom = () => {
            if (typeof map.hasLayer === 'function' && !map.hasLayer(markers)) {
                staleZoom = true;
                return;
            }
            renderMarkers();
        };
        const onShow = () => {
            if (!staleZoom) return;
            staleZoom = false;
            renderMarkers();
        };
        map.__transitStatsMarkerZoomHandler = onZoom;
        map.__transitStatsMarkerShowHandler = onShow;
        map.on('zoomend', onZoom);
        markers.on?.('add', onShow);
    }

    return renderMarkers();
}

export function addZoomGatedPopup(marker, map, popup) {
    let popupBound = false;
    // Show the pointing hand while over a stop dot. Setting it on the map
    // container does not depend on Leaflet's canvas hover class winning over
    // the map's grab cursor. Cleared on leave and when a drag starts.
    const container = typeof map?.getContainer === 'function' ? map.getContainer() : null;
    if (container) {
        marker.on('mouseover', () => { container.style.cursor = 'pointer'; });
        marker.on('mouseout', () => { container.style.cursor = ''; });
        marker.on('remove', () => { container.style.cursor = ''; });
        if (!map.__transitStatsCursorReset) {
            map.__transitStatsCursorReset = true;
            map.on('dragstart', () => { container.style.cursor = ''; });
        }
    }
    marker.on('click', () => {
        const previousMarker = map._transitStatsSelectedMarker;
        if (previousMarker && previousMarker !== marker) {
            previousMarker.setStyle(previousMarker._transitStatsBaseStyle || {});
        }
        map._transitStatsSelectedMarker = marker;
        map._transitStatsSelectedMarkerKey = marker._transitStatsPointKey;
        marker.setStyle({ color: '#045337', weight: 3, fillOpacity: 0.95 });

        if (map.getZoom() < STOP_POPUP_MIN_ZOOM) {
            marker.closePopup();
            const targetZoom = Math.min(map.getZoom() + 2, STOP_POPUP_MIN_ZOOM);
            if (typeof map.flyTo === 'function') {
                map.flyTo(marker.getLatLng(), targetZoom, { animate: true, duration: 0.35 });
            } else {
                map.setView(marker.getLatLng(), targetZoom, { animate: true });
            }
            return;
        }
        if (!popup) return;
        if (!popupBound) {
            marker.bindPopup(popup);
            popupBound = true;
        }
        marker.openPopup();
    });
}

export function installPopupZoomGuard(map) {
    map.on('zoomend', () => {
        if (map.getZoom() < STOP_POPUP_MIN_ZOOM) map.closePopup();
    });
}

function getDenseViewport(points = []) {
    const valid = points
        .map(point => ({
            lat: Number(point.lat),
            lng: Number(point.lng ?? point.lon),
            weight: Math.max(1, Number(point.usage ?? point.count ?? 1)),
        }))
        .filter(point => Number.isFinite(point.lat) && Number.isFinite(point.lng)
            && point.lat >= -90 && point.lat <= 90 && point.lng >= -180 && point.lng <= 180);
    const coordinates = valid.map(point => [point.lat, point.lng]);
    if (coordinates.length < 2) return coordinates;

    const latitudes = coordinates.map(([lat]) => lat);
    const longitudes = coordinates.map(([, lng]) => lng);
    const latSpan = Math.max(...latitudes) - Math.min(...latitudes);
    const lngSpan = Math.max(...longitudes) - Math.min(...longitudes);
    if (latSpan <= 24 && lngSpan <= 32) return coordinates;

    const regions = new Map();
    valid.forEach(point => {
        const key = `${Math.floor(point.lat / 8)}:${Math.floor(point.lng / 8)}`;
        if (!regions.has(key)) regions.set(key, { weight: 0, points: [] });
        const region = regions.get(key);
        region.weight += point.weight;
        region.points.push([point.lat, point.lng]);
    });

    const sortedRegions = [...regions.values()].sort((a, b) => b.weight - a.weight);
    const strongestWeight = sortedRegions[0]?.weight || 0;
    // Keep meaningful regions together. This prevents a tied NYC/Tokyo history
    // or a 75%-as-busy Boston history from arbitrarily opening on one city.
    return sortedRegions
        .filter(region => region.weight >= strongestWeight * 0.6)
        .slice(0, 3)
        .flatMap(region => region.points);
}

export function fitMapToDensePoints(map, points = [], {
    maxZoom = 13,
    padding = [60, 60],
    paddingTopLeft = null,
    paddingBottomRight = null,
} = {}) {
    if (!map) return false;
    const viewportPoints = getDenseViewport(points);
    const validPoints = viewportPoints
        .map(point => Array.isArray(point) ? point : [Number(point.lat), Number(point.lng ?? point.lon)])
        .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng)
            && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
            && lat !== 0 && lng !== 0);
    if (validPoints.length === 0) return false;

    const bounds = L.latLngBounds(validPoints);
    const southWest = bounds.getSouthWest();
    const northEast = bounds.getNorthEast();
    const latitudeSpan = Math.abs(northEast.lat - southWest.lat);
    const longitudeSpan = Math.abs(northEast.lng - southWest.lng);

    if (latitudeSpan < 0.001 && longitudeSpan < 0.001) {
        map.setView(validPoints[0], maxZoom, { animate: false });
    } else {
        const fitOptions = { padding, animate: false, maxZoom };
        if (paddingTopLeft) fitOptions.paddingTopLeft = paddingTopLeft;
        if (paddingBottomRight) fitOptions.paddingBottomRight = paddingBottomRight;
        map.fitBounds(bounds, fitOptions);
    }
    map.invalidateSize({ animate: false });
    return true;
}

/** Frames the stops in the part of the map the stats card leaves free: beside it, or above or below it on a phone. */
export function getAtlasMapFitOptions(maxZoom = 13) {
    const card = document.querySelector('.atlas-identity-card')?.getBoundingClientRect();
    if (!card) return { maxZoom };
    if (window.matchMedia('(min-width: 781px)').matches) {
        return { maxZoom, paddingTopLeft: [Math.round(card.width + 84), 60] };
    }
    const map = document.querySelector('.leaflet-container')?.getBoundingClientRect();
    if (!map) return { maxZoom };
    const controls = 64; // the header at the top, the map buttons at the bottom
    const above = card.top - map.top - controls;
    const below = map.bottom - card.bottom - controls;
    if (Math.max(above, below) < 80) return { maxZoom };
    const side = 24;
    return above > below
        ? { maxZoom, paddingTopLeft: [side, controls], paddingBottomRight: [side, Math.round(map.bottom - card.top + 16)] }
        : { maxZoom, paddingTopLeft: [side, Math.round(card.bottom - map.top + 16)], paddingBottomRight: [side, controls] };
}
