/**
 * Focused tests for handlers disambiguation + MMS timing metadata.
 * Run with: node test_handlers.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function loadHandlers(overrides = {}) {
  const handlersPath = require.resolve('./lib/handlers');
  const handlerPaths = new Set([
    handlersPath,
    require.resolve('./lib/handlers-utils'),
    require.resolve('./lib/handlers-commands'),
    require.resolve('./lib/handlers-trip'),
    require.resolve('./lib/trip-predictions'),
    require.resolve('./lib/trip-start-predictions'),
    require.resolve('./lib/trip-staleness'),
    require.resolve('./lib/stop-suggestion'),
    require.resolve('./lib/primary-agency-update'),
    require.resolve('./lib/handlers-query'),
    require.resolve('./lib/handlers-intelligence'),
    require.resolve('./lib/finalization'),
  ]);
  // Bust the entire handler module graph so mocks take effect
  for (const p of handlerPaths) delete require.cache[p];

  const calls = {
    setPendingState: [],
    sendSmsReply: [],
    createTrip: [],
    batchUpdates: [],
    docUpdates: [],
    docGets: [],
    loggerInfo: [],
    loggerWarn: [],
    loggerError: [],
  };

  const dbModule = {
    getActiveTrip: async () => null,
    setPendingState: async (_phone, state) => { calls.setPendingState.push(state); },
    clearPendingState: async () => {},
    storeVerificationCode: async () => {},
    getVerificationData: async () => null,
    isEmailAllowed: async () => true,
    isEmailAdmin: async () => false,
    isExperimentalIntelligenceEnabled: async () => true,
    getUserByPhone: async () => ({ userId: 'u1', email: 'user@example.com' }),
    getUserProfile: async () => ({ defaultAgency: 'TTC', isAdmin: false }),
    lookupStop: async () => ({
      id: 'stop_1',
      stopCode: '11985',
      stopName: 'Spadina / College',
      lat: 43.1,
      lng: -79.1,
      source: 'verified',
    }),
    findMatchingStops: async () => [],
    getRoutesAtStop: async () => null,
    db: {
      collection: (name) => ({
        add: async () => {},
        doc: () => ({
          update: async (data) => { calls.docUpdates.push(data); },
          set: async () => {},
          get: async () => {
            // detectAnomaly reads the personal graph doc directly (v1.44.0);
            // tests provide it via overrides.networkGraphDoc.
            if (name === 'networkGraph' && overrides.networkGraphDoc) {
              return { exists: true, data: () => overrides.networkGraphDoc };
            }
            calls.docGets.push(true);
            return { exists: false, data: () => ({}) };
          },
          delete: async () => {},
        }),
        where: () => ({
          where: () => ({
            orderBy: () => ({
              limit: () => ({
                get: async () => ({ empty: true, docs: [], forEach: () => {} }),
              }),
            }),
          }),
          orderBy: () => ({
            limit: () => ({
              get: async () => ({ empty: true, docs: [], forEach: () => {} }),
            }),
          }),
          limit: () => ({
            get: async () => ({ empty: true, docs: [], forEach: () => {} }),
          }),
          get: async () => ({ empty: true, docs: [], forEach: () => {} }),
        }),
      }),
      batch: () => ({
        update: (ref, data) => { calls.batchUpdates.push({ type: 'update', ref, data }); },
        delete: (ref) => { calls.batchUpdates.push({ type: 'delete', ref }); },
        commit: async () => {},
      }),
    },
    hasBlockingCorrection: () => false,
    isGeminiRateLimited: async () => false,
    createTrip: async (payload) => {
      calls.createTrip.push(payload);
      return `trip_${calls.createTrip.length}`;
    },
    getRecentCompletedTrips: async () => [],
    getLatestEndedTrip: async () => null,
    getStopsLibrary: async () => [],
    getConversationHistory: async () => [],
    saveConversationTurn: async () => {},
    getLastTripAgency: async () => null,
    getRouteRides: async () => [],
    getImportedAgencies: async () => [],
    getTripCount: async () => 0,
    FieldValue: {
      delete: () => ({ _op: 'delete' }),
      increment: v => ({ _op: 'increment', v }),
      serverTimestamp: () => new Date(),
      arrayUnion: (...vals) => ({ _op: 'arrayUnion', vals }),
    },
    Timestamp: {
      now: () => ({ toDate: () => new Date() }),
      fromDate: (d) => ({ toDate: () => d }),
    },
    ...overrides.dbModule,
  };
  // lookupStopCheck (the read-only agency guess) follows whatever lookupStop the test supplies.
  dbModule.lookupStopCheck = overrides.dbModule?.lookupStopCheck || (async (...args) => {
    const stop = await dbModule.lookupStop(...args);
    return stop ? { status: 'found', stop } : { status: 'notFound', stop: null };
  });

  // Real schedule logic over whatever stop service a test supplies; never the network.
  const schedule = {
    ...require('./lib/schedule'),
    loadStopService: async () => null,
    ...overrides.schedule,
  };

  const twilio = {
    sendSmsReply: async (phone, message, options) => { calls.sendSmsReply.push({ phone, message, options }); },
    ...overrides.twilio,
  };

  const utils = {
    getStopDisplay: (code, name, fallback) => code || name || fallback || 'Unknown',
    getRouteDisplay: (route, direction) => direction ? `${route} ${direction}` : `${route}`,
    getStopCandidateDirection: (candidate) => {
      if (candidate?.direction) return candidate.direction;
      const match = String(candidate?.stopName || '').match(/\b(northbound|southbound|eastbound|westbound)\b/i);
      return match ? `${match[1][0].toUpperCase()}${match[1].slice(1).toLowerCase()}` : null;
    },
    collapseEquivalentStopCandidates: (candidates, options = {}) => {
      const seen = new Set();
      return candidates.filter((candidate) => {
        const name = String(candidate?.stopName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const direction = candidate?.direction || '';
        // Strict (pre-route) collapsing never merges records that carry different stop codes.
        const code = options.strict ? (candidate?.stopCode || '') : '';
        const key = `${name}|${direction.toLowerCase()}|${code}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
    normalizeDirection: (v) => {
      if (!v) return null;
      const s = v.toString().toLowerCase();
      if (s.startsWith('north')) return 'Northbound';
      if (s.startsWith('south')) return 'Southbound';
      if (s.startsWith('east')) return 'Eastbound';
      if (s.startsWith('west')) return 'Westbound';
      return v;
    },
    normalizeRoute: (r) => (r == null ? r : r.toString().trim()),
    isValidRoute: () => true,
    stopNameKey: require('./lib/utils').stopNameKey,
    generateVerificationCode: () => '123456',
    determineReliability: () => 'approximate',
    normalizeAgency: (a) => a,
    ...overrides.utils,
  };

  const gemini = {
    aggregateTripStats: () => ({}),
    parseStopSignImage: async () => ({ routes: [{ route: '510', agency: 'TTC' }], stopCode: '11985' }),
    ...overrides.gemini,
  };

  const claude = {
    answerQueryWithClaude: async () => 'ok',
    loadAskStopResolver: async () => null,
    lookupAgencyTimezone: async () => 'America/Toronto',
    ...overrides.claude,
  };

  const parsing = {
    ...require('./lib/parsing'),
    parseStopInput: (input) => (/^\d+$/.test(String(input))
      ? { stopCode: String(input), stopName: null }
      : { stopCode: null, stopName: String(input) }),
    ...overrides.parsing,
  };

  const firebaseAdmin = {
    firestore: {
      FieldValue: {
        delete: () => ({ _op: 'delete' }),
        increment: v => ({ _op: 'increment', v }),
        serverTimestamp: () => new Date(),
        arrayUnion: (...vals) => ({ _op: 'arrayUnion', vals }),
      },
      Timestamp: {
        now: () => ({ toDate: () => new Date() }),
      },
    },
  };

  const predict = {
    PredictionEngine: {
      stopsLibrary: [],
      networkGraph: null,
      guess: () => null,
      guessEndStop: () => null,
      guessTopEndStops: () => [],
      getEndStopConstraint: () => ({ source: 'none', legalStops: null }),
      _stopMatch: () => false,
    },
    ...overrides.predict,
  };

  const transfer = {
    TransferEngine: {
      score: () => 0,
      CONFIDENCE_THRESHOLD: 0.5,
      ...(overrides.transfer?.TransferEngine || {}),
    },
  };
  const network = {
    NetworkEngine: {
      load: async () => null,
      observe: async () => {},
      filterCandidates: () => null,
      getEdgeMedianDuration: () => null,
      getMedianDuration: () => null,
      getConnectionsAtStop: async () => ({}),
      getConnectionLabels: async () => ({}),
      key: (s) => s.toString().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, ''),
      docId: (userId, agency, route) => [userId, agency, route].join('_'),
      ...(overrides.network?.NetworkEngine || {}),
    },
  };
  const predictV4 = {
    PredictionEngineV4: {
      guessTopEndStops: () => [],
      ...(overrides.predictV4?.PredictionEngineV4 || {}),
    },
  };
  const predictV5 = {
    PredictionEngineV5: {
      guessTopEndStops: async () => [],
      ...(overrides.predictV5?.PredictionEngineV5 || {}),
    },
  };
  const constants = { AGENCY_CITY: { TTC: 'Toronto' }, ...overrides.constants };

  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => 'image/jpeg' },
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  });

  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (parent && handlerPaths.has(parent.id)) {
      if (request === './db') return dbModule;
      if (request === './twilio') return twilio;
      if (request === './schedule') return schedule;
      if (request === './utils') return utils;
      if (request === './gemini') return gemini;
      if (request === './claude') return claude;
      if (request === './parsing') return parsing;
      if (request === './predict.js') return predict;
      if (request === './transfer.js') return transfer;
      if (request === './network.js') return network;
      if (request === './predict_v4.js') return predictV4;
      if (request === './predict_v5.js') return predictV5;
      if (request === './constants') return constants;
      if (request === './habit' && overrides.habit) return overrides.habit;
      if (request === './intelligence-eligibility' && overrides.eligibility) return overrides.eligibility;
      if (request === 'firebase-admin') return firebaseAdmin;
      if (request === './logger') {
        return {
          warn: (message, data) => { calls.loggerWarn.push({ message, data }); },
          info: (message, data) => { calls.loggerInfo.push({ message, data }); },
          error: (message, data) => { calls.loggerError.push({ message, data }); },
        };
      }
    }
    return originalLoad(request, parent, isMain);
  };

  let handlers;
  try {
    handlers = require('./lib/handlers');
  } finally {
    Module._load = originalLoad;
  }

  const restore = () => {
    global.fetch = originalFetch;
  };

  return { handlers, calls, restore };
}

test('handleTripLog: refuses to start without a boarding stop', async () => {
  const { handlers, calls, restore } = loadHandlers();

  try {
    await handlers.handleTripLog('+14165550000', { userId: 'u0' }, '', '506', 'Westbound', 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.createTrip.length, 0);
  assert.match(calls.sendSmsReply[0]?.message || '', /boarding stop/i);
});

test('handleTripLog: ambiguous stop starts and offers the existing stop choice flow', async () => {
  const startTime = 1778770440000;
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      findMatchingStops: async () => [
        { id: 's1', stopCode: '2069', stopName: 'Grove / Juniper', routes: ['29'], direction: 'Northbound' },
        { id: 's2', stopCode: '2070', stopName: 'Grove / Juniper', routes: ['29'], direction: 'Southbound' },
      ],
    },
  });

  try {
    await handlers.handleTripLog(
      '+14165550001',
      { userId: 'u1' },
      'Grove / Juniper',
      '29',
      null,
      'TTC',
      { startTime }
    );
  } finally {
    restore();
  }

  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].startTime, startTime);
  assert.equal(calls.setPendingState.length, 1);
  assert.equal(calls.setPendingState[0].type, 'confirm_stop');
  assert.deepEqual(calls.setPendingState[0].stopCandidates, [
    { stopCode: '2069', stopName: 'Grove / Juniper' },
    { stopCode: '2070', stopName: 'Grove / Juniper' },
  ]);
  const msg = calls.sendSmsReply[0]?.message || '';
  assert.match(msg, /matches more than one stop/i);
  assert.match(msg, /Reply with a number/);
});

test('handleTripLog: 2 Keele with a bare "Keele" twin of Keele Station starts with no stop prompt (#425)', async () => {
  const { collapseEquivalentStopCandidates } = require('./lib/utils');
  const { handlers, calls, restore } = loadHandlers({
    utils: { collapseEquivalentStopCandidates },
    dbModule: {
      findMatchingStops: async () => [
        { id: 'OlbaolLebuwXJsem7s4b', agency: 'TTC', stopCode: '14704', stopName: 'Keele Station', aliases: ['Keele'], lat: 43.65565, lng: -79.459571, routes: [], direction: null },
        { id: 'xzxzELCL2BkMpcbzIQZY', agency: 'TTC', stopCode: '', stopName: 'Keele', aliases: [], routes: [], direction: null },
      ],
      getRoutesAtStop: async (code) => (code === '14704' ? ['2'] : null),
      lookupStop: async () => ({ id: 'OlbaolLebuwXJsem7s4b', stopCode: '14704', stopName: 'Keele Station', source: 'verified' }),
    },
  });

  try {
    await handlers.handleTripLog('+14165550031', { userId: 'u31' }, 'Keele', '2', 'Eastbound', 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.setPendingState.length, 0);
  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].startStopCode, '14704');
  assert.doesNotMatch(calls.sendSmsReply[0]?.message || '', /matches more than one stop/i);
});

test('handleTripLog: same-name stations far apart still ask which one', async () => {
  const { collapseEquivalentStopCandidates } = require('./lib/utils');
  const { handlers, calls, restore } = loadHandlers({
    utils: { collapseEquivalentStopCandidates },
    dbModule: {
      findMatchingStops: async () => [
        { id: 'a', agency: 'TTC', stopName: 'Main St Station', lat: 43.6889, lng: -79.3015, routes: [], direction: null },
        { id: 'b', agency: 'TTC', stopName: 'Main St Station', lat: 43.7600, lng: -79.4100, routes: [], direction: null },
      ],
      lookupStop: async () => null,
    },
  });

  try {
    await handlers.handleTripLog('+14165550032', { userId: 'u32' }, 'Main St Station', '2', null, 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.setPendingState.length, 1);
  assert.equal(calls.setPendingState[0].type, 'confirm_stop');
  assert.match(calls.sendSmsReply[0]?.message || '', /matches more than one stop/i);
});

test('handleTripLog: 506 College Westbound auto-resolves to one surface stop', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      findMatchingStops: async () => [
        { id: 'station', stopCode: null, stopName: 'College Station', routes: ['1', '506'], direction: null },
        { id: 's760', stopCode: '760', stopName: 'College Station', routes: ['506'], direction: 'Westbound' },
        { id: 's761', stopCode: '761', stopName: 'College Station', routes: ['506'], direction: 'Eastbound' },
      ],
      lookupStop: async (_code, stopName, _agency, route, direction) => {
        if (stopName === 'College' && route === '506' && direction === 'Westbound') {
          return { id: 's760', stopCode: '760', stopName: 'College Station', source: 'verified' };
        }
        return null;
      },
    },
  });

  try {
    await handlers.handleTripLog('+14165550011', { userId: 'u11' }, 'College', '506', 'Westbound', 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.setPendingState.length, 0);
  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].startStopCode, '760');
  assert.equal(calls.createTrip[0].startStopName, 'College Station');
});

test('handleTripLog: "512 St Clair West" keeps the full name when it is a known stop (#512)', async () => {
  const lookups = [];
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      findMatchingStops: async () => [],
      lookupStop: async (_code, stopName, _agency, _route, direction) => {
        lookups.push({ stopName, direction });
        if (stopName === 'St Clair West') {
          return { id: 'scw', stopCode: null, stopName: 'St Clair West Station', source: 'verified' };
        }
        if (stopName === 'St Clair') {
          return { id: 'sc', stopCode: null, stopName: 'St Clair Station', source: 'verified' };
        }
        return null;
      },
    },
  });
  try {
    await handlers.handleTripLog('+14165550512', { userId: 'u512' }, 'St Clair', '512', 'Westbound', 'TTC',
      { nameWithDirection: 'St Clair West' });
  } finally {
    restore();
  }
  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].startStopName, 'St Clair West Station');
  assert.equal(calls.createTrip[0].direction ?? null, null);
});

test('handleTripLog: a trailing direction stays a direction when the full text is no stop (#512)', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      findMatchingStops: async () => [],
      lookupStop: async (_code, stopName) => (stopName === 'College'
        ? { id: 'c', stopCode: null, stopName: 'College Station', source: 'verified' } : null),
    },
  });
  try {
    await handlers.handleTripLog('+14165550513', { userId: 'u513' }, 'College', '506', 'Westbound', 'TTC',
      { nameWithDirection: 'College West' });
  } finally {
    restore();
  }
  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].startStopName, 'College Station');
  assert.equal(calls.createTrip[0].direction, 'Westbound');
});

test('handleTripLog: 506 College with no direction leaves the stop unverified', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      findMatchingStops: async () => [
        { id: 's760', stopCode: '760', stopName: 'College Station', routes: ['506'], direction: 'Westbound' },
        { id: 's761', stopCode: '761', stopName: 'College Station', routes: ['506'], direction: 'Eastbound' },
      ],
      lookupStop: async () => null,
    },
  });

  try {
    await handlers.handleTripLog('+14165550012', { userId: 'u12' }, 'College', '506', null, 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.setPendingState.length, 1);
  const msg = calls.sendSmsReply[0]?.message || '';
  assert.match(msg, /matches more than one stop/i);
});

test('handleTripLog: identical names with no direction data offer the stop choice flow', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      findMatchingStops: async () => [
        { id: 'sA', stopCode: '8121', stopName: 'Spadina / Dundas', routes: [], direction: null },
        { id: 'sB', stopCode: '7349', stopName: 'Spadina / Dundas', routes: [], direction: null },
        { id: 'sC', stopCode: '2190', stopName: 'Spadina / Dundas', routes: [], direction: null },
      ],
      lookupStop: async () => null,
    },
  });

  try {
    await handlers.handleTripLog('+14165550013', { userId: 'u13' }, 'Aspen/Rowan', '510', 'Northbound', 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.setPendingState.length, 1, 'should offer the existing stop choice flow');
  assert.equal(calls.createTrip.length, 1, 'trip should still start');
  assert.equal(calls.createTrip[0].startStopName, 'Aspen/Rowan');
  const msg = calls.sendSmsReply[0]?.message || '';
  assert.match(msg, /matches more than one stop/i);
});

test('handleTripLog: 506 Grove / Hazel Eastbound uses stopRoutes before prompting', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      findMatchingStops: async () => [
        { id: 's2033', stopCode: '2033', stopName: 'Grove / Hazel', routes: ['29'], direction: null },
        { id: 's827', stopCode: '827', stopName: 'Grove / Hazel', routes: [], direction: 'Westbound' },
        { id: 's826', stopCode: '826', stopName: 'Grove / Hazel', routes: [], direction: 'Eastbound' },
        { id: 's2034', stopCode: '2034', stopName: 'Grove / Hazel', routes: [], direction: null },
      ],
      getRoutesAtStop: async (code) => ({
        827: ['506'],
        826: ['506'],
        2034: ['29'],
      }[code] || []),
      lookupStop: async (_code, stopName, _agency, route, direction) => {
        if (stopName === 'Grove / Hazel' && route === '506' && direction === 'Eastbound') {
          return { id: 's826', stopCode: '826', stopName: 'Grove / Hazel', source: 'verified' };
        }
        return null;
      },
    },
  });

  try {
    await handlers.handleTripLog('+14165550014', { userId: 'u14' }, 'Grove / Hazel', '506', 'Eastbound', 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.setPendingState.length, 0);
  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].startStopCode, '826');
  assert.equal(calls.createTrip[0].startStopName, 'Grove / Hazel');
});

test('handleTripLog: Line 1 College auto-resolves to subway station', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      findMatchingStops: async () => [
        { id: 'line1_college', stopCode: '9001', stopName: 'College', routes: ['1'] },
        { id: 'surface_west', stopCode: '760', stopName: 'College Station', routes: ['506'], direction: 'Westbound' },
        { id: 'surface_east', stopCode: '761', stopName: 'College Station', routes: ['506'], direction: 'Eastbound' },
      ],
      lookupStop: async (_code, stopName, _agency, route, direction) => {
        if (stopName === 'College' && route === '1' && direction === 'Northbound') {
          return { id: 'line1_college', stopCode: '9001', stopName: 'College', source: 'verified' };
        }
        return null;
      },
    },
  });

  try {
    await handlers.handleTripLog('+14165550013', { userId: 'u13' }, 'College', '1', 'Northbound', 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.setPendingState.length, 0);
  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].startStopCode, '9001');
  assert.equal(calls.createTrip[0].startStopName, 'College');
});

const ROUTE_510_STOPS = ['Spadina Station', 'Bathurst', 'Dufferin', 'Strachan'].map(stopName => ({ stopName, aliases: [] }));

test('handleTripLog: a firing habit changes only the reply; V3/V4/V5 end-stop guesses still run and are stored (ML_ENDSTOP_LIVE on)', async () => {
  let matchArgs = null;
  const v3End = { stop: 'Bathurst', confidence: 55 };
  const { handlers, calls, restore } = loadHandlers({
    dbModule: { isEmailAdmin: async () => true, getRouteStops: async () => ROUTE_510_STOPS },
    habit: {
      HabitEngine: {
        VERSION: '2.0.0',
        load: async () => [{ schema: 2 }],
        match: (habits, stop, now, filters) => {
          matchArgs = { stop, filters };
          return { stop, route: '510', direction: 'Westbound', endStop: 'Spadina Station', confidence: 0.8, count: 4 };
        },
        rebuild: async () => [],
      },
    },
    eligibility: {
      getEligibility: () => ({ endStopEligible: true, cleanTripCount: 50 }),
      artifactSupportsAgency: () => true,
    },
    predict: {
      PredictionEngine: {
        stopsLibrary: [], networkGraph: null,
        guess: () => { throw new Error('route guesses are no longer made'); },
        guessEndStop: () => v3End,
        guessTopEndStops: () => [v3End, { stop: 'Dufferin', confidence: 20 }],
        getEndStopConstraint: () => ({ source: 'network', legalStops: null }),
        _stopMatch: () => false,
      },
    },
    constants: { ML_ENDSTOP_LIVE: true },
    predictV4: { PredictionEngineV4: {
      guessTopEndStops: () => [{ stop: 'Bathurst', confidence: 55 }],
    } },
    predictV5: { PredictionEngineV5: {
      guessTopEndStops: async () => [{ stop: 'Strachan', confidence: 50 }],
    } },
  });

  try {
    await handlers.handleTripLog('+14165550031', { userId: 'u31' }, '11985', '510', 'Westbound', 'TTC');
  } finally {
    restore();
  }

  assert.equal(matchArgs.filters.agency, 'TTC');
  assert.equal(calls.createTrip.length, 1);
  const trip = calls.createTrip[0];
  assert.equal(trip.habitPrediction.endStop, 'Spadina Station');
  assert.equal(trip.habitPrediction.version, 'habit_v2');
  // V3's own predictions stay separate from the habit.
  assert.deepEqual(trip.endStopPrediction, v3End);
  assert.equal(trip.endStopPredictions.length, 2);
  assert.equal(trip.endStopPredictions[0].stop, 'Bathurst');
  assert.equal(trip.endStopPredictionV4.stop, 'Bathurst');
  assert.equal(trip.endStopPredictionV5.stop, 'Strachan');
  // Route guesses are not made or stored at all (the route arrives in the text).
  for (const key of ['prediction', 'predictionV4', 'predictionV5']) assert.ok(!(key in trip), key);
  // The habit stop leads the normal list, then V3's top guess (max 2 choices).
  const reply = calls.sendSmsReply[0]?.message || '';
  assert.match(reply, /Where to\?\n1\. Spadina Station\n2\. Bathurst\n\nEND 1, or END 2 to end\./);
  assert.match(reply, /END \[stop\] to finish/);
  assert.doesNotMatch(reply, /Usual trip|Dufferin/);
});

// 127 Southbound from Old Weston Rd at St Clair Ave West (#515): the rider's history also holds a
// 510 stop. The 127 has no topology line, so only the route's own stops may be offered.
async function startOn127({ routeStops, top, habitEndStop = null }) {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: { isEmailAdmin: async () => true, getRouteStops: routeStops },
    habit: {
      HabitEngine: {
        VERSION: '2.0.0',
        load: async () => [{ schema: 2 }],
        match: (habits, stop) => (habitEndStop
          ? { stop, route: '127', direction: 'Southbound', endStop: habitEndStop, confidence: 0.8, count: 4 } : null),
        rebuild: async () => [],
      },
    },
    eligibility: {
      getEligibility: () => ({ endStopEligible: true, cleanTripCount: 50 }),
      artifactSupportsAgency: () => true,
    },
    predict: {
      PredictionEngine: {
        stopsLibrary: [], networkGraph: null,
        guessEndStop: () => top[0] || null,
        guessTopEndStops: () => top,
        getEndStopConstraint: () => ({ source: 'none', legalStops: null }),
        _stopMatch: () => false,
      },
    },
  });
  try {
    await handlers.handleTripLog('+14165550127', { userId: 'u127' }, '4508', '127', 'Southbound', 'TTC');
  } finally {
    restore();
  }
  return { reply: calls.sendSmsReply[0]?.message || '', trip: calls.createTrip[0] };
}

const ROUTE_127_STOPS = ['Spadina Station', 'Old Weston Rd at St Clair Ave West'].map(stopName => ({ stopName, aliases: [] }));

test('handleTripLog: a 127 start never offers a 510 stop as a numbered choice (#515)', async () => {
  const { reply, trip } = await startOn127({
    routeStops: async () => ROUTE_127_STOPS,
    top: [{ stop: 'Spadina Ave at Nassau St', confidence: 80 }, { stop: 'Spadina Station', confidence: 60 }],
  });
  assert.doesNotMatch(reply, /Nassau/);
  assert.match(reply, /Heading to Spadina Station\? END 1 to end\./);
  assert.deepEqual(trip.endStopPredictions.map(p => p.stop), ['Spadina Station']);
});

test('handleTripLog: choices are dropped when the route\'s stops cannot be read (#515)', async () => {
  for (const routeStops of [async () => [], async () => { throw new Error('read failed'); }]) {
    const { reply, trip } = await startOn127({
      routeStops,
      top: [{ stop: 'Spadina Station', confidence: 80 }],
      habitEndStop: 'Spadina Station',
    });
    assert.doesNotMatch(reply, /Spadina Station|Where to|Heading to/);
    assert.match(reply, /END \[stop\] to finish/);
    assert.equal(trip.endStopPredictions, null);
    assert.equal(trip.habitPrediction.endStop, null);
  }
});

test('handleTripLog: a habit end stop the route does not serve is not offered (#515)', async () => {
  const { reply } = await startOn127({
    routeStops: async () => ROUTE_127_STOPS,
    top: [{ stop: 'Spadina Station', confidence: 80 }],
    habitEndStop: 'Spadina Ave at Nassau St',
  });
  assert.doesNotMatch(reply, /Nassau/);
  assert.match(reply, /Heading to Spadina Station\? END 1 to end\./);
});

// Line 1 northbound, boarding saved as the street stop at College instead of College Station (#535):
// the real engine can't place it on the line, so Spadina (the other leg) was offered.
test('verifyEndStopChoices: a stop that can\'t be placed on its line gets no choices (#535)', async () => {
  // Loaded fresh, on Line 1's real stop list: the tests above leave copies that hold their stand-ins.
  const paths = ['./lib/db', './lib/predict', './lib/trip-predictions'].map(m => require.resolve(m));
  const { stops } = require('./lib/topology.json').lines['1'];
  paths.forEach(p => delete require.cache[p]);
  require('./lib/db');
  require.cache[paths[0]].exports = {
    ...require.cache[paths[0]].exports,
    getRouteStops: async () => stops.map(stop => ({ stopName: `${stop} Station`, aliases: [stop] })),
  };
  const { PredictionEngine } = require('./lib/predict');
  const { verifyEndStopChoices, requestEngine } = require('./lib/trip-predictions');
  paths.forEach(p => delete require.cache[p]);
  const engine = requestEngine([], null);
  const trip = (startStopName, endStopName) => ({
    route: 'Line 1', direction: 'Northbound', startStopName, endStopName, agency: 'TTC',
    startTime: new Date('2026-12-01T17:00:00Z'), endTime: new Date('2026-12-01T17:20:00Z'),
  });
  const history = [...Array(4).fill(trip('Union', 'Spadina Station')), ...Array(4).fill(trip('College Station', 'Wellesley Station'))];
  const choices = async (startStopName) => {
    const context = { route: 'Line 1', startStopName, direction: 'Northbound', agency: 'TTC', time: new Date('2026-12-23T17:00:00Z') };
    return verifyEndStopChoices({
      predictions: engine.guessTopEndStops(history, context, 3),
      agency: 'TTC', route: 'Line 1',
      constraintSource: engine.getEndStopConstraint(context).source,
    });
  };
  assert.equal(PredictionEngine.getEndStopConstraint({ route: 'Line 1', startStopName: 'College St at Bay St', direction: 'Northbound' }).source, 'none');
  assert.deepEqual(await choices('College St at Bay St'), { predictions: null, habitEndStop: null });
  assert.deepEqual((await choices('College Station')).predictions.map(p => p.stop), ['Wellesley Station']);
});

async function habitStartReply(top) {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: { isEmailAdmin: async () => true, getRouteStops: async () => ROUTE_510_STOPS },
    habit: {
      HabitEngine: {
        VERSION: '2.0.0',
        load: async () => [{ schema: 2 }],
        match: (habits, stop) => ({ stop, route: '510', direction: 'Westbound', endStop: 'Spadina Station', confidence: 0.8, count: 4 }),
        rebuild: async () => [],
      },
    },
    eligibility: {
      getEligibility: () => ({ endStopEligible: true, cleanTripCount: 50 }),
      artifactSupportsAgency: () => true,
    },
    predict: {
      PredictionEngine: {
        stopsLibrary: [], networkGraph: null,
        guessEndStop: () => top[0] || null,
        guessTopEndStops: () => top,
        getEndStopConstraint: () => ({ source: 'network', legalStops: null }),
        _stopMatch: () => false,
      },
    },
  });
  try {
    await handlers.handleTripLog('+14165550034', { userId: 'u34' }, '11985', '510', 'Westbound', 'TTC');
  } finally {
    restore();
  }
  return { reply: calls.sendSmsReply[0]?.message || '', options: calls.sendSmsReply[0]?.options, trip: calls.createTrip[0] };
}

test('handleTripLog: admin start reply asks for one END button per numbered stop shown', async () => {
  const two = await habitStartReply([
    { stop: 'Bathurst', confidence: 90 }, { stop: 'Dufferin', confidence: 80 },
  ]);
  assert.deepEqual(two.options, { endButtons: 2 });
  const one = await habitStartReply([]);
  assert.deepEqual(one.options, { endButtons: 1 });
});

test('handleTripLog: admin habit trip lists the habit stop first, then the top other guess', async () => {
  const { reply } = await habitStartReply([
    { stop: 'Bathurst', confidence: 90 }, { stop: 'Dufferin', confidence: 80 },
  ]);
  assert.match(reply, /Where to\?\n1\. Spadina Station\n2\. Bathurst\n\nEND 1, or END 2 to end\./);
  assert.doesNotMatch(reply, /Dufferin/);
  assert.doesNotMatch(reply, /Usual trip/);
});

test('handleTripLog: admin habit stop also in the V3 list is shown once', async () => {
  const { reply } = await habitStartReply([
    { stop: 'spadina station', confidence: 95 }, { stop: 'Bathurst', confidence: 90 },
  ]);
  assert.match(reply, /Where to\?\n1\. Spadina Station\n2\. Bathurst\n\nEND 1, or END 2 to end\./);
  assert.equal((reply.match(/spadina station/gi) || []).length, 1);
});

test('handleTripLog: admin habit with no other guesses uses the one-stop prompt', async () => {
  const { reply } = await habitStartReply([]);
  assert.match(reply, /\n\nHeading to Spadina Station\? END 1 to end\.\n\nEND \[stop\] to finish\. FORGOT if forgot to end\./);
});

test('handleTripLog: non-admin on a habit trip gets the unchanged reply, habit still stored', async () => {
  const habitEngine = {
    VERSION: '2.0.0',
    load: async () => [{ schema: 2 }],
    match: (habits, stop) => ({ stop, route: '510', direction: 'Westbound', endStop: 'Spadina Station', confidence: 0.8, count: 4 }),
    rebuild: async () => [],
  };
  const run = async (habit) => {
    const { handlers, calls, restore } = loadHandlers({
      dbModule: { isEmailAdmin: async () => false },
      habit: { HabitEngine: { ...habitEngine, match: habit ? habitEngine.match : () => null } },
    });
    try {
      await handlers.handleTripLog('+14165550033', { userId: 'u33' }, '11985', '510', 'Westbound', 'TTC');
    } finally {
      restore();
    }
    return calls;
  };
  const withHabit = await run(true);
  const without = await run(false);
  assert.equal(withHabit.createTrip[0].habitPrediction.endStop, 'Spadina Station');
  assert.equal(without.createTrip[0].habitPrediction, null);
  const reply = withHabit.sendSmsReply[0].message;
  assert.equal(reply, without.sendSmsReply[0].message);
  assert.equal(withHabit.sendSmsReply[0].options, undefined, 'non-admins never get END buttons');
  assert.doesNotMatch(reply, /Usual trip|Spadina Station/);
  assert.match(reply, /\n\nEND \[stop\] to finish\. FORGOT if forgot to end\.$/);
});

function habitActiveTrip(overrides = {}) {
  return {
    id: 'trip_h', userId: 'u32', route: '510', direction: 'Westbound', agency: 'TTC',
    startStopName: 'King / Spadina', startStopCode: '11985',
    startTime: { toDate: () => new Date(Date.now() - 20 * 60000) },
    prediction: null, predictionV4: null, predictionV5: null,
    habitPrediction: { stop: 'King / Spadina', route: '510', direction: 'Westbound', endStop: 'Spadina Station', confidence: 0.8 },
    endStopPrediction: { stop: 'Bathurst', confidence: 70 },
    endStopPredictionV4: null, endStopPredictionV5: null,
    endStopPredictions: [{ stop: 'Bathurst', confidence: 80 }, { stop: 'Dufferin', confidence: 20 }],
    stop_matched: true,
    ...overrides,
  };
}

async function endWith(input, { admin = true, trip = habitActiveTrip() } = {}) {
  const looked = [];
  const { handlers, restore } = loadHandlers({
    dbModule: {
      isEmailAdmin: async () => admin,
      getActiveTrip: async () => trip,
      lookupStop: async (_code, stopName) => { looked.push(stopName); return null; },
      findMatchingStops: async (name) => { looked.push(name); return []; },
    },
  });
  try {
    await handlers.handleEndTrip('+14165550032', { userId: 'u32' }, input);
  } finally {
    restore();
  }
  return looked;
}

test('handleEndTrip: admin END 1 on a habit trip resolves to the habit end stop, not V3', async () => {
  const looked = await endWith('1');
  assert.ok(looked.includes('Spadina Station'), `looked up: ${looked.join(', ')}`);
  assert.ok(!looked.includes('Bathurst'));
});

test('handleEndTrip: admin END 2 on a habit trip resolves to the second shown stop', async () => {
  const looked = await endWith('2', { trip: habitActiveTrip({
    endStopPredictions: [{ stop: 'Spadina Station', confidence: 95 }, { stop: 'Bathurst', confidence: 80 }, { stop: 'Dufferin', confidence: 78 }],
  }) });
  assert.ok(looked.includes('Bathurst'), `looked up: ${looked.join(', ')}`);
  assert.ok(!looked.includes('Spadina Station'));
});

test('handleEndTrip: admin END 2 on a habit trip matches the start list (habit + 1 other)', async () => {
  const looked = await endWith('2', { trip: habitActiveTrip({
    endStopPredictions: [{ stop: 'Bathurst', confidence: 90 }, { stop: 'Dufferin', confidence: 80 }, { stop: 'Ossington', confidence: 76 }],
  }) });
  assert.ok(looked.includes('Bathurst'), `looked up: ${looked.join(', ')}`);
  assert.ok(!looked.includes('Dufferin'));
});

test('handleEndTrip: admin END 1 on a non-habit trip still uses V3 list', async () => {
  const looked = await endWith('1', { trip: habitActiveTrip({ habitPrediction: null }) });
  assert.ok(looked.includes('Bathurst'), `looked up: ${looked.join(', ')}`);
});

test('handleEndTrip: non-admin END 1 is not resolved from the habit', async () => {
  const looked = await endWith('1', { admin: false });
  assert.ok(!looked.includes('Spadina Station'));
});

async function endTrip(input, { trip, lookupStop, routesAtStop } = {}) {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      isEmailAdmin: async () => true,
      getActiveTrip: async () => trip,
      lookupStop: lookupStop || (async () => null),
      findMatchingStops: async () => [],
      getRoutesAtStop: async () => routesAtStop ?? null,
    },
  });
  try {
    await handlers.handleEndTrip('+14165550032', { userId: 'u32' }, input);
  } finally {
    restore();
  }
  return calls;
}

const line1Trip = () => habitActiveTrip({
  route: '1', direction: 'Southbound', habitPrediction: null, endStopPredictions: [],
});

test('handleEndTrip: bare number with no choices offered asks where they got off and keeps the trip open (#448)', async () => {
  let looked = false;
  const calls = await endTrip('1', {
    trip: line1Trip(),
    lookupStop: async () => { looked = true; return { id: 'bus', stopCode: '1', stopName: 'Some Bus Stop', routes: ['504'] }; },
  });
  assert.equal(looked, false, 'a bare 1 is not looked up as a stop code');
  assert.equal(calls.docUpdates.length, 0, 'trip stays open');
  assert.match(calls.sendSmsReply[0].message, /Where did you get off\?/);
});

test('handleEndTrip: a choice number past the offered list is not read as a stop code (#448)', async () => {
  const calls = await endTrip('3', { trip: habitActiveTrip() }); // two choices shown
  assert.equal(calls.docUpdates.length, 0);
  assert.match(calls.sendSmsReply[0].message, /Where did you get off\?/);
});

test('handleEndTrip: a stop code on another route keeps the trip open (#448)', async () => {
  const calls = await endTrip('14321', {
    trip: line1Trip(),
    lookupStop: async () => ({ id: 'bus', stopCode: '14321', stopName: 'Bay St at King St', routes: ['6', '504'] }),
  });
  assert.equal(calls.docUpdates.length, 0);
  assert.match(calls.sendSmsReply[0].message, /Where did you get off\?/);
});

test('handleEndTrip: a stop code on the other direction keeps the trip open (#448)', async () => {
  const calls = await endTrip('9001', {
    trip: line1Trip(),
    lookupStop: async () => ({ id: 'n', stopCode: '9001', stopName: 'College Station - Northbound Platform', routes: ['1'] }),
  });
  assert.equal(calls.docUpdates.length, 0);
});

test('handleEndTrip: a stop code on the route and direction still ends the trip (#448)', async () => {
  const calls = await endTrip('9002', {
    trip: line1Trip(),
    lookupStop: async () => ({ id: 's', stopCode: '9002', stopName: 'College Station - Southbound Platform', routes: ['1'] }),
  });
  assert.equal(calls.docUpdates.length, 1);
  assert.equal(calls.docUpdates[0].endStopName, 'College Station - Southbound Platform', 'saved name keeps the platform');
  assert.match(calls.sendSmsReply[0].message, /^Ended 1 Southbound at (College Station|9002) \(/);
});

test('handleEndTrip: naming a valid stop still works (#448)', async () => {
  const calls = await endTrip('Union Station', {
    trip: line1Trip(),
    lookupStop: async () => ({ id: 'u', stopCode: '9003', stopName: 'Union Station', routes: ['1'] }),
  });
  assert.equal(calls.docUpdates.length, 1);
  assert.match(calls.sendSmsReply[0].message, /^Ended 1 Southbound at /);
  assert.equal(calls.docUpdates[0].endStopName, 'Union Station');
});

test('handleTripLog: direction in a platform name resolves without prompting', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      findMatchingStops: async () => [
        {
          id: 'north_platform',
          stopCode: '9001-N',
          stopName: 'College Station - Northbound Platform',
          routes: ['1'],
          direction: null,
        },
        {
          id: 'station',
          stopCode: '9001',
          stopName: 'College Station',
          routes: ['1'],
          direction: null,
        },
      ],
      lookupStop: async (_code, stopName, _agency, route, direction) => {
        if (stopName === 'College' && route === '1' && direction === 'Northbound') {
          return { id: 'north_platform', stopCode: '9001-N', stopName: 'College Station - Northbound Platform', source: 'verified' };
        }
        return null;
      },
    },
  });

  try {
    await handlers.handleTripLog('+14165550015', { userId: 'u15' }, 'College', '1', 'Northbound', 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.setPendingState.length, 0);
  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].startStopCode, '9001-N');
});

test('handleTripLog: opposite-direction platform is removed when a neutral station remains', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      findMatchingStops: async () => [
        {
          id: 'north_platform',
          stopCode: '13837',
          stopName: 'Yorkdale Station - Northbound Platform',
          routes: ['1'],
        },
        {
          id: 'station',
          stopCode: 'station-yorkdale',
          stopName: 'Yorkdale Station',
          routes: ['1'],
          direction: null,
        },
      ],
      lookupStop: async (_code, stopName, _agency, route, direction) => {
        if (stopName === 'Yorkdale' && route === '1' && direction === 'Southbound') {
          return { id: 'station', stopCode: 'station-yorkdale', stopName: 'Yorkdale Station', source: 'manual' };
        }
        return null;
      },
    },
  });

  try {
    await handlers.handleTripLog('+14165550016', { userId: 'u16' }, 'Yorkdale', '1', 'Southbound', 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.setPendingState.length, 0);
  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].startStopCode, 'station-yorkdale');
  assert.equal(calls.createTrip[0].startStopName, 'Yorkdale Station');
});

test('handleTripLog: punctuation-only stop duplicates do not prompt', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      findMatchingStops: async () => [
        { id: 'spaced', stopCode: '1001', stopName: 'St Clair West Station', routes: ['1'], direction: null },
        { id: 'punctuated', stopCode: '1002', stopName: 'St.Clair West Station', routes: ['1'], direction: null },
      ],
      lookupStop: async (_code, stopName, _agency, route, direction) => {
        if (stopName === 'St Clair West' && route === '1' && direction === 'Southbound') {
          return { id: 'spaced', stopCode: '1001', stopName: 'St Clair West Station', source: 'verified' };
        }
        return null;
      },
    },
  });

  try {
    await handlers.handleTripLog('+14165550016', { userId: 'u16' }, 'St Clair West', '1', 'Southbound', 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.setPendingState.length, 0);
  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].startStopCode, '1001');
});

test('handleTripLog: 506 College Station Westbound auto-resolves to westbound surface stop', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      findMatchingStops: async () => [
        { id: 's760', stopCode: '760', stopName: 'College Station', routes: ['506'], direction: 'Westbound' },
        { id: 's761', stopCode: '761', stopName: 'College Station', routes: ['506'], direction: 'Eastbound' },
      ],
      lookupStop: async (_code, stopName, _agency, route, direction) => {
        if (stopName === 'College Station' && route === '506' && direction === 'Westbound') {
          return { id: 's760', stopCode: '760', stopName: 'College Station', source: 'verified' };
        }
        return null;
      },
    },
  });

  try {
    await handlers.handleTripLog('+14165550014', { userId: 'u14' }, 'College Station', '506', 'Westbound', 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.setPendingState.length, 0);
  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].startStopCode, '760');
  assert.equal(calls.createTrip[0].startStopName, 'College Station');
});

test('handleMmsTrip: missing stop sets mms_stop_needed with receivedAt', async () => {
  const { handlers, calls, restore } = loadHandlers({
    gemini: {
      parseStopSignImage: async () => ({
        routes: [{ route: '510', agency: 'TTC' }, { route: '310', agency: 'TTC' }],
        stopCode: null,
        stopName: null,
      }),
    },
  });

  try {
    await handlers.handleMmsTrip('+14165550002', { userId: 'u2' }, 'https://api.twilio.com/2010-04-01/Accounts/ACtest/Messages/MMtest/Media/MEtest', 1710000000001);
  } finally {
    restore();
  }

  assert.equal(calls.setPendingState.length, 1);
  assert.equal(calls.setPendingState[0].type, 'mms_stop_needed');
  assert.equal(calls.setPendingState[0].receivedAt, 1710000000001);
  assert.match(calls.sendSmsReply[0].message, /what stop are you at/i);
});

test('handleMmsTrip: multi-route prompt names the stop when the photo only gave its code (#464)', async () => {
  const { handlers, calls, restore } = loadHandlers({
    gemini: {
      parseStopSignImage: async () => ({
        routes: [{ route: '511', agency: 'TTC' }, { route: '307', agency: 'TTC' }],
        stopCode: '127',
        stopName: null,
      }),
    },
    dbModule: {
      lookupStopCheck: async (code) => (code === '127'
        ? { status: 'found', stop: { stopCode: '127', stopName: 'Bathurst St at Dundas St West' } }
        : { status: 'notFound', stop: null }),
    },
  });

  try {
    await handlers.handleMmsTrip('+14165550004', { userId: 'u4' }, 'https://api.twilio.com/2010-04-01/Accounts/ACtest/Messages/MMtest/Media/MEtest', 1710000000003);
  } finally {
    restore();
  }

  assert.equal(calls.setPendingState[0].type, 'confirm_mms_route');
  assert.equal(calls.setPendingState[0].stopInput, '127');
  assert.match(calls.sendSmsReply[0].message, /^Multiple routes at Bathurst St \/ Dundas St West:\n\n1\. Route 511/);
});

test('handleMmsTrip: single-route snap-to-start preserves startTime/source metadata', async () => {
  const { handlers, calls, restore } = loadHandlers({
    gemini: {
      parseStopSignImage: async () => ({
        routes: [{ route: '510', agency: 'TTC' }],
        stopCode: '11985',
        stopName: null,
      }),
    },
  });

  try {
    await handlers.handleMmsTrip('+14165550003', { userId: 'u3' }, 'https://api.twilio.com/2010-04-01/Accounts/ACtest/Messages/MMtest/Media/MEtest', 1710000000002);
  } finally {
    restore();
  }

  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].startTime, 1710000000002);
  assert.equal(calls.createTrip[0].source, 'mms');
  assert.equal(calls.createTrip[0].timing_reliability, 'approximate');
  assert.equal(calls.createTrip[0].parsed_by, 'mms');
});

test('handleTripLog: no V4/V5 route guess is stored, even with route artifacts and GTFS routes', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      getRoutesAtStop: async () => ['510'],
    },
    predictV4: {
      PredictionEngineV4: {
        guessTopEndStops: () => [],
      },
    },
    predictV5: {
      PredictionEngineV5: {
        guessTopEndStops: async () => [],
      },
    },
  });

  try {
    await handlers.handleTripLog('+14165550004', { userId: 'u4' }, '11985', '510', null, 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.createTrip.length, 1);
  assert.ok(!('predictionV4' in calls.createTrip[0]));
  assert.ok(!('predictionV5' in calls.createTrip[0]));
});

test('handleTripLog: experimental models stay off without eligible agency history and artifacts', async () => {
  let endStopContext;
  const networkGraph = { edges: { learned: { tripCount: 3 } } };
  const { handlers, restore } = loadHandlers({
    dbModule: {
      getRecentCompletedTrips: async () => [{
        route: '506',
        endStopName: 'College Station',
        startTime: { toDate: () => new Date(Date.now() - 10 * 60 * 1000) },
      }],
      getRoutesAtStop: async () => ['510'],
    },
    network: {
      NetworkEngine: {
        load: async () => networkGraph,
      },
    },
    predictV4: {
      PredictionEngineV4: {
        guessTopEndStops: context => { endStopContext = context; return []; },
      },
    },
  });

  try {
    await handlers.handleTripLog('+14165550005', { userId: 'u5', email: 'user@example.com' }, '11985', '510', 'Southbound', 'TTC');
  } finally {
    restore();
  }

  assert.equal(endStopContext, undefined);
});

test('fillPredictions: fallback inference stays off without eligible agency artifacts', async () => {
  let endStopContext;
  const networkGraph = { edges: { learned: { tripCount: 3 } } };
  const { handlers, restore } = loadHandlers({
    dbModule: {
      getRecentCompletedTrips: async () => [{
        route: '506',
        endStopName: 'College Station',
        startTime: { toDate: () => new Date(Date.now() - 10 * 60 * 1000) },
      }],
    },
    network: {
      NetworkEngine: {
        load: async () => networkGraph,
      },
    },
    predictV4: {
      PredictionEngineV4: {
        guessTopEndStops: context => { endStopContext = context; return []; },
      },
    },
  });

  try {
    await handlers.fillPredictions(
      { userId: 'u5', email: 'user@example.com' },
      'trip_5',
      'Spadina Station',
      '510',
      'Southbound',
      'TTC',
    );
  } finally {
    restore();
  }

  assert.equal(endStopContext, undefined);
});

test('fillPredictions: stores V4/V5 end-stop guesses only, never a route guess (ML_ENDSTOP_LIVE on)', async () => {
  const { handlers, calls, restore } = loadHandlers({
    constants: { ML_ENDSTOP_LIVE: true },
    eligibility: { isModelReady: () => true },
    predictV4: { PredictionEngineV4: { guessTopEndStops: () => [{ stop: 'Bathurst', confidence: 55 }] } },
    predictV5: { PredictionEngineV5: { guessTopEndStops: async () => [{ stop: 'Strachan', confidence: 50 }] } },
  });
  try {
    await handlers.fillPredictions({ userId: 'u6', email: 'user@example.com' }, 'trip_6', 'Spadina Station', '510', 'Southbound', 'TTC');
  } finally {
    restore();
  }
  assert.equal(calls.docUpdates.length, 1);
  const update = calls.docUpdates[0];
  assert.equal(update.endStopPredictionV4.stop, 'Bathurst');
  assert.equal(update.endStopPredictionV5.stop, 'Strachan');
  assert.ok(!('predictionV4' in update) && !('predictionV5' in update));
});

// CIV-425: V4/V5 are graded weekly (scripts/weekly-shadow-grade.js) instead of running live.
function mlSpies() {
  const counts = { v4: 0, v5: 0 };
  return {
    counts,
    predictV4: { PredictionEngineV4: { guessTopEndStops: () => { counts.v4 += 1; return [{ stop: 'Bathurst', confidence: 55 }]; } } },
    predictV5: { PredictionEngineV5: { guessTopEndStops: async () => { counts.v5 += 1; return [{ stop: 'Strachan', confidence: 50 }]; } } },
  };
}
const ML_ELIGIBLE = {
  getEligibility: () => ({ endStopEligible: true, cleanTripCount: 50 }),
  artifactSupportsAgency: () => true,
  isModelReady: () => true,
};

test('ML_ENDSTOP_LIVE off: trip start runs V3 only and stores no V4/V5 guesses, even when fully eligible', async () => {
  const spies = mlSpies();
  const v3End = { stop: 'Bathurst', confidence: 70, version: '3.6.0' };
  const { handlers, calls, restore } = loadHandlers({
    constants: { ML_ENDSTOP_LIVE: false },
    eligibility: ML_ELIGIBLE,
    predict: { PredictionEngine: {
      stopsLibrary: [], networkGraph: null,
      guessEndStop: () => v3End,
      guessTopEndStops: () => [v3End],
      getEndStopConstraint: () => ({ source: 'none', legalStops: null }),
      _stopMatch: () => false,
    } },
    predictV4: spies.predictV4,
    predictV5: spies.predictV5,
  });
  try {
    await handlers.handleTripLog('+14165550041', { userId: 'u41', email: 'user@example.com' }, '11985', '510', 'Westbound', 'TTC');
  } finally {
    restore();
  }
  assert.deepEqual(spies.counts, { v4: 0, v5: 0 });
  const trip = calls.createTrip[0];
  assert.deepEqual(trip.endStopPrediction, v3End);
  assert.equal(trip.endStopPredictionV4, null);
  assert.equal(trip.endStopPredictionV5, null);
});

test('ML_ENDSTOP_LIVE on: the same eligible trip start runs and stores V4/V5 (switch-back works)', async () => {
  const spies = mlSpies();
  const { handlers, calls, restore } = loadHandlers({
    constants: { ML_ENDSTOP_LIVE: true },
    eligibility: ML_ELIGIBLE,
    predictV4: spies.predictV4,
    predictV5: spies.predictV5,
  });
  try {
    await handlers.handleTripLog('+14165550042', { userId: 'u42', email: 'user@example.com' }, '11985', '510', 'Westbound', 'TTC');
  } finally {
    restore();
  }
  assert.deepEqual(spies.counts, { v4: 1, v5: 1 });
  assert.equal(calls.createTrip[0].endStopPredictionV4.stop, 'Bathurst');
  assert.equal(calls.createTrip[0].endStopPredictionV5.stop, 'Strachan');
});

test('ML_ENDSTOP_LIVE off: confirming a new start over an active trip runs no V4/V5', async () => {
  const spies = mlSpies();
  const { handlers, calls, restore } = loadHandlers({
    constants: { ML_ENDSTOP_LIVE: false },
    eligibility: ML_ELIGIBLE,
    predictV4: spies.predictV4,
    predictV5: spies.predictV5,
  });
  try {
    await handlers.handleConfirmStart('+14165550043', { userId: 'u43', email: 'user@example.com' }, {
      activeTrip: { id: 'old', route: '504', direction: 'Eastbound', agency: 'TTC', startStopName: 'Broadview',
        startTime: { toDate: () => new Date(Date.now() - 10 * 60000) } },
      newTrip: { stopCode: '1', stopName: 'Spadina', route: '510', direction: 'Southbound', agency: 'TTC' },
    });
  } finally {
    restore();
  }
  assert.deepEqual(spies.counts, { v4: 0, v5: 0 });
  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].endStopPredictionV4, null);
  assert.equal(calls.createTrip[0].endStopPredictionV5, null);
});

test('ML_ENDSTOP_LIVE off: fillPredictions returns before any reads or writes', async () => {
  const spies = mlSpies();
  let profileReads = 0;
  const { handlers, calls, restore } = loadHandlers({
    constants: { ML_ENDSTOP_LIVE: false },
    eligibility: ML_ELIGIBLE,
    dbModule: { getUserProfile: async () => { profileReads += 1; return {}; } },
    predictV4: spies.predictV4,
    predictV5: spies.predictV5,
  });
  try {
    await handlers.fillPredictions({ userId: 'u44', email: 'user@example.com' }, 'trip_44', 'Spadina Station', '510', 'Southbound', 'TTC');
  } finally {
    restore();
  }
  assert.equal(profileReads, 0);
  assert.deepEqual(spies.counts, { v4: 0, v5: 0 });
  assert.equal(calls.docUpdates.length, 0);
});

test('ML_ENDSTOP_LIVE ships off, and the sms handlers then never load the models or the ONNX runtime', () => {
  assert.equal(require('./lib/constants').ML_ENDSTOP_LIVE, false);
  // A fresh process, so this file's other requires can't pollute require.cache.
  const { spawnSync } = require('node:child_process');
  const script = `
    require('./lib/handlers');
    const loaded = Object.keys(require.cache);
    const has = name => loaded.some(p => p.includes(name));
    console.log(JSON.stringify({
      handlers: has('/lib/handlers-trip.js'),
      v4: has('/lib/predict_v4.js'),
      v5: has('/lib/predict_v5.js'),
      modelStore: has('/lib/model-store.js'),
      onnx: has('onnxruntime-node'),
    }));`;
  const run = spawnSync(process.execPath, ['-e', script], { cwd: __dirname, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const loaded = JSON.parse(run.stdout.trim().split('\n').pop());
  assert.deepEqual(loaded, { handlers: true, v4: false, v5: false, modelStore: false, onnx: false });
});

test('handleTripLog: skips V4/V5 shadow inference when experimental access is disabled', async () => {
  let v4Calls = 0;
  let v5Calls = 0;
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      isExperimentalIntelligenceEnabled: async () => false,
    },
    predictV4: {
      PredictionEngineV4: {
        guessTopEndStops: () => { v4Calls += 1; return []; },
      },
    },
    predictV5: {
      PredictionEngineV5: {
        guessTopEndStops: async () => { v5Calls += 1; return []; },
      },
    },
  });

  try {
    await handlers.handleTripLog('+14165550004', { userId: 'u4', email: 'user@example.com' }, '11985', '510', null, 'TTC');
  } finally {
    restore();
  }

  assert.equal(v4Calls, 0);
  assert.equal(v5Calls, 0);
  assert.ok(!('predictionV4' in calls.createTrip[0]));
  assert.ok(!('predictionV5' in calls.createTrip[0]));
});

test('handleTripLog: end-to-end prediction prompt does not surface illegal 506 destinations', async () => {
  const { PredictionEngine } = require('./lib/predict.js');
  const now = new Date();
  const makeTrip = ({ endStopName, daysAgo }) => {
    const startTime = new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000);
    const endTime = new Date(startTime.getTime() + 25 * 60 * 1000);
    return {
      route: '506',
      agency: 'TTC',
      startStopName: 'College Station',
      endStopName,
      direction: 'Westbound',
      startTime,
      endTime,
    };
  };

  const history = [
    ...Array.from({ length: 8 }, (_, i) => makeTrip({ endStopName: 'Spadina Station', daysAgo: i + 1 })),
    // Enough legal history for the top guess to be a clear #1.
    ...Array.from({ length: 7 }, (_, i) => makeTrip({ endStopName: 'College / Spadina', daysAgo: i + 1 })),
    makeTrip({ endStopName: 'College St at Bathurst St', daysAgo: 2 }),
  ];

  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      getRecentCompletedTrips: async () => history,
      isEmailAdmin: async () => true,
      getUserProfile: async () => ({ defaultAgency: 'TTC', isAdmin: true }),
      lookupStop: async () => ({
        id: 'stop_506',
        stopCode: '14400',
        stopName: 'College Station',
        source: 'verified',
      }),
    },
    predict: { PredictionEngine },
    predictV4: {
      PredictionEngineV4: {
        guessTopEndStops: () => [],
      },
    },
    predictV5: {
      PredictionEngineV5: {
        guessTopEndStops: async () => [],
      },
    },
  });

  try {
    await handlers.handleTripLog('+14165550004', { userId: 'u4' }, '14400', '506', 'Westbound', 'TTC');
  } finally {
    restore();
  }

  const reply = calls.sendSmsReply[0]?.message || '';
  assert.doesNotMatch(reply, /Spadina Station/);
  assert.match(reply, /College \/ Spadina|College St at Bathurst St/);
  assert.equal(calls.createTrip[0].endStopConstraintSource, 'topology');
  assert.notEqual(calls.createTrip[0].endStopPrediction?.stop, 'Spadina Station');
  assert.match(calls.createTrip[0].endStopPrediction?.stop || '', /College \/ Spadina|College St at Bathurst St/);
  assert.ok(calls.loggerInfo.some(entry =>
    entry.message === 'Trip-start end-stop constraint' &&
    entry.data?.constraintSource === 'topology'
  ));
});

// RYN-42: route typo check at trip start.
function routeTypoHistory() {
  return Array.from({ length: 8 }, (_, i) => {
    const startTime = new Date(Date.now() - (i + 1) * 7 * 24 * 60 * 60 * 1000);
    return {
      route: '510',
      agency: 'TTC',
      startStopName: 'Spadina Station',
      endStopName: 'Union Station',
      startTime,
      endTime: new Date(startTime.getTime() + 15 * 60 * 1000),
    };
  });
}

function loadRouteTypoHandlers({ admin = true, routesAtStop = ['510'] } = {}) {
  return loadHandlers({
    dbModule: {
      getRecentCompletedTrips: async () => routeTypoHistory(),
      isEmailAdmin: async () => admin,
      getUserProfile: async () => ({ defaultAgency: 'TTC', isAdmin: admin }),
      getRoutesAtStop: async () => routesAtStop,
      lookupStop: async () => ({ id: 'stop_spadina', stopCode: '14500', stopName: 'Spadina Station', source: 'verified' }),
    },
    predict: { PredictionEngine: require('./lib/predict.js').PredictionEngine },
    predictV4: { PredictionEngineV4: { guessTopEndStops: () => [] } },
    predictV5: { PredictionEngineV5: { guessTopEndStops: async () => [] } },
  });
}

test('handleTripLog: a likely route typo starts the trip as texted and asks "did you mean"', async () => {
  const { handlers, calls, restore } = loadRouteTypoHandlers();
  try {
    await handlers.handleTripLog('+14165550042', { userId: 'u42' }, '14500', '51', null, 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].route, '51', 'the trip is never silently changed');
  const state = calls.setPendingState.find(s => s.type === 'confirm_route');
  assert.ok(state, 'confirm_route state is set');
  assert.deepEqual(state.routeOptions, ['510', '51']);
  assert.equal(state.textedRoute, '51');
  assert.equal(state.tripId, 'trip_1');
  assert.equal(state.stopId, 'stop_spadina');
  assert.equal(calls.createTrip[0].routeTypoQuestion, true);
  const reply = calls.sendSmsReply[0].message;
  assert.match(reply, /^Started 51 from 14500\.\n\nDid you mean 510\?\n1\. Route 510\n2\. Route 51\nReply with a number to set the route, or ignore to keep 51\./);
  assert.doesNotMatch(reply, /END 1/, 'end-stop numbers are left out so the numbers do not clash');
  assert.ok(!calls.docUpdates.some(u => u.routes), 'the typo is not taught to the stop while the question is open');
});

test('handleTripLog: no route typo question for non-admins or routes GTFS lists at the stop', async () => {
  for (const opts of [{ admin: false }, { routesAtStop: ['510', '51'] }]) {
    const { handlers, calls, restore } = loadRouteTypoHandlers(opts);
    try {
      await handlers.handleTripLog('+14165550042', { userId: 'u42' }, '14500', '51', null, 'TTC');
    } finally {
      restore();
    }
    assert.equal(calls.createTrip.length, 1);
    assert.ok(!calls.setPendingState.some(s => s.type === 'confirm_route'), JSON.stringify(opts));
    assert.doesNotMatch(calls.sendSmsReply[0].message, /Did you mean/);
  }
});

test('handleTripLog: writes provisional transfer metadata at second-leg start', async () => {
  const { TransferEngine } = require('./lib/transfer.js');
  const now = Date.now();
  const prevTrip = {
    id: 'prev_506',
    route: '506',
    endStopName: 'College Station',
    endTime: new Date(now - 4 * 60000),
    startTime: new Date(now - 14 * 60000),
  };

  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      getRecentCompletedTrips: async () => [prevTrip],
      lookupStop: async () => ({
        id: 'stop_college',
        stopCode: '1234',
        stopName: 'College Station',
        source: 'verified',
      }),
    },
    transfer: { TransferEngine },
  });

  try {
    await handlers.handleTripLog('+14165550009', { userId: 'u9' }, '1234', '1', 'Northbound', 'TTC');
  } finally {
    restore();
  }

  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].provisionalTransfer, true);
  assert.equal(calls.createTrip[0].provisionalPrevTripId, 'prev_506');
  assert.ok(calls.createTrip[0].provisionalJourneyConfidence >= 0.55);
  assert.ok(calls.loggerInfo.some(entry =>
    entry.message === 'Trip-start provisional transfer detected' &&
    entry.data?.prevTripId === 'prev_506'
  ));
});

test('handleEndTrip: next-leg suggestion appended when transfer index has known connection', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      getActiveTrip: async () => ({
        id: 'trip_1',
        userId: 'u5',
        route: '510',
        direction: 'Westbound',
        agency: 'TTC',
        startStopName: 'King / Spadina',
        startStopCode: '11985',
        startTime: { toDate: () => new Date(Date.now() - 20 * 60000) },
        prediction: null,
        predictionV4: null,
        predictionV5: null,
        habitPrediction: null,
        endStopPrediction: null,
        endStopPredictionV4: null,
        endStopPredictionV5: null,
        endStopPredictions: null,
        stop_matched: true,
      }),
    },
    network: {
      NetworkEngine: {
        load: async () => null,
        observe: async () => {},
        filterCandidates: () => null,
        getMedianDuration: () => null,
        getConnectionsAtStop: async () => ({ '510_to_2': 4, '510_to_504': 1 }),
        getConnectionLabels: async () => ({ '510_to_2': '2', '510_to_504': '504' }),
        key: (s) => s.toString().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, ''),
      },
    },
  });

  try {
    await handlers.handleEndTrip('+14165550005', { userId: 'u5' }, 'Spadina Station');
  } finally {
    restore();
  }

  const reply = calls.sendSmsReply[0]?.message || '';
  assert.match(reply, /Usually take the 2 from here/);
});

test('handleEndTrip: next-leg suggestion suppressed when connection count below threshold', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      getActiveTrip: async () => ({
        id: 'trip_1',
        userId: 'u6',
        route: '510',
        direction: 'Westbound',
        agency: 'TTC',
        startStopName: 'King / Spadina',
        startStopCode: '11985',
        startTime: { toDate: () => new Date(Date.now() - 20 * 60000) },
        prediction: null, predictionV4: null, predictionV5: null,
        habitPrediction: null, endStopPrediction: null,
        endStopPredictionV4: null, endStopPredictionV5: null,
        endStopPredictions: null, stop_matched: true,
      }),
    },
    network: {
      NetworkEngine: {
        load: async () => null,
        observe: async () => {},
        filterCandidates: () => null,
        getMedianDuration: () => null,
        getConnectionsAtStop: async () => ({ '510_to_2': 1 }), // below threshold
        getConnectionLabels: async () => ({ '510_to_2': '2' }),
        key: (s) => s.toString().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, ''),
      },
    },
  });

  try {
    await handlers.handleEndTrip('+14165550006', { userId: 'u6' }, 'Spadina Station');
  } finally {
    restore();
  }

  const reply = calls.sendSmsReply[0]?.message || '';
  assert.doesNotMatch(reply, /Usually take/);
});

test('handleEndTrip: transfer scoring uses network connections and observe receives prevRoute', async () => {
  const scoreCalls = [];
  const observeCalls = [];
  const prevTrip = {
    id: 'prev_trip',
    route: '2',
    endStopName: 'Bloor-Yonge Station',
    endTime: { toDate: () => new Date(Date.now() - 5 * 60000) },
    startTime: { toDate: () => new Date(Date.now() - 9 * 60000) },
  };

  const { handlers, restore } = loadHandlers({
    dbModule: {
      getActiveTrip: async () => ({
        id: 'trip_1',
        userId: 'u7',
        route: '1',
        direction: 'Northbound',
        agency: 'TTC',
        startStopName: 'Bloor-Yonge Station',
        startStopCode: '',
        startTime: { toDate: () => new Date(Date.now() - 4 * 60000) },
        prediction: null, predictionV4: null, predictionV5: null,
        habitPrediction: null, endStopPrediction: null,
        endStopPredictionV4: null, endStopPredictionV5: null,
        endStopPredictions: null, stop_matched: true,
      }),
      getRecentCompletedTrips: async () => [prevTrip],
      lookupStop: async (_code, name) => ({
        id: 'stop_1',
        stopCode: '',
        stopName: name === 'Davisville' ? 'Davisville' : 'Bloor-Yonge Station',
        source: 'verified',
      }),
    },
    network: {
      NetworkEngine: {
        load: async () => null,
        observe: async (_db, _userId, trip, prevRoute) => { observeCalls.push({ trip, prevRoute }); },
        filterCandidates: () => null,
        getMedianDuration: () => null,
        getConnectionsAtStop: async () => ({ '2_to_1': 3 }),
        getConnectionLabels: async () => ({}),
        key: (s) => s.toString().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, ''),
      },
    },
    transfer: {
      TransferEngine: {
        score: (_prev, _next, _history, connections) => {
          scoreCalls.push(connections);
          return 0.8;
        },
        CONFIDENCE_THRESHOLD: 0.55,
      },
    },
  });

  try {
    await handlers.handleEndTrip('+14165550007', { userId: 'u7' }, 'Davisville');
  } finally {
    restore();
  }

  // Verify TransferEngine.score was called with the correct network connections
  assert.deepEqual(scoreCalls[0], { '2_to_1': 3 });
  // observeCalls removed: NetworkEngine.observe now runs in background finalization, not handleEndTrip
});

test('handleEndTrip: single text-matched end candidate without a stop code still counts as matched', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      getActiveTrip: async () => ({
        id: 'trip_code_less_end',
        userId: 'u11',
        route: '1',
        direction: 'Southbound',
        agency: 'TTC',
        startStopName: 'Davisville',
        startStopCode: null,
        startTime: { toDate: () => new Date(Date.now() - 10 * 60000) },
        prediction: null,
        predictionV4: null,
        predictionV5: null,
        habitPrediction: null,
        endStopPrediction: null,
        endStopPredictionV4: null,
        endStopPredictionV5: null,
        endStopPredictions: null,
        stop_matched: true,
      }),
      findMatchingStops: async (name) => (
        name === 'College Station'
          ? [{ id: 'stop_college', stopCode: null, stopName: 'College Station', routes: ['1'], direction: null, source: 'manual' }]
          : []
      ),
      lookupStop: async (code, name) => {
        if (code === null && name === 'College Station') {
          return { id: 'stop_college', stopCode: null, stopName: 'College Station', source: 'manual' };
        }
        return null;
      },
    },
  });

  try {
    await handlers.handleEndTrip('+14165550011', { userId: 'u11' }, 'College Station');
  } finally {
    restore();
  }

  assert.ok(calls.docUpdates.length > 0);
  assert.equal(calls.docUpdates[0].endStopName, 'College Station');
  assert.equal(calls.docUpdates[0].stop_matched, true);
});

test('handleEndTrip: final journey reconciliation prefers provisional previous trip', async () => {
  const { TransferEngine } = require('./lib/transfer.js');
  const now = Date.now();
  const trip504 = {
    id: 'prev_504',
    route: '504',
    endStopName: 'College Station',
    endTime: { toDate: () => new Date(now - 8 * 60000) },
    startTime: { toDate: () => new Date(now - 23 * 60000) },
  };
  const trip506 = {
    id: 'prev_506',
    route: '506',
    endStopName: 'College Station',
    endTime: { toDate: () => new Date(now - 3 * 60000) },
    startTime: { toDate: () => new Date(now - 14 * 60000) },
  };

  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      getActiveTrip: async () => ({
        id: 'trip_1',
        userId: 'u10',
        route: '1',
        direction: 'Northbound',
        agency: 'TTC',
        startStopName: 'College Station',
        startStopCode: '1234',
        startTime: { toDate: () => new Date(now) },
        prediction: null, predictionV4: null, predictionV5: null,
        habitPrediction: null, endStopPrediction: null,
        endStopPredictionV4: null, endStopPredictionV5: null,
        endStopPredictions: null, stop_matched: true,
        provisionalPrevTripId: 'prev_506',
      }),
      getRecentCompletedTrips: async () => [trip504, trip506],
      lookupStop: async (_code, stopName) => ({
        id: `stop_${String(stopName || 'college').toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        stopCode: '1234',
        stopName: stopName || 'Davisville',
        source: 'verified',
      }),
    },
    network: {
      NetworkEngine: {
        load: async () => null,
        observe: async () => {},
        filterCandidates: () => null,
        getEdgeMedianDuration: () => null,
        getMedianDuration: () => null,
        getConnectionsAtStop: async () => ({}),
        getConnectionLabels: async () => ({}),
        key: (s) => s.toString().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, ''),
      },
    },
    transfer: { TransferEngine },
  });

  try {
    await handlers.handleEndTrip('+14165550010', { userId: 'u10' }, 'Davisville');
  } finally {
    restore();
  }

  const reply = calls.sendSmsReply[0]?.message || '';
  assert.match(reply, /Linked to your 506 trip/);
});

function makeEndTripHandlers(networkOverride) {
  return loadHandlers({
    dbModule: {
      getActiveTrip: async () => ({
        id: 'trip_1',
        userId: 'u7',
        route: '510',
        direction: 'Westbound',
        agency: 'TTC',
        startStopName: 'King / Spadina',
        startStopCode: '11985',
        startTime: { toDate: () => new Date(Date.now() - 40 * 60000) },
        prediction: null, predictionV4: null, predictionV5: null,
        habitPrediction: null, endStopPrediction: null,
        endStopPredictionV4: null, endStopPredictionV5: null,
        endStopPredictions: null, stop_matched: true,
      }),
    },
    network: { NetworkEngine: networkOverride },
    // Personal graph doc for detectAnomaly's direct Firestore read; the
    // content is inert — getEdgeMedianDuration is mocked per test.
    networkGraphDoc: { edges: {} },
  });
}

test('handleEndTrip: anomaly note appended when trip duration >= 2x hour-specific median', async () => {
  const { handlers, calls, restore } = makeEndTripHandlers({
    load: async () => ({
      edges: {
        e1: {
          fromStop: 'King / Spadina',
          toStop: 'Spadina Station',
          direction: 'Westbound',
          durations: [10, 10, 10],
          medianMinutes: 10,
          durationsByHour: { [new Date().getHours().toString()]: [10, 10, 10] },
          tripCount: 3,
        },
      },
    }),
    observe: async () => {},
    filterCandidates: () => null,
    getEdgeMedianDuration: () => 10, // specific edge: King→Spadina Station typical = 10 min
    getMedianDuration: () => 10,
    getConnectionsAtStop: async () => ({}),
    getConnectionLabels: async () => ({}),
    key: (s) => s.toString().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, ''),
  });

  try {
    await handlers.handleEndTrip('+14165550007', { userId: 'u7' }, 'Spadina Station');
  } finally {
    restore();
  }

  const reply = calls.sendSmsReply[0]?.message || '';
  assert.match(reply, /took longer than usual/);
  assert.match(reply, /40 min vs\. typical 10 min/);
});

test('handleEndTrip: anomaly note suppressed when duration is within normal range', async () => {
  const { handlers, calls, restore } = makeEndTripHandlers({
    load: async () => ({
      edges: {
        e1: {
          fromStop: 'King / Spadina',
          toStop: 'Spadina Station',
          direction: 'Westbound',
          durations: [35, 38, 40],
          medianMinutes: 38,
          durationsByHour: { [new Date().getHours().toString()]: [35, 38, 40] },
          tripCount: 3,
        },
      },
    }),
    observe: async () => {},
    filterCandidates: () => null,
    getEdgeMedianDuration: () => 38, // specific edge: typical = 38 min; trip took 40 min (within 2x)
    getMedianDuration: () => 38,
    getConnectionsAtStop: async () => ({}),
    getConnectionLabels: async () => ({}),
    key: (s) => s.toString().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, ''),
  });

  try {
    await handlers.handleEndTrip('+14165550008', { userId: 'u8' }, 'Spadina Station');
  } finally {
    restore();
  }

  const reply = calls.sendSmsReply[0]?.message || '';
  assert.doesNotMatch(reply, /took longer than usual/);
});

test('handleEndTrip: completion reply advertises NOTES follow-up', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      getActiveTrip: async () => ({
        id: 'trip_notes_prompt',
        userId: 'u12',
        route: '510',
        direction: 'Westbound',
        agency: 'TTC',
        startStopName: 'Spadina Station',
        startStopCode: '11985',
        startTime: { toDate: () => new Date(Date.now() - 12 * 60000) },
        prediction: null,
        predictionV4: null,
        predictionV5: null,
        habitPrediction: null,
        endStopPrediction: null,
        endStopPredictionV4: null,
        endStopPredictionV5: null,
        endStopPredictions: null,
        stop_matched: true,
      }),
      lookupStop: async (_code, name) => ({
        id: 'stop_notes',
        stopCode: '844',
        stopName: name || 'College St at Spadina Ave',
        source: 'verified',
      }),
    },
  });

  try {
    await handlers.handleEndTrip('+14165550012', { userId: 'u12' }, 'College St at Spadina Ave');
  } finally {
    restore();
  }

  const reply = calls.sendSmsReply[0]?.message || '';
  assert.match(reply, /Reply NOTES \(your note\) to add a note\./);
});

test('handleAddNotes: updates most recent completed trip notes', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      getLatestEndedTrip: async () => ({
        id: 'recent_trip_1',
        route: '510',
        direction: 'Southbound',
      }),
    },
  });

  try {
    await handlers.handleAddNotes('+14165550013', { userId: 'u13' }, 'crowded but fast');
  } finally {
    restore();
  }

  assert.equal(calls.docUpdates.length, 1);
  assert.deepEqual(calls.docUpdates[0], { notes: 'crowded but fast' });
  assert.equal(calls.sendSmsReply[0]?.message, 'Added notes to 510 Southbound.');
});

// --- Unconfirmed numbers (invite links not yet confirmed by the owner) ---
process.env.TWILIO_AUTH_TOKEN = 'test-auth-token';
const { phoneTag, tripStartedByPhone } = require('./lib/phone-confirmation');
const LOCKED_USER = { userId: 'u1', email: 'owner@example.com', loginConfirmed: false };
const OWNER_TRIP = {
  id: 'owner-trip', route: '504', direction: 'Eastbound', agency: 'TTC',
  startStopName: 'Broadview', startTime: { toDate: () => new Date(Date.now() - 10 * 60000) },
};

test('unconfirmed number: starting a trip while the owner has one running gets a neutral reply and reveals nothing', async () => {
  const { handlers, calls, restore } = loadHandlers({ dbModule: { getActiveTrip: async () => OWNER_TRIP } });
  try {
    await handlers.handleTripLog('+14165550001', LOCKED_USER, 'Spadina', '510', null, 'TTC', { agencyExplicit: true });
  } finally { restore(); }
  assert.equal(calls.createTrip.length, 0);
  assert.equal(calls.setPendingState.length, 0);
  assert.equal(calls.sendSmsReply.length, 1);
  assert.doesNotMatch(calls.sendSmsReply[0].message, /504|Broadview|Eastbound|started/i);
});

test('unconfirmed number: a new trip uses no history, habits, achievements or last agency, and is tagged with its number', async () => {
  const touched = [];
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      getRecentCompletedTrips: async () => { touched.push('history'); return []; },
      getLastTripAgency: async () => { touched.push('lastAgency'); return 'GO Transit'; },
      getUserProfile: async () => { touched.push('profile'); return { defaultAgency: 'GO Transit' }; },
    },
  });
  try {
    await handlers.handleTripLog('+14165550001', LOCKED_USER, 'Spadina', '510', null, 'TTC', {});
  } finally { restore(); }
  assert.deepEqual(touched.filter(t => t !== 'profile'), []);
  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].sourcePhone, phoneTag('+14165550001'));
  assert.equal(calls.createTrip[0].habitPrediction, null);
  assert.doesNotMatch(calls.sendSmsReply[0].message, /Usual trip|streak|trips/i);
});

test('confirmed number: new trips are tagged with the number that started them', async () => {
  const { handlers, calls, restore } = loadHandlers();
  try {
    await handlers.handleTripLog('+14165550001', { userId: 'u1', email: 'o@example.com' }, 'Spadina', '510', null, 'TTC', {});
  } finally { restore(); }
  assert.equal(calls.createTrip[0].sourcePhone, phoneTag('+14165550001'));
});

test('unconfirmed number: END cannot touch a trip it did not start, and cannot tell whether one exists', async () => {
  const replies = [];
  for (const active of [OWNER_TRIP, { ...OWNER_TRIP, sourcePhone: phoneTag('+14165559999') }, null]) {
    const { handlers, calls, restore } = loadHandlers({ dbModule: { getActiveTrip: async () => active } });
    try {
      await handlers.handleEndTrip('+14165550001', LOCKED_USER, 'Union', null, null);
    } finally { restore(); }
    assert.equal(calls.docUpdates.length, 0);
    replies.push(calls.sendSmsReply[0].message);
  }
  assert.equal(new Set(replies).size, 1);
  assert.doesNotMatch(replies[0], /504|Broadview|No active trip/i);
});

test('unconfirmed number: END ends its own trip with a plain reply and no history notes', async () => {
  const own = { ...OWNER_TRIP, sourcePhone: phoneTag('+14165550001') };
  const { handlers, calls, restore } = loadHandlers({ dbModule: { getActiveTrip: async () => own } });
  try {
    await handlers.handleEndTrip('+14165550001', LOCKED_USER, 'Union', null, null);
  } finally { restore(); }
  assert.equal(calls.docUpdates.length, 1);
  assert.match(calls.sendSmsReply[0].message, /^Ended 504 Eastbound at \S+ \(\d+ min trip\)\.$/);
});

test('unconfirmed number: confirming a start can never mark the owner\'s trip incomplete', async () => {
  const { handlers, calls, restore } = loadHandlers();
  try {
    await handlers.handleConfirmStart('+14165550001', LOCKED_USER, {
      activeTrip: { ...OWNER_TRIP },
      newTrip: { stopCode: '1', stopName: 'Spadina', route: '510', direction: null, agency: 'TTC' },
    });
  } finally { restore(); }
  assert.equal(calls.createTrip.length, 0);
  assert.equal(calls.docUpdates.length, 0);
  assert.equal(calls.batchUpdates.length, 0);
});

test('source tags: keyed hash, never for the app identity, and none at all without the secret', () => {
  const tag = phoneTag('+14165550001');
  assert.match(tag, /^[0-9a-f]{32}$/);
  assert.equal(phoneTag('+14165550001'), tag);
  assert.notEqual(phoneTag('+14165550002'), tag);
  assert.equal(phoneTag('web:u1'), null);

  const saved = process.env.TWILIO_AUTH_TOKEN;
  process.env.TWILIO_AUTH_TOKEN = 'a-different-secret';
  const other = phoneTag('+14165550001');
  delete process.env.TWILIO_AUTH_TOKEN;
  const none = phoneTag('+14165550001');
  const owns = tripStartedByPhone({ sourcePhone: tag }, '+14165550001');
  process.env.TWILIO_AUTH_TOKEN = saved;
  assert.notEqual(other, tag);
  assert.equal(none, null);
  assert.equal(owns, false); // fails closed: no secret, no ownership
  assert.equal(tripStartedByPhone({ sourcePhone: null }, '+14165550001'), false);
  assert.equal(tripStartedByPhone({}, '+14165550001'), false);
});

test('a trip the owner starts from the app carries no number tag, so no phone can end it', async () => {
  // Owner starts a trip as the app identity.
  const started = loadHandlers();
  try {
    await started.handlers.handleTripLog('web:u1', { userId: 'u1', email: 'o@example.com', loginConfirmed: true }, 'Spadina', '510', null, 'TTC', {});
  } finally { started.restore(); }
  assert.equal(started.calls.createTrip[0].sourcePhone, null);

  // Unconfirmed number X tries to end it.
  const webTrip = { ...OWNER_TRIP, sourcePhone: started.calls.createTrip[0].sourcePhone };
  const attack = loadHandlers({ dbModule: { getActiveTrip: async () => webTrip } });
  try {
    await attack.handlers.handleEndTrip('+14165550001', LOCKED_USER, 'Union', null, null);
  } finally { attack.restore(); }
  assert.equal(attack.calls.docUpdates.length, 0);
});

test('the owner in the app can end any of their trips, including ones a phone started', async () => {
  const { handlers, calls, restore } = loadHandlers({ dbModule: { getActiveTrip: async () => ({ ...OWNER_TRIP, sourcePhone: phoneTag('+14165550001') }) } });
  try {
    await handlers.handleEndTrip('web:u1', { userId: 'u1', email: 'o@example.com', loginConfirmed: true }, 'Union', null, null);
  } finally { restore(); }
  assert.equal(calls.docUpdates.length, 1);
});

test('guessing between the default and last agency uses the read-only library check and skips Atlas', async () => {
  const checks = [];
  const { handlers, restore } = loadHandlers({
    dbModule: {
      getLastTripAgency: async () => 'GO Transit',
      lookupStop: async () => null,
      lookupStopCheck: async (code, name, agency, route, direction, options) => {
        checks.push({ agency, options });
        return { status: 'notFound', stop: null };
      },
    },
  });
  try {
    await handlers.handleTripLog('+14165550001', { userId: 'u1', email: 'o@example.com' }, '88888', '510', null, 'TTC', {});
  } finally { restore(); }
  assert.ok(checks.length >= 2);
  assert.ok(checks.every(c => c.options?.atlas === false), 'agency guessing must skip Atlas');
});

test('getPredictionPrompt: admin end-stop list shows the top 2 guesses, however confident', () => {
  const { getPredictionPrompt, getShownEndStopPredictions, getShownEndStopChoices } = require('./lib/handlers-utils');
  const plain = getPredictionPrompt(null);
  assert.equal(getPredictionPrompt([]), plain);
  assert.match(getPredictionPrompt([{ stop: 'Elm St', confidence: 20 }]), /Heading to Elm St\? END 1 to end\./);
  const two = getPredictionPrompt([{ stop: 'Elm St', confidence: 45 }, { stop: 'Oak St', confidence: 30 }, { stop: 'Ash St', confidence: 25 }]);
  assert.match(two, /1\. Elm St\n2\. Oak St/);
  assert.doesNotMatch(two, /Ash St|END 3/);
  assert.deepStrictEqual(getShownEndStopPredictions([{ stop: 'A', confidence: 50 }, null, { stop: 'B', confidence: 30 }, { stop: 'C', confidence: 20 }]),
    [{ stop: 'A', confidence: 50 }, { stop: 'B', confidence: 30 }]);
  // A habit trip: the usual stop first, then the top guess that isn't the same stop.
  assert.deepStrictEqual(
    getShownEndStopChoices([{ stop: 'A', confidence: 50 }, { stop: 'B', confidence: 30 }], { endStop: 'A' }).map(c => c.stop),
    ['A', 'B']);
  assert.deepStrictEqual(
    getShownEndStopChoices([{ stop: 'B', confidence: 50 }, { stop: 'C', confidence: 30 }], { endStop: 'A' }).map(c => c.stop),
    ['A', 'B']);
});

function endTripWithStoredGuesses(endStopPredictions, tripExtra = {}) {
  return loadHandlers({
    dbModule: {
      isEmailAdmin: async () => true,
      getActiveTrip: async () => ({
        id: 'trip_end_gate',
        userId: 'u13',
        route: '1',
        direction: 'Southbound',
        agency: 'TTC',
        startStopName: 'Davisville',
        startStopCode: null,
        startTime: { toDate: () => new Date(Date.now() - 10 * 60000) },
        prediction: null,
        predictionV4: null,
        predictionV5: null,
        habitPrediction: null,
        endStopPrediction: endStopPredictions[0],
        endStopPredictionV4: null,
        endStopPredictionV5: null,
        endStopPredictions,
        stop_matched: true,
        ...tripExtra,
      }),
      findMatchingStops: async (name) => (
        name === 'College Station'
          ? [{ id: 'stop_college', stopCode: null, stopName: 'College Station', routes: ['1'], direction: null, source: 'manual' }]
          : []
      ),
      lookupStop: async (code, name) => (code === null && name === 'College Station'
        ? { id: 'stop_college', stopCode: null, stopName: 'College Station', source: 'manual' }
        : null),
    },
  });
}

test('handleEndTrip: admin END 1 resolves a shown (confidence >= 60) guess', async () => {
  const { handlers, calls, restore } = endTripWithStoredGuesses([{ stop: 'College Station', confidence: 60, version: '3.6.0' }]);
  try {
    await handlers.handleEndTrip('+14165550013', { userId: 'u13' }, '1');
  } finally {
    restore();
  }
  assert.equal(calls.docUpdates[0]?.endStopName, 'College Station');
});

test('handleEndTrip: admin END 3 does not resolve a stored guess past the 2 shown', async () => {
  const { handlers, calls, restore } = endTripWithStoredGuesses([
    { stop: 'Spadina Station', confidence: 50, version: '3.6.0' },
    { stop: 'Bathurst Station', confidence: 30, version: '3.6.0' },
    { stop: 'College Station', confidence: 20, version: '3.6.0' },
  ]);
  try {
    await handlers.handleEndTrip('+14165550014', { userId: 'u13' }, '3');
  } finally {
    restore();
  }
  // "3" is not an offered choice (#448): ask where they got off, trip stays open.
  assert.equal(calls.docUpdates.length, 0, 'trip stays open');
  assert.match(calls.sendSmsReply[0].message, /Where did you get off\?/);
});

test('handleEndTrip: END 1 after the route typo question never picks the unshown end-stop list', async () => {
  const { handlers, calls, restore } = endTripWithStoredGuesses(
    [{ stop: 'College Station', confidence: 90, version: '3.6.0' }],
    { routeTypoQuestion: true, habitPrediction: { endStop: 'College Station' } },
  );
  try {
    await handlers.handleEndTrip('+14165550015', { userId: 'u13' }, '1');
  } finally {
    restore();
  }
  assert.equal(calls.docUpdates.length, 0, 'trip stays open (#448)');
  assert.match(calls.sendSmsReply[0].message, /Where did you get off\?/);
});

test('handleTripLog: two texts handled at once each predict with their own stops library and network graph', async () => {
  const libA = [{ name: 'Library A Stop', aliases: [] }];
  const libB = [{ name: 'Library B Stop', aliases: [] }];
  const graphFor = { uA: { owner: 'uA' }, uB: { owner: 'uB' } };
  const seen = { uA: [], uB: [] };
  const record = (engine, step) => {
    const owner = engine.networkGraph?.owner;
    seen[owner].push({ step, library: engine.stopsLibrary, graph: engine.networkGraph });
  };

  // A pauses after its engine data is loaded and stays paused until B has finished.
  let releaseA;
  const aPaused = new Promise(resolve => { releaseA = resolve; });
  let signalAWaiting;
  const aWaiting = new Promise(resolve => { signalAWaiting = resolve; });
  let libraryCalls = 0;

  const { handlers, restore } = loadHandlers({
    dbModule: {
      getStopsLibrary: async () => (libraryCalls++ === 0 ? libA : libB),
    },
    network: {
      NetworkEngine: {
        load: async (_db, userId) => graphFor[userId],
        getConnectionsAtStop: async () => {
          if (libraryCalls === 1) {
            signalAWaiting();
            await aPaused;
          }
          return {};
        },
      },
    },
    predict: {
      PredictionEngine: {
        guess: () => null,
        guessEndStop() { record(this, 'guessEndStop'); return null; },
        guessTopEndStops() { return []; },
        getEndStopConstraint() { record(this, 'getEndStopConstraint'); return { source: 'none', legalStops: null }; },
        _stopMatch: () => false,
      },
    },
  });

  try {
    const tripA = handlers.handleTripLog('+14165550010', { userId: 'uA' }, '11985', '506', 'Westbound', 'TTC');
    await aWaiting;
    await handlers.handleTripLog('+14165550011', { userId: 'uB' }, '11985', '506', 'Westbound', 'TTC');
    releaseA();
    await tripA;
  } finally {
    restore();
  }

  assert.deepEqual(seen.uA.map(s => s.step), ['getEndStopConstraint', 'guessEndStop']);
  assert.deepEqual(seen.uB.map(s => s.step), ['getEndStopConstraint', 'guessEndStop']);
  for (const s of seen.uA) {
    assert.equal(s.library, libA);
    assert.equal(s.graph, graphFor.uA);
  }
  for (const s of seen.uB) {
    assert.equal(s.library, libB);
    assert.equal(s.graph, graphFor.uB);
  }
});

test('endRouteMatches: a base route ends its branches, a branch never ends another branch', () => {
  const { endRouteMatches } = require('./lib/handlers-trip');
  assert.equal(endRouteMatches('510A', '510'), true);
  assert.equal(endRouteMatches('510b', '510'), true);
  assert.equal(endRouteMatches('510a', '510A'), true);
  assert.equal(endRouteMatches('510', '510'), true);
  assert.equal(endRouteMatches('Line 1', 'line 1'), true);
  assert.equal(endRouteMatches('510B', '510A'), false);
  assert.equal(endRouteMatches('510', '510A'), false);
  assert.equal(endRouteMatches('5100', '510'), false);
  assert.equal(endRouteMatches('504', '510'), false);
});

test('handleEndTrip: END 510 closes an open 510A trip; END 510B does not', async () => {
  const trip = habitActiveTrip({ route: '510A' });
  const run = async (route) => {
    const looked = [];
    const { handlers, calls, restore } = loadHandlers({
      dbModule: {
        getActiveTrip: async () => trip,
        lookupStop: async (_code, stopName) => { looked.push(stopName); return null; },
        findMatchingStops: async (name) => { looked.push(name); return []; },
      },
    });
    try {
      await handlers.handleEndTrip('+14165550032', { userId: 'u32' }, 'Spadina Station', route);
    } finally {
      restore();
    }
    return { looked, calls };
  };
  const base = await run('510');
  assert.ok(base.looked.includes('Spadina Station'), 'END 510 goes on to end the 510A trip');
  assert.ok(base.calls.docUpdates.some(u => u.endTime), 'trip gets an end time');
  const other = await run('510B');
  assert.deepEqual(other.looked, []);
  assert.ok(!other.calls.docUpdates.some(u => u.endTime));
  assert.match(other.calls.sendSmsReply[0].message, /510B/);
});

test('handleEndTrip: follow-up work (primary agency recompute) finishes before the function returns', async () => {
  let recomputeFinished = false;
  const doc = () => ({
    update: async () => {}, set: async () => {}, delete: async () => {},
    get: async () => ({ exists: false, data: () => ({}) }),
  });
  const slowQuery = {
    where: () => slowQuery,
    orderBy: () => slowQuery,
    limit: () => slowQuery,
    get: async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      recomputeFinished = true;
      return { empty: true, docs: [], forEach: () => {} };
    },
  };
  const own = { ...OWNER_TRIP, sourcePhone: phoneTag('+14165550001') };
  const { handlers, calls, restore } = loadHandlers({
    dbModule: {
      getActiveTrip: async () => own,
      db: {
        collection: () => ({ add: async () => {}, doc, ...slowQuery }),
        batch: () => ({ update: () => {}, delete: () => {}, commit: async () => {} }),
      },
    },
  });
  try {
    await handlers.handleEndTrip('+14165550001', { userId: 'u1', email: 'o@example.com', loginConfirmed: true }, 'Union', null, null);
  } finally { restore(); }
  assert.ok(calls.sendSmsReply.length >= 1, 'reply is still sent');
  assert.equal(recomputeFinished, true, 'recompute must be awaited, not left running');
});

test('SETTINGS shows the automatic primary agency and does not write the profile', async () => {
  const { handlers, calls, restore } = loadHandlers({
    dbModule: { getUserProfile: async () => ({ defaultAgency: 'GO Transit', primaryAgency: 'TTC' }) },
  });
  try {
    await handlers.handleSettings('+14165550001', { userId: 'u1' }, 'AGENCY GO');
  } finally { restore(); }
  assert.equal(calls.sendSmsReply.length, 1);
  assert.match(JSON.stringify(calls.sendSmsReply[0]), /TTC/);
});

// RYN-840: stop typo check at START and END, and applying the suggestion.
const ROUTE_509_STOPS = [
  { id: 'stop_dan_leckie', stopCode: '13367', stopName: 'Queens Quay W / Dan Leckie Way', aliases: ['Queens Quay West at Dan Leckie Way West Side'], source: 'manual', hubId: null },
  { id: 'stop_rees', stopCode: '15331', stopName: 'Queens Quay West at Rees St', aliases: [], source: 'gtfs' },
  { id: 'stop_fleet_bathurst', stopCode: '10210', stopName: 'Fleet St at Bathurst St', aliases: [], source: 'gtfs' },
  { id: 'stop_union', stopCode: '10935', stopName: 'Union Station', aliases: [], source: 'verified' },
];

function loadStopTypoHandlers({ activeTrip = null, dbModule = {}, habit = null } = {}) {
  return loadHandlers({
    dbModule: {
      lookupStop: async () => null,
      getRouteStops: async (agency, route) => (agency === 'TTC' && route === '509' ? ROUTE_509_STOPS : []),
      getActiveTrip: async () => activeTrip,
      ...dbModule,
    },
    ...(habit ? { habit } : {}),
  });
}

test('handleTripLog: a misspelled boarding stop starts the trip as typed and asks "Did you mean"', async () => {
  const { handlers, calls, restore } = loadStopTypoHandlers();
  try {
    await handlers.handleTripLog('+14165550840', { userId: 'u840' }, 'Queens Quay / Dan Leslie', '509', null, 'TTC');
  } finally { restore(); }

  assert.equal(calls.createTrip.length, 1);
  assert.equal(calls.createTrip[0].startStopName, 'Queens Quay / Dan Leslie', 'the typed stop is kept until the rider says 1');
  assert.equal(calls.createTrip[0].stop_matched, false);
  assert.equal(calls.createTrip[0].stopTypoQuestion, true);
  const state = calls.setPendingState.find(s => s.type === 'confirm_stop_typo');
  assert.equal(state.field, 'start');
  assert.equal(state.tripId, 'trip_1');
  assert.equal(state.typedStop, 'Queens Quay / Dan Leslie');
  assert.equal(state.stop.stopCode, '13367');
  const reply = calls.sendSmsReply[0].message;
  assert.match(reply, /^Started 509 from Queens Quay \/ Dan Leslie\.\n\nDid you mean Queens Quay W \/ Dan Leckie Way\? Reply 1 to use it\./);
  assert.doesNotMatch(reply, /END 1/);
});

test('handleTripLog: no stop question when nothing on the route is close, or the stop matched', async () => {
  for (const opts of [{ stop: 'Bloor / Yonge', lookup: null }, { stop: 'Union Station', lookup: ROUTE_509_STOPS[3] }]) {
    const { handlers, calls, restore } = loadStopTypoHandlers({ dbModule: { lookupStop: async () => opts.lookup } });
    try {
      await handlers.handleTripLog('+14165550840', { userId: 'u840' }, opts.stop, '509', null, 'TTC');
    } finally { restore(); }
    assert.equal(calls.createTrip.length, 1);
    assert.ok(!calls.setPendingState.some(s => s.type === 'confirm_stop_typo'), opts.stop);
    assert.doesNotMatch(calls.sendSmsReply[0].message, /Did you mean/);
    assert.equal(calls.createTrip[0].stopTypoQuestion, undefined);
  }
});

function activeTrip509(extra = {}) {
  return {
    id: 'trip_509',
    userId: 'u840',
    route: '509',
    direction: null,
    agency: 'TTC',
    startStopName: 'Union Station',
    startStopCode: '10935',
    startTime: { toDate: () => new Date(Date.now() - 12 * 60000) },
    stop_matched: true,
    ...extra,
  };
}

test('handleEndTrip: a misspelled end stop ends the trip as typed and asks "Did you mean"', async () => {
  const { handlers, calls, restore } = loadStopTypoHandlers({ activeTrip: activeTrip509() });
  try {
    await handlers.handleEndTrip('+14165550840', { userId: 'u840' }, 'Queens Quay / Dan Leslie');
  } finally { restore(); }

  const end = calls.docUpdates[0];
  assert.equal(end.endStopName, 'Queens Quay / Dan Leslie');
  assert.equal(end.stop_matched, false);
  const state = calls.setPendingState.find(s => s.type === 'confirm_stop_typo');
  assert.equal(state.field, 'end');
  assert.equal(state.tripId, 'trip_509');
  assert.equal(state.stop.stopName, 'Queens Quay W / Dan Leckie Way');
  const reply = calls.sendSmsReply[0].message;
  assert.match(reply, /^Ended 509 at Queens Quay \/ Dan Leslie .*\n\nDid you mean Queens Quay W \/ Dan Leckie Way\? Reply 1 to use it\.\n\nReply NOTES/s);
});

test('handleEndTrip: no stop question for an unrelated end stop', async () => {
  const { handlers, calls, restore } = loadStopTypoHandlers({ activeTrip: activeTrip509() });
  try {
    await handlers.handleEndTrip('+14165550840', { userId: 'u840' }, 'Bloor / Yonge');
  } finally { restore(); }
  assert.ok(!calls.setPendingState.some(s => s.type === 'confirm_stop_typo'));
  assert.doesNotMatch(calls.sendSmsReply[0].message, /Did you mean/);
});

test('handleEndTrip: END 1 after a stop typo question at START never picks the unshown end-stop list', async () => {
  const { handlers, calls, restore } = endTripWithStoredGuesses(
    [{ stop: 'College Station', confidence: 90, version: '3.6.0' }],
    { stopTypoQuestion: true },
  );
  try {
    await handlers.handleEndTrip('+14165550015', { userId: 'u13' }, '1');
  } finally { restore(); }
  assert.equal(calls.docUpdates.length, 0, 'trip stays open (#448)');
});

/** A small Firestore stand-in holding one trip and its predictionStats. */
function stopTypoDb(trip, stats = []) {
  const writes = { updates: [], adds: [], deletes: [] };
  const db = {
    collection: (name) => ({
      doc: (id) => ({
        get: async () => (name === 'trips' && id === trip.id
          ? { exists: true, id, data: () => ({ ...trip }) }
          : { exists: false, data: () => ({}) }),
        update: async (data) => { writes.updates.push({ name, id, data }); },
        set: async () => {},
        delete: async () => { writes.deletes.push({ name, id }); },
      }),
      add: async (data) => { writes.adds.push({ name, data }); },
      where: (_field, _op, value) => ({
        get: async () => ({
          docs: (name === 'predictionStats' ? stats.filter(s => s.tripId === value) : [])
            .map(s => ({ data: () => s, ref: { name, id: s.id } })),
        }),
      }),
    }),
    runTransaction: async (fn) => fn({ get: (ref) => ref.get(), update: (ref, data) => ref.update(data) }),
    batch: () => {
      const ops = [];
      return {
        delete: (ref) => ops.push(ref),
        update: () => {},
        commit: async () => { ops.forEach(ref => writes.deletes.push({ name: ref.name, id: ref.id })); },
      };
    },
  };
  return { db, writes };
}

