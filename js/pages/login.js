import '../shared/error-report.js';
import { loginUrlFor, safeReturnPath } from '../shared/return-path.js';
import { auth } from '../firebase.js';
import { Auth } from '../auth.js';
import { normalizePhone } from '../profile/phone-fields.js';
import { getPhoneCooldownSeconds, persistPhoneCooldown, clearPhoneCooldown } from '../shared/phone-cooldown.js';
import { refreshIcons } from '../shared/icons.js';
import { track } from '../shared/track.js';
import { createTurnstileClient } from '../shared/turnstile.js';
import { hideLinkScreen, linkProblem, showLinkScreen, takeSignInLink } from '../shared/email-link.js';

const DOM = {
    panel: document.getElementById('sign-in'),
    phoneStep: document.getElementById('auth-phone-step'),
    emailStep: document.getElementById('auth-email-step'),
    codeStep: document.getElementById('auth-code-step'),
    sentStep: document.getElementById('auth-sent-step'),
    sentMessage: document.getElementById('auth-sent-message'),
    otherEmail: document.getElementById('btn-auth-other-email'),
    stepFrame: document.querySelector('.auth-step-frame'),
    heading: document.getElementById('auth-heading'),
    phoneLabel: document.getElementById('auth-phone-label'),
    phoneInput: document.getElementById('auth-phone'),
    phoneWrap: document.getElementById('auth-phone-wrap'),
    codeInput: document.getElementById('auth-code'),
    codeWrap: document.querySelector('.auth-code-wrap'),
    requestCode: document.getElementById('btn-auth-request-code'),
    phoneMode: document.getElementById('btn-auth-phone-mode'),
    emailInput: document.getElementById('auth-email'),
    emailLogin: document.getElementById('btn-auth-email-login'),
    verifyCode: document.getElementById('btn-auth-verify-code'),
    resendCode: document.getElementById('btn-auth-resend-code'),
    changeNumber: document.getElementById('btn-auth-change-number'),
    inviteMode: document.getElementById('btn-auth-invite-mode'),
    inviteCode: document.getElementById('auth-invite-code'),
    inviteBack: document.getElementById('btn-auth-invite-back'),
    status: document.getElementById('auth-status'),
    turnstile: document.getElementById('auth-turnstile')
};

const turnstile = createTurnstileClient({ container: DOM.turnstile });

let normalizedPhone = '';
let requestBusy = false;
let adminSession = false;
let resendSeconds = 0;
let resendTimer = null;
let phoneCooldownTimer = null;
let emailLink = null; // the sign-in link this page was opened from, until it is used
let finishingLink = false;
let frameTimer = null;
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_INVITE_CODE_LENGTH = 32; // the longest functions/lib/invite-codes.js accepts

// The real shape of the TTC subway/LRT network (Lines 1, 2, 4, 5), simplified
// from Atlas route geometry and fitted to the same viewBox/paths the abstract
// map uses, so Toronto visitors see their own network instead of a generic
// squiggle. Every other city keeps the abstract shape — sourcing and fitting
// real geometry per city is its own project, not a quick swap.
const TORONTO_REAL_MAP = {
    paths: {
        gold: 'M328.9 204.2Q388.5 574.4 420.7 686.9Q452.9 799.4 445.2 805.5Q437.5 811.5 418.1 759.8Q398.8 708.1 382.7 709.6Q366.6 711.1 356.6 678.7Q346.6 646.3 306.5 612.9Q266.3 579.5 240.8 491.1Q215.2 402.6 193.9 365.1Q172.7 327.6 134.9 324.6Q97.2 321.5 87.0 284.1Q76.8 246.6 32.4 225.7Q-12.0 204.8 -23.4 168.6L-34.7 132.4',
        blue: 'M-58.3 845.5Q-33.4 814.8 31.9 806.3Q97.3 797.8 401.9 705.2Q706.5 612.7 735.0 593.5Q763.4 574.4 775.1 518.5Q786.8 462.6 803.4 442.2L820.0 421.9',
        red: 'M344.7 290.9Q482.9 248.2 494.6 245.9Q506.3 243.7 529.0 236.8L551.8 229.9',
        green: 'M100.3 622.3Q526.8 496.5 584.2 473.4Q641.7 450.3 670.2 453.0Q698.6 455.6 758.8 437.1L819.0 418.6',
    },
    stations: [
        [423.1, 699.1], // Bloor-Yonge
        [387.1, 707.2], // St George
        [341.4, 288.9], // Sheppard-Yonge
        [448.2, 810.3], // Union
        [-60.0, 847.6], // Kipling
        [385.8, 546.0], // Eglinton
        [263.0, 567.9], // Cedarvale
    ],
};

