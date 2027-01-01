/**
 * Checks on lib/sms-text.js, the one home for user-facing reply texts.
 * Run with: node --test test_sms_text.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const smsText = require('./lib/sms-text');

// Sample arguments for every function export. Each entry is a list of calls,
// so branches (plural, stale, 0/1/many stops) all get checked. Sample values
// must not contain first-person words themselves.
const SAMPLES = {
  helpText: [[[...smsText.HELP_COMMANDS, smsText.HELP_ASK_COMMAND]]],
  activeTripStatus: [['504 King Eastbound', 'Spadina Ave (1234)', '8:05 AM', 12]],
  tripDeleted: [['504 King']],
  notesAdded: [['504 King']],
  journeyUnlinked: [['504 King']],
  tripSavedIncomplete: [['504 King']],
  phoneAlreadyLinked: [['rider@example.com']],
  tooManyAttemptsTryIn: [[1], [7]],
  registerCodeSent: [['rider@example.com']],
  otpLoginCode: [['123456'], ['123456', { forApp: true }]],
  registerCodeEmail: [['123456']],
  signInLinkEmail: [['https://transitstats.fyi/?mode=signIn&oobCode=abc']],
  signInEmail: [['https://transitstats.fyi/sign-in?code=abc']],
  phoneCodeEmail: [['123456']],
  settingsSummary: [['TTC'], ['Automatic']],
  viaAgency: [['GO Transit']],
  tripStarted: [['504 King', 'Spadina Ave', ''], ['504 King', 'Spadina Ave', ' via GO Transit']],
  startedAfterEnded: [['501 Queen', 'Union Station', '504 King', 'Spadina Ave', ' via GO Transit']],
  startedAfterIncomplete: [['501 Queen', '504 King', 'Spadina Ave', ' via GO Transit']],
  activeTripConflict: [
    ['501 Queen', 'Union Station', 400, '504 King', 'Spadina Ave'],
    ['501 Queen', 'Union Station', 20, '504 King', 'Spadina Ave'],
  ],
  endStopPrompt: [[[]], [['Union Station']], [['Union Station', 'Bathurst']], [['Union Station', 'Bathurst', 'Dufferin']]],
  achievementNote: [[1], [10], [25], [50], [100], [250], [500], [1000], [7]],
  agencyChoicePrompt: [['Union Station', 'GO Transit', 'TTC']],
  stopMatchesMultiple: [['504 King', 'King St', [{ name: 'King St West', code: '1234' }, { name: 'King St East' }]]],
  stopSet: [['King St West']],
  routeTypoPrompt: [['51', 'Spadina Station', '', ['510', '51']]],
  routeSet: [['510']],
  stopTypoQuestion: [['Queens Quay W / Dan Leckie Way']],
  endStopSet: [['Queens Quay W / Dan Leckie Way']],
  newTripCancelled: [['501 Queen', 'Union Station']],
  activeSavedNewCancelled: [['501 Queen', 'Union Station']],
  confirmStartReminder: [['504 King']],
  mmsStopNeeded: [[['504', '510']]],
  mmsStopNotRecognized: [['Elm and Oak'], ['Elm and Oka', 'Elm / Oak']],
  mmsMultipleRoutes: [['Spadina Ave', ['504', '510']]],
  mmsWhichRoute: [[['504', '510']]],
  mmsRouteReminder: [[2]],
  routeMismatch: [['501 Queen', '504']],
  endStopNotUnderstood: [['1 Southbound']],
  tripEndedBasic: [['504 King', 'Union Station', 22]],
  tripEnded: [
    ['504 King', 'Union Station', '', 22, ''],
    ['504 King', 'Union Station', ' via GO Transit', 22, '\n\nUsually take the 1 Yonge from here.'],
  ],
  journeyLinkedNote: [['501 Queen', 0], ['501 Queen', 6]],
  slowTripNote: [[40, 15]],
  nextLegNote: [['1 Yonge-University']],
  statsSummary: [
    [{ weekCount: 1, weekTrendPct: null, monthCount: 1, monthTrendPct: null, routeCount: 1, totalMinutes: 30, topRoute: undefined }],
    [{ weekCount: 5, weekTrendPct: 25, monthCount: 20, monthTrendPct: -10, routeCount: 4, totalMinutes: 540, topRoute: ['504', 8] }],
  ],
  journeyGapTooLong: [[75.4]],
  journeyLinked: [['501 Queen', '504 King', 0.5], ['501 Queen', '504 King', 6.2]],
  mlCheckIn: [
    [{ description: 'Review end-stop accuracy', count: 50, agency: 'TTC', tripsSince: '2026-10-01', linearUrl: 'https://example.com/CIV-1' }],
    [{ description: 'Review end-stop accuracy', count: 50 }],
  ],
};

// Texts that speak in the first person today, with the exact words that break
// the rule. The follow-up wording change empties this list; the test fails if
// an entry stops breaking the rule or breaks it with different words, so the
// list always matches the texts.
const EXCEPTIONS = {
  // The quoted "I" is an example question a rider would type.
  ASK_HELP: ['I'],
};

const FIRST_PERSON = /\b(?:I'm|I've|I'll|I'd|I)\b|\b(?:me|my|we're|we've|we'll|we|us|our)\b/gi;

function firstPersonWords(str) {
  const found = new Set();
  for (const match of str.matchAll(FIRST_PERSON)) {
    const word = match[0];
    // "I" and its contractions only count in upper case ("i" is never a word here).
    if (/^i('|$)/.test(word)) continue;
    found.add(word);
  }
  return found;
}

/** All strings an export produces, flattened (arrays, objects, function results). */
function stringsOf(value) {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (value && typeof value === 'object') return Object.values(value).flatMap(stringsOf);
  return [];
}

