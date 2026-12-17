/**
 * Finds stops and rides that are probably in the wrong place (PLA-647). Pure: callers load the
 * data. Run it with `node functions/scripts/check-stops.js <userId>`.
 *
 * Reviews skip what can't be answered (docs/REVIEW.md): rides marked startStopUnknown or
 * stopUnknown, rides with no boarding stop, and PRESTO rides whose location is "0".
 */
const { importedRideTime, normalizeRideAgency } = require('./ride-merge');

const FAR_APART_KM = 1;
// Boardings this far apart need this speed to be possible. Saved times can be several minutes off.
const JUMP_MIN_KM = 4;
const JUMP_MAX_KM = 300; // farther is a flight or a long train, not a wrong stop
const JUMP_KMH = 110;
const TIME_SLACK_HOURS = 10 / 60;
const APPROXIMATE_SLACK_HOURS = 1; // rides imported from old notes only have rough times
const DOUBLE_COUNT_MS = 5 * 60 * 1000;

const label = value => String(value || '').toLowerCase().replace(/\bstation\b/g, '').replace(/[^a-z0-9]/g, '');

function validLocation(point) {
  const lat = Number(point?.lat);
  const lng = Number(point?.lng ?? point?.lon);
  return lat && lng && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

function distanceKm(a, b) {
  const north = (a.lat - b.lat) * 111.32;
  const east = (a.lng - b.lng) * 111.32 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(north, east);
}

const hasBoardingStop = trip => Boolean(trip.startStopName || trip.startStop || trip.startStopCode);
const isAnswerable = trip => !trip.startStopUnknown && hasBoardingStop(trip);
const isAnswerableImport = record => !record.stopUnknown && String(record.location ?? '').trim() !== '0';

/** Library stops with no usable location. */
function stopsWithoutLocation(stops) {
  return stops.filter(stop => !validLocation(stop));
}

/**
 * Library stops whose number, in the same agency's Atlas list, is a different place. sameName: our
 * location is probably wrong. Otherwise the number itself is in doubt: agencies reuse them.
 */
function stopsFarFromAtlas(stops, atlasByAgency) {
  const found = [];
  for (const stop of stops) {
    const here = validLocation(stop);
    const code = String(stop.code || '').trim();
    if (!here || !code) continue;
    const same = (atlasByAgency.get(stop.agency) || []).filter(entry => String(entry.code || '').trim() === code && validLocation(entry));
    if (same.length === 0) continue;
    const km = Math.min(...same.map(entry => distanceKm(here, validLocation(entry))));
    if (km > FAR_APART_KM) found.push({ stop, atlasName: same[0].name, km, sameName: same.some(entry => label(entry.name) === label(stop.name)) });
  }
  return found.sort((a, b) => Number(b.sameName) - Number(a.sameName) || b.km - a.km);
}

/** Rides with a boarding stop that locate() can't place. */
function ridesWithoutPlace(trips, locate) {
  return trips.filter(trip => isAnswerable(trip) && !locate(trip));
}

/** Back-to-back boardings too far apart for the time between them. */
function impossibleJumps(trips, locate) {
  const placed = trips
    .filter(trip => isAnswerable(trip) && trip.at)
    .map(trip => ({ trip, place: locate(trip) }))
    .filter(entry => entry.place)
    .sort((a, b) => a.trip.at - b.trip.at);
  const found = [];
  for (let i = 1; i < placed.length; i += 1) {
    const km = distanceKm(placed[i - 1].place, placed[i].place);
    if (km < JUMP_MIN_KM || km > JUMP_MAX_KM) continue;
    const hours = (placed[i].trip.at - placed[i - 1].trip.at) / 36e5;
    const rough = [placed[i - 1].trip, placed[i].trip].some(trip => trip.timing_reliability === 'approximate');
    if (km / (hours + (rough ? APPROXIMATE_SLACK_HOURS : TIME_SLACK_HOURS)) > JUMP_KMH) found.push({ from: placed[i - 1].trip, to: placed[i].trip, km, minutes: Math.round(hours * 60) });
  }
  return found;
}

/** A logged ride and a PRESTO tap at the same stop and time under different agencies count twice. */
function possibleDoubleCounts(trips, imports) {
  const taps = imports.map(record => ({ record, at: importedRideTime(record) })).filter(tap => tap.at);
  const found = [];
  for (const trip of trips) {
    const stop = label(trip.startStopName);
    if (!trip.at || stop.length < 4) continue;
    for (const { record, at } of taps) {
      if (Math.abs(at - trip.at) > DOUBLE_COUNT_MS) continue;
      if (normalizeRideAgency(record.agency) === normalizeRideAgency(trip.agency)) continue;
      const tapped = label(record.locationLabel || record.location);
      if (tapped.length >= 4 && (tapped.includes(stop) || stop.includes(tapped))) found.push({ trip, record });
    }
  }
  return found;
}

module.exports = {
  stopsWithoutLocation, stopsFarFromAtlas, ridesWithoutPlace, impossibleJumps, possibleDoubleCounts,
  isAnswerable, isAnswerableImport, validLocation, distanceKm,
};
