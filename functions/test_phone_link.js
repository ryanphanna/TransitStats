const assert = require('node:assert/strict');
const test = require('node:test');
const { createOtpHandlers } = require('./lib/otp');
const { createPhoneLinkHandlers } = require('./lib/phone-link');

class FakeResponse {
  constructor() { this.statusCode = 200; this.body = null; }
  status(code) { this.statusCode = code; return this; }
  json(body) { this.body = body; return this; }
}

function applyChange(current, value) {
  const next = { ...current };
  for (const [key, change] of Object.entries(value)) {
    const kind = change?.constructor?.name;
    if (kind === 'DeleteTransform') delete next[key];
    else if (kind === 'NumericIncrementTransform') next[key] = Number(current[key] || 0) + change.operand;
    else if (kind === 'ServerTimestampTransform') next[key] = 'SERVER_TS';
    else if (kind === 'ArrayRemoveTransform') {
      next[key] = (current[key] || []).filter(v => !change.elements.includes(v));
    }
    else next[key] = change;
  }
  return next;
}

function createFakeDb(seed = {}) {
  const data = new Map(Object.entries(seed));
  const ref = (collection, id) => ({
    collection, id,
    async get() {
      const value = data.get(`${collection}/${id}`);
      return { exists: value !== undefined, data: () => value };
    },
    async set(value, options = {}) {
      const base = options.merge ? (data.get(`${collection}/${id}`) || {}) : {};
      data.set(`${collection}/${id}`, applyChange(base, value));
    },
    async update(value) {
      if (!data.has(`${collection}/${id}`)) throw new Error('NOT_FOUND');
      data.set(`${collection}/${id}`, applyChange(data.get(`${collection}/${id}`), value));
    },
    async delete() { data.delete(`${collection}/${id}`); },
  });
  const query = (collection, field, value) => ({
    limit() { return this; },
    async get() {
      const docs = [...data.entries()]
        .filter(([key, item]) => key.startsWith(`${collection}/`) && item?.[field] === value)
        .map(([key, item]) => ({ id: key.slice(collection.length + 1), data: () => item }));
      return { empty: docs.length === 0, docs };
    },
  });
  return {
    data,
    collection(name) {
      return { doc: id => ref(name, id), where: (field, op, value) => query(name, field, value) };
    },
    async runTransaction(callback) {
      const writes = [];
      const result = await callback({
        get: reference => reference.get(),
        set: (reference, value, options) => writes.push(() => reference.set(value, options)),
        update: (reference, value) => writes.push(() => reference.update(value)),
        delete: reference => writes.push(() => reference.delete()),
      });
      for (const write of writes) await write();
      return result;
    },
    batch() {
      const ops = [];
      return {
        delete(reference) { ops.push(() => reference.delete()); },
        async commit() { for (const op of ops) await op(); },
      };
    },
  };
}

const ME = { uid: 'me', email: 'me@example.com', emailVerified: true, traceId: 't' };
const MY_PHONE = '+15195550101';

function harness(seed = {}, { turnstileResult = { success: true, reason: 'ok' } } = {}) {
  const db = createFakeDb({ 'allowedUsers/me@example.com': { email: 'me@example.com' }, ...seed });
  const sent = [];
  const logger = { info() {}, warn() {}, error() {} };
  const otp = createOtpHandlers({
    db,
    adminAuth: {},
    async sendSmsReply(phone, message) { sent.push({ phone, message }); return true; },
    async verifyTurnstile() { return turnstileResult; },
    async getTurnstileMode() { return 'enforce'; },
    logger,
  });
  const link = createPhoneLinkHandlers({
    db, passesTurnstile: otp.passesTurnstile, sendLimitedCode: otp.sendLimitedCode, logger,
  });
  const req = body => ({ body: { turnstileToken: 'tok', ...body }, headers: { 'x-forwarded-for': '203.0.113.9' } });
  async function call(handler, body, caller = ME) {
    const res = new FakeResponse();
    await link[handler](req(body), res, caller);
    return res;
  }
  const lastCode = () => sent.at(-1).message.match(/is: (\d{6})/)[1];
  return { db, sent, call, lastCode };
}

