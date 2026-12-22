/**
 * correctTrip (lib/trip-correction.js): the one way trip stops and routes are corrected, and the
 * admin CLI built on it (scripts/correct-trip.js).
 * Run with: TZ=UTC node --test test_trip_correction.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { correctTrip, stopLinkFor } = require('./lib/trip-correction');
const cli = require('./scripts/correct-trip');

const DELETE = { _op: 'delete' };
const FieldValue = { delete: () => DELETE, serverTimestamp: () => 'SERVER_TIME' };

/** In-memory Firestore: docs by "collection/id"; records every write. */
function fakeDb(docs) {
  const store = new Map(Object.entries(docs).map(([key, data]) => [key, { ...data }]));
  const writes = [];
  const ref = (name, id) => ({
    key: `${name}/${id}`,
    get: async () => {
      const data = store.get(`${name}/${id}`);
      return { exists: !!data, id, data: () => (data ? { ...data } : undefined) };
    },
    update: async (data) => {
      const key = `${name}/${id}`;
      if (!store.has(key)) throw new Error(`No document to update: ${key}`);
      writes.push({ key, data });
      const next = { ...store.get(key) };
      for (const [field, value] of Object.entries(data)) {
        if (value === DELETE) delete next[field];
        else next[field] = value;
      }
      store.set(key, next);
    },
  });
  const db = {
    collection: (name) => ({ doc: (id) => ref(name, id) }),
    runTransaction: async (fn) => {
      const pending = [];
      const result = await fn({ get: r => r.get(), update: (r, data) => pending.push([r, data]) });
      for (const [r, data] of pending) await r.update(data);
      return result;
    },
  };
  return { db, store, writes, doc: key => store.get(key) };
}

// The stops library: 13367 is a known stop in hub "hub_qq"; 13131 is known without a hub.
// Names resolve only when spelled like the library.
const LIBRARY = {
  13367: { stopCode: '13367', stopName: 'Queens Quay W / Dan Leckie Way', hubId: 'hub_qq' },
  13131: { stopCode: '13131', stopName: 'Queens Quay West at Lower Spadina Ave East Side', hubId: null },
  10935: { stopCode: '10935', stopName: 'Union Station', hubId: 'hub_union' },
};
const check = async (code, name) => {
  if (code && LIBRARY[code]) return { status: 'found', stop: LIBRARY[code] };
  const byName = Object.values(LIBRARY).find(s => s.stopName === name);
  return byName ? { status: 'found', stop: byName } : { status: 'notFound', stop: null };
};
const deps = { check, FieldValue, now: () => 1000 };

function endedTrip(extra = {}) {
  return {
    userId: 'u1',
    route: '509',
    direction: null,
    agency: 'TTC',
    startStopName: 'Union Station',
    startStopCode: '10935',
    endStopName: 'Queens Quay / Dan Leslie',
    endStopCode: null,
    endTime: new Date('2026-11-28T15:00:00Z'),
    stop_matched: false,
    ...extra,
  };
}

const why = { reason: 'test', source: 'test' };

test('correctTrip keeps the typed stop names and ignores names passed in', async () => {
  const { db, doc } = fakeDb({ 'trips/t1': endedTrip() });
  const result = await correctTrip(db, 't1', {
    end: { code: '13367', name: 'Queens Quay W / Dan Leckie Way' },
    endStopName: 'Queens Quay W / Dan Leckie Way',
    ...why,
  }, deps);
  assert.equal(result.status, 'updated');
  assert.deepEqual(result.ignored.sort(), ['end.name', 'endStopName']);
  const trip = doc('trips/t1');
  assert.equal(trip.endStopName, 'Queens Quay / Dan Leslie');
  assert.equal(trip.startStopName, 'Union Station');
});

