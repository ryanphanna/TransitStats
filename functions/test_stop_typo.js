/**
 * Stop typo check (RYN-840): when "Did you mean ...?" is asked about a texted stop, and when it isn't.
 * Run with: node --test test_stop_typo.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { suggestStopCorrection, countRidesAtStop, labelSimilarity, cornerStreets, sameCorner } = require('./lib/stop-typo');
const text = require('./lib/sms-text');

// The 509's stops as the library had them on 2026-11-28 (names and the aliases that matter).
const ROUTE_509 = [
  { stopCode: '13367', stopName: 'Queens Quay W / Dan Leckie Way', aliases: ['Queens Quay W / Dan Leckie Way W', 'Queens Quay West at Dan Leckie Way West Side'] },
  { stopCode: '13131', stopName: 'Queens Quay West at Lower Spadina Ave East Side', aliases: [] },
  { stopCode: '13370', stopName: 'Queens Quay West at Lower Spadina Ave West Side', aliases: [] },
  { stopCode: '15332', stopName: 'Harbourfront Centre', aliases: [] },
  { stopCode: '15331', stopName: 'Queens Quay West at Rees St', aliases: [] },
  { stopCode: '15333', stopName: 'Queens Quay West at Harbourfront Centre', aliases: [] },
  { stopCode: '1062', stopName: 'Fleet St at Strachan Ave', aliases: [] },
  { stopCode: '15502', stopName: 'Fleet St at Fort York Blvd', aliases: [] },
  { stopCode: '10210', stopName: 'Fleet St at Bathurst St', aliases: [] },
  { stopCode: '10935', stopName: 'Union Station', aliases: [] },
  { stopCode: '14512', stopName: 'Fleet / Bastion', aliases: [] },
];

const suggest = (typed, candidates = ROUTE_509, historyRides = null) =>
  suggestStopCorrection({ typed, candidates, historyRides });

test('autocorrect "Dan Leslie" on the 509 suggests Queens Quay W / Dan Leckie Way', async () => {
  const result = await suggest('Queens Quay / Dan Leslie');
  assert.equal(result.stop.stopCode, '13367');
  assert.equal(result.stop.stopName, 'Queens Quay W / Dan Leckie Way');
  assert.equal(result.byHistory, false);
});

test('other small misspellings of stops on the route are suggested', async () => {
  assert.equal((await suggest('Fleet / Bathrust')).stop.stopCode, '10210');
  assert.equal((await suggest('Harbourfront Center')).stop.stopCode, '15332');
});

test('no suggestion for an unrelated name, or a stop that is not on the route', async () => {
  assert.equal(await suggest('Bloor / Yonge'), null);
  assert.equal(await suggest('Kipling Station'), null);
  assert.equal(await suggest('Dundas / Dupont', [{ stopCode: '1', stopName: 'Dundas Station' }]), null);
});

test('no suggestion for a partial name that fits several stops, or for a stop code', async () => {
  assert.equal(await suggest('Queens Quay'), null);
  assert.equal(await suggest('Spadina'), null);
  assert.equal(await suggest('13367'), null);
});

test('east never matches west, and a station is never a loop', () => {
  assert.equal(labelSimilarity('Queens Quay East at Rees', 'Queens Quay West at Rees St').aligned, false);
  assert.equal(labelSimilarity('Lawrence Station', 'Lawrence West Station').aligned, false);
  assert.equal(labelSimilarity('Dufferin Station', 'Dufferin Gate Loop').aligned, false);
});

test('a station and its platform records count as one stop, not a tie', async () => {
  const route2 = [
    { stopCode: '14662', stopName: 'Dundas West Station', id: 'dw', source: 'verified' },
    { stopCode: '14663', stopName: 'Dundas West Station - Eastbound Platform', id: 'dw_e', source: 'gtfs' },
    { stopCode: '', stopName: 'Dundas West', source: 'topology' },
  ];
  const result = await suggest('Dundas Wesr Station', route2);
  assert.equal(result.stop.id, 'dw', 'the station record speaks for the station');
});

// Two stops spelled equally close to what was typed (the two sides of one corner).
const TWINS = [
  { stopCode: '501', stopName: 'King St West at Bathurst St North Side' },
  { stopCode: '502', stopName: 'King St West at Bathurst St South Side' },
];

test('no suggestion when two stops are equally close and there is no history', async () => {
  assert.equal(await suggest('King / Bathrust', TWINS), null);
  assert.equal(await suggest('King / Bathrust', TWINS, async () => 0), null);
});

test('history breaks a spelling tie: the stop ridden more on this route wins', async () => {
  const rides = { 501: 1, 502: 6 };
  const result = await suggest('King / Bathrust', TWINS, async stop => rides[stop.stopCode]);
  assert.equal(result.stop.stopCode, '502');
  assert.equal(result.byHistory, true);
});

test('history never decides an even split, nor promotes a stop that is not spelled close', async () => {
  assert.equal(await suggest('King / Bathrust', TWINS, async () => 4), null);
  // Union Station is ridden a lot but is nothing like what was typed.
  const withUnion = [...TWINS, { stopCode: '10935', stopName: 'Union Station' }];
  const rides = { 501: 0, 502: 0, 10935: 50 };
  assert.equal(await suggest('King / Bathrust', withUnion, async stop => rides[stop.stopCode]), null);
});

test('history is only read when spelling ties', async () => {
  let reads = 0;
  await suggest('Queens Quay / Dan Leslie', ROUTE_509, async () => { reads++; return 0; });
  assert.equal(reads, 0);
});

test('countRidesAtStop counts this route and agency, by code or any name of the stop', () => {
  const stop = { stopCode: '502', stopName: 'King St West at Bathurst St South Side', aliases: ['King / Bathurst S'] };
  const history = [
    { route: '504', agency: 'TTC', startStopCode: '502', startStopName: 'whatever' },
    { route: '504', agency: 'TTC', startStopName: 'Spadina', endStopName: 'king / bathurst s' },
    { route: '504', agency: 'TTC', endStopName: 'King St West at Bathurst St South Side' },
    { route: '511', agency: 'TTC', endStopName: 'King St West at Bathurst St South Side' },
    { route: '504', agency: 'GO', endStopName: 'King St West at Bathurst St South Side' },
  ];
  assert.equal(countRidesAtStop(history, stop, { route: '504', agency: 'TTC' }), 3);
});

test('the question copies the house style: one line, reply 1', () => {
  assert.equal(text.stopTypoQuestion('Queens Quay W / Dan Leckie Way'),
    '\n\nDid you mean Queens Quay W / Dan Leckie Way? Reply 1 to use it.');
  assert.doesNotMatch(text.stopTypoQuestion('X'), /\bI\b/);
});

test('over-long or oversized-word input gets no suggestion, fast (CodeQL #57)', async () => {
  const start = Date.now();
  assert.equal(await suggest('Queens Quay / ' + 'a'.repeat(100000)), null);
  assert.equal(await suggest('x'.repeat(101)), null);
  assert.equal(await suggest('Queens Quay / ' + 'b'.repeat(41)), null);
  assert.equal(await suggest({ length: 1e9 }), null);
  assert.ok(Date.now() - start < 500);
  const result = await suggest('Queens Quay / Dan Leslie');
  assert.equal(result.stop.stopCode, '13367');
});

test('cornerStreets: the streets of a corner in any order, any joiner, any abbreviation (RYN-926)', () => {
  const key = label => cornerStreets(label)?.key || null;
  assert.equal(key('King / Yonge'), key('King St West at Yonge St West Side - King Station'));
  assert.equal(key('Yonge & King'), key('King / Yonge'));
  assert.equal(key('Dundas / Spadina'), key('Spadina Ave at Dundas St West South Side'));
  assert.equal(key('St Clair / Yonge'), key('Yonge St at St Clair Ave'));
  assert.notEqual(key('St Clair / Yonge'), key('Clair / Yonge'), 'a leading St is Saint');
  assert.equal(key('King / Spadina / 15648'), key('Spadina / King'), 'a stop code is not a street');
  assert.equal(key('Union Station'), null);
  assert.equal(key('Spadina'), null);
  assert.ok(sameCorner('King / Yonge', 'King St West at Yonge St West Side'));
  assert.ok(sameCorner('Queen St W / Spadina', 'Spadina Ave at Queen St West North Side'));
  assert.ok(!sameCorner('King E / Yonge', 'King St West at Yonge St'), 'King East is not King West');
  assert.ok(!sameCorner('King / Bay', 'King / Yonge'));
});
