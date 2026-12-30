// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { track } from '../js/shared/track.js';

const signedIn = vi.hoisted(() => ({ value: new Promise(() => {}) }));
vi.mock('../js/shared/error-report.js', () => ({}));
vi.mock('../js/shared/icons.js', () => ({ refreshIcons: vi.fn() }));
vi.mock('../js/shared/auth-guard.js', () => ({ requireAuth: () => signedIn.value }));
vi.mock('../js/profile/profile.js', () => ({ Profile: {} }));
vi.mock('../js/firebase.js', () => ({ auth: {}, db: {}, authPersistenceReady: Promise.resolve() }));

afterEach(() => { delete window.gtag; });

describe('track', () => {
    it('sends a bare name, or a name with the one listed word', () => {
        window.gtag = vi.fn();
        track('import_done');
        track('login_done', { method: 'phone' });
        expect(window.gtag.mock.calls).toEqual([['event', 'import_done'], ['event', 'login_done', { method: 'phone' }]]);
    });

    it('does nothing without gtag (internal sessions), and never throws', () => {
        expect(() => track('import_done')).not.toThrow();
        window.gtag = () => { throw new Error('blocked'); };
        expect(() => track('import_done')).not.toThrow();
    });
});

describe('the welcome page', () => {
    it('counts welcome_done once, when a card is picked and not before', async () => {
        window.gtag = vi.fn();
        document.body.innerHTML = /<main[\s\S]*<\/main>/.exec(readFileSync('welcome.html', 'utf8'))[0];
        await import('../js/pages/welcome.js');
        expect(window.gtag).not.toHaveBeenCalled();
        const cards = document.querySelectorAll('.welcome-card');
        document.addEventListener('click', event => event.preventDefault()); // jsdom can't follow links
        cards[2].click();
        cards[0].click();
        expect(window.gtag.mock.calls).toEqual([['event', 'welcome_done']]);
    });
});
