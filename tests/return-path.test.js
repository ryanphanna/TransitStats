import { describe, expect, it } from 'vitest';
import { ActionCodeURL } from 'firebase/auth';
import { loginUrlFor, safeEmailLinkPath, safeReturnPath } from '../js/shared/return-path.js';

describe('return path after sign-in', () => {
    it('builds a login url that remembers the page', () => {
        expect(loginUrlFor('/recap')).toBe('/?next=%2Frecap');
    });
    it('returns to the remembered page', () => {
        expect(safeReturnPath('?next=%2Frecap')).toBe('/recap');
    });
    it('falls back to the dashboard when missing or unsafe', () => {
        expect(safeReturnPath('')).toBe('/dashboard');
        expect(safeReturnPath('?next=https://evil.com')).toBe('/dashboard');
        expect(safeReturnPath('?next=//evil.com')).toBe('/dashboard');
        expect(safeReturnPath('?next=%2F%5Cevil.com')).toBe('/dashboard');
    });
});

describe('safeEmailLinkPath', () => {
    it('keeps the sign-in card and import page, and nothing else', () => {
        expect(safeEmailLinkPath(loginUrlFor('/pass'))).toBe('/?next=%2Fpass');
        expect(safeEmailLinkPath('/import')).toBe('/import');
        for (const bad of ['//evil.com', 'https://evil.com/import', '/import.evil.com', '/?next=//evil.com', '/dashboard', null]) {
            expect(safeEmailLinkPath(bad)).toBe('/?next=%2Fdashboard');
        }
    });

    // The link our email carries (functions/test_sign_in_email.js, DIRECT_LINK), read by the real Firebase SDK.
    it('Firebase accepts a sign-in link that goes straight to our own site', () => {
        const link = 'https://transitstats.fyi/?next=%2Fpass&mode=signIn&oobCode=CODE-1&apiKey=KEY';
        expect(ActionCodeURL.parseLink(link)).toMatchObject({ operation: 'EMAIL_SIGNIN', code: 'CODE-1', apiKey: 'KEY' });
        expect(safeReturnPath(new URL(link).search)).toBe('/pass');
    });
});
