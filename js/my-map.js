// The signed-in rider's own map, ready to draw: totals and points the server keeps up to date
// (functions/my-map.js). The last answer is kept in this browser, so the next visit starts with it.
import { auth } from './firebase.js';

const MY_MAP_URL = import.meta.env?.VITE_MY_MAP_URL || '/my-map';
// Older than this, totals like "last 7 days" would be wrong, so only the dots are shown from it.
const FRESH_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
export const savedMapKey = userId => `ts_my_map_${userId}`;

export function readSavedMap(userId, now = Date.now()) {
    try {
        const saved = JSON.parse(localStorage.getItem(savedMapKey(userId)) || 'null');
        if (!Array.isArray(saved?.points) || !(now - saved.at < KEEP_MS)) return null;
        return { ...saved, fresh: now - saved.at < FRESH_MS };
    } catch {
        return null;
    }
}

export async function fetchMyMap(userId, fetchImpl = fetch) {
    const token = await auth.currentUser.getIdToken();
    const response = await fetchImpl(MY_MAP_URL, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`Loading your map failed (${response.status})`);
    const { stats, points } = await response.json();
    try { localStorage.setItem(savedMapKey(userId), JSON.stringify({ at: Date.now(), stats, points })); } catch { /* storage full or blocked */ }
    return { stats, points };
}
