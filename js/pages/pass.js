import '../shared/error-report.js';
import { requireAuth } from '../shared/auth-guard.js';
import { currentUser } from '../shared/session.js';
import { Profile } from '../profile/profile.js';
import { Stats } from '../stats.js';
import { PredictionEngine } from '../predict.js';
import { stopIdentityResolver, tripLocalDay } from '../shared/trip-stats.js';
import { passFacts } from '../shared/pass-stats.js';
import { demoRides, watchRides } from '../wrapped/ride-feed.js';
import { buildModel, routesWanted } from '../pass/model.js';
import { loadRouteData } from '../pass/shapes.js';
import { startPass as playPass } from '../pass/start.js';
import { endRide, rideSeen, startRide } from '../pass/ride.js';
import { signedOutScreen } from '../pass/sign-in.js';
import { cleanModel, loadStoryLink } from '../pass/story-link.js';

// The Annual Pass: the year's story for the latest year, from the rider's own rides.
// Open to every signed-in rider (Ryan, 2026-12-22).
// Dev-only sample data: ?demo=1 skips sign-in. Stripped from production builds.
const DEMO = import.meta.env.DEV && new URLSearchParams(location.search).has('demo');
const statusEl = document.getElementById('passStatus');
const retryEl = document.getElementById('passRetry');
// Once the story is on screen nothing replaces it with a status line.
let storyShown = false;
const setStatus = (message, { retry = false, addRides = false } = {}) => {
    document.getElementById('passAddRides').hidden = !addRides;
    if (storyShown) return;
    statusEl.hidden = !message; statusEl.textContent = message;
    retryEl.hidden = !(message && retry);
};
const demoParam = name => (DEMO ? new URLSearchParams(location.search).get(name) : null);


// The story takes over from the ride behind the loading screen.
async function startPass(...args) {
    await rideSeen();
    await playPass(...args);
    endRide();
}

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
        setStatus(`No rides in ${year} yet.`, { addRides: true });   // the dots stay settled in the middle above it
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
    const saved = DEMO ? 'Sam' : Profile.getDisplayName?.(currentUser());
    const first = String(saved || '').trim().split(/\s+/)[0];
    const screen = DEMO ? Number(new URLSearchParams(location.search).get('screen') || 0) : 0;
    const model = buildModel({ W, facts, name: first, route });
    if (DEMO && new URLSearchParams(location.search).has('city')) model.skylineCity = new URLSearchParams(location.search).get('city');
    if (DEMO && new URLSearchParams(location.search).has('station')) model.stationName = new URLSearchParams(location.search).get('station');
    // Dev only: ?mascot=Raccoon (Bagel, Bodega, Sourdough, Umbrella, Bean, Tulip, Espresso, Omelette, Caesar) previews that rider's mascot.
    if (DEMO && new URLSearchParams(location.search).has('mascot')) model.mascot = new URLSearchParams(location.search).get('mascot') || null;
    // Dev only: ?demo=1&s=demo plays the sample story the way a shared link would.
    if (DEMO && SHARED_ID === 'demo') { await startPass(cleanModel(JSON.parse(JSON.stringify({ ...buildModel({ W, facts, name: first, route, forFriend: true }), profileUser: demoParam('profile') ? 'sam' : null }))), { screen, shared: true }); storyShown = true; return; }
    // What a shared link plays: the same story, worded for a friend ("Ryan's rides").
    // A public profile's address goes on the last screen, the pictures and the shared story; a private
    // profile's username is never shown or saved.
    model.profileUser = Profile.data?.isPublic && Profile.data?.username ? Profile.data.username : null;
    const friendModel = { ...buildModel({ W, facts, name: first, route, forFriend: true }), skylineCity: model.skylineCity, stationName: model.stationName, mascot: model.mascot, profileUser: model.profileUser };
    // Dev only: &link=demo plays the story as a rider with a story link, without saving anything.
    const demoLink = demoParam('link') ? { find: async () => 'demo', save: async () => `${location.origin}/pass/demo`, stop: async () => {} } : undefined;
    await startPass(model, { screen, uid: user?.uid || (demoLink ? 'demo' : null), friendModel, links: demoLink });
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
        // Dev only: &imported=1 is a year that came only from a PRESTO file (no routes, no ride times).
        if (demoParam('imported') !== null) latestRides = demo.demoImportedYear();
        // &skip=1,2,3 leaves out those months' rides, to see the seasons lines for a year with gaps.
        const skip = (demoParam('skip') || '').split(',').filter(Boolean).map(Number);
        if (skip.length) latestRides = latestRides.filter(trip => !skip.includes(Number(tripLocalDay(trip)?.month.slice(5))));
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
retryEl.addEventListener('click', () => { (SHARED_ID ? showShared() : load()).catch(fail); });

// Someone else's story, opened from a link they shared: no sign-in needed.
const SHARED_ID = location.pathname.match(/^\/pass\/([a-z0-9]+)\/?$/)?.[1] || (DEMO ? new URLSearchParams(location.search).get('s') : null);
async function showShared() {
    setStatus('Loading an Annual Pass…');
    const model = await loadStoryLink(SHARED_ID);
    if (!model) { setStatus('This Annual Pass link doesn\'t work anymore.'); return; }
    setStatus(model.NAME ? `${model.NAME}'s ${model.YEAR} on transit` : `A ${model.YEAR} on transit`);
    await new Promise(resolve => setTimeout(resolve, 1400));
    await startPass(model, { shared: true });
    storyShown = true;
}

async function init() {
    if (SHARED_ID && !(DEMO && SHARED_ID === 'demo')) { await showShared(); return; }
    // Dev only: ?demo=1&show=loading stays on the loading screen; &show=signin plays signing in with any number and code.
    if (demoParam('show') === 'loading') { setStatus('Loading your trips…'); return; }
    if (demoParam('show') === 'signin') { setStatus(''); signedOutScreen({ onSignedIn: () => load().catch(fail), service: { send: async () => ({ isAdmin: true }), verify: async () => {} } }); return; }
    if (DEMO) { await load(); return; }
    await enter();
}

// Signed in: on to the trips. Runs again after signing in here; whichever finds the rider first goes on.
let entered = false;
async function enter() {
    const auth = await requireAuth({ returnToPage: true, onSignedOut: true, onNoSavedSignIn: showLanding });
    if (entered) return;
    if (!auth.user) { showLanding(); return; }
    entered = true;
    document.getElementById('passLanding').hidden = true;
    user = auth.user;
    setStatus('Loading your trips…');
    await Profile.load(user);
    await load();
}

// Signed out: what the Pass is and a way in. Sign-in brings the rider back here. It shows as soon as this
// browser has no saved sign-in; if the shared sign-in then turns up, the story replaces it.
function showLanding() {
    setStatus('');
    signedOutScreen({ onSignedIn: () => { setStatus('Loading your trips…'); enter().catch(fail); } });
}

function fail(error) {
    console.error('Annual Pass failed to load:', error);
    if (storyShown) return;
    started = false;
    setStatus(SHARED_ID ? 'This Annual Pass could not load. Check your connection and try again.' : 'Your Annual Pass could not load. Check your connection and try again.', { retry: true });
}

startRide();
init().catch(fail);
