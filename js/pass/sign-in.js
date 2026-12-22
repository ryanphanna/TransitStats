// Signing in on the Pass itself, by phone, over the ride. The same steps, bot check and waiting time as the
// homepage's panel (js/pages/login.js); email and invite codes stay there, one tap away.
import { Auth } from '../auth.js';
import { normalizePhone } from '../profile/phone-fields.js';
import { clearPhoneCooldown, getPhoneCooldownSeconds, persistPhoneCooldown } from '../shared/phone-cooldown.js';
import { createTurnstileClient } from '../shared/turnstile.js';
import { loginUrlFor } from '../shared/return-path.js';

const $ = id => document.getElementById(id);
const liveService = () => {
    const turnstile = createTurnstileClient({ container: $('passTurnstile') });
    return {
        warmUp: () => { turnstile.load().catch(() => {}); },
        send: async phone => Auth.requestPhoneCode(phone, await turnstile.getToken()),
        verify: (phone, code) => Auth.verifyPhoneCode(phone, code),
    };
};

/** Shows the signed-out screen. onSignedIn runs once the code checks out. */
export function signedOutScreen({ onSignedIn, service = liveService() }) {
    const landing = $('passLanding'), form = $('passSignIn'), phoneIn = $('passPhone'), codeIn = $('passCode'), go = $('passGo'), note = $('passNote'), title = $('passSignInTitle');
    let step = 'phone', phone = '', admin = false, busy = false, ticker = 0;

    const say = (message = '') => { note.textContent = message; note.hidden = !message; };
    const label = () => {
        const wait = admin || !phone ? 0 : getPhoneCooldownSeconds(phone);
        go.disabled = busy;
        if (!busy) go.textContent = step === 'phone' ? 'Text me a code' : 'Show my Annual Pass';
        $('passResend').disabled = busy || wait > 0; $('passResend').textContent = wait > 0 ? `Resend (${wait}s)` : 'Resend code';
        clearTimeout(ticker); if (wait > 0) ticker = setTimeout(label, 1000);
    };
    const show = next => {
        step = next; say();
        title.textContent = step === 'phone' ? 'What’s your phone number?' : 'Enter the 6-digit code';
        for (const el of form.querySelectorAll('[data-step]')) el.hidden = el.dataset.step !== step;
        label();
        (step === 'phone' ? phoneIn : codeIn).focus();
    };
    async function send() {
        const typed = normalizePhone(phoneIn.value);
        if (typed.replace(/\D/g, '').length < 10) { say('Enter your full phone number.'); phoneIn.focus(); return; }
        phone = typed;
        const wait = admin ? 0 : getPhoneCooldownSeconds(phone);
        if (wait > 0) { say(`Please wait ${wait} seconds before asking for another code.`); return; }
        busy = true; label(); if (step === 'phone') go.textContent = 'Sending…'; say();
        try {
            admin = (await service.send(phone))?.isAdmin === true;
            if (admin) clearPhoneCooldown(phone); else persistPhoneCooldown(phone);
            busy = false; codeIn.value = ''; show('code');
        } catch (error) { busy = false; label(); say(error.message); }
    }
    async function verify() {
        if (codeIn.value.length !== 6) { say('The code has 6 digits.'); codeIn.focus(); return; }
        busy = true; label(); go.textContent = 'Checking…'; say();
        try { await service.verify(phone, codeIn.value); } catch (error) { busy = false; label(); say(error.message); codeIn.select(); return; }
        busy = false; landing.hidden = true;
        onSignedIn();
    }

    $('landingYear').textContent = new Date().getFullYear();
    $('passOtherWays').href = loginUrlFor('/pass');
    landing.hidden = false;
    if (landing.dataset.ready) return;
    landing.dataset.ready = '1';
    $('landingSignIn').addEventListener('click', () => { $('landingIntro').hidden = true; form.hidden = false; service.warmUp?.(); show('phone'); });
    form.addEventListener('submit', event => { event.preventDefault(); if (!busy) (step === 'phone' ? send() : verify()); });
    codeIn.addEventListener('input', () => { codeIn.value = codeIn.value.replace(/\D/g, '').slice(0, 6); });
    $('passResend').addEventListener('click', () => { if (!busy) send(); });
    $('passChange').addEventListener('click', () => { if (!busy) show('phone'); });
}
