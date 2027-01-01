/**
 * Which library stop a trip endpoint is, for counting stops on the server: the stops library's
 * names, aliases and codes, through the same canonicalizer end-stop grading uses. ASK and the
 * rider's own totals (ride-periods.js) share it, so both count the same stops.
 */
const { PredictionEngine } = require('./predict');
const { stopIdentityResolver } = require('./trip-stats');

/**
 * @param {Array} library - stop records
 * @returns {Function} resolver for tripsByStop / stopLabeler
 */
function stopResolverFor(library) {
  const engine = Object.create(PredictionEngine);
  engine.stopsLibrary = library;
  return stopIdentityResolver(library, (name, agency) => engine._canonicalizeStop(name, agency));
}

module.exports = { stopResolverFor };
