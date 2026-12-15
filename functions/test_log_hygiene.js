// Raw console.* calls skip lib/logger.js masking. This fails if one passes a
// phone number, email or message text, by name, as an argument or ${...}.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SKIP_DIRS = new Set(['node_modules', 'scripts', 'scratch', 'patches']);
// `err.message` / `error.message` is error text, not a texted message, so it is allowed.
const PERSONAL = String.raw`(?!(?:e|err|error|\w*Error|r\.reason)\.message\b)(?:to|from|phone\w*|\w*Phone(?:Number)?|email\w*|\w*Email|body|Body|message|text|recipient)`;
// console.x( ... ${name} ... )  or  console.x(..., name, ...) / console.x(..., name)
const INTERPOLATED = new RegExp(String.raw`console\.\w+\(.*\$\{\s*(?:(?!(?:e|err|error|\w*Error)\.message)[\w.]*\.)?${PERSONAL}\s*\}`);
const BARE_ARG = new RegExp(String.raw`console\.\w+\(.*,\s*(?!(?:e|err|error|\w*Error|r\.reason)\.message\b)(?:[\w.]*\.)?${PERSONAL}\s*[,)]`);

function sourceFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...sourceFiles(path.join(dir, entry.name)));
    } else if (entry.name.endsWith('.js') && !entry.name.startsWith('test_') && entry.name !== 'eslint.config.js') {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

test('no raw console call logs a phone number, email or message text', () => {
  const offenders = [];
  for (const file of sourceFiles(ROOT)) {
    if (file.endsWith(path.join('lib', 'logger.js'))) continue;
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (INTERPOLATED.test(line) || BARE_ARG.test(line)) offenders.push(`${path.relative(ROOT, file)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepStrictEqual(offenders, [], `Use lib/logger.js (it masks these):\n${offenders.join('\n')}`);
});

test('the patterns catch the old leaks', () => {
  for (const bad of [
    'console.log(`[API Request] Intercepted SMS to ${to}: ${message}`);',
    'console.log(`Rate limit exceeded for ${phoneNumber}: ${data.count}`);',
    'console.log(`onInvitePhoneWritten ${event.params.email}: ${outcome}`);',
    'console.log(\'sent\', to);',
  ]) assert.ok(INTERPOLATED.test(bad) || BARE_ARG.test(bad), bad);
  assert.ok(!INTERPOLATED.test('console.error(\'x failed\', err.message);'));
  assert.ok(!BARE_ARG.test('console.error(\'x failed\', err.message);'));
});
