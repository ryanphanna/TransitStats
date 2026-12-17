// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    copyLink, fetchPicture, getProfilePictureUrl, openSharePanel, pictureFilename, savePicture,
} from '../js/shared/share-panel.js';

const okFetch = () => vi.fn(async () => new Response('x'));
const button = text => [...document.querySelectorAll('.share-panel button')].find(b => b.textContent === text);
const pressed = () => [...document.querySelectorAll('.share-panel [aria-pressed="true"]')].map(b => b.textContent);
const ready = () => vi.waitFor(() => expect(document.querySelector('.share-panel-image').hidden).toBe(false));
const me = { username: 'sam', url: 'https://x/user/sam', title: 't' };

beforeEach(() => {
    // jsdom has no modal dialogs.
    HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    HTMLDialogElement.prototype.close = function close() { this.open = false; };
});
afterEach(() => {
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('share helpers', () => {
    it('builds the picture URL; all time and square send nothing extra', () => {
        expect(getProfilePictureUrl('https://transitstats.fyi', 'Sam')).toBe('https://transitstats.fyi/public-profile-og-v14?user=sam&download=1');
        expect(getProfilePictureUrl('https://x', 'sam', { period: 'year', timeZone: 'America/Toronto' })).toContain('period=year&tz=America%2FToronto');
        expect(getProfilePictureUrl('https://x', 'sam', { period: 'bogus' })).not.toContain('period');
        expect(getProfilePictureUrl('https://x', 'sam', { shape: 'tall' })).toContain('shape=tall');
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

    it('Save picture shares the file on a phone; on a computer it downloads, even where sharing exists', async () => {
        const share = vi.fn().mockResolvedValue();
        const nav = { canShare: () => true, share };
        const blob = new Blob(['x']);
        expect(await savePicture({ blob, filename: 'a.jpg', nav, shareSheet: true })).toBe('shared');
        expect(share.mock.calls[0][0].files[0].name).toBe('a.jpg');

        const urlApi = { createObjectURL: () => 'blob:1', revokeObjectURL: vi.fn() };
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
        expect(await savePicture({ blob, filename: 'a.jpg', nav, urlApi, shareSheet: false })).toBe('downloaded');
        expect(click).toHaveBeenCalled();
        expect(share).toHaveBeenCalledTimes(1);
    });

    it('explains an empty period and a failure', async () => {
        const status = code => async () => ({ ok: false, status: code });
        expect(await fetchPicture('https://x/p?period=month', status(404))).toMatchObject({ empty: true });
        expect((await fetchPicture('https://x/p', status(403))).error).toMatch(/Could not make/);
        expect((await fetchPicture('https://x/p', async () => { throw new TypeError('offline'); })).error).toMatch(/Could not make/);
    });
});

describe('share panel', () => {
    it('shows the picture, and Save works only once it is there', async () => {
        vi.stubGlobal('fetch', okFetch());
        openSharePanel(me);
        expect(pressed()).toEqual(['All time', 'Square']);
        expect(button('Save picture').disabled).toBe(true);
        expect(document.querySelector('.share-panel-status').textContent).toMatch(/Making your picture/);
        await ready();
        expect(button('Save picture').disabled).toBe(false);
        expect(document.querySelector('.share-panel-image').src).toMatch(/^data:/);
    });

    it('a phone starts on Tall; each picture is asked for once', async () => {
        const fetchImpl = okFetch();
        vi.stubGlobal('fetch', fetchImpl);
        vi.stubGlobal('matchMedia', () => ({ matches: true }));
        openSharePanel(me);
        expect(pressed()).toEqual(['All time', 'Tall']);
        button('This year').click();
        button('Square').click();
        button('Tall').click();
        await ready();
        expect(fetchImpl.mock.calls.map(([url]) => [url.includes('period=year'), url.includes('shape=tall')]))
            .toEqual([[false, true], [true, true], [true, false]]);
    });

    it('a slow earlier picture never replaces the one picked after it', async () => {
        const finish = {};
        vi.stubGlobal('fetch', vi.fn(url => new Promise((resolve) => { finish[url.includes('tall') ? 'tall' : 'square'] = resolve; })));
        openSharePanel(me);
        button('Tall').click();
        finish.tall(new Response('tall'));
        await ready();
        const { src } = document.querySelector('.share-panel-image');
        finish.square(new Response('square'));
        await new Promise((resolve) => { setTimeout(resolve, 30); });
        expect(document.querySelector('.share-panel-image').src).toBe(src);
    });

    it('a failed picture can be tried again', async () => {
        const fetchImpl = vi.fn().mockResolvedValueOnce({ ok: false, status: 500 }).mockResolvedValue(new Response('x'));
        vi.stubGlobal('fetch', fetchImpl);
        openSharePanel(me);
        await vi.waitFor(() => expect(button('Try again')).toBeTruthy());
        button('Try again').click();
        await ready();
        expect(button('Save picture').disabled).toBe(false);
    });

    it('opens once, and closes on a tap outside', () => {
        vi.stubGlobal('fetch', okFetch());
        openSharePanel(me);
        openSharePanel(me);
        expect(document.querySelectorAll('.share-panel')).toHaveLength(1);
        document.querySelector('.share-panel').click();
        expect(document.querySelector('.share-panel')).toBeNull();
    });
});
