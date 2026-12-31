#!/usr/bin/env node
/**
 * Put all-capitals stop names in normal capitals (normalCaps in lib/stop-names.js): `name` on
 * stops-library docs and startStopName / endStopName on trips. Only letter case changes, so no
 * alias is needed: every stop lookup ignores case.
 *
 *   node scripts/normal-stop-caps.js [--write] [--all-riders]
 *
 * Without --write nothing is written; the before -> after list is printed. Trips are the admin
 * account's only unless --all-riders is given; the list never shows another rider's trips, only
 * how many there are. With --write, each doc is backed up to
 * ~/Developer/Backups/TransitStats/ before it is changed. Writing a trip runs the trip triggers.
 *
 * Needs Admin credentials (GOOGLE_APPLICATION_CREDENTIALS) for the transitstats-21ba4 project.
 */
const { normalCaps } = require('../lib/stop-names');
const { backupTrip } = require('./correct-trip');

const TRIP_FIELDS = ['startStopName', 'endStopName'];

function parseArgs(argv) {
  const unknown = argv.filter(arg => !['--write', '--all-riders'].includes(arg));
  if (unknown.length) throw new Error(`Unknown arguments: ${unknown.join(' ')}`);
  return { write: argv.includes('--write'), allRiders: argv.includes('--all-riders') };
}

/** { field: newName } for the fields of a doc that are all capitals, or null. */
function capsChanges(data, fields) {
  const changes = Object.fromEntries(fields
    .filter(field => normalCaps(data[field]) !== data[field])
    .map(field => [field, normalCaps(data[field])]));
  return Object.keys(changes).length ? changes : null;
}

async function run(args, { db, log = console.log, backup = backupTrip }) {
  const [stops, trips, admins] = await Promise.all([
    db.collection('stops').get(),
    db.collection('trips').get(),
    db.collection('profiles').where('isAdmin', '==', true).get(),
  ]);
  const adminIds = new Set(admins.docs.map(doc => doc.id));
  if (!adminIds.size) throw new Error('No admin profile found.');

  const plan = (snapshot, collection, fields) => snapshot.docs
    .map(doc => ({ collection, id: doc.id, ref: doc.ref, data: doc.data(), changes: capsChanges(doc.data(), fields) }))
    .filter(item => item.changes);
  const stopPlan = plan(stops, 'stops', ['name']);
  const tripPlan = plan(trips, 'trips', TRIP_FIELDS);
  const own = tripPlan.filter(item => adminIds.has(item.data.userId));
  const others = tripPlan.filter(item => !adminIds.has(item.data.userId));

  for (const item of [...stopPlan, ...own]) {
    for (const [field, to] of Object.entries(item.changes)) {
      log(`${item.collection}/${item.id} ${field}: ${JSON.stringify(item.data[field])} -> ${JSON.stringify(to)}`);
    }
  }
  log(`\nStops: ${stopPlan.length}. Admin trips: ${own.length}. Other riders' trips: ${others.length} (${new Set(others.map(i => i.data.userId)).size} riders, ${args.allRiders ? 'included' : 'not included'}).`);

  const chosen = [...stopPlan, ...own, ...(args.allRiders ? others : [])];
  if (!args.write) {
    log('Dry run: nothing written.');
    return { status: 'dry_run', stops: stopPlan.length, trips: own.length, otherTrips: others.length };
  }
  for (const item of chosen) {
    backup(`${item.collection}-${item.id}`, item.data);
    await item.ref.update(item.changes);
  }
  log(`Wrote ${chosen.length} docs.`);
  return { status: 'written', written: chosen.length };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { db } = require('../lib/db');
  await run(args, { db });
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch(error => { console.error(error.message); process.exit(1); });
}

module.exports = { parseArgs, capsChanges, run };