test('correctTrip links the code and takes the hub from the stops library', async () => {
  const { db, doc } = fakeDb({ 'trips/t1': endedTrip() });
  await correctTrip(db, 't1', { end: { code: '13367' }, ...why }, deps);
  const trip = doc('trips/t1');
  assert.equal(trip.endStopCode, '13367');
  assert.equal(trip.endHubId, 'hub_qq');
  // Filling in a code the trip never had is verification, not a value change: no exclusions.
  assert.equal(trip.correctedFields, undefined);
  assert.equal(trip.exclude_from_training, undefined);
});

test('correctTrip uses a hub the caller already has, and refuses a code that is not a stop', async () => {
  const { db, doc, writes } = fakeDb({ 'trips/t1': endedTrip() });
  await correctTrip(db, 't1', { end: { code: '13367', hubId: 'hub_given' }, ...why }, deps);
  assert.equal(doc('trips/t1').endHubId, 'hub_given');

  const before = writes.length;
  const result = await correctTrip(db, 't1', { start: { code: '99999' }, ...why }, deps);
  assert.equal(result.status, 'rejected');
  assert.match(result.reason, /99999/);
  assert.equal(writes.length, before);
});

test('a route correction on an ended trip records the original and sets the exclusions', async () => {
  const { db, doc } = fakeDb({ 'trips/t1': endedTrip({ endStopCode: '13367', stop_matched: true }) });
  await correctTrip(db, 't1', { route: '511', reason: 'wrong route', source: 'admin_cli' }, deps);
  const trip = doc('trips/t1');
  assert.equal(trip.route, '511');
  assert.deepEqual(trip.correctedFields, ['route']);
  assert.deepEqual(trip.originalValues, { route: '509' });
  assert.equal(trip.needs_reprocess, true);
  assert.equal(trip.exclude_from_training, true);
  assert.equal(trip.exclude_from_accuracy, true);
  assert.equal(trip.correctedAt, 'SERVER_TIME');
  assert.equal(trip.correctionSource, 'admin_cli');
  assert.equal(trip.correctionReason, 'wrong route');

  // A second correction keeps the first original value.
  await correctTrip(db, 't1', { route: '510', ...why }, deps);
  assert.deepEqual(doc('trips/t1').originalValues, { route: '509' });
  assert.deepEqual(doc('trips/t1').correctedFields, ['route']);
});

test('replacing a stop code an ended trip already had is a correction too', async () => {
  const { db, doc } = fakeDb({ 'trips/t1': endedTrip({ endStopCode: '13131' }) });
  await correctTrip(db, 't1', { end: { code: '13367' }, ...why }, deps);
  const trip = doc('trips/t1');
  assert.deepEqual(trip.correctedFields, ['endStopCode']);
  assert.deepEqual(trip.originalValues, { endStopCode: '13131' });
  assert.equal(trip.needs_reprocess, true);
});

test('a route typo fixed on a running trip records routeTypoFrom and no exclusions', async () => {
  const { db, doc } = fakeDb({ 'trips/t1': endedTrip({ endTime: null, endStopName: null, route: '51' }) });
  await correctTrip(db, 't1', { route: '510', typo: true, ...why }, deps);
  const trip = doc('trips/t1');
  assert.equal(trip.route, '510');
  assert.equal(trip.routeTypoFrom, '51');
  assert.equal(trip.correctedFields, undefined);
  assert.equal(trip.needs_reprocess, undefined);
});

