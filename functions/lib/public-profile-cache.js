/**
 * Saved copy of the heavy part of a rider's public profile and own dashboard (totals and map points), so a
 * profile view is one small document read instead of reading every trip,
 * PRESTO row and stop and recomputing (several seconds for a rider with
 * thousands of trips).
 *
 * publicProfileCache/{uid} is server-only (no client rule allows it). It holds:
 *   payloadJson   the computed data as a JSON string (one indexed field, not
 *                 thousands of point entries)
 *   version       CACHE_VERSION when it was written; a bump retires old copies
 *   computedAt    when the reads behind it started (ms)
 *   validUntil    when time alone would change the counts (an unfinished trip
 *                 turning six hours old) (ms)
 *   dirty/dirtyAt set by the trips/prestoTransactions triggers on any change
 *
 * Only the counts and points are saved. Name, emoji, privacy and the username
 * check are read live on every request, so turning a profile private or
 * releasing a username takes effect immediately.
 *
 * Freshness: a copy is used only when it is the current version, not marked
 * changed after it was computed, under MAX_AGE_MS old and before validUntil.
 * Otherwise the request recomputes and saves a new copy. A finished or edited
 * trip rebuilds its rider's copy right away; a PRESTO import only marks it, and
 * the next view rebuilds it.
 */

const COLLECTION = 'publicProfileCache';
const CACHE_VERSION = 8; // 8: more agencies have a country; GO pass-file tap-ons stay separate rides; dates by each ride's own zone; map stops found under every agency label
// The stop library can gain names or coordinates without any trip changing;
// a week bounds how long a map point can lag behind that.
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// Firestore's document limit is 1 MiB; leave room for the other fields.
const MAX_PAYLOAD_BYTES = 900 * 1024;

function cacheRef(db, userId) {
  return db.collection(COLLECTION).doc(userId);
}

function isDirtyAfterCompute(data) {
  return data.dirty === true && Number(data.dirtyAt || 0) >= Number(data.computedAt || 0);
}

/** The saved data when it is still good to serve, else null. */
async function readPublicProfileCache(db, userId, now = Date.now()) {
  const snap = await cacheRef(db, userId).get();
  if (!snap.exists) return null;
  const data = snap.data() || {};
  if (data.version !== CACHE_VERSION || typeof data.payloadJson !== 'string') return null;
  if (isDirtyAfterCompute(data)) return null;
  if (!(now - Number(data.computedAt) < MAX_AGE_MS)) return null;
  if (data.validUntil != null && !(now < Number(data.validUntil))) return null;
  try {
    return JSON.parse(data.payloadJson);
  } catch {
    return null;
  }
}

/**
 * Saves freshly computed data. computedAt is when its reads started: a change
 * marked at or after that moment may be missing from it, so the copy stays
 * marked changed and the next view (or the scheduled job) recomputes.
 * onlyIfExists: a background rebuild never recreates a copy that was deleted
 * meanwhile (account deletion).
 */
async function writePublicProfileCache(db, userId, payload, {
  computedAt, validUntil = null, onlyIfExists = false,
} = {}) {
  const payloadJson = JSON.stringify(payload);
  if (payloadJson.length > MAX_PAYLOAD_BYTES) return false;
  const ref = cacheRef(db, userId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (onlyIfExists && !snap.exists) return false;
    const existing = snap.exists ? (snap.data() || {}) : {};
    const dirtyAt = Number(existing.dirtyAt || 0);
    tx.set(ref, {
      version: CACHE_VERSION,
      payloadJson,
      computedAt,
      validUntil,
      dirty: existing.dirty === true && dirtyAt >= computedAt,
      dirtyAt: existing.dirtyAt ?? null,
    });
    return true;
  });
}

/**
 * Marks a rider's saved copy as changed (trip or PRESTO row written). Does
 * nothing for riders without a copy (private profiles, never viewed), and
 * skips the write when it is already marked, so a 2,000-row import is reads,
 * not 2,000 writes to one document. force: always write the mark (a trip
 * change that will rebuild right after must not be skipped because an earlier
 * mark is still waiting on a rebuild that began before this change).
 */
async function markPublicProfileCacheDirty(db, userId, now = Date.now(), { force = false } = {}) {
  if (typeof userId !== 'string' || !userId) return false;
  const ref = cacheRef(db, userId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  const data = snap.data() || {};
  if (!force && isDirtyAfterCompute(data)) return false;
  try {
    await ref.update({ dirty: true, dirtyAt: now });
  } catch (err) {
    // Deleted between the read and the update (account deletion): nothing to mark.
    if (err?.code === 5 || /NOT_FOUND|No document to update/i.test(String(err?.message))) return false;
    throw err;
  }
  return true;
}

async function deletePublicProfileCache(db, userId) {
  await cacheRef(db, userId).delete();
}

/** True when a saved copy exists and is marked changed since it was computed. */
async function isPublicProfileCacheStale(db, userId) {
  const snap = await cacheRef(db, userId).get();
  return snap.exists && isDirtyAfterCompute(snap.data() || {});
}

module.exports = {
  COLLECTION,
  CACHE_VERSION,
  MAX_AGE_MS,
  readPublicProfileCache,
  writePublicProfileCache,
  markPublicProfileCacheDirty,
  deletePublicProfileCache,
  isPublicProfileCacheStale,
};
