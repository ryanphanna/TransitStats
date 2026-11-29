import { describe, expect, it } from 'vitest';
import { checkFirstName, containsProfanity, NAME_MAX_LENGTH } from '../js/shared/name-filter.js';

describe('name filter', () => {
    it.each([
        'cunt 420 69', 'f u c k', 'sh1t', 'F.U.C.K', 'fuuuck', 'FUCK', '$hit', 'n1gger',
        'faggot', 'f4g', 'Fúck', 'a$$hole', 'wh0re', 'big pussy', 'bitch',
    ])('blocks %s', name => {
        expect(containsProfanity(name)).toBe(true);
        expect(checkFirstName(name).ok).toBe(false);
    });

    it.each([
        'Ryan', 'Dick', 'Fanny', 'Gaylord', 'Ashley', 'Scunthorpe', 'Cassandra', 'Hancock', 'Dickson',
        'Assunta', 'Bassam', 'Massimo', 'Cummings', 'Sussex', 'Penistone', 'José', 'Zoë', 'Renée',
        'Ünal', 'Søren', '李雷', 'Sam 😀', 'Mary-Jane', 'As', 'Raphael', 'Peacock',
    ])('allows %s', name => {
        expect(containsProfanity(name)).toBe(false);
        expect(checkFirstName(name).ok).toBe(true);
    });

    it('tidies whitespace and trims', () => {
        expect(checkFirstName('  Mary   Jane ')).toEqual({ ok: true, name: 'Mary Jane' });
    });

    it('rejects empty and too-long names', () => {
        expect(checkFirstName('   ').ok).toBe(false);
        expect(checkFirstName('a'.repeat(NAME_MAX_LENGTH)).ok).toBe(true);
        expect(checkFirstName('a'.repeat(NAME_MAX_LENGTH + 1)).reason).toBe('too-long');
    });
});
