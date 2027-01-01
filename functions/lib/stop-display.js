/**
 * How a stop name reads to a rider, in texts (sms-text.js) and in what ASK is told (claude-ask.js,
 * gemini.js). Display only: nothing here changes what is saved, matched or counted.
 */

const { stationBaseName, withoutSubwayTag, normalCaps, cornerName } = require('./stop-names');
const { stopLabeler, tripAgency } = require('./trip-stats');

// "Spadina Ave at Nassau St South Side": the side of the street is noise in a text (#516).
const SIDE_QUALIFIER = /\s+(?:North|South|East|West|Far|Near)\s+Side$/i;

/** The stop library spells one station "St.Clair West Station"; read it as "St. Clair" (#514). */
function spaced(name) {
  if (typeof name !== 'string') return name;
  return normalCaps(name).replace(/([A-Za-z]{2,})\.(?=[A-Z][a-z])/g, '$1. ');
}

/**
 * A stop name as a rider reads it in a text: no platform or direction suffix, subway tag or side
 * of street ("Queen's Park Station - Northbound Platform" -> "Queen's Park Station"), and a corner
 * written "Carlton / Dundas". Display only,
 * and kept here rather than in stationBaseName, which stop matching shares; the saved trip keeps
 * the exact platform. Every text reply and ASK tool result that shows a stop name goes
 * through this (#449, #529, #530).
 */
function shown(name) {
  if (typeof name !== 'string') return name;
  return spaced(cornerName(withoutSubwayTag(stationBaseName(name).replace(SIDE_QUALIFIER, '')).trim()));
}

/**
 * Stop names for a list, in the order given. Choices that would read the same when shortened keep
 * their full names, and ones that differ only by the sign at a corner keep their own sign, so they
 * can be told apart.
 */
function shownChoices(names, shorten = shown) {
  const short = names.map(name => shorten(name));
  const full = names.map(name => spaced(cornerName(name)));
  const alone = (labels, i) => {
    const key = String(labels[i]).toLowerCase();
    return labels.filter(label => String(label).toLowerCase() === key).length === 1;
  };
  return names.map((name, i) => {
    if (alone(short, i)) return short[i];
    return alone(full, i) ? full[i] : spaced(name);
  });
}

/**
 * Short names for the stops in a rider's trips, as ASK is told them.
 * @returns {{label: Function, display: Function, short: Function}} label is stopLabeler's
 *   (trip, side), so stops are counted exactly as before. display and short turn one of its labels
 *   into a name to show. display never gives two labels one name, for counted rows and object keys,
 *   which must not merge; short is always the short name, for a single ride or a plain list.
 */
function askStopNames(trips, resolveStop = null) {
  const label = stopLabeler(trips, resolveStop);
  const labels = [...new Set((trips || []).flatMap(trip => ['boarding', 'exit']
    .map(side => label(trip, side)?.label).filter(Boolean)))];
  // stopLabeler adds "(agency)" to stops that share a name; shorten what comes before it.
  const suffixes = [...new Set((trips || []).map(tripAgency).filter(Boolean))].map(agency => ` (${agency})`);
  const shorten = (full) => {
    if (typeof full !== 'string') return full;
    const suffix = suffixes.find(end => full.endsWith(end)) || '';
    return shown(full.slice(0, full.length - suffix.length)) + suffix;
  };
  const names = shownChoices(labels, shorten);
  // Spellings that differ only by "St." spacing would still match; those keep their own spelling.
  const uses = new Map();
  names.forEach(name => uses.set(name, (uses.get(name) || 0) + 1));
  const shownAs = new Map(labels.map((full, i) => [full, uses.get(names[i]) > 1 ? full : names[i]]));
  return { label, display: full => shownAs.get(full) ?? full, short: shorten };
}

module.exports = { shown, spaced, shownChoices, askStopNames };
