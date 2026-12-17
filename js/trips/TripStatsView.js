import { setAtlasStats } from '../shared/atlas-card.js';
import { computeSummaryStats, countedRides } from '../shared/trip-stats.js';

/**
 * TripStatsView - Manages the visualization of transit metrics and analytics.
 */
export const TripStatsView = {
    render(trips, prestoTrips = []) {
        // Trip counts, agencies, days ridden, and countries also count
        // imported PRESTO activity, except rides already logged as trips.
        // Same calculation as the public profile and ASK; days use the viewer's local time.
        const stats = computeSummaryStats(countedRides(trips, prestoTrips));
        const shown = {
            lifetime: stats.totalTrips,
            month: stats.thisMonth,
            week: stats.thisWeek,
            days: stats.daysRidden,
            agencies: stats.agencies,
            countries: stats.countries,
        };
        setAtlasStats(shown);
        return shown;
    }
};
