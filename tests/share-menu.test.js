// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
    copyLink, getProfilePictureUrl, getShareChoices, openShareMenu, pictureFilename, savePicture,
} from '../js/shared/share-menu.js';

describe('share menu logic', () => {
    it('offers Copy link always and Save picture only with a username', () => {
        expect(getShareChoices({ username: 'sam' }).map(c => c.id)).toEqual(['link', 'picture']);
        expect(getShareChoices({ username: '' }).map(c => c.id)).toEqual(['link']);
    });

    it('builds the picture URL; all time sends no period', () => {
        expect(getProfilePictureUrl('https://transitstats.fyi', 'Sam')).toBe('https://transitstats.fyi/public-profile-og-v12?user=sam&download=1');
        expect(getProfilePictureUrl('https://x', 'sam', 'year', 'America/Toronto')).toContain('period=year&tz=America%2FToronto');
        expect(getProfilePictureUrl('https://x', 'sam', 'bogus')).not.toContain('period');
        expect(pictureFilename('Sa m!')).toBe('transitstats-sam.png');
    });

    it('Copy link uses navigator.share, else the clipboard', async () => {
        const share = vi.fn().mockResolvedValue();
        expect(await copyLink({ url: 'u', title: 't', nav: { share } })).toBe('shared');
        const writeText = vi.fn().mockResolvedValue();
        const notify = vi.fn();
        expect(await copyLink({ url: 'u', title: 't', nav: { clipboard: { writeText } }, notify })).toBe('copied');
        expect(writeText).toHaveBeenCalledWith('u');
        expect(notify).toHaveBeenCalledWith('Link copied.', 'success');
    });

    const okFetch = async () => ({ ok: true, status: 200, blob: async () => new Blob(['x'], { type: 'image/png' }) });

    it('Save picture shares the file where the phone can, else downloads', async () => {
        const share = vi.fn().mockResolvedValue();
        const shared = await savePicture({ pictureUrl: 'https://x/p', filename: 'a.png', nav: { canShare: () => true, share }, fetchImpl: okFetch });
        expect(shared).toBe('shared');
        expect(share.mock.calls[0][0].files[0].name).toBe('a.png');

        const urlApi = { createObjectURL: () => 'blob:1', revokeObjectURL: vi.fn() };
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        const done = await savePicture({ pictureUrl: 'https://x/p', filename: 'a.png', nav: {}, fetchImpl: okFetch, urlApi });
        expect(done).toBe('downloaded');
        expect(click).toHaveBeenCalled();
    });

    it('says so instead of saving an empty picture', async () => {
        const notify = vi.fn();
        const result = await savePicture({
            pictureUrl: 'https://x/p?period=month', filename: 'a.png', nav: {}, notify,
            fetchImpl: async () => ({ ok: false, status: 404 }),
        });
        expect(result).toBe('empty');
        expect(notify.mock.calls[0][0]).toMatch(/No trips in that period/);
        const failed = await savePicture({ pictureUrl: 'https://x/p', filename: 'a.png', nav: {}, notify, fetchImpl: async () => ({ ok: false, status: 403 }) });
        expect(failed).toBe('failed');
    });

    it('the menu shows period chips, All time selected, and closes on Escape', () => {
        const anchor = document.createElement('button');
        document.body.append(anchor);
        openShareMenu(anchor, { username: 'sam', url: 'u', title: 't' });
        const chips = [...document.querySelectorAll('.share-menu-chip')];
        expect(chips.map(c => c.textContent)).toEqual(['All time', 'This year', 'This month']);
        expect(chips[0].getAttribute('aria-pressed')).toBe('true');
        chips[1].click();
        expect(chips[1].getAttribute('aria-pressed')).toBe('true');
        expect(chips[0].getAttribute('aria-pressed')).toBe('false');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(document.querySelector('.share-menu')).toBeNull();
    });
});
