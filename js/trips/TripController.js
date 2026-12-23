import { db } from '../firebase.js';
import { isActiveTrip, isHistoryTrip } from '../shared/trip-stats.js';

/**
 * TripController - Manages the trip data stream.
 */
export const TripController = {
    allTrips: [],
    activeTrip: null,
    unsubscribe: null,
    // True while the trips shown are this browser's saved copy, not yet confirmed by the server.
    fromCache: true,

    listen(userId, onUpdate, onError) {
        if (!userId) return;
        if (this.unsubscribe) this.unsubscribe();

        this.unsubscribe = db.collection('trips')
            .where('userId', '==', userId)
            .orderBy('startTime', 'desc')
            .onSnapshot({ includeMetadataChanges: true }, snap => {
                const now = Date.now();
                this.fromCache = snap.metadata?.fromCache === true;
                const docs = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));

                // Active is under 6h old (7 days on Amtrak and VIA) with no end time; history is finished,
                // discarded, or timed out. Same rule as the public profile.
                this.activeTrip = docs.find(t => isActiveTrip(t, now));
                this.allTrips = docs.filter(t => isHistoryTrip(t, now));

                if (onUpdate) onUpdate(this.allTrips, this.activeTrip);

                // An open trip moves to history when its window ends even with no new
                // writes, so recheck while one is open.
                clearInterval(this._ageTimer);
                if (this.activeTrip) {
                    this._ageTimer = setInterval(() => {
                        const later = Date.now();
                        if (isActiveTrip(this.activeTrip, later)) return;
                        clearInterval(this._ageTimer);
                        this.activeTrip = docs.find(t => isActiveTrip(t, later));
                        this.allTrips = docs.filter(t => isHistoryTrip(t, later));
                        if (onUpdate) onUpdate(this.allTrips, this.activeTrip);
                    }, 10 * 60 * 1000);
                }
            }, err => {
                console.error("TripController Error:", err);
                if (onError) onError(err);
            });
    },
};
