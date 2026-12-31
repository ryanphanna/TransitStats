import { getFunctionUrl } from '../shared/function-urls.js';
import { boardRouteName, shortRouteName } from '../shared/pass-stats.js';
import { NEUTRAL_ROUTE } from './ctx.js';

// Route lines and names come from Atlas through the same proxy the maps use: the trimmed lines of just
// the routes asked for, and (with all=true) the route list with its long names.
const ROUTES_URL = import.meta.env.VITE_ATLAS_ROUTES_URL
    || (import.meta.env.DEV ? '/atlas-dev/routes' : getFunctionUrl('atlasRoutes', import.meta.env));
const MAX_POINTS = 140;
const DEFAULT_AGENCY = 'TTC'; // as the Toronto fallback for sun and city

async function getJson(params) {
    const response = await fetch(`${ROUTES_URL}?${new URLSearchParams(params)}`);
    if (!response.ok) throw new Error(`Atlas routes ${response.status}`);
    return response.json();
}

// The longest line of a route, as [lat, lng] points thinned to a few dozen: enough for a picture.
function lineOf(features) {
    let best = [];
    for (const feature of features) {
        const g = feature.geometry;
        const parts = g?.type === 'MultiLineString' ? g.coordinates : g?.type === 'LineString' ? [g.coordinates] : [];
        for (const part of parts) if (part.length > best.length) best = part;
    }
    const step = Math.max(1, Math.ceil(best.length / MAX_POINTS));
    const kept = best.filter((_, i) => i % step === 0 || i === best.length - 1);
    return kept.map(([lng, lat]) => [lat, lng]);
}

const hex = color => (color ? (String(color).startsWith('#') ? String(color) : `#${color}`) : null);

/**
 * { shapes, names } for the routes wanted: [{ id, key, agency }]. shapes[id] is { color, pts } and
 * names[id] is the route's long name, both only when Atlas has them. A failure leaves them empty:
 * the story still plays, with plain badges and no route lines.
 */
export async function loadRouteData(wanted, { shapesFor }) {
    const byAgency = new Map();
    for (const { id, key, agency } of wanted) {
        const name = agency || DEFAULT_AGENCY;
        if (!byAgency.has(name)) byAgency.set(name, { lines: new Map(), names: new Map() });
        byAgency.get(name).names.set(key, id);
        if (shapesFor.has(id)) byAgency.get(name).lines.set(key, id);
    }
    const shapes = {};
    const names = {};
    await Promise.all([...byAgency].map(async ([agency, group]) => {
        const [lineData, list] = await Promise.all([
            group.lines.size ? getJson({ agency, routes: [...group.lines.keys()].join(',') }).catch(() => null) : null,
            getJson({ agency, all: 'true' }).catch(() => null),
        ]);
        const features = lineData?.features || [];
        for (const [key, id] of group.lines) {
            const mine = features.filter(f => String(f.properties?.routeShortName || '').trim() === key);
            const pts = lineOf(mine);
            if (pts.length > 1) shapes[id] = { color: hex(mine.find(f => f.properties?.routeColor)?.properties.routeColor) || NEUTRAL_ROUTE, pts };
        }
        for (const route of list?.routes || []) {
            const id = group.names.get(route.routeShortName);
            if (id !== undefined) names[id] = route.routeLongName;
        }
    }));
    return { shapes, names };
}

export { boardRouteName, shortRouteName };

// ---- Drawing helpers ----------------------------------------------------------------------

export function project(lines, w, h, pad) {
    const all = lines.flat();
    const k = Math.cos(43.7 * Math.PI / 180);
    const xs = all.map(p => p[1] * k), ys = all.map(p => -p[0]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const s = Math.min((w - 2 * pad) / (x1 - x0 || 1), (h - 2 * pad) / (y1 - y0 || 1));
    const ox = (w - (x1 - x0) * s) / 2, oy = (h - (y1 - y0) * s) / 2;
    return p => [ox + (p[1] * k - x0) * s, oy + (-p[0] - y0) * s];
}
export const pathD = (pts, f) => pts.map((p, i) => (i ? 'L' : 'M') + f(p).map(v => v.toFixed(1)).join(' ')).join('');

// Pale text-safe colour for a badge: dark text on light colours (Line 1's yellow), white on dark ones.
export function badgeText(hexColor) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(String(hexColor).slice(i, i + 2), 16) / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? '#1b1f27' : '#fff';
}

/**
 * Where each route-number badge goes on a route map: at one end of its line, the outer end first,
 * stepped up or down until it clears the badges already placed. `lines` are { key, pts, w } with pts
 * already in the map's own units; returns { key, x, y, w, h } for each badge that found room.
 */
export function placeTags(lines, { h, gap, minX, maxX, cx }) {
    const all = lines.flatMap(l => l.pts), mid = all.reduce((t, p) => t + p[1], 0) / (all.length || 1);
    const hits = (a, b) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
    const placed = [];
    for (const { key, pts, w } of lines) {
        const ends = [pts[0], pts[pts.length - 1]].sort((a, b) => Math.hypot(b[0] - cx, b[1] - mid) - Math.hypot(a[0] - cx, a[1] - mid));
        let spot = null;
        for (let step = 0; step < 12 && !spot; step++) {
            const dy = step === 0 ? 0 : Math.ceil(step / 2) * (h + gap) * (step % 2 ? -1 : 1);
            for (const [ex, ey] of ends) {
                const r = { key, x: Math.max(minX, Math.min(maxX - w, ex - w / 2)), y: ey - h / 2 + dy, w, h };
                if (!placed.some(o => hits(r, o))) { spot = r; break; }
            }
        }
        if (spot) placed.push(spot);
    }
    return placed;
}

// The badge text for a route: a named line (Lakeshore West) gets its initials.
export const tagOf = key => {
    const name = key.split('|')[0]; // two agencies' "1" are filed as "1|ttc" and "1|stm"
    return /^[A-Za-z]/.test(name) && name.length > 4 ? name.split(/\s+/).map(w => w[0]).join('').toUpperCase() : name;
};
