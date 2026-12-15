const test = require('node:test');
const assert = require('node:assert');
const logger = require('./lib/logger');

function capture(method, fn) {
  const calls = [];
  const orig = console[method];
  console[method] = (...args) => calls.push(args);
  try { fn(); } finally { console[method] = orig; }
  return calls;
}

test('warn logs its data object instead of dropping it', () => {
  const [call] = capture('warn', () => logger.warn('limit reached', { ip: 'x', count: 5 }));
  assert.strictEqual(call[0], '[WARN] limit reached');
  assert.deepStrictEqual(call[1], { ip: 'x', count: 5 });
});

test('warn uses traceId from data or third argument, never "[object Object]"', () => {
  const [a] = capture('warn', () => logger.warn('m', { traceId: 'abc12345', k: 1 }));
  assert.strictEqual(a[0], '[WARN][t:abc12345] m');
  assert.deepStrictEqual(a[1], { k: 1 });
  const [b] = capture('warn', () => logger.warn('m', { k: 1 }, 'trace999'));
  assert.strictEqual(b[0], '[WARN][t:trace999] m');
  const [c] = capture('warn', () => logger.warn('m', 'oldstyle'));
  assert.strictEqual(c[0], '[WARN][t:oldstyle] m');
});

test('warn masks phone numbers and redacts bodies', () => {
  const [call] = capture('warn', () => logger.warn('m', { phoneNumber: '+16471234567', phone: '+14165550123', Body: 'secret text' }));
  assert.strictEqual(call[1].phoneNumber, '+1647***4567');
  assert.strictEqual(call[1].phone, '+1416***0123');
  assert.match(call[1].Body, /REDACTED/);
  assert.ok(!JSON.stringify(call).includes('6471234567'));
});

test('warn with no data logs just the message', () => {
  const [call] = capture('warn', () => logger.warn('plain'));
  assert.deepStrictEqual(call, ['[WARN] plain', '']);
  const [n] = capture('warn', () => logger.warn('plain', null));
  assert.deepStrictEqual(n, ['[WARN] plain', '']);
});

test('error masks phone numbers even without a traceId', () => {
  const [a] = capture('error', () => logger.error('boom', { phoneNumber: '+16471234567' }));
  const entry = JSON.parse(a[0]);
  assert.strictEqual(entry.phoneNumber, '+1647***4567');
  assert.ok(!a[0].includes('6471234567'));
});

test('error logs one Error Reporting line: severity, @type, stack-led message, event', () => {
  const err = new Error('bad');
  const [b] = capture('error', () => logger.error('boom', err, 'trace123'));
  assert.strictEqual(b.length, 1);
  const entry = JSON.parse(b[0]);
  assert.strictEqual(entry.severity, 'ERROR');
  assert.match(entry['@type'], /ReportedErrorEvent$/);
  assert.ok(entry.message.startsWith('Error: bad\n    at '));
  assert.strictEqual(entry.event, '[ERROR][t:trace123] boom');
  assert.strictEqual(entry.error, 'bad');
  assert.strictEqual(entry.stack, undefined);
});

test('error with a stack field or nested Error leads with that stack; without one, the event is the message', () => {
  const err = new Error('nested');
  const [a] = capture('error', () => logger.error('CRITICAL SMS DISPATCH ERROR', { error: err.message, stack: err.stack, traceId: 't1' }));
  assert.ok(JSON.parse(a[0]).message.startsWith('Error: nested'));
  const [b] = capture('error', () => logger.error('wrapped', { cause: new Error('inner') }));
  const nb = JSON.parse(b[0]);
  assert.strictEqual(nb.cause, 'inner');
  assert.ok(nb.message.startsWith('Error: inner'));
  const [c] = capture('error', () => logger.error('no stack', { k: 1 }));
  assert.strictEqual(JSON.parse(c[0]).message, '[ERROR] no stack');
});

