import '../shared/error-report.js';
import { requireAuth, leaveIfNotAdmin } from '../shared/auth-guard.js';
import { currentUser } from '../shared/session.js';
import { Profile } from '../profile/profile.js';
import { Stats } from '../stats.js';
import { PredictionEngine } from '../predict.js';
import { stopIdentityResolver, tripLocalDay } from '../shared/trip-stats.js';
import { passFacts } from '../shared/pass-stats.js';
import { demoRides, watchRides } from '../wrapped/ride-feed.js';
import { buildModel, routesWanted } from '../pass/model.js';
import { loadRouteData } from '../pass/shapes.js';
import { startPass } from '../pass/start.js';

// The Annual Pass: the year's story for the latest year, from the rider's own rides.
// Admin-only until Ryan says it opens to everyone (PLA-653).
// Dev-only sample data: ?demo=1 skips sign-in. Stripped from production builds.
const DEMO = import.meta.env.DEV && new URLSearchParams(location.search).has('demo');
const statusEl = document.getElementById('passStatus');
const setStatus = message => { statusEl.hidden = !message; statusEl.textContent = message; };

let started = false;
let stopsReady = false;
let latestRides = null;
let user = null;

async function start() {
    if (started || !stopsReady || !latestRides) return;
    started = true; // the story plays once; later ride updates don't restart it
    const year = Stats.wrappedYear();
    const rides = latestRides;
    const W = Stats.computeYearWrapped(rides, year, new Date());
    if (!W.trips) {
        setStatus(`No rides in ${year} yet.`);
        return;
    }
    const yearRides = rides.filter(trip => tripLocalDay(trip)?.year === year);
    const resolveStop = stopIdentityResolver(PredictionEngine.stopsLibrary || [], (name, agency) => PredictionEngine._canonicalizeStop(name, agency));
    const facts = passFacts(yearRides, { resolveStop });
    const { wanted, shapesFor } = routesWanted(facts);
    // Route lines and names are nice to have: without them the story still plays, with plain badges.
    const route = await loadRouteData(wanted, { shapesFor }).catch(() => ({ shapes: {}, names: {} }));
    // Dev only: ?noshape=501,2 drops those map lines, to check the screens without them.
    if (DEMO) (new URLSearchParams(location.search).get('noshape') || '').split(',').filter(Boolean).forEach(k => { delete route.shapes[k]; });
    const first = String(DEMO ? 'Sam' : Profile.getDisplayName?.(currentUser()) || '').trim().split(/\s+/)[0];
    const screen = DEMO ? Number(new URLSearchParams(location.search).get('screen') || 0) : 0;
    const model = buildModel({ W, facts, name: first, route });
    if (DEMO && new URLSearchParams(location.search).has('city')) model.skylineCity = new URLSearchParams(location.search).get('city');
    if (DEMO && new URLSearchParams(location.search).has('station')) model.stationName = new URLSearchParams(location.search).get('station');
    // Dev only: ?mascot=Raccoon (Bagel, Bodega, Sourdough, Umbrella, Bean) previews that rider's mascot.
    if (DEMO && new URLSearchParams(location.search).has('mascot')) model.mascot = new URLSearchParams(location.search).get('mascot') || null;
    await startPass(model, { screen });
}

async function init() {
    if (DEMO) {
        const demo = await import('../wrapped/demo-data.js');
        latestRides = demoRides(demo.demoYearTrips(), demo.demoPrestoRides());
        stopsReady = true;
        await start();
        return;
    }
    const auth = await requireAuth({ returnToPage: true });
    if (leaveIfNotAdmin(auth.isAdmin)) return;
    user = auth.user;
    setStatus('Loading your trips…');
    await Profile.load(user);
    const feed = watchRides({
        uid: user.uid,
        onRides: rides => { latestRides = rides; start().catch(fail); },
        onTripsFailed: error => {
            console.error('Annual Pass trips failed to load:', error);
            setStatus('Your trips could not be loaded. Check your connection and refresh to try again.');
        },
        onPrestoFailed: error => console.error('PRESTO rides failed to load:', error),
    });
    await feed.stopsLoaded;
    stopsReady = true;
    await start();
}

function fail(error) {
    console.error('Annual Pass failed to load:', error);
    setStatus('Your Annual Pass could not load. Return to your dashboard and try again.');
}

init().catch(fail);
