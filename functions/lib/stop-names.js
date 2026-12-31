// GENERATED from js/shared/stop-names.js by scripts/sync-shared.mjs. Do not edit.
// The one stop-name cleanup rule, shared by the web app and the Cloud Functions
// (functions/lib/stop-names.js is generated from this file by scripts/sync-shared.mjs).
// ml/stop_canon.py ml_norm() is the Python copy and must apply the same steps.
// Lowercases and trims, then writes every intersection joiner as "/": " and ", "&", "@", "/" and
// " at " all mean the same corner, so "Spadina and Nassau", "Spadina & Nassau" and
// "Spadina/Nassau" are one stop (RYN-541).
function normalizeStopName(name) {
  return String(name).trim().toLowerCase()
    .replace(/\s+and\s+/g, '/')
    .replace(/\s*[/&@]\s*/g, '/')
    .replace(/\s+at\s+/g, '/');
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

module.exports = { normalizeStopName, stationBaseName, isPlatformRecord, withoutSubwayTag, stopGroupName, AGENCY_CAPITALS, normalCaps };