test('error details cannot overwrite the report fields, and circular details still log', () => {
  const [a] = capture('error', () => logger.error('m', { severity: 'DEBUG', message: 'x', event: 'y' }));
  const e = JSON.parse(a[0]);
  assert.strictEqual(e.severity, 'ERROR');
  assert.strictEqual(e.event, '[ERROR] m');
  const loop = { k: 1 }; loop.self = loop;
  const [b] = capture('error', () => logger.error('circ', loop));
  assert.strictEqual(JSON.parse(b[0]).event, '[ERROR] circ');
});

test('info still logs data and masks phones', () => {
  const [call] = capture('log', () => logger.info('hi', { phone: '+16471234567', n: 1 }));
  assert.deepStrictEqual(call[1], { phone: '+1647***4567', n: 1 });
});

test('emails are masked at every level', () => {
  const data = () => ({ email: 'ryan@example.com', k: 1 });
  const [w] = capture('warn', () => logger.warn('m', data()));
  const [i] = capture('log', () => logger.info('m', data()));
  const [e] = capture('error', () => logger.error('m', data()));
  for (const call of [w, i]) {
    assert.deepStrictEqual(call[1], { email: 'r***@example.com', k: 1 });
    assert.ok(!JSON.stringify(call).includes('ryan@'));
  }
  assert.strictEqual(JSON.parse(e[0]).email, 'r***@example.com');
  assert.ok(!e[0].includes('ryan@'));
});

test('maskEmail handles odd input', () => {
  assert.strictEqual(logger.maskEmail('a@b.co'), 'a***@b.co');
  assert.strictEqual(logger.maskEmail('nodomain'), '***');
  assert.strictEqual(logger.maskEmail(undefined), 'Unknown');
});

test('describeRequest returns field names only, never values', () => {
  const body = { From: '+16471234567', Body: 'my secret', email: 'ryan@example.com', nested: { phone: '+14165550123' } };
  const out = logger.describeRequest(body);
  assert.deepStrictEqual(out, { fields: ['Body', 'From', 'email', 'nested'] });
  const text = JSON.stringify(out);
  for (const leak of ['6471234567', 'my secret', 'ryan@', '4165550123']) assert.ok(!text.includes(leak));
  assert.deepStrictEqual(logger.describeRequest(undefined), { fields: [] });
  assert.deepStrictEqual(logger.describeRequest('text'), { fields: [] });
});

test('crash handlers in api.js and sms.js do not log the raw request body', () => {
  const fs = require('fs');
  for (const f of ['api.js', 'sms.js']) {
    const src = fs.readFileSync(require('path').join(__dirname, f), 'utf8');
    assert.ok(!/request:\s*req\.body/.test(src), `${f} logs raw req.body`);
    assert.ok(/request:\s*logger\.describeRequest\(req\.body\)/.test(src), `${f} should log describeRequest(req.body)`);
  }
});

test('maskText masks phones and emails inside error text, but leaves dates and times alone', () => {
  const out = logger.maskText('The \'To\' number +16471234567 is not valid; mail to rider@example.com failed; call 647-555-0123 at 2026-12-15 10:00');
  assert.ok(!out.includes('6471234567'));
  assert.ok(!out.includes('rider@'));
  assert.ok(!out.includes('555-0123'));
  assert.ok(out.includes('+1647***4567'));
  assert.ok(out.includes('r***@example.com'));
  assert.ok(out.includes('2026-12-15 10:00'));
  assert.strictEqual(logger.maskText(undefined), undefined);
});

test('error and warn mask phones quoted inside error strings', () => {
  const [e] = capture('error', () => logger.error('Error sending message', { error: 'Invalid To +16471234567', code: 21211 }));
  assert.ok(!e[0].includes('6471234567'));
  const [w] = capture('warn', () => logger.warn('m', { reason: 'bounced rider@example.com' }));
  assert.strictEqual(w[1].reason, 'bounced r***@example.com');
});
