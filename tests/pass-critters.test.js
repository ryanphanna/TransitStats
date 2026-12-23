import { describe, it, expect, vi } from 'vitest';
import { critterMarkup, nextScene } from '../js/pass/critters.js';

const TRACK = { track: 232, x0: 300, sp: 150 };

describe('critterMarkup (a city\'s animal on the seasons screen)', () => {
    it.each(['Raccoon', 'Bodega', 'Umbrella', 'Sourdough', 'Bean', 'Espresso', 'Omelette', 'Caesar'])('%s has one scene for every season', mascot => {
        const markup = critterMarkup(mascot, TRACK);
        for (const season of ['winter', 'spring', 'summer', 'fall']) expect(markup.split(`r-${season}`).length - 1).toBe(1);
        expect(markup).not.toMatch(/undefined|NaN/);
    });
    it.each(['Bagel', 'Tulip'])('keeps %s\'s animal (groundhog, beaver) out of winter, when it isn\'t seen', mascot => {
        const markup = critterMarkup(mascot, TRACK);
        for (const season of ['spring', 'summer', 'fall']) expect(markup).toContain(`r-${season}`);
        expect(markup).not.toContain('r-winter');
        expect(markup).not.toMatch(/undefined|NaN/);
    });
    it.each(['Umbrella', 'Sourdough'])('gives %s a winter without snow where winter is rain', mascot => {
        const rainy = critterMarkup(mascot, TRACK, { rainy: true });
        expect(rainy.split('r-winter').length - 1).toBe(1);
        expect(rainy).not.toContain('carrotThief');
        expect(rainy).not.toMatch(/undefined|NaN/);
        expect(rainy).not.toBe(critterMarkup(mascot, TRACK));
    });
    it('shows every scene before repeating one, and never the same one twice in a row', () => {
        const store = {};
        vi.stubGlobal('localStorage', { getItem: key => store[key] ?? null, setItem: (key, value) => { store[key] = value; } });
        const all = ['winter', 'spring', 'summer', 'fall'], plays = Array.from({ length: 40 }, () => nextScene('Bean', all));
        for (let i = 0; i < plays.length; i += 4) expect(new Set(plays.slice(i, i + 4)).size).toBe(4);
        plays.forEach((scene, i) => { if (i) expect(scene).not.toBe(plays[i - 1]); });
        vi.stubGlobal('localStorage', undefined);
        expect(all).toContain(nextScene('Bean', all));
        expect(nextScene('Nobody', [])).toBe('');
        vi.unstubAllGlobals();
    });
    it('gives everyone else nothing', () => {
        for (const mascot of ['Somewhere', 'constructor', null, undefined]) expect(critterMarkup(mascot, TRACK)).toBe('');
    });
});