const DAN_LECKIE = { stopCode: '13367', stopName: 'Queens Quay W / Dan Leckie Way', id: 'stop_dan_leckie', source: 'manual', hubId: null };

test('applyStopSuggestion END: sets the stop, recomputes stop_matched, re-grades and rebuilds habits', async () => {
  const trip = activeTrip509({
    endStopName: 'Queens Quay / Dan Leslie', endStopCode: null, endTime: new Date(), duration: 12, stop_matched: false,
    endStopPrediction: { stop: 'Queens Quay W / Dan Leckie Way', confidence: 80 },
    backgroundFinalizedAt: new Date(),
  });
  const { db, writes } = stopTypoDb(trip, [
    { id: 'ps_old', tripId: 'trip_509', userId: 'u840', endStopActual: 'Queens Quay / Dan Leslie', endStopHit: false },
  ]);
  let rebuilds = 0;
  const { handlers, calls, restore } = loadStopTypoHandlers({
    dbModule: {
      db,
      lookupStopCheck: async (code, name) => (name === 'Union Station' || code === '13367' ? { status: 'found', stop: {} } : { status: 'notFound', stop: null }),
    },
    habit: { HabitEngine: { rebuild: async () => { rebuilds++; }, load: async () => null, match: () => null, VERSION: '2.0.0' } },
  });
  try {
    await handlers.applyStopSuggestion('+14165550840', { userId: 'u840' }, {
      type: 'confirm_stop_typo', tripId: 'trip_509', field: 'end', typedStop: 'Queens Quay / Dan Leslie', stop: DAN_LECKIE,
    });
  } finally { restore(); }

  const tripUpdate = writes.updates.find(u => u.name === 'trips');
  assert.deepEqual(tripUpdate.data, {
    endStopCode: '13367',
    endStopTypoFrom: 'Queens Quay / Dan Leslie',
    stop_matched: true,
  }, 'linked by code; the typed end stop stays');
  assert.deepEqual(writes.deletes, [{ name: 'predictionStats', id: 'ps_old' }], 'the grade against the typed stop is replaced');
  const regrade = writes.adds.find(a => a.name === 'predictionStats');
  assert.equal(regrade.data.endStopActual, 'Queens Quay W / Dan Leckie Way');
  assert.equal(rebuilds, 1);
  assert.equal(calls.sendSmsReply[0].message, 'End stop set to Queens Quay W / Dan Leckie Way.');
});

