import '../shared/error-report.js';
import { auth } from '../firebase.js';
import { Auth } from '../auth.js';
import { initPrestoImporter } from '../presto/importer.js';
import { initImportRequest } from '../presto/import-request.js';
import { sharingAfterImport } from '../presto/share-after-import.js';
import { normalizePhone } from '../profile/phone-fields.js';
import { getPhoneCooldownSeconds, persistPhoneCooldown, clearPhoneCooldown } from '../shared/phone-cooldown.js';
import { hideLinkScreen, linkProblem, showLinkScreen, takeSignInLink } from '../shared/email-link.js';
import { refreshIcons } from '../shared/icons.js';
import { track } from '../shared/track.js';
import { createTurnstileClient } from '../shared/turnstile.js';

const DOM = {
    emailStep: document.getElementById('import-email-step'),
    phoneStep: document.getElementById('import-phone-step'),
    codeStep: document.getElementById('import-code-step'),
    checkEmailStep: document.getElementById('import-check-email-step'),
    deniedStep: document.getElementById('import-denied-step'),
    loadingStep: document.getElementById('import-loading-step'),
    active: document.getElementById('import-active'),
    deniedMessage: document.getElementById('import-denied-message'),
    heading: document.getElementById('import-heading'),
    emailInput: document.getElementById('import-email'),
    sendLink: document.getElementById('btn-import-send-link'),
    useEmail: document.getElementById('btn-import-use-email'),
    usePhone: document.getElementById('btn-import-use-phone'),
    sentTo: document.getElementById('import-sent-to'),
    status: document.getElementById('import-status'),
    phoneInput: document.getElementById('import-phone'),
    phoneWrap: document.getElementById('import-phone-wrap'),
    requestCode: document.getElementById('btn-import-request-code'),
    codeInput: document.getElementById('import-code'),
    verifyCode: document.getElementById('btn-import-verify-code'),
    turnstile: document.getElementById('import-turnstile'),
};

const turnstile = createTurnstileClient({ container: DOM.turnstile });

const STEPS = ['emailStep', 'phoneStep', 'codeStep', 'checkEmailStep', 'deniedStep', 'loadingStep', 'active'];

let normalizedPhone = '';
let requestBusy = false;
let linkUrl = null; // an opened sign-in link that still needs its email
let signingInByLink = false; // counted once the invite list lets them in; a reload never sets it

function showStep(name) {
    STEPS.forEach(step => DOM[step].classList.toggle('hidden', step !== name));
}

function setStatus(message, type = 'error') {
    if (!message) {
        DOM.status.classList.add('hidden');
        return;
    }
    DOM.status.textContent = message;
    DOM.status.className = `status-msg ${type}`;
    DOM.status.classList.remove('hidden');
}

function labelEmailStep() {
    DOM.heading.textContent = linkUrl ? 'Confirm your email' : 'Sign in to import';
    DOM.sendLink.innerHTML = `${linkUrl ? 'Log in' : 'Email me a sign-in link'} <i data-lucide="arrow-right" aria-hidden="true"></i>`;
    refreshIcons();
}

// Signs in with the opened link; onAuthStateChanged takes it from there. If that fails, or nobody
// knows whose link it is, the email step comes back.
async function finishLink(typedEmail) {
    signingInByLink = true; // before the call: the auth listener can run before it returns
    const { email, error } = await Auth.signInFromLink(linkUrl, typedEmail);
    if (email && !error) {
        linkUrl = null;
        return;
    }
    signingInByLink = false;
    const problem = error && linkProblem(error);
    if (problem && !problem.canRetry) linkUrl = null;
    if (email) DOM.emailInput.value = email;
    labelEmailStep();
    showStep('emailStep');
    setStatus(problem?.message);
    hideLinkScreen();
}

async function sendLink() {
    const email = DOM.emailInput.value.trim();
    if (!email || !email.includes('@')) {
        setStatus('Enter a valid email address.');
        return;
    }
    setStatus('');
    DOM.sendLink.disabled = true;
    if (linkUrl) {
        DOM.sendLink.textContent = 'Logging in…';
        await finishLink(email);
        DOM.sendLink.disabled = false;
        return;
    }
    DOM.sendLink.textContent = 'Sending…';
    try {
        await Auth.sendMagicLink(email, window.location.pathname, await turnstile.getToken());
        track('login_link_sent');
        DOM.sentTo.textContent = email;
        DOM.heading.textContent = 'Check your email';
        showStep('checkEmailStep');
    } catch (error) {
        setStatus(Auth.getErrorMessage(error.code));
    } finally {
        DOM.sendLink.disabled = false;
        DOM.sendLink.innerHTML = 'Email me a sign-in link <i data-lucide="arrow-right" aria-hidden="true"></i>';
        refreshIcons();
    }
}

function hasValidPhone() {
    return normalizePhone(DOM.phoneInput.value).replace(/\D/g, '').length >= 10;
}

