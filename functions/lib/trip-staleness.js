/**
 * Whether a still-open trip has probably been forgotten.
 */
const { NetworkEngine } = require('./network.js');
const { tripStartHour } = require('./trip-hour');

/**
 * Determine if an active trip is likely stale (forgotten).
 * Uses NetworkEngine data to compare elapsed time vs typical travel duration.
 */
async function determineStaleness(db, userId, activeTrip) {
  const elapsedMin = Math.round((Date.now() - activeTrip.startTime.toDate().getTime()) / 60000);

  // If > 6 hours, it's definitely stale (hard cutoff)
  if (elapsedMin > 360) return { stale: true, reason: 'hard_cutoff', elapsedMin };

  // Try route-aware staleness
  try {
    const graph = await NetworkEngine.load(db, userId, activeTrip.agency, activeTrip.route);
    const startHour = tripStartHour(activeTrip.startTime, { timezone: activeTrip.timezone, agency: activeTrip.agency });
    const median = NetworkEngine.getMedianDuration(graph, activeTrip.startStopName, startHour);

    if (median) {
      // If elapsed time is > 2x the median duration AND at least 45 minutes
      // (guards against very short trips being flagged too early)
      if (elapsedMin > Math.max(median * 2, 45)) {
        return { stale: true, reason: 'route_aware', elapsedMin, median };
      }
    }
  } catch (err) {
    console.error('Staleness check failed', err.message);
  }

  return { stale: false, elapsedMin };
}

module.exports = { determineStaleness };
