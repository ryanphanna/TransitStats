const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createPendingHandlers } = require('./lib/dispatcher-pending');

const { withoutUndefined } = require('./lib/utils');

const STATE = { type: 'agency_needed', route: '510', direction: null, stopInput: 'Spadina and College', options: { startTime: 1 } };
const reply = async (body) => {
  const logged = [], sent = [];
  let cleared = 0;
  const { handlePendingState } = createPendingHandlers({
    handlers: { handleTripLog: async (...args) => { logged.push(args); } },
    sendSmsReply: async (phone, message) => { sent.push(message); },
    clearPendingState: async () => { cleared += 1; },
    logger: { warn: () => {} },
    generateTraceId: () => 't',
  });
  const answered = await handlePendingState('+1', body, body.toUpperCase(), STATE, 't', { user: { userId: 'u' } });
  return { answered, logged, sent, cleared };
};

test('naming the agency starts the ride that was waiting', async () => {
  for (const [body, agency] of [['TTC', 'TTC'], ['the ttc', 'TTC'], ['Go transit.', 'GO Transit']]) {
    const { answered, logged, cleared } = await reply(body);
    assert.equal(answered, true);
    assert.equal(cleared, 1);
    assert.deepEqual(logged[0].slice(2, 7), ['Spadina and College', '510', null, agency, { startTime: 1, agencyExplicit: true }]);
  }
});

test('an unknown name starts nothing and says how to use it anyway', async () => {
  const { answered, logged, sent } = await reply('idk');
  assert.equal(answered, true);
  assert.equal(logged.length, 0);
  assert.match(sent[0], /no ride was started/);
});

test('a ride texted again or another command is handled as usual', async () => {
  for (const body of ['510\nSpadina\nTTC', '504 King to Spadina TTC', 'END', 'SETTINGS', 'STATUS']) {
    const { answered, logged, sent } = await reply(body);
    assert.equal(answered, false, body);
    assert.equal(logged.length + sent.length, 0, body);
  }
});

test('DISCARD drops the waiting ride', async () => {
  const { answered, logged, sent, cleared } = await reply('DISCARD');
  assert.equal(answered, true);
  assert.equal(cleared, 1);
  assert.equal(logged.length, 0);
  assert.equal(sent.length, 1);
});

test('a waiting question is saved without undefined fields, which Firestore refuses', () => {
  const startTime = new Date(1);
  const saved = withoutUndefined({ type: 'x', direction: null, options: { startTime, nameWithDirection: undefined }, list: [{ a: undefined, b: 0 }] });
  assert.deepEqual(saved, { type: 'x', direction: null, options: { startTime }, list: [{ b: 0 }] });
  assert.equal(saved.options.startTime, startTime);
});

test('"start the new ride?": END [stop] is passed on, a bare END asks again, FORGOT still works', async () => {
  const state = { type: 'confirm_start', activeTrip: { id: 'old', route: '510', startTime: 1 }, newTrip: { route: '504' } };
  const run = async (body) => {
    const confirmed = [], sent = [], saved = [];
    const { handlePendingState } = createPendingHandlers({
      getRouteDisplay: (route) => route, getStopDisplay: (code, name) => name,
      db: { collection: () => ({ doc: () => ({ update: async (fields) => { saved.push(fields); } }) }) },
      handlers: { handleConfirmStart: async (...args) => { confirmed.push(args[4]); } },
      sendSmsReply: async (phone, message) => { sent.push(message); },
      clearPendingState: async () => {}, logger: { warn: () => {} }, generateTraceId: () => 't',
    });
    await handlePendingState('+1', body, body.toUpperCase(), state, 't', { user: { userId: 'u' } });
    return { confirmed, sent, saved };
  };
  for (const body of ['END Union', 'end\nUnion', 'STOP Union']) {
    assert.equal((await run(body)).confirmed[0].stop, 'Union', body);
  }
  assert.deepEqual((await run('START')).confirmed, [undefined]);
  for (const body of ['END', 'end trip']) {
    const { confirmed, sent } = await run(body);
    assert.equal(confirmed.length, 0);
    assert.match(sent[0], /^Reply END \[stop\] or START to begin 504/);
  }
  assert.equal((await run('FORGOT')).saved[0].incomplete, true);
});
