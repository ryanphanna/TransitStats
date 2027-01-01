import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { cornerName, normalCaps, normalizeStopName } from '../js/shared/stop-names.js';

const { cases } = JSON.parse(readFileSync('tests/fixtures/corner-names.json', 'utf8'));

describe('cornerName', () => {
  it.each(cases.map(({ name, shown }) => [name, shown]))('%s', (name, shown) => {
    expect(cornerName(name)).toBe(shown);
    expect(cornerName(shown)).toBe(shown);
    // Still the same stop to name matching, which knows every sign but "+".
    if (!name.includes('+')) expect(normalizeStopName(shown)).toBe(normalizeStopName(name));
  });

  it('works with normalCaps after it, and leaves values that are not text alone', () => {
    expect(normalCaps(cornerName('KING AT THE QUEENSWAY'))).toBe('King / The Queensway');
    expect(cornerName('King St at the Queensway')).toBe('King St / The Queensway');
    for (const value of [null, undefined, 504]) expect(cornerName(value)).toBe(value);
  });
});
