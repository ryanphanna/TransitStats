// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const signedIn = { currentUser: null };
vi.mock('../js/firebase.js', () => ({
    auth: signedIn,
    db: { collection: () => ({ where: () => ({ onSnapshot: onPresto => onPresto({ docs: [] }) }) }) },
    firestorePersistenceReady: Promise.resolve(),
}));
vi.mock('../js/trips/TripController.js', () => ({ TripController: { allTrips: [], activeTrip: null, fromCache: true, listen: vi.fn() } }));
vi.mock('../js/trips/TripStatsView.js', () => ({ TripStatsView: { render: vi.fn() } }));
vi.mock('../js/map-engine.js', () => ({ MapEngine: { updateTrips: vi.fn(), updatePrestoTrips: vi.fn() } }));
vi.mock('../js/predict.js', () => ({ PredictionEngine: {} }));
vi.mock('../js/presto-stop-matcher.js', () => ({ buildPrestoTrips: () => [] }));
vi.mock('../js/presto/rematch.js', () => ({ rematchUnmatchedPresto: vi.fn() }));

const { Trips } = await import('../js/trips.js');
const { TripController } = await import('../js/trips/TripController.js');
const { TripStatsView } = await import('../js/trips/TripStatsView.js');
const { renderAtlasCard } = await import('../js/shared/atlas-card.js');

const card = () => document.querySelector('[data-atlas-card]');
const emptyShown = () => !document.getElementById('atlas-empty-cta').classList.contains('hidden');

describe('dashboard card while trips load', () => {
    beforeEach(() => {
        document.body.innerHTML = '<section data-atlas-card></section>';
        renderAtlasCard({ signedIn: true, loading: true });
        Object.assign(Trips, { _tripsLoaded: false, _prestoLoaded: false, loadError: false, _prestoTrips: [], _showingSavedCard: false });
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

    describe('with trips saved in this browser', () => {
        const DAY = 24 * 60 * 60 * 1000;
        let arrive;
        beforeEach(async () => {
            vi.useFakeTimers();
            localStorage.clear();
            signedIn.currentUser = { uid: 'rider' };
            Trips.loadStopsLibrary = vi.fn();
            TripController.listen = vi.fn((uid, onUpdate) => {
                arrive = fromCache => {
                    Object.assign(TripController, { allTrips: [{ id: 'a' }], fromCache });
                    onUpdate(TripController.allTrips, null);
                };
            });
            await Trips.init();
        });
        afterEach(() => vi.useRealTimers());
        const loading = () => card().classList.contains('is-loading');

        it('shows a copy from today right away', () => {
            localStorage.setItem('ts_trips_synced_rider', String(Date.now() - DAY / 2));
            arrive(true);
            expect(loading()).toBe(false);
        });

        it('keeps loading on an old copy until the server answers, then remembers', () => {
            localStorage.setItem('ts_trips_synced_rider', String(Date.now() - 90 * DAY));
            arrive(true);
            expect(loading()).toBe(true);
            arrive(false);
            expect(loading()).toBe(false);
            expect(Number(localStorage.getItem('ts_trips_synced_rider'))).toBe(Date.now());
        });

        it('shows the old copy after a while if the server never answers', () => {
            arrive(true);
            vi.advanceTimersByTime(14000);
            expect(loading()).toBe(true);
            vi.advanceTimersByTime(2000);
            expect(loading()).toBe(false);
        });
    });

    it('keeps the signed-in name ready under the loading look', () => {
        expect(document.getElementById('profile-name').textContent).toBe('Your');
    });

    describe('the numbers shown last time', () => {
        const total = () => document.getElementById('stat-trips-lifetime').textContent;
        const save = (lifetime, at = Date.now()) => localStorage.setItem('ts_card_rider', JSON.stringify({ at, stats: { lifetime } }));
        beforeEach(() => {
            localStorage.clear();
            signedIn.currentUser = { uid: 'rider' };
            TripStatsView.render.mockReset();
        });

        it('fill the card at once, and half-loaded totals never replace them', () => {
            save(4017);
            expect(Trips.showSavedCard('rider')).toBe(true);
            expect(card().classList.contains('is-loading')).toBe(false);
            expect(total()).toBe('4,017');
            Trips._tripsLoaded = true; // PRESTO rides still on their way
            Trips.sync([{ id: 'a' }], null);
            expect(TripStatsView.render).not.toHaveBeenCalled();
            Trips._prestoLoaded = true;
            Trips.sync([{ id: 'a' }], null);
            expect(TripStatsView.render).toHaveBeenCalledTimes(1);
        });

        it('are ignored when old, empty or another rider\'s', () => {
            save(4017, Date.now() - 25 * 60 * 60 * 1000);
            expect(Trips.showSavedCard('rider')).toBe(false);
            save(0);
            expect(Trips.showSavedCard('rider')).toBe(false);
            save(4017);
            expect(Trips.showSavedCard('someone-else')).toBe(false);
            expect(card().classList.contains('is-loading')).toBe(true);
        });

        it('are saved only once everything has loaded from the server', () => {
            TripStatsView.render.mockReturnValue({ lifetime: 12 });
            Object.assign(Trips, { _tripsLoaded: true, _prestoLoaded: true });
            TripController.fromCache = true;
            Trips.sync([{ id: 'a' }], null);
            expect(localStorage.getItem('ts_card_rider')).toBeNull();
            TripController.fromCache = false;
            Trips.sync([{ id: 'a' }], null);
            expect(JSON.parse(localStorage.getItem('ts_card_rider')).stats.lifetime).toBe(12);
        });
    });
});