test('stop_matched is recomputed with the stop check, both ways', async () => {
  // Unmatched -> matched: the end stop now resolves by its code.
  const up = fakeDb({ 'trips/t1': endedTrip() });
  await correctTrip(up.db, 't1', { end: { code: '13367' }, ...why }, deps);
  assert.equal(up.doc('trips/t1').stop_matched, true);

  // Matched -> unmatched: the boarding stop is moved to a code the library has, while the typed
  // end stop has no code and no library spelling.
  const down = fakeDb({ 'trips/t2': endedTrip({ endStopName: 'Somewhere odd', stop_matched: true, startStopCode: '13131' }) });
  await correctTrip(down.db, 't2', { start: { code: '13367' }, ...why }, deps);
  assert.equal(down.doc('trips/t2').stop_matched, false);

  // A lookup error never writes a guess.
  const failing = fakeDb({ 'trips/t3': endedTrip() });
  const errCheck = async (code) => (code === '13367' ? { status: 'found', stop: LIBRARY[13367] } : { status: 'error', stop: null });
  await correctTrip(failing.db, 't3', { end: { code: '13367' }, ...why }, { ...deps, check: errCheck });
  assert.equal(failing.doc('trips/t3').stop_matched, false);
  assert.equal(failing.doc('trips/t3').endStopCode, '13367');

  // A running trip's stop_matched is its boarding stop's match.
  const running = fakeDb({ 'trips/t4': { userId: 'u1', route: '509', agency: 'TTC', startStopName: 'qq dan leslie', endTime: null, stop_matched: false } });
  await correctTrip(running.db, 't4', { start: { code: '13367' }, ...why }, deps);
  assert.equal(running.doc('trips/t4').stop_matched, true);
  assert.equal(running.doc('trips/t4').startStopName, 'qq dan leslie');
});

test('an agency correction records the original and looks stops up in the new agency', async () => {
  const { db } = fakeDb({ 'trips/t1': endedTrip({ agency: 'MFTA' }) });
  const agencies = [];
  const spy = async (code, name, agency) => { agencies.push(agency); return check(code, name); };
  const code = Object.keys(LIBRARY)[0];
  const result = await correctTrip(db, 't1', { agency: 'NFTA Metro', start: { code }, ...why }, { ...deps, check: spy });
  assert.equal(result.status, 'updated');
  assert.equal(result.changes.agency, 'NFTA Metro');
  assert.equal(result.changes.originalValues.agency, 'MFTA');
  assert.equal(result.changes.exclude_from_training, true);
  assert.ok(agencies.length > 0 && agencies.every(agency => agency === 'NFTA Metro'));
});

test('a boarding stop the rider cannot place is marked once, and linking one later removes the mark', async () => {
  const marked = await correctTrip(fakeDb({ 'trips/t1': endedTrip() }).db, 't1', { startUnknown: true, ...why }, deps);
  assert.deepEqual(marked.changes, { startStopUnknown: true });
  const again = await correctTrip(fakeDb({ 'trips/t1': endedTrip({ startStopUnknown: true }) }).db, 't1', { startUnknown: true, ...why }, deps);
  assert.equal(again.status, 'unchanged');
  const code = Object.keys(LIBRARY)[0];
  const linked = await correctTrip(fakeDb({ 'trips/t1': endedTrip({ startStopUnknown: true, startStopCode: null }) }).db, 't1', { start: { code }, ...why }, deps);
  assert.ok('startStopUnknown' in linked.changes && linked.changes.startStopUnknown === undefined);
  const both = await correctTrip(fakeDb({ 'trips/t1': endedTrip() }).db, 't1', { startUnknown: true, start: { code }, ...why }, deps);
  assert.equal(both.status, 'rejected');
});

test('an unknown exit clears the saved end, keeps the ride and its times, and writes once', async () => {
  const startTime = new Date('2026-11-28T14:50:00Z');
  const before = endedTrip({
    startTime, duration: 10, stop_matched: true, endStopName: 'Wrong Stop', endStopCode: '13367',
    endHubId: 'hub_qq', exitLocation: { lat: 1, lng: 2 },
  });
  const { db, writes, doc } = fakeDb({ 'trips/t1': before });
  assert.equal((await correctTrip(db, 't1', { endUnknown: true, ...why }, deps)).status, 'updated');
  const trip = doc('trips/t1');
  assert.equal(trip.endStopUnknown, true);
  for (const field of ['endStopName', 'endStopCode', 'endHubId', 'exitLocation']) {
    assert.equal(trip[field], null, field);
    assert.deepEqual(trip.originalValues[field], before[field], field);
  }
  assert.equal('endStop' in trip.originalValues, false, 'nothing recorded for an empty field');
  assert.deepEqual(trip.correctedFields, ['endStopName', 'endStopCode', 'endHubId', 'exitLocation']);
  assert.equal(trip.stop_matched, false);
  assert.ok(trip.needs_reprocess && trip.exclude_from_training && trip.exclude_from_accuracy);
  assert.equal(trip.incomplete, undefined);
  for (const field of ['startTime', 'endTime', 'duration', 'startStopName', 'startStopCode']) {
    assert.deepEqual(trip[field], before[field], field);
  }
  const count = writes.length;
  assert.equal((await correctTrip(db, 't1', { endUnknown: true, ...why }, deps)).status, 'unchanged');
  assert.equal(writes.length, count);

  assert.equal((await correctTrip(db, 't1', { end: { code: '13131' }, ...why }, deps)).status, 'updated');
  assert.equal(doc('trips/t1').endStopUnknown, undefined);
  assert.equal(doc('trips/t1').endStopCode, '13131');
  assert.equal(doc('trips/t1').originalValues.endStopName, 'Wrong Stop');
  assert.equal(doc('trips/t1').exclude_from_training, true);
});

