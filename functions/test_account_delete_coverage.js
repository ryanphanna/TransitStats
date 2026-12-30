const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { USER_ID_COLLECTIONS, UID_DOC_COLLECTIONS, PHONE_DOC_COLLECTIONS } = require('./lib/account-delete');

// Every collection the app knows about must be either removed by "Delete
// account" or listed here with why not. A new one fails until someone decides.

// Removed by their own code in lib/account-delete.js rather than by a list.
const DELETED_SEPARATELY = ['passShares', 'phoneNumbers', 'allowedUsers', 'smsWelcomes', 'signInLinks', 'emailLimits', 'usernames'];

const KEPT = {
  smsOptOuts: 'a STOP reply must keep holding after the account is gone',
  unknownNumbers: 'abuse limit for numbers without an account',
  processedMessages: 'short-lived duplicate-text markers, keyed by hashes',
  phoneLoginIpLimits: 'abuse limit per hashed IP address',
  phoneLoginGlobalLimits: 'daily total, no person',
  inviteCodes: 'uses left on a code, no person',
  usage: 'monthly text totals, no person',
  config: 'server settings',
  stops: 'shared stop library',
  stopRoutes: 'shared stop and route facts',
  routes: 'shared route library',
  routeStopIndex: 'shared counts, no account id',
  transferIndex: 'shared counts, no account id',
  agencyTimezones: 'agency facts',
  mail: 'denied by the rules; nothing writes it now',
  rocket_trips: 'retired and emptied; denied by the rules',
};

const ROOT = path.join(__dirname, '..');

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === 'node_modules' || entry.name.startsWith('test')) return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.js$/.test(entry.name) && !/\.test\.js$/.test(entry.name) ? [full] : [];
  });
}

// Names from firestore.rules, plus collection('name') and collection(CONSTANT)
// where the constant is a string in the same file.
function knownCollections() {
  const names = new Set();
  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  for (const [, name] of rules.matchAll(/^\s*match \/(\w+)\/\{/gm)) if (name !== 'databases') names.add(name);
  for (const file of [...sourceFiles(path.join(ROOT, 'js')), ...sourceFiles(__dirname)]) {
    const source = fs.readFileSync(file, 'utf8');
    for (const [, name] of source.matchAll(/\bcollection(?:Group)?\(\s*['"`](\w+)['"`]/g)) names.add(name);
    for (const [, constant] of source.matchAll(/\bcollection\(\s*([A-Z][A-Z0-9_]*)\s*\)/g)) {
      const value = source.match(new RegExp(`\\b${constant}\\s*=\\s*['"\`](\\w+)['"\`]`));
      if (value) names.add(value[1]);
    }
  }
  return names;
}

test('every collection is deleted with the account or kept for a stated reason', () => {
  const found = knownCollections();
  assert.ok(found.has('trips') && found.has('passShares'), 'the scan found the collections');
  const handled = new Set([
    ...USER_ID_COLLECTIONS, ...UID_DOC_COLLECTIONS, ...PHONE_DOC_COLLECTIONS,
    ...DELETED_SEPARATELY, ...Object.keys(KEPT),
  ]);
  assert.deepEqual([...found].filter(name => !handled.has(name)), [],
    'Add these to lib/account-delete.js, or to KEPT here if nothing in them belongs to a person');
});