function textsFor(name) {
  const value = smsText[name];
  if (typeof value !== 'function') return stringsOf(value);
  return SAMPLES[name].flatMap(args => stringsOf(value(...args)));
}

test('every function export in sms-text.js has sample arguments', () => {
  const missing = Object.keys(smsText).filter(name => typeof smsText[name] === 'function' && !SAMPLES[name]);
  assert.deepEqual(missing, []);
  const stale = Object.keys(SAMPLES).filter(name => typeof smsText[name] !== 'function');
  assert.deepEqual(stale, []);
});

test('every sms-text.js export produces non-empty text', () => {
  for (const name of Object.keys(smsText)) {
    const texts = textsFor(name);
    assert.ok(texts.length > 0, `${name} produced no text`);
    // achievementNote returns '' for a non-milestone count on purpose.
    const nonEmpty = texts.filter(t => t.length > 0);
    assert.ok(nonEmpty.length > 0, `${name} produced only empty text`);
  }
});

test('reply texts do not speak in the first person (I, me, my, we, us, our)', () => {
  const offenders = {};
  for (const name of Object.keys(smsText)) {
    const words = new Set();
    for (const t of textsFor(name)) for (const w of firstPersonWords(t)) words.add(w);
    if (words.size) offenders[name] = [...words].sort();
  }
  const unexpected = Object.fromEntries(Object.entries(offenders).filter(([name]) => !EXCEPTIONS[name]));
  assert.deepEqual(unexpected, {}, 'New first-person wording in sms-text.js; reword it (texts speak as the app, not "I"/"we")');
});

test('the EXCEPTIONS list matches the texts exactly', () => {
  for (const [name, expected] of Object.entries(EXCEPTIONS)) {
    assert.ok(name in smsText, `EXCEPTIONS names ${name}, which sms-text.js does not export`);
    const words = new Set();
    for (const t of textsFor(name)) for (const w of firstPersonWords(t)) words.add(w);
    assert.deepEqual([...words].sort(), [...expected].sort(),
      `${name}: update its EXCEPTIONS entry (remove it once the text no longer speaks in the first person)`);
  }
});