function applyRealTorontoMap(view) {
    Object.entries(TORONTO_REAL_MAP.paths).forEach(([slot, d]) => {
        view.querySelector(`.auth-route-${slot}`)?.setAttribute('d', d);
    });

    // Real lines vary a lot in length (Line 4 is ~200px, Line 2 ~800px), but
    // the shared flowing-dash animation is a fixed fraction of each path's
    // own length, so the same dash/gap ratio reads as smooth on long lines
    // and as a chunky dotted line on short ones. Set an absolute dash size
    // on each path instead, so they all look like the same kind of line.
    view.querySelectorAll('.auth-route').forEach(path => {
        const length = path.getTotalLength();
        if (!length) return;
        path.style.strokeDasharray = `${(46 / length).toFixed(4)} ${(23 / length).toFixed(4)}`;
    });

    const svgNS = 'http://www.w3.org/2000/svg';
    const stationGroup = view.querySelector('.auth-station');
    if (stationGroup) {
        stationGroup.textContent = '';
        TORONTO_REAL_MAP.stations.forEach(([cx, cy]) => {
            const circle = document.createElementNS(svgNS, 'circle');
            circle.setAttribute('cx', cx);
            circle.setAttribute('cy', cy);
            circle.setAttribute('r', 7);
            stationGroup.appendChild(circle);
        });
    }
    // The small dots along each route were placed to match the abstract
    // curves; they don't line up with real geometry, so hide them here.
    view.querySelector('.auth-route-dots')?.classList.add('hidden');
}

const TRANSIT_THEMES = [
    { match: ['toronto'], label: 'Toronto transit colours', featuredLine: 'Line 2 · Bloor–Danforth', colors: ['#f8c84b', '#009b4e', '#8b4a9c', '#e87511'], realMap: true },
    { match: ['mississauga'], label: 'MiWay colours', featuredLine: 'MiWay · Route 10', colors: ['#f58220', '#0072bc', '#00a99d', '#f8c84b'] },
    { match: ['vaughan', 'markham', 'richmond hill', 'york region'], label: 'YRT colours', featuredLine: 'Viva Blue', colors: ['#0072bc', '#f8c84b', '#ee6a52', '#3bb58a'] },
    { match: ['montreal'], label: 'Montréal transit colours', featuredLine: 'Orange line', colors: ['#0072bc', '#ee6a52', '#f8c84b', '#3bb58a'] },
    { match: ['vancouver', 'burnaby', 'surrey'], label: 'TransLink colours', featuredLine: 'Expo Line', colors: ['#0072bc', '#f8c84b', '#ee6a52', '#3bb58a'] },
    { match: ['new york', 'brooklyn', 'queens', 'bronx'], label: 'MTA colours', featuredLine: '7 · Flushing–Main St', colors: ['#ee6a52', '#4a6cf7', '#3bb58a', '#f8c84b'] },
    { match: ['chicago'], label: 'CTA colours', featuredLine: 'Red Line', colors: ['#ee6a52', '#4a6cf7', '#8b4a9c', '#3bb58a'] },
    { match: ['san francisco'], label: 'Muni colours', featuredLine: 'Muni Metro', colors: ['#ee6a52', '#4a6cf7', '#f8c84b', '#3bb58a'] },
    { match: ['london'], label: 'TfL colours', featuredLine: 'Central line', colors: ['#ee6a52', '#4a6cf7', '#f8c84b', '#3bb58a'] }
];

