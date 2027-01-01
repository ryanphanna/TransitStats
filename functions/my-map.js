/**
 * The signed-in rider's own map: totals and map points, ready to draw. The dashboard reads this
 * instead of loading every trip, PRESTO ride and stop. Same saved copy as the public profile, plus
 * stop names and guessed exits, which stay out of the public answer. Acts only on the uid in the
 * caller's verified ID token. fresh=1 (right after an import) counts again instead of using the saved copy.
 * periods=1 (the iPhone app) adds totals for all time and each year (lib/ride-periods.js).
 * rides=1 (the iPhone app) adds each logged ride's stops, named and placed as on the map (lib/ride-stops.js).
 */
const { onRequest } = require('firebase-functions/v2/https');
const { getAuth } = require('firebase-admin/auth');
const { loadRideData } = require('./lib/public-profile');
const { recentWindowCounts } = require('./lib/trip-stats');
const logger = require('./lib/logger');

// The Admin SDK is initialized in index.js before this module loads.

function createMyMapHandler({ verifyIdToken, load, log = logger }) {
  return async function handleMyMap(req, res) {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cache-Control', 'private, no-store');
    if (req.method === 'OPTIONS') {
      res.set('Access-Control-Allow-Methods', 'GET');
      res.set('Access-Control-Allow-Headers', 'Authorization');
      res.set('Access-Control-Max-Age', '3600');
      res.status(204).send('');
      return;
    }
    if (req.method !== 'GET') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    const header = String(req.headers?.authorization || '');
    let uid = null;
    if (header.startsWith('Bearer ')) {
      try { uid = (await verifyIdToken(header.slice('Bearer '.length))).uid; } catch { /* answered below */ }
    }
    if (!uid) {
      res.status(401).json({ error: 'Please sign in again.' });
      return;
    }
    try {
      const data = await load(uid, { fresh: req.query?.fresh === '1' });
      const recent = recentWindowCounts((data.recentStarts || []).map(ms => new Date(ms)), new Date());
      res.status(200).json({
        stats: {
          lifetime: data.totalTrips,
          week: recent.thisWeek,
          month: recent.thisMonth,
          days: data.daysRidden,
          agencies: data.agencies,
          countries: data.countries,
        },
        points: data.points,
        ...(req.query?.periods === '1' ? { periods: data.periods } : {}),
        ...(req.query?.rides === '1' ? { rideStops: data.rideStops } : {}),
      });
    } catch (error) {
      log.error('Loading a rider map failed', { uid, error: error.message });
      res.status(500).json({ error: 'Could not load your rides. Please try again.' });
    }
  };
}

exports.createMyMapHandler = createMyMapHandler;
exports.myMap = onRequest({ memory: '512MiB', concurrency: 20, maxInstances: 10 }, createMyMapHandler({
  verifyIdToken: token => getAuth().verifyIdToken(token),
  load: (uid, options) => loadRideData(uid, options),
}));
