// The three steps of the "Text your rides" page: phone, code, done.
import { normalizePhone } from './phone-fields.js';

const STEPS = ['phone', 'code', 'done'];
const COPY = {
    phone: { heading: "What's your number?", big: 'Connect your phone', text: "We'll text you a 6-digit code.", button: 'Text me a code' },
    code: { heading: 'Enter your code.', big: 'Check your texts', text: '', button: 'Connect' },
    done: { heading: "You're connected.", big: 'Phone connected', text: 'Next time you ride, text your route and stop to the number that sent your code.', button: '' },
};

/**
 * @param linked  the phone already on the account (masked or formatted), or ''
 * @param sendCode(phone), verifyCode(phone, code)  both throw with a message to show
 */
export function initConnectPhone({ linked = '', sendCode, verifyCode }) {
    const byId = id => document.getElementById(id);
    const page = document.querySelector('.connect-page');
    const input = byId('connect-input');
    const label = document.querySelector('label[for="connect-input"]');
    const button = byId('connect-button');
    const back = byId('connect-back');
    const status = byId('connect-status');
    let step = null;
    let phone = '';
    let typedPhone = '';

    const say = message => {
        status.textContent = message;
        status.classList.toggle('hidden', !message);
    };

    const showStep = (name, text = COPY[name].text) => {
        if (step) {
            page.classList.remove('is-swapping');
            void page.offsetWidth; // restarts the fade
            page.classList.add('is-swapping');
            page.scrollIntoView?.();
        }
        step = name;
        byId('connect-heading').textContent = COPY[name].heading;
        byId('connect-big').textContent = COPY[name].big;
        byId('connect-text').textContent = text;
        button.textContent = COPY[name].button;
        const index = STEPS.indexOf(name);
        document.querySelectorAll('.connect-page .presto-steps li').forEach((item, i) => {
            item.classList.toggle('is-current', i === index);
            item.classList.toggle('is-done', i < index);
        });
        back.disabled = name !== 'code';
        [input, button].forEach(el => el.classList.toggle('hidden', name === 'done'));
        byId('connect-done').classList.toggle('hidden', name !== 'done');
        const isCode = name === 'code';
        label.textContent = isCode ? '6-digit code' : 'Phone number';
        input.placeholder = label.textContent;
        input.type = isCode ? 'text' : 'tel';
        input.inputMode = isCode ? 'numeric' : 'tel';
        input.autocomplete = isCode ? 'one-time-code' : 'tel';
        input.value = name === 'phone' ? typedPhone : '';
        say('');
        if (name !== 'done') input.focus({ preventScroll: true });
    };

    const run = async (busyLabel, work) => {
        const from = step;
        button.disabled = true;
        button.textContent = busyLabel;
        say('');
        try {
            await work();
        } catch (error) {
            button.textContent = COPY[from].button;
            say(error.message);
        } finally {
            button.disabled = false;
        }
    };

    byId('connect-form').addEventListener('submit', event => {
        event.preventDefault();
        if (button.disabled || step === 'done') return;
        if (step === 'phone') {
            phone = normalizePhone(input.value);
            if (phone.replace(/\D/g, '').length < 10) { say('Enter a valid phone number.'); return; }
            typedPhone = input.value.trim();
            void run('Sending…', async () => {
                await sendCode(phone);
                showStep('code', `We texted it to ${typedPhone}.`);
            });
            return;
        }
        const code = input.value.replace(/\D/g, '');
        if (code.length !== 6) { say('Enter the 6-digit code we texted you.'); return; }
        void run('Connecting…', async () => {
            await verifyCode(phone, code);
            showStep('done');
        });
    });
    back.addEventListener('click', () => { if (!button.disabled) showStep('phone'); });

    page.classList.remove('is-loading');
    if (linked) showStep('done', `${linked} is connected. Text your route and stop when you ride.`);
    else showStep('phone');
}
