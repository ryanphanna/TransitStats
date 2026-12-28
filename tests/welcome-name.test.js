import { beforeEach, describe, expect, it, vi } from 'vitest';

const docs = {};
let failWrites = false;
let hangWrites = false;
const set = vi.fn(async (path, data, options) => {
    if (hangWrites) return new Promise(() => {});
    if (failWrites) throw new Error('unavailable');
    docs[path] = options?.merge ? { ...docs[path], ...data } : data;
});

vi.mock('../js/firebase.js', () => ({
    auth: { currentUser: null },
    serverTimestamp: () => 'TS',
    db: {
        collection: name => ({
            doc: id => ({
                get: async () => ({ exists: () => `${name}/${id}` in docs, data: () => docs[`${name}/${id}`] }),
                set: (data, options) => set(`${name}/${id}`, data, options),
            }),
        }),
    },
}));
vi.mock('../js/settings/sync.js', () => ({ syncSettingsUI: vi.fn() }));

import { Profile } from '../js/profile/profile.js';
import { initWelcomeName, SAVE_WAIT_MS } from '../js/profile/welcome-name.js';

const user = { uid: 'u1', email: 'a@example.com' };
const $ = id => document.getElementById(id);
const stored = () => docs['profiles/u1'];
const settle = () => new Promise(resolve => { setTimeout(resolve, 0); });
let navigate;

async function open() {
    document.body.innerHTML = `
        <input id="welcome-name" disabled><p id="welcome-name-problem"></p>
        <a class="welcome-card" href="/import">Import</a>`;
    navigate = vi.fn();
    initWelcomeName({
        input: $('welcome-name'),
        problem: $('welcome-name-problem'),
        cards: [...document.querySelectorAll('.welcome-card')],
        signedIn: Promise.resolve(user),
        profile: Profile,
        navigate,
    });
    await settle();
}

function type(value, { commit = true } = {}) {
    $('welcome-name').value = value;
    $('welcome-name').dispatchEvent(new Event('input'));
    if (commit) $('welcome-name').dispatchEvent(new Event('change'));
}

// True when the page's own handler left the link to the browser.
function clickCard(init = {}) {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
    let handled;
    document.body.addEventListener('click', e => { handled = e.defaultPrevented; e.preventDefault(); }, { once: true });
    document.querySelector('.welcome-card').dispatchEvent(event);
    return !handled;
}

beforeEach(() => {
    Object.keys(docs).forEach(key => delete docs[key]);
    set.mockClear();
    failWrites = false;
    hangWrites = false;
    localStorage.clear();
    Profile.data = null;
    Profile.phone = null;
});

describe('the welcome page first name', () => {
    it('creates a brand-new account with every default and the name', async () => {
        await open();
        expect($('welcome-name').value).toBe(''); // "Traveler" isn't shown as a name
        type('  Sam  ');
        await settle();
        expect(stored()).toEqual({
            userId: 'u1', displayName: 'Sam', defaultAgency: null, defaultAgencyMode: 'automatic', primaryAgency: null,
            isPremium: false, isAdmin: false, isPublic: false, createdAt: 'TS', updatedAt: 'TS',
        });
        Profile.data = null;
        await Profile.load(user); // the dashboard, later
        expect(stored().displayName).toBe('Sam');
    });

    it('turns a rude name away with the Settings message, and leaves the cards alone', async () => {
        await open();
        type('shit');
        await settle();
        expect($('welcome-name-problem').textContent).toBe('Pick a different name');
        expect($('welcome-name').getAttribute('aria-invalid')).toBe('true');
        expect(stored().displayName).toBe('Traveler');
        expect(clickCard()).toBe(true);
        expect(localStorage.getItem('ts.first-name')).toBeNull();
    });

    it('says nothing and saves nothing when blank', async () => {
        await open();
        set.mockClear();
        type('   ');
        expect(clickCard()).toBe(true);
        await settle();
        expect($('welcome-name-problem').textContent).toBe('');
        expect(set).not.toHaveBeenCalled();
    });

    it('saves before leaving by a card, even without leaving the box first', async () => {
        await open();
        type('Sam', { commit: false });
        expect(clickCard()).toBe(false);
        await settle();
        expect(stored().displayName).toBe('Sam');
        expect(navigate).toHaveBeenCalledWith(`${window.location.origin}/import`);
    });

    it('leaves a new-tab click to the browser', async () => {
        await open();
        type('Sam', { commit: false });
        expect(clickCard({ metaKey: true })).toBe(true);
    });

    it('lets a card through when the save never finishes, and keeps the name for the next page', async () => {
        await open();
        hangWrites = true;
        vi.useFakeTimers();
        type('Sam', { commit: false });
        clickCard();
        await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS);
        vi.useRealTimers();
        expect(navigate).toHaveBeenCalled();
        hangWrites = false;
        Profile.data = null;
        await Profile.load(user);
        expect(stored().displayName).toBe('Sam');
        expect(localStorage.getItem('ts.first-name')).toBeNull();
    });

    it('keeps a correction that was still saving when a card was clicked', async () => {
        await open();
        type('Sma');
        await settle();
        expect(stored().displayName).toBe('Sma');
        hangWrites = true;
        vi.useFakeTimers();
        type('Sam', { commit: false });
        clickCard();
        await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS);
        vi.useRealTimers();
        hangWrites = false;
        Profile.data = null;
        await Profile.load(user);
        await settle();
        expect(stored().displayName).toBe('Sam');
    });

    it('lets a card through after a failed save, and saves it on the next page', async () => {
        await open();
        failWrites = true;
        type('Sam', { commit: false });
        clickCard();
        await settle();
        expect(navigate).toHaveBeenCalled();
        failWrites = false;
        Profile.data = null;
        await Profile.load(user);
        expect(stored().displayName).toBe('Sam');
    });

    it('puts the name into a profile that is only created on the next page', async () => {
        localStorage.setItem('ts.first-name', JSON.stringify({ uid: 'u1', name: 'Sam' }));
        await Profile.load(user);
        expect(stored()).toMatchObject({ displayName: 'Sam', isAdmin: false, isPremium: false, isPublic: false });
    });

    it('never gives one account another account’s stashed name', async () => {
        localStorage.setItem('ts.first-name', JSON.stringify({ uid: 'someone-else', name: 'Sam' }));
        await Profile.load(user);
        expect(stored().displayName).toBe('Traveler');
    });

    it('prefills a name they already have, and writes nothing for it', async () => {
        docs['profiles/u1'] = { displayName: 'Alex' };
        await open();
        expect($('welcome-name').value).toBe('Alex');
        expect(clickCard()).toBe(true);
        expect(set).not.toHaveBeenCalled();
    });
});
