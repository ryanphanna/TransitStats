const test = require('node:test');
const assert = require('node:assert');
const { createClientErrorHandler, scrub, pathOnly } = require('./lib/client-error');

function fakeRes() {
  return {
    statusCode: null,
    status(code) { this.statusCode = code; return this; },
    json() { return this; },
    send() { return this; },
  };
}

function setup(now = () => 0) {
  const calls = { error: [], warn: [] };
  const logger = {
    error: (msg, data) => calls.error.push([msg, data]),
    warn: (msg, data) => calls.warn.push([msg, data]),
  };
  return { calls, handle: createClientErrorHandler({ logger, now }) };
}

test('logs a browser error with path-only URLs and scrubbed text', () => {
  const { calls, handle } = setup();
  const res = fakeRes();
  handle({
    body: {
      report: {
        kind: 'error',
        message: 'lookup failed for rider@example.com at +1 647 555 0123',
        stack: 'TypeError: x is undefined\n    at https://transitstats.fyi/assets/index-abc.js:1:234',
        page: 'https://transitstats.fyi/dashboard?ts_internal=1#trip',
        source: 'https://transitstats.fyi/assets/index-abc.js?v=2',
        line: 1, column: 234, build: 'abc123',
      },
    },
    headers: { 'user-agent': 'TestAgent' },
  }, res, 't1');
  assert.strictEqual(res.statusCode, 204);
  const [msg, data] = calls.error[0];
  assert.strictEqual(msg, 'CLIENT ERROR');
  assert.strictEqual(data.page, '/dashboard');
  assert.strictEqual(data.source, '/assets/index-abc.js');
  assert.ok(data.stack.startsWith('TypeError: x is undefined'));
  assert.ok(!JSON.stringify(data).includes('rider@'));
  assert.ok(!JSON.stringify(data).includes('555'));
  assert.strictEqual(data.line, 1);
});

test('a report without a stack still gets a groupable stack line', () => {
  const { calls, handle } = setup();
  handle({ body: { report: { kind: 'unhandledrejection', message: 'nope', page: '/public' } }, headers: {} }, fakeRes(), 't');
  const data = calls.error[0][1];
  assert.strictEqual(data.kind, 'unhandledrejection');
  assert.ok(data.stack.startsWith('Error: nope\n    at /public'));
});

test('auth breadcrumb logs only whitelisted fields as a warning', () => {
  const { calls, handle } = setup();
  const res = fakeRes();
  handle({
    body: {
      report: {
        kind: 'auth_breadcrumb',
        page: '/dashboard',
        breadcrumb: {
          reason: 'not-allowed', timestamp: '2026-12-15T10:00:00.000Z', path: '/dashboard?x=1',
          hasCurrentUser: false, sharedSessionStatus: 401, email: 'rider@example.com', token: 'secret',
        },
      },
    },
    headers: {},
  }, res, 't');
  assert.strictEqual(res.statusCode, 204);
  assert.strictEqual(calls.error.length, 0);
  const [msg, data] = calls.warn[0];
  assert.strictEqual(msg, 'CLIENT AUTH BREADCRUMB');
  assert.deepStrictEqual(data.breadcrumb, {
    reason: 'not-allowed', timestamp: '2026-12-15T10:00:00.000Z', path: '/dashboard',
    hasCurrentUser: false, sharedSessionStatus: '401',
  });
});

test('rejects a missing report and rate-limits floods per instance', () => {
  let t = 0;
  const { calls, handle } = setup(() => t);
  const bad = fakeRes();
  handle({ body: {}, headers: {} }, bad, 't');
  assert.strictEqual(bad.statusCode, 400);
  const codes = [];
  for (let i = 0; i < 35; i += 1) {
    const res = fakeRes();
    handle({ body: { report: { message: 'm' } }, headers: {} }, res, 't');
    codes.push(res.statusCode);
  }
  assert.strictEqual(codes.filter(c => c === 204).length, 30);
  assert.strictEqual(codes.at(-1), 429);
  t = 61 * 1000;
  const later = fakeRes();
  handle({ body: { report: { message: 'm' } }, headers: {} }, later, 't');
  assert.strictEqual(later.statusCode, 204);
  assert.strictEqual(calls.error.length, 31);
});

test('scrub caps length and pathOnly drops query and fragment', () => {
  assert.strictEqual(scrub('x'.repeat(500)).length, 300);
  assert.strictEqual(scrub(null), null);
  assert.strictEqual(pathOnly('/import?code=1#a'), '/import');
  assert.strictEqual(pathOnly(''), null);
});
