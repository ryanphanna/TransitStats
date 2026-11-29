/**
 * Stop typo check for texted trips (RYN-840).
 *
 * A START or END stop that matches no known stop is usually phone autocorrect ("Dan Leslie" for
 * "Dan Leckie"), so the typo may itself be a real word. The only candidates are stops on the
 * trip's route (stops library `routes`, stopRoutes, topology), so the question can only ever
 * offer a stop the rider could have used.
 *
 * Both sides are reduced to tagged words: the shared stop-name cleanup (joiners "/", "at", "&"
 * are one), abbreviations expanded (W -> west, St -> street), street-type filler dropped ("Way",
 * "Ave", "Side"). Each word is scored against its best partner on the other side with
 * Jaro-Winkler and the stop's score is the weighted average over both sides, so a missing or
 * extra word costs as much as a misspelled one. Compass words weigh little (a dropped "W" is
 * normal) but east never matches west; generic words ("Station", "Loop") weigh half.
 *
 * A stop is suggested only when every distinctive word on both sides has a close partner, the
 * score is at least MIN_SCORE, at least one distinctive word matches exactly, and the stop leads
 * every other stop on the route by MIN_MARGIN. When several stops are that close, the rider's own
 * rides on this route break the tie; history never promotes a stop whose spelling isn't close.
 */
const { normalizeStopName } = require('./stop-names');
const { stationBaseName, isPlatformRecord } = require('./utils');

const MIN_SCORE = 0.88;          // weighted per-word similarity a suggestion needs
const MIN_SCORE_NO_EXACT_WORD = 0.95; // ... when no distinctive word matches exactly ("Eglington Station")
const MIN_MARGIN = 0.05;         // lead over the runner-up a spelling-only suggestion needs
const MIN_WORD_SIMILARITY = 0.8; // every distinctive word needs a partner at least this close
const MIN_HISTORY_RIDES = 2;     // rides on this route at a stop before history can break a tie
const MAX_STOP_TEXT = 100;       // longest label we score (real stop names are under ~60); texted text is user-controlled
const MAX_TOKEN_LENGTH = 40;     // longest single word we score, so jaro() never runs on huge strings

const ABBREVIATIONS = {
  w: 'west', e: 'east', n: 'north', s: 'south',
  st: 'street', ave: 'avenue', av: 'avenue', rd: 'road', blvd: 'boulevard', dr: 'drive',
  cres: 'crescent', cr: 'crescent', pkwy: 'parkway', hwy: 'highway', ct: 'court', pl: 'place',
  sq: 'square', ter: 'terrace', stn: 'station', ctr: 'centre', center: 'centre', mt: 'mount',
};

// Street-type words and filler: often dropped or swapped when texting, and never what tells two
// stops on one route apart.
const FILLER = new Set([
  'street', 'avenue', 'road', 'boulevard', 'drive', 'way', 'crescent', 'parkway', 'court',
  'place', 'terrace', 'lane', 'gate', 'circle', 'trail', 'side', 'the', 'of', 'stop', 'platform',
]);
const COMPASS = {
  west: 'west', east: 'east', north: 'north', south: 'south',
  westbound: 'west', eastbound: 'east', northbound: 'north', southbound: 'south',
};
// Words many stops share: they count, but never as the word two names have in common.
const GENERIC = new Set(['station', 'loop', 'centre', 'terminal', 'garage']);
const WEIGHT = { word: 1, generic: 0.5, compass: 0.3 };

/**
 * Tagged words of a stop label:
 * "Queens Quay W / Dan Leckie Way" -> queens, quay, west (compass), dan, leckie.
 */
