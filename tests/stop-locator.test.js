import { describe, expect, it } from 'vitest';
import {
    buildStopIndex,
    resolveStopLocation,
    validLocation,
} from '../js/shared/stop-locator.js';

describe('Atlas stop resolver', () => {
    const atlasStop = {
        agency: 'TTC',
        code: '1234',
        name: 'College Station',
        lat: 43.66,
        lng: -79.38,
    };

    it('rejects missing zero coordinates', () => {
        expect(validLocation({ lat: 0, lng: 0 })).toBeNull();
        expect(validLocation({ lat: 43.66, lng: -79.38 })).toEqual({ lat: 43.66, lng: -79.38 });
    });

    it('does not use stored coordinates when GTFS has no match', () => {
        const result = resolveStopLocation({
            agency: 'TTC',
            boardingLocation: { lat: 1, lng: 2 },
            startStopName: 'Unlisted stop',
        }, 'boarding', buildStopIndex({ atlasStops: [atlasStop] }));

        expect(result).toEqual({ source: 'unresolved', location: null });
    });

    it('uses the GTFS location and canonical name when available', () => {
        const result = resolveStopLocation({
            agency: 'TTC',
            boardingLocation: { lat: 1, lng: 2 },
            startStopCode: '1234',
            startStopName: 'College',
        }, 'boarding', buildStopIndex({ atlasStops: [atlasStop] }));

        expect(result).toEqual({
            source: 'atlas',
            label: 'College Station',
            location: { lat: 43.66, lng: -79.38 },
            match: 'exact',
        });
    });

    it('matches rider stop text to the closest GTFS stop name', () => {
        const result = resolveStopLocation({
            agency: 'TTC',
            startStopName: 'College Station',
        }, 'boarding', buildStopIndex({ atlasStops: [
            { ...atlasStop, name: 'College Station - Northbound Platform', lat: 43.661, lng: -79.381 },
            { ...atlasStop, code: '5678', name: 'Dundas Station', lat: 43.65, lng: -79.39 },
        ] }));

        expect(result.source).toBe('atlas');
        expect(result.match).toBe('fuzzy');
        expect(result.label).toBe('College Station - Northbound Platform');
    });

    it('does not use stored trip coordinates as a map source', () => {
        const result = resolveStopLocation({
            agency: 'TTC',
            boardingLocation: { lat: 43.661, lng: -79.381 },
        }, 'boarding', buildStopIndex({ atlasStops: [
            { ...atlasStop, code: '5678', name: 'Dundas Station', lat: 43.65, lng: -79.39 },
            { ...atlasStop, name: 'College Station', lat: 43.6611, lng: -79.3811 },
        ] }));

        expect(result).toEqual({ source: 'unresolved', location: null });
    });

    it('never draws a guessed exit unless the caller opts in (non-admins)', () => {
        const incompleteTrip = {
            agency: 'TTC',
            startStopName: 'College Station',
            incomplete: true,
            endStopPrediction: { stop: 'College Station', confidence: 100 },
            endStopPredictionV4: { stop: 'College Station', confidence: 95 },
            endStopPredictionV5: { stop: 'College Station', confidence: 95 },
            endStopPredictions: [{ stop: 'College Station', confidence: 97 }],
        };
        const index = buildStopIndex({ atlasStops: [atlasStop] });

        expect(resolveStopLocation(incompleteTrip, 'exiting', index))
            .toEqual({ source: 'unresolved', location: null });
        expect(resolveStopLocation(incompleteTrip, 'exiting', index, { allowPredicted: false }))
            .toEqual({ source: 'unresolved', location: null });
    });

    it('flags a high-confidence guessed exit as estimated for admins', () => {
        const result = resolveStopLocation({
            agency: 'TTC',
            endStopPrediction: { stop: 'College Station', confidence: 100 },
        }, 'exiting', buildStopIndex({ atlasStops: [atlasStop] }), { allowPredicted: true });

        expect(result).toEqual({
            source: 'atlas',
            label: 'College Station',
            location: { lat: 43.66, lng: -79.38 },
            match: 'prediction-gtfs',
            estimated: true,
            predictionConfidence: 100,
        });
    });

    it('resolves a recorded exit the same way whether or not guesses are allowed', () => {
        const trip = {
            agency: 'TTC',
            endStopName: 'College Station',
            endStopPrediction: { stop: 'Dundas Station', confidence: 100 },
        };
        const index = buildStopIndex({ atlasStops: [
            atlasStop,
            { ...atlasStop, code: '5678', name: 'Dundas Station', lat: 43.65, lng: -79.39 },
        ] });

        const expected = {
            source: 'atlas',
            label: 'College Station',
            location: { lat: 43.66, lng: -79.38 },
            match: 'exact',
        };
        expect(resolveStopLocation(trip, 'exiting', index)).toEqual(expected);
        expect(resolveStopLocation(trip, 'exiting', index, { allowPredicted: true })).toEqual(expected);
    });

    it('does not use low-confidence predictions as stop data', () => {
        const result = resolveStopLocation({
            agency: 'TTC',
            endStopPrediction: { stop: 'College Station', confidence: 89 },
        }, 'exiting', buildStopIndex({ atlasStops: [atlasStop] }), { allowPredicted: true });

        expect(result).toEqual({ source: 'unresolved', location: null });
    });

    it('does not use one isolated high-confidence versioned prediction', () => {
        const result = resolveStopLocation({
            agency: 'TTC',
            endStopPredictionV4: { stop: 'College Station', confidence: 41 },
            endStopPredictionV5: { stop: 'College Station', confidence: 95 },
        }, 'exiting', buildStopIndex({ atlasStops: [atlasStop] }), { allowPredicted: true });

        expect(result).toEqual({ source: 'unresolved', location: null });
    });

    it('does not assume TTC when a trip has no agency', () => {
        const result = resolveStopLocation({ startStopName: 'College Station' }, 'boarding', buildStopIndex({
            atlasStops: [atlasStop],
        }));

        expect(result).toEqual({ source: 'unresolved', location: null });
    });

    it('prefers Atlas over a conflicting Firestore stop', () => {
        const index = buildStopIndex({
            atlasStops: [atlasStop],
            firestoreStops: [{
                agency: 'TTC',
                code: '1234',
                name: 'College Station',
                lat: 9,
                lng: 9,
            }],
        });

        const result = resolveStopLocation({ agency: 'TTC', startStopCode: '1234' }, 'boarding', index);
        expect(result.source).toBe('atlas');
        expect(result.location).toEqual({ lat: 43.66, lng: -79.38 });
    });

    it('does not use Firestore stop records', () => {
        const index = buildStopIndex({
            firestoreStops: [{
                agency: 'TTC',
                name: 'Hazel / Quince',
                aliases: ['Hazel Quince'],
                lat: 43.65,
                lng: -79.4,
            }],
        });

        const result = resolveStopLocation({ agency: 'TTC', startStopName: 'Hazel Quince' }, 'boarding', index);
        expect(result).toEqual({ source: 'unresolved', location: null });
    });

    it('uses normalized-library aliases only to reach an Atlas stop', () => {
        const result = resolveStopLocation({
            agency: 'TTC',
            startStopName: 'College Station alias',
        }, 'boarding', buildStopIndex({
            atlasStops: [{ ...atlasStop, name: 'College Station', lat: 43.661, lng: -79.381 }],
            normalizedStops: [{
                agency: 'TTC',
                name: 'College Station',
                aliases: ['College Station alias'],
            }],
        }));

        expect(result.source).toBe('atlas');
        expect(result.match).toBe('normalized-alias');
        expect(result.location).toEqual({ lat: 43.661, lng: -79.381 });
    });

    it('reports unresolved stop text without throwing', () => {
        const result = resolveStopLocation({ agency: 'TTC', startStopName: 'Unknown stop' }, 'boarding', new Map());
        expect(result).toEqual({ source: 'unresolved', location: null });
    });

    it('our library wins over Atlas when stops sharing a name or number are different places', () => {
        const atlasStops = [
            { agency: 'RATP', name: 'Lamartine', lat: 48.9146, lng: 2.593 },
            { agency: 'HSR', code: '1087', name: 'BARTON at LEINSTER', lat: 43.2545, lng: -79.8288 },
            { agency: 'TTC', name: 'Union Station', lat: 43.6453, lng: -79.3806 },
        ];
        const normalizedStops = [
            { agency: 'RATP', name: 'Lamartine', lat: 48.7833, lng: 2.3672 },
            { agency: 'HSR', code: '1087', name: 'MAIN at MACNAB', lat: 43.2558, lng: -79.8718 },
            { agency: 'TTC', name: 'Union Station', lat: 43.646, lng: -79.381 },
        ];
        const index = buildStopIndex({ atlasStops, normalizedStops });
        const at = trip => resolveStopLocation(trip, 'boarding', index);
        expect(at({ agency: 'RATP', startStopName: 'LAMARTINE' }).location).toEqual({ lat: 48.7833, lng: 2.3672 });
        expect(at({ agency: 'HSR', startStopCode: '1087' }).label).toBe('MAIN at MACNAB');
        // The same place, give or take: Atlas's exact spot stays.
        expect(at({ agency: 'TTC', startStopName: 'Union Station' })).toMatchObject({ source: 'atlas', location: { lat: 43.6453 } });
    });
});

