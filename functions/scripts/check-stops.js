#!/usr/bin/env node
/**
 * Lists stops and rides that are probably in the wrong place, for a rider to look over. Read-only.
 *
 *   node functions/scripts/check-stops.js <userId>
 *
 * The output is personal trip data: never commit it. Needs Admin credentials, e.g.
 * GOOGLE_APPLICATION_CREDENTIALS pointing at a service account for transitstats-21ba4.
 */
const path = require('path');
const { pathToFileURL } = require('url');
const audit = require('../lib/stop-audit');

const when = trip => new Date(trip.at).toLocaleString('sv-SE', { timeZone: trip.timezone || 'America/Toronto' }).slice(0, 16);
const ride = trip => `${when(trip)} ${trip.agency} ${trip.route || '?'} "${trip.startStopName || trip.startStopCode}" (${trip.id})`;

function section(title, rows, format) {
  console.log(`\n${title}: ${rows.length}`);
  rows.forEach(row => console.log(`  ${format(row)}`));
}

async function loadAtlas(agencies) {
  const { resolveAtlasAgency } = require('../atlas-agency');
  const { fetchStopsMeta } = require('../lib/atlas-enrich');
  const byAgency = new Map();
  for (const agency of agencies) {
    const slug = await Promise.resolve(resolveAtlasAgency(agency)).catch(() => null);
    const data = slug ? await fetchStopsMeta(slug) : null;
    if (data?.stops) byAgency.set(agency, data.stops);
  }
  return byAgency;
}

async function main() {
  const userId = process.argv[2];
  if (!userId) throw new Error('Usage: node functions/scripts/check-stops.js <userId>');
  const { db } = require('../lib/db');
  const load = name => db.collection(name).where('userId', '==', userId).get();
  const [stopDocs, tripDocs, prestoDocs] = await Promise.all([db.collection('stops').get(), load('trips'), load('prestoTransactions')]);
  const stops = stopDocs.docs.map(doc => ({ id: doc.id, ...doc.data() }));
  const trips = tripDocs.docs.map(doc => ({ id: doc.id, ...doc.data(), at: doc.data().startTime?.toMillis?.() })).filter(trip => !trip.discarded);
  const imports = prestoDocs.docs.map(doc => doc.data()).filter(audit.isAnswerableImport);

  const atlas = await loadAtlas(new Set([...stops.map(stop => stop.agency), ...trips.map(trip => trip.agency)].filter(Boolean)));
  const atlasStops = [...atlas].flatMap(([agency, list]) => list.map(entry => ({ ...entry, agency })));
  // The dashboard's own lookup, so this sees what the rider sees.
  const resolver = await import(pathToFileURL(path.join(__dirname, '../../js/atlas-stop-resolver.js')));
  const index = resolver.buildStopIndex({ atlasStops, normalizedStops: stops });
  const places = new Map(trips.map(trip => [trip.id, resolver.resolveStopLocation(trip, 'boarding', index).location]));
  const locate = trip => places.get(trip.id);

  console.log(`${trips.length} logged rides, ${stops.length} stops, ${atlas.size} agencies in Atlas`);
  section('Stops with no location', audit.stopsWithoutLocation(stops), stop => `${stop.agency} "${stop.name}" ${stop.code || ''} (${stop.id})`);
  const far = audit.stopsFarFromAtlas(stops, atlas);
  const farRow = ({ stop, atlasName, km }) => `${km.toFixed(1)} km: ${stop.agency} ${stop.code} "${stop.name}", Atlas says "${atlasName}" (${stop.id})`;
  section('Stops whose location is probably wrong (same name and number in Atlas)', far.filter(row => row.sameName), farRow);
  section('Stops whose number means another stop in Atlas', far.filter(row => !row.sameName), farRow);
  section('Rides with a stop we can\'t place', audit.ridesWithoutPlace(trips, locate), ride);
  section('Jumps too fast to be right', audit.impossibleJumps(trips, locate), ({ from, to, km, minutes }) => `${km.toFixed(1)} km in ${minutes} min: ${ride(from)}  ->  ${ride(to)}`);
  section('Rides that may count twice', audit.possibleDoubleCounts(trips, imports), ({ trip, record }) => `${ride(trip)}  and PRESTO ${record.agency} "${record.locationLabel || record.location}"`);
}

main().then(() => process.exit(0)).catch((error) => { console.error(error.message); process.exit(1); });
