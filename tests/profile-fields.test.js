import { describe, expect, it } from 'vitest';
import {
    displayAgencyName,
    formatPhoneNumber,
    getConfiguredAgency,
    getMapStopMode,
    isEmojiUsername,
    isOwnProfilePage,
} from '../js/profile/fields.js';
import { setMapStopToggle } from '../js/settings/preferences.js';

describe('profile field helpers', () => {
    it('formats North American phone numbers for account settings', () => {
        expect(formatPhoneNumber('+15195550143')).toBe('(519) 555-0143');
        expect(formatPhoneNumber('')).toBe('Not linked');
    });

    it('lets the automatic primary agency win over an old saved choice', () => {
        expect(getConfiguredAgency({ defaultAgencyMode: 'automatic', primaryAgency: 'TTC' })).toBe('TTC');
        expect(getConfiguredAgency({ defaultAgencyMode: 'manual', defaultAgency: 'GO', primaryAgency: 'TTC' })).toBe('TTC');
        expect(getConfiguredAgency({ defaultAgencyMode: 'manual', defaultAgency: 'GO' })).toBe('GO');
        expect(getConfiguredAgency({ defaultAgencyMode: 'automatic' })).toBeNull();
    });

    it('normalizes map-stop mode to the two supported values', () => {
        expect(getMapStopMode({ mapStopMode: 'exiting' }, 'boarding')).toBe('exiting');
        expect(getMapStopMode({}, 'exiting')).toBe('exiting');
        expect(getMapStopMode({}, 'invalid')).toBe('boarding');
    });

    it('shows the saved map-stop mode on the Boarding | Exiting toggle', () => {
        document.body.innerHTML = `<div id="t"><button data-map-stop-mode="boarding" class="active" aria-pressed="true"></button><button data-map-stop-mode="exiting" aria-pressed="false"></button></div>`;
        const group = document.getElementById('t');
        setMapStopToggle(group, 'exiting');
        const [boarding, exiting] = group.querySelectorAll('button');
        expect(exiting.classList.contains('active')).toBe(true);
        expect(exiting.getAttribute('aria-pressed')).toBe('true');
        expect(boarding.classList.contains('active')).toBe(false);
        expect(boarding.getAttribute('aria-pressed')).toBe('false');
    });

    it('keeps agency labels and emoji usernames deterministic', () => {
        expect(displayAgencyName('TTC')).toBe('Toronto Transit Commission');
        expect(isEmojiUsername('subway-subway-subway')).toBe(true);
        expect(isEmojiUsername('my-profile')).toBe(false);
    });
});

describe('saved map stop choice', () => {
    it('wins over the browser\'s remembered one, both ways', () => {
        expect(getMapStopMode({ mapStopMode: 'boarding' }, 'exiting')).toBe('boarding');
        expect(getMapStopMode({ mapStopMode: 'exiting' }, 'boarding')).toBe('exiting');
    });

    it('leaves the browser\'s copy in charge when nothing valid is saved', () => {
        expect(getMapStopMode({}, 'exiting')).toBe('exiting');
        expect(getMapStopMode({ mapStopMode: 'sideways' }, 'exiting')).toBe('exiting');
        expect(getMapStopMode({}, null)).toBe('boarding');
    });
});

describe('isOwnProfilePage', () => {
    const profile = {
        username: 'my-name',
        emojiUsername: 'bus_taco_panda',
        usernameAliases: ['old-name'],
    };
    const registry = {
        'my-name': { uid: 'me' },
        'bus_taco_panda': { uid: 'me' },
        'old-name': { uid: 'me' },
    };
    const read = async name => registry[name] || null;

    it('knows the current, emoji and older names, with - or _', async () => {
        for (const name of ['My-Name', 'bus_taco_panda', 'bus-taco-panda', 'old-name']) {
            expect(await isOwnProfilePage(profile, 'me', name, read)).toBe(true);
        }
    });

    it('never claims a page the registry gives to someone else', async () => {
        const claims = { username: 'their-name', usernameAliases: ['unclaimed', 'gone', 'a-b'] };
        const others = {
            'their-name': { uid: 'them' },
            gone: { uid: 'me', released: true },
            'a-b': { uid: 'them' },
            a_b: { uid: 'me' },
        };
        for (const name of ['their-name', 'unclaimed', 'gone', 'a-b', 'not-in-profile']) {
            expect(await isOwnProfilePage(claims, 'me', name, async n => others[n] || null)).toBe(false);
        }
        expect(await isOwnProfilePage(null, 'me', 'my-name', read)).toBe(false);
        expect(await isOwnProfilePage(profile, undefined, 'my-name', read)).toBe(false);
    });
});
