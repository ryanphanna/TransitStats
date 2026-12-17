import { requireAuth, leaveIfNotAdmin } from '../shared/auth-guard.js';
import { currentUser } from '../shared/session.js';
import { loadStopsLibrary } from '../trips.js';
import { TripController } from '../trips/TripController.js';
import { Profile } from '../profile.js';
import { Stats } from '../stats.js';
import { UI } from '../ui-utils.js';
import { db } from '../firebase.js';
import { buildPrestoTrips } from '../presto-stop-matcher.js';
import { downloadBlob, drawWrappedCard, loadCardFonts, renderWrappedPngBlob, TICKET_RECT } from '../wrapped-card.js';

// The phone screen shared by Recap (last month) and Transit Wrapped (the year):
// a back arrow and title, the ticket, then Save image and Share.
// Each page passes a config with what it counts and the words it uses.

// Dev-only sample data: ?demo=1 skips sign-in. Stripped from production builds.
const DEMO = import.meta.env.DEV && new URLSearchParams(location.search).has('demo');
let page = null;
const titleEl = document.getElementById('wrapped-title');
const statusEl = document.getElementById('wrapped-status');
const previewCanvas = document.getElementById('wrapped-preview');
const downloadBtn = document.getElementById('wrapped-download');
const shareBtn = document.getElementById('wrapped-share');

// Imported PRESTO rides count toward Wrapped like they do on the dashboard totals.
// Set to false to use logged trips only.
const INCLUDE_PRESTO_TRIPS = true;

let loggedTrips = [];
let prestoRides = [];
let allTrips = [];
let currentWrapped = null;
// The ticket waits until the server has confirmed both kinds of ride, so it never prints a number
// that then changes. With no answer by then (offline, slow network), it prints this browser's saved rides.
const SERVER_WAIT_MS = 8000;
const confirmed = { trips: false, presto: !INCLUDE_PRESTO_TRIPS };
let waitedEnough = false;
let tripsFailed = false;
// The ticket prints once, the first time rides arrive; later updates redraw it in place.
let printed = false;
let printing = null;

function displayNameForCard() {
    if (DEMO) return 'Ryan';
    return Profile.getDisplayName?.(currentUser()) || Profile.data?.displayName || 'Traveler';
}

function setStatus(message) {
    if (statusEl) statusEl.textContent = message;
}

function showTicket(visible) {
    if (previewCanvas) previewCanvas.hidden = !visible;
}

function setButtons(enabled) {
    if (downloadBtn) downloadBtn.disabled = !enabled;
    if (shareBtn) shareBtn.disabled = !enabled;
}

// The preview shows just the paper, cropped from the 1080x1920 card.
function renderPreview(wrapped, displayName, anim = null) {
    if (!previewCanvas) return;
    const scale = 0.5;
    previewCanvas.width = Math.round(TICKET_RECT.w * scale);
    previewCanvas.height = Math.round(TICKET_RECT.h * scale);
    const ctx = previewCanvas.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, -TICKET_RECT.x * scale, -TICKET_RECT.y * scale);
    drawWrappedCard(ctx, { displayName, wrapped, anim });
}

// Print animation (on-page only; the exported PNG is always the finished card):
// the ticket feeds down into view in short printer jerks, the days punch in order,
// then the stamp thumps down.
const FEED_MS = 1200;
const PUNCH_START = 1250;
const PUNCH_MS = 650;
const STAMP_START = 1950;
const STAMP_MS = 420;
let printRun = 0;
let feedAnimation = null;

