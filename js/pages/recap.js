import '../shared/error-report.js';
import { Stats } from '../stats.js';
import { initTicketPage } from '../wrapped/ticket-page.js';

// Recap always shows last calendar month, like a transfer that expires.
// Dev-only override for checking other months: /recap?demo=1&month=2026-08
function targetMonth(demo) {
    const override = demo ? new URLSearchParams(location.search).get('month') : null;
    const match = override && /^(\d{4})-(\d{1,2})$/.exec(override);
    if (match) return { year: Number(match[1]), monthIndex: Number(match[2]) - 1 };
    return Stats.previousMonth();
}

initTicketPage({
    id: 'recap',
    name: 'Recap',
    adminOnly: true, // until Ryan opens it to everyone (PLA-653)
    title: wrapped => `${Stats.formatMonthLabel(wrapped.year, wrapped.monthIndex, { style: 'long' }).replace(/\s\d{4}$/, '')} recap`,
    compute(trips, demo) {
        const month = targetMonth(demo);
        return Stats.computeWrapped(trips, month.year, month.monthIndex);
    },
    punchCount: wrapped => wrapped.dayCounts.filter(count => count > 0).length,
    fileStem(wrapped) {
        const month = String(wrapped.monthIndex + 1).padStart(2, '0');
        return `transitstats-recap-${wrapped.year}-${month}`;
    },
    shareTitle: wrapped => `TransitStats Recap · ${wrapped.label}`,
    shareText: wrapped => `My ${wrapped.label} on TransitStats — ${wrapped.trips} trips.`,
    text: {
        downloaded: 'Recap card downloaded.',
        downloadFailed: 'Could not download your Recap card.',
        shareFailed: 'Could not share your Recap card.',
    },
    // Dev only, so the sample data stays out of production builds.
    demoData: import.meta.env.DEV ? async () => {
        const demo = await import('../wrapped/demo-data.js');
        return { trips: demo.demoTrips(), prestoRides: demo.demoPrestoRides() };
    } : null,
});