function stopTokens(label) {
  if (typeof label !== 'string' || !label || label.length > MAX_STOP_TEXT) return [];
  const words = normalizeStopName(label)
    .replace(/['’.]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(word => ABBREVIATIONS[word] || word);
  if (words.some(word => word.length > MAX_TOKEN_LENGTH)) return [];
  const kept = words.filter(word => !FILLER.has(word));
  // In a station name the compass word is part of the name ("Lawrence West Station").
  const isStation = words.includes('station');
  return (kept.length > 0 ? kept : words).map(word => {
    // "Northbound" is always a direction; a bare "West" in a station name is part of the name.
    if (COMPASS[word]) return { word: COMPASS[word], kind: isStation && COMPASS[word] === word ? 'word' : 'compass' };
    return { word, kind: GENERIC.has(word) ? 'generic' : 'word' };
  });
}

/**
 * The two (or more) streets of a corner stop, order-insensitive (RYN-926): "King / Yonge",
 * "Yonge & King" and "King St West at Yonge St West Side - King Station" are one corner. Uses the
 * same cleanup as stopTokens (joiners "/", "at", "&", "and" are one; W -> west, St -> street;
 * street types and filler dropped). Compass words are left out of the street ("King St West" is
 * "king") but kept per street, so "King E / Yonge" never matches "King W at Yonge". A trailing
 * landmark ("- King Station") and parts that are only a number (a stop code in an alias) are
 * ignored. Returns null for anything that is not a corner of two or more streets.
 * @returns {{ key: string, compass: Object<string, string[]> } | null}
 */
function cornerStreets(label) {
  if (typeof label !== 'string' || !label || label.length > MAX_STOP_TEXT) return null;
  const corner = normalizeStopName(label).split(/\s+[-–—]\s+/)[0];
  const streets = new Map();
  for (const part of corner.split('/')) {
    const words = part.replace(/['’.]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
    if (words.length === 0 || words.every(word => /^\d+$/.test(word))) continue;
    if (words.some(word => word.length > MAX_TOKEN_LENGTH)) return null;
    const name = [];
    const compass = [];
    words.forEach((word, i) => {
      // A leading "St" is Saint ("St Clair", "St George"), not Street.
      const full = i === 0 && word === 'st' && words.length > 1 ? 'saint' : (ABBREVIATIONS[word] || word);
      if (COMPASS[full]) {
        // "Northbound" is the direction of travel and "West Side" which side of the street:
        // neither says which street.
        if (!full.endsWith('bound') && words[i + 1] !== 'side') compass.push(COMPASS[full]);
      } else if (!FILLER.has(full)) name.push(full);
    });
    if (name.length === 0) continue;
    const street = name.join(' ');
    streets.set(street, [...new Set([...(streets.get(street) || []), ...compass])]);
  }
  if (streets.size < 2) return null;
  return { key: [...streets.keys()].sort().join(' | '), compass: Object.fromEntries(streets) };
}

/**
 * Whether two labels name the same corner: the same streets in any order, and no street carries
 * opposite compass words on the two sides ("King E" vs "King W"). A side that leaves the compass
 * word off ("King / Yonge") is not a conflict.
 */
function sameCorner(a, b) {
  const x = typeof a === 'string' ? cornerStreets(a) : a;
  const y = typeof b === 'string' ? cornerStreets(b) : b;
  if (!x || !y || x.key !== y.key) return false;
  return Object.keys(x.compass).every(street => {
    const cx = x.compass[street];
    const cy = y.compass[street] || [];
    return !cx.length || !cy.length || cx.some(word => cy.includes(word));
  });
}

function jaro(a, b) {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const window = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatched = new Array(a.length).fill(false);
  const bMatched = new Array(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const lo = Math.max(0, i - window);
    const hi = Math.min(b.length - 1, i + window);
    for (let j = lo; j <= hi; j++) {
      if (bMatched[j] || a[i] !== b[j]) continue;
      aMatched[i] = bMatched[j] = true;
      matches++;
      break;
    }
  }
  if (matches === 0) return 0;
  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aMatched[i]) continue;
    while (!bMatched[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }
  return (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3;
}

function jaroWinkler(a, b) {
  const j = jaro(a, b);
  let prefix = 0;
  while (prefix < 4 && prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  return j + prefix * 0.1 * (1 - j);
}

/**
 * Similarity of two tagged words. A word only meets a word of its own kind ("Spadina" is never a
 * misspelled "Station"), compass words must be equal, and numbers must match exactly.
 */
function tokenSimilarity(a, b) {
  if (a.kind !== b.kind) return 0;
  if (a.word === b.word) return 1;
  if (a.kind === 'compass' || /\d/.test(a.word) || /\d/.test(b.word)) return 0;
  return jaroWinkler(a.word, b.word);
}

/**
 * How close a typed label is to a stop label (0..1), and how many distinctive words match
 * exactly. aligned is false when a distinctive word on either side has no close partner, or the
 * two labels name opposite compass directions.
 * @returns {{ score: number, exact: number, aligned: boolean }}
 */
function labelSimilarity(typed, label) {
  const a = stopTokens(typed);
  const b = stopTokens(label);
  if (!a.length || !b.length) return { score: 0, exact: 0, aligned: false };
  let aligned = true;
  // Distinctive words pair up one-to-one, closest pairs first, so two typed words can't both
  // lean on one word of the stop's name ("Dundas / Dupont" is not "Dundas").
  const partner = new Map(); // token -> similarity of its partner
  const pairs = [];
  a.forEach(x => b.forEach(y => {
    if (x.kind === 'word' && y.kind === 'word') pairs.push([x, y, tokenSimilarity(x, y)]);
  }));
  pairs.sort((p, q) => q[2] - p[2]);
  for (const [x, y, sim] of pairs) {
    if (partner.has(x) || partner.has(y)) continue;
    partner.set(x, sim);
    partner.set(y, sim);
  }
  const side = (from, to) => {
    let sum = 0;
    let weight = 0;
    const toHasCompass = to.some(t => t.kind === 'compass');
    for (const token of from) {
      // A side with no compass word at all just left it off ("King / Bathurst"): not a miss.
      if (token.kind === 'compass' && !toHasCompass) continue;
      const sim = token.kind === 'word'
        ? (partner.get(token) || 0)
        : Math.max(...to.map(other => tokenSimilarity(token, other)));
      if (token.kind === 'word' && sim < MIN_WORD_SIMILARITY) aligned = false;
      sum += WEIGHT[token.kind] * sim;
      weight += WEIGHT[token.kind];
    }
    return { sum, weight };
  };
  const forward = side(a, b);
  const backward = side(b, a);
  const compassA = a.filter(t => t.kind === 'compass').map(t => t.word);
  const compassB = b.filter(t => t.kind === 'compass').map(t => t.word);
  if (compassA.length && compassB.length && !compassA.some(w => compassB.includes(w))) aligned = false;
  // Likewise a station is never a loop.
  const genericA = a.filter(t => t.kind === 'generic').map(t => t.word);
  const genericB = b.filter(t => t.kind === 'generic').map(t => t.word);
  if (genericA.length && genericB.length && !genericA.some(w => genericB.includes(w))) aligned = false;
  const exact = a.filter(t => t.kind === 'word' && b.some(o => o.kind === 'word' && o.word === t.word)).length;
  return { score: (forward.sum + backward.sum) / (forward.weight + backward.weight), exact, aligned };
}

/** Best similarity of the typed label to a candidate's name or any of its aliases. */
function candidateSimilarity(typed, candidate) {
  const labels = [candidate.stopName, ...(candidate.aliases || [])].filter(Boolean);
  const rank = s => (s.aligned ? 10 : 0) + s.score;
  let best = { score: 0, exact: 0, aligned: false };
  for (const label of labels) {
    const s = labelSimilarity(typed, label);
    if (rank(s) > rank(best)) best = s;
  }
  return best;
}

function isStationLike(candidate) {
  return candidate.source === 'topology' || /\bstation\b/i.test(candidate.stopName) || isPlatformRecord(candidate.stopName);
}

/**
 * One entry per physical stop. A station's records (the station, its platforms, the topology
 * entry) fold into one, so they never tie with each other; other records sharing a stop code
 * fold together; surface stops with the same name and different codes (two sides of a street)
 * stay apart.
 */
function stopKey(candidate) {
  if (isStationLike(candidate)) {
    const words = stopTokens(stationBaseName(candidate.stopName)).filter(t => t.kind !== 'generic').map(t => t.word);
    return `station:${words.join(' ')}`;
  }
  if (candidate.stopCode) return `code:${candidate.stopCode}`;
  return `name:${stopTokens(candidate.stopName).map(t => t.word).join(' ')}`;
}

/** Which record speaks for a folded station: a library record over topology, the station over a platform. */
function recordPreference(candidate) {
  return (candidate.id && candidate.source !== 'topology' ? 2 : 0) + (isPlatformRecord(candidate.stopName) ? 0 : 1);
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}

/**
 * @param {object} args
 * @param {string} args.typed             the stop as texted
 * @param {Array}  args.candidates        stops on the trip's route: { stopCode, stopName, aliases, ... }
 * @param {Function} [args.historyRides]  async (candidate) => the rider's rides at that stop on this
 *                                        route; only consulted when spelling alone ties
 * @returns {Promise<{ stop: object, score: number, byHistory: boolean } | null>}
 */
async function suggestStopCorrection({ typed, candidates, historyRides = null }) {
  if (typeof typed !== 'string' || !typed || typed.length > MAX_STOP_TEXT) return null; // over-long text: no suggestion
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  if (/^\d+$/.test(typed.trim())) return null; // a stop code is never a spelling typo

  const byStop = new Map();
  for (const candidate of candidates) {
    if (!candidate || !candidate.stopName) continue;
    const sim = candidateSimilarity(typed, candidate);
    const key = stopKey(candidate);
    const prev = byStop.get(key);
    if (!prev) {
      byStop.set(key, { stop: candidate, ...sim });
      continue;
    }
    const better = (sim.aligned ? 10 : 0) + sim.score > (prev.aligned ? 10 : 0) + prev.score;
    byStop.set(key, {
      ...(better ? sim : prev),
      stop: recordPreference(candidate) > recordPreference(prev.stop) ? candidate : prev.stop,
    });
  }
  const ranked = [...byStop.values()].sort((x, y) => y.score - x.score);
  const suggestible = r => r.aligned && r.score >= MIN_SCORE && (r.exact >= 1 || r.score >= MIN_SCORE_NO_EXACT_WORD);
  const top = ranked.find(suggestible);
  if (!top) return null;

  // Any other stop within the margin of the leader is a spelling tie.
  const rivals = ranked.filter(r => r !== top && Math.abs(top.score - r.score) < MIN_MARGIN);
  if (rivals.length === 0) return { stop: top.stop, score: round(top.score), byHistory: false };
  // History only chooses among stops that could each be suggested on spelling.
  if (!rivals.every(suggestible) || typeof historyRides !== 'function') return null;

  const counted = await Promise.all([top, ...rivals].map(async r => ({ ...r, rides: Number(await historyRides(r.stop)) || 0 })));
  counted.sort((x, y) => y.rides - x.rides);
  const [first, second] = counted;
  if (first.rides < MIN_HISTORY_RIDES || first.rides === second.rides) return null;
  return { stop: first.stop, score: round(first.score), byHistory: true };
}

/**
 * The rider's rides on this route and agency that started or ended at the candidate, counted from
 * trips already loaded (getRecentCompletedTrips). A ride names the stop by its code, or by its
 * name or an alias under the shared stop-name cleanup.
 */
function countRidesAtStop(history, candidate, { route, agency }) {
  if (!Array.isArray(history) || !candidate) return 0;
  const routeKey = String(route || '').trim().toLowerCase();
  const agencyKey = String(agency || '').trim().toLowerCase();
  const names = new Set([candidate.stopName, ...(candidate.aliases || [])].filter(Boolean).map(normalizeStopName));
  const code = candidate.stopCode ? String(candidate.stopCode) : null;
  const isStop = (stopCode, stopName) =>
    !!((code && stopCode && String(stopCode) === code) || (stopName && names.has(normalizeStopName(stopName))));
  let rides = 0;
  for (const trip of history) {
    if (!trip) continue;
    if (String(trip.route || '').trim().toLowerCase() !== routeKey) continue;
    if (String(trip.agency || '').trim().toLowerCase() !== agencyKey) continue;
    if (isStop(trip.startStopCode, trip.startStopName || trip.startStop) ||
        isStop(trip.endStopCode, trip.endStopName || trip.endStop)) rides++;
  }
  return rides;
}

module.exports = {
  suggestStopCorrection,
  countRidesAtStop,
  labelSimilarity,
  stopTokens,
  cornerStreets,
  sameCorner,
  jaroWinkler,
  MIN_SCORE,
  MIN_MARGIN,
  MIN_HISTORY_RIDES,
  MAX_STOP_TEXT,
  MAX_TOKEN_LENGTH,
};
