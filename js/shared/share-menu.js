// Share menu for the dashboard and public profiles: "Copy link" and "Save picture".
// The picture is a taller version of the link preview (both served by publicProfileOg).
import { UI } from '../ui-utils.js';

const PUBLIC_ORIGIN = 'https://transitstats.fyi';
const PERIODS = ['all', 'year', 'month'];
export const PERIOD_CHOICES = [
    { id: 'all', label: 'All time' },
    { id: 'year', label: 'This year' },
    { id: 'month', label: 'This month' },
];

function browserTimeZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
}

/**
 * Phones and tablets open the system share sheet. Computers can have one too
 * (Safari and Chrome on a Mac), but there the labels mean what they say: copy and save.
 */
function prefersShareSheet() {
    return Boolean(globalThis.matchMedia?.('(pointer: coarse)').matches);
}

/** Where the menu goes: under the button, or above it when there's no room, always inside the window. */
export function menuPosition({ anchor, menu, viewport, gap = 8 }) {
    const clamp = (value, max) => Math.max(gap, Math.min(value, max - gap));
    const below = anchor.bottom + gap;
    const fitsBelow = below + menu.height + gap <= viewport.height;
    return {
        left: clamp(anchor.right - menu.width, viewport.width - menu.width),
        top: fitsBelow ? below : clamp(anchor.top - gap - menu.height, viewport.height - menu.height),
    };
}

/** The picture URL for a public profile. period is all (default), year or month. */
export function getProfilePictureUrl(origin, username, period = 'all', timeZone = browserTimeZone()) {
    const params = new URLSearchParams({ user: String(username || '').trim().toLowerCase(), download: '1' });
    if (PERIODS.includes(period) && period !== 'all') {
        params.set('period', period);
        if (timeZone) params.set('tz', timeZone); // calendar year/month in the rider's own timezone
    }
    return `${origin}/public-profile-og-v14?${params}`;
}

export function pictureFilename(username) {
    const safe = String(username || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
    return `transitstats-${safe || 'map'}.jpg`;
}

/** The choices the menu offers. Copy link is always there; Save picture needs a username. */
export function getShareChoices({ username }) {
    const choices = [{ id: 'link', label: 'Copy link' }];
    if (username) choices.push({ id: 'picture', label: 'Save picture' });
    return choices;
}

export async function copyLink({
    url, title, nav = navigator, notify = UI.showNotification, shareSheet = prefersShareSheet(),
}) {
    if (shareSheet && nav.share) {
        try {
            await nav.share({ title, url });
            return 'shared';
        } catch (error) {
            if (error?.name === 'AbortError') return 'cancelled';
        }
    }
    try {
        if (!nav.clipboard?.writeText) return 'unavailable';
        await nav.clipboard.writeText(url);
        notify('Link copied.', 'success');
        return 'copied';
    } catch {
        return 'unavailable'; // Sharing is optional; no generic failure toast.
    }
}

/** Phones share the picture file; everything else downloads it. */
export async function savePicture({
    pictureUrl, filename, title, nav = navigator, doc = document,
    fetchImpl = fetch, notify = UI.showNotification, urlApi = URL,
    shareSheet = prefersShareSheet(),
}) {
    notify('Making your picture…', 'info'); // it takes a few seconds
    let blob;
    try {
        const response = await fetchImpl(pictureUrl);
        if (response.status === 404 && pictureUrl.includes('period=')) {
            notify('No trips in that period yet. Try All time.');
            return 'empty';
        }
        if (!response.ok) throw new Error(String(response.status));
        blob = await response.blob();
    } catch {
        notify('Could not make the picture. Make sure your profile is public, then try again.');
        return 'failed';
    }
    const file = new File([blob], filename, { type: 'image/jpeg' });
    if (shareSheet && nav.canShare?.({ files: [file] })) {
        try {
            await nav.share({ files: [file], title });
            return 'shared';
        } catch (error) {
            if (error?.name === 'AbortError') return 'cancelled';
        }
    }
    const href = urlApi.createObjectURL(blob);
    const link = doc.createElement('a');
    link.href = href;
    link.download = filename;
    doc.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => urlApi.revokeObjectURL(href), 10000);
    return 'downloaded';
}

let closeOpenMenu = null;

/**
 * Opens a small menu under `anchor`. options: { username, url, title, origin }.
 * Closes on outside click, Escape or a choice.
 */
export function openShareMenu(anchor, { username, url, title, origin = PUBLIC_ORIGIN, period: initialPeriod = 'all' }) {
    if (closeOpenMenu) { closeOpenMenu(); return; }
    const menu = document.createElement('div');
    menu.className = 'share-menu';
    menu.setAttribute('role', 'menu');
    const run = {
        link: () => copyLink({ url, title }),
        picture: () => savePicture({
            pictureUrl: getProfilePictureUrl(origin, username, period),
            filename: pictureFilename(username),
            title,
        }),
    };
    let period = initialPeriod;
    const [linkChoice, pictureChoice] = getShareChoices({ username });
    const addItem = (choice, onClick) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'share-menu-item';
        item.setAttribute('role', 'menuitem');
        item.textContent = choice.label;
        item.addEventListener('click', onClick);
        menu.append(item);
    };
    addItem(linkChoice, () => { close(); void run.link(); });
    if (pictureChoice) {
        const group = document.createElement('div');
        group.className = 'share-menu-periods';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', 'Picture period');
        const chips = PERIOD_CHOICES.map(choice => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'share-menu-chip';
            chip.textContent = choice.label;
            chip.addEventListener('click', () => {
                period = choice.id;
                chips.forEach((c, n) => c.setAttribute('aria-pressed', String(PERIOD_CHOICES[n].id === period)));
            });
            return chip;
        });
        chips.forEach((c, n) => c.setAttribute('aria-pressed', String(PERIOD_CHOICES[n].id === period)));
        group.append(...chips);
        menu.append(group);
        addItem(pictureChoice, () => { close(); void run.picture(); });
    }
    const onDocClick = event => { if (!menu.contains(event.target) && !anchor.contains(event.target)) close(); };
    const onKey = event => { if (event.key === 'Escape') close(); };
    function close() {
        menu.remove();
        document.removeEventListener('click', onDocClick, true);
        document.removeEventListener('keydown', onKey);
        closeOpenMenu = null;
    }
    closeOpenMenu = close;
    document.body.append(menu);
    const { left, top } = menuPosition({
        anchor: anchor.getBoundingClientRect(),
        menu: menu.getBoundingClientRect(),
        viewport: { width: document.documentElement.clientWidth, height: window.innerHeight },
    });
    menu.style.left = `${left + window.scrollX}px`;
    menu.style.top = `${top + window.scrollY}px`;
    document.addEventListener('click', onDocClick, true);
    document.addEventListener('keydown', onKey);
    menu.querySelector('button')?.focus();
}
