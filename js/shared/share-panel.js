// Share panel for the dashboard, settings and public profiles: shows the rider's map picture,
// lets them pick its period and shape, then saves it or copies the profile link.
// The picture is made by the server (publicProfileOg).
import { UI } from '../ui-utils.js';

const PUBLIC_ORIGIN = 'https://transitstats.fyi';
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

/** The picture URL for a public profile. period: all (default), year or month. shape: square (default) or tall. */
export function getProfilePictureUrl(origin, username, { period = 'all', shape = 'square', timeZone = browserTimeZone() } = {}) {
    const params = new URLSearchParams({ user: String(username || '').trim().toLowerCase(), download: '1' });
    if (period === 'year' || period === 'month') {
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
    blob, filename, title, nav = navigator, doc = document, urlApi = URL, shareSheet = prefersShareSheet(),
}) {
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

/** As a data: URL, because the site's security policy doesn't allow blob: images. */
function toDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

/** Fetches one picture: { blob, src } when it worked, else { error } to show. Never rejects. */
export async function fetchPicture(pictureUrl, fetchImpl = fetch) {
    try {
        const response = await fetchImpl(pictureUrl);
        if (response.ok) {
            const blob = await response.blob();
            return { blob, src: await toDataUrl(blob) };
        }
        if (response.status === 404 && pictureUrl.includes('period=')) {
            return { error: 'No trips in that period yet.', empty: true };
        }
    } catch { /* offline, or the server didn't answer */ }
    return { error: 'Could not make the picture. Make sure your profile is public, then try again.' };
}

function createElement(tag, className, props = {}) {
    return Object.assign(document.createElement(tag), { className, ...props });
}

/** A labelled row of tiles where one is always picked, like the ones in Settings. */
function createChoice(label, choices, selected, onPick) {
    const group = createElement('div', 'share-panel-choice');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    const tiles = createElement('div', 'share-panel-tiles');
    const options = choices.map(({ id, label: text }) => {
        const option = createElement('button', 'settings-tile', { type: 'button', textContent: text });
        option.setAttribute('aria-pressed', String(id === selected));
        option.addEventListener('click', () => {
            options.forEach(o => o.setAttribute('aria-pressed', String(o === option)));
            onPick(id);
        });
        return option;
    });
    tiles.append(...options);
    group.append(createElement('div', 'settings-main-label', { textContent: label }), tiles);
    return group;
}

/** Opens the panel. Closes on the X, Escape or a tap outside it. */
export function openSharePanel({ username, url, title, origin = PUBLIC_ORIGIN, heading = 'Share your map' }) {
    if (!username) { void copyLink({ url, title }); return; } // no profile picture to show
    if (document.querySelector('.share-panel')) return;

    let period = 'all';
    let shape = prefersShareSheet() ? 'tall' : 'square'; // phones mostly post to stories
    let current = null;
    const pictures = new Map(); // each picture takes seconds to make, so it's only asked for once

    const panel = createElement('dialog', 'share-panel');
    panel.setAttribute('aria-label', heading);
    panel.tabIndex = -1;
    const close = () => { panel.close(); panel.remove(); };

    const header = createElement('div', 'share-panel-header');
    const closeButton = createElement('button', 'btn-close', { type: 'button', textContent: '✕' });
    closeButton.setAttribute('aria-label', 'Close');
    closeButton.addEventListener('click', close);
    header.append(createElement('h2', '', { textContent: heading }), closeButton);

    const frame = createElement('div', 'share-panel-frame');
    const image = createElement('img', 'share-panel-image', { alt: 'The map picture', hidden: true });
    const status = createElement('p', 'share-panel-status');
    status.setAttribute('role', 'status');
    frame.append(image, status);
    const stage = createElement('div', 'share-panel-stage');
    stage.append(frame);

    const saveButton = createElement('button', 'btn btn-primary', { type: 'button' });
    const copyButton = createElement('button', 'btn btn-link settings-text-action', { type: 'button', textContent: 'Copy link' });

    const show = async () => {
        const pictureUrl = getProfilePictureUrl(origin, username, { period, shape });
        if (!pictures.has(pictureUrl)) pictures.set(pictureUrl, fetchPicture(pictureUrl));
        const request = pictures.get(pictureUrl);
        current = null;
        frame.dataset.shape = shape;
        image.hidden = true;
        status.textContent = 'Making your picture…';
        saveButton.textContent = 'Save picture';
        saveButton.disabled = true;

        const picture = await request;
        if (request !== pictures.get(getProfilePictureUrl(origin, username, { period, shape }))) return; // another choice was made
        current = picture;
        status.textContent = picture.error || '';
        if (picture.blob) {
            image.src = picture.src;
            image.hidden = false;
        } else if (!picture.empty) {
            pictures.delete(pictureUrl);
            saveButton.textContent = 'Try again';
        }
        saveButton.disabled = Boolean(picture.empty);
    };

    saveButton.addEventListener('click', () => {
        if (current?.blob) void savePicture({ blob: current.blob, filename: pictureFilename(username), title });
        else void show();
    });
    copyButton.addEventListener('click', async () => {
        // Said on the button: page messages sit behind the open panel.
        const result = await copyLink({ url, title, notify: () => {} });
        if (result !== 'copied') return;
        copyButton.textContent = 'Link copied';
        setTimeout(() => { copyButton.textContent = 'Copy link'; }, 2000);
    });

    // The link is the same whatever picture is picked, so it sits apart from the choices.
    const linkText = createElement('div', 'share-panel-link-text');
    linkText.append(
        createElement('div', 'settings-main-label', { textContent: 'Profile link' }),
        createElement('div', 'settings-sub-label share-panel-url', { textContent: url.replace(/^https?:\/\//, '').replace(/[?#].*$/, '') }),
    );
    const linkRow = createElement('div', 'share-panel-link');
    linkRow.append(linkText, copyButton);
    const options = createElement('div', 'share-panel-options');
    options.append(
        createChoice('Period', PERIOD_CHOICES, period, (id) => { period = id; void show(); }),
        createChoice('Shape', SHAPE_CHOICES, shape, (id) => { shape = id; void show(); }),
        saveButton,
        linkRow,
    );
    const body = createElement('div', 'share-panel-body');
    body.append(stage, options);
    panel.append(header, body);
    panel.addEventListener('click', event => { if (event.target === panel) close(); });
    panel.addEventListener('close', () => panel.remove()); // Escape
    document.body.append(panel);
    panel.showModal();
    panel.focus(); // not the X, which the browser would pick
    void show();
}
