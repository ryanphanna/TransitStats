import { loadStopsLibrary } from '../trips.js';
import { TripController } from '../trips/TripController.js';
import { Stats } from '../stats.js';
import { db } from '../firebase.js';
import { buildPrestoTrips } from '../presto/stop-matcher.js';

// The rider's rides for Recap, Wrapped and the Annual Pass: their logged trips plus imported PRESTO
// rides (counted like the dashboard totals). Nothing is reported until the server has confirmed both
// kinds, so a page never shows a number that then changes. With no answer by SERVER_WAIT_MS (offline,
// slow network) it reports this browser's saved rides.
const SERVER_WAIT_MS = 8000;

/**
 * Starts listening for the rider's rides.
 * onRides(rides) runs each time the counted rides are ready or change; onTripsFailed(error) when the
 * trips can't be loaded; onPrestoFailed(error) when only the PRESTO rides can't (the logged trips still show).
 * Returns { stopsLoaded, stop }: a promise for the stop library that groups rides by stop, and a function that ends the listeners.
 */
export function watchRides({ uid, includePresto = true, onRides, onTripsFailed, onPrestoFailed }) {
    let loggedTrips = [];
    let prestoRides = [];
    let allTrips = [];
    const confirmed = { trips: false, presto: !includePresto };
    let waitedEnough = false;
    let tripsFailed = false;
    let stopped = false;
    let stopPresto = null;

    const ready = () => {
        if (tripsFailed) return false;
        return (confirmed.trips && confirmed.presto) || (waitedEnough && allTrips.length > 0);
    };
    const refresh = () => { if (!stopped && ready()) onRides(allTrips); };
    const rebuild = () => {
        allTrips = Stats.countedRides(loggedTrips, includePresto ? prestoRides : []);
        refresh();
    };
    const onTrips = trips => { loggedTrips = trips || []; rebuild(); };

    setTimeout(() => { waitedEnough = true; refresh(); }, SERVER_WAIT_MS);
    TripController.listen(uid, trips => {
        if (!TripController.fromCache) confirmed.trips = true;
        onTrips(trips);
    }, error => {
        tripsFailed = true;
        onTripsFailed?.(error);
    });
    if (includePresto) {
        stopPresto = db.collection('prestoTransactions').where('userId', '==', uid).onSnapshot(
            { includeMetadataChanges: true }, // also says when the server has confirmed the saved copy
            snap => {
                if (!snap.metadata?.fromCache) confirmed.presto = true;
                prestoRides = buildPrestoTrips(snap.docs.map(doc => doc.data()));
                rebuild();
            },
            error => {
                confirmed.presto = true; // nothing more is coming; show the logged trips
                refresh();
                onPrestoFailed?.(error);
            },
        );
    }
    const stopsLoaded = loadStopsLibrary().then(() => {
        // Cached trips only; an empty list may just mean the first snapshot hasn't arrived.
        if (TripController.allTrips?.length) onTrips(TripController.allTrips);
    });
    // stop() ends this listener, so a retry starts clean.
    const stop = () => { stopped = true; stopPresto?.(); TripController.unsubscribe?.(); };
    return { stopsLoaded, stop };
}

/** Feeds a page with made-up rides (dev only), as if the server had confirmed them. */
export function demoRides(trips, prestoRides) {
    return Stats.countedRides(trips, prestoRides);
}
