// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../js/firebase.js', () => ({ auth: {}, db: {}, authPersistenceReady: Promise.resolve() }));

import { signedOutScreen } from '../js/pass/sign-in.js';

const $ = id => document.getElementById(id);
const submit = async () => { $('passSignIn').dispatchEvent(new Event('submit', { cancelable: true })); await new Promise(resolve => setTimeout(resolve, 0)); };

describe('signing in on the Annual Pass', () => {
    let service, onSignedIn;
    beforeEach(() => {
        localStorage.clear();
        document.body.innerHTML = new DOMParser().parseFromString(readFileSync('pass.html', 'utf8'), 'text/html').getElementById('passLanding').outerHTML;
        service = { send: vi.fn(async () => ({})), verify: vi.fn(async () => {}) };
        onSignedIn = vi.fn();
        signedOutScreen({ onSignedIn, service });
        $('landingSignIn').click();
    });

    it('texts a code, then goes on to the Pass once the code checks out', async () => {
        $('passPhone').value = '416 555 0123';
        await submit();
        expect(service.send).toHaveBeenCalledWith('+14165550123');
        expect($('passCode').hidden).toBe(false);
        expect($('passResend').disabled).toBe(true);   // one code a minute
        $('passCode').value = '123456';
        await submit();
        expect(service.verify).toHaveBeenCalledWith('+14165550123', '123456');
        expect(onSignedIn).toHaveBeenCalledTimes(1);
        expect($('passLanding').hidden).toBe(true);
    });

    it('sends nothing for a number that is too short', async () => {
        $('passPhone').value = '555';
        await submit();
        expect(service.send).not.toHaveBeenCalled();
        expect($('passNote').hidden).toBe(false);
    });

    it('keeps the form up and says why when a code is wrong', async () => {
        service.verify.mockRejectedValue(new Error('That code could not be verified.'));
        $('passPhone').value = '4165550123';
        await submit();
        $('passCode').value = '000000';
        await submit();
        expect($('passNote').textContent).toBe('That code could not be verified.');
        expect(onSignedIn).not.toHaveBeenCalled();
        expect($('passGo').disabled).toBe(false);
    });

    it('lets the rider go back and fix the number', async () => {
        $('passPhone').value = '4165550123';
        await submit();
        $('passChange').click();
        expect($('passPhone').hidden).toBe(false);
        expect($('passPhone').value).toBe('4165550123');
    });
});
