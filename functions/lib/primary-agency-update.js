/**
 * Keeps a profile's primary agency in step with the rider's recent trips.
 */
const { agenciesByUse } = require('./utils');
const { db, FieldValue } = require('./db');

/**
 * Recomputes a user's primary/default agency from their most recent completed trips
 * and updates the profile if it has changed.
 *
 * This makes defaultAgency dynamic and based on actual recent behavior
 * instead of only manual UI selection.
 */
async function recomputeAndUpdatePrimaryAgency(userId, dbClient = null) {
  if (!userId) return;

  const dbToUse = dbClient || db;
  if (!dbToUse) return;

  try {
    const snapshot = await dbToUse.collection('trips')
      .where('userId', '==', userId)
      .orderBy('endTime', 'desc')
      .limit(100)
      .get();

    if (snapshot.empty) return;

    const completedTrips = [];
    snapshot.forEach(doc => {
      const data = doc.data();
      if (data.endStopName !== null && data.endStopName !== undefined) {
        completedTrips.push(data);
      }
    });

    const recentCompleted = completedTrips.slice(0, 25);
    if (recentCompleted.length === 0) return;

    // Most ridden agency, ties to the most recent, saved under a label its rides use.
    const [bestAgency] = agenciesByUse(recentCompleted.map(data => data.agency));

    if (!bestAgency) return;

    // Read current profile
    const profileRef = dbToUse.collection('profiles').doc(userId);
    const profileSnap = await profileRef.get();
    const profile = profileSnap.exists ? profileSnap.data() : {};
    // Always update, whatever mode an old profile says: a stale saved choice must not stick.
    const current = profile.primaryAgency || null;
    if (current !== bestAgency || profile.defaultAgencyMode !== 'automatic') {
      await profileRef.set({ primaryAgency: bestAgency, defaultAgencyMode: 'automatic', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      console.log(`[primary-agency] Updated user ${userId} primaryAgency: ${current || 'none'} → ${bestAgency}`);
    }
  } catch (err) {
    console.error('[primary-agency] Failed to recompute for user', userId, err);
  }
}

module.exports = { recomputeAndUpdatePrimaryAgency };