test('an unknown exit is refused with an end stop or on a running trip, and needs no flags with no saved end', async () => {
  const opts = { endUnknown: true, ...why };
  const both = fakeDb({ 'trips/t1': endedTrip() });
  assert.equal((await correctTrip(both.db, 't1', { ...opts, end: { code: '13367' } }, deps)).status, 'rejected');
  const running = fakeDb({ 'trips/t1': endedTrip({ endTime: null }) });
  assert.equal((await correctTrip(running.db, 't1', opts, deps)).status, 'rejected');
  assert.equal(both.writes.length + running.writes.length, 0);
  const blank = fakeDb({ 'trips/t1': endedTrip({ endStopName: null }) });
  assert.deepEqual((await correctTrip(blank.db, 't1', opts, deps)).changes, { endStopUnknown: true });
});

test('correct-trip CLI: --end-unknown is a correction on its own', async () => {
  const { db, writes } = fakeDb({ 'trips/t1': endedTrip() });
  const lines = [];
  const args = cli.parseArgs(['t1', '--end-unknown', '--reason', 'r', '--dry-run']);
  assert.equal((await cli.run(args, { db, deps, correctTrip, log: l => lines.push(l) })).status, 'dry_run');
  assert.equal(writes.length, 0);
  assert.match(lines.join('\n'), /endStopName: "Queens Quay \/ Dan Leslie" -> null/);
  assert.match(lines.join('\n'), /endStopUnknown: \(removed\) -> true/);
});

test('correctTrip is idempotent: the same correction twice writes once', async () => {
  const { db, writes } = fakeDb({ 'trips/t1': endedTrip(), 'publicProfileCache/u1': { dirty: false } });
  const opts = { end: { code: '13367' }, route: '511', clearNeedsReview: true, ...why };
  assert.equal((await correctTrip(db, 't1', opts, deps)).status, 'updated');
  const count = writes.length;
  const again = await correctTrip(db, 't1', opts, deps);
  assert.equal(again.status, 'unchanged');
  assert.equal(writes.length, count);
});

test('correctTrip marks the rider public profile copy as changed, and never creates one', async () => {
  const withCopy = fakeDb({ 'trips/t1': endedTrip(), 'publicProfileCache/u1': { dirty: false, computedAt: 500 } });
  await correctTrip(withCopy.db, 't1', { end: { code: '13367' }, ...why }, deps);
  assert.equal(withCopy.doc('publicProfileCache/u1').dirty, true);
  assert.equal(withCopy.doc('publicProfileCache/u1').dirtyAt, 1000);

  const without = fakeDb({ 'trips/t1': endedTrip() });
  await correctTrip(without.db, 't1', { end: { code: '13367' }, ...why }, deps);
  assert.equal(without.doc('publicProfileCache/u1'), undefined);
});

test('correctTrip clears needs_review and question flags only when asked', async () => {
  const { db, doc } = fakeDb({ 'trips/t1': endedTrip({ needs_review: true, stopTypoQuestion: true, incomplete: true }) });
  await correctTrip(db, 't1', { clearNeedsReview: true, clearFlags: ['stopTypoQuestion', 'incomplete'], ...why }, deps);
  const trip = doc('trips/t1');
  assert.equal(trip.needs_review, undefined);
  assert.equal(trip.stopTypoQuestion, undefined);
  assert.equal(trip.incomplete, true, 'only question flags can be cleared');
});

