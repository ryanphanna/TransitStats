// GENERATED from js/shared/stop-names.js by scripts/sync-shared.mjs. Do not edit.
const { agencyKey } = require('./agency-aliases');

// The one stop-name cleanup rule, shared by the web app and the Cloud Functions
// (functions/lib/stop-names.js is generated from this file by scripts/sync-shared.mjs).
// ml/stop_canon.py ml_norm() is the Python copy and must apply the same steps.
// Lowercases and trims, then writes every intersection joiner as "/": " and ", "&", "@", "+", "/" and
// " at " all mean the same corner, so "Spadina and Nassau", "Spadina & Nassau" and
// "Spadina/Nassau" are one stop (RYN-541).
function normalizeStopName(name) {
  return String(name).trim().toLowerCase()
    .replace(/\s+and\s+/g, '/')
    .replace(/\s*[/&@+]\s*/g, '/')
    .replace(/\s+at\s+/g, '/');
}

// Which library stop a typed name means, for the web app, live grading and ML features.
// ml/stop_canon.py is the Python copy; ml/stop_name_examples.json checks all of them.

/**
 * Normalized name/alias -> every library stop listing it, in library order (document ID). Stops
 * with no name are left out, aliases and all.
 */
function buildStopNameIndex(stopsLibrary) {
  const index = new Map();
  for (const s of stopsLibrary || []) {
    if (!s || !s.name) continue;
    const entry = {
      canonical: normalizeStopName(s.name),
      agencies: new Set([s.agency, ...(s.agencies || [])].filter(Boolean).map(agencyKey)),
    };
    for (const label of [s.name, ...(s.aliases || [])]) {
      if (!label) continue;
      const key = normalizeStopName(label);
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(entry);
    }
  }
  return index;
}

const indexByLibrary = new WeakMap();
const EMPTY_LIBRARY = [];

/** buildStopNameIndex, kept per library array. For libraries that are never changed in place. */
function stopNameIndex(stopsLibrary) {
  const library = stopsLibrary || EMPTY_LIBRARY;
  let index = indexByLibrary.get(library);
  if (!index) {
    index = buildStopNameIndex(library);
    indexByLibrary.set(library, index);
  }
  return index;
}

/**
 * The library stop's name, normalized. The same name can belong to stops at different agencies
 * (TTC and LA Metro both have a "Union Station"), so the first stop at `agency` wins; with no
 * agency, or no stop there by this name, the first stop at any agency does. A name the library
 * doesn't have comes back normalized. Callers decide what an empty name means.
 */
function canonicalStopName(name, index, agency = null) {
  const key = normalizeStopName(name);
  const entries = index.get(key);
  if (!entries) return key;
  const want = agency ? agencyKey(agency) : null;
  const own = want === null ? null : entries.find(entry => entry.agencies.has(want));
  return (own || entries[0]).canonical;
}

// "X Station - Northbound Platform", "X Station (Platform 2)", "X Station Platform 1": a platform
// belongs to its parent station. Only an explicit "platform" suffix counts, so ordinary stop names
// (and genuinely different stops) are never shortened.
const PLATFORM_SUFFIX = /\s*[-\u2013\u2014,(]?\s*(?:(?:north|south|east|west)bound\s+)?platform(?:\s+[a-z0-9]+)?\)?\s*$/i;

// "Vaughan Metropolitan Centre Station - Subway": the mode tag left once "Platform" is dropped (#528).
// Only after "Station" and a dash, so a name like "Main St Subway" is left alone. No lookbehind:
// older Safari cannot load a file that has one.
const SUBWAY_TAG = /(\bStation)\s*[-\u2013\u2014]\s*Subway$/i;

/** The station a platform record belongs to ("College Station - Northbound Platform" -> "College Station"). */
function stationBaseName(label) {
  const text = (label || '').toString().trim();
  const base = text.replace(PLATFORM_SUFFIX, '').trim();
  return base && base !== text ? base : text;
}

function isPlatformRecord(label) {
  const text = (label || '').toString().trim();
  return PLATFORM_SUFFIX.test(text) && stationBaseName(text) !== text;
}

function withoutSubwayTag(name) {
  return String(name).replace(SUBWAY_TAG, '$1');
}

/**
 * The stop a name is counted as in stats: a station's platforms are the station. Sides of a street
 * stay separate stops. This is the one place that decides what is grouped.
 */
function stopGroupName(name) {
  return withoutSubwayTag(stationBaseName(name)).trim();
}