async function applyLocalTransitTheme() {
    const view = document.querySelector('.auth-view');
    const featuredLine = document.getElementById('auth-featured-line');
    if (!view) return;

    try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2500);
        const response = await fetch('https://ipapi.co/json/', { signal: controller.signal });
        clearTimeout(timeout);
        if (!response.ok) throw new Error('Location lookup unavailable');

        const location = await response.json();
        const searchText = `${location.city || ''} ${location.region || ''}`.toLowerCase();
        const theme = TRANSIT_THEMES.find((candidate) => candidate.match.some((name) => searchText.includes(name)));
        if (!theme) return;

        ['gold', 'blue', 'red', 'green'].forEach((name, index) => {
            view.style.setProperty(`--auth-route-${name}`, theme.colors[index]);
        });
        if (featuredLine) featuredLine.textContent = theme.featuredLine;
        if (theme.realMap) applyRealTorontoMap(view);
    } catch { /* Default colours remain in place. */ }
}

function setStatus(message, type = 'error') {
    DOM.status.textContent = message;
    DOM.status.className = `status-msg auth-status ${type}`;
    DOM.status.classList.remove('hidden');
}

function clearStatus() {
    DOM.status.textContent = '';
    DOM.status.className = 'status-msg auth-status hidden';
}

function setBusy(button, busy, busyText, idleText) {
    button.disabled = busy;
    button.innerHTML = busy ? busyText : `${idleText} <i data-lucide="arrow-right" aria-hidden="true"></i>`;
    refreshIcons();
}

// The invite code box can't open or close while something is being sent: a code that arrives late
// would open over it.
function setRequestBusy(busy) {
    requestBusy = busy;
    DOM.inviteMode.disabled = busy;
    DOM.inviteBack.disabled = busy;
}

function syncButtons() {
    updateRequestButton();
    DOM.verifyCode.disabled = DOM.codeInput.value.trim().length !== 6;
    DOM.codeWrap?.classList.toggle('ready', !DOM.verifyCode.disabled);
}

function updateRequestButton() {
    if (requestBusy) return;
    const phone = normalizePhone(DOM.phoneInput.value);
    const cooldownSeconds = !joining() && hasValidPhone() ? (adminSession ? 0 : getPhoneCooldownSeconds(phone)) : 0;
    if (cooldownSeconds > 0) {
        DOM.requestCode.disabled = true;
        DOM.requestCode.textContent = `Try again in ${cooldownSeconds}s`;
        if (!phoneCooldownTimer) {
            phoneCooldownTimer = window.setInterval(() => {
                updateRequestButton();
                if (!getPhoneCooldownSeconds(normalizePhone(DOM.phoneInput.value))) {
                    window.clearInterval(phoneCooldownTimer);
                    phoneCooldownTimer = null;
                }
            }, 1000);
        }
        return;
    }
    DOM.requestCode.disabled = false;
    DOM.requestCode.innerHTML = `${joining() ? 'Join' : 'Log in'} <i data-lucide="arrow-right" aria-hidden="true"></i>`;
    refreshIcons();
}

function updateResendButton() {
    const coolingDown = resendSeconds > 0;
    DOM.resendCode.disabled = coolingDown;
    DOM.resendCode.textContent = coolingDown ? `Resend (${resendSeconds}s)` : 'Resend code';
}

function startResendCooldown(skipCooldown = false) {
    window.clearInterval(resendTimer);
    resendSeconds = skipCooldown ? 0 : RESEND_COOLDOWN_SECONDS;
    updateResendButton();
    if (skipCooldown) return;
    resendTimer = window.setInterval(() => {
        resendSeconds -= 1;
        updateResendButton();
        if (resendSeconds <= 0) window.clearInterval(resendTimer);
    }, 1000);
}

