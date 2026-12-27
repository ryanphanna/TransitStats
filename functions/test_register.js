/**
 * REGISTER / verification must resolve the account through Firebase Auth,
 * never through the client-writable profile `email` field.
 * Run with: node --test test_register.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { FieldValue: realFieldValue } = require('firebase-admin/firestore');

function load({ authUid = 'auth-uid', verification = null, link = null, allowed = true, emailSent = true } = {}) {
  const path = require.resolve('./lib/handlers-commands');
  delete require.cache[path];
  const calls = { emails: [], pending: [], sms: [], phoneUpdates: [], phoneSets: [], profileSets: [], profileQueries: [], authLookups: [] };
  const store = { limits: {}, verification: verification && { expiresAt: { toDate: () => new Date(Date.now() + 60000) }, ...verification } };

  const dbModule = {
    sendSmsReply: async () => {},
    getActiveTrip: async () => null,
    getRecentCompletedTrips: async () => [],
    setPendingState: async (phone, state) => { calls.pending.push(state); },
    clearPendingState: async () => {},
    storeVerificationCode: async (phone, email, code) => { store.verification = { email, code }; },
    getVerificationData: async () => verification,
    isEmailAllowed: async () => allowed,
    isEmailAdmin: async () => false,
    getUserByPhone: async () => link,
    getUserProfile: async () => null,
    getAuthUidByEmail: async (email) => { calls.authLookups.push(email); return authUid; },
    FieldValue: realFieldValue,
    Timestamp: { fromDate: (d) => d },
    db: {
      _tx: Promise.resolve(),
      // One transaction at a time, each seeing the previous one's writes.
      runTransaction(callback) {
        const run = this._tx.then(async () => {
          const writes = [];
          const result = await callback({
            get: ref => ref.get(),
            update: (ref, value) => writes.push(() => ref.update(value)),
            delete: ref => writes.push(() => ref.delete()),
            set: (ref, value) => writes.push(() => ref.set(value)),
          });
          for (const write of writes) await write();
          return result;
        });
        this._tx = run.catch(() => {});
        return run;
      },
      collection: (name) => ({
        doc: (id) => ({
          set: async (value, options) => {
            if (name === 'emailLimits') store.limits[id] = value;
            if (name === 'phoneNumbers') calls.phoneSets.push({ id, value });
            if (name === 'profiles') calls.profileSets.push({ id, value, options });
          },
          update: async (value) => {
            if (name === 'phoneNumbers') calls.phoneUpdates.push({ id, value });
            if (name !== 'smsVerification' || !store.verification) return;
            for (const [key, change] of Object.entries(value)) {
              store.verification[key] = change?.constructor?.name === 'NumericIncrementTransform'
                ? Number(store.verification[key] || 0) + change.operand
                : change;
            }
          },
          delete: async () => { if (name === 'smsVerification') store.verification = null; },
          get: async () => name === 'smsVerification'
            ? { exists: Boolean(store.verification), data: () => store.verification }
            : { exists: name === 'emailLimits' && Boolean(store.limits[id]), data: () => store.limits[id] },
        }),
        where: (...args) => {
          if (name === 'profiles') calls.profileQueries.push(args);
          return { limit: () => ({ get: async () => ({ empty: false, docs: [{ id: 'PROFILE-UID' }] }) }) };
        },
      }),
    },
  };

  const originalLoad = Module._load;
  Module._load = function patched(request, parent, isMain) {
    if (parent && parent.id === path) {
      if (request === './db') return dbModule;
      if (request === './email') return { sendEmail: async (email) => { calls.emails.push(email); return emailSent; } };
      if (request === './twilio') return { sendSmsReply: async (_to, message) => { calls.sms.push(message); } };
    }
    return originalLoad(request, parent, isMain);
  };
  try {
    return { mod: require('./lib/handlers-commands'), calls, store };
  } finally {
    Module._load = originalLoad;
  }
}

test('REGISTER finds the account via Firebase Auth, not a profiles query', async () => {
  const { mod, calls } = load({ authUid: 'auth-uid' });
  await mod.handleRegister('+15195550143', 'Rider@Example.com');
  assert.equal(calls.authLookups.length, 1);
  assert.equal(calls.profileQueries.length, 0);
  assert.match(calls.sms.at(-1), /Code sent/);
});

test('REGISTER emails the code to the account and waits for it to be texted back', async () => {
  const { mod, calls, store } = load();
  await mod.handleRegister('+15195550143', 'Rider@Example.com');
  assert.equal(calls.emails.length, 1);
  assert.equal(calls.emails[0].to, 'rider@example.com');
  assert.equal(calls.emails[0].subject, 'TransitStats SMS Verification Code');
  assert.ok(calls.emails[0].text.includes(store.verification.code));
  assert.ok(calls.emails[0].html.includes(store.verification.code));
  assert.deepEqual(calls.pending, [{ type: 'awaiting_verification', email: 'rider@example.com' }]);
});

test('REGISTER never says a code was sent when the email failed, and keeps no code', async () => {
  const { mod, calls, store } = load({ emailSent: false });
  await mod.handleRegister('+15195550143', 'rider@example.com');
  assert.deepEqual(calls.sms, ['Could not finish setting up this number. Please get in touch for help.']);
  assert.deepEqual(calls.pending, []);
  assert.equal(store.verification, null);
});

test('REGISTER stops emailing codes to one address after 5 in an hour, whichever phone asks', async () => {
  const { mod, calls, store } = load();
  for (let i = 0; i < 5; i++) await mod.handleRegister(`+1519555014${i}`, 'rider@example.com');
  const before = { ...store.verification };
  await mod.handleRegister('+15195550149', 'Rider@Example.com');
  assert.equal(calls.emails.length, 5);
  assert.equal(calls.pending.length, 5);
  assert.deepEqual(store.verification, before); // no new code kept
  assert.equal(calls.sms.at(-1), 'Could not finish setting up this number. Please get in touch for help.');

  await mod.handleRegister('+15195550149', 'other@example.com');
  assert.equal(calls.emails.length, 6);
});

test('REGISTER refuses when no verified Firebase Auth account has that email', async () => {
  const { mod, calls } = load({ authUid: null });
  await mod.handleRegister('+15195550143', 'rider@example.com');
  assert.equal(calls.sms.at(-1), 'No account found for that email. Try the one you signed in with, or visit transitstats.fyi.');
  assert.doesNotMatch(calls.sms.at(-1), /@|sign up/i);
});

test('verification links the phone to the Auth uid, ignoring any profile with a matching email', async () => {
  const { mod, calls } = load({
    authUid: 'auth-uid',
    verification: { code: '123456', attempts: 0, email: 'rider@example.com' },
  });
  await mod.handleVerificationCode('+15195550143', '123456');
  assert.equal(calls.profileQueries.length, 0);
  assert.equal(calls.phoneSets.length, 1);
  assert.equal(calls.phoneSets[0].value.userId, 'auth-uid');
  // Replying with the emailed code is what confirms a number.
  assert.equal(calls.phoneSets[0].value.loginConfirmed, true);
  // The rider's own profile gets a masked copy for Settings (last 4 only).
  assert.deepEqual(calls.profileSets, [{
    id: 'auth-uid', value: { linkedPhoneMasked: '(•••) •••-0143' }, options: { merge: true },
  }]);
});

test('verification does not link when the Auth account is gone or unverified', async () => {
  const { mod, calls } = load({
    authUid: null,
    verification: { code: '123456', attempts: 0, email: 'rider@example.com' },
  });
  await mod.handleVerificationCode('+15195550143', '123456');
  assert.equal(calls.phoneSets.length, 0);
  assert.match(calls.sms.at(-1), /Account not found/);
});

test('parallel wrong codes cannot exceed 3 attempts, and a correct code is single-use', async () => {
  const { mod, calls } = load({
    authUid: 'auth-uid',
    verification: { code: '123456', attempts: 0, email: 'rider@example.com' },
  });
  await Promise.all(Array.from({ length: 12 }, (_, i) => mod.handleVerificationCode('+15195550143', String(100000 + i))));
  assert.equal(calls.sms.filter(message => message === 'Invalid code.').length, 3);

  // Locked now: the right code does not link the phone.
  await mod.handleVerificationCode('+15195550143', '123456');
  assert.equal(calls.phoneSets.length, 0);
});

test('two simultaneous correct submissions link the phone exactly once', async () => {
  const { mod, calls } = load({
    authUid: 'auth-uid',
    verification: { code: '123456', attempts: 0, email: 'rider@example.com' },
  });
  await Promise.all([0, 1].map(() => mod.handleVerificationCode('+15195550143', '123456')));
  assert.equal(calls.phoneSets.length, 1);
  assert.equal(calls.sms.filter(message => /Phone linked/.test(message)).length, 1);
});

test('help text never advertises a bare STOP line as a way to end a trip (STOP is a Twilio opt-out keyword)', async () => {
  const { mod, calls } = load();
  await mod.handleHelp('+15195550143');
  const help = calls.sms.at(-1);
  assert.match(help, /END \[?|END\n/);
  assert.doesNotMatch(help, /^STOP$/m);
  assert.doesNotMatch(help, /\bSTOP\b to end|END or STOP|END\/STOP/i);
});

test('a code reply confirms an existing invite link in place, even when its email is unverified', async () => {
  const { mod, calls } = load({
    authUid: null, // an invite account's email isn't verified yet, so Auth lookup says no
    link: { userId: 'invite-uid', email: 'rider@example.com', loginConfirmed: false },
    verification: { code: '123456', attempts: 0, email: 'rider@example.com' },
  });
  await mod.handleVerificationCode('+15195550143', '123456');
  assert.deepEqual(calls.phoneSets, []);
  assert.deepEqual(calls.phoneUpdates, [{ id: '+15195550143', value: { loginConfirmed: true } }]);
  assert.deepEqual(calls.profileSets.map(set => [set.id, set.value]), [['invite-uid', { linkedPhoneMasked: '(•••) •••-0143' }]]);
});

test('a code for a different email never confirms an existing link', async () => {
  const { mod, calls } = load({
    link: { userId: 'invite-uid', email: 'rider@example.com', loginConfirmed: false },
    verification: { code: '123456', attempts: 0, email: 'someone-else@example.com' },
  });
  await mod.handleVerificationCode('+15195550143', '123456');
  assert.deepEqual(calls.phoneUpdates, []);
  assert.deepEqual(calls.phoneSets, []);
  assert.deepEqual(calls.profileSets, []);
});

test('REGISTER from an unconfirmed number does not reveal the owner\'s email', async () => {
  const unconfirmed = load({ link: { userId: 'u', email: 'owner@example.com', loginConfirmed: false } });
  await unconfirmed.mod.handleRegister('+15195550143', 'me@example.com');
  assert.doesNotMatch(unconfirmed.calls.sms.join(' '), /owner@example\.com/);

  const confirmed = load({ link: { userId: 'u', email: 'owner@example.com' } });
  await confirmed.mod.handleRegister('+15195550143', 'me@example.com');
  assert.match(confirmed.calls.sms.join(' '), /owner@example\.com/);
});

test('REGISTER with an email we can\'t match gets the approved wording, with no invite language', async () => {
  const { mod, calls } = load({ allowed: false });
  await mod.handleRegister('+15195550143', 'nobody@example.com');
  assert.equal(calls.sms.at(-1), 'No account found for that email. Try the one you signed in with, or visit transitstats.fyi.');
  assert.doesNotMatch(calls.sms.at(-1), /invite/i);
});

test('maskPhone keeps only the last four digits', () => {
  const { maskPhone } = require('./lib/linked-phone');
  assert.equal(maskPhone('+14165550123'), '(•••) •••-0123');
  assert.equal(maskPhone('+447700900123'), '••• 0123');
  assert.equal(maskPhone(''), null);
});
