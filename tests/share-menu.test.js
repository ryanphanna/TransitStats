// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    copyLink, getProfilePictureUrl, getShareChoices, openShareMenu, menuPosition, pictureFilename, savePicture,
} from '../js/shared/share-menu.js';

describe('share menu logic', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('offers Copy link always and Save picture only with a username', () => {
        expect(getShareChoices({ username: 'sam' }).map(c => c.id)).toEqual(['link', 'picture']);
        expect(getShareChoices({ username: '' }).map(c => c.id)).toEqual(['link']);
    });

    it('builds the picture URL; all time sends no period', () => {
        expect(getProfilePictureUrl('https://transitstats.fyi', 'Sam')).toBe('https://transitstats.fyi/public-profile-og-v14?user=sam&download=1');
        expect(getProfilePictureUrl('https://x', 'sam', 'year', 'America/Toronto')).toContain('period=year&tz=America%2FToronto');
        expect(getProfilePictureUrl('https://x', 'sam', 'bogus')).not.toContain('period');
        expect(getProfilePictureUrl('https://x', 'sam', 'all', '', 'tall')).toContain('shape=tall');
        expect(pictureFilename('Sa m!')).toBe('transitstats-sam.jpg');
    });

    it('Copy link shares on a phone; on a computer it copies, even where sharing exists', async () => {
        const share = vi.fn().mockResolvedValue();
        expect(await copyLink({ url: 'u', title: 't', nav: { share }, shareSheet: true })).toBe('shared');
        const writeText = vi.fn().mockResolvedValue();
        const notify = vi.fn();
        expect(await copyLink({ url: 'u', title: 't', nav: { share, clipboard: { writeText } }, notify, shareSheet: false })).toBe('copied');
        expect(writeText).toHaveBeenCalledWith('u');
        expect(share).toHaveBeenCalledTimes(1);
        expect(notify).toHaveBeenCalledWith('Link copied.', 'success');
    });

    const okFetch = async () => ({ ok: true, status: 200, blob: async () => new Blob(['x'], { type: 'image/png' }) });

    it('Save picture shares the file on a phone; on a computer it downloads, even where sharing exists', async () => {
        const share = vi.fn().mockResolvedValue();
        const shared = await savePicture({ pictureUrl: 'https://x/p', filename: 'a.png', nav: { canShare: () => true, share }, fetchImpl: okFetch, shareSheet: true });
        expect(shared).toBe('shared');
        expect(share.mock.calls[0][0].files[0].name).toBe('a.png');

        const urlApi = { createObjectURL: () => 'blob:1', revokeObjectURL: vi.fn() };
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        const done = await savePicture({ pictureUrl: 'https://x/p', filename: 'a.png', nav: { canShare: () => true, share }, fetchImpl: okFetch, urlApi, shareSheet: false });
        expect(done).toBe('downloaded');
        expect(click).toHaveBeenCalled();
        expect(share).toHaveBeenCalledTimes(1);
    });

    it('starts each picture before Save is tapped, once per period', async () => {
        const fetchImpl = vi.fn(async () => new Response('x'));
        vi.stubGlobal('fetch', fetchImpl);
        vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:1', revokeObjectURL: () => {} }));
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        const anchor = document.createElement('button');
        document.body.append(anchor);
        openShareMenu(anchor, { username: 'sam', url: 'u', title: 't' });
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        document.querySelectorAll('.share-menu-chip')[1].click();
        expect(fetchImpl).toHaveBeenCalledTimes(2);
        expect(fetchImpl.mock.calls[1][0]).toContain('period=year');
        [...document.querySelectorAll('.share-menu-item')].at(-1).click();
        await vi.waitFor(() => expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled());
        expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('a phone starts on Tall, and the shape and period are kept together', () => {
        const fetchImpl = vi.fn(async () => new Response('x'));
        vi.stubGlobal('fetch', fetchImpl);
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        const anchor = document.createElement('button');
        document.body.append(anchor);
        openShareMenu(anchor, { username: 'sam', url: 'u', title: 't' });
        const [, year, , square, tall] = document.querySelectorAll('.share-menu-chip');
        expect(tall.getAttribute('aria-pressed')).toBe('true');
        expect(fetchImpl.mock.calls[0][0]).toContain('shape=tall');
        year.click();
        expect(fetchImpl.mock.calls[1][0]).toMatch(/period=year.*shape=tall/);
        square.click();
        expect(fetchImpl.mock.calls[2][0]).not.toContain('shape');
        tall.click(); // already made
        expect(fetchImpl).toHaveBeenCalledTimes(3);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    it('keeps the message up until the picture is ready', async () => {
        const dismiss = vi.fn();
        const notify = vi.fn(() => dismiss);
        let finish;
        const picture = new Promise((resolve) => { finish = resolve; });
        const saving = savePicture({ pictureUrl: 'https://x/p', picture, filename: 'a.jpg', nav: {}, notify, urlApi: { createObjectURL: () => 'blob:1', revokeObjectURL: () => {} } });
        await Promise.resolve();
        expect(notify).toHaveBeenCalledWith('Making your picture…', 'info', { sticky: true });
        expect(dismiss).not.toHaveBeenCalled();
        finish({ blob: new Blob(['x']) });
        await saving;
        expect(dismiss).toHaveBeenCalled();
    });

    it('says so instead of saving an empty picture', async () => {
        const notify = vi.fn();
        const result = await savePicture({
            pictureUrl: 'https://x/p?period=month', filename: 'a.png', nav: {}, notify,
            fetchImpl: async () => ({ ok: false, status: 404 }),
        });
        expect(result).toBe('empty');
        expect(notify.mock.calls[0][0]).toMatch(/Making your picture/);
        expect(notify.mock.calls[1][0]).toMatch(/No trips in that period/);
        const failed = await savePicture({ pictureUrl: 'https://x/p', filename: 'a.png', nav: {}, notify, fetchImpl: async () => ({ ok: false, status: 403 }) });
        expect(failed).toBe('failed');
    });

    it('keeps the menu inside the window', () => {
        const menu = { width: 270, height: 146 };
        const viewport = { width: 1440, height: 722 };
        // Header button, top right: under it, right edges lined up.
        expect(menuPosition({ anchor: { top: 28, bottom: 54, right: 1275 }, menu, viewport })).toEqual({ left: 1005, top: 62 });
        // Card button, bottom left: above it, not off the left edge.
        expect(menuPosition({ anchor: { top: 580, bottom: 602, right: 170 }, menu, viewport })).toEqual({ left: 8, top: 426 });
    });

    it('the menu shows period chips, All time selected, and closes on Escape', () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('x')));
        const anchor = document.createElement('button');
        document.body.append(anchor);
        openShareMenu(anchor, { username: 'sam', url: 'u', title: 't' });
        const chips = [...document.querySelectorAll('.share-menu-chip')];
        expect(chips.map(c => c.textContent)).toEqual(['All time', 'This year', 'This month', 'Square', 'Tall']);
        expect(chips[0].getAttribute('aria-pressed')).toBe('true');
        chips[1].click();
        expect(chips[1].getAttribute('aria-pressed')).toBe('true');
        expect(chips[0].getAttribute('aria-pressed')).toBe('false');
        expect(chips[3].getAttribute('aria-pressed')).toBe('true'); // a computer starts on Square
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(document.querySelector('.share-menu')).toBeNull();
    });
});
