// Every server comparison of two agency names counts "GO" and "GO Transit" as one agency.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

const fake = { db: {}, lastAgency: null, stops: [], stopReads: 0 };
const originalLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === './core' && parent.filename.includes('/db')) {
    return { db: fake.db, FieldValue: { serverTimestamp: () => 'now', arrayUnion: v => v }, Timestamp: {} };
  }
  if (request === './db' && /(handlers-utils|handlers-intelligence|primary-agency-update)\.js$/.test(parent.filename)) {
    return {
      getUserProfile: async () => null,
      getRouteRides: async () => [],
      getLastTripAgency: async () => fake.lastAgency,
      lookupStopCheck: async () => { fake.stopReads += 1; return { status: 'notFound' }; },
      findMatchingStops: async () => fake.stops,
      db: null,
      FieldValue: { serverTimestamp: () => 'now' },
    };
  }
  if (request === './schedule' && parent.filename.endsWith('handlers-intelligence.js')) {
    return { loadStopService: async () => ({}), routeRunning: (_s, route) => (route === '1' ? 'running' : 'not_running') };
  }
  return originalLoad.call(this, request, parent, ...rest);
};

const { PredictionEngineV3 } = require('./lib/predict_v3');
const { TransferEngine } = require('./lib/transfer');
const { agencyKey, cleanTripsForAgency, artifactSupportsAgency } = require('./lib/intelligence-eligibility');
const { suggestRouteCorrection } = require('./lib/route-typo');
const { countRidesAtStop } = require('./lib/stop-typo');
const { HabitEngine } = require('./lib/habit');
const { agencySuffix, resolveTripAgency } = require('./lib/handlers-utils');
const { scheduledRoute } = require('./lib/handlers-intelligence');
const { collapseEquivalentStopCandidates, normalizeRouteForGrading } = require('./lib/utils');
const { recomputeAndUpdatePrimaryAgency } = require('./lib/primary-agency-update');
const { getImportedAgencies } = require('./lib/db/trips');

for (const [name, engine] of [['predict', PredictionEngineV3], ['transfer', TransferEngine]]) {
  test(`${name}: two names match; a missing agency matches nothing`, () => {
    assert.equal(engine._sameAgency('GO', 'GO Transit'), true);
    assert.equal(engine._sameAgency(null, null), false);
    assert.equal(engine._sameAgency(undefined, 'GO'), false);
    assert.equal(engine._sameAgency('', ''), true);
  });
}

test('predict: recency counts later rides under either name', () => {
  const trips = [{ agency: 'GO', startTime: 1 }, { agency: 'GO Transit', startTime: 2 }, { startTime: 3 }];
  const after = PredictionEngineV3._computeRidesAfter(trips);
  assert.deepEqual(trips.map(t => after.get(t)), [1, 0, 0]);
});

test('eligibility: two names are one agency; a missing agency is none', () => {
  const trip = { agency: 'GO', route: 'LW', startStopName: 'A', endStopName: 'B', verified: true };
  assert.equal(cleanTripsForAgency([trip], 'GO Transit').length, 1);
  assert.equal(artifactSupportsAgency({ feature_schema_version: 2, agencies: ['GO Transit'] }, 'GO'), true);
  assert.equal(agencyKey('  '), null);
  assert.equal(agencyKey(undefined), null);
  assert.deepEqual(cleanTripsForAgency([{ ...trip, agency: '' }], ''), []);
});

test('route typo: history under the other name still counts', () => {
  const history = Array.from({ length: 12 }, () => ({ agency: 'GO', route: '21', startStopName: 'Main', startTime: new Date('2026-01-05T13:00:00Z') }));
  const engine = { _stopMatch: (a, b) => a === b };
  const args = { engine, history, startStopName: 'Main', agency: 'GO Transit', route: '12', now: new Date('2026-01-12T13:00:00Z') };
  assert.equal(suggestRouteCorrection(args)?.route, '21');
  assert.equal(suggestRouteCorrection({ ...args, agency: '' }), null);
});

test('stop typo: rides under either name count; no agency matches only no agency', () => {
  const stop = { stopName: 'Main' };
  const rides = agency => [{ agency, route: '21', startStopName: 'Main' }];
  assert.equal(countRidesAtStop(rides('GO'), stop, { route: '21', agency: 'GO Transit' }), 1);
  assert.equal(countRidesAtStop(rides(undefined), stop, { route: '21', agency: null }), 1);
  assert.equal(countRidesAtStop(rides(undefined), stop, { route: '21', agency: 'GO' }), 0);
});

