#!/usr/bin/env node
/**
 * Correct one trip's stops, route or agency through correctTrip (lib/trip-correction.js), the same path
 * the texting replies use. What the rider typed (startStopName / endStopName) is never changed
 * (except by --end-unknown): the canonical stop is linked by its stop code, and the hub comes
 * from the stops library.
 *
 *   node scripts/correct-trip.js <tripId> --end-code 13367 [--start-code 1234] [--route 511] \
 *     [--agency "NFTA Metro"] [--start-unknown] [--end-unknown] [--clear-needs-review] --reason "why" [--dry-run]
 *
 * --start-unknown marks a boarding stop the rider can't place, so reviews stop asking about it.
 * --end-unknown marks an exit the rider can't say and clears the saved (wrong) destination; the
 * old values are kept in originalValues. The ride and its times stay.
 *
 * --dry-run prints the before/after diff and writes nothing. Without it, the trip document is
 * backed up to ~/Developer/Backups/TransitStats/<tripId>-<timestamp>.json before the write.
 *
 * Needs Admin credentials, e.g. GOOGLE_APPLICATION_CREDENTIALS pointing at a service account
 * for the transitstats-21ba4 project.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

function parseArgs(argv) {
  const args = { dryRun: false, clearNeedsReview: false, unknown: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--clear-needs-review') args.clearNeedsReview = true;
    else if (arg === '--start-unknown') args.startUnknown = true;
    else if (arg === '--end-unknown') args.endUnknown = true;
    else if (arg === '--agency') args.agency = argv[++i];
    else if (arg === '--start-code') args.startCode = argv[++i];
    else if (arg === '--end-code') args.endCode = argv[++i];
    else if (arg === '--route') args.route = argv[++i];
    else if (arg === '--reason') args.reason = argv[++i];
    else if (!arg.startsWith('--') && !args.tripId) args.tripId = arg;
    else args.unknown.push(arg);
  }
  return args;
}

function correctionOptions(args) {
  const opts = { reason: args.reason, source: 'admin_cli', clearNeedsReview: args.clearNeedsReview };
  if (args.startCode) opts.start = { code: args.startCode };
  if (args.endCode) opts.end = { code: args.endCode };
  if (args.route) opts.route = args.route;
  if (args.agency) opts.agency = args.agency;
  if (args.startUnknown) opts.startUnknown = true;
  if (args.endUnknown) opts.endUnknown = true;
  return opts;
}

// Firestore Timestamps (and anything else with toDate) as ISO strings, so the backup is plain JSON.
function plain(value) {
  if (value == null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value.toDate === 'function') return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(plain);
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
}

function formatDiff(before, changes) {
  return Object.entries(changes).map(([field, to]) => {
    const show = v => (v === undefined ? '(removed)' : JSON.stringify(plain(v)));
    return `  ${field}: ${show(before[field])} -> ${show(to)}`;
  }).join('\n');
}

function backupTrip(tripId, data, { dir = path.join(os.homedir(), 'Developer', 'Backups', 'TransitStats'), now = new Date() } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, `${tripId}-${stamp}.json`);
  fs.writeFileSync(file, `${JSON.stringify({ id: tripId, ...plain(data) }, null, 2)}\n`);
  return file;
}

/**
 * Plans the correction, prints the diff, and (unless dry-run) backs up the trip and applies it.
 * db, deps, log and backup are injectable for tests.
 */
async function run(args, { db, deps, log = console.log, backup = backupTrip, correctTrip }) {
  if (!args.tripId) throw new Error('Usage: correct-trip.js <tripId> [--start-code X] [--end-code X] [--route X] [--agency X] [--start-unknown] [--end-unknown] [--clear-needs-review] --reason "..." [--dry-run]');
  if (args.unknown.length) throw new Error(`Unknown arguments: ${args.unknown.join(' ')} (names are never written; pass stop codes)`);
  if (!args.startCode && !args.endCode && !args.route && !args.agency && !args.startUnknown && !args.endUnknown && !args.clearNeedsReview) throw new Error('Nothing to correct.');
  if (!args.reason) throw new Error('--reason is required.');

  const opts = correctionOptions(args);
  const plan = await correctTrip(db, args.tripId, { ...opts, dryRun: true }, deps);
  if (plan.status === 'not_found') throw new Error(`Trip not found: ${args.tripId}`);
  if (plan.status === 'rejected') throw new Error(`Not corrected: ${plan.reason}`);
  if (plan.status === 'unchanged') {
    log(`${args.tripId}: nothing to change.`);
    return { status: 'unchanged' };
  }
  log(`${args.tripId}${args.dryRun ? ' (dry run)' : ''}:\n${formatDiff(plan.before, plan.changes)}`);
  if (args.dryRun) return { status: 'dry_run', changes: plan.changes };

  const file = backup(args.tripId, plan.before);
  log(`Backed up to ${file}`);
  const result = await correctTrip(db, args.tripId, opts, deps);
  log(`${args.tripId}: ${result.status}.`);
  return { status: result.status, changes: result.changes, backup: file };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dbModule = require('../lib/db');
  const { correctTrip } = require('../lib/trip-correction');
  await run(args, {
    db: dbModule.db,
    deps: { check: dbModule.lookupStopCheck, FieldValue: dbModule.FieldValue },
    correctTrip,
  });
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch(error => { console.error(error.message); process.exit(1); });
}

module.exports = { parseArgs, correctionOptions, formatDiff, backupTrip, run };
