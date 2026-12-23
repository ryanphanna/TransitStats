/**
 * Daily limit on reply texts (PLA-595): the real dispatcher, handlers,
 * sendSmsReply and counter, over an in-memory Firestore.
 * Run with: node --test test_reply_limit.js
 */

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.TS_TEST_MODE = '1';
process.env.TS_TEST_REPLY_LIMIT = '1'; // count replies even in test mode
process.env.TWILIO_AUTH_TOKEN = 'test-token'; // keys the source-phone tag

// --- In-memory Firestore whose transactions conflict and retry like the real one ---
const docs = new Map(); // path -> { data, version }
let version = 0;
let failTransactions = false;

const tick = () => new Promise(resolve => setImmediate(resolve));
const write = (path, data, merge) => {
  const old = merge ? docs.get(path)?.data : undefined;
  docs.set(path, { data: { ...old, ...data }, version: ++version });
};
const snapshot = (path) => {
  const entry = docs.get(path);
  return { exists: !!entry, data: () => entry && { ...entry.data } };
};
const ref = (path) => ({
  path,
  get: async () => { await tick(); return snapshot(path); },
  set: async (data, opts) => { await tick(); write(path, data, opts?.merge); },
  update: async (data) => { await tick(); write(path, data, true); },
  delete: async () => { docs.delete(path); },
});
const emptyQuery = {
  where: () => emptyQuery,
  orderBy: () => emptyQuery,
  limit: () => emptyQuery,
  get: async () => ({ empty: true, docs: [], size: 0, forEach: () => {} }),
};
const fakeDb = {
  collection: (name) => ({ ...emptyQuery, doc: (id = `auto${++version}`) => ref(`${name}/${id}`), add: async () => {} }),
  runTransaction: async (fn) => {
    if (failTransactions) throw new Error('firestore unavailable');
    for (;;) {
      const reads = new Map();
      const writes = [];
      const result = await fn({
        get: async (r) => {
          await tick();
          reads.set(r.path, docs.get(r.path)?.version);
          return snapshot(r.path);
        },
        set: (r, data, opts) => writes.push([r.path, data, opts?.merge]),
      });
      await tick();
      if ([...reads].every(([path, seen]) => docs.get(path)?.version === seen)) {
        writes.forEach(w => write(...w));
        return result;
      }
    }
  },
};
const stamp = (d) => ({ toDate: () => d });
const core = {
  db: fakeDb,
  FieldValue: { serverTimestamp: () => new Date(), increment: v => v },
  Timestamp: { now: () => stamp(new Date()), fromDate: stamp },
};

function stubModule(path, exports) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

stubModule('./lib/db/core', core);
const rateLimit = require('./lib/db/rate-limit');

const PHONE = '+15550100001';
let link;
let admin;
let profile;
let lastAgency;
let stopInBothAgencies;
let photo; // what the stop-sign reader returns

const trips = () => [...docs].filter(([path]) => path.startsWith('trips/')).map(([, entry]) => entry.data);
const openTrips = () => trips().filter(trip => !trip.endTime);
const startOpenTrip = () => write('trips/old', { userId: 'user_1', route: '501', agency: 'TTC', startStopName: 'Union Station', startTime: stamp(new Date(Date.now() - 600000)) });

const pending = require('./lib/db/trips'); // the real pending-question reads and writes
stubModule('./lib/db/index', {
  ...rateLimit,
  ...core,
  getFirestore: () => fakeDb,
  getUserByPhone: async () => link,
  getUserProfile: async () => profile,
  isEmailAdmin: async () => admin,
  isExperimentalIntelligenceEnabled: async () => false,
  getPendingState: pending.getPendingState,
  setPendingState: pending.setPendingState,
  clearPendingState: pending.clearPendingState,
  getActiveTrip: async () => {
    const found = [...docs].find(([path, entry]) => path.startsWith('trips/') && !entry.data.endTime);
    return found ? { id: found[0].slice('trips/'.length), ...found[1].data } : null;
  },
  createTrip: async (data) => {
    const id = `t${++version}`;
    write(`trips/${id}`, { ...data, startTime: stamp(new Date()) });
    return id;
  },
  getLastTripAgency: async () => lastAgency,
  getImportedAgencies: async () => [],
  getRecentCompletedTrips: async () => [],
  getTripCount: async () => 2,
  getStopsLibrary: async () => [],
  findMatchingStops: async () => [],
  getRoutesAtStop: async () => null,
  lookupStop: async () => null,
  lookupStopCheck: async () => (stopInBothAgencies ? { status: 'found', stop: {} } : { status: 'notFound', stop: null }),
});
stubModule('./lib/gemini', { ...require('./lib/gemini'), parseStopSignImage: async () => photo });
global.fetch = async () => ({ ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new ArrayBuffer(1) });

