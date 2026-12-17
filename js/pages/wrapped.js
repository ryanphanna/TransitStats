import '../shared/error-report.js';
import { Stats } from '../stats.js';
import { initTicketPage } from '../wrapped/ticket-page.js';

// The year comes from the address (/wrapped/2025); plain /wrapped shows this year from
// December on, otherwise last year.
function targetYear() {
    const match = /^\/wrapped\/(\d{4})\/?$/.exec(location.pathname)
        || (import.meta.env.DEV && /^(\d{4})$/.exec(new URLSearchParams(location.search).get('year') || ''));
    const year = match ? Number(match[1]) : NaN;
    return year >= 2000 && year <= new Date().getFullYear() ? year : Stats.wrappedYear();
}

initTicketPage({
    id: 'wrapped',
    name: 'Transit Wrapped',
    title: wrapped => `Your ${wrapped.year}`,
    adminOnly: true, // until it's ready for everyone (PLA-653)
    compute: trips => Stats.computeYearWrapped(trips, targetYear()),
    punchCount: wrapped => wrapped.monthCounts.filter(count => count > 0).length,
    fileStem: wrapped => `transitstats-wrapped-${wrapped.year}`,
    shareTitle: wrapped => `Transit Wrapped ${wrapped.year}`,
    shareText: wrapped => `My ${wrapped.year} on TransitStats — ${wrapped.trips} trips.`,
    text: {
        downloaded: 'Transit Wrapped card downloaded.',
        downloadFailed: 'Could not download your Transit Wrapped card.',
        shareFailed: 'Could not share your Transit Wrapped card.',
    },
    // Dev only, so the sample data stays out of production builds.
    demoData: import.meta.env.DEV ? async () => {
        const demo = await import('../wrapped/demo-data.js');
        return { trips: demo.demoYearTrips(), prestoRides: demo.demoPrestoRides() };
    } : null,
});