test('applyStopSuggestion START: sets the boarding stop and marks it matched', async () => {
  const trip = activeTrip509({ startStopName: 'Queens Quay / Dan Leslie', startStopCode: null, stop_matched: false, stopTypoQuestion: true });
  const { db, writes } = stopTypoDb(trip);
  const lookupStopCheck = async (code) => (code === '13367' ? { status: 'found', stop: DAN_LECKIE } : { status: 'notFound', stop: null });
  const { handlers, calls, restore } = loadStopTypoHandlers({ dbModule: { db, lookupStopCheck } });
  try {
    await handlers.applyStopSuggestion('+14165550840', { userId: 'u840' }, {
      type: 'confirm_stop_typo', tripId: 'trip_509', field: 'start', typedStop: 'Queens Quay / Dan Leslie', stop: DAN_LECKIE,
    });
  } finally { restore(); }

  const tripUpdate = writes.updates.find(u => u.name === 'trips');
  assert.equal(tripUpdate.data.startStopCode, '13367');
  assert.ok(!('startStopName' in tripUpdate.data), 'the typed boarding stop stays');
  assert.deepEqual(tripUpdate.data.stopTypoQuestion, { _op: 'delete' });
  assert.equal(tripUpdate.data.stop_matched, true);
  assert.equal(tripUpdate.data.startStopTypoFrom, 'Queens Quay / Dan Leslie');
  assert.ok(!writes.adds.some(a => a.name === 'predictionStats'), 'nothing to re-grade before the trip ends');
  assert.match(calls.sendSmsReply[0].message, /^Stop set to Queens Quay W \/ Dan Leckie Way\./);
});