test('habits: rides under both names make one habit that either name matches', () => {
  const ride = (agency, day) => ({ agency, startStopName: 'Main', endStopName: 'King', route: '21', direction: 'Eastbound', startTime: new Date(`2026-01-0${day}T13:00:00Z`) });
  const habits = HabitEngine.extractHabits([ride('GO', 5), ride('GO Transit', 6), ride('GO', 7)]);
  assert.equal(habits.length, 1);
  assert.equal(habits[0].agency, 'GO');
  const now = new Date('2026-01-08T13:00:00Z');
  assert.ok(HabitEngine.match(habits, 'Main', now, { agency: 'GO Transit' }));
  assert.equal(HabitEngine.match([{ ...habits[0], agency: null }], 'Main', now, { agency: 'GO' }), null);
});

test('replies: no "via" suffix and no agency question between two names', async () => {
  assert.equal(agencySuffix('GO', 'GO Transit'), '');
  assert.equal(agencySuffix(null, 'GO'), '');
  fake.lastAgency = 'GO';
  fake.stopReads = 0;
  const result = await resolveTripAgency('1', 'u', { stopName: 'Main' }, '21', null, 'GO Transit', {}, 'Main', 'Main');
  assert.deepEqual(result, { resolvedAgency: 'GO Transit', handled: false });
  assert.equal(fake.stopReads, 0);
});

test('photo route: candidates under two names are one agency', async () => {
  fake.stops = [{ stopCode: '1' }];
  const candidates = [{ agency: 'GO', route: '1' }, { agency: 'GO Transit', route: '2' }];
  assert.equal(await scheduledRoute('Main', candidates, 0), candidates[0]);
  assert.equal(await scheduledRoute('Main', [{ route: '1' }], 0), null);
});

test('stop records: two names fold into one; no agency stays apart', () => {
  const stop = agency => ({ stopName: 'Main Station', agency });
  assert.equal(collapseEquivalentStopCandidates([stop('GO'), stop('Metrolinx')], { strict: true }).length, 1);
  assert.equal(collapseEquivalentStopCandidates([stop(''), stop(undefined)], { strict: true }).length, 2);
});

test('grading: TTC route branches fold under its full name too', () => {
  assert.equal(normalizeRouteForGrading('510a', 'Toronto Transit Commission'), '510');
  assert.equal(normalizeRouteForGrading('510a', null), '510A');
});

test('primary agency: two names are one tally, saved under the newest stored label', async () => {
  const trips = ['MiWay', 'MiWay', 'GO', 'GO Transit', 'Metrolinx', undefined].map(agency => ({ agency, endStopName: 'x' }));
  let saved;
  const query = { where: () => query, orderBy: () => query, limit: () => query, get: async () => ({ empty: false, forEach: f => trips.forEach(t => f({ data: () => t })) }) };
  const client = { collection: name => (name === 'trips' ? query : { doc: () => ({ get: async () => ({ exists: false }), set: async v => { saved = v; } }) }) };
  await recomputeAndUpdatePrimaryAgency('u', client);
  assert.equal(saved.primaryAgency, 'GO');
});

test('primary agency: the saved label is the one most rides use, not just the newest', async () => {
  const trips = ['Metrolinx', 'GO Transit', 'GO Transit'].map(agency => ({ agency, endStopName: 'x' }));
  let saved;
  const query = { where: () => query, orderBy: () => query, limit: () => query, get: async () => ({ empty: false, forEach: f => trips.forEach(t => f({ data: () => t })) }) };
  const client = { collection: name => (name === 'trips' ? query : { doc: () => ({ get: async () => ({ exists: false }), set: async v => { saved = v; } }) }) };
  await recomputeAndUpdatePrimaryAgency('u', client);
  assert.equal(saved.primaryAgency, 'GO Transit');
});

test('imported agencies: two names are one', async () => {
  const docs = ['MiWay', 'MiWay', 'GO', 'GO Transit', 'Metrolinx', ''].map(agency => ({ data: () => ({ agency }) }));
  const query = { where: () => query, select: () => query, limit: () => query, get: async () => ({ docs }) };
  fake.db.collection = () => query;
  assert.deepEqual(await getImportedAgencies('u'), ['GO', 'MiWay']);
});

test('cross-agency stop lookup: a stop filed under another name of the city agency is found', async () => {
  const { lookupStop } = require('./lib/db/stops');
  const { resetStopsLibraryForTests } = require('./lib/db/stops-cache');
  const doc = { id: 's1', data: () => ({ name: 'Zed Loop', agency: 'Metrolinx', agencies: ['Metrolinx'] }) };
  const query = docs => ({ where: () => query([]), limit: () => query(docs), get: async () => ({ docs, empty: !docs.length }) });
  fake.db.collection = () => ({ ...query([doc]), doc: () => ({ update: async () => {} }) });
  resetStopsLibraryForTests();
  assert.equal((await lookupStop(null, 'Zed Loop', 'GO Transit'))?.id, 's1');
});
