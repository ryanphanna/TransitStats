/**
 * Dispatcher regression tests for idempotency and duplicate handling.
 * Run with: node test_dispatcher.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function buildHarness({
  idempotent = false,
  contentDuplicate = false,
  rateLimited = false,
  parseEndTripResult = null,
  user = { userId: 'user_1' },
  shouldRespondToUnknown = false,
  pendingState = null,
  pendingByPhone = null,
  singleLineTrip = null,
  handlers: handlerOverrides = {},
  tripDocs = {},
  stopCheck = async (code) => (code ? { status: 'found', stop: { stopCode: code, hubId: null } } : { status: 'notFound', stop: null }),
  aiResult = null,
  codeEmailFails = false,
  realParsing = false,
} = {}) {
  const calls = {
    checkIdempotency: 0,
    checkContentDuplicate: 0,
    released: [],
    endTripStops: [],
    handleEndTrip: 0,
    handleTripLog: 0,
    aiTexts: [],
    savedForReview: [],
    handleQuery: 0,
    handleAddNotes: [],
    handleMmsTrip: [],
    sendSmsReply: [],
    setPendingState: [],
    clearPendingState: 0,
    handleTripLogArgs: [],
    unknownSender: [],
    optOuts: [],
    optOutDeletes: [],
    confirmations: [],
    handleDiscard: 0,
    handleStatus: 0,
    dbUpdates: [],
    dbDeletes: [],
  };

  const handlers = {
    handleHelp: async () => {},
    handleRegister: async () => {},
    handleStatus: async () => { calls.handleStatus++; },
    handleStatsCommand: async () => {},
    handleIncomplete: async () => {},
    handleDiscard: async () => { calls.handleDiscard++; },
    handleUnlink: async () => {},
    handleAddNotes: async (phoneNumber, userData, notes) => {
      calls.handleAddNotes.push({ phoneNumber, userData, notes });
    },
    handleMmsTrip: async (phoneNumber, userData, mediaUrl, receivedAt) => {
      calls.handleMmsTrip.push({ phoneNumber, userData, mediaUrl, receivedAt });
    },
    handleTripLog: async (...args) => {
      calls.handleTripLog++;
      calls.handleTripLogArgs.push(args);
    },
    handleEndTrip: async (_p, _u, stop) => { calls.handleEndTrip++; calls.endTripStops.push(stop); },
    handleQuery: async () => { calls.handleQuery++; },
    fillPredictions: async () => {},
    scheduledRoute: async () => null,
    namesStop: async () => true,
    handleConfirmStart: async () => {},
    handleVerificationCode: async () => {},
    ...handlerOverrides,
  };

  const dbModule = {
    isRateLimited: async () => rateLimited,
    checkIdempotency: async () => {
      calls.checkIdempotency++;
      return idempotent;
    },
    releaseDedupeMarkers: async (...args) => { calls.released.push(args); },
    forgetEarlierTexts: async (...args) => { calls.forgotten = (calls.forgotten || []).concat([args]); },
    checkContentDuplicate: async () => {
      calls.checkContentDuplicate++;
      return contentDuplicate;
    },
    getFirestore: () => ({
      collection: () => ({
        doc: () => ({
          get: async () => ({ exists: false }),
        }),
      }),
    }),
    getPendingState: async (phone) => (pendingByPhone ? (pendingByPhone[phone] || null) : pendingState),
    getUserByPhone: async () => user,
    getUserProfile: async () => ({ defaultAgency: 'TTC' }),
    isEmailAdmin: async () => false,
    shouldRespondToUnknown: async () => shouldRespondToUnknown,
    clearPendingState: async () => { calls.clearPendingState++; },
    setPendingState: async (_phoneNumber, state) => { calls.setPendingState.push(state); },
    lookupStopCheck: stopCheck,
    db: {
      runTransaction: async (fn) => fn({
        get: (ref) => ref.get(),
        update: (ref, data) => ref.update(data),
      }),
      collection: (name) => ({
        add: async (data) => { if (data.needs_review) calls.savedForReview.push(data); },
        doc: (id) => ({
          get: async () => (name === 'trips' && tripDocs[id]
            ? { exists: true, id, data: () => ({ ...tripDocs[id] }) }
            : { exists: false, data: () => ({}) }),
          update: async (data) => { calls.dbUpdates.push({ collection: name, id, data }); },
          delete: async () => {
            calls.dbDeletes.push({ collection: name, id });
            if (name === 'smsOptOuts') calls.optOutDeletes.push(id);
          },
        }),
      }),
    },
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
  };

  const twilio = {
    sendSmsReply: async (phoneNumber, message) => {
      calls.sendSmsReply.push({ phoneNumber, message });
    },
    getTwilioPhoneNumber: () => '+19999999999',
  };

  const gemini = {
    constructStopInput: result => result?.stop_id || result?.stop_name || null,
  };

  const claude = {
    parseWithClaude: async (body) => { calls.aiTexts.push(body); return aiResult; },
  };

  const parsing = realParsing ? require('./lib/parsing') : {
    parseMultiLineTripFormat: (body) => { calls.parsedRide = body; return null; },
    parseSingleLineTripFormat: () => singleLineTrip,
    parseCasualTripFormat: () => null,
    routeReadsAsSentence: require('./lib/parsing').routeReadsAsSentence,
    readEndText: body => parseEndTripResult || require('./lib/parsing').readEndText(body),
  };

  const utils = {
    isValidRoute: () => true,
    normalizeDirection: (v) => v,
    getRouteDisplay: (route, dir) => (dir ? `${route} ${dir}` : `${route}`),
    getStopDisplay: (code, name, fallback) => code || name || fallback || 'Unknown',
    normalizeAgency: (v) => v,
  };

  const logger = {
    info: () => {},
    error: () => {},
  };

  const dispatcherPath = require.resolve('./lib/dispatcher');
  delete require.cache[dispatcherPath];

  const originalLoad = Module._load;
  const patchedLoad = function patchedLoad(request, parent, isMain) {
    if (parent && parent.id === dispatcherPath) {
      if (request === './db') return dbModule;
      if (request === './twilio') return twilio;
      if (request === './gemini') return gemini;
      if (request === './claude') return claude;
      if (request === './parsing') return parsing;
      if (request === './utils') return utils;
      if (request === './handlers') return handlers;
      if (request === './logger') return logger;
      if (request === './sms-invite') {
        return {
          createInviteHandlers: () => ({
            handleUnknownSender: async (phone) => { calls.unknownSender.push(phone); },
            startPhoneConfirmation: async (phone, email) => { calls.confirmations.push([phone, email]); return !codeEmailFails; },
            markOptedOut: async (phone, reason) => { calls.optOuts.push([phone, reason]); },
          }),
        };
      }
      if (request === 'firebase-admin/auth') return { getAuth: () => ({}) };
    }
    return originalLoad(request, parent, isMain);
  };
  Module._load = patchedLoad;

  let realDispatch;
  try {
    ({ dispatch: realDispatch } = require('./lib/dispatcher'));
  } finally {
    Module._load = originalLoad;
  }

  const dispatch = async (...args) => {
    Module._load = patchedLoad;
    try {
      return await realDispatch(...args);
    } finally {
      Module._load = originalLoad;
    }
  };

  return { dispatch, calls };
}

test('dispatcher: duplicate MessageSid short-circuits before content dedup', async () => {
  const { dispatch, calls } = buildHarness({ idempotent: true, contentDuplicate: true });
  await dispatch('+14165551234', 'END Union', 'SM_DUPLICATE');

  assert.equal(calls.checkIdempotency, 1);
  assert.equal(calls.checkContentDuplicate, 0);
  assert.equal(calls.handleEndTrip, 0);
  assert.equal(calls.handleTripLog, 0);
  assert.equal(calls.handleQuery, 0);
});

test('dispatcher: END command bypasses content dedup and reaches end handler', async () => {
  const { dispatch, calls } = buildHarness({
    contentDuplicate: true,
    parseEndTripResult: { isEnd: true, stop: 'Union Station', notes: null },
  });
  await dispatch('+14165551234', 'END\nUnion Station', 'SM_END_1');

  assert.equal(calls.checkIdempotency, 1);
  assert.equal(calls.checkContentDuplicate, 0);
  assert.equal(calls.handleEndTrip, 1);
  assert.equal(calls.handleTripLog, 0);
});

test('dispatcher: single-line END [stop] also bypasses content dedup', async () => {
  const { dispatch, calls } = buildHarness({
    contentDuplicate: true,
    parseEndTripResult: null,
  });
  await dispatch('+14165551234', 'END College / Spadina', 'SM_END_2');

  assert.equal(calls.checkContentDuplicate, 0);
  assert.equal(calls.handleEndTrip, 1);
  assert.equal(calls.handleTripLog, 0);
});

test('dispatcher: non-END duplicate content is dropped before parsing', async () => {
  const { dispatch, calls } = buildHarness({
    contentDuplicate: true,
    parseEndTripResult: null,
  });
  await dispatch('+14165551234', '510 Spadina North', 'SM_DUP_CONTENT');

  assert.equal(calls.checkIdempotency, 1);
  assert.equal(calls.checkContentDuplicate, 1);
  assert.equal(calls.handleEndTrip, 0);
  assert.equal(calls.handleTripLog, 0);
  assert.equal(calls.handleQuery, 0);
});

test('dispatcher: NOTES command routes note text to add-notes handler', async () => {
  const { dispatch, calls } = buildHarness();
  await dispatch('+14165551234', 'NOTES train was packed', 'SM_NOTES_1');

  assert.equal(calls.handleAddNotes.length, 1);
  assert.equal(calls.handleAddNotes[0].phoneNumber, '+14165551234');
  assert.equal(calls.handleAddNotes[0].userData.userId, 'user_1');
  assert.equal(calls.handleAddNotes[0].notes, 'train was packed');
  assert.equal(calls.handleTripLog, 0);
  assert.equal(calls.handleEndTrip, 0);
});

test('dispatcher: multiline NOTES command routes note text to add-notes handler', async () => {
  const { dispatch, calls } = buildHarness();
  await dispatch('+14165551234', 'NOTES\nIt Was A Bus Replacement.', 'SM_NOTES_2');

  assert.equal(calls.handleAddNotes.length, 1);
  assert.equal(calls.handleAddNotes[0].phoneNumber, '+14165551234');
  assert.equal(calls.handleAddNotes[0].userData.userId, 'user_1');
  assert.equal(calls.handleAddNotes[0].notes, 'It Was A Bus Replacement.');
  assert.equal(calls.handleTripLog, 0);
  assert.equal(calls.handleEndTrip, 0);
});

test('dispatcher: MMS from known user triggers Snap-to-Start handler', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'user_mms' },
  });
  await dispatch('+14165551234', '', 'SM_MMS_1', { numMedia: 1, mediaUrl: 'https://example.com/stop.jpg' });

  assert.equal(calls.handleMmsTrip.length, 1);
  assert.equal(calls.handleMmsTrip[0].phoneNumber, '+14165551234');
  assert.equal(calls.handleMmsTrip[0].userData.userId, 'user_mms');
  assert.equal(calls.handleMmsTrip[0].mediaUrl, 'https://example.com/stop.jpg');
  assert.equal(typeof calls.handleMmsTrip[0].receivedAt, 'number');
  assert.equal(calls.sendSmsReply.length, 0);
});

test('dispatcher: MMS from an unlinked number goes to invite handling, not trip logging', async () => {
  const { dispatch, calls } = buildHarness({ user: null });
  await dispatch('+14165550000', '', 'SM_MMS_2', { numMedia: 1, mediaUrl: 'https://example.com/stop.jpg' });

  assert.equal(calls.handleMmsTrip.length, 0);
  assert.deepEqual(calls.unknownSender, ['+14165550000']);
  assert.equal(calls.setPendingState.length, 0);
});

test('dispatcher: a text from an unlinked number goes to invite handling', async () => {
  const { dispatch, calls } = buildHarness({ user: null });
  await dispatch('+14165550001', '504 King to Spadina', 'SM_UNKNOWN_1');

  assert.deepEqual(calls.unknownSender, ['+14165550001']);
  assert.equal(calls.handleTripLog, 0);
});

test('dispatcher: STOP from an unlinked number records an opt-out and sends nothing', async () => {
  const { dispatch, calls } = buildHarness({ user: null });
  await dispatch('+14165550002', 'stop', 'SM_UNKNOWN_STOP');

  assert.deepEqual(calls.optOuts, [['+14165550002', 'inbound-keyword']]);
  assert.equal(calls.unknownSender.length, 0);
  assert.equal(calls.sendSmsReply.length, 0);
});

test('dispatcher: START / UNSTOP from a linked number clears the opt-out and carries on', async () => {
  const { dispatch, calls } = buildHarness({ user: { userId: 'u1' } });
  await dispatch('+14165550003', 'UNSTOP', 'SM_LINKED_UNSTOP');
  assert.deepEqual(calls.optOutDeletes, ['+14165550003']);
});

test('dispatcher: STOP / STOPALL from a linked number record an opt-out; other words do not', async () => {
  const { dispatch, calls } = buildHarness({ user: { userId: 'u1' } });
  await dispatch('+14165550004', 'stop', 'SM_LINKED_STOP');
  await dispatch('+14165550004', 'STOPALL', 'SM_LINKED_STOPALL');
  await dispatch('+14165550004', 'unsubscribe', 'SM_LINKED_UNSUB');
  assert.deepEqual(calls.optOuts, [['+14165550004', 'inbound-keyword'], ['+14165550004', 'inbound-keyword']]);
});

test('dispatcher: STARTUP and START also clear the opt-out', async () => {
  const { dispatch, calls } = buildHarness({ user: { userId: 'u1' } });
  await dispatch('+14165550005', 'startup', 'SM_STARTUP');
  assert.deepEqual(calls.optOutDeletes, ['+14165550005']);
});

test('dispatcher: YES and padded opt-in words also clear the opt-out', async () => {
  for (const body of ['yes', ' START ', 'Unstop ']) {
    const { dispatch, calls } = buildHarness({ user: { userId: 'u1' } });
    await dispatch('+14165550005', body, `SM_OPTIN_${body.trim()}`);
    assert.deepEqual(calls.optOutDeletes, ['+14165550005'], body);
  }
});

test('dispatcher: opt-in and opt-out are recorded even when the message is then dropped', async () => {
  for (const flags of [{ rateLimited: true }, { idempotent: true }, { contentDuplicate: true }]) {
    const label = Object.keys(flags)[0];
    const optIn = buildHarness({ user: { userId: 'u1' }, ...flags });
    await optIn.dispatch('+14165550005', 'START', `SM_IN_${label}`);
    assert.deepEqual(optIn.calls.optOutDeletes, ['+14165550005'], label);

    const optOut = buildHarness({ user: null, ...flags });
    await optOut.dispatch('+14165550005', 'STOP', `SM_OUT_${label}`);
    assert.deepEqual(optOut.calls.optOuts, [['+14165550005', 'inbound-keyword']], label);
  }
});

test('dispatcher: a bare STOP/STOPALL from a linked rider is bookkeeping only (no trip action, no reply)', async () => {
  for (const body of ['STOP', ' stop ', 'StopAll']) {
    const { dispatch, calls } = buildHarness({
      user: { userId: 'u1' },
      parseEndTripResult: { isEnd: true, stop: null, notes: null },
    });
    await dispatch('+14165550006', body, `SM_BARE_${body.trim()}`);
    assert.equal(calls.handleEndTrip, 0, `${body} must not end a trip`);
    assert.equal(calls.sendSmsReply.length, 0, `${body} must not get a reply`);
    assert.equal(calls.optOuts.length, 1);
  }
});

test('dispatcher: bare STOP while a stop choice is pending does not answer the prompt or reply', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u1' },
    pendingState: {
      type: 'mms_stop_needed',
      routeCandidates: [{ route: '510', agency: 'TTC' }],
      defaultAgency: 'TTC',
      receivedAt: 1710000000123,
    },
  });
  await dispatch('+14165550006', 'STOP', 'SM_STOP_PENDING');
  assert.equal(calls.sendSmsReply.length, 0);
  assert.equal(calls.clearPendingState, 0);
  assert.equal(calls.handleEndTrip, 0);
});

test('dispatcher: "STOP <stop>" still ends a trip', async () => {
  const { dispatch, calls } = buildHarness({ user: { userId: 'u1' }, parseEndTripResult: null });
  await dispatch('+14165550006', 'STOP Union Station', 'SM_STOP_STOP');
  assert.equal(calls.handleEndTrip, 1);
  assert.equal(calls.optOuts.length, 0);
});

test('dispatcher: mms_stop_needed single route uses stop reply and preserves receivedAt', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'user_mms_followup' },
    pendingState: {
      type: 'mms_stop_needed',
      routeCandidates: [{ route: '510', agency: 'TTC' }],
      defaultAgency: 'TTC',
      receivedAt: 1710000000123,
    },
  });

  await dispatch('+14165557777', 'Spadina / College', 'SM_MMS_FOLLOWUP_1');

  assert.equal(calls.clearPendingState, 1);
  assert.equal(calls.handleTripLog, 1);
  const [, , stopInput, route, direction, agency, options] = calls.handleTripLogArgs[0];
  assert.equal(stopInput, 'Spadina / College');
  assert.equal(route, '510');
  assert.equal(direction, null);
  assert.equal(agency, 'TTC');
  assert.deepEqual(options, {
    parsed_by: 'mms',
    startTime: 1710000000123,
    source: 'mms',
    timing_reliability: 'approximate',
  });
});

test('dispatcher: mms_stop_needed multiple routes sets confirm_mms_route pending state', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'user_mms_followup' },
    pendingState: {
      type: 'mms_stop_needed',
      routeCandidates: [{ route: '510', agency: 'TTC' }, { route: '310', agency: 'TTC' }],
      defaultAgency: 'TTC',
      receivedAt: 1710000000456,
    },
  });

  await dispatch('+14165557777', 'Spadina / College', 'SM_MMS_FOLLOWUP_2');

  assert.equal(calls.handleTripLog, 0);
  assert.equal(calls.setPendingState.length, 1);
  assert.equal(calls.setPendingState[0].type, 'confirm_mms_route');
  assert.equal(calls.setPendingState[0].stopInput, 'Spadina / College');
  assert.equal(calls.setPendingState[0].receivedAt, 1710000000456);
  assert.equal(calls.sendSmsReply.length, 1);
  assert.match(calls.sendSmsReply[0].message, /Which route\?/i);
});

test('dispatcher: confirm_mms_route selection starts trip with preserved timing metadata', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'user_mms_followup' },
    pendingState: {
      type: 'confirm_mms_route',
      stopInput: 'Spadina / College',
      routeCandidates: [{ route: '510', agency: 'TTC' }, { route: '310', agency: 'TTC' }],
      defaultAgency: 'TTC',
      receivedAt: 1710000000789,
    },
  });

  await dispatch('+14165557777', '2', 'SM_MMS_FOLLOWUP_3');

  assert.equal(calls.clearPendingState, 1);
  assert.equal(calls.handleTripLog, 1);
  const [, , stopInput, route, direction, agency, options] = calls.handleTripLogArgs[0];
  assert.equal(stopInput, 'Spadina / College');
  assert.equal(route, '310');
  assert.equal(direction, null);
  assert.equal(agency, 'TTC');
  assert.deepEqual(options, {
    parsed_by: 'mms',
    startTime: 1710000000789,
    source: 'mms',
    timing_reliability: 'approximate',
  });
});

function mmsRouteState(overrides = {}) {
  return {
    type: 'confirm_mms_route',
    stopInput: 'Spadina / College',
    routeCandidates: [{ route: '510', agency: 'TTC' }, { route: '310', agency: 'TTC' }],
    defaultAgency: 'TTC',
    receivedAt: 1710000000789,
    ...overrides,
  };
}

test('dispatcher: confirm_mms_route reply naming a listed route picks it', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_mms_name' },
    pendingState: mmsRouteState(),
  });

  await dispatch('+14165557777', ' 310 ', 'SM_MMS_ROUTE_NAME');

  assert.equal(calls.handleTripLog, 1);
  const [, , stopInput, route, direction, agency] = calls.handleTripLogArgs[0];
  assert.equal(stopInput, 'Spadina / College');
  assert.equal(route, '310');
  assert.equal(direction, null);
  assert.equal(agency, 'TTC');
});

test('dispatcher: confirm_mms_route route name match ignores case', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_mms_name_case' },
    pendingState: mmsRouteState({
      routeCandidates: [{ route: 'Blue', agency: 'TTC' }, { route: '510', agency: 'TTC' }],
    }),
  });

  await dispatch('+14165557777', ' blue ', 'SM_MMS_ROUTE_NAME_CASE');

  assert.equal(calls.handleTripLog, 1);
  assert.equal(calls.handleTripLogArgs[0][3], 'Blue');
});

test('dispatcher: confirm_mms_route position wins over a route name', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_mms_position' },
    pendingState: mmsRouteState({
      routeCandidates: [{ route: '2', agency: 'TTC' }, { route: '510', agency: 'TTC' }],
    }),
  });

  await dispatch('+14165557777', '2', 'SM_MMS_ROUTE_POSITION');

  assert.equal(calls.handleTripLog, 1);
  assert.equal(calls.handleTripLogArgs[0][3], '510', 'position 2, not the route named "2"');
});

test('dispatcher: confirm_mms_route low-numbered branch is a route, and "2 King" is still position 2', async () => {
  const routeCandidates = [{ route: '2A', agency: 'MiWay' }, { route: '510', agency: 'TTC' }];
  for (const [body, expected] of [['2A', '2A'], ['2 King', '510']]) {
    const { dispatch, calls } = buildHarness({
      user: { userId: 'u_mms_low_branch' },
      pendingState: mmsRouteState({ routeCandidates }),
    });
    await dispatch('+14165557777', body, `SM_MMS_LOW_${expected}`);
    assert.equal(calls.handleTripLogArgs[0][3], expected, body);
  }
});

test('dispatcher: confirm_mms_route branch reply keeps the rider branch', async () => {
  for (const body of ['510A', '510a']) {
    const { dispatch, calls } = buildHarness({
      user: { userId: 'u_mms_branch' },
      pendingState: mmsRouteState(),
    });
    await dispatch('+14165557777', body, `SM_MMS_ROUTE_BRANCH_${body}`);
    assert.equal(calls.handleTripLog, 1, body);
    assert.equal(calls.handleTripLogArgs[0][3], '510A', body);
    assert.equal(calls.handleTripLogArgs[0][5], 'TTC', body);
  }
});

test('dispatcher: confirm_mms_route listed branch reply picks that candidate', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_mms_branch_listed' },
    pendingState: mmsRouteState({
      routeCandidates: [{ route: '510A', agency: 'MiWay' }, { route: '310', agency: 'TTC' }],
    }),
  });

  await dispatch('+14165557777', '510a', 'SM_MMS_ROUTE_BRANCH_LISTED');

  assert.equal(calls.handleTripLog, 1);
  assert.equal(calls.handleTripLogArgs[0][3], '510A');
  assert.equal(calls.handleTripLogArgs[0][5], 'MiWay');
});

test('dispatcher: confirm_mms_route unmatched reply gets the route reminder', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_mms_unmatched' },
    pendingState: mmsRouteState(),
  });

  await dispatch('+14165557777', 'King', 'SM_MMS_ROUTE_UNMATCHED');

  assert.equal(calls.handleTripLog, 0);
  assert.equal(calls.clearPendingState, 0);
  assert.equal(calls.sendSmsReply.length, 1);
  assert.equal(
    calls.sendSmsReply[0].message,
    'Reply with a number (1–2) to select a route, or DISCARD to cancel.'
  );
});

test('dispatcher: confirm_mms_route branch with two base matches gets the reminder', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_mms_branch_ambiguous' },
    pendingState: mmsRouteState({
      routeCandidates: [{ route: '510', agency: 'TTC' }, { route: '510', agency: 'MiWay' }],
    }),
  });

  await dispatch('+14165557777', '510A', 'SM_MMS_ROUTE_BRANCH_AMBIGUOUS');

  assert.equal(calls.handleTripLog, 0);
  assert.equal(calls.clearPendingState, 0);
  assert.equal(
    calls.sendSmsReply[0].message,
    'Reply with a number (1–2) to select a route, or DISCARD to cancel.'
  );
});

function routeTypoState(overrides = {}) {
  return {
    type: 'confirm_route',
    tripId: 'trip_typo',
    routeOptions: ['510', '51'],
    textedRoute: '51',
    direction: null,
    agency: 'TTC',
    stopId: 'stop_spadina',
    stopSource: 'verified',
    ...overrides,
  };
}

test('dispatcher: confirm_route "1" sets the suggested route on the started trip', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_typo' },
    pendingState: routeTypoState(),
    tripDocs: { trip_typo: { userId: 'u_typo', route: '51', agency: 'TTC', startStopName: 'Spadina', endTime: null } },
  });

  await dispatch('+14165550123', '1', 'SM_ROUTE_TYPO_1');

  assert.equal(calls.clearPendingState, 1);
  const tripUpdate = calls.dbUpdates.find(u => u.collection === 'trips');
  assert.deepEqual(tripUpdate, { collection: 'trips', id: 'trip_typo', data: { route: '510', routeTypoFrom: '51' } });
  const stopUpdate = calls.dbUpdates.find(u => u.collection === 'stops');
  assert.deepEqual(stopUpdate.data.routes.vals, ['510'], 'the stop learns the chosen route, not the typo');
  assert.equal(calls.sendSmsReply.length, 1);
  assert.equal(calls.sendSmsReply[0].message, 'Route set to 510.\n\nEND [stop] to finish. FORGOT if you forgot to end.');
  assert.equal(calls.handleTripLog, 0, 'no second trip is started');
});

test('dispatcher: confirm_route "2" keeps the texted route without touching the trip', async () => {
  const { dispatch, calls } = buildHarness({ user: { userId: 'u_typo' }, pendingState: routeTypoState() });

  await dispatch('+14165550123', '2', 'SM_ROUTE_TYPO_2');

  assert.equal(calls.clearPendingState, 1);
  assert.equal(calls.dbUpdates.filter(u => u.collection === 'trips').length, 0, 'trip keeps the texted route');
  assert.deepEqual(calls.dbUpdates.find(u => u.collection === 'stops').data.routes.vals, ['51']);
  assert.equal(calls.sendSmsReply[0].message, 'Route set to 51.\n\nEND [stop] to finish. FORGOT if you forgot to end.');
});

test('dispatcher: confirm_route END falls through and keeps the texted route', async () => {
  const { dispatch, calls } = buildHarness({ user: { userId: 'u_typo' }, pendingState: routeTypoState() });

  await dispatch('+14165550123', 'END Union Station', 'SM_ROUTE_TYPO_END');

  assert.equal(calls.clearPendingState, 1);
  assert.equal(calls.handleEndTrip, 1, 'END reaches handleEndTrip');
  assert.equal(calls.dbUpdates.filter(u => u.collection === 'trips').length, 0);
});

test('dispatcher: confirm_route out-of-range number is not treated as a choice', async () => {
  const { dispatch, calls } = buildHarness({ user: { userId: 'u_typo' }, pendingState: routeTypoState() });

  await dispatch('+14165550123', '3', 'SM_ROUTE_TYPO_3');

  assert.equal(calls.clearPendingState, 1, 'the optional question is dropped');
  assert.equal(calls.dbUpdates.filter(u => u.collection === 'trips').length, 0);
});

test('dispatcher: confirm_route DISCARD cancels the started trip', async () => {
  const { dispatch, calls } = buildHarness({ user: { userId: 'u_typo' }, pendingState: routeTypoState() });

  await dispatch('+14165550123', 'DISCARD', 'SM_ROUTE_TYPO_DISCARD');

  assert.deepEqual(calls.dbDeletes, [{ collection: 'trips', id: 'trip_typo' }]);
  assert.equal(calls.sendSmsReply[0].message, 'Trip cancelled.');
});

// RYN-840: "Did you mean <stop>? Reply 1 to use it."
function stopTypoState(overrides = {}) {
  return {
    type: 'confirm_stop_typo',
    tripId: 'trip_stop_typo',
    field: 'end',
    typedStop: 'Queens Quay / Dan Leslie',
    stop: { stopCode: '13367', stopName: 'Queens Quay W / Dan Leckie Way', id: 'stop_dan_leckie', source: 'manual', hubId: null },
    route: '509',
    direction: null,
    agency: 'TTC',
    ...overrides,
  };
}

function stopTypoHarness(state) {
  const applied = [];
  const harness = buildHarness({
    user: { userId: 'u_stop_typo' },
    pendingState: state,
    parseEndTripResult: { isEnd: true, stop: 'Union Station', notes: null },
    handlers: { applyStopSuggestion: async (phone, user, s) => { applied.push({ phone, user, state: s }); } },
  });
  return { ...harness, applied };
}

test('dispatcher: confirm_stop_typo "1" applies the suggested stop, for START and END', async () => {
  for (const field of ['start', 'end']) {
    const { dispatch, calls, applied } = stopTypoHarness(stopTypoState({ field }));
    await dispatch('+14165550840', ' 1. ', `SM_STOP_TYPO_1_${field}`);
    assert.equal(calls.clearPendingState, 1);
    assert.equal(applied.length, 1, field);
    assert.equal(applied[0].state.field, field);
    assert.equal(applied[0].state.stop.stopCode, '13367');
    assert.equal(calls.handleTripLog, 0, 'no trip is started');
    assert.equal(calls.handleEndTrip, 0);
  }
});

test('dispatcher: ignoring confirm_stop_typo keeps the typed stop and handles the text normally', async () => {
  const { dispatch, calls, applied } = stopTypoHarness(stopTypoState({ field: 'start' }));
  await dispatch('+14165550840', 'END Union Station', 'SM_STOP_TYPO_END');
  assert.equal(applied.length, 0);
  assert.equal(calls.clearPendingState, 1, 'the question is dropped');
  assert.equal(calls.handleEndTrip, 1, 'END reaches handleEndTrip');
  assert.equal(calls.dbUpdates.filter(u => u.collection === 'trips').length, 0);
});

test('dispatcher: confirm_stop_typo only takes a bare 1', async () => {
  for (const body of ['2', '1 King']) {
    const { dispatch, applied } = stopTypoHarness(stopTypoState());
    await dispatch('+14165550840', body, `SM_STOP_TYPO_${body}`);
    assert.equal(applied.length, 0, body);
  }
});

test('dispatcher: DISCARD on a START stop question cancels the trip; after END it does not delete it', async () => {
  const start = stopTypoHarness(stopTypoState({ field: 'start' }));
  await start.dispatch('+14165550840', 'DISCARD', 'SM_STOP_TYPO_DISCARD_START');
  assert.deepEqual(start.calls.dbDeletes, [{ collection: 'trips', id: 'trip_stop_typo' }]);

  const end = stopTypoHarness(stopTypoState({ field: 'end' }));
  await end.dispatch('+14165550840', 'DISCARD', 'SM_STOP_TYPO_DISCARD_END');
  assert.deepEqual(end.calls.dbDeletes, []);
  assert.equal(end.calls.handleDiscard, 1, 'DISCARD is handled as usual');
});

test('dispatcher: "1" to the other numbered prompts never applies a stop suggestion', async () => {
  const others = [
    { type: 'confirm_agency', agencyOptions: ['GO', 'TTC'], stopInput: 'Union', route: '509', direction: null, options: {} },
    { type: 'confirm_stop', tripId: 'trip_x', stopCandidates: [{ stopCode: '161', stopName: 'Bathurst / King' }, { stopCode: '162', stopName: 'Bathurst / King' }], route: '511', agency: 'TTC' },
    { type: 'confirm_route', tripId: 'trip_x', routeOptions: ['510', '51'], textedRoute: '51', agency: 'TTC' },
    { type: 'confirm_mms_route', routeCandidates: [{ route: '509', agency: 'TTC' }, { route: '510', agency: 'TTC' }], stopInput: 'Union' },
  ];
  for (const state of others) {
    const { dispatch, applied } = stopTypoHarness(state);
    await dispatch('+14165550840', '1', `SM_OTHER_${state.type}`);
    assert.equal(applied.length, 0, state.type);
  }
});

test('dispatcher: confirm_stop "1" clears state and updates trip', async () => {
  const stopCandidates = [
    { stopCode: '161', stopName: 'Bathurst / King', routes: ['511'], direction: null },
    { stopCode: '162', stopName: 'Bathurst / King', routes: ['511'], direction: null },
  ];
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_stop_choice' },
    pendingState: {
      type: 'confirm_stop',
      tripId: 'trip_abc',
      route: '511',
      direction: 'Northbound',
      agency: 'TTC',
      options: {},
      stopCandidates,
    },
    tripDocs: { trip_abc: { userId: 'u_stop_choice', route: '511', agency: 'TTC', startStopName: 'bathurst king', startStopCode: null, stop_matched: false, endTime: null } },
  });

  await dispatch('+14165550099', '1', 'SM_STOP_CHOICE');

  assert.equal(calls.clearPendingState, 1, 'should clear pending state');
  const tripUpdate = calls.dbUpdates.find(u => u.collection === 'trips');
  assert.deepEqual(tripUpdate.data, { startStopCode: '161', stop_matched: true }, 'linked by code; what the rider typed stays');
  assert.equal(calls.sendSmsReply.length, 1, 'should send stop confirmation');
  assert.match(calls.sendSmsReply[0].message, /Stop set to Bathurst \/ King/);
});

test('dispatcher: confirm_stop unrecognized input clears the optional prompt', async () => {
  const stopCandidates = [
    { stopCode: '161', stopName: 'Bathurst / King', routes: ['511'], direction: null },
    { stopCode: '162', stopName: 'Bathurst / King', routes: ['511'], direction: null },
  ];
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_stop_noise' },
    pendingState: {
      type: 'confirm_stop',
      tripId: 'trip_xyz',
      route: '511',
      direction: 'Northbound',
      agency: 'TTC',
      options: {},
      stopCandidates,
    },
  });

  await dispatch('+14165550099', '511 King Northbound', 'SM_STOP_NOISE');

  assert.equal(calls.clearPendingState, 1, 'should clear the optional prompt');
  assert.equal(calls.handleTripLog, 0, 'should not start a new trip');
  assert.equal(calls.sendSmsReply.length, 1, 'should continue normal dispatch, not send the old reminder');
  assert.match(calls.sendSmsReply[0].message, /To log a ride/);
});

test('dispatcher: confirm_stop END falls through so the trip can be ended', async () => {
  const stopCandidates = [
    { stopCode: '161', stopName: 'Bathurst / King', routes: ['511'], direction: null },
    { stopCode: '162', stopName: 'Bathurst / King', routes: ['511'], direction: null },
  ];
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_stop_end' },
    pendingState: {
      type: 'confirm_stop',
      tripId: 'trip_xyz',
      route: '511',
      direction: 'Northbound',
      agency: 'TTC',
      options: {},
      stopCandidates,
    },
  });

  await dispatch('+14165550099', 'END Spadina Station', 'SM_STOP_END');

  assert.equal(calls.handleEndTrip, 1, 'END should reach handleEndTrip');
  assert.equal(calls.clearPendingState, 1, 'should clear the optional prompt');
});

test('dispatcher: confirm_stop SKIP dismisses the choice and keeps the trip', async () => {
  const stopCandidates = [
    { stopCode: '760', stopName: 'College Station', routes: ['506'], direction: 'Westbound' },
    { stopCode: '761', stopName: 'College Station', routes: ['506'], direction: 'Eastbound' },
  ];
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_stop_skip' },
    pendingState: {
      type: 'confirm_stop',
      tripId: 'trip_keep',
      route: '506',
      direction: null,
      agency: 'TTC',
      options: {},
      stopCandidates,
    },
  });

  await dispatch('+14165550099', 'SKIP', 'SM_STOP_SKIP');

  assert.equal(calls.clearPendingState, 1, 'should clear pending state');
  assert.equal(calls.sendSmsReply.length, 1, 'should confirm');
  assert.match(calls.sendSmsReply[0].message, /trip continues/i);
});

test('dispatcher: confirm_stop SKIP without tripId calls handleTripLog with skipDisambiguation', async () => {
  const stopCandidates = [
    { stopCode: '760', stopName: 'College Station', routes: ['506'], direction: 'Westbound' },
    { stopCode: '761', stopName: 'College Station', routes: ['506'], direction: 'Eastbound' },
  ];
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_stop_skip_no_trip' },
    pendingState: {
      type: 'confirm_stop',
      tripId: null,
      route: '506',
      direction: null,
      agency: 'TTC',
      options: { test: true },
      stopCandidates,
      stopInput: 'College Station',
    },
  });

  await dispatch('+14165550099', 'SKIP', 'SM_STOP_SKIP_NO_TRIP');

  assert.equal(calls.clearPendingState, 1, 'should clear pending state');
  assert.equal(calls.handleTripLog, 1, 'should call handleTripLog');
  const args = calls.handleTripLogArgs[0];
  assert.equal(args[2], 'College Station', 'should pass stopInput as third arg');
  assert.equal(args[3], '506', 'should pass route');
  assert.equal(args[4], null, 'should pass direction');
  assert.equal(args[5], 'TTC', 'should pass agency');
  assert.deepEqual(args[6], { test: true, skipDisambiguation: true }, 'should pass skipDisambiguation in options');
});

test('dispatcher: bare number with no pending state gets expiry note, not fallback', async () => {
  const { dispatch, calls } = buildHarness({ user: { userId: 'u_expired' } });

  await dispatch('+14165550099', '1', 'SM_EXPIRED_CHOICE');

  assert.equal(calls.sendSmsReply.length, 1, 'should send one reply');
  assert.match(calls.sendSmsReply[0].message, /choice expired/i);
  assert.doesNotMatch(calls.sendSmsReply[0].message, /To log a ride/);
});

test('dispatcher: confirm_stop STATUS falls through to normal dispatch', async () => {
  const stopCandidates = [
    { stopCode: '161', stopName: 'Bathurst / King', routes: ['511'], direction: null },
    { stopCode: '162', stopName: 'Bathurst / King', routes: ['511'], direction: null },
  ];
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_stop_status' },
    pendingState: {
      type: 'confirm_stop',
      tripId: 'trip_xyz',
      route: '511',
      direction: 'Northbound',
      agency: 'TTC',
      options: {},
      stopCandidates,
    },
  });

  await dispatch('+14165550099', 'STATUS', 'SM_STOP_STATUS');

  assert.equal(calls.clearPendingState, 1, 'should clear the optional prompt');
  assert.equal(calls.handleTripLog, 0, 'should not log a trip');
});

const UNCONFIRMED = { userId: 'user_1', email: 'owner@example.com', loginConfirmed: false };

test('dispatcher: an unconfirmed number can still log a trip', async () => {
  const { dispatch, calls } = buildHarness({
    user: UNCONFIRMED,
    singleLineTrip: { stop: 'Spadina', route: '504', direction: null, agency: 'TTC' },
  });
  await dispatch('+14165551234', '504 Spadina', 'SM_U1');
  assert.equal(calls.handleTripLog, 1);
  assert.equal(calls.confirmations.length, 0);
});

test('dispatcher: an unconfirmed number can end a trip', async () => {
  const { dispatch, calls } = buildHarness({ user: UNCONFIRMED });
  await dispatch('+14165551234', 'END Union', 'SM_U2');
  assert.equal(calls.handleEndTrip, 1);
});

test('dispatcher: an unconfirmed number is refused every command that reads or changes data', async () => {
  for (const text of ['STATUS', 'STATS', 'DISCARD', 'FORGOT', 'UNLINK', 'ASK how many trips', 'NOTES late', 'SETTINGS AGENCY TTC']) {
    const { dispatch, calls } = buildHarness({ user: UNCONFIRMED, shouldRespondToUnknown: true });
    await dispatch('+14165551234', text, `SM_${text}`);
    assert.equal(calls.handleStatus + calls.handleDiscard + calls.handleQuery + calls.handleAddNotes.length, 0, text);
    assert.equal(calls.handleTripLog, 0, text);
    assert.deepEqual(calls.confirmations, [['+14165551234', 'owner@example.com']], text);
    assert.deepEqual(calls.sendSmsReply.map(r => r.message), ['A code was emailed to you. Reply with it to unlock that.'], text);
  }
});

test('dispatcher: when the unlock code cannot be emailed, the reply does not say it was', async () => {
  const { dispatch, calls } = buildHarness({ user: UNCONFIRMED, shouldRespondToUnknown: true, codeEmailFails: true });
  await dispatch('+14165551234', 'STATS', 'SM_NO_EMAIL');
  assert.deepEqual(calls.sendSmsReply.map(r => r.message), ['That isn\'t available on this number yet.']);
});

test('dispatcher: an unconfirmed number gets no AI answer and no photo trip', async () => {
  const ai = buildHarness({ user: UNCONFIRMED, shouldRespondToUnknown: true });
  await ai.dispatch('+14165551234', 'how long was my longest trip', 'SM_AI');
  assert.equal(ai.calls.handleQuery, 0);
  assert.equal(ai.calls.confirmations.length, 1);

  const mms = buildHarness({ user: UNCONFIRMED, shouldRespondToUnknown: true });
  await mms.dispatch('+14165551234', '', 'SM_MMS_U', { numMedia: 1, mediaUrl: 'https://example.com/stop.jpg' });
  assert.equal(mms.calls.handleMmsTrip.length, 0);
  assert.equal(mms.calls.confirmations.length, 1);
});

test('dispatcher: unlock emails are rate limited, and a link with no email cannot be unlocked', async () => {
  const limited = buildHarness({ user: UNCONFIRMED, shouldRespondToUnknown: false });
  await limited.dispatch('+14165551234', 'STATS', 'SM_RL');
  assert.equal(limited.calls.confirmations.length, 0);
  assert.equal(limited.calls.sendSmsReply.length, 0);

  const noEmail = buildHarness({ user: { userId: 'user_1', loginConfirmed: false }, shouldRespondToUnknown: true });
  await noEmail.dispatch('+14165551234', 'STATS', 'SM_NE');
  assert.equal(noEmail.calls.confirmations.length, 0);
  assert.equal(noEmail.calls.handleStatus, 0);
  assert.equal(noEmail.calls.sendSmsReply.length, 1);

  // The no-email reply obeys the same once-per-window limit.
  const noEmailLimited = buildHarness({ user: { userId: 'user_1', loginConfirmed: false }, shouldRespondToUnknown: false });
  await noEmailLimited.dispatch('+14165551234', 'STATS', 'SM_NE2');
  assert.equal(noEmailLimited.calls.sendSmsReply.length, 0);
});

test('dispatcher: confirmed links (true or field missing) keep full access', async () => {
  for (const user of [{ userId: 'user_1', loginConfirmed: true }, { userId: 'user_1' }]) {
    const { dispatch, calls } = buildHarness({ user });
    await dispatch('+14165551234', 'STATUS', 'SM_C');
    assert.equal(calls.handleStatus, 1);
    assert.equal(calls.confirmations.length, 0);
  }
});

test('dispatcher: an unconfirmed number cannot DISCARD through a pending trip prompt', async () => {
  const { dispatch, calls } = buildHarness({
    user: UNCONFIRMED,
    shouldRespondToUnknown: true,
    pendingState: { type: 'confirm_stop', tripId: 't1', stopCandidates: [{}] },
  });
  await dispatch('+14165551234', 'DISCARD', 'SM_PD');
  assert.equal(calls.clearPendingState, 0);
  assert.equal(calls.handleDiscard, 0);
  assert.equal(calls.confirmations.length, 1);
});

test('dispatcher: a code reply from an unconfirmed number reaches verification', async () => {
  const { dispatch, calls } = buildHarness({
    user: UNCONFIRMED,
    pendingState: { type: 'awaiting_verification', email: 'owner@example.com' },
  });
  await dispatch('+14165551234', '123456', 'SM_CODE');
  assert.equal(calls.confirmations.length, 0);
});

const WEB_OWNER = { userId: 'user_1', email: 'owner@example.com' };
const WEB = 'web:user_1';
const apiMedia = { numMedia: 0, apiOwner: WEB_OWNER };

test('dispatcher: web/app commands run as the owner under their own web: key, whatever the phone link state', async () => {
  // No phone link is consulted at all: the app identity carries the owner.
  const run = buildHarness({ user: null, shouldRespondToUnknown: true });
  await run.dispatch(WEB, 'STATUS', 'api_1', apiMedia);
  assert.equal(run.calls.handleStatus, 1);
  assert.equal(run.calls.confirmations.length, 0);
  assert.equal(run.calls.unknownSender.length, 0);
  assert.equal(run.calls.sendSmsReply.length, 0);
});

test('dispatcher: the app can never link a phone or answer a code exchange', async () => {
  let verified = 0;
  let registered = 0;
  const pending = buildHarness({
    user: null,
    pendingByPhone: { [WEB]: { type: 'awaiting_verification', email: 'owner@example.com' } },
    handlers: {
      handleVerificationCode: async () => { verified++; },
      handleRegister: async () => { registered++; },
    },
  });
  await pending.dispatch(WEB, '123456', 'api_2', apiMedia);
  await pending.dispatch(WEB, 'REGISTER me@example.com', 'api_3', apiMedia);
  assert.equal(verified, 0);
  assert.equal(registered, 0);
});

test('dispatcher: a phone cannot answer a prompt the app created under the owner\'s web: key', async () => {
  // The owner's app prompt exists only under web:user_1. Phone X (unconfirmed, same account) replies "1".
  const attack = buildHarness({
    user: UNCONFIRMED,
    shouldRespondToUnknown: true,
    pendingByPhone: { [WEB]: { type: 'confirm_agency', agencyOptions: ['TTC', 'GO Transit'], stopInput: 'Union', route: '1', direction: null, options: {} } },
  });
  await attack.dispatch('+14165551234', '1', 'SM_X1');
  assert.equal(attack.calls.handleTripLog, 0);
  assert.equal(attack.calls.clearPendingState, 0);

  // The owner, from the app, answering their own prompt gets full owner behaviour.
  const owner = buildHarness({
    user: null,
    pendingByPhone: { [WEB]: { type: 'confirm_agency', agencyOptions: ['TTC', 'GO Transit'], stopInput: 'Union', route: '1', direction: null, options: {} } },
  });
  await owner.dispatch(WEB, '1', 'api_4', apiMedia);
  assert.equal(owner.calls.handleTripLog, 1);
  assert.equal(owner.calls.handleTripLogArgs[0][1].loginConfirmed, true);
});

test('dispatcher: START and confirm_start prompts are never honoured for an unconfirmed number', async () => {
  for (const [type, text] of [['confirm_start', 'START'], ['confirm_start', '1'], ['confirm_stop', 'START']]) {
    let confirmed = 0;
    const h = buildHarness({
      user: UNCONFIRMED,
      shouldRespondToUnknown: true,
      pendingState: { type, activeTrip: { id: 't1' }, newTrip: {}, stopCandidates: [{}] },
      handlers: { handleConfirmStart: async () => { confirmed++; } },
    });
    await h.dispatch('+14165551234', text, `SM_${type}_${text}`);
    assert.equal(confirmed, 0, `${type} ${text}`);
  }
});

test('dispatcher: tapped RCS END 2 button reaches handleEndTrip as the END 2 shortcut', async () => {
  const { normalizeInbound } = require('./lib/rcs-buttons');
  const endArgs = [];
  const { dispatch } = buildHarness({
    handlers: { handleEndTrip: async (...args) => { endArgs.push(args); } },
  });
  const { from, body } = normalizeInbound({ From: 'rcs:+14165551234', Body: '', ButtonPayload: 'end2' });
  await dispatch(from, body, 'SM_RCS_TAP');

  assert.equal(endArgs.length, 1);
  assert.equal(endArgs[0][0], '+14165551234');
  assert.equal(endArgs[0][2], '2');
});

// --- Dedupe markers: failures, repeats, END filler, numbered choices ---

test('dispatcher: a failed message releases its MessageSid and content markers so a retry runs', async () => {
  const { dispatch, calls } = buildHarness({
    singleLineTrip: { stop: 'Spadina', route: '510', direction: 'Northbound', agency: 'TTC' },
    handlers: { handleTripLog: async () => { throw new Error('boom'); } },
  });
  await assert.rejects(() => dispatch('+14165551234', '510 Spadina North', 'SM_FAIL'), /boom/);
  assert.equal(calls.released.length, 1);
  assert.equal(calls.released[0][0], 'SM_FAIL');
  assert.equal(calls.released[0][2], '510 Spadina North');
  assert.deepEqual(calls.released[0][3], { sid: true, content: true });
});

test('dispatcher: a message that succeeds keeps its markers', async () => {
  const { dispatch, calls } = buildHarness({
    singleLineTrip: { stop: 'Spadina', route: '510', direction: 'Northbound', agency: 'TTC' },
  });
  await dispatch('+14165551234', '510 Spadina North', 'SM_OK');
  assert.equal(calls.released.length, 0);
});

test('dispatcher: STATUS, STATS, INFO, ASK and number replies skip the content-duplicate check', async () => {
  for (const body of ['STATUS', 'stats', 'INFO', 'ASK when is the next 510', 'ASK', '1', ' 2 ', '2.']) {
    const { dispatch, calls } = buildHarness({ contentDuplicate: true });
    await dispatch('+14165551234', body, 'SM_' + body);
    assert.equal(calls.checkContentDuplicate, 0, `"${body}" must not be content-deduped`);
  }
});

test('dispatcher: ordinary trip texts are still content-deduped', async () => {
  const { dispatch, calls } = buildHarness({ contentDuplicate: true });
  await dispatch('+14165551234', '510 Spadina North', 'SM_X');
  assert.equal(calls.checkContentDuplicate, 1);
});

test('dispatcher: END TRIP and "stop the bus" end the trip like plain END', async () => {
  for (const body of ['END TRIP', 'end the trip', 'STOP the bus', 'END now', 'end here']) {
    const { dispatch, calls } = buildHarness();
    await dispatch('+14165551234', body, 'SM_' + body);
    assert.equal(calls.handleEndTrip, 1, body);
    assert.equal(calls.endTripStops[0], null, `"${body}" must not become a stop name`);
  }
});

test('dispatcher: END with a real stop name still passes the stop', async () => {
  const { dispatch, calls } = buildHarness();
  await dispatch('+14165551234', 'END Trinity Bellwoods', 'SM_END_REAL');
  assert.equal(calls.endTripStops[0], 'Trinity Bellwoods');
});

test('dispatcher: confirm_stop with extra text after the number is a new trip, not a pick', async () => {
  const { dispatch, calls } = buildHarness({
    singleLineTrip: { stop: 'Spadina West', route: '2', direction: null, agency: 'TTC' },
    pendingState: {
      type: 'confirm_stop', tripId: 'trip_1', route: '510', direction: 'Northbound', agency: 'TTC',
      stopCandidates: [
        { stopCode: '1', stopName: 'A' }, { stopCode: '2', stopName: 'B' }, { stopCode: '3', stopName: 'C' },
      ],
    },
  });
  await dispatch('+14165551234', '2 Spadina West', 'SM_NEW_TRIP');
  assert.equal(calls.dbUpdates.length, 0, 'must not update the open trip with option 2');
  assert.equal(calls.handleTripLog, 1, 'processed as a new trip');
});

test('dispatcher: a stop typed for a photo starts on the only scheduled route without asking', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_sched' },
    pendingState: {
      type: 'mms_stop_needed',
      routeCandidates: [{ route: '506', agency: 'TTC' }, { route: '306', agency: 'TTC' }],
      receivedAt: 1710000000001,
    },
    handlers: { scheduledRoute: async (_stop, candidates) => candidates[0] },
  });
  await dispatch('+14165557777', '811', 'SM_SCHEDULED');

  assert.equal(calls.handleTripLog, 1);
  assert.equal(calls.handleTripLogArgs[0][3], '506');
  assert.equal(calls.setPendingState.length, 0);
});

test('dispatcher: after DISCARD the same ride can be texted again; other texts keep the repeat guard', async () => {
  const { dispatch, calls } = buildHarness({ user: { userId: 'u_again' } });
  await dispatch('+14165550841', 'STATUS', 'SM_AGAIN_1');
  await dispatch('+14165550841', 'FORGOT', 'SM_AGAIN_2');
  assert.equal(calls.forgotten, undefined);
  await dispatch('+14165550841', 'Discard', 'SM_AGAIN_3');
  assert.deepEqual(calls.forgotten, [['+14165550841', 'Discard']]);
});

test('dispatcher: START before a ride on several lines is not part of the route', async () => {
  const { dispatch, calls } = buildHarness({ user: { userId: 'u_start' } });
  await dispatch('+14165550842', 'START 504\nKing Station\nTTC', 'SM_START_LINES');
  assert.equal(calls.parsedRide, '504\nKing Station\nTTC');
});

test('dispatcher: chat gets how to log a ride, not the Premium stats reply, and is not saved as a ride', async () => {
  for (const [n, body] of ['good morning', 'thanks', 'my bus never came', 'left my bag on the bus', 'im not on the bus', 'stuck on the train', 'the bus is late'].entries()) {
    const { dispatch, calls } = buildHarness({ user: { userId: 'u_chat' }, aiResult: { intent: 'OTHER' } });
    await dispatch('+14165550843', body, `SM_CHAT_${n}`);
    assert.equal(calls.handleQuery, 0, body);
    assert.equal(calls.sendSmsReply.length, 1, body);
    assert.match(calls.sendSmsReply[0].message, /^Not sure what to do with that one\. To log a ride, text the route and stop/);
  }
});

test('dispatcher: saying you are on a bus or train asks which one', async () => {
  const texts = ['im on the bus lol', 'I’m on the train', 'hey just got on the streetcar!', 'on the subway', 'taking the bus haha'];
  for (const [n, body] of texts.entries()) {
    const { dispatch, calls } = buildHarness({ user: { userId: 'u_riding' }, aiResult: { intent: 'OTHER' } });
    await dispatch('+14165550844', body, `SM_RIDING_${n}`);
    assert.equal(calls.sendSmsReply.length, 1, body);
    assert.match(calls.sendSmsReply[0].message, /^Nice! Which one\?/, body);
  }
});

test('dispatcher: a question the AI missed, or that it could not read, still gets an answer', async () => {
  const questions = ['how many trips last week', 'whats my top route', 'trips last week?', 'tell me my stats'];
  for (const aiResult of [{ intent: 'OTHER' }, null]) {
    for (const [n, body] of questions.entries()) {
      const { dispatch, calls } = buildHarness({ user: { userId: 'u_question' }, aiResult });
      await dispatch('+14165550844', body, `SM_QUESTION_${n}`);
      assert.equal(calls.handleQuery, 1, body);
    }
  }
});

const askingStop = extra => ({
  type: 'mms_stop_needed',
  routeCandidates: [{ route: '7', agency: 'NFTA Metro' }],
  direction: 'Inbound',
  receivedAt: 1710000000789,
  ...extra,
});

test('dispatcher: a photo reply that is not a stop starts nothing and asks', async () => {
  const asked = [];
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_photo' },
    pendingState: askingStop(),
    handlers: { namesStop: async () => false, askAboutStop: async (...args) => asked.push(args) },
  });
  await dispatch('+14165557777', 'I already said where I am', 'SM_NOT_A_STOP');
  assert.equal(calls.handleTripLog, 0);
  assert.equal(asked[0][2], 'I already said where I am');
});

test('dispatcher: replying 1 uses the unrecognized stop as typed, keeping the direction', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_photo' },
    pendingState: askingStop({ unrecognized: { typed: 'Elm Mall', suggestion: null } }),
    handlers: { namesStop: async () => assert.fail('not checked again') },
  });
  await dispatch('+14165557777', '1', 'SM_AS_TYPED');
  const [, , stopInput, route, direction] = calls.handleTripLogArgs[0];
  assert.deepEqual([stopInput, route, direction], ['Elm Mall', '7', 'Inbound']);
});

test('dispatcher: replying 2 takes the suggested stop', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_photo' },
    pendingState: askingStop({ unrecognized: { typed: 'Elm Mal', suggestion: { name: 'Elm Mall', input: '12345', agency: 'HSR' } } }),
  });
  await dispatch('+14165557777', '2.', 'SM_SUGGESTED');
  assert.equal(calls.handleTripLogArgs[0][2], '12345');
  assert.equal(calls.handleTripLogArgs[0][5], 'HSR');
  assert.equal(calls.handleTripLogArgs[0][6].agencyExplicit, true);
});

test('dispatcher: END, STATUS or a whole ride while asked for a stop is not saved as the stop', async () => {
  for (const [n, body] of ['END Elm Mall', 'STATUS', '504\nKing / Elm'].entries()) {
    const { dispatch, calls } = buildHarness({ user: { userId: 'u_photo' }, pendingState: askingStop() });
    await dispatch('+14165557777', body, `SM_NOT_REPLY_${n}`);
    assert.equal(calls.handleTripLogArgs.filter(args => args[2] === body).length, 0, body);
  }
});

test('dispatcher: a new photo and its caption replace an open stop question', async () => {
  const { dispatch, calls } = buildHarness({ user: { userId: 'u_photo' }, pendingState: askingStop() });
  await dispatch('+14165557777', '7 inbound', 'SM_NEW_PHOTO', { numMedia: 1, mediaUrl: 'https://api.twilio.com/m/2' });
  assert.equal(calls.clearPendingState, 1);
  assert.equal(calls.handleTripLog, 0);
  assert.equal(calls.handleMmsTrip.length, 1);
});

test('dispatcher: a listed route on its own settles the route and asks for the stop again', async () => {
  const { dispatch, calls } = buildHarness({
    user: { userId: 'u_photo' },
    pendingState: askingStop({ routeCandidates: [{ route: '7', agency: 'TTC' }, { route: '8', agency: 'TTC' }] }),
  });
  await dispatch('+14165557777', '8', 'SM_ROUTE_REPLY');
  assert.equal(calls.handleTripLog, 0);
  assert.deepEqual(calls.setPendingState[0].routeCandidates.map(r => r.route), ['8']);
});

test('dispatcher: "Stop 12345" answers the stop question instead of ending a ride', async () => {
  for (const [n, body] of ['Stop 12345', 'stop #12345'].entries()) {
    const { dispatch, calls } = buildHarness({ user: { userId: 'u_photo' }, pendingState: askingStop() });
    await dispatch('+14165557777', body, `SM_STOP_CODE_${n}`);
    assert.equal(calls.handleEndTrip, 0, body);
    assert.equal(calls.handleTripLogArgs[0][2], '12345', body);
  }
});

test('dispatcher: a place described over two lines is one stop reply, not a new ride', async () => {
  const { dispatch, calls } = buildHarness({ user: { userId: 'u_photo' }, pendingState: askingStop() });
  await dispatch('+14165557777', 'Elm Mall\ngreen entrance', 'SM_TWO_LINES');
  assert.equal(calls.handleTripLogArgs[0][2], 'Elm Mall green entrance');
});

// ─── Sentences go to the AI reader, strict formats don't ─────────────────────

// [text, route, stop, direction] as read without the AI.
const QUICK_RIDES = [
  ['506 Main / Elm West', '506', 'Main / Elm', 'Westbound'],
  ['510a Elm NB', '510A', 'Elm', 'Northbound'],
  ['B12 Oak Station South', 'B12', 'Oak Station', 'Southbound'],
  ['7 Elm Mall In', '7', 'Elm Mall', 'Inbound'],
  ['P1 Harbour Outbound', 'P1', 'Harbour', 'Outbound'],
  ['Route 7 Elm Mall Inbound', '7', 'Elm Mall', 'Inbound'],
  ['START 7 Elm Mall Inbound', '7', 'Elm Mall', 'Inbound'],
  ['Line 1 Elm Station North', 'Line 1', 'Elm Station', 'Northbound'],
  ['1 Line Elm Station North', '1', 'Elm Station', 'Northbound'],
  ['Blue Downtown North', 'Blue', 'Downtown', 'Northbound'],
  ['Blue Line Downtown North', 'Blue Line', 'Downtown', 'Northbound'],
  ['Lakeshore West Harbour East', 'Lakeshore West', 'Harbour', 'Eastbound'],
  ['A 59 St North', 'A', '59 St', 'Northbound'],
  ['K Elm South', 'K', 'Elm', 'Southbound'],
  ['501 The Arches West', '501', 'The Arches', 'Westbound'],
  ['501 On The Park West', '501', 'On The Park', 'Westbound'],
  ['501 Ontario St West', '501', 'Ontario St', 'Westbound'],
  ['501 Main St at Elm St West', '501', 'Main St At Elm St', 'Westbound'],
  ['506\nMain / Elm\nWest', '506', 'Main / Elm', 'Westbound'],
  ['506\nWest\nMain / Elm', '506', 'Main / Elm', 'Westbound'],
  ['506\nThe Arches', '506', 'The Arches', null],
  ...['Purple', 'Silver', 'LSW', 'Link', 'SMART', 'COR', 'K', 'Stouffville', 'Pacific Surfliner',
    'Monongahela Incline', 'On Demand', 'The Tide', 'No. 7'].map(name => [`${name}\nElm Station\nNorth`, name, 'Elm Station', 'Northbound']),
  ['I\'m on the 510 from Aspen and Poplar', '510', 'Aspen & Poplar', null],
];

const FOR_THE_AI = [
  // Getting on
  'Getting on the 506 at Main & Elm headed westbound',
  'on the 506 at Main westbound',
  'just hopped on the 510 from Elm going north',
  'I\'m on the 510 from Elm north',
  'I’m on the 510 at Elm north',
  'Im on the blue line at Elm heading south',
  'The 506 at Main westbound',
  'Packed 504 from Main west',
  'Took the Purple line from Elm north',
  'Back on the 7 at Oak inbound',
  'Waiting for the 29 at Elm south',
  'hey its the 506 from Main west',
  'Main and Elm on the 506 west',
  '506 from Main headed west',
  '506 at Main westbound',
  '506 Main heading west',
  '506 on the corner of Main west',
  '506 westbound at Main heading west',
  'A streetcar at Main finally came in',
  'Getting\nOn the 506 at Main headed westbound',
  'On the 506\nMain\nWest',
  'The 506\nMain',
  '506 at Main\nwestbound',
  '506\nheaded west from Main',
  '506\nMain\nso packed today',
  'Hey\n506\nMain',
  'Take the 506\nMain',
  'Catch the 506\nMain',
  '506 near Main west',
  // Getting off
  'Off the 506\nMain',
  'Off 506\nMain',
  '506 off at Main west',
  'got off the 506 at Main',
  'got off the 506 at Main west',
  'getting off at Main',
  'just got to Main',
  'Hopped off at Elm Station South',
  // Chat and questions
  'what a day to be out',
  'this bus smells, windows are out',
  'u coming out',
  'r u coming in',
  'red hot out',
  'blue sky out',
  '2nd time today going north',
  '3 stops out',
  '506 is not running west',
  'Good morning\nfriends',
  'how many times have I gone north',
  'Which route do I ride west',
  'did I take the 506 in',
];

test('dispatcher: the strict formats are read without the AI', async () => {
  for (const [n, [body, route, stop, direction]] of QUICK_RIDES.entries()) {
    const { dispatch, calls } = buildHarness({ user: { userId: 'u_quick' }, realParsing: true });
    await dispatch('+14165550845', body, `SM_QUICK_${n}`);
    assert.deepEqual(calls.aiTexts, [], body);
    assert.equal(calls.handleTripLogArgs.length, 1, body);
    const args = calls.handleTripLogArgs[0];
    assert.deepEqual([args[3], args[2], args[4], args[5]], [route, stop, direction, 'TTC'], body);
  }
});

test('dispatcher: every other sentence goes to the AI, and is kept for review with a reply when the AI is down', async () => {
  for (const [n, body] of FOR_THE_AI.entries()) {
    const { dispatch, calls } = buildHarness({ user: { userId: 'u_sentence' }, realParsing: true });
    await dispatch('+14165550846', body, `SM_SENTENCE_${n}`);
    assert.deepEqual(calls.aiTexts, [body], body);
    assert.equal(calls.handleTripLog + calls.handleEndTrip, 0, body);
    // A question is answered; anything else gets the "text the route and stop" reply.
    if (calls.handleQuery) continue;
    assert.deepEqual(calls.savedForReview.map(trip => trip.raw_text), [body]);
    assert.match(calls.sendSmsReply[0].message, /ext the route and stop/, body);
  }
});

test('dispatcher: a sentence the AI reads is saved with its route, stop and direction', async () => {
  const aiResult = { intent: 'START_TRIP', route: '506', stop_name: 'Main & Elm', direction: 'Westbound' };
  const { dispatch, calls } = buildHarness({ user: { userId: 'u_ai' }, realParsing: true, aiResult });
  await dispatch('+14165550847', 'Getting on the 506 at Main & Elm headed westbound', 'SM_AI_START');
  assert.deepEqual(calls.handleTripLogArgs[0].slice(2, 5), ['Main & Elm', '506', 'Westbound']);
});

test('dispatcher: an unusable AI answer never becomes a ride', async () => {
  const start = { intent: 'START_TRIP', route: '506', stop_name: 'Main', direction: 'Westbound' };
  for (const [n, change] of [{ route: 'Getting' }, { route: 'On the 506' }, { route: null }, { stop_name: null }].entries()) {
    const { dispatch, calls } = buildHarness({ user: { userId: 'u_ai_bad' }, realParsing: true, aiResult: { ...start, ...change } });
    await dispatch('+14165550848', 'Getting on the 506 at Main headed westbound', `SM_AI_BAD_${n}`);
    assert.equal(calls.handleTripLog, 0);
    assert.equal(calls.savedForReview.length, 1);
    assert.match(calls.sendSmsReply[0].message, /text the route and stop/);
  }
});

// ─── What each AI answer does, and remarks that open with "end" or "stop" ────

test('dispatcher: each AI intent runs its own command and no other', async () => {
  const cases = [
    [{ intent: 'START_TRIP', route: '12', stop_name: 'Elm' }, 'tripLog'],
    [{ intent: 'END_TRIP', stop_name: 'Elm' }, 'end'],
    [{ intent: 'DISCARD_TRIP' }, 'discard'],
    [{ intent: 'INCOMPLETE_TRIP' }, 'incomplete'],
    [{ intent: 'QUERY', question: 'top route' }, 'query'],
    [{ intent: 'OTHER', route: '12', stop_name: 'Elm' }, null],
  ];
  for (const [aiResult, expected] of cases) {
    const ran = [];
    const { dispatch, calls } = buildHarness({
      user: { userId: 'u_intent' },
      aiResult,
      handlers: {
        handleTripLog: async () => { ran.push('tripLog'); },
        handleEndTrip: async (_p, _u, stop) => { ran.push('end'); assert.equal(stop, 'Elm'); },
        handleDiscard: async () => { ran.push('discard'); },
        handleIncomplete: async () => { ran.push('incomplete'); },
        handleQuery: async () => { ran.push('query'); },
      },
    });
    await dispatch('+14165550845', 'some words about Elm', `SM_INTENT_${aiResult.intent}`);
    assert.deepEqual(ran, expected ? [expected] : [], aiResult.intent);
    assert.equal(calls.sendSmsReply.length, expected ? 0 : 1, aiResult.intent);
  }
});

test('dispatcher: a remark that opens with "end" or "stop" goes to the AI and ends nothing', async () => {
  for (const [n, body] of ['stop is closed', 'end of the line soon'].entries()) {
    const { dispatch, calls } = buildHarness({ user: { userId: 'u_remark' }, aiResult: { intent: 'OTHER' } });
    await dispatch('+14165550846', body, `SM_REMARK_${n}`);
    assert.deepEqual(calls.aiTexts, [body]);
    assert.equal(calls.handleEndTrip, 0, body);
    assert.match(calls.sendSmsReply[0].message, /^Not sure what to do with that one/);
  }
});

test('dispatcher: a remark while asked for a stop, or to start the new ride, ends and starts nothing', async () => {
  const asked = [];
  const photo = buildHarness({
    user: { userId: 'u_photo' },
    pendingState: askingStop(),
    handlers: { namesStop: async () => true, askAboutStop: async (...args) => asked.push(args) },
  });
  await photo.dispatch('+14165557777', 'stop is closed', 'SM_REMARK_PHOTO');
  assert.equal(asked.length, 1);
  assert.equal(photo.calls.handleTripLog + photo.calls.handleEndTrip, 0);

  const confirm = buildHarness({
    user: { userId: 'u_confirm' },
    pendingState: { type: 'confirm_start', activeTrip: { id: 'old', route: '12' }, newTrip: { route: '14' } },
    handlers: { handleConfirmStart: async () => assert.fail('must not end the old ride') },
  });
  await confirm.dispatch('+14165557778', 'stop is closed', 'SM_REMARK_CONFIRM');
  assert.match(confirm.calls.sendSmsReply[0].message, /^Reply END \[stop\] or START/);
});