function wait(milliseconds) {
    return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

const joining = () => DOM.phoneStep.classList.contains('is-joining');

// Opens or closes the invite code box on the same card. While it is open the top box takes an email only.
function setJoining(open) {
    clearStatus();
    easeFrame(() => {
        DOM.phoneStep.classList.toggle('is-joining', open);
        DOM.phoneLabel.textContent = DOM.phoneInput.placeholder = open ? 'Email' : 'Phone or email';
    });
    DOM.phoneInput.autocomplete = open ? 'email' : 'username';
    DOM.inviteMode.setAttribute('aria-expanded', String(open));
    syncButtons();
    (open && DOM.phoneInput.value && !DOM.inviteCode.value ? DOM.inviteCode : DOM.phoneInput).focus();
}

// Lets the card grow or shrink to its new height instead of jumping.
function easeFrame(change) {
    const frame = DOM.stepFrame;
    const from = frame.offsetHeight;
    change();
    window.clearTimeout(frameTimer);
    frame.style.height = '';
    const to = frame.offsetHeight;
    if (from === to || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    frame.style.height = `${from}px`;
    void frame.offsetHeight;
    frame.style.height = `${to}px`;
    frameTimer = window.setTimeout(() => { frame.style.height = ''; }, 230);
}

const inviteCodeInAddress = () => (new URLSearchParams(window.location.search).get('code') || '').trim().slice(0, MAX_INVITE_CODE_LENGTH);

// /?code=… is an invite someone was sent. Anyone can write that link, so it only ever fills the box.
function openInviteLink() {
    const code = inviteCodeInAddress();
    if (!code) return;
    DOM.inviteCode.value = code;
    setJoining(true);
}

// An invite code puts the email on the invite list; the sign-in link then proves the email is theirs.
async function redeemInvite() {
    if (requestBusy) return;
    const code = DOM.inviteCode.value.trim();
    const email = DOM.phoneInput.value.trim();
    if (!code || !email.includes('@')) {
        setStatus('Enter your invite code and email.');
        return;
    }
    clearStatus();
    setRequestBusy(true);
    setBusy(DOM.requestCode, true, 'Checking…');
    try {
        await Auth.redeemInvite(code, email, await turnstile.getToken());
        // The code used up that token, and each one works once.
        await Auth.sendMagicLink(email, loginUrlFor('/welcome'), await turnstile.getToken());
        track('join_link_sent');
        showSent(`We sent a sign-in link to ${email}`);
    } catch (error) {
        setStatus(error.message || 'Could not use that invite code.');
    } finally {
        setRequestBusy(false);
        syncButtons();
    }
}

// The link is on its way: the message takes the form's place. The form keeps what was typed.
function showSent(message) {
    if (DOM.panel.open === false) return; // closed while sending: it opens on the form again
    DOM.sentMessage.textContent = message;
    showSentStep(true);
    DOM.sentStep.focus();
}

function showSentStep(sent) {
    easeFrame(() => {
        DOM.phoneStep.classList.toggle('hidden', sent);
        DOM.sentStep.classList.toggle('hidden', !sent);
    });
    DOM.turnstile.classList.toggle('hidden', sent);
    DOM.heading.textContent = sent ? 'Check your email' : 'Get started or log in';
}

function showPhoneStep() {
    clearStatus();
    emailLink = null;
    DOM.emailStep.classList.add('hidden');
    DOM.codeStep.classList.add('hidden');
    DOM.phoneStep.classList.remove('hidden');
    DOM.heading.textContent = 'Get started or log in';
    DOM.phoneInput.focus();
}

function submitEmail() {
    const email = DOM.emailInput.value.trim();
    if (!isEmail(email)) {
        setStatus('Enter your email address.');
        DOM.emailInput.focus();
        return;
    }
    finishEmailLink(email);
}

async function sendEmailLink(email) {
    clearStatus();
    setRequestBusy(true);
    setBusy(DOM.requestCode, true, 'Sending…');
    try {
        await Auth.sendMagicLink(email, loginUrlFor(safeReturnPath(window.location.search)), await turnstile.getToken());
        track('login_link_sent');
        // The same words for every email, so this never says who has an account.
        showSent(`If ${email} has an account, its sign-in link is on the way. New here? Use your invite code.`);
    } catch (error) {
        setStatus(error.code === 'auth/invalid-email' ? 'Enter a valid email address.' : 'Could not send the link. Please try again.');
    } finally {
        setRequestBusy(false);
        syncButtons();
    }
}

// The page was opened from a sign-in link. The loading screen stays up until the app opens; the card
// only comes back for a problem, or to ask for the email when neither this browser nor the server knows it.
async function openEmailLink(url) {
    showLinkScreen();
    emailLink = { url, next: safeReturnPath(new URL(url).search) };
    window.history.replaceState({}, '', `${loginUrlFor(emailLink.next)}#sign-in`);
    DOM.phoneStep.classList.add('hidden');
    DOM.emailStep.classList.remove('hidden');
    DOM.heading.textContent = 'Confirm your email';
    let opening = false;
    try {
        opening = await finishEmailLink();
    } finally {
        if (!opening) {
            document.documentElement.classList.remove('auth-pending');
            hideLinkScreen();
        }
    }
}

/** @returns {Promise<boolean>} whether the app is opening */
async function finishEmailLink(typedEmail) {
    const { url, next } = emailLink;
    clearStatus();
    setBusy(DOM.emailLogin, true, 'Logging in…', 'Log in');
    finishingLink = true;
    const { email, error } = await Auth.signInFromLink(url, typedEmail);
    if (error) {
        const { message, canRetry } = linkProblem(error);
        if (canRetry) {
            DOM.emailInput.value = email;
        } else {
            showPhoneStep();
            DOM.phoneInput.value = email;
        }
        setStatus(message);
    } else if (email) {
        const access = await Auth.checkWhitelist(auth.currentUser.email, auth.currentUser.uid);
        if (access.allowed || access.retryable) {
            track('login_done', { method: 'email' });
            await Auth.syncSharedSession(auth.currentUser);
            window.location.replace(next); // so Back doesn't return to the loading screen
            return true;
        }
        await Auth.signOut();
        showPhoneStep();
        setStatus("That email isn't on TransitStats yet. Log in with your phone, or join with an invite code.");
    }
    finishingLink = false;
    setBusy(DOM.emailLogin, false, '', 'Log in');
    return false;
}

async function transitionAuthStep(fromStep, toStep) {
    const frame = DOM.stepFrame;
    const startHeight = frame.offsetHeight;
    frame.style.height = `${startHeight}px`;
    fromStep.classList.add('is-exiting');
    await wait(140);
    fromStep.classList.add('hidden');
    fromStep.classList.remove('is-exiting');
    toStep.classList.remove('hidden');
    toStep.classList.add('is-entering');
    const endHeight = frame.scrollHeight;
    requestAnimationFrame(() => {
        frame.style.height = `${endHeight}px`;
        toStep.classList.remove('is-entering');
    });
    await wait(230);
    frame.style.height = '';
}

// Back to the phone step from the code step. The typed number stays in the box.
async function changeNumber() {
    clearStatus();
    window.clearInterval(resendTimer);
    resendSeconds = 0;
    DOM.codeInput.value = '';
    DOM.heading.textContent = 'Get started or log in';
    await transitionAuthStep(DOM.codeStep, DOM.phoneStep);
    syncButtons();
    DOM.phoneInput.focus();
}

function isEmail(value) {
    return /^\S+@\S+\.\S+$/.test(value.trim());
}

function hasValidPhone() {
    return !DOM.phoneInput.value.includes('@') && normalizePhone(DOM.phoneInput.value).replace(/\D/g, '').length >= 10;
}

async function requestCode() {
    if (requestBusy) return;
    if (isEmail(DOM.phoneInput.value)) {
        await sendEmailLink(DOM.phoneInput.value.trim());
        return;
    }
    if (!hasValidPhone()) {
        clearStatus();
        DOM.phoneWrap.classList.remove('auth-input-shake');
        void DOM.phoneWrap.offsetWidth;
        DOM.phoneWrap.classList.add('auth-input-shake');
        DOM.phoneInput.focus();
        return;
    }

    normalizedPhone = normalizePhone(DOM.phoneInput.value);
    const existingCooldown = getPhoneCooldownSeconds(normalizedPhone);
    if (!adminSession && existingCooldown > 0) {
        setStatus(`Please wait ${existingCooldown} seconds before requesting another code.`);
        updateRequestButton();
        return;
    }
    clearStatus();
    setRequestBusy(true);
    setBusy(DOM.requestCode, true, 'Sending…');

    try {
        const turnstileToken = await turnstile.getToken();
        const result = await Auth.requestPhoneCode(normalizedPhone, turnstileToken);
        adminSession = result.isAdmin === true;
        if (adminSession) clearPhoneCooldown(normalizedPhone);
        else persistPhoneCooldown(normalizedPhone);
        DOM.requestCode.innerHTML = 'Code sent <i data-lucide="check" aria-hidden="true"></i>';
        refreshIcons();
        await wait(350);
        DOM.codeInput.value = '';
        DOM.heading.textContent = 'Enter the 6-digit code';
        await transitionAuthStep(DOM.phoneStep, DOM.codeStep);
        DOM.codeInput.focus();
        startResendCooldown(adminSession);
    } catch (error) {
        setStatus(error.message);
    } finally {
        setRequestBusy(false);
        syncButtons();
    }
}

async function verifyCode() {
    clearStatus();
    setBusy(DOM.verifyCode, true, 'Opening…', 'Open TransitStats');

    try {
        await Auth.verifyPhoneCode(normalizedPhone, DOM.codeInput.value.trim());
        setStatus('Verified. You’re all set.', 'success');
    } catch (error) {
        setStatus(error.message);
        DOM.codeInput.select();
    } finally {
        setBusy(DOM.verifyCode, false, 'Opening…', 'Open TransitStats');
        syncButtons();
    }
}

// The green button, or Enter in either box.
function submitCard() {
    if (joining()) redeemInvite();
    else requestCode();
}

function setupListeners() {
    DOM.phoneInput.addEventListener('input', () => {
        DOM.phoneWrap.classList.remove('auth-input-shake');
        syncButtons();
    });
    DOM.phoneInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !DOM.requestCode.disabled) submitCard();
    });
    DOM.codeInput.addEventListener('input', () => {
        DOM.codeInput.value = DOM.codeInput.value.replace(/\D/g, '').slice(0, 6);
        syncButtons();
    });
    DOM.codeInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !DOM.verifyCode.disabled) verifyCode();
    });
    DOM.requestCode.addEventListener('click', submitCard);
    DOM.phoneMode.addEventListener('click', showPhoneStep);
    DOM.emailLogin.addEventListener('click', submitEmail);
    DOM.emailInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !DOM.emailLogin.disabled) submitEmail();
    });
    DOM.verifyCode.addEventListener('click', verifyCode);
    DOM.resendCode.addEventListener('click', requestCode);
    DOM.changeNumber.addEventListener('click', changeNumber);
    DOM.otherEmail.addEventListener('click', () => {
        showSentStep(false);
        DOM.phoneInput.focus();
    });
    DOM.panel.addEventListener('close', () => {
        if (!DOM.sentStep.classList.contains('hidden')) showSentStep(false);
    });
    DOM.inviteMode.addEventListener('click', () => setJoining(true));
    DOM.inviteBack.addEventListener('click', () => setJoining(false));
    DOM.inviteCode.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !DOM.requestCode.disabled) submitCard();
    });
}