function prefersReducedMotion() {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function playPrint(wrapped, displayName) {
    const run = ++printRun;
    feedAnimation?.cancel();
    if (prefersReducedMotion() || !previewCanvas?.animate) {
        renderPreview(wrapped, displayName);
        return Promise.resolve();
    }

    // Stepped feed: a quick move, then a short hold, like a ticket printer advancing.
    const stops = [0.14, 0.3, 0.45, 0.6, 0.74, 0.86, 0.95, 1];
    const cycle = FEED_MS / stops.length;
    const at = progress => `translateY(${(progress - 1) * 100}%)`;
    const frames = [{ transform: at(0), offset: 0 }];
    stops.forEach((progress, k) => {
        frames.push({ transform: at(progress), offset: (k * cycle + cycle * 0.38) / FEED_MS, easing: 'ease-out' });
        frames.push({ transform: at(progress), offset: ((k + 1) * cycle) / FEED_MS });
    });
    feedAnimation = previewCanvas.animate(frames, { duration: FEED_MS, fill: 'backwards' });

    const ridden = page.punchCount(wrapped);
    const start = performance.now();
    const total = STAMP_START + STAMP_MS;
    return new Promise(resolve => {
    const frame = now => {
        if (run !== printRun) {
            resolve();
            return;
        }
        const elapsed = now - start;
        if (elapsed >= total) {
            renderPreview(wrapped, displayName);
            resolve();
            return;
        }
        const punchProgress = Math.min(1, Math.max(0, (elapsed - PUNCH_START) / PUNCH_MS));
        const stamp = Math.min(1, Math.max(0, (elapsed - STAMP_START) / STAMP_MS));
        renderPreview(wrapped, displayName, { punches: punchProgress * ridden, stamp });
        requestAnimationFrame(frame);
    };
    renderPreview(wrapped, displayName, { punches: 0, stamp: 0 });
    requestAnimationFrame(frame);
    });
}

async function printOnce() {
    printing = playPrint(currentWrapped, displayNameForCard());
    await printing;
    printing = null;
    printed = true;
    // Rides that arrived mid-print (e.g. PRESTO after logged trips) show now.
    if (currentWrapped?.trips) renderPreview(currentWrapped, displayNameForCard());
    setButtons(currentWrapped?.trips > 0);
}

function ridesReady() {
    if (tripsFailed) return false;
    return (confirmed.trips && confirmed.presto) || (waitedEnough && allTrips.length > 0);
}

function refresh() {
    if (!ridesReady()) return;
    const wrapped = page.compute(allTrips, DEMO);
    currentWrapped = wrapped;
    if (titleEl) titleEl.textContent = page.title(wrapped);
    const hasRides = wrapped.trips > 0;
    setStatus('');
    showTicket(true);
    if (!hasRides) {
        // Nothing to save: show the "no transfer issued" ticket straight away.
        printRun++;
        renderPreview(wrapped, displayNameForCard());
        setButtons(false);
    } else if (!printed && !printing) {
        printOnce();
    } else if (printed) {
        renderPreview(wrapped, displayNameForCard());
        setButtons(true);
    }
}

async function handleDownload() {
    if (!currentWrapped?.trips) return;
    try {
        downloadBtn.disabled = true;
        shareBtn.disabled = true;
        const displayName = displayNameForCard();
        const blob = await renderWrappedPngBlob({ displayName, wrapped: currentWrapped });
        downloadBlob(blob, `${page.fileStem(currentWrapped)}.png`);
        UI.showNotification(page.text.downloaded, 'success');
    } catch (error) {
        console.error(error);
        UI.showNotification(page.text.downloadFailed);
    } finally {
        downloadBtn.disabled = false;
        shareBtn.disabled = false;
    }
}

async function handleShare() {
    if (!currentWrapped?.trips) return;
    try {
        shareBtn.disabled = true;
        downloadBtn.disabled = true;
        const displayName = displayNameForCard();
        const blob = await renderWrappedPngBlob({ displayName, wrapped: currentWrapped });
        const file = new File([blob], `${page.fileStem(currentWrapped)}.png`, { type: 'image/png' });
        const shareData = {
            title: page.shareTitle(currentWrapped),
            text: page.shareText(currentWrapped),
            files: [file],
        };

        if (navigator.canShare?.({ files: [file] })) {
            await navigator.share(shareData);
            return;
        }
        if (navigator.share) {
            await navigator.share({ title: shareData.title, text: shareData.text });
            return;
        }
        await handleDownload();
    } catch (error) {
        if (error?.name === 'AbortError') return;
        if (error?.name === 'NotAllowedError') {
            // The browser can refuse to share once rendering the image has used up the click's permission.
            await handleDownload();
            return;
        }
        console.error(error);
        UI.showNotification(page.text.shareFailed);
    } finally {
        shareBtn.disabled = false;
        downloadBtn.disabled = false;
    }
}

function onTrips(trips) {
    loggedTrips = trips || [];
    rebuildTrips();
}

function rebuildTrips() {
    allTrips = INCLUDE_PRESTO_TRIPS
        ? Stats.countedRides(loggedTrips, prestoRides)
        : Stats.countedRides(loggedTrips, []);
    refresh();
}

async function init() {
    let user = null;
    if (!DEMO) {
        const auth = await requireAuth({ returnToPage: true });
        if (page.adminOnly && leaveIfNotAdmin(auth.isAdmin)) return;
        user = auth.user;
        setStatus('Loading your trips…');
        await Profile.load(user);
    }

    await loadCardFonts();
    downloadBtn?.addEventListener('click', handleDownload);
    shareBtn?.addEventListener('click', handleShare);

    if (DEMO) {
        const demo = await page.demoData();
        prestoRides = demo.prestoRides;
        confirmed.trips = true;
        confirmed.presto = true;
        onTrips(demo.trips);
        return;
    }

    setTimeout(() => { waitedEnough = true; refresh(); }, SERVER_WAIT_MS);
    TripController.listen(user.uid, trips => {
        if (!TripController.fromCache) confirmed.trips = true;
        onTrips(trips);
    }, err => {
        console.error(`${page.name} trips failed to load:`, err);
        tripsFailed = true;
        showTicket(false);
        setStatus('Your trips could not be loaded. Check your connection and refresh to try again.');
    });
    if (INCLUDE_PRESTO_TRIPS) {
        db.collection('prestoTransactions').where('userId', '==', user.uid).onSnapshot(
            { includeMetadataChanges: true }, // also says when the server has confirmed the saved copy
            snap => {
                if (!snap.metadata?.fromCache) confirmed.presto = true;
                prestoRides = buildPrestoTrips(snap.docs.map(doc => doc.data()));
                rebuildTrips();
            },
            err => {
                console.error('PRESTO rides failed to load:', err);
                confirmed.presto = true; // nothing more is coming; show the logged trips
                refresh();
                setStatus('Your PRESTO rides could not be loaded. Refresh to try again.');
            },
        );
    }
    await loadStopsLibrary();
    // Cached trips only; an empty list may just mean the first snapshot hasn't arrived.
    if (TripController.allTrips?.length) onTrips(TripController.allTrips);
    // The card is drawn on a canvas, which doesn't wait for web fonts.
    loadCardFonts().then(() => currentWrapped && refresh());
}

export function initTicketPage(config) {
    page = config;
    init().catch(error => {
        console.error(`${page.name} failed to load:`, error);
        showTicket(false);
        setStatus(`${page.name} could not load. Return to your dashboard and try again.`);
    });
}