test('applyStopSuggestion: a trip that is gone or belongs to someone else is never touched', async () => {
  const { db, writes } = stopTypoDb(activeTrip509({ userId: 'someone_else' }));
  const { handlers, calls, restore } = loadStopTypoHandlers({ dbModule: { db } });
  try {
    await handlers.applyStopSuggestion('+14165550840', { userId: 'u840' }, {
      type: 'confirm_stop_typo', tripId: 'trip_509', field: 'end', stop: DAN_LECKIE,
    });
  } finally { restore(); }
  assert.equal(writes.updates.length, 0);
  assert.match(calls.sendSmsReply[0].message, /expired/);
});

// Fleet / Bathurst as the library stores it: neither record has a direction, and only the
// schedule shows that 13362 is the southbound side (#522).
const fleetMatches = () => [
  { id: 'a', agency: 'TTC', stopCode: '13362', stopName: 'Fleet St at Bathurst St West Side', routes: ['511', '509'], direction: null },
  { id: 'b', agency: 'TTC', stopCode: '4630', stopName: 'Fleet St at Bathurst St', routes: [], direction: null },
];
const southboundOnly13362 = async (_agency, code) => (code === '13362'
  ? { departures: [{ route: '511', departure: 1000, headsign: 'South - 511 Bathurst towards Exhibition' }] }
  : null);