test('link success: code is texted, then the number is linked and masked on the profile', async () => {
  const h = harness({ [`smsState/${MY_PHONE}`]: { type: 'stale' } });
  const request = await h.call('handleRequestLink', { phoneNumber: '(519) 555-0101' });
  assert.equal(request.statusCode, 200);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].phone, MY_PHONE);
  assert.match(h.sent[0].message, /link this phone/);
  // Shares the sign-in per-number limit record.
  assert.equal(h.db.data.get(`phoneLoginOtpLimits/${MY_PHONE}`).sentAt.length, 1);

  const verify = await h.call('handleVerifyLink', { phoneNumber: MY_PHONE, code: h.lastCode() });
  assert.equal(verify.statusCode, 200);
  assert.equal(verify.body.linkedPhoneMasked, '(•••) •••-0101');
  const link = h.db.data.get(`phoneNumbers/${MY_PHONE}`);
  assert.equal(link.userId, 'me');
  assert.equal(link.email, 'me@example.com');
  assert.equal(link.loginConfirmed, true);
  assert.equal(h.db.data.get('profiles/me').linkedPhoneMasked, '(•••) •••-0101');
  assert.equal(h.db.data.has(`smsState/${MY_PHONE}`), false);
  assert.equal(h.db.data.has(`phoneLinkVerification/${MY_PHONE}`), false, 'the code is used up');
});

test('wrong code is refused, counted, and locks after three tries', async () => {
  const h = harness();
  await h.call('handleRequestLink', { phoneNumber: MY_PHONE });
  const right = h.lastCode();
  const wrong = right === '111111' ? '222222' : '111111';
  for (let i = 0; i < 3; i++) {
    const res = await h.call('handleVerifyLink', { phoneNumber: MY_PHONE, code: wrong });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /isn't right/);
  }
  const locked = await h.call('handleVerifyLink', { phoneNumber: MY_PHONE, code: right });
  assert.equal(locked.statusCode, 400);
  assert.match(locked.body.error, /Too many/);
  assert.equal(h.db.data.has(`phoneNumbers/${MY_PHONE}`), false);
});

test('a code requested by someone else cannot be used', async () => {
  const h = harness({ 'allowedUsers/other@example.com': { email: 'other@example.com' } });
  const other = { uid: 'other', email: 'other@example.com', emailVerified: true, traceId: 't' };
  await h.call('handleRequestLink', { phoneNumber: MY_PHONE }, other);
  const res = await h.call('handleVerifyLink', { phoneNumber: MY_PHONE, code: h.lastCode() });
  assert.equal(res.statusCode, 400);
  assert.equal(h.db.data.has(`phoneNumbers/${MY_PHONE}`), false);
});

test('a number linked to another account is refused only after the code proves the phone', async () => {
  const h = harness({
    [`phoneNumbers/${MY_PHONE}`]: { userId: 'other', email: 'other@example.com', loginConfirmed: true },
  });
  const request = await h.call('handleRequestLink', { phoneNumber: MY_PHONE });
  assert.equal(request.statusCode, 200, 'the request answers the same either way');

  const wrong = await h.call('handleVerifyLink', { phoneNumber: MY_PHONE, code: '000000' });
  assert.equal(wrong.statusCode, 400);

  const verify = await h.call('handleVerifyLink', { phoneNumber: MY_PHONE, code: h.lastCode() });
  assert.equal(verify.statusCode, 409);
  assert.match(verify.body.error, /another account/);
  assert.equal(h.db.data.get(`phoneNumbers/${MY_PHONE}`).userId, 'other');
  assert.equal(h.db.data.get('profiles/me'), undefined);
});

