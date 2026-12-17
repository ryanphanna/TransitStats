// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fire = vi.hoisted(() => ({ auth: { currentUser: null } }));
const Auth = vi.hoisted(() => ({ checkWhitelist: vi.fn(), restoreSharedSession: vi.fn() }));
vi.mock('../js/firebase.js', () => fire);
vi.mock('../js/auth.js', () => ({ Auth }));

import { clearAccount, currentUser, isAdmin, loadAccount, setAccount } from '../js/shared/session.js';

const ryan = { uid: 'ryan', email: 'r@x.ca' };

describe('session', () => {
    beforeEach(() => {
        clearAccount();
        fire.auth.currentUser = null;
        Auth.checkWhitelist.mockReset().mockResolvedValue({ allowed: true, isAdmin: true, pilot: null });
        Auth.restoreSharedSession.mockReset().mockResolvedValue(null);
    });

    it('is nobody, and never an admin, until the account has been checked', () => {
        expect(currentUser()).toBeNull();
        fire.auth.currentUser = ryan;
        expect(currentUser()).toBe(ryan);
        expect(isAdmin()).toBe(false);
        setAccount({ user: ryan, isAdmin: true });
        expect(isAdmin()).toBe(true);
    });

    it('checks the account once, and signs back in from the shared session first when needed', async () => {
        Auth.restoreSharedSession.mockResolvedValue(ryan);
        expect(await loadAccount()).toEqual({ user: ryan, isAdmin: true, pilot: null });
        await loadAccount();
        expect(Auth.checkWhitelist).toHaveBeenCalledTimes(1);
        expect(isAdmin()).toBe(true);
    });

    it('never carries admin rights over to another user', () => {
        setAccount({ user: ryan, isAdmin: true });
        fire.auth.currentUser = { uid: 'sam' };
        expect(isAdmin()).toBe(false);
        expect(currentUser().uid).toBe('sam');
    });

    it('asks again when the check could not be made', async () => {
        fire.auth.currentUser = ryan;
        Auth.checkWhitelist.mockResolvedValueOnce({ allowed: false, retryable: true });
        expect((await loadAccount()).isAdmin).toBe(false);
        expect((await loadAccount()).isAdmin).toBe(true);
    });

    it('is null when nobody is signed in', async () => {
        expect(await loadAccount()).toBeNull();
        expect(Auth.checkWhitelist).not.toHaveBeenCalled();
    });
});