async function startAtFleet({
  matches = fleetMatches, direction = 'Northbound', loadStopService = southboundOnly13362, activeTrip = null,
  dbModule = {},
} = {}) {
  const lookups = [];
  const { handlers, calls, restore } = loadHandlers({
    schedule: { loadStopService },
    dbModule: {
      findMatchingStops: async () => matches(),
      lookupStop: async (...args) => { lookups.push(args); return { ...matches()[0] }; },
      getActiveTrip: async () => activeTrip,
      ...dbModule,
    },
  });
  try {
    await handlers.handleTripLog('+14165550522', { userId: 'u522' }, 'Fleet / Bathurst', '511', direction, 'TTC');
  } finally {
    restore();
  }
  return { calls, lookups };
}

test('boarding stop: 511 Northbound at Fleet / Bathurst uses 4630 without asking (#522)', async () => {
  const { calls } = await startAtFleet();
  assert.equal(calls.setPendingState.length, 0);
  assert.equal(calls.createTrip[0].startStopCode, '4630');
  assert.doesNotMatch(calls.sendSmsReply[0].message, /13362/);
});

test('boarding stop: still asks, listing only stops that fit, when several do (#522)', async () => {
  const { calls } = await startAtFleet({
    matches: () => [...fleetMatches(), { id: 'c', agency: 'TTC', stopCode: '9999', stopName: 'Fleet Loop', routes: ['511'], direction: null }],
  });
  assert.deepEqual(calls.setPendingState[0].stopCandidates.map(c => c.stopCode), ['4630', '9999']);
  assert.match(calls.sendSmsReply[0].message, /stop:\n\n1\. .*\n2\. .*\n\nReply with a number/);
});

