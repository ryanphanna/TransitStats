import { db, serverTimestamp } from '../firebase.js';

export const IMPORT_REQUEST_MAX_LENGTH = 500;

// "Which card or transit system?" on /import: one free-text line saved to
// importRequests for the owner to read. Clients can only create, never read.
export function initImportRequest({ user }) {
    const form = document.getElementById('import-request-form');
    const input = document.getElementById('import-request-text');
    const button = document.getElementById('btn-import-request');
    const status = document.getElementById('import-request-status');
    if (!form || !input || !button || !status || form.dataset.bound) return;
    form.dataset.bound = '1';

    const say = (message) => {
        status.textContent = message;
        status.classList.toggle('hidden', !message);
    };

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const text = input.value.trim().slice(0, IMPORT_REQUEST_MAX_LENGTH);
        if (!text) {
            input.focus();
            return;
        }
        say('');
        button.disabled = true;
        try {
            await db.collection('importRequests').add({ userId: user.uid, text, createdAt: serverTimestamp() });
            input.value = '';
            say("Thanks. We'll see if we can add it.");
        } catch {
            say('Could not send that. Try again.');
        } finally {
            button.disabled = false;
        }
    });
}
