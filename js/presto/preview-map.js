// The small map on the review screen.
import { Utils } from '../utils.js';
import { cornerName } from '../shared/stop-names.js';
import { plural } from './import-rides.js';
import { show } from './show.js';

export function createPreviewMap(group) {
    let previewMap = null;

    const clear = () => {
        if (previewMap) previewMap.remove();
        previewMap = null;
    };

    // A small map of the stops this file adds; stops not already on the
    // rider's map are highlighted. Skipped if Leaflet
    // didn't load.
    const draw = async (matchedStops, savedRows) => {
        const container = group.querySelector('[data-review-map]');
        const points = matchedStops.filter(stop => Number.isFinite(stop?.location?.lat) && Number.isFinite(stop?.location?.lng));
        if (typeof window.L === 'undefined' || !points.length) return show(container, false);
        const known = new Set();
        const keyOf = loc => `${loc.lat.toFixed(3)},${loc.lng.toFixed(3)}`;
        try {
            savedRows.forEach(row => { const loc = row.matchedStop?.location; if (Number.isFinite(loc?.lat)) known.add(keyOf(loc)); });
            const { MapEngine } = await import('../map/map-engine.js');
            MapEngine.points.forEach(point => known.add(keyOf(point)));
        } catch { /* no comparison: every stop shows as new */ }
        const unique = new Map();
        points.forEach(stop => unique.set(keyOf(stop.location), stop));
        const fresh = [...unique.keys()].filter(key => !known.has(key)).length;
        show(container, true);
        clear();
        previewMap = window.L.map(container, { zoomControl: false, scrollWheelZoom: false });
        previewMap.attributionControl.setPrefix(false);
        window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            opacity: 0.58,
            className: 'minimal-basemap',
            attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
        }).addTo(previewMap);
        const style = getComputedStyle(group);
        const accent = style.getPropertyValue('--accent').trim() || '#16a34a';
        const muted = style.getPropertyValue('--text-secondary').trim() || '#888';
        const latLngs = [];
        unique.forEach((stop, key) => {
            const isNew = !known.has(key); // on a first import, that's all of them
            const ll = [stop.location.lat, stop.location.lng];
            latLngs.push(ll);
            window.L.circleMarker(ll, { radius: isNew ? 5 : 3.5, weight: 0, fillOpacity: isNew ? 0.95 : 0.5, fillColor: isNew ? accent : muted })
                .bindTooltip(Utils.hide(cornerName(stop.name || '')), { direction: 'top' })
                .addTo(previewMap);
        });
        previewMap.fitBounds(latLngs, { padding: [16, 16], maxZoom: 14 });
        if (known.size && fresh) {
            const facts = group.querySelector('[data-review-facts]');
            facts.insertAdjacentHTML('beforeend', `<li><strong>${Utils.hide(plural(fresh, 'new stop'))}</strong> on your map, shown in colour</li>`);
        }
    };

    return { draw, clear };
}