const { dispatch } = require('./lib/dispatcher');
const { sendSmsReply, getCapturedReplies, clearCapturedReplies, apiContextStorage } = require('./lib/twilio');
const { limitReplies } = require('./lib/reply-limit');
const { phoneTag } = require('./lib/phone-confirmation');
const text = require('./lib/sms-text');

const LIMIT = rateLimit.DAILY_REPLY_LIMIT;
const { tripDayKey } = require('./lib/trip-stats');
const today = () => tripDayKey(new Date(), 'America/Toronto');
const used = (count) => docs.set(`rateLimits/${PHONE}`, { data: { replyDay: today(), replyCount: count }, version: ++version });
const counted = () => docs.get(`rateLimits/${PHONE}`)?.data.replyCount;
let sid = 0;
const send = (body) => dispatch(PHONE, body, `SM${++sid}`);
const sendPhoto = () => dispatch(PHONE, '', `SM${++sid}`, { numMedia: 1, mediaUrl: 'https://api.twilio.com/photo' });
const sent = () => getCapturedReplies().map(r => r.message);
const reply = (message = 'hello') => limitReplies(() => sendSmsReply(PHONE, message));

beforeEach(() => {
  docs.clear();
  clearCapturedReplies();
  failTransactions = false;
  admin = false;
  link = { userId: 'user_1', email: 'rider@example.com' };
  profile = { defaultAgency: 'TTC' };
  lastAgency = null;
  stopInBothAgencies = false;
  photo = null;
});

test('replies under the limit are sent as written', async () => {
  used(LIMIT - 2);
  await reply('a');
  assert.deepEqual(sent(), ['a']);
});

test('the reply that reaches the limit is sent, then the notice, then nothing', async () => {
  used(LIMIT - 1);
  assert.equal(await reply('a'), true);
  assert.equal(await reply('b'), true);
  assert.equal(await reply('c'), true);
  assert.deepEqual(sent(), ['a', text.REPLY_LIMIT_NOTICE]);
  assert.equal(counted(), LIMIT);
});

test('two replies at once for the last free one: one reply, one notice', async () => {
  used(LIMIT - 1);
  await Promise.all([reply('a'), reply('b')]);
  assert.equal(sent().length, 2);
  assert.equal(sent().filter(m => m === text.REPLY_LIMIT_NOTICE).length, 1);
});

test('the count starts over at Toronto midnight, not UTC midnight', async () => {
  const lateEvening = new Date('2026-12-21T04:59:00Z'); // 23:59 on the 20th in Toronto
  const afterMidnight = new Date('2026-12-21T05:00:00Z');
  docs.set(`rateLimits/${PHONE}`, { data: { replyDay: '2026-12-20', replyCount: LIMIT }, version: ++version });
  assert.equal(await rateLimit.countReply(PHONE, { now: new Date('2026-12-21T00:30:00Z') }), 'mute');
  assert.equal(await rateLimit.countReply(PHONE, { now: lateEvening }), 'mute');
  assert.equal(await rateLimit.countReply(PHONE, { now: afterMidnight }), 'send');
  assert.equal(counted(), 1);
});

test('the per-minute inbound limit keeps the daily count, and copes with a doc without its fields', async () => {
  used(LIMIT);
  delete process.env.TS_TEST_MODE;
  try {
    assert.equal(await rateLimit.isRateLimited(PHONE), false); // no window fields yet
    docs.get(`rateLimits/${PHONE}`).data.resetAt = stamp(new Date(0));
    assert.equal(await rateLimit.isRateLimited(PHONE), false); // window rolls over
  } finally {
    process.env.TS_TEST_MODE = '1';
  }
  assert.equal(counted(), LIMIT);
});

test('admin accounts get no notice and are never muted', async () => {
  admin = true;
  used(LIMIT - 1);
  await reply('a');
  await reply('b');
  assert.deepEqual(sent(), ['a', 'b']);
});

test('a counter failure sends the reply anyway', async () => {
  used(LIMIT);
  failTransactions = true;
  await reply('still here');
  assert.deepEqual(sent(), ['still here']);
});

test('texts sent outside an inbound text (login codes, welcome) are not counted or muted', async () => {
  used(LIMIT);
  await sendSmsReply(PHONE, 'code');
  assert.deepEqual(sent(), ['code']);
  assert.equal(counted(), LIMIT);
});

test('a muted END still ends the ride', async () => {
  link = { userId: 'user_1', email: 'rider@example.com', loginConfirmed: false };
  write('trips/trip_1', { route: '504', startTime: stamp(new Date(Date.now() - 600000)), sourcePhone: phoneTag(PHONE) });
  used(LIMIT);
  await dispatch(PHONE, 'END Union Station', 'SM1');
  assert.deepEqual(sent(), []);
  assert.ok(docs.get('trips/trip_1')?.data.endTime, 'trip was saved as ended');
});

test('a text from a linked number counts its reply', async () => {
  await dispatch(PHONE, 'STATUS', 'SM1');
  assert.deepEqual(sent(), [text.NO_ACTIVE_TRIP]);
  assert.equal(counted(), 1);
});

