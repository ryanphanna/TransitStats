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

module.exports = { normalizeStopName, stationBaseName, isPlatformRecord, withoutSubwayTag, stopGroupName };
