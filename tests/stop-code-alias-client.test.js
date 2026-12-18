import { describe, expect, it } from 'vitest';
import { isStopLinked } from '../js/stops/library-match.js';
import { buildStopIndex, resolveStopLocation } from '../js/shared/stop-locator.js';

// RYN-977: another stop's code listed as an alias must not link or locate the wrong stop.
const lawrence = { agency: 'TTC', code: '2812', name: 'Lawrence Ave East at Blaine Dr East Side', aliases: ['2040'], lat: 43.734605, lng: -79.358928 };
const dufferin = { agency: 'TTC', code: '2040', name: 'Dufferin St at Dufferin Park Ave', aliases: [], lat: 43.656933, lng: -79.434122 };

describe('stop codes in aliases', () => {
    it('does not link a typed code through another stop alias', () => {
        expect(isStopLinked({ agency: 'TTC', stopName: '2040' }, lawrence)).toBe(false);
        expect(isStopLinked({ agency: 'TTC', stopCode: '2040' }, dufferin)).toBe(true);
    });

    it('locates a code at the stop that owns it, whatever the order', () => {
        const index = buildStopIndex({ atlasStops: [lawrence, dufferin] });
        const result = resolveStopLocation({ agency: 'TTC', startStopCode: '2040' }, 'boarding', index);
        expect(result.location.lat).toBe(43.656933);
    });
});
