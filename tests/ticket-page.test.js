// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const drawn = vi.fn();
const feeds = {};
const controller = {
    fromCache: true,
    allTrips: [],
    listen: (uid, onUpdate, onError) => { feeds.trips = onUpdate; feeds.tripsError = onError; },
};
vi.mock('../js/shared/auth-guard.js', () => ({ requireAuth: async () => ({ user: { uid: 'u' }, isAdmin: false }), leaveIfNotAdmin: isAdmin => !isAdmin }));
vi.mock('../js/trips.js', () => ({ Trips: { loadStopsLibrary: async () => {} } }));
vi.mock('../js/trips/TripController.js', () => ({ TripController: controller }));
vi.mock('../js/profile/profile.js', () => ({ Profile: { load: async () => {}, getDisplayName: () => 'Sam' } }));
vi.mock('../js/ui-utils.js', () => ({ UI: { showNotification: vi.fn() } }));
vi.mock('../js/stats.js', () => ({ Stats: { countedRides: (trips, presto) => [...trips, ...presto] } }));
vi.mock('../js/presto/stop-matcher.js', () => ({ buildPrestoTrips: rides => rides }));
vi.mock('../js/firebase.js', () => ({
    auth: { currentUser: null },
    db: { collection: () => ({ where: () => ({ onSnapshot: (options, onSnap, onError) => { feeds.presto = onSnap; feeds.prestoError = onError; } }) }) },
}));
vi.mock('../js/wrapped/card.js', () => ({
    TICKET_RECT: { x: 0, y: 0, w: 10, h: 10 },
    loadCardFonts: async () => {},
    drawWrappedCard: (ctx, { wrapped }) => drawn(wrapped.trips),
    downloadBlob: vi.fn(),
    renderWrappedPngBlob: vi.fn(),
}));

const rides = count => Array.from({ length: count }, () => ({}));
const sendTrips = (count, fromCache) => { controller.fromCache = fromCache; feeds.trips(rides(count)); };
const sendPresto = (count, fromCache) => feeds.presto({ docs: rides(count).map(ride => ({ data: () => ride })), metadata: { fromCache } });
const numbersShown = () => [...new Set(drawn.mock.calls.map(([count]) => count))];
const settle = () => vi.advanceTimersByTimeAsync(10);

describe('Recap and Wrapped ticket', () => {
    beforeEach(async () => {
        vi.resetModules();
        vi.useFakeTimers();
        drawn.mockClear();
        document.body.innerHTML = '<h1 id="wrapped-title"></h1><p id="wrapped-status"></p><canvas id="wrapped-preview"></canvas><button id="wrapped-download"></button><button id="wrapped-share"></button>';
        HTMLCanvasElement.prototype.getContext = () => ({ setTransform() {} });
        window.matchMedia = () => ({ matches: true }); // no print animation
        const { initTicketPage } = await import('../js/wrapped/ticket-page.js');
        initTicketPage({ name: 'Recap', title: () => 'Recap', compute: all => ({ trips: all.length }), punchCount: () => 0 });
        await settle();
    });

    it('waits for imported rides and the server, so only the final number is ever shown', async () => {
        sendTrips(90, true);
        sendTrips(98, false);
        sendPresto(0, true);
        await settle();
        expect(numbersShown()).toEqual([]);
        sendPresto(5, false);
        await settle();
        expect(numbersShown()).toEqual([103]);
        expect(document.getElementById('wrapped-share').disabled).toBe(false);
    });

    it('prints the saved rides when the server does not answer', async () => {
        sendTrips(98, true);
        sendPresto(5, true);
        await vi.advanceTimersByTimeAsync(8000);
        expect(numbersShown()).toEqual([103]);
    });

    it('prints logged trips when imported rides fail, and nothing when trips fail', async () => {
        feeds.prestoError(new Error('denied'));
        sendTrips(98, false);
        await settle();
        expect(numbersShown()).toEqual([98]);
        drawn.mockClear();
        feeds.tripsError(new Error('denied'));
        await vi.advanceTimersByTimeAsync(9000);
        expect(numbersShown()).toEqual([]);
        expect(document.getElementById('wrapped-status').textContent).toMatch(/could not be loaded/);
    });

    it('a page marked admin-only stays closed to other riders', async () => {
        vi.resetModules();
        delete feeds.trips;
        const { initTicketPage } = await import('../js/wrapped/ticket-page.js');
        initTicketPage({ name: 'Wrapped', adminOnly: true, title: () => '', compute: () => ({ trips: 0 }), punchCount: () => 0 });
        await settle();
        expect(feeds.trips).toBeUndefined();
    });
});
