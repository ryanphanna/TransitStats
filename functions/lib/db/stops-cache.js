/**
 * The one in-memory copy of the stops collection, and dropping it after a write.
 */
const { db } = require('./core');

// The whole stops collection (~1,100 docs) is read at most about once an hour per instance and
// shared by every caller (#345): reading it on every trip start and end pushed the texting
// function past its memory limit. Concurrent callers share one in-flight read. The cache holds
// plain records, never Firestore snapshots, and getStopsLibrary returns the same frozen array
// until the next load, so callers must treat it as read-only.
//
// Writes from this process that change what the cache holds (a new stop, an agencies label)
// invalidate it. Writes to fields the library does not return (routes, source) do not, or the
// cache would reload on nearly every trip; a stale routes/source in a fallback record only
// repeats an idempotent union/promotion write. Writes from other instances wait for the TTL.
const STOPS_LIBRARY_TTL_MS = 60 * 60 * 1000;
let _stopsCache = null; // { records: [{ id, data }], library: [...], loadedAt }
let _stopsInflight = null;
let _stopsGeneration = 0;

function _projectLibraryEntry(data) {
  return Object.freeze({
    name: data.name,
    aliases: Object.freeze([...(data.aliases || [])]),
    code: data.code || null,
    agency: data.agency || null,
    agencies: Object.freeze([...(data.agencies || [])]),
    lat: data.lat ?? data.location?.lat ?? null,
    lng: data.lng ?? data.lon ?? data.location?.lng ?? data.location?.lon ?? null,
    routes: Object.freeze([...(data.routes || [])]),
    direction: data.direction || null,
  });
}

async function _loadStopsCache() {
  if (_stopsCache && Date.now() - _stopsCache.loadedAt < STOPS_LIBRARY_TTL_MS) return _stopsCache;
  if (_stopsInflight) return _stopsInflight;
  const generation = _stopsGeneration;
  const load = (async () => {
    try {
      const snapshot = await db.collection('stops').get();
      const records = snapshot.docs.map(doc => ({ id: doc.id, data: doc.data() }));
      const cache = {
        records,
        library: Object.freeze(records.map(record => _projectLibraryEntry(record.data))),
        loadedAt: Date.now(),
      };
      // A load that started before an invalidation may hold pre-write data: hand it to the
      // callers already waiting on it, but don't keep it.
      if (generation === _stopsGeneration) _stopsCache = cache;
      return cache;
    } catch (error) {
      // Keep serving the last good library if a refresh fails; with nothing cached, fail as before.
      if (_stopsCache) {
        console.warn('Stops library refresh failed; serving the cached copy:', error.message);
        return _stopsCache;
      }
      throw error;
    } finally {
      if (_stopsInflight === load) _stopsInflight = null;
    }
  })();
  _stopsInflight = load;
  return load;
}

/** The shared stops library. Read-only: the array and its entries are frozen and shared. */
async function getStopsLibrary() {
  return (await _loadStopsCache()).library;
}

/** Drops the cached library so the next read reloads it (after a write that changes it). */
function invalidateStopsLibrary() {
  _stopsGeneration += 1;
  _stopsCache = null;
  _stopsInflight = null;
}

function resetStopsLibraryForTests() {
  invalidateStopsLibrary();
}

module.exports = {
  loadStopsCache: _loadStopsCache,
  getStopsLibrary,
  invalidateStopsLibrary,
  resetStopsLibraryForTests,
};