test('a number invited for another email is refused', async () => {
  const h = harness({ 'allowedUsers/other@example.com': { email: 'other@example.com', phone: MY_PHONE } });
  await h.call('handleRequestLink', { phoneNumber: MY_PHONE });
  const verify = await h.call('handleVerifyLink', { phoneNumber: MY_PHONE, code: h.lastCode() });
  assert.equal(verify.statusCode, 409);
  assert.equal(h.db.data.has(`phoneNumbers/${MY_PHONE}`), false);
});

test('one phone per account: a second link is refused before any text', async () => {
  const h = harness({ 'phoneNumbers/+15195550999': { userId: 'me', email: 'me@example.com', loginConfirmed: true } });
  const res = await h.call('handleRequestLink', { phoneNumber: MY_PHONE });
  assert.equal(res.statusCode, 409);
  assert.equal(h.sent.length, 0);
});

test('only invited, verified-email accounts can link, and Turnstile and the cooldown apply', async () => {
  const unverified = harness();
  const res = await unverified.call('handleRequestLink', { phoneNumber: MY_PHONE }, { ...ME, emailVerified: false });
  assert.equal(res.statusCode, 403);
  assert.equal(unverified.sent.length, 0);

  const bot = harness({}, { turnstileResult: { success: false, reason: 'missing_token' } });
  const blocked = await bot.call('handleRequestLink', { phoneNumber: MY_PHONE });
  assert.equal(blocked.statusCode, 403);
  assert.equal(bot.sent.length, 0);

  const h = harness();
  assert.equal((await h.call('handleRequestLink', { phoneNumber: MY_PHONE })).statusCode, 200);
  const again = await h.call('handleRequestLink', { phoneNumber: MY_PHONE });
  assert.equal(again.statusCode, 429);
  assert.equal(h.sent.length, 1);
});

test('the daily per-number cap is shared with phone sign-in', async () => {
  const now = Date.now();
  const h = harness({ [`phoneLoginOtpLimits/${MY_PHONE}`]: { sentAt: Array.from({ length: 10 }, (_, i) => now - (i + 1) * 1000) } });
  const res = await h.call('handleRequestLink', { phoneNumber: MY_PHONE });
  assert.equal(res.statusCode, 429);
  assert.match(res.body.error, /Daily text limit/);
  assert.equal(h.sent.length, 0);
});

test('unlink removes the link, its texting state and the masked phone; other riders untouched', async () => {
  const h = harness({
    [`phoneNumbers/${MY_PHONE}`]: { userId: 'me', email: 'me@example.com', loginConfirmed: true },
    [`smsState/${MY_PHONE}`]: { type: 'awaiting_stop' },
    'profiles/me': { displayName: 'Me', linkedPhoneMasked: '(•••) •••-0101' },
    'phoneNumbers/+15195550202': { userId: 'other', email: 'other@example.com', loginConfirmed: true },
    'smsState/+15195550202': { type: 'awaiting_stop' },
  });
  const res = await h.call('handleUnlink', {});
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.unlinked, 1);
  assert.equal(h.db.data.has(`phoneNumbers/${MY_PHONE}`), false);
  assert.equal(h.db.data.has(`smsState/${MY_PHONE}`), false);
  assert.deepEqual(h.db.data.get('profiles/me'), { displayName: 'Me' });
  assert.ok(h.db.data.has('phoneNumbers/+15195550202'));
  assert.ok(h.db.data.has('smsState/+15195550202'));
});

test('a phone-only account cannot unlink the phone it signs in with', async () => {
  const h = harness({ [`phoneNumbers/${MY_PHONE}`]: { userId: 'me', loginConfirmed: true } });
  const res = await h.call('handleUnlink', {}, { uid: 'me', email: '', emailVerified: false, traceId: 't' });
  assert.equal(res.statusCode, 400);
  assert.ok(h.db.data.has(`phoneNumbers/${MY_PHONE}`));
});
