// Dev-only sample data for /recap?demo=1 and /pass?demo=1. Never imported in production builds.
const add = (list, date, route, from, to, duration) =>
    list.push({ startTime: date, route, startStopName: from, endStopName: to, duration });

export function demoTrips() {
    const trips = [];
    for (let day = 1; day <= 30; day++) {
        if (day % 3 === 0) continue;
        add(trips, new Date(2026, 8, day, 8, 15), day % 4 ? '501' : '504',
            'Spadina Ave at Dundas St W', 'Bathurst St at King St W', 18 + (day % 7));
        add(trips, new Date(2026, 8, day, 17, 40), '501',
            'Bathurst St at King St W', 'Spadina Ave at Dundas St W', 21);
        if (day % 5 === 0) add(trips, new Date(2026, 8, day, 23, 50), '2', 'Kipling Station', 'Bloor-Yonge Station', 35);
    }
    for (let day = 1; day <= 9; day++) {
        add(trips, new Date(2026, 7, day * 3, 9), '29', 'Wilson Station', 'Dufferin Mall', 14);
    }
    return trips;
}

export function demoPrestoRides() {
    return [1, 2, 3, 4, 5].map(i => ({ startTime: new Date(2026, 8, 10 + i, 7, 30), agency: 'GO' }));
}

// A full year for /wrapped?demo=1: the Recap sample plus a few rides in every other month.
export function demoYearTrips() {
    const trips = demoTrips();
    [6, 4, 9, 12, 14, 10, 16, 0, 0, 18, 15, 7].forEach((count, month) => {
        for (let i = 0; i < count; i++) {
            add(trips, new Date(2026, month, 1 + (i * 2) % 27, 8 + (i % 10)), i % 3 ? '501' : '510',
                'Spadina Ave at Dundas St W', 'Union Station', 22);
        }
    });
    return trips;
}

// A year from a PRESTO file for /pass?demo=1&imported=1: where each ride began, and nothing about routes or time.
export function demoImportedYear() {
    const stops = ['Spadina Station', 'Union Station', 'Spadina Station', 'Kennedy Station', 'Bloor-Yonge Station', 'Union Station', 'Spadina Station', 'St George Station', 'Queen St West at Spadina Ave'];
    return Array.from({ length: 300 }, (_, i) => ({
        startTime: new Date(2026, 0, 2 + Math.floor(i / 2) * 2.35, i % 2 ? 17 + (i % 5 === 0 ? 5 : 0) : 8, (i * 7) % 60),
        agency: i % 9 ? 'TTC' : 'GO Transit', startStopName: stops[(i * 5 + (i >> 2)) % stops.length], imported: true,
    }));
}