describe('stops and agency labels', () => {
    const at = (lat) => ({ lat, lng: -79.4 });
    const locate = (agency, label, stops) => resolveStopLocation(
        { agency, startStopName: label }, 'boarding', buildStopIndex({ normalizedStops: stops }),
    ).location;

    it('reads another label of the same agency', () => {
        const stops = [{ agency: 'Metrolinx', name: 'Elm Hub', ...at(43.1) }];
        expect(locate('GO Transit', 'Elm Hub', stops)).toEqual(at(43.1));
        expect(locate('GO', 'Elm Hub Station', stops)).toEqual(at(43.1));
    });

    it('finds a stop under every agency it lists', () => {
        const stops = [{ agency: 'TTC', agencies: ['TTC', 'GO Transit'], name: 'Elm Hub', ...at(43.1) }];
        expect(locate('GO Transit', 'Elm Hub', stops)).toEqual(at(43.1));
    });

    it("keeps an agency's own stop over one that only lists the agency", () => {
        const stops = [
            { agency: 'TTC', agencies: ['TTC', 'GO Transit'], name: 'Elm Hub', ...at(43.1) },
            { agency: 'GO Transit', name: 'Elm Hub', ...at(43.9) },
        ];
        expect(locate('GO Transit', 'Elm Hub', stops)).toEqual(at(43.9));
        expect(locate('TTC', 'Elm Hub', stops)).toEqual(at(43.1));
    });

    it("does not give a stop with an agencies list to other agencies' rides", () => {
        const stops = [{ agencies: ['TTC'], name: 'Elm Hub', ...at(43.1) }];
        expect(locate('TTC', 'Elm Hub', stops)).toEqual(at(43.1));
        expect(locate('LA Metro', 'Elm Hub', stops)).toBeNull();
    });
});