// What Firebase says when a saved login is over for good. Anything else (offline, say) may pass.
const DEAD_LOGIN = ['auth/user-token-expired', 'auth/user-disabled', 'auth/user-not-found', 'auth/invalid-user-token'];

// A browser can keep a login whose account is gone. The app's pages throw it out, and an invite code
// in the address is lost on the way there, so with a code the login is checked before leaving.
async function loginStillWorks(user) {
    try {
        await user.getIdToken(true); // asks the server
    } catch (error) {
        if (DEAD_LOGIN.includes(error?.code)) {
            await Auth.signOut();
            return false;
        }
    }
    // The same check, with the same outcome, as the app's pages make (js/shared/auth-guard.js).
    const access = await Auth.checkWhitelist(user.email || null, user.uid);
    if (access.allowed || access.retryable) return true;
    await Auth.signOut();
    return false;
}

let leaving = null;
function openApp(user) {
    leaving ??= (async () => {
        if (inviteCodeInAddress() && !await loginStillWorks(user)) {
            document.documentElement.classList.remove('auth-pending');
            return;
        }
        window.location.href = safeReturnPath(window.location.search);
    })().finally(() => { leaving = null; });
    return leaving;
}

async function init() {
    window.TransitTheme?.apply(window.TransitTheme.getPreference());

    setupListeners();
    const link = takeSignInLink();
    if (auth.isSignInWithEmailLink(link)) {
        await openEmailLink(link);
    } else {
        hideLinkScreen();
        openInviteLink();
    }

    let restoring = false;
    auth.onAuthStateChanged(async (user) => {
        if (finishingLink) return;
        if (user) {
            await openApp(user);
            return;
        }
        if (restoring) return;
        restoring = true;
        const restoredUser = await Auth.restoreSharedSession();
        if (restoredUser) {
            await openApp(restoredUser);
            return;
        }
        // Nobody signed in: show the form index.html hid while checking.
        document.documentElement.classList.remove('auth-pending');
    });

    syncButtons();
    applyLocalTransitTheme();
    refreshIcons();
    // Load early so the check is ready by the time someone asks for a code.
    turnstile.load().catch(() => {});
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