async function requestCode() {
    if (requestBusy) return;
    if (!hasValidPhone()) {
        DOM.phoneWrap.classList.remove('auth-input-shake');
        void DOM.phoneWrap.offsetWidth;
        DOM.phoneWrap.classList.add('auth-input-shake');
        DOM.phoneInput.focus();
        return;
    }

    normalizedPhone = normalizePhone(DOM.phoneInput.value);
    const cooldown = getPhoneCooldownSeconds(normalizedPhone);
    if (cooldown > 0) {
        setStatus(`Please wait ${cooldown} seconds before requesting another code.`);
        return;
    }

    setStatus('');
    requestBusy = true;
    DOM.requestCode.disabled = true;
    DOM.requestCode.textContent = 'Sending…';
    try {
        const turnstileToken = await turnstile.getToken();
        const result = await Auth.requestPhoneCode(normalizedPhone, turnstileToken);
        if (result.isAdmin) clearPhoneCooldown(normalizedPhone);
        else persistPhoneCooldown(normalizedPhone);
        DOM.codeInput.value = '';
        DOM.heading.textContent = 'Enter the 6-digit code';
        showStep('codeStep');
        DOM.codeInput.focus();
    } catch (error) {
        setStatus(error.message);
    } finally {
        requestBusy = false;
        DOM.requestCode.innerHTML = 'Text me a code <i data-lucide="arrow-right" aria-hidden="true"></i>';
        refreshIcons();
    }
}

async function verifyCode() {
    setStatus('');
    DOM.verifyCode.disabled = true;
    DOM.verifyCode.textContent = 'Verifying…';
    try {
        await Auth.verifyPhoneCode(normalizedPhone, DOM.codeInput.value.trim());
    } catch (error) {
        setStatus(error.message);
        DOM.codeInput.select();
        DOM.verifyCode.disabled = false;
        DOM.verifyCode.innerHTML = 'Continue <i data-lucide="arrow-right" aria-hidden="true"></i>';
        refreshIcons();
    }
}

async function handleSignedInUser(user) {
    showStep('loadingStep');
    const verification = await Auth.checkWhitelist(user.email || null, user.uid);
    if (!verification.allowed) {
        signingInByLink = false;
        await Auth.signOut();
        DOM.deniedMessage.textContent = verification.error || 'This account is not invited yet.';
        DOM.heading.textContent = 'Not available';
        showStep('deniedStep');
        hideLinkScreen();
        return;
    }
    if (signingInByLink) {
        signingInByLink = false;
        track('login_done', { method: 'email' });
    }
    DOM.heading.textContent = 'Import your rides';
    document.getElementById('view-auth')?.classList.add('is-importing');
    showStep('active');
    hideLinkScreen();
    initPrestoImporter({ user, onScreen: sharingAfterImport(user) });
    initImportRequest({ user });
}

async function init() {
    DOM.sendLink.addEventListener('click', sendLink);
    // Load early so the check is ready by the time someone asks for a link.
    DOM.emailInput.addEventListener('focus', () => turnstile.load().catch(() => {}), { once: true });
    DOM.emailInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') sendLink();
    });
    DOM.requestCode.addEventListener('click', requestCode);
    DOM.phoneInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') requestCode();
    });
    DOM.codeInput.addEventListener('input', () => {
        DOM.codeInput.value = DOM.codeInput.value.replace(/\D/g, '').slice(0, 6);
        DOM.verifyCode.disabled = DOM.codeInput.value.length !== 6;
    });
    DOM.codeInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !DOM.verifyCode.disabled) verifyCode();
    });
    DOM.verifyCode.addEventListener('click', verifyCode);
    DOM.useEmail.addEventListener('click', () => {
        setStatus('');
        DOM.heading.textContent = 'Sign in to import';
        showStep('emailStep');
    });
    DOM.usePhone.addEventListener('click', () => {
        setStatus('');
        linkUrl = null;
        labelEmailStep();
        showStep('phoneStep');
        // Load early so the check is ready by the time someone asks for a code.
        turnstile.load().catch(() => {});
    });

    const link = takeSignInLink();
    if (auth.isSignInWithEmailLink(link)) {
        showLinkScreen();
        window.history.replaceState({}, '', window.location.pathname);
        linkUrl = link;
        await finishLink();
    } else {
        hideLinkScreen();
    }

    auth.onAuthStateChanged((user) => {
        if (user) handleSignedInUser(user);
        else if (!DOM.loadingStep.classList.contains('hidden')) showStep('emailStep');
    });

    refreshIcons();
}

// Dev-only sample: /import?demo=1 shows a new person's finished import without signing in or saving.
// Stripped from production builds.
if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('demo')) {
    void import('../dev/new-rider.js').then(({ demoImport }) => demoImport({ showStep }));
} else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