test('boarding stop: asks between both when neither the library nor the schedule knows the direction (#522)', async () => {
  const { calls } = await startAtFleet({ loadStopService: async () => null });
  assert.deepEqual(calls.setPendingState[0].stopCandidates.map(c => c.stopCode), ['13362', '4630']);
});

test('boarding stop: when every match is the wrong way, none is picked or offered (#522)', async () => {
  const { calls, lookups } = await startAtFleet({
    // The typo check reads the route's stops with no direction, so it must not run here.
    dbModule: { getRouteStops: async () => [{ stopCode: '1', stopName: 'Fleet / Bathurst' }] },
    matches: () => [
      { id: 'a', agency: 'TTC', stopCode: '1', stopName: 'Fleet / Bathurst', routes: ['511'], direction: 'Southbound' },
      { id: 'b', agency: 'TTC', stopCode: '2', stopName: 'Fleet at Bathurst', routes: ['511'], direction: 'Southbound' },
    ],
  });
  assert.equal(calls.setPendingState.length, 0);
  assert.equal(lookups.length, 0);
  assert.equal(calls.createTrip[0].startStopCode, null);
  assert.equal(calls.createTrip[0].stop_matched, false);
  assert.doesNotMatch(calls.sendSmsReply[0].message, /Did you mean/);
});

test('boarding stop: a new trip held behind an open one also keeps the stop that fits (#522)', async () => {
  const { calls } = await startAtFleet({
    activeTrip: { id: 't1', route: '504', startStopName: 'King', startTime: { toDate: () => new Date() } },
  });
  assert.equal(calls.setPendingState[0].type, 'confirm_start');
  assert.equal(calls.setPendingState[0].newTrip.stopCode, '4630');
});

