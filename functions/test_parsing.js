/**
 * Tests for SMS parsing logic
 * Run with: node test_parsing.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  parseMultiLineTripFormat,
  parseSingleLineTripFormat,
  parseCasualTripFormat,
  parseEndTripFormat,
  readEndText,
  isHeuristicLogValid,
  labelledStopCode,
} = require('./lib/parsing');

const DEFAULT_AGENCY = 'TTC';

// ─── parseMultiLineTripFormat ────────────────────────────────────────────────

test('multi-line: route + stop', () => {
  const result = parseMultiLineTripFormat('510\nSpadina / College', DEFAULT_AGENCY);
  assert.equal(result.route, '510');
  assert.equal(result.stop, 'Spadina / College');
  assert.equal(result.direction, null);
});

test('multi-line: route + stop + direction', () => {
  const result = parseMultiLineTripFormat('47\nLaurel / Willow\nNorth', DEFAULT_AGENCY);
  assert.equal(result.route, '47');
  assert.equal(result.stop, 'Laurel / Willow');
  assert.equal(result.direction, 'Northbound');
});

test('multi-line: direction abbreviations', () => {
  assert.equal(parseMultiLineTripFormat('506\nCollege / Spadina\nEB', DEFAULT_AGENCY).direction, 'Eastbound');
  assert.equal(parseMultiLineTripFormat('506\nCollege / Spadina\nS', DEFAULT_AGENCY).direction, 'Southbound');
  assert.equal(parseMultiLineTripFormat('506\nCollege / Spadina\nWB', DEFAULT_AGENCY).direction, 'Westbound');
});

test('multi-line: single line returns null', () => {
  assert.equal(parseMultiLineTripFormat('510', DEFAULT_AGENCY), null);
});

test('multi-line: command on first line returns null', () => {
  assert.equal(parseMultiLineTripFormat('END\nSpadina', DEFAULT_AGENCY), null);
  assert.equal(parseMultiLineTripFormat('STATUS\nSpadina', DEFAULT_AGENCY), null);
});

test('multi-line: explicit START prefix is accepted', () => {
  const result = parseMultiLineTripFormat('Start\n2\nKipling\nWest', DEFAULT_AGENCY);
  assert.equal(result.route, '2');
  assert.equal(result.stop, 'Kipling');
  assert.equal(result.direction, 'Westbound');
});

test('multi-line: slash in stop name normalizes correctly', () => {
  const result = parseMultiLineTripFormat('506\nCollege/Spadina\nEast', DEFAULT_AGENCY);
  assert.equal(result.stop, 'College / Spadina'); // toTitleCase adds spaces around slashes
  assert.equal(result.direction, 'Eastbound');
});

test('multi-line: agency on line 3 is accepted if not a direction', () => {
  const result = parseMultiLineTripFormat('47\nLaurel / Willow\nGO Transit', DEFAULT_AGENCY);
  // GO Transit is not a direction, so it should be treated as an agency (v1.26.0 logic).
  assert.equal(result.agency, 'GO Transit');
  assert.equal(result.agencyExplicit, true);
});

test('multi-line: extracts vehicle from separate line', () => {
  const result = parseMultiLineTripFormat('506\nCollege\nWest\nVehicle 4412', DEFAULT_AGENCY);
  assert.equal(result.route, '506');
  assert.equal(result.stop, 'College');
  assert.equal(result.direction, 'Westbound');
  assert.equal(result.vehicle, '4412');
});

test('multi-line: extracts vehicle from stop name', () => {
  const result = parseMultiLineTripFormat('506\nCollege (v: 4412)\nWest', DEFAULT_AGENCY);
  assert.equal(result.route, '506');
  assert.equal(result.stop, 'College');
  assert.equal(result.direction, 'Westbound');
  assert.equal(result.vehicle, '4412');
});

// ─── parseSingleLineTripFormat ───────────────────────────────────────────────

test('single-line: route + stop + direction', () => {
  const result = parseSingleLineTripFormat('510 Spadina/College North', DEFAULT_AGENCY);
  assert.equal(result.route, '510');
  assert.equal(result.stop, 'Spadina / College'); // toTitleCase adds spaces around slashes
  assert.equal(result.direction, 'Northbound');
});

test('single-line: extracts vehicle from stop name', () => {
  const result = parseSingleLineTripFormat('506 College (Vehicle 4412) West', DEFAULT_AGENCY);
  assert.equal(result.route, '506');
  assert.equal(result.stop, 'College');
  assert.equal(result.direction, 'Westbound');
  assert.equal(result.vehicle, '4412');
});

test('single-line: stop with spaces and slash', () => {
  const result = parseSingleLineTripFormat('47 Laurel / Willow South', DEFAULT_AGENCY);
  assert.equal(result.route, '47');
  assert.equal(result.stop, 'Laurel / Willow');
  assert.equal(result.direction, 'Southbound');
});

test('single-line: direction abbreviation', () => {
  const result = parseSingleLineTripFormat('506 College / Spadina EB', DEFAULT_AGENCY);
  assert.equal(result.route, '506');
  assert.equal(result.direction, 'Eastbound');
});

test('single-line: trailing compass word is kept as a possible part of the name (#512)', () => {
  const result = parseSingleLineTripFormat('512 St Clair West', DEFAULT_AGENCY);
  assert.equal(result.stop, 'St Clair');
  assert.equal(result.direction, 'Westbound');
  assert.equal(result.nameWithDirection, 'St Clair West');
});

test('two-line: route and stop on separate lines keep "St Clair West" whole (#512)', () => {
  const result = parseMultiLineTripFormat('512\nSt Clair West', DEFAULT_AGENCY);
  assert.equal(result.route, '512');
  assert.equal(result.stop, 'St Clair West');
  assert.equal(result.direction, null);
});

test('single-line: explicit direction after a name ending in West (#512)', () => {
  const abbreviated = parseSingleLineTripFormat('512 St Clair West W', DEFAULT_AGENCY);
  assert.equal(abbreviated.stop, 'St Clair West');
  assert.equal(abbreviated.direction, 'Westbound');
  assert.equal(abbreviated.nameWithDirection, null);
  const spelled = parseSingleLineTripFormat('512 St Clair West Westbound', DEFAULT_AGENCY);
  assert.equal(spelled.stop, 'St Clair West');
  assert.equal(spelled.direction, 'Westbound');
});

test('single-line: no direction returns null', () => {
  // Without direction we can\'t reliably distinguish from other message types
  assert.equal(parseSingleLineTripFormat('510 Spadina/College', DEFAULT_AGENCY), null);
});

test('single-line: only route + direction (no stop) returns null', () => {
  assert.equal(parseSingleLineTripFormat('510 North', DEFAULT_AGENCY), null);
});

test('single-line: multi-line input returns null', () => {
  assert.equal(parseSingleLineTripFormat('510\nSpadina\nNorth', DEFAULT_AGENCY), null);
});

test('single-line: sentence with motion phrase rejected by heuristic', () => {
  // "going to" in the stop triggers the sentence pattern
  assert.equal(parseSingleLineTripFormat('Hey going to Spadina North', DEFAULT_AGENCY), null);
});

test('single-line: tonight\'s failing case', () => {
  const result = parseSingleLineTripFormat('510 Spadina/College North', DEFAULT_AGENCY);
  assert.ok(result !== null, 'Should have parsed');
  assert.equal(result.route, '510');
  assert.equal(result.direction, 'Northbound');
});

// ─── parseCasualTripFormat ───────────────────────────────────────────────────

test('casual: "I\'m on the [route] from [stop]"', () => {
  const result = parseCasualTripFormat('I\'m on the 510 from Aspen and Poplar', DEFAULT_AGENCY);
  assert.ok(result !== null);
  assert.equal(result.route, '510');
  assert.equal(result.stop, 'Aspen & Poplar');
  assert.equal(result.direction, null);
});

// ─── parseEndTripFormat ──────────────────────────────────────────────────────

test('end: multi-line END + stop', () => {
  const result = parseEndTripFormat('End\nCollege / Spadina');
  assert.ok(result !== null);
  assert.equal(result.stop, 'College / Spadina');
  assert.equal(result.isEnd, true);
});

test('end: bare END', () => {
  const result = parseEndTripFormat('End');
  assert.ok(result !== null);
  assert.equal(result.stop, null);
});

test('end: STOP keyword works', () => {
  const result = parseEndTripFormat('STOP\nBathurst Station');
  assert.ok(result !== null);
  assert.equal(result.stop, 'Bathurst Station');
});

test('end: non-end message returns null', () => {
  assert.equal(parseEndTripFormat('510\nSpadina'), null);
  assert.equal(parseEndTripFormat('STATUS'), null);
});

test('end: END with notes', () => {
  const result = parseEndTripFormat('End\nCollege / Spadina\nCrowded');
  assert.equal(result.stop, 'College / Spadina');
  assert.equal(result.notes, 'Crowded');
});

test('end: single-line END [stop] returns null from parseEndTripFormat', () => {
  // Single-line end is handled by singleLineEndMatch in dispatcher, not this parser
  assert.equal(parseEndTripFormat('End College / Spadina'), null);
});

// ─── isHeuristicLogValid ─────────────────────────────────────────────────────

test('heuristic: valid stop and route', () => {
  assert.equal(isHeuristicLogValid('Spadina / College', '510'), true);
});

test('heuristic: sentence starter rejected', () => {
  assert.equal(isHeuristicLogValid('I am at Spadina', '510'), false);
  assert.equal(isHeuristicLogValid('Hey there', '510'), false);
});

test('heuristic: bad stop name rejected', () => {
  assert.equal(isHeuristicLogValid('BUS stop', '510'), false);
});

test('heuristic: empty inputs rejected', () => {
  assert.equal(isHeuristicLogValid('', '510'), false);
  assert.equal(isHeuristicLogValid('Spadina', ''), false);
  assert.equal(isHeuristicLogValid(null, '510'), false);
});

test('heuristic: motion sentence rejected', () => {
  assert.equal(isHeuristicLogValid('headed to spadina', '510'), false);
});

test('heuristic: stop too long rejected', () => {
  assert.equal(isHeuristicLogValid('A'.repeat(61), '510'), false);
});

test('multi-line: an unknown third line is stored as typed (riders use systems outside the list)', () => {
  for (const typed of ['BART', 'CTA', 'UP Express', 'DRT']) {
    const result = parseMultiLineTripFormat(`506\nCollege\n${typed}`, DEFAULT_AGENCY);
    assert.equal(result.agency, typed === 'BART' ? 'BART' : typed, typed);
    assert.equal(result.agencyExplicit, true, typed);
    assert.equal(result.direction, null, typed);
  }
});

test('multi-line: French Nord, Sud, Est and Ouest are directions, not agencies', () => {
  const cases = { Nord: 'Northbound', Sud: 'Southbound', sud: 'Southbound', Est: 'Eastbound', Ouest: 'Westbound' };
  for (const [word, direction] of Object.entries(cases)) {
    const result = parseMultiLineTripFormat(`1\nYork U\n${word}`, DEFAULT_AGENCY);
    assert.equal(result.direction, direction, word);
    assert.equal(result.agency, DEFAULT_AGENCY, word);
    assert.equal(result.agencyExplicit, false, word);
  }
  assert.equal(parseMultiLineTripFormat('1\nSud\nYork U', DEFAULT_AGENCY).direction, 'Southbound');
});

test('multi-line: Downtown, Uptown and Inbound/Outbound are directions, not agencies', () => {
  const cases = { Downtown: 'Downtown', Uptown: 'Uptown', Inbound: 'Inbound', Outbound: 'Outbound' };
  for (const [typed, expected] of Object.entries(cases)) {
    const result = parseMultiLineTripFormat(`506\nCollege\n${typed}`, DEFAULT_AGENCY);
    assert.equal(result.direction, expected, typed);
    assert.equal(result.agencyExplicit, false, typed);
  }
});

test('multi-line: typos and cut-off words on line 3 are read as the direction', () => {
  const cases = { Northa: 'Northbound', Sou: 'Southbound', Sout: 'Southbound', Nort: 'Northbound', Sotuh: 'Southbound', Eastb: 'Eastbound', Wesbound: 'Westbound' };
  for (const [typed, expected] of Object.entries(cases)) {
    const result = parseMultiLineTripFormat(`506\nCollege\n${typed}`, DEFAULT_AGENCY);
    assert.equal(result.direction, expected, typed);
    assert.equal(result.agencyExplicit, false, typed);
  }
});

test('multi-line: ordinary words that merely look like directions are not directions', () => {
  for (const word of ['Test', 'Best', 'Fast', 'Last', 'Easy', 'Worth', 'Mouth', 'Nest']) {
    const result = parseMultiLineTripFormat(`506\nCollege\n${word}`, DEFAULT_AGENCY);
    assert.equal(result.direction, null, word);
    assert.equal(result.agency, word, word); // stored as typed
  }
});

test('multi-line: agency aliases resolve, ignoring spacing and punctuation', () => {
  assert.equal(parseMultiLineTripFormat('47\nLansdowne\nGO', DEFAULT_AGENCY).agency, 'GO Transit');
  assert.equal(parseMultiLineTripFormat('47\nLansdowne\nGO  Transit', DEFAULT_AGENCY).agency, 'GO Transit');
  assert.equal(parseMultiLineTripFormat('47\nLansdowne\nTTC.', DEFAULT_AGENCY).agency, 'TTC');
  const four = parseMultiLineTripFormat('47\nLansdowne\nNorth\nMFTA', DEFAULT_AGENCY);
  assert.equal(four.agency, 'NFTA Metro');
  assert.equal(four.direction, 'Northbound');
  assert.equal(parseMultiLineTripFormat('47\nLansdowne\nNorth\nUP Express', DEFAULT_AGENCY).agency, 'UP Express');
});

test('single-line agency override understands aliases too', () => {
  const { parseAgencyOverride } = require('./lib/parsing');
  assert.equal(parseAgencyOverride('506 college mfta').agency, 'NFTA Metro');
  assert.equal(parseAgencyOverride('506 college GO Transit').agency, 'GO Transit');
  assert.equal(parseAgencyOverride('506 college').agency, null);
});

// ─── labelledStopCode ────────────────────────────────────────────────────────

test('labelled stop code: "stop" and a number, with or without a #', () => {
  for (const typed of ['stop 12345', 'stop #12345', 'stop # 12345', 'stop12345', 'STOP#12345', '  Stop  #  12345  ']) {
    assert.equal(labelledStopCode(typed), '12345', typed);
  }
  assert.equal(labelledStopCode('STOP#123'), '123');
});

test('labelled stop code: anything else is not one', () => {
  for (const typed of ['stop', 'stop #', 'stop 12', 'stop 123456789', 'stop ##123', 'stop 123 now', 'end 12345', '12345']) {
    assert.equal(labelledStopCode(typed), null, typed);
  }
  assert.equal(labelledStopCode(`stop${' '.repeat(50000)}x`), null);
});

// ─── readEndText: a command, or a remark that opens with "end" or "stop" ─────

test('END/STOP and a place still end the ride, read exactly as typed', () => {
  const places = [
    'Union', 'Dundas West', '1', '506 Union', 'at Union', 'College / Spadina', 'the Queensway', 'N Going & Port Center Way',
    'Now Colorado', 'Cais do Sodre', 'My Dinh', 'I St & 8th St', 'I-90 Park', 'Coming St / George St', 'Union?', '12345',
    'N/S of Elm Is W of Oak', 'We Are One Church', 'Saint-Canut / Lepage',
  ];
  for (const place of places) {
    for (const typed of [`END ${place}`, `STOP ${place}`, `end ${place.toLowerCase()}`]) {
      assert.equal(readEndText(typed)?.stop, typed.replace(/^\w+ /, ''), typed);
    }
  }
  for (const typed of ['END', 'end trip', 'end my ride please', 'stop it', 'stop the bus', 'end now']) {
    assert.deepEqual(readEndText(typed), { stop: null, route: null, notes: null }, typed);
  }
});

test('a remark that opens with "end" or "stop" is not read as the command', () => {
  const remarks = [
    'stop is closed', 'Stop was moved', 'stop isn’t announced', 'stop requested', 'stop coming up', 'stop has no shelter',
    'stop announcements are broken', 'stop texting me', 'end of the line soon', 'end of the line', 'end doors wont open',
    'end station is closed', 'stop i got off at Elm', 'end i\'m at Elm',
  ];
  for (const typed of remarks) assert.equal(readEndText(typed), null, typed);
  assert.equal(readEndText(`stop ${' '.repeat(50000)}is`), null);
});

test('a stop on its own line after END is always the command, notes included', () => {
  assert.deepEqual(readEndText('END\nElm\nbus was packed'), { stop: 'Elm', route: null, notes: 'bus was packed' });
  assert.equal(readEndText('END\nbeen there').stop, 'been there');
});
