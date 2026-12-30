/**
 * Whether the rider's usual agency is really the one a texted or photographed ride is on.
 * No requires on the database: callers pass the past rides and the read-only lookups.
 */
const { canonicalAgency } = require('./agency-aliases');
const { normalizeRoute, stopNameKey } = require('./utils');

const routeKey = route => String(normalizeRoute(route) || '').trim().toLowerCase();
const baseRoute = key => key.replace(/^(\d+)[a-z]+$/, '$1');

/** "77" and "77A" are one route; two different branches ("77A", "77C") are not. */
function relatedRoute(a, b) {
  const x = routeKey(a);
  const y = routeKey(b);
  return x === y || baseRoute(x) === y || baseRoute(y) === x;
}

/**
 * How the stop looks at one agency: 'absent' (it has no such stop), 'wrongRoute' (the stop is there,
 * but no match is served by the route), 'fits', or 'unknown'. Missing data is never a "no".
 */
async function stopAtAgency({ stopCode, stopName, route }, agency, lookups) {
  let codes;
  if (stopCode) {
    const status = await lookups.checkCode(stopCode, agency, route);
    if (status === 'error') return 'unknown';
    if (status === 'notFound') return 'absent';
    codes = [stopCode];
  } else {
    const matches = await lookups.findByName(stopName, agency);
    if (!matches.length) return 'absent';
    codes = matches.map(stop => stop.stopCode);
  }
  let unknown = false;
  for (const code of codes) {
    const routes = code ? await lookups.routesAt(code, agency) : null;
    if (!routes || !routes.length) unknown = true;
    else if (routes.some(served => relatedRoute(served, route))) return 'fits';
  }
  return unknown ? 'unknown' : 'wrongRoute';
}

/**
 * The usual agency loses only when the rider has ridden this route elsewhere and either they have
 * boarded it at this stop there and never on the usual one, or the usual agency is ruled out: it has
 * no such stop code, or they never rode the route there and it has no such stop or the stop isn't on
 * the route.
 * rides: the rider's past rides of this route, newest first.
 * Returns { agency } to use another agency, { ask } to offer it beside the usual one, or null.
 */
async function checkUsualAgency({ route, stopCode, stopName, agency, rides }, lookups) {
  if (!route || !agency || (!stopCode && !stopName)) return null;
  const usual = canonicalAgency(agency);
  const mine = rides
    .filter(ride => ride.agency && ride.route && relatedRoute(ride.route, route))
    .map(ride => ({ ...ride, agency: canonicalAgency(ride.agency) }));
  // Most ridden on this route first; a tie keeps the more recent one.
  const ridesAt = other => mine.filter(ride => ride.agency === other).length;
  const others = [...new Set(mine.map(ride => ride.agency).filter(a => a !== usual))]
    .sort((x, y) => ridesAt(y) - ridesAt(x));
  if (!others.length) return null;

  const nameKey = stopName ? stopNameKey(stopName) : '';
  const sameStop = ride => (stopCode
    ? String(ride.startStopCode || '') === stopCode
    : !!nameKey && stopNameKey(ride.startStopName || '') === nameKey);
  const usualRides = mine.filter(ride => ride.agency === usual);
  if (usualRides.some(sameStop)) return null;
  const boardedThere = others.filter(other => mine.some(ride => ride.agency === other && sameStop(ride)));
  const stop = { stopCode, stopName, route };
  if (boardedThere.length) {
    // The usual agency has that stop on that route too: the rider has to say which.
    const fitsUsual = boardedThere.length === 1 && await stopAtAgency(stop, usual, lookups) === 'fits';
    return boardedThere.length === 1 && !fitsUsual ? { agency: boardedThere[0] } : { ask: boardedThere[0] };
  }
  // Having ridden the route there settles it, unless the code given is one that agency doesn't have.
  if (usualRides.length && (!stopCode || await lookups.checkCode(stopCode, usual, route) !== 'notFound')) return null;

  const atUsual = await stopAtAgency(stop, usual, lookups);
  if (atUsual === 'fits' || atUsual === 'unknown') return null;

  const withStop = [];
  for (const other of others.slice(0, 4)) {
    const there = await stopAtAgency(stop, other, lookups);
    if (there === 'fits' || there === 'unknown') withStop.push(other);
  }
  if (withStop.length === 1) return { agency: withStop[0] };
  if (withStop.length > 1) return { ask: withStop[0] };
  // Nobody else has it either. A code the usual agency doesn't have still says the ride may be
  // elsewhere, so offer the other one; a name (new or misspelt stop) or a gap in route data doesn't.
  return atUsual === 'absent' && stopCode ? { ask: others[0] } : null;
}

module.exports = { checkUsualAgency, relatedRoute };
