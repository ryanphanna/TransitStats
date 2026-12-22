// Small pieces that exist twice, once for the web app and once for the Cloud
// Functions, without a generated copy. These fail when the two drift apart.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { getConfiguredAgency, getMapStopMode } from '../js/profile/fields.js';
import { TURNSTILE_ACTION } from '../js/shared/turnstile.js';

const require = createRequire(import.meta.url);
const serverFields = require('../functions/lib/profile-fields.js');
const serverTurnstile = require('../functions/lib/turnstile.js');

const AGENCY_PROFILES = [
    undefined,
    {},
    { primaryAgency: 'TTC' },
    { defaultAgency: 'GO Transit' },
    { primaryAgency: 'BART', defaultAgency: 'TTC' },
    { primaryAgency: '', defaultAgency: ' MiWay ' },
    { primaryAgency: '   ', defaultAgency: 'TTC' },
    { primaryAgency: null, defaultAgency: null },
];
const MAP_PROFILES = [undefined, {}, ...['boarding', 'exiting', 'Exiting', '', null].map(mapStopMode => ({ mapStopMode }))];

describe('web and server copies', () => {
    it.each(AGENCY_PROFILES)('getConfiguredAgency agrees for %j', (profile) => {
        expect(getConfiguredAgency(profile)).toBe(serverFields.getConfiguredAgency(profile));
    });

    it.each(MAP_PROFILES)('getMapStopMode agrees for %j', (profile) => {
        expect(getMapStopMode(profile)).toBe(serverFields.getMapStopMode(profile));
    });

    it('the Turnstile action the page sends is the one the server checks', () => {
        expect(TURNSTILE_ACTION).toBe(serverTurnstile.TURNSTILE_ACTION);
    });
});
