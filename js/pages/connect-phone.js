import '../shared/error-report.js';
import { Auth } from '../auth.js';
import { requireAuth } from '../shared/auth-guard.js';
import { refreshIcons } from '../shared/icons.js';
import { createTurnstileClient } from '../shared/turnstile.js';
import { hasLinkedPhone, linkedPhoneDisplay } from '../profile/fields.js';
import { Profile } from '../profile/profile.js';
import { initConnectPhone } from '../profile/connect-phone.js';

async function init() {
    refreshIcons();
    const { user } = await requireAuth({ returnToPage: true });
    await Profile.load(user);
    const linked = hasLinkedPhone(Profile.phone, Profile.data) ? linkedPhoneDisplay(Profile.phone, Profile.data) : '';
    const turnstile = createTurnstileClient({ container: document.getElementById('connect-turnstile') });
    if (!linked) turnstile.load().catch(() => {}); // early, so it's ready when they ask for a code
    initConnectPhone({
        linked,
        sendCode: async phoneNumber => Auth.accountAction('link_phone_request', {
            phoneNumber,
            turnstileToken: await turnstile.getToken(),
        }),
        verifyCode: (phoneNumber, code) => Auth.accountAction('link_phone_verify', { phoneNumber, code }),
    });
}

void init();