test('correctTrip refuses without a reason or source, and leaves other riders\' trips alone', async () => {
  const { db, writes } = fakeDb({ 'trips/t1': endedTrip() });
  assert.equal((await correctTrip(db, 't1', { route: '511', source: 'x' }, deps)).status, 'rejected');
  assert.equal((await correctTrip(db, 't1', { route: '511', reason: 'x' }, deps)).status, 'rejected');
  assert.equal((await correctTrip(db, 't1', { route: '511', userId: 'other', ...why }, deps)).status, 'wrong_user');
  assert.equal((await correctTrip(db, 'missing', { route: '511', ...why }, deps)).status, 'not_found');
  assert.equal(writes.length, 0);
});

test('stopLinkFor finds the library code for a station picked without one', async () => {
  assert.deepEqual(await stopLinkFor({ stopCode: '13367', stopName: 'x', hubId: 'h' }, {}, check), { code: '13367', hubId: 'h' });
  assert.deepEqual(await stopLinkFor({ stopCode: '13367', stopName: 'x' }, {}, check), { code: '13367' }, 'hub left to the library lookup');
  assert.deepEqual(await stopLinkFor({ stopCode: '', stopName: 'Union Station' }, { agency: 'TTC' }, check), { code: '10935', hubId: 'hub_union' });
  assert.equal(await stopLinkFor({ stopCode: '', stopName: 'Nowhere' }, {}, check), null);
});

test('correct-trip CLI: dry run prints the diff and writes nothing', async () => {
  const { db, writes } = fakeDb({ 'trips/t1': endedTrip() });
  const lines = [];
  let backedUp = false;
  const args = cli.parseArgs(['t1', '--end-code', '13367', '--reason', 'typo', '--dry-run']);
  const result = await cli.run(args, { db, deps, correctTrip, log: l => lines.push(l), backup: () => { backedUp = true; } });
  assert.equal(result.status, 'dry_run');
  assert.equal(writes.length, 0);
  assert.equal(backedUp, false);
  assert.match(lines.join('\n'), /endStopCode: null -> "13367"/);
  assert.doesNotMatch(lines.join('\n'), /endStopName/);
});

test('correct-trip CLI: backs up the trip before writing, and never takes a name', async () => {
  const { db, doc } = fakeDb({ 'trips/t1': endedTrip({ needs_review: true }) });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'correct-trip-'));
  const args = cli.parseArgs(['t1', '--end-code', '13367', '--route', '511', '--clear-needs-review', '--reason', 'typo']);
  const result = await cli.run(args, {
    db, deps, correctTrip, log: () => {},
    backup: (id, data) => cli.backupTrip(id, data, { dir, now: new Date('2026-11-29T12:00:00Z') }),
  });
  assert.equal(result.status, 'updated');
  const saved = JSON.parse(fs.readFileSync(result.backup, 'utf8'));
  assert.equal(saved.endStopCode, null, 'the backup holds the trip as it was');
  assert.equal(saved.endTime, '2026-11-28T15:00:00.000Z');
  assert.equal(path.basename(result.backup), 't1-2026-11-29T12-00-00-000Z.json');
  assert.equal(doc('trips/t1').endStopCode, '13367');
  assert.equal(doc('trips/t1').endStopName, 'Queens Quay / Dan Leslie');
  assert.equal(doc('trips/t1').needs_review, undefined);
  fs.rmSync(dir, { recursive: true, force: true });

  await assert.rejects(cli.run(cli.parseArgs(['t1', '--end-name', 'X', '--reason', 'r']), { db, deps, correctTrip }), /Unknown arguments/);
  await assert.rejects(cli.run(cli.parseArgs(['t1', '--end-code', '13367']), { db, deps, correctTrip }), /--reason/);
});
