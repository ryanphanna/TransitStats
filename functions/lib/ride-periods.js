/**
 * A rider's totals for all time and for each calendar year, ready for the iPhone app to show.
 * Everything is counted by the shared rules (trip-stats.js); nothing here cleans or groups names.
 * Pure: callers pass the counted rides (logged, plus imported ones not also logged).
 */
const {
  computeSummaryStats,
  finishedTrips,
  routeGroups,
  stopLabeler,
  tripAgency,
  tripLocalDay,
  tripStartDate,
  tripsByStop,
} = require('./trip-stats');

const TOP_STOPS = 5;

/** The same resolver, working each ride's stops out once: every ride is counted in two periods. */
function rememberStops(resolveStop) {
  const known = { boarding: new Map(), exit: new Map() };
  return (trip, side) => {
    const seen = known[side];
    if (!seen.has(trip)) seen.set(trip, resolveStop(trip, side));
    return seen.get(trip);
  };
}

const startMs = trip => tripStartDate(trip).getTime();

/** The ride that comes first by compare, or null. */
const firstBy = (rides, compare) =>
  rides.reduce((best, ride) => (best === null || compare(ride, best) < 0 ? ride : best), null);

function periodTotals(rides, resolveStop) {
  const summary = computeSummaryStats(rides);
  const stops = tripsByStop(rides, resolveStop).all;
  const label = stopLabeler(rides, resolveStop);
  const groups = routeGroups(rides);
  // The route is named as it is in `routes`, like the Annual Pass's longest and first rides.
  const describe = ride => ride && {
    route: groups.of(ride)?.name ?? null,
    agency: tripAgency(ride),
    stop: label(ride, 'boarding')?.label ?? null,
    startMs: startMs(ride),
    minutes: ride.duration > 0 ? Math.round(ride.duration) : null,
  };
  const dated = rides.filter(tripStartDate);
  const earliest = (a, b) => startMs(a) - startMs(b);
  return {
    trips: summary.totalTrips,
    days: summary.daysRidden,
    agencies: summary.agencies,
    hours: summary.totalHours,
    routes: groups.routes,
    stops: stops.length,
    topStops: stops.slice(0, TOP_STOPS).map(([name, count]) => ({ name, count })),
    longest: describe(firstBy(finishedTrips(dated), (a, b) => b.duration - a.duration || earliest(a, b))),
    first: describe(firstBy(dated, earliest)),
  };
}

/**
 * @param {Array} rides - counted rides
 * @param {Function} resolveStop - from stopResolverFor
 * @returns {object} `all` plus one entry per year with a ride ("2026"). A ride's year is the one it
 *   happened in, in its own time zone; a ride with no readable date is only in `all`.
 */
function ridePeriods(rides, resolveStop) {
  const resolve = rememberStops(resolveStop);
  const years = new Map();
  rides.forEach((ride) => {
    const year = tripLocalDay(ride)?.year;
    if (!year) return;
    if (!years.has(year)) years.set(year, []);
    years.get(year).push(ride);
  });
  return Object.fromEntries([['all', rides], ...years]
    .map(([period, periodRides]) => [period, periodTotals(periodRides, resolve)]));
}

module.exports = { ridePeriods };
