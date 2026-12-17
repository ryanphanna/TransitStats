// Share menu for the dashboard and public profiles: "Copy link" and "Save picture".
// The picture is nearly square, or a full phone screen for stories (served by publicProfileOg).
import { UI } from '../ui-utils.js';

const PUBLIC_ORIGIN = 'https://transitstats.fyi';
const PERIODS = ['all', 'year', 'month'];
export const PERIOD_CHOICES = [
    { id: 'all', label: 'All time' },
    { id: 'year', label: 'This year' },
    { id: 'month', label: 'This month' },
];
export const SHAPE_CHOICES = [
    { id: 'square', label: 'Square' },
    { id: 'tall', label: 'Tall' },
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

/** The picture URL for a public profile. period is all (default), year or month; shape is square (default) or tall. */
export function getProfilePictureUrl(origin, username, period = 'all', timeZone = browserTimeZone(), shape = 'square') {
    const params = new URLSearchParams({ user: String(username || '').trim().toLowerCase(), download: '1' });
    if (PERIODS.includes(period) && period !== 'all') {
        params.set('period', period);
        if (timeZone) params.set('tz', timeZone); // calendar year/month in the rider's own timezone
    }
    if (shape === 'tall') params.set('shape', 'tall');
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

/** Fetches one picture: { blob } when it worked, else { status } (0 for a network error). Never rejects. */
async function fetchPicture(pictureUrl, fetchImpl = fetch) {
    try {
        const response = await fetchImpl(pictureUrl);
        return response.ok ? { blob: await response.blob() } : { status: response.status };
    } catch {
        return { status: 0 };
    }
}

/** Phones share the picture file; everything else downloads it. */
export async function savePicture({
    pictureUrl, picture, filename, title, nav = navigator, doc = document,
    fetchImpl = fetch, notify = UI.showNotification, urlApi = URL,
    shareSheet = prefersShareSheet(),
}) {
    const dismiss = notify('Making your picture…', 'info', { sticky: true }); // it can take a few seconds
    const { blob, status } = await (picture || fetchPicture(pictureUrl, fetchImpl));
    dismiss?.();
    if (status === 404 && pictureUrl.includes('period=')) {
        notify('No trips in that period yet. Try All time.');
        return 'empty';
    }
    if (!blob) {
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

/** A row of chips where one is always picked. */
function createChipGroup(label, choices, selected, onPick) {
    const group = document.createElement('div');
    group.className = 'share-menu-chips';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    const chips = choices.map(choice => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'share-menu-chip';
        chip.textContent = choice.label;
        chip.setAttribute('aria-pressed', String(choice.id === selected));
        chip.addEventListener('click', () => {
            chips.forEach(c => c.setAttribute('aria-pressed', String(c === chip)));
            onPick(choice.id);
        });
        return chip;
    });
    group.append(...chips);
    return group;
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
    // The picture is started when the menu opens or a chip is picked, not on Save: it takes
    // seconds, and a phone only opens its share sheet soon after a tap.
    const pictures = new Map();
    const getPicture = () => {
        const pictureUrl = getProfilePictureUrl(origin, username, period, undefined, shape);
        if (!pictures.has(pictureUrl)) pictures.set(pictureUrl, { pictureUrl, picture: fetchPicture(pictureUrl) });
        return pictures.get(pictureUrl);
    };
    const run = {
        link: () => copyLink({ url, title }),
        picture: () => savePicture({
            ...getPicture(),
            filename: pictureFilename(username),
            title,
        }),
    };
    let period = initialPeriod;
    let shape = prefersShareSheet() ? 'tall' : 'square'; // phones mostly post to stories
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
        menu.append(
            createChipGroup('Picture period', PERIOD_CHOICES, period, (id) => { period = id; getPicture(); }),
            createChipGroup('Picture shape', SHAPE_CHOICES, shape, (id) => { shape = id; getPicture(); }),
        );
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
    if (pictureChoice) getPicture();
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
