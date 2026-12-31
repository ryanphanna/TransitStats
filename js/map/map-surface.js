import { addMapCredit, addMapZoomControl, installPopupZoomGuard } from './map-presentation.js';

export const DEFAULT_MAP_CENTER = [43.6532, -79.3832];
const DEFAULT_MAP_ZOOM = 10;
export const DEFAULT_MAP_OVERVIEW_ZOOM = 6;

export function createMapSurface({ containerId, center = DEFAULT_MAP_CENTER, zoom = DEFAULT_MAP_ZOOM, tileTheme = 'light_all' }) {
    const map = L.map(containerId, {
        zoomControl: false,
        attributionControl: false, // addMapCredit shows the credit in the site's own style
        preferCanvas: true,
        inertia: false,
    }).setView(center, zoom);

    addMapZoomControl(map);
    addMapCredit(map);
    installPopupZoomGuard(map);

    const base = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        opacity: 0.58,
        className: 'minimal-basemap',
    }).addTo(map);
    // Each tile's own edge sits 1px under its right and lower neighbours, so no light line
    // shows between them at fractional screen scales. The tile itself stays 256px.
    base.on('tileload', ({ tile, coords }) => {
        tile.style.backgroundImage = `url("${tile.src}")`;
        tile.style.zIndex = coords.x + coords.y;
    });
    const renderer = L.canvas({ padding: 0.5 });
    const markers = L.layerGroup().addTo(map);

    return { map, base, renderer, markers };
}
