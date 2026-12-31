import { vi } from 'vitest';
import { createRequire } from 'node:module';
import { PredictionEngine } from '../js/predict';

vi.mock('../js/firebase.js', () => ({ auth: { currentUser: null }, db: {} }));

// Ensure the engine starts with a clean stops library for each test
beforeEach(() => {
  PredictionEngine.stopsLibrary = [];
});

// ---------------------------------------------------------------------------
// _canonicalizeStop
// ---------------------------------------------------------------------------

describe('PredictionEngine._canonicalizeStop', () => {
  test('null returns null', () => {
    expect(PredictionEngine._canonicalizeStop(null)).toBeNull();
  });

  test('lowercases and trims', () => {
    expect(PredictionEngine._canonicalizeStop('  UNION  ')).toBe('union');
  });

  test('"&" and "@" are replaced with "/"', () => {
    expect(PredictionEngine._canonicalizeStop('Queen & Spadina')).toBe('queen/spadina');
    expect(PredictionEngine._canonicalizeStop('Queen @ Spadina')).toBe('queen/spadina');
  });

  test('"and" is replaced with "/" like the other joiners (RYN-541)', () => {
    expect(PredictionEngine._canonicalizeStop('Spadina and Nassau')).toBe('spadina/nassau');
    expect(PredictionEngine._canonicalizeStop('Spadina & Nassau')).toBe('spadina/nassau');
    expect(PredictionEngine._canonicalizeStop('Spadina/Nassau')).toBe('spadina/nassau');
    expect(PredictionEngine._canonicalizeStop('Andrew Rd')).toBe('andrew rd');
  });

  test('"at" is replaced with "/"', () => {
    expect(PredictionEngine._canonicalizeStop('Queen at Spadina')).toBe('queen/spadina');
  });

  test('stops library alias resolves to canonical name', () => {
    PredictionEngine.stopsLibrary = [
      { name: 'Union Station', aliases: ['Union', 'Union St'] },
    ];
    expect(PredictionEngine._canonicalizeStop('union')).toBe('union station');
    expect(PredictionEngine._canonicalizeStop('Union St')).toBe('union station');
  });
});

// ---------------------------------------------------------------------------
// Cache reset when the stops library is replaced
// ---------------------------------------------------------------------------

describe('PredictionEngine stops library replacement', () => {
  test('names cached before the library loaded resolve once it loads', () => {
    expect(PredictionEngine._canonicalizeStop('Union St')).toBe('union st');
    PredictionEngine.stopsLibrary = [
      { name: 'Union Station', aliases: ['Union St'] },
    ];
    expect(PredictionEngine._canonicalizeStop('Union St')).toBe('union station');
  });

  test('a replaced library drops the old aliases', () => {
    PredictionEngine.stopsLibrary = [{ name: 'Union Station', aliases: ['Union St'] }];
    expect(PredictionEngine._canonicalizeStop('Union St')).toBe('union station');
    PredictionEngine.stopsLibrary = [{ name: 'Union Stn', aliases: ['Union St'] }];
    expect(PredictionEngine._canonicalizeStop('Union St')).toBe('union stn');
  });
});

// ---------------------------------------------------------------------------
// #405: names shared across agencies resolve within the trip's agency
// ---------------------------------------------------------------------------

describe('PredictionEngine._canonicalizeStop agency preference (#405)', () => {
  const library = [
    { name: 'Union Station', aliases: ['Union'], agency: 'TTC', agencies: ['GO Transit'] },
    { name: 'Union Station Patsaouras Bus Plaza', aliases: ['Union Station'], agency: 'LA Metro' },
  ];

  test('a TTC or GO trip resolves Union Station to the TTC stop', () => {
    PredictionEngine.stopsLibrary = library;
    expect(PredictionEngine._canonicalizeStop('Union Station', 'TTC')).toBe('union station');
    expect(PredictionEngine._canonicalizeStop('Union Station', 'Toronto Transit Commission')).toBe('union station');
    expect(PredictionEngine._canonicalizeStop('Union Station', 'GO Transit')).toBe('union station');
  });

  test('an LA Metro trip still resolves to the LA stop', () => {
    PredictionEngine.stopsLibrary = library;
    expect(PredictionEngine._canonicalizeStop('Union Station', 'LA Metro')).toBe('union station patsaouras bus plaza');
  });

  test('unknown agency, or no stop at that agency, takes the first library entry', () => {
    PredictionEngine.stopsLibrary = library;
    expect(PredictionEngine._canonicalizeStop('Union Station')).toBe('union station');
    expect(PredictionEngine._canonicalizeStop('Union', 'MiWay')).toBe('union station');
  });
});

describe('the website and server name the same stop', () => {
  const { PredictionEngineV3 } = createRequire(import.meta.url)('../functions/lib/predict_v3.js');
  const library = [
    { aliases: ['Elm'], agency: 'TTC' },
    { name: 'Elm Station', aliases: ['Elm'], agency: 'TTC' },
    { name: 'Elm St at Oak Ave', aliases: ['Elm'], agency: 'TTC' },
    { name: 'Elm Plaza', aliases: ['Elm'], agency: 'LA Metro' },
    { name: 'Elm Loop', aliases: ['Elm'], agency: 'LA Metro' },
  ];

  test.each([['TTC', 'elm station'], ['LA Metro', 'elm plaza'], ['MiWay', 'elm station'], [null, 'elm station']])(
    'several matches for a %s ride',
    (agency, expected) => {
      PredictionEngine.stopsLibrary = library;
      const server = Object.create(PredictionEngineV3);
      server.stopsLibrary = library;
      expect(PredictionEngine._canonicalizeStop('Elm', agency)).toBe(expected);
      expect(server._canonicalizeStop('Elm', agency)).toBe(expected);
    },
  );
});

// ---------------------------------------------------------------------------
// The examples Python reads too (ml/test_stop_name_examples.py)
// ---------------------------------------------------------------------------

describe('shared stop-name examples (PLA-1370)', () => {
  const { library, examples } = require('../ml/stop_name_examples.json');
  const { PredictionEngineV3 } = require('../functions/lib/predict_v3');
  const ml = require('../functions/lib/ml_utils');
  const server = Object.create(PredictionEngineV3);
  server.stopsLibrary = library;
  beforeEach(() => { PredictionEngine.stopsLibrary = library; });

  it.each(examples)('$why', ({ name, agency, expected }) => {
    expect(PredictionEngine._canonicalizeStop(name, agency)).toBe(expected);
    expect(server._canonicalizeStop(name, agency)).toBe(expected);
    expect(ml.canonicalizeStop(name, library, agency)).toBe(expected);
  });

  it.each(['', null, undefined])('keeps each caller\'s answer for no name (%j)', name => {
    expect(PredictionEngine._canonicalizeStop(name)).toBeNull();
    expect(server._canonicalizeStop(name)).toBeNull();
    expect(ml.canonicalizeStop(name, library)).toBe('unknown');
  });
});
