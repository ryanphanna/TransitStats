// Settings → Account → "Delete account…": a two-step flow (What's deleted,
// Confirm) that reuses the PRESTO importer's stepper look.
import { Auth } from '../auth.js';
import { UI } from '../ui-utils.js';
import { downloadMyData } from '../shared/data-export.js';

const STEP_LABELS = ['What’s deleted', 'Confirm'];
const DELETED_ITEMS = ['Your trips', 'Imported rides', 'Your profile', 'Phone link', 'Public page'];

// Two-step destructive button: the first tap arms it ("Tap again to confirm",
// red) for 3 seconds; a second tap inside that window runs onConfirm.
export function armTwoTap(button, { label, onConfirm, confirmMs = 3000 }) {
    let timer = null;
    const disarm = () => {
        clearTimeout(timer);
        timer = null;
        button.classList.remove('confirming');
        button.textContent = label;
    };
    button.addEventListener('click', async () => {
        if (button.disabled) return;
        if (!timer) {
            button.classList.add('confirming');
            button.textContent = 'Tap again to confirm';
            timer = setTimeout(disarm, confirmMs);
            return;
        }
        disarm();
        await onConfirm();
    });
    return { disarm };
}

function flowMarkup() {
    return `
        <div class="presto-flow delete-account-flow">
            <ol class="presto-steps" aria-label="Delete account progress">
                ${STEP_LABELS.map((label, index) => `<li data-step="${index}">${label}</li>`).join('')}
            </ol>
            <section class="presto-screen" data-delete-screen="0">
                <ul class="presto-howto delete-account-list">
                    ${DELETED_ITEMS.map(item => `<li>${item}</li>`).join('')}
                </ul>
                <div class="presto-actions">
                    <button type="button" class="btn btn-ghost" data-delete-download>Download your data first</button>
                </div>
                <div class="presto-actions">
                    <button type="button" class="btn btn-ghost" data-delete-cancel>Cancel</button>
                    <button type="button" class="btn btn-primary" data-delete-continue>Continue</button>
                </div>
            </section>
            <section class="presto-screen hidden" data-delete-screen="1">
                <div class="presto-actions">
                    <button type="button" class="btn btn-ghost" data-delete-back>Back</button>
                    <button type="button" class="btn btn-primary delete-account-confirm" data-delete-confirm>Delete my account</button>
                </div>
            </section>
        </div>
    `;
}

// Renders the flow into `container`. `onClose` runs on Cancel (the caller
// shows the normal Account pane again). `user` feeds the data download.
export function initDeleteAccountFlow({ container, user, db, onClose = () => {} }) {
    container.innerHTML = flowMarkup();
    const $ = selector => container.querySelector(selector);
    const downloadButton = $('[data-delete-download]');
    const confirmButton = $('[data-delete-confirm]');

    const armed = armTwoTap(confirmButton, {
        label: 'Delete my account',
        onConfirm: async () => {
            confirmButton.disabled = true;
            confirmButton.textContent = 'Deleting…';
            try {
                await Auth.deleteAccount();
            } catch (error) {
                UI.showNotification(error.message || 'Could not delete your account. Please try again.');
                confirmButton.disabled = false;
                confirmButton.textContent = 'Delete my account';
                return;
            }
            try {
                await Auth.signOut();
            } catch (error) {
                console.warn('Sign-out after account deletion failed:', error);
            }
            window.location.href = '/';
        },
    });

    const showStep = index => {
        container.querySelectorAll('[data-delete-screen]').forEach(screen => {
            screen.classList.toggle('hidden', Number(screen.dataset.deleteScreen) !== index);
        });
        container.querySelectorAll('.presto-steps li').forEach(item => {
            const itemIndex = Number(item.dataset.step);
            item.classList.toggle('is-current', itemIndex === index);
            item.classList.toggle('is-done', itemIndex < index);
        });
        if (index === 0) armed.disarm();
    };

    downloadButton.addEventListener('click', async () => {
        if (downloadButton.disabled) return;
        const label = downloadButton.textContent;
        downloadButton.disabled = true;
        downloadButton.textContent = 'Preparing…';
        try {
            await downloadMyData({ db, user });
        } catch (error) {
            console.error('Data download failed:', error);
            UI.showNotification('Could not download your data. Please try again.');
        } finally {
            downloadButton.disabled = false;
            downloadButton.textContent = label;
        }
    });
    $('[data-delete-continue]').addEventListener('click', () => showStep(1));
    $('[data-delete-back]').addEventListener('click', () => showStep(0));
    $('[data-delete-cancel]').addEventListener('click', () => onClose());

    showStep(0);
    return { showStep };
}
