import '../shared/error-report.js';
import { requireAuth } from '../shared/auth-guard.js';
import { refreshIcons } from '../shared/icons.js';
import { Profile } from '../profile/profile.js';
import { initWelcomeName } from '../profile/welcome-name.js';
import { track } from '../shared/track.js';

// Picking one of the three cards finishes the page.
let finished = false;
function countFinished() {
    if (finished) return;
    finished = true;
    track('welcome_done');
}

function start({ signedIn, profile }) {
    const cards = [...document.querySelectorAll('.welcome-card')];
    cards.forEach(card => card.addEventListener('click', countFinished));
    initWelcomeName({
        input: document.getElementById('welcome-name'),
        problem: document.getElementById('welcome-name-problem'),
        cards,
        signedIn,
        profile,
        navigate: url => window.location.assign(url),
    });
}

refreshIcons();
// Dev-only sample: /welcome?demo=1 shows a new person without signing in or saving. Stripped from production builds.
if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('demo')) {
    void import('../dev/new-rider.js').then(({ demoWelcome }) => start(demoWelcome()));
} else {
    start({ signedIn: requireAuth({ returnToPage: true }).then(({ user }) => user), profile: Profile });
}