// Short forms in stop names that stay capitals: agencies and places, stop sides (near/far side),
// directions, station types and roman numerals.
// Agencies and places a rider types too (toTitleCase in functions/lib/utils.js).
const AGENCY_CAPITALS = ['TMU', 'TTC', 'GTA', 'GO', 'UP', 'OC', 'HSR', 'GRT', 'YRT'];
const KEPT_CAPITALS = new Set([...AGENCY_CAPITALS, 'RTC', 'SODO', 'PRTX', 'VMC',
  'NB', 'SB', 'EB', 'WB', 'NE', 'NW', 'SE', 'SW', 'NS', 'FS', 'LRT', 'BRT', 'II', 'III', 'IV', 'IX', 'US', 'UQAM']);
const OWN_SPELLING = { SMARTVMC: 'SmartVMC', YORKU: 'YorkU' };
// Lowercase inside a name; the second set only after one of the first ("de la Commune", but "La Brea").
const SMALL_WORDS = new Set(['de', 'du', 'des', 'del', 'au', 'aux', 'à', 'sur', 'sous', 'et', 'y', 'of', 'and', 'at', 'the']);
const ARTICLES = new Set(['la', 'le', 'les', 'los', 'las']);
const BEFORE_ARTICLE = new Set(['de', 'à', 'sur', 'sous', 'et']);
// Between two words, these start a new name ("Pico / De Soto").
const NEW_NAME = /[/&+@(,[]|\s[-\u2013\u2014]\s/;

const capital = word => word.replace(/\p{L}/u, letter => letter.toUpperCase());

function normalWord(word, { startsName, previous, followedByDot }) {
  if (KEPT_CAPITALS.has(word)) return word;
  if (OWN_SPELLING[word]) return OWN_SPELLING[word];
  const lower = word.toLowerCase();
  if (/\p{N}/u.test(word)) return /^\p{N}+(ST|ND|RD|TH|ER|RE)$/u.test(word) ? lower : word; // "9th"; "407", "10A" as they are
  if (!startsName && !followedByDot
    && (SMALL_WORDS.has(lower) || (ARTICLES.has(lower) && BEFORE_ARTICLE.has(previous)))) return lower;
  const parts = lower.split(/(['\u2019])/);
  // "O'Brien", "L'Acadie", but "Queen's"; mid-name French keeps "d'Iberville" and "de l'Église" small.
  if (parts.length === 3 && parts[0].length === 1) {
    const small = !startsName && (parts[0] === 'd' || (parts[0] === 'l' && BEFORE_ARTICLE.has(previous)));
    return (small ? parts[0] : capital(parts[0])) + parts[1] + capital(parts[2]);
  }
  if (/^mc\p{L}{2}/u.test(lower)) return `Mc${capital(lower.slice(2))}`;
  return capital(lower);
}

/**
 * An all-capitals stop name, as some agencies publish them, in normal capitals. A name with any
 * lowercase letter is returned unchanged; known short forms ("SODO", "GO") stay capitals. Only
 * letter case ever changes, so matching, which ignores case, finds the same stop.
 */
function normalCaps(name) {
  if (typeof name !== 'string' || /\p{Ll}/u.test(name) || !/\p{Lu}/u.test(name)) return name;
  let previous = '';
  let end = 0;
  return name.replace(/[\p{L}\p{M}\p{N}'\u2019\u00b7\u2022]+/gu, (word, at) => {
    const context = {
      startsName: !previous || NEW_NAME.test(name.slice(end, at)),
      previous,
      followedByDot: name[at + word.length] === '.',
    };
    previous = word.toLowerCase();
    end = at + word.length;
    return normalWord(word, context);
  });
}

const wordSet = text => new Set(text.split(' '));
const STREET_TYPES = wordSet('st street av ave avenue rd road dr drive drwy driveway bl blvd boulevard way wy pkwy pky parkway ln lane cres crescent ct crt court cir circle pl place ter terr terrace tr trl trail hwy highway gate line');
// Words that make a side a building, a station or a lot, not a street.
const PLACE_WORDS = wordSet('station sta stn terminal platform layover loop garage lot entrance exit walkway access bart max metro go lines trolley airport mall plaza shops shopping outlet centre center market marketplace store variety bar bank casino hotel inn hospital medical clinic school elementary academy college university campus library museum arena stadium cemetery hall community recreation apartments apts building office offices');
const SIDE_WORDS = wordSet('the n s e w ne nw se sw nb sb eb wb north south east west northbound southbound eastbound westbound side');
const DIRECTIONS = wordSet('n s e w north south east west');
// "Park & Ride", "P&R", "The Shops at Montebello", "Airport Rd s/of Queen St", "between A & B", "opp A", "Walkway to A".
const NOT_A_CORNER = /(?:^|[\s/&@+])(?:opp|opposite|near|between|btwn|block|to|[nsew]\/of|park\s*(?:&|\+|and)\s*ride|p\s*(?:&|\+|and)\s*r|shop(?:pe)?s\s+at)(?=\s|$)/i;
const CORNER_SIGN = /\s+(?:at|and)\s+|\s*[/&@+]\s*/gi;

const withoutBrackets = text => text.replace(/\([^)]*\)?/g, ' ');
const nameWords = text => text.toLowerCase().split(/[^\p{L}\p{N}'\u2019]+/u).filter(Boolean);

/** "Kipling Station", "Sheridan College"; not "Airport Rd", nor "Market" or "The East Mall", which are streets. */
function isPlace(side) {
  const words = nameWords(side).filter(word => !SIDE_WORDS.has(word));
  if (words.length === 1) return false;
  let place = false;
  for (const word of words) {
    if (STREET_TYPES.has(word)) place = false;
    else if (PLACE_WORDS.has(word)) place = true;
  }
  return place;
}

/**
 * One side of "A/B" with no spaces, where the slash is often part of a name ("OMSI/SE Water",
 * "15/15A"): it has a street word, or is one word ("College"), or a short name and then a direction
 * ("Queens Quay E"). A direction in front ("SE Water") doesn't count.
 */
function isPlainStreet(side) {
  const words = nameWords(side.replace(/-/g, ''));
  if (words.some(word => STREET_TYPES.has(word))) return true;
  const withDirection = words.length > 1 && DIRECTIONS.has(words[words.length - 1]);
  if (withDirection) words.pop();
  if (words.length > 1 && (words[0] === 'lower' || words[0] === 'upper')) words.shift();
  return words.length > 0 && words.length <= (withDirection ? 2 : 1)
    && words.every(word => /^[^\d]{3,}$/.test(word));
}

function cornerPart(part) {
  if (NOT_A_CORNER.test(withoutBrackets(part))) return part;
  // Signs inside brackets are notes: "Main St (K & L Wings)".
  const signs = [...part.matchAll(CORNER_SIGN)].filter(found => {
    const before = part.slice(0, found.index);
    return before.split('(').length <= before.split(')').length;
  });
  if (signs.length !== 1) return part;
  const sign = signs[0][0];
  const first = part.slice(0, signs[0].index);
  const second = part.slice(signs[0].index + sign.length);
  const left = withoutBrackets(first);
  const right = withoutBrackets(second);
  // A side with no letters, or a street number: "1 and 3 Concorde Pl", "Carlton St + 321 Carlton St".
  if (!/\p{L}/u.test(left) || !/\p{L}/u.test(right) || /^\s*\d+\s/.test(right)) return part;
  if (isPlace(left) || isPlace(right)) return part;
  if (sign === '/' && !(isPlainStreet(left) && isPlainStreet(right))) return part;
  // "M&T Bank", "D&L": initials.
  if (sign.length === 1 && sign !== '/' && (/(?:^|[^\p{L}\p{N}])[\p{L}\p{N}]$/u.test(left) || /^[\p{L}\p{N}](?:[^\p{L}\p{N}]|$)/u.test(right))) return part;
  return `${first} / ${second.replace(/^the(?=\s)/, 'The')}`;
}

/**
 * A street corner as riders see it: "Carlton / Dundas", whichever sign the source used ("/", "&",
 * "@", "+", "at", "and"). For showing only: never save, match or group by the result. A name where
 * the sign may not be a corner ("Park & Ride", "Kipling Ave at Kipling Station") is returned
 * unchanged, as is a part with two signs. Each part around a spaced dash is judged by itself, so
 * "College St at Yonge St - College Station" keeps its station. Shorten and clean a name first
 * (stationBaseName); run normalCaps after.
 * tests/fixtures/corner-names.json holds examples every copy of this rule must pass.
 */
function cornerName(name) {
  if (typeof name !== 'string') return name;
  return name.split(/(\s+[-\u2013\u2014]\s+)/)
    .map((part, i) => (i % 2 ? part : cornerPart(part))).join('');
}

module.exports = { normalizeStopName, buildStopNameIndex, stopNameIndex, canonicalStopName, stationBaseName, isPlatformRecord, withoutSubwayTag, stopGroupName, AGENCY_CAPITALS, normalCaps, cornerName };
