import '../shared/error-report.js';
import { requireAuth, leaveIfNotAdmin } from '../shared/auth-guard.js';
import { currentUser } from '../shared/session.js';
import { loginUrlFor } from '../shared/return-path.js';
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
const retryEl = document.getElementById('passRetry');
// Once the story is on screen nothing replaces it with a status line.
let storyShown = false;
const setStatus = (message, { retry = false } = {}) => {
    if (storyShown) return;
    statusEl.hidden = !message; statusEl.textContent = message;
    retryEl.hidden = !(message && retry);
};
const demoParam = name => (DEMO ? new URLSearchParams(location.search).get(name) : null);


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
        setStatus(`No rides in ${year} yet.`);   // the dots stay settled in the middle above it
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
    storyShown = true;
}

// Loads the rides and starts the story. Also what "Try again" runs.
let feed = null;
async function load() {
    started = false; stopsReady = false; latestRides = null;
    setStatus('Loading your trips…');
    feed?.stop?.();
    const onTripsFailed = error => {
        console.error('Annual Pass trips failed to load:', error);
        if (started) return; // already on its way (or playing): a later listener error must not replace it
        setStatus('Your trips could not be loaded. Check your connection and try again.', { retry: true });
    };
    if (DEMO) {
        // Dev-only controls: ?slow=3000 delays the rides, ?fail=before|after makes the load fail.
        const demo = await import('../wrapped/demo-data.js');
        const wait = Number(demoParam('slow') || 0), fail = demoParam('fail');
        if (wait) await new Promise(resolve => setTimeout(resolve, wait));
        if (fail === 'before' && !load.retried) { load.retried = true; onTripsFailed(new Error('demo failure')); return; }
        latestRides = demoRides(demo.demoYearTrips(), demo.demoPrestoRides());
        if (demoParam('empty') !== null) latestRides = [];
        stopsReady = true;
        await start();
        if (fail === 'after') setTimeout(() => onTripsFailed(new Error('demo failure after start')), 1500);
        return;
    }
    feed = watchRides({
        uid: user.uid,
        onRides: rides => { latestRides = rides; start().catch(fail); },
        onTripsFailed,
        onPrestoFailed: error => console.error('PRESTO rides failed to load:', error),
    });
    await feed.stopsLoaded;
    stopsReady = true;
    await start();
}
retryEl.addEventListener('click', () => { load().catch(fail); });

async function init() {
    if (DEMO) { await load(); return; }
    const auth = await requireAuth({ returnToPage: true, onSignedOut: true });
    if (!auth.user) { showLanding(); return; }
    if (leaveIfNotAdmin(auth.isAdmin)) return;
    user = auth.user;
    setStatus('Loading your trips…');
    await Profile.load(user);
    await load();
}

// Signed out: what the Pass is and a way in. Sign-in brings the rider back here.
function showLanding() {
    setStatus('');
    const year = new Date().getFullYear();
    document.getElementById('landingYear').textContent = year;
    document.getElementById('landingSignIn').href = loginUrlFor('/pass');
    document.getElementById('passLanding').hidden = false;
}

function fail(error) {
    console.error('Annual Pass failed to load:', error);
    if (storyShown) return;
    started = false;
    setStatus('Your Annual Pass could not load. Check your connection and try again.', { retry: true });
}

init().catch(fail);