test('the first-person check catches whole words only', () => {
  assert.deepEqual([...firstPersonWords('I\'m here, we\'ll see; email us or call me at our desk. My trip.')].sort(),
    ['I\'m', 'My', 'our', 'me', 'us', 'we\'ll'].sort());
  assert.deepEqual([...firstPersonWords('Imports, used, mess, ourselves, welcome, Unlinked, i')], []);
});

test('handlers send reply texts from sms-text.js, not inline string literals', () => {
  const libDir = path.join(__dirname, 'lib');
  // A string, template or concatenation as the message argument of sendSmsReply.
  const inlineSend = /sendSmsReply\(\s*[\w.]+\s*,\s*['"`]/g;
  const found = [];
  for (const file of fs.readdirSync(libDir)) {
    if (!file.endsWith('.js') || file === 'sms-text.js') continue;
    const source = fs.readFileSync(path.join(libDir, file), 'utf8');
    for (const match of source.matchAll(inlineSend)) {
      const line = source.slice(0, match.index).split('\n').length;
      found.push(`lib/${file}:${line}`);
    }
  }
  assert.deepEqual(found, [], 'Move these reply texts into lib/sms-text.js');
});

test('replies that show a stop name drop platform suffixes (#449)', () => {
  const full = "Queen's Park Station - Northbound Platform";
  const replies = [
    smsText.activeTripStatus('1 Northbound', full, '8:05 AM', 12),
    smsText.tripStarted('1 Northbound', full, ''),
    smsText.startedAfterEnded('504 King', full, '1 Northbound', full, ''),
    smsText.startedAfterIncomplete('504 King', '1 Northbound', full, ''),
    smsText.activeTripConflict('1 Northbound', full, 30, '504 King', full),
    smsText.stopMatchesMultiple('1 Northbound', full, [{ name: full, code: '1' }, { name: 'Queen\'s Park', code: '2' }]),
    smsText.stopSet(full),
    smsText.routeTypoPrompt('1 Northbound', full, '', ['1', '501']),
    smsText.stopTypoQuestion(full),
    smsText.endStopSet(full),
    smsText.newTripCancelled('1 Northbound', full),
    smsText.activeSavedNewCancelled('1 Northbound', full),
    smsText.tripEndedBasic('1 Northbound', full, 5),
    smsText.tripEnded('1 Northbound', full, '', 5, ''),
    smsText.endStopPrompt([full, 'Bloor-Yonge Station - Southbound Platform']),
  ];
  for (const reply of replies) {
    assert.doesNotMatch(reply, /Platform/i, reply);
    assert.match(reply, /Queen's Park/);
  }
  assert.match(smsText.tripEnded('1 Northbound', full, '', 5, ''), /^Ended 1 Northbound at Queen's Park Station \(5 min trip\)/);
  // Ordinary stop names are untouched.
  assert.match(smsText.tripStarted('504 King', 'King St West', ''), /from King St West\./);
});

test('a choice list keeps full names when stripping would make two lines identical', () => {
  const reply = smsText.stopMatchesMultiple('1', 'College Station', [
    { name: 'College Station - Northbound Platform' }, { name: 'College Station - Southbound Platform' },
  ]);
  assert.match(reply, /1\. College Station - Northbound Platform\n2\. College Station - Southbound Platform/);
});

test('a stop spelled "St.Clair West Station" in the library reads "St. Clair West Station" in texts (#514)', () => {
  const reply = smsText.endStopPrompt(['St.Clair West Station']);
  assert.match(reply, /Heading to St\. Clair West Station\? END 1 to end\./);
  assert.match(smsText.tripStarted('512 Westbound', 'St.Clair West Station', ''), /from St\. Clair West Station\./);
  // Already-spaced names, initials and ordinary names are untouched.
  assert.match(smsText.endStopPrompt(['St. George Station']), /Heading to St\. George Station\?/);
  assert.match(smsText.endStopPrompt(['U.S. Customs Rd']), /Heading to U\.S\. Customs Rd\?/);
});

test('end-stop choices drop the street-side qualifier (#516)', () => {
  assert.match(
    smsText.endStopPrompt(['Spadina Ave at Nassau St South Side']),
    /Heading to Spadina Ave \/ Nassau St\? END 1 to end\./
  );
  const list = smsText.endStopPrompt(['Spadina Ave at Nassau St South Side', 'Spadina Ave at College St South Side']);
  assert.match(list, /Where to\?\n1\. Spadina Ave \/ Nassau St\n2\. Spadina Ave \/ College St\n\nEND 1, or END 2 to end\./);
  assert.doesNotMatch(list, /Side/);
});

test('end-stop choices keep the qualifier when dropping it would make two choices identical (#516)', () => {
  const list = smsText.endStopPrompt([
    'Spadina Ave at Nassau St South Side', 'Spadina Ave at Nassau St North Side', 'Spadina Ave at College St South Side',
  ]);
  assert.match(list, /1\. Spadina Ave \/ Nassau St South Side\n2\. Spadina Ave \/ Nassau St North Side\n3\. Spadina Ave \/ College St\n/);
  // A single stop name has nothing to be told apart from.
  assert.match(smsText.tripStarted('510', 'Spadina Ave at Nassau St South Side', ''), /from Spadina Ave \/ Nassau St\./);
});

test('end-stop suggestions drop a trailing "- Subway" after a station name (#528)', () => {
  for (const name of ['Vaughan Metropolitan Centre Station - Subway Platform', 'Vaughan Metropolitan Centre Station - Subway']) {
    assert.match(
      smsText.endStopPrompt([name]),
      /Heading to Vaughan Metropolitan Centre Station\? END 1 to end\./
    );
  }
  const list = smsText.endStopPrompt([
    'Vaughan Metropolitan Centre Station \u2013 Subway Platform', 'Union Station \u2014 subway', 'Finch Station - SUBWAY PLATFORM',
  ]);
  assert.match(list, /Where to\?\n1\. Vaughan Metropolitan Centre Station\n2\. Union Station\n3\. Finch Station\n\nEND 1, END 2, or END 3 to end\./);
});

test('end-stop choices keep the full name when dropping "- Subway" would make two identical (#528)', () => {
  const list = smsText.endStopPrompt(['Union Station - Subway Platform', 'Union Station', 'Finch Station - Subway']);
  assert.match(list, /1\. Union Station - Subway Platform\n2\. Union Station\n3\. Finch Station\n\nEND 1, END 2, or END 3 to end\./);
});

test('"Subway" that is part of a stop name, and a directional platform, read as before (#528)', () => {
  for (const name of ['Subway Rd / Main St', 'Main St Subway', 'Main St - Subway', 'Station St / Subway Rd']) {
    assert.ok(smsText.endStopPrompt([name]).includes(`Heading to ${name}?`), name);
  }
  assert.match(
    smsText.endStopPrompt(["Queen's Park Station - Northbound Platform"]),
    /Heading to Queen's Park Station\? END 1 to end\./
  );
});

// Every reply that names a stop, and how to hand it one. The first test below fails when an export
// takes a stop and is missing here.
const STOP_REPLIES = {
  activeTripStatus: stop => smsText.activeTripStatus('504 King', stop, '8:05 AM', 12),
  tripStarted: stop => smsText.tripStarted('504 King', stop, ''),
  startedAfterEnded: stop => smsText.startedAfterEnded('501 Queen', stop, '504 King', stop, ''),
  startedAfterIncomplete: stop => smsText.startedAfterIncomplete('501 Queen', '504 King', stop, ''),
  activeTripConflict: stop => smsText.activeTripConflict('501 Queen', stop, 30, '504 King', stop),
  endStopPrompt: stop => smsText.endStopPrompt([stop]),
  agencyChoicePrompt: stop => smsText.agencyChoicePrompt(stop, 'GO Transit', 'TTC'),
  stopMatchesMultiple: stop => smsText.stopMatchesMultiple('504 King', stop, [{ name: stop, code: '1234' }]),
  stopSet: stop => smsText.stopSet(stop),
  routeTypoPrompt: stop => smsText.routeTypoPrompt('51', stop, '', ['510', '51']),
  stopTypoQuestion: stop => smsText.stopTypoQuestion(stop),
  endStopSet: stop => smsText.endStopSet(stop),
  newTripCancelled: stop => smsText.newTripCancelled('501 Queen', stop),
  activeSavedNewCancelled: stop => smsText.activeSavedNewCancelled('501 Queen', stop),
  mmsMultipleRoutes: stop => smsText.mmsMultipleRoutes(stop, ['504', '510']),
  mmsStopNotRecognized: stop => smsText.mmsStopNotRecognized(stop),
  tripEndedBasic: stop => smsText.tripEndedBasic('504 King', stop, 22),
  tripEnded: stop => smsText.tripEnded('504 King', stop, '', 22, ''),
};

test('the stop-reply table covers every export that takes a stop (#529)', () => {
  const takesStop = Object.keys(smsText).filter(name => typeof smsText[name] === 'function'
    && /stop/i.test(String(smsText[name]).match(/^[^(]*\(([^)]*)\)/)[1]));
  assert.deepEqual(takesStop.sort(), Object.keys(STOP_REPLIES).sort());
});

test('every reply shortens a stop name the same way (#529)', () => {
  const cases = [
    ['Finch Station - Northbound Platform', 'Finch Station'],
    ['Finch Station - Subway Platform', 'Finch Station'],
    ['Finch Station - Subway', 'Finch Station'],
    ['Spadina Ave at Nassau St South Side', 'Spadina Ave / Nassau St'],
    ['Carlton & Dundas', 'Carlton / Dundas'],
    ['St.Clair West Station', 'St. Clair West Station'],
  ];
  for (const [full, short] of cases) {
    for (const [name, reply] of Object.entries(STOP_REPLIES)) {
      const message = reply(full);
      assert.ok(message.includes(short), `${name}: ${message}`);
      assert.doesNotMatch(message, /Platform|Subway|South Side|St\.Clair/, `${name}: ${message}`);
    }
  }
});

test('both choice lists tell apart two platforms of one station, and keep their order (#529)', () => {
  const names = ['St.Clair Station - Northbound Platform', 'Union Station - Subway', 'St.Clair Station - Southbound Platform'];
  const lines = /1\. St\. Clair Station - Northbound Platform( \(1\))?\n2\. Union Station( \(2\))?\n3\. St\. Clair Station - Southbound Platform( \(3\))?\n/;
  assert.match(smsText.endStopPrompt(names), lines);
  const matches = smsText.stopMatchesMultiple('1', 'St.Clair Station', names.map((name, i) => ({ name, code: String(i + 1) })));
  assert.match(matches, lines);
  assert.match(matches, /Northbound Platform \(1\)\n2\. Union Station \(2\)/);
  // Names that are identical even in full stay, one line each.
  assert.match(smsText.endStopPrompt(['Union Station', 'Union Station']), /1\. Union Station\n2\. Union Station\n/);
});

test('numbered choices write corners one way, and two that differ only by the sign keep their own', () => {
  assert.match(smsText.endStopPrompt(['Carlton & Dundas', 'King St at Bay St', 'Kipling Ave at Kipling Station']),
    /1\. Carlton \/ Dundas\n2\. King St \/ Bay St\n3\. Kipling Ave at Kipling Station\n/);
  assert.match(smsText.endStopPrompt(['Carlton & Dundas', 'Carlton @ Dundas']), /1\. Carlton & Dundas\n2\. Carlton @ Dundas\n/);
});