// College / Bathurst: 506 runs all day, 306 only overnight (#523). Minutes past midnight of the
// service day, so 1800 is 6 AM the next morning.
const collegeService = {
  departures: [
    ...[360, 720, 1020, 1380, 1500].map(departure => ({ route: '506', departure, headsign: null, days: 7 })),
    ...[1530, 1620, 1740].map(departure => ({ route: '306', departure, headsign: null, days: 7 })),
  ],
};
const sunday5pm = Date.parse('2026-12-20T17:00:00-05:00');
const overnight = Date.parse('2026-12-21T03:00:00-05:00');
const changeover = Date.parse('2026-12-21T01:15:00-05:00');

async function photoAtCollege(at, { stopCode = '811', loadStopService = async () => collegeService, dbModule = {} } = {}) {
  const { handlers, calls, restore } = loadHandlers({
    schedule: { loadStopService },
    dbModule,
    gemini: {
      parseStopSignImage: async () => ({ routes: [{ route: '506', agency: 'TTC' }, { route: '306', agency: 'TTC' }], stopCode, stopName: stopCode ? undefined : 'College / Bathurst' }),
    },
  });
  try {
    await handlers.handleMmsTrip('+14165550523', { userId: 'u523' }, 'https://api.twilio.com/2010-04-01/Accounts/ACtest/Messages/MMtest/Media/MEtest', at);
  } finally {
    restore();
  }
  return calls;
}

test('photo route: Sunday 5 PM picks 506 without asking (#523)', async () => {
  const calls = await photoAtCollege(sunday5pm);
  assert.equal(calls.setPendingState.length, 0);
  assert.equal(calls.createTrip[0].route, '506');
});

test('photo route: 306 is not ruled out overnight (#523)', async () => {
  const calls = await photoAtCollege(overnight);
  assert.equal(calls.createTrip[0].route, '306');
});

test('photo route: a real overlap, or an unreadable schedule, still asks (#523)', async () => {
  for (const calls of [
    await photoAtCollege(changeover),
    await photoAtCollege(sunday5pm, { loadStopService: async () => null }),
    await photoAtCollege(sunday5pm, { loadStopService: async () => ({ departures: collegeService.departures.filter(d => d.route === '506') }) }),
  ]) {
    assert.equal(calls.createTrip.length, 0);
    assert.equal(calls.setPendingState[0].type, 'confirm_mms_route');
  }
});

test('photo route: a route that only runs then on other days is not picked (#523)', async () => {
  const weekdaysOnly = { departures: collegeService.departures.map(d => (d.route === '506' ? { ...d, days: 1 } : d)) };
  const calls = await photoAtCollege(sunday5pm, { loadStopService: async () => weekdaysOnly });
  assert.equal(calls.createTrip.length, 0);
  assert.equal(calls.setPendingState[0].type, 'confirm_mms_route');
});

test('photo route: a stop name is checked against every stop it matches (#523)', async () => {
  const calls = await photoAtCollege(sunday5pm, {
    stopCode: null,
    dbModule: { findMatchingStops: async (_name, _agency, route) => (route ? [] : [{ stopCode: '811' }, { stopCode: '812' }]) },
  });
  assert.equal(calls.createTrip[0].route, '506');
});

// Durations are filed under the trip's local start hour, so staleness must look them up there (#527).
// getHours() is stubbed so a server-clock hour can't pass by matching the test machine's time zone.
async function stalenessHour(t, trip) {
  const start = new Date('2026-01-15T17:10:00Z');
  t.mock.method(Date.prototype, 'getHours', () => -1);
  t.mock.method(Date, 'now', () => start.getTime() + 90 * 60000);
  let hour;
  const { restore } = loadHandlers({
    network: { NetworkEngine: { getMedianDuration: (_graph, _stop, h) => { hour = h; return 10; } } },
  });
  try {
    // Already loaded by the handlers above, with their mocked network.
    const { determineStaleness } = require('./lib/trip-staleness');
    const result = await determineStaleness(null, 'u1', {
      route: '1', startStopName: 'Main', startTime: { toDate: () => start }, ...trip,
    });
    assert.equal(result.reason, 'route_aware');
  } finally {
    restore();
  }
  return hour;
}

test('determineStaleness: looks up the start hour in the trip\'s saved time zone (#527)', async (t) => {
  assert.equal(await stalenessHour(t, { agency: 'TTC', timezone: 'America/Edmonton' }), 10);
});

test('determineStaleness: with no saved time zone, uses the agency\'s start hour (#527)', async (t) => {
  assert.equal(await stalenessHour(t, { agency: 'TransLink' }), 9);
});

const newRiderText = async (dbModule, user = { userId: 'u1', email: 'o@example.com' }) => {
  const { handlers, calls, restore } = loadHandlers({ dbModule: { getUserProfile: async () => null, ...dbModule } });
  try {
    await handlers.handleTripLog('+14165550001', user, 'Spadina', '510', null, null, { startTime: 1 });
  } finally { restore(); }
  return calls;
};

test('a new rider\'s first text without an agency uses the agency of their imported rides', async () => {
  const calls = await newRiderText({ getImportedAgencies: async () => ['TTC'] });
  assert.equal(calls.createTrip[0].agency, 'TTC');
});

test('imported rides on several agencies: the one that has the stop wins, else the most ridden', async () => {
  const imported = { getImportedAgencies: async () => ['GO Transit', 'TTC'] };
  const found = await newRiderText({ ...imported, lookupStop: async (code, name, agency) => (agency === 'TTC' ? { id: 's', name, agency } : null) });
  assert.equal(found.createTrip[0].agency, 'TTC');
  const none = await newRiderText({ ...imported, lookupStop: async () => null });
  assert.equal(none.createTrip[0].agency, 'GO Transit');
});

test('nothing says the agency: asks, and keeps the ride until they answer', async () => {
  const calls = await newRiderText({});
  assert.equal(calls.createTrip.length, 0);
  assert.match(calls.sendSmsReply[0].message, /Which agency/);
  const state = calls.setPendingState[0].state || calls.setPendingState[0].payload || calls.setPendingState[0];
  assert.match(JSON.stringify(state), /agency_needed.*510.*Spadina/);
});

test('an unconfirmed number is never answered from the owner\'s imported rides', async () => {
  let read = false;
  const calls = await newRiderText({ getImportedAgencies: async () => { read = true; return ['TTC']; } }, LOCKED_USER);
  assert.equal(read, false);
  assert.equal(calls.createTrip.length, 0);
});

test('END [stop] to "start the new ride?" gives the old ride its stop but no ride time, then starts the new one', async () => {
  const startTime = { toDate: () => new Date(Date.now() - 20 * 60000) };
  const state = {
    activeTrip: { id: 'old', route: '510', direction: null, agency: 'TTC', startStopName: 'Spadina', startTime },
    newTrip: { stopCode: null, stopName: 'King', route: '504', direction: null, agency: 'TTC' },
  };
  const { handlers, calls, restore } = loadHandlers({
    dbModule: { lookupStop: async (code, name) => (name === 'Union' ? { id: 's', stopCode: '9', stopName: 'Union Station', hubId: 'h' } : null) },
  });
  try {
    await handlers.handleConfirmStart('+14165550043', { userId: 'u43', email: 'user@example.com' }, state, null, { stop: 'Union', notes: null });
  } finally { restore(); }
  const saved = JSON.stringify(calls.docUpdates);
  assert.match(saved, /"incomplete":true/);
  assert.match(saved, /"duration":null/);
  assert.match(saved, /"endStopName":"Union Station"/);
  assert.equal(calls.createTrip.length, 1);
  assert.match(calls.sendSmsReply[0].message, /^510 ended at .*\n\nStarted 504 from King/);
});

const goRides = async () => [{ agency: 'GO Transit', route: '88', startStopName: 'Orchard' }];

test('a ride boarded before on another agency is not saved under the usual one', async () => {
  const { handlers, calls } = loadHandlers({
    dbModule: { getRouteRides: goRides, getLastTripAgency: async () => 'TTC' },
  });
  await handlers.handleTripLog('+14165550100', { userId: 'u1', email: 'user@example.com' }, 'Orchard', '88', 'Eastbound', 'TTC');
  assert.equal(calls.createTrip[0].agency, 'GO Transit');
});

test('the start-over question keeps the agency the new ride resolved to', async () => {
  const { handlers, calls } = loadHandlers({
    dbModule: {
      getRouteRides: goRides,
      getActiveTrip: async () => ({ id: 't0', route: '504', startStopName: 'King / Elm', agency: 'TTC', startTime: { toDate: () => new Date() } }),
    },
  });
  await handlers.handleTripLog('+14165550101', { userId: 'u1', email: 'user@example.com' }, 'Orchard', '88', 'Eastbound', 'TTC');
  assert.equal(calls.setPendingState[0].newTrip.agency, 'GO Transit');
});

test('a stop code the usual agency does not have asks which agency', async () => {
  const { handlers, calls } = loadHandlers({
    dbModule: {
      getRouteRides: async () => [{ agency: 'HSR', route: '91', startStopName: 'Oak' }],
      lookupStop: async () => null,
    },
  });
  await handlers.handleTripLog('+14165550102', { userId: 'u1', email: 'user@example.com' }, '99999', '91', null, 'TTC');
  assert.equal(calls.createTrip.length, 0);
  assert.equal(calls.setPendingState[0].type, 'confirm_agency');
  assert.deepEqual(calls.setPendingState[0].agencyOptions, ['HSR', 'TTC']);
});

test('an agency named on a stop sign is not replaced by the rider\'s usual one', async () => {
  const { handlers, calls } = loadHandlers({
    dbModule: { getRouteRides: async () => assert.fail('not consulted') },
    gemini: { parseStopSignImage: async () => ({ routes: [{ route: '88', agency: 'GO Transit' }], stopName: 'Orchard' }) },
  });
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new ArrayBuffer(1) });
  try {
    await handlers.handleMmsTrip('+14165550103', { userId: 'u1', email: 'user@example.com' }, 'https://api.twilio.com/m/1', new Date());
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(calls.createTrip[0].agency, 'GO Transit');
});

test('a sign agency that is only the usual one is still checked against past rides', async () => {
  const { handlers, calls } = loadHandlers({
    dbModule: { getRouteRides: goRides },
    gemini: { parseStopSignImage: async () => ({ routes: [{ route: '88', agency: 'TTC' }], stopName: 'Orchard' }) },
  });
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new ArrayBuffer(1) });
  try {
    await handlers.handleMmsTrip('+14165550104', { userId: 'u1', email: 'user@example.com' }, 'https://api.twilio.com/m/1', new Date());
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(calls.createTrip[0].agency, 'GO Transit');
});

async function photoWithCaption(caption, { dbModule = {}, sign, ai = null } = {}) {
  const harness = loadHandlers({
    dbModule: { lookupStop: async () => null, ...dbModule },
    gemini: { parseStopSignImage: async () => sign },
    claude: { parseWithClaude: async () => ai },
  });
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new ArrayBuffer(1) });
  try {
    await harness.handlers.handleMmsTrip(
      '+14165550110', { userId: 'u1', email: 'user@example.com' }, 'https://api.twilio.com/m/1', new Date(), null, caption,
    );
  } finally {
    global.fetch = originalFetch;
  }
  return harness.calls;
}

const manyRoutes = { routes: [{ route: '7' }, { route: '8' }, { route: '9' }] };
const mallAI = { intent: 'START_TRIP', route: '7', direction: 'Inbound', stop_name: 'Elm Mall' };
const mallStop = { id: 's_mall', stopCode: '12345', stopName: 'Elm Mall' };

test('a caption naming route and stop starts that ride without asking', async () => {
  const calls = await photoWithCaption('Getting on the 7 inbound at Elm Mall', {
    sign: manyRoutes,
    ai: mallAI,
    dbModule: { findMatchingStops: async () => [mallStop], lookupStop: async () => mallStop },
  });
  assert.equal(calls.sendSmsReply.filter(r => /Which route|what stop/.test(r.message)).length, 0);
  assert.deepEqual(
    [calls.createTrip[0].route, calls.createTrip[0].direction, calls.createTrip[0].startStopName],
    ['7', 'Inbound', 'Elm Mall'],
  );
});

test('a caption stop that is not known is asked about, never saved', async () => {
  const calls = await photoWithCaption('Getting on the 7 inbound at Elm Mall', { sign: manyRoutes, ai: mallAI });
  assert.equal(calls.createTrip.length, 0);
  assert.equal(calls.setPendingState[0].type, 'mms_stop_needed');
  assert.deepEqual(calls.setPendingState[0].routeCandidates.map(r => r.route), ['7']);
  assert.equal(calls.setPendingState[0].unrecognized.typed, 'Elm Mall');
  assert.match(calls.sendSmsReply[0].message, /Stop not recognized: Elm Mall/);
});

test('a caption with only a route is not asked for the route again', async () => {
  const calls = await photoWithCaption('7 inbound', { sign: manyRoutes });
  assert.match(calls.sendSmsReply[0].message, /^Got 7 — what stop/);
  assert.equal(calls.setPendingState[0].direction, 'Inbound');
});

test('a caption with route and stop works when the photo shows no routes', async () => {
  const calls = await photoWithCaption('7\n12345\nInbound', { sign: null });
  assert.equal(calls.createTrip[0].route, '7');
});

test('the sign\'s stop code is used when the caption names the same stop', async () => {
  const calls = await photoWithCaption('at Elm Mall', {
    sign: { routes: [{ route: '7' }], stopCode: '12345' },
    ai: { intent: 'OTHER', stop_name: 'Elm Mall' },
    dbModule: { findMatchingStops: async () => [mallStop], lookupStop: async (code) => (code === '12345' ? mallStop : null) },
  });
  assert.equal(calls.createTrip[0].startStopCode, '12345');
});

const stopQuestion = async (dbModule, stopText, routeCandidates = [{ route: '7', agency: 'TTC' }]) => {
  const { handlers } = loadHandlers({ dbModule: { lookupStop: async () => null, ...dbModule } });
  return handlers.namesStop('u1', stopText, routeCandidates, null);
};

test('a sentence is not a stop, even when one unmatched ride was once saved under it', async () => {
  const saved = matched => async () => [{ route: '7', agency: 'TTC', startStopName: 'I Told You Already', stop_matched: matched }];
  assert.equal(await stopQuestion({ getRouteRides: saved(false) }, 'I told you already'), false);
  assert.equal(await stopQuestion({ getRouteRides: saved(true) }, 'I told you already'), true);
});

test('a short bare number is a stop only when it is a known code', async () => {
  assert.equal(await stopQuestion({}, '2'), false);
  assert.equal(await stopQuestion({ lookupStop: async () => mallStop }, '2'), true);
  assert.equal(await stopQuestion({}, '98765'), true);
});

test('a stop known at another agency the rider uses on the route is recognized', async () => {
  const dbModule = {
    getRouteRides: async () => [{ route: '7', agency: 'HSR', startStopName: 'Elsewhere' }],
    findMatchingStops: async (_name, agency) => (agency === 'HSR' ? [mallStop] : []),
  };
  assert.equal(await stopQuestion(dbModule, 'Elm Mall'), true);
});

test('a caption about getting off is not taken as the boarding stop', async () => {
  const calls = await photoWithCaption('getting off at Elm Mall', {
    sign: { routes: [{ route: '7' }] },
    ai: { intent: 'END_TRIP', stop_name: 'Elm Mall' },
  });
  assert.match(calls.sendSmsReply[0].message, /^Got 7 — what stop/);
});

test('a caption giving "Stop 12345" is read as the stop code', async () => {
  const calls = await photoWithCaption('Stop 12345', { sign: { routes: [{ route: '7' }] } });
  assert.equal(calls.createTrip[0].route, '7');
  assert.equal(calls.setPendingState.length, 0);
});

test('a typed caption\'s stop comes before the sign\'s, known or not', async () => {
  const calls = await photoWithCaption('7\nElm Mall', { sign: { routes: [{ route: '7' }], stopCode: '54321' } });
  assert.equal(calls.createTrip[0].startStopName, 'Elm Mall');
});

test('an unknown place in the caption is asked about when the sign has only a name', async () => {
  const calls = await photoWithCaption('at Elm Mall', {
    sign: { routes: [{ route: '7' }], stopName: 'Crossing' },
    ai: { intent: 'OTHER', stop_name: 'Elm Mall' },
  });
  assert.equal(calls.createTrip.length, 0);
  assert.equal(calls.setPendingState[0].unrecognized.typed, 'Elm Mall');
});

test('a sentence over several lines is not read as a typed ride', async () => {
  const calls = await photoWithCaption('Boarding route 7 inbound\nElm Mall\ngreen entrance', {
    sign: { routes: [{ route: '7' }, { route: '8' }] },
    ai: mallAI,
  });
  assert.equal(calls.createTrip.length, 0);
  assert.deepEqual(calls.setPendingState[0].routeCandidates.map(r => r.route), ['7']);
  assert.equal(calls.setPendingState[0].routeCandidates[0].agencyExplicit, undefined);
});

test('route numbers pick a station or street stop only at the TTC', async () => {
  const { narrowStopCandidates } = require('./lib/handlers-utils');
  const candidates = [
    { stopName: 'Elm Station', stopCode: '1', routes: ['1'] },
    { stopName: 'Elm St at Oak Ave', stopCode: '2', routes: ['1'], direction: 'Northbound' },
  ];
  const names = async agency => (await narrowStopCandidates(candidates, '1', null, agency)).map(c => c.stopName);
  assert.deepEqual(await names('TTC'), ['Elm Station']);
  assert.deepEqual(await names('LA Metro'), ['Elm Station', 'Elm St at Oak Ave']);
});

// --- handleTripLog, step by step: what it reads, saves and sends on each path, and in which order ---

// The rider's usual stop here is a typed name that the library knows by a code, so the stop as
// typed and the stop as saved read differently in replies.
const ELM = { id: 'stop_elm', stopCode: '1001', stopName: 'Elm Station', source: 'gtfs' };
const STEP_ENGINE = {
  stopsLibrary: [], networkGraph: null,
  guessEndStop: () => ({ stop: 'Oak Station', confidence: 70 }),
  guessTopEndStops: () => [{ stop: 'Oak Station', confidence: 70 }, { stop: 'Pine Station', confidence: 60 }],
  getEndStopConstraint: () => ({ source: 'topology', legalStops: null }),
  _stopMatch: () => false,
};
const STEP_HABIT = {
  VERSION: '2.0.0',
  load: async () => [],
  match: (habits, stop) => ({ stop, route: '510', direction: 'Westbound', endStop: 'Cedar Station', confidence: 0.8, count: 4 }),
  rebuild: async () => [],
};
const STEP_HABIT_SAVED = {
  stop: 'Elm Station', route: '510', direction: 'Westbound', endStop: 'Cedar Station', confidence: 0.8, count: 4, version: 'habit_v2',
};
const PLAIN_PROMPT = '\n\nEND [stop] to finish. FORGOT if forgot to end.';
const fails = message => async () => { throw new Error(message); };

