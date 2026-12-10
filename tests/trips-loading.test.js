// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../js/firebase.js', () => ({ db: {}, firestorePersistenceReady: Promise.resolve() }));
vi.mock('../js/trips/TripController.js', () => ({ TripController: { allTrips: [], activeTrip: null } }));
vi.mock('../js/trips/TripStatsView.js', () => ({ TripStatsView: { render: vi.fn() } }));
vi.mock('../js/map-engine.js', () => ({ MapEngine: { updateTrips: vi.fn() } }));
vi.mock('../js/predict.js', () => ({ PredictionEngine: {} }));
vi.mock('../js/presto-stop-matcher.js', () => ({ buildPrestoTrips: () => [] }));
vi.mock('../js/presto-importer.js', () => ({ rematchUnmatchedPresto: vi.fn() }));

const { Trips } = await import('../js/trips.js');
const { renderAtlasCard } = await import('../js/shared/atlas-card.js');

const card = () => document.querySelector('[data-atlas-card]');
const emptyShown = () => !document.getElementById('atlas-empty-cta').classList.contains('hidden');

describe('dashboard card while trips load', () => {
    beforeEach(() => {
        document.body.innerHTML = '<section data-atlas-card></section>';
        renderAtlasCard({ signedIn: true, loading: true });
        Object.assign(Trips, { _tripsLoaded: false, _prestoLoaded: false, loadError: false, _prestoTrips: [] });
    });

    it('stays loading, with no import prompt, until both trips and PRESTO rides arrive', () => {
        Trips.sync([], null); // e.g. the cached stop library redrawing first
        expect(card().classList.contains('is-loading')).toBe(true);
        expect(emptyShown()).toBe(false);

        Trips._tripsLoaded = true;
        Trips.sync([], null);
        expect(card().classList.contains('is-loading')).toBe(true);
        expect(emptyShown()).toBe(false);

        Trips._prestoLoaded = true;
        Trips.sync([], null);
        expect(card().classList.contains('is-loading')).toBe(false);
        expect(emptyShown()).toBe(true);
    });

    it('never shows the import prompt to a rider with trips', () => {
        Object.assign(Trips, { _tripsLoaded: true, _prestoLoaded: true });
        Trips.sync([{ id: 'a' }], null);
        expect(card().classList.contains('is-loading')).toBe(false);
        expect(emptyShown()).toBe(false);
    });

    it('keeps the signed-in name ready under the loading look', () => {
        expect(document.getElementById('profile-name').textContent).toBe('Your');
    });
});
