import { getFunctionUrl } from './shared/function-urls.js';

const ATLAS_ROUTES_PROXY = import.meta.env.VITE_ATLAS_ROUTES_URL
    || (import.meta.env.DEV ? '/atlas-dev/routes' : getFunctionUrl('atlasRoutes', import.meta.env));

// atlasRoutes runs at most 4 server copies, and a copy that's busy turns new
// requests away (the browser sees that as a CORS failure). A trip map with
// dozens of agencies used to fire every request at once, so most failed.
// Keep a few in flight at a time, retry a turned-away request once, and let
// a view the rider is waiting on jump the queue.
const MAX_IN_FLIGHT = 3;
const queue = [];
let inFlight = 0;

function pump() {
    while (inFlight < MAX_IN_FLIGHT && queue.length > 0) {
        const job = queue.shift();
        inFlight++;
        job.run().finally(() => {
            inFlight--;
            pump();
        });
    }
}

async function fetchWithRetry(url) {
    try {
        return await fetch(url);
    } catch (error) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        return fetch(url);
    }
}

function proxyFetch(url, { urgent = false } = {}) {
    return new Promise((resolve, reject) => {
        const job = { run: () => fetchWithRetry(url).then(resolve, reject) };
        if (urgent) queue.unshift(job);
        else queue.push(job);
        pump();
    });
}

function routeValues(trips) {
    const routes = new Set();
    trips.forEach(trip => {
        const route = String(trip.route || '').trim();
        if (!route) return;
        routes.add(route);
        const base = route.match(/^(\d+)/)?.[1];
        if (base) routes.add(base);
    });
    return [...routes];
}

export async function loadAtlasRoutes(trips = []) {
    const byAgency = new Map();
    trips.forEach(trip => {
        const agency = String(trip.agency || '').trim();
        if (!agency) return;
        if (!byAgency.has(agency)) byAgency.set(agency, []);
        byAgency.get(agency).push(trip);
    });

    const responses = await Promise.allSettled([...byAgency.entries()].map(async ([agency, agencyTrips]) => {
        const routes = routeValues(agencyTrips);
        if (routes.length === 0) return [];
        const response = await proxyFetch(`${ATLAS_ROUTES_PROXY}?agency=${encodeURIComponent(agency)}&routes=${encodeURIComponent(routes.join(','))}`);
        if (!response.ok) throw new Error(`Atlas route data unavailable for ${agency}`);
        const data = await response.json();
        return (data.features || []).map(feature => ({ ...feature, __agency: agency }));
    }));

    return responses
        .filter(result => result.status === 'fulfilled')
        .flatMap(result => result.value);
}

/** Every route Atlas lists for one agency (names only, no shapes). */
export async function loadAgencyRouteList(agency) {
    const response = await proxyFetch(`${ATLAS_ROUTES_PROXY}?agency=${encodeURIComponent(agency)}&all=true`, { urgent: true });
    if (!response.ok) throw new Error(`Atlas route list unavailable for ${agency}`);
    const data = await response.json();
    return Array.isArray(data.routes) ? data.routes : [];
}

/** Shapes for the given routes of one agency, tagged with that agency. */
export async function loadAgencyRouteShapes(agency, routeNames = []) {
    if (routeNames.length === 0) return [];
    const response = await proxyFetch(`${ATLAS_ROUTES_PROXY}?agency=${encodeURIComponent(agency)}&routes=${encodeURIComponent(routeNames.join(','))}`, { urgent: true });
    if (!response.ok) throw new Error(`Atlas route data unavailable for ${agency}`);
    const data = await response.json();
    return (data.features || []).map(feature => ({ ...feature, __agency: agency }));
}
