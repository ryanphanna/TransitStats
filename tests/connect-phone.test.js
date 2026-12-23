import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initConnectPhone } from '../js/profile/connect-phone.js';

const byId = id => document.getElementById(id);
const hidden = id => byId(id).classList.contains('hidden');
const submit = value => {
    byId('connect-input').value = value;
    byId('connect-form').dispatchEvent(new Event('submit', { cancelable: true }));
};

describe('the "Text your rides" page', () => {
    beforeEach(() => {
        const html = readFileSync('connect-phone.html', 'utf8');
        document.body.innerHTML = html.slice(html.indexOf('<main'), html.indexOf('</main>') + 7);
    });

    it('goes phone → code → done', async () => {
        const sendCode = vi.fn(async () => {});
        const verifyCode = vi.fn(async () => {});
        initConnectPhone({ sendCode, verifyCode });
        submit('416 555 0100');
        await vi.waitFor(() => expect(byId('connect-heading').textContent).toBe('Enter your code.'));
        expect(sendCode).toHaveBeenCalledWith('+14165550100');
        expect(byId('connect-text').textContent).toContain('416 555 0100');
        submit('123 456');
        await vi.waitFor(() => expect(byId('connect-heading').textContent).toBe("You're connected."));
        expect(verifyCode).toHaveBeenCalledWith('+14165550100', '123456');
        expect(hidden('connect-done')).toBe(false);
        expect(hidden('connect-input')).toBe(true);
    });

    it('checks what was typed, shows errors on the page and lets them try again', async () => {
        const sendCode = vi.fn().mockRejectedValueOnce(new Error('Too many codes.')).mockResolvedValue();
        initConnectPhone({ sendCode, verifyCode: vi.fn() });
        submit('416');
        expect(sendCode).not.toHaveBeenCalled();
        expect(byId('connect-status').textContent).toBe('Enter a valid phone number.');
        submit('4165550100');
        await vi.waitFor(() => expect(byId('connect-status').textContent).toBe('Too many codes.'));
        expect(byId('connect-button').textContent).toBe('Text me a code');
        await vi.waitFor(() => expect(byId('connect-button').disabled).toBe(false));
        submit('4165550100');
        await vi.waitFor(() => expect(byId('connect-back').disabled).toBe(false));
        await vi.waitFor(() => expect(byId('connect-button').disabled).toBe(false));
        byId('connect-back').click();
        expect(byId('connect-input').value).toBe('4165550100');
    });

    it('goes straight to done when a phone is already connected', () => {
        initConnectPhone({ linked: '(•••) •••-0100', sendCode: vi.fn(), verifyCode: vi.fn() });
        expect(byId('connect-text').textContent).toContain('0100');
        expect(hidden('connect-button')).toBe(true);
    });
});