/** Runs handleTripLog and returns one list of everything it did, in order, plus what it saved and sent. */
async function tripLogSteps({
  user = { userId: 'u1', email: 'rider@example.com' }, stop = 'Elm', route = '510', direction = 'Westbound', agency = 'TTC',
  options = { agencyExplicit: true }, admin = false, dbModule = {}, engine = {}, habit = { match: () => null }, network = {},
  twilio = {}, timezone = async () => 'America/Toronto', stopWrite = async () => {}, constants = {}, overrides = {},
} = {}) {
  const steps = [];
  const errors = [];
  const step = (name, fn) => (...args) => { steps.push(name); return fn(...args); };
  const { handlers, calls, restore } = loadHandlers({
    ...overrides,
    dbModule: {
      getActiveTrip: step('active trip', dbModule.getActiveTrip || (async () => null)),
      lookupStop: step('stop', dbModule.lookupStop || (async () => ELM)),
      getRecentCompletedTrips: step('history', dbModule.getRecentCompletedTrips || (async () => [])),
      getStopsLibrary: step('stops library', async () => []),
      getUserProfile: step('profile', dbModule.getUserProfile || (async () => ({ defaultAgency: 'TTC' }))),
      isEmailAdmin: step('admin', async () => admin),
      getRouteStops: step('route stops', dbModule.getRouteStops || (async () => [])),
      getRoutesAtStop: step('routes at stop', dbModule.getRoutesAtStop || (async () => null)),
      getTripCount: step('trip count', dbModule.getTripCount || (async () => 7)),
      setPendingState: step('question', dbModule.setPendingState || (async (_phone, state) => { calls.setPendingState.push(state); })),
      createTrip: step('save', dbModule.createTrip || (async (trip) => { calls.createTrip.push(trip); return 'trip_1'; })),
      db: {
        collection: name => ({
          doc: id => ({ update: (fields) => { steps.push('teach'); calls.docUpdates.push({ name, id, fields }); return stopWrite(); } }),
        }),
      },
    },
    twilio: {
      sendSmsReply: step('send', async (phone, message, sendOptions) => {
        calls.sendSmsReply.push({ phone, message, options: sendOptions });
        if (twilio.fails) throw new Error('send failed');
      }),
    },
    claude: { lookupAgencyTimezone: step('time zone', timezone) },
    habit: { HabitEngine: { ...STEP_HABIT, ...habit } },
    network: { NetworkEngine: { load: step('network', async () => null), ...network } },
    predict: { PredictionEngine: { ...STEP_ENGINE, ...engine } },
    constants: { PREDICTION_HISTORY_LIMIT: 500, ELIGIBILITY_HISTORY_LIMIT: 100, ML_ENDSTOP_LIVE: false, ...constants },
  });
  const originalError = console.error;
  console.error = (...args) => { errors.push(args[0]); };
  let thrown = null;
  try {
    await handlers.handleTripLog('+14165550900', user, stop, route, direction, agency, options, 'trace');
  } catch (err) {
    thrown = err.message;
  } finally {
    console.error = originalError;
    restore();
  }
  return {
    steps, errors, thrown, trip: calls.createTrip[0], trips: calls.createTrip, questions: calls.setPendingState,
    sent: calls.sendSmsReply.map(({ message, options: sendOptions }) => ({ message, options: sendOptions })), taught: calls.docUpdates,
  };
}

/** The whole trip a start saves when nothing was predicted; `over` is what differs. */
const savedTrip = (over = {}) => ({
  userId: 'u1', route: '510', direction: 'Westbound', startStopCode: '1001', startStopName: 'Elm Station', stop_matched: true,
  sourcePhone: phoneTag('+14165550900'), agency: 'TTC', sentiment: null, tags: [], parsed_by: 'manual', vehicle: null,
  startTime: null, source: null, timing_reliability: null, habitPrediction: null,
  endStopPrediction: null, endStopPredictions: null, endStopPredictionV4: null, endStopPredictionV5: null,
  endStopConstraintSource: 'none', provisionalTransfer: false, provisionalPrevTripId: null, provisionalJourneyConfidence: null,
  needs_review: null, ...over,
});
const OAK = { stop: 'Oak Station', confidence: 70 };
const PINE = { stop: 'Pine Station', confidence: 60 };
// The first profile read is the agency check; the 'history' read after these is the transfer check.
const FIRST_READS = ['active trip', 'profile', 'stop'];
const PREDICTION_READS = ['history', 'stops library', 'profile', 'network', 'admin'];
const ELM_TAUGHT = [{ name: 'stops', id: 'stop_elm', fields: { routes: { _op: 'arrayUnion', vals: ['510'] }, source: 'verified' } }];

test('trip start steps: an open ride asks first, saves nothing and predicts nothing', async () => {
  const startTime = { toDate: () => new Date(Date.now() - 10 * 60000) };
  const activeTrip = { id: 'old', route: '504', direction: 'Eastbound', startStopName: 'Birch', startTime, agency: 'TTC', userId: 'u1' };
  const options = { agencyExplicit: true, sentiment: 'POSITIVE', tags: ['busy'], parsed_by: 'ai', vehicle: '4400' };
  const run = over => tripLogSteps({ options, ...over, dbModule: { getActiveTrip: async () => activeTrip, ...over?.dbModule } });

  const r = await run();
  assert.deepEqual(r.steps, [...FIRST_READS, 'teach', 'network', 'question', 'send']);
  assert.deepEqual(r.questions, [{
    type: 'confirm_start',
    activeTrip: {
      id: 'old', route: '504', direction: 'Eastbound', startStopCode: null, startStopName: 'Birch', startStop: null, startTime, agency: 'TTC',
    },
    newTrip: {
      stopCode: '1001', stopName: 'Elm Station', route: '510', direction: 'Westbound', agency: 'TTC', stopMatched: true,
      sentiment: 'POSITIVE', tags: ['busy'], parsed_by: 'ai', vehicle: '4400',
    },
  }]);
  assert.deepEqual(r.sent, [{
    message: 'You didn\'t end your 504 Eastbound from Birch (started 10 min ago).\n\n' +
      'END [stop] if you know where you got off, or START to skip that. Both start your 510 Westbound from Elm.\n\n' +
      'DISCARD to cancel the 510 Westbound.',
    options: { rideNotSaved: true },
  }]);
  assert.deepEqual(r.taught, ELM_TAUGHT);

  const unmatched = await run({ dbModule: { lookupStop: async () => null } });
  assert.deepEqual(unmatched.steps, [...FIRST_READS, 'network', 'question', 'send']);
  assert.equal(unmatched.questions[0].newTrip.stopMatched, false);
  assert.equal(unmatched.questions[0].newTrip.stopName, 'Elm');

  const notSaved = await run({ dbModule: { setPendingState: fails('question not saved') } });
  assert.equal(notSaved.thrown, 'question not saved');
  assert.deepEqual(notSaved.sent, []);
});

test('trip start steps: a normal start, for an admin and for everyone else', async () => {
  const before = [...FIRST_READS, ...PREDICTION_READS, 'history'];
  const rider = await tripLogSteps({ dbModule: { getTripCount: async () => 100 } });
  assert.deepEqual(rider.steps, [...before, 'teach', 'save', 'time zone', 'trip count', 'send']);
  assert.deepEqual(rider.trip, savedTrip({ endStopPrediction: OAK, endStopConstraintSource: 'topology' }));
  const note = require('./lib/sms-text').achievementNote(100);
  assert.ok(note);
  assert.deepEqual(rider.sent, [{ message: `Started 510 Westbound from 1001.${PLAIN_PROMPT}${note}`, options: undefined }]);
  assert.deepEqual(rider.taught, ELM_TAUGHT);

  const admin = await tripLogSteps({ admin: true, habit: {} });
  assert.deepEqual(admin.steps, [...before, 'teach', 'save', 'time zone', 'trip count', 'send']);
  assert.deepEqual(admin.trip, savedTrip({
    habitPrediction: STEP_HABIT_SAVED, endStopPrediction: OAK, endStopPredictions: [OAK, PINE], endStopConstraintSource: 'topology',
  }));
  assert.deepEqual(admin.sent, [{
    message: `Started 510 Westbound from 1001.\n\nWhere to?\n1. Cedar Station\n2. Oak Station\n\nEND 1, or END 2 to end.${PLAIN_PROMPT}`,
    options: { endButtons: 2 },
  }]);
});

test('trip start steps: an unconfirmed number reads nothing of the owner\'s', async () => {
  const r = await tripLogSteps({ user: LOCKED_USER, admin: true, habit: {}, dbModule: { lookupStop: async () => null } });
  assert.deepEqual(r.steps, ['active trip', 'stop', 'save', 'time zone', 'send']);
  assert.deepEqual(r.trip, savedTrip({ startStopCode: null, startStopName: 'Elm', stop_matched: false }));
  assert.deepEqual(r.sent, [{ message: `Started 510 Westbound from Elm.${PLAIN_PROMPT}`, options: undefined }]);
});

// What was worked out before a prediction step fails is still saved and still shapes the reply.
test('trip start steps: predictions failing partway keep everything found before the failure', async () => {
  // A GO ride by a TTC rider: "via GO Transit" shows that their usual agency was already known.
  const go = { agency: 'GO Transit', admin: true, habit: {} };
  const started = 'Started 510 Westbound from 1001';
  const habitOnly = `\n\nHeading to Cedar Station? END 1 to end.${PLAIN_PROMPT}`;
  const habitPrediction = STEP_HABIT_SAVED;
  const cases = [
    ['the first reads', { dbModule: { getRecentCompletedTrips: fails('x') } },
      {}, `${started}.${PLAIN_PROMPT}`],
    ['the habit', { habit: { match: () => { throw new Error('x'); } } },
      {}, `${started} via GO Transit.${PLAIN_PROMPT}`],
    ['the line\'s stops', { engine: { getEndStopConstraint: () => { throw new Error('x'); } } },
      { habitPrediction }, `${started} via GO Transit.${habitOnly}`],
    ['the end-stop guess', { engine: { guessEndStop: () => { throw new Error('x'); } } },
      { habitPrediction, endStopConstraintSource: 'topology' }, `${started} via GO Transit.${habitOnly}`],
    ['the top guesses', { engine: { guessTopEndStops: () => { throw new Error('x'); } } },
      { habitPrediction, endStopConstraintSource: 'topology' }, `${started} via GO Transit.${habitOnly}`],
  ];
  for (const [name, broken, fields, message] of cases) {
    const r = await tripLogSteps({ ...go, ...broken, dbModule: { getRouteStops: async () => [{ stopName: 'Oak Station' }], ...broken.dbModule } });
    assert.equal(r.thrown, null, name);
    assert.deepEqual(r.errors, ['Error generating prediction at trip start:'], name);
    assert.deepEqual(r.trip, savedTrip({ agency: 'GO Transit', ...fields }), name);
    assert.deepEqual(r.sent, [{ message, options: fields.habitPrediction ? { endButtons: 1 } : undefined }], name);
    assert.deepEqual(r.steps.slice(-5), ['teach', 'save', 'time zone', 'trip count', 'send'], name);
  }
});

test('trip start steps: a transfer and model guesses found before the V3 guess fails are still saved', async () => {
  const last = { id: 'leg1', route: '504', agency: 'TTC', endTime: new Date(), endStopName: 'Elm Station' };
  const spies = mlSpies();
  const r = await tripLogSteps({
    dbModule: { getRecentCompletedTrips: async () => [last] },
    engine: { guessEndStop: () => { throw new Error('x'); } },
    constants: { ML_ENDSTOP_LIVE: true },
    overrides: {
      transfer: { TransferEngine: { score: () => 0.9 } }, eligibility: ML_ELIGIBLE, predictV4: spies.predictV4, predictV5: spies.predictV5,
    },
  });
  assert.deepEqual(r.errors, ['Error generating prediction at trip start:']);
  assert.equal(r.trip.endStopPredictionV4.stop, 'Bathurst');
  assert.equal(r.trip.endStopPredictionV5.stop, 'Strachan');
  const { endStopPredictionV4, endStopPredictionV5 } = r.trip;
  assert.deepEqual(r.trip, savedTrip({
    endStopConstraintSource: 'topology', endStopPredictionV4, endStopPredictionV5,
    provisionalTransfer: true, provisionalPrevTripId: 'leg1', provisionalJourneyConfidence: 0.9,
  }));
});

// A route typo ("51" for 510) at a stop where the rider always takes the 510.
const typoStart = ({ dbModule, ...over } = {}) => tripLogSteps({
  route: '51', direction: null, admin: true, engine: { _stopMatch: (a, b) => a === b },
  dbModule: {
    getRecentCompletedTrips: async () => routeTypoHistory().map(trip => ({ ...trip, startStopName: 'Elm Station' })),
    getRoutesAtStop: async () => ['510'], ...dbModule,
  },
  ...over,
});

test('trip start steps: the route typo question', async () => {
  const r = await typoStart();
  assert.deepEqual(r.steps, [
    ...FIRST_READS, ...PREDICTION_READS, 'history', 'routes at stop', 'save', 'time zone', 'question', 'trip count', 'send',
  ]);
  assert.deepEqual(r.trip, savedTrip({
    route: '51', direction: null, endStopPrediction: OAK, endStopPredictions: [OAK, PINE], endStopConstraintSource: 'topology', routeTypoQuestion: true,
  }));
  assert.deepEqual(r.questions, [{
    type: 'confirm_route', tripId: 'trip_1', routeOptions: ['510', '51'], textedRoute: '51', direction: null, agency: 'TTC',
    stopId: 'stop_elm', stopSource: 'gtfs',
  }]);
  assert.deepEqual(r.sent, [{
    message: 'Started 51 from 1001.\n\nDid you mean 510?\n1. Route 510\n2. Route 51\nReply with a number to set the route, or ignore to keep 51.',
    options: undefined,
  }]);
  assert.deepEqual(r.taught, []);

  // With no trip id there is nothing the question could change, so the normal reply goes out.
  const noId = await typoStart({ dbModule: { createTrip: async () => null } });
  assert.deepEqual(noId.questions, []);
  assert.match(noId.sent[0].message, /^Started 51 from 1001\.\n\nWhere to\?\n1\. Oak Station/);
});

test('trip start steps: a failed read of the stop\'s routes drops only the typo question', async () => {
  const r = await typoStart({ dbModule: { getRoutesAtStop: fails('x') } });
  assert.deepEqual(r.errors, ['Error generating prediction at trip start:']);
  assert.deepEqual(r.questions, []);
  assert.equal(r.trip.routeTypoQuestion, undefined);
  assert.deepEqual(r.trip.endStopPredictions, [OAK, PINE]);
  assert.deepEqual(r.sent[0].options, { endButtons: 2 });
  assert.equal(r.taught.length, 1, 'with no question open, the stop learns the route');
});

// Two stops spelled equally close: only the rider's own rides can pick one.
const TWIN_STOPS = [
  { id: 'twin_1', stopCode: '501', stopName: 'Maple St at Willow St' },
  { id: 'twin_2', stopCode: '502', stopName: 'Maple St at Willow St' },
];
const twinRides = [1, 2, 3].map(() => ({ route: '510', agency: 'TTC', startStopCode: '502' }));

test('trip start steps: the stop typo question, using rides already read even when predictions failed after that', async () => {
  const before = [...FIRST_READS, ...PREDICTION_READS];
  const after = ['route stops', 'save', 'time zone', 'question', 'trip count', 'send'];
  for (const [habit, reads, fields] of [
    [{ match: () => null }, [...before, 'history', ...after], { endStopPrediction: OAK, endStopConstraintSource: 'topology' }],
    [{ match: () => { throw new Error('x'); } }, [...before, ...after], {}],
  ]) {
    const r = await tripLogSteps({
      stop: 'Maple / Wilow', habit,
      dbModule: { lookupStop: async () => null, getRecentCompletedTrips: async () => twinRides, getRouteStops: async () => TWIN_STOPS },
    });
    assert.deepEqual(r.steps, reads);
    assert.deepEqual(r.trip, savedTrip({ startStopCode: null, startStopName: 'Maple / Wilow', stop_matched: false, stopTypoQuestion: true, ...fields }));
    assert.deepEqual(r.questions, [{
      type: 'confirm_stop_typo', tripId: 'trip_1', field: 'start', typedStop: 'Maple / Wilow',
      stop: { stopCode: '502', stopName: 'Maple St at Willow St', id: 'twin_2', source: null, hubId: null },
      route: '510', direction: 'Westbound', agency: 'TTC',
    }]);
    assert.equal(r.sent.length, 1);
    assert.match(r.sent[0].message, /^Started 510 Westbound from Maple \/ Wilow\.\n\nDid you mean .+\? Reply 1 to use it\.\n\nEND \[stop\] to finish\. FORGOT if forgot to end\.$/);
    assert.equal(r.sent[0].options, undefined);
  }
});

test('trip start steps: a ride that can\'t be saved says so once and asks nothing', async () => {
  for (const start of [tripLogSteps, typoStart]) {
    const r = await start({ dbModule: { createTrip: fails('x') } });
    assert.equal(r.steps.at(-2), 'save');
    assert.equal(r.steps.at(-1), 'send');
    assert.ok(!r.steps.includes('time zone') && !r.steps.includes('trip count'));
    assert.deepEqual(r.errors, ['createTrip failed']);
    assert.deepEqual(r.questions, []);
    assert.deepEqual(r.sent, [{ message: 'Could not start your trip. Please try again.', options: { rideNotSaved: true } }]);
  }
});

test('trip start steps: background work never holds up or breaks the reply, and a failed send is only logged', { timeout: 30000 }, async () => {
  const never = () => new Promise(() => {});
  for (const background of [never, fails('x')]) {
    const r = await tripLogSteps({ timezone: background, stopWrite: background });
    assert.equal(r.thrown, null);
    assert.equal(r.sent.length, 1);
    assert.deepEqual(r.errors, []);
  }
  for (const start of [tripLogSteps, typoStart]) {
    const r = await start({ twilio: { fails: true } });
    assert.equal(r.thrown, null);
    assert.equal(r.sent.length, 1);
    assert.deepEqual(r.errors, ['sendSmsReply failed after createTrip — trip created but user not notified']);
  }
});

test('trip start steps: a question that can\'t be saved after the ride fails the same way, with no reply', async () => {
  const r = await typoStart({ dbModule: { setPendingState: fails('question not saved') } });
  assert.equal(r.thrown, 'question not saved');
  assert.equal(r.trips.length, 1);
  assert.deepEqual(r.sent, []);
});
