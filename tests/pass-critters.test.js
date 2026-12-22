import { describe, it, expect } from 'vitest';
import { critterMarkup } from '../js/pass/critters.js';

const TRACK = { track: 232, x0: 300, sp: 150 };

describe('critterMarkup (a city\'s animal on the seasons screen)', () => {
    it.each(['Raccoon', 'Bodega', 'Umbrella', 'Sourdough', 'Bean'])('%s has one scene for every season', mascot => {
        const markup = critterMarkup(mascot, TRACK);
        for (const season of ['winter', 'spring', 'summer', 'fall']) expect(markup.split(`r-${season}`).length - 1).toBe(1);
        expect(markup).not.toMatch(/undefined|NaN/);
    });
    it('keeps the groundhog out of winter, when it hibernates', () => {
        const markup = critterMarkup('Bagel', TRACK);
        for (const season of ['spring', 'summer', 'fall']) expect(markup).toContain(`r-${season}`);
        expect(markup).not.toContain('r-winter');
        expect(markup).not.toMatch(/undefined|NaN/);
    });
    it('gives everyone else nothing', () => {
        for (const mascot of ['Somewhere', 'constructor', null, undefined]) expect(critterMarkup(mascot, TRACK)).toBe('');
    });
});
