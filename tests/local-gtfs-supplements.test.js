import { describe, expect, it } from 'vitest';
import stopSupplements from '../js/stops/supplements.json';
import { buildStopIndex, resolveStopLocation } from '../js/shared/stop-locator.js';

const LOCAL_GTFS_STOP_SUPPLEMENTS = stopSupplements.local;
const supplementStops = Object.entries(LOCAL_GTFS_STOP_SUPPLEMENTS)
    .flatMap(([agency, stops]) => stops.map(stop => ({ ...stop, agency })));

describe('local GTFS stop supplements', () => {
    const index = buildStopIndex({ atlasStops: supplementStops });

    it('maps the Flagship ferry endpoints to local GTFS coordinates', () => {
        expect(resolveStopLocation({
            agency: 'Flagship Cruises & Events',
            startStopName: 'Coronado Ferry Landing',
        }, 'boarding', index).location).toEqual({ lat: 32.699209, lng: -117.16972 });
        expect(resolveStopLocation({
            agency: 'Flagship Cruises & Events',
            endStopName: 'Broadway Pier',
        }, 'exiting', index).location).toEqual({ lat: 32.716038, lng: -117.173407 });
    });

    it('maps rider wording to canonical local GTFS names', () => {
        const result = resolveStopLocation({
            agency: 'LA Metro',
            startStopName: 'Wiltshire / Normandie',
        }, 'boarding', index);

        expect(result.label).toBe('Wilshire / Normandie');
        expect(result.match).toBe('exact');
    });

    it('matches source-verified cross-agency aliases without changing trip agencies', () => {
        const hsrResult = resolveStopLocation({
            agency: 'HSR',
            startStopName: 'Exhibition Loop / 13366',
        }, 'boarding', index);
        const ttcResult = resolveStopLocation({
            agency: 'TTC',
            endStopName: 'Brickworks',
        }, 'exiting', index);

        expect(hsrResult.label).toBe('Exhibition Loop at Manitoba Dr');
        expect(ttcResult.label).toBe('550 Bayview Ave - Evergreen Brick Works');
    });

    it('matches exact GTFS codes when the raw stop name is missing', () => {
        const result = resolveStopLocation({
            agency: 'HSR',
            startStopCode: '9225',
        }, 'boarding', index);

        expect(result.label).toBe('JAMES at REBECCA');
        expect(result.location).toEqual({ lat: 43.2583, lng: -79.86825 });
    });

    it('maps the Santa Rosa shorthand to the canonical Coddingtown stop', () => {
        const result = resolveStopLocation({
            agency: 'Santa Rosa CityBus',
            startStopName: 'Coddington',
        }, 'boarding', index);

        expect(result.label).toBe('Coddingtown');
        expect(result.location).toEqual({ lat: 38.457134, lng: -122.732567 });
    });
});

describe('TTC supplement stop codes (RYN-977)', () => {
    const ttc = stopSupplements.local.TTC;
    const at = (lat, lng) => ttc.filter(stop => stop.lat === lat && stop.lng === lng).map(stop => stop.code);

    it('no longer carries the 12 codes that belonged to other stops', () => {
        const wrong = ['179', '620', '1416', '4002', '4003', '4971', '5291', '5959', '6900', '7119', '7706', '8017'];
        expect(ttc.map(stop => stop.code).filter(code => wrong.includes(code))).toEqual([]);
    });

    it('lists Fleet at Bathurst once, under its current number, ahead of the west side stop', () => {
        expect(at(43.63647, -79.400131)).toEqual(['10210']);
        const merged = [...ttc, ...stopSupplements.oldTrips.TTC].map(stop => ({ ...stop, agency: 'TTC' }));
        const match = resolveStopLocation(
            { agency: 'TTC', startStopName: 'Fleet / Bathurst' }, 'boarding', buildStopIndex({ atlasStops: merged }));
        expect(match.location).toEqual({ lat: 43.63647, lng: -79.400131 });
    });

    it('keeps those stops under the codes TTC gives them', () => {
        expect(at(43.677768, -79.442907)).toEqual(['2093']);
        expect(at(43.678395, -79.443316)).toEqual(['2094']);
        expect(at(43.673599, -79.462439)).toEqual(['14937']);
        expect(at(43.673427, -79.463578)).toEqual(['14938']);
        expect(at(43.636048, -79.397767)).toEqual(['13371']);
        expect(at(43.734799, -79.35908)).toEqual(['2813']);
        expect(at(43.63642, -79.400545)).toEqual(['13362']);
        expect(at(43.667707, -79.342879)).toEqual(['6289']);
    });
});