test('HELP is answered past the limit and is not counted', async () => {
  used(LIMIT);
  await dispatch(PHONE, 'help', 'SM1');
  assert.deepEqual(sent(), [text.helpText(text.HELP_COMMANDS)]);
  assert.equal(counted(), LIMIT);
});

test('a web or app command is neither counted nor muted', async () => {
  used(LIMIT);
  const context = { isApiRequest: true, replies: [] };
  await apiContextStorage.run(context, () => dispatch(
    'web:user_1', 'STATUS', 'api_1', { numMedia: 0, apiOwner: { userId: 'user_1', email: 'rider@example.com' } }
  ));
  assert.deepEqual(context.replies, [text.NO_ACTIVE_TRIP]);
  assert.equal(docs.get('rateLimits/web:user_1'), undefined);
});

// --- Past the limit: replies that leave no ride started or ended still go out ---

/** END after the ride is saved: processed, and its confirmation is muted. */
async function endsSilently() {
  clearCapturedReplies();
  await send('END Spadina Station');
  assert.equal(openTrips().length, 0);
  assert.deepEqual(sent(), []);
}

test('past the limit, "which agency?" is sent, and the answer saves the ride', async () => {
  used(LIMIT);
  lastAgency = 'GO Transit';
  stopInBothAgencies = true;
  await send('504\nKing Station\nEastbound');
  assert.equal(sent().length, 1);
  assert.equal(trips().length, 0);

  await send('what now'); // the reminder stays muted
  assert.equal(sent().length, 1);

  await send('2');
  assert.equal(openTrips().length, 1);
  assert.equal(openTrips()[0].agency, 'TTC');
  await endsSilently();
});

test('past the limit, "you already have a trip" is sent, and START saves the new ride', async () => {
  used(LIMIT);
  startOpenTrip();
  await send('504\nKing Station\nEastbound');
  assert.equal(sent().length, 1);
  assert.equal(trips().length, 1);

  await send('what now'); // the reminder stays muted
  assert.equal(sent().length, 1);

  await send('START');
  assert.deepEqual(openTrips().map(t => t.route), ['504']);
  await endsSilently();
});

test('past the limit, the photo "which stop?" is sent, and the answer saves the ride', async () => {
  used(LIMIT);
  photo = { routes: [{ route: '504' }] };
  await sendPhoto();
  assert.deepEqual(sent(), [text.mmsStopNeeded(['504'])]);
  assert.equal(trips().length, 0);

  await send('King Station');
  assert.equal(openTrips().length, 1);
  await endsSilently();
});

test('past the limit, the photo "which route?" is sent, and the answer saves the ride', async () => {
  used(LIMIT);
  photo = { stopName: 'King Station', routes: [{ route: '504' }, { route: '501' }] };
  await sendPhoto();
  assert.deepEqual(sent(), [text.mmsMultipleRoutes('King Station', ['504', '501'])]);
  assert.equal(trips().length, 0);

  await send('what now'); // the reminder stays muted
  assert.equal(sent().length, 1);

  await send('1');
  assert.deepEqual(openTrips().map(t => t.route), ['504']);
  await endsSilently();
});

test('past the limit, a rejected END is still explained and the ride stays open', async () => {
  used(LIMIT);
  startOpenTrip();
  await send('END 2'); // no numbered choices were offered
  assert.deepEqual(sent(), [text.endStopNotUnderstood('501')]);
  assert.equal(openTrips().length, 1);
  await endsSilently();
});

test('the extra replies stop at their own limit, then everything is muted', async () => {
  used(LIMIT);
  const extra = rateLimit.DAILY_UNSAVED_RIDE_REPLY_LIMIT;
  for (let i = 0; i < extra + 3; i++) await send(`END Stop ${i}`); // no ride to end
  assert.deepEqual(sent(), Array(extra).fill(text.NO_ACTIVE_TRIP_TO_END));
});

test('the extra limit holds when replies overlap, and starts over the next day', async () => {
  used(LIMIT);
  const extra = rateLimit.DAILY_UNSAVED_RIDE_REPLY_LIMIT;
  const verdicts = await Promise.all(
    Array.from({ length: extra + 3 }, () => rateLimit.countReply(PHONE, { rideNotSaved: true }))
  );
  assert.equal(verdicts.filter(v => v === 'send').length, extra);
  assert.equal(await rateLimit.countReply(PHONE, { rideNotSaved: true }), 'mute');

  const tomorrow = new Date(Date.now() + 36 * 3600000);
  assert.equal(await rateLimit.countReply(PHONE, { rideNotSaved: true, now: tomorrow }), 'send');
  assert.equal(docs.get(`rateLimits/${PHONE}`).data.extraReplyCount, 0);
});

test('an unlinked number goes silent at the limit, with no notice', async () => {
  link = null;
  used(LIMIT - 1);
  await reply('a');
  await reply('b');
  assert.deepEqual(sent(), ['a']);
});
