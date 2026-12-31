#!/usr/bin/env node
/**
 * Put all-capitals stop names in the stops library in normal capitals (normalCaps in
 * lib/stop-names.js). Only the `name` of `stops` docs changes, and only its letter case, so no
 * alias is needed: every stop lookup ignores case.
 *
 * Saved trips are never read or written: what the rider typed stays exactly as typed (as in
 * correct-trip.js). Names are put in normal capitals where they are shown.
 *
 *   node scripts/normal-stop-caps.js [--write]
 *
 * Without --write nothing is written; the before -> after list is printed. With --write, each doc is
 * backed up to ~/Developer/Backups/TransitStats/ before it is changed.
 *
 * Needs Admin credentials (GOOGLE_APPLICATION_CREDENTIALS) for the transitstats-21ba4 project.
 */
const { normalCaps } = require('../lib/stop-names');
const { backupTrip: backupDoc } = require('./correct-trip');

function parseArgs(argv) {
  const unknown = argv.filter(arg => arg !== '--write');
  if (unknown.length) throw new Error(`Unknown arguments: ${unknown.join(' ')}`);
  return { write: argv.includes('--write') };
}

async function run(args, { db, log = console.log, backup = backupDoc }) {
  const stops = await db.collection('stops').get();
  const plan = stops.docs
    .map(doc => ({ id: doc.id, ref: doc.ref, data: doc.data() }))
    .map(item => ({ ...item, name: normalCaps(item.data.name) }))
    .filter(item => item.name !== item.data.name);

  for (const item of plan) log(`stops/${item.id} name: ${JSON.stringify(item.data.name)} -> ${JSON.stringify(item.name)}`);
  log(`\nStops: ${plan.length}.`);

  if (!args.write) {
    log('Dry run: nothing written.');
    return { status: 'dry_run', stops: plan.length };
  }
  for (const item of plan) {
    backup(`stops-${item.id}`, item.data);
    await item.ref.update({ name: item.name });
  }
  log(`Wrote ${plan.length} docs.`);
  return { status: 'written', written: plan.length };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { db } = require('../lib/db');
  await run(args, { db });
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch(error => { console.error(error.message); process.exit(1); });
}

module.exports = { parseArgs, run };
