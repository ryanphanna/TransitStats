// Settings → Profile → "Choose your link": pick three emojis, confirm (with a first name, if there
// isn't one yet, since the page is titled with it), then get the link.
// Uses the PRESTO importer's stepper look, like the delete account flow.
import { UI } from '../ui-utils.js';
import { Identity } from '../profile/identity.js';
import { checkFirstName, NAME_MAX_LENGTH, nameProblem } from '../shared/name-filter.js';
import { copyLink } from '../shared/share-panel.js';
import { isLinkTaken, reserveUsername } from './identity-picker.js';

const STEP_LABELS = ['Pick', 'Confirm', 'Done'];
export const TAKEN_MESSAGE = 'That one’s taken. Swap an emoji and try again.';

function previewMarkup(extra = '') {
    return `
                <div class="emoji-link-preview">
                    <p class="emoji-link-emojis" data-link-emojis></p>
                    <p class="emoji-link-url" data-link-url></p>${extra}
                </div>`;
}

function flowMarkup() {
    return `
        <div class="presto-flow emoji-link-flow">
            <ol class="presto-steps" aria-label="Emoji link progress">
                ${STEP_LABELS.map((label, index) => `<li data-step="${index}">${label}</li>`).join('')}
            </ol>
            <section class="presto-screen" data-link-screen="0">
                <div class="emoji-link-slots">
                    ${[0, 1, 2].map(index => `<button type="button" class="emoji-link-slot" data-slot="${index}"></button>`).join('')}
                </div>
                <p class="emoji-link-status" data-link-status role="status"></p>
                <div class="emoji-link-grid">
                    ${Identity.getLibrary().map(({ key, emoji }) => `<button type="button" class="emoji-link-item" data-key="${key}" aria-label="${key}">${emoji}</button>`).join('')}
                </div>
                <div class="presto-actions">
                    <button type="button" class="btn btn-ghost" data-link-cancel>Cancel</button>
                    <button type="button" class="btn btn-primary" data-link-continue>Continue</button>
                </div>
            </section>
            <section class="presto-screen hidden" data-link-screen="1">${previewMarkup(`
                    <p class="emoji-link-note">Anyone with this link can see your page.</p>
                    <p class="emoji-link-note">The link can’t be changed later.</p>
                    <div class="emoji-link-name hidden" data-link-name>
                        <label for="emoji-link-name">First name, shown on your page</label>
                        <input type="text" id="emoji-link-name" maxlength="${NAME_MAX_LENGTH}" autocomplete="given-name">
                        <p class="emoji-link-status is-taken" data-link-name-status role="status"></p>
                    </div>`)}
                <div class="presto-actions">
                    <button type="button" class="btn btn-ghost" data-link-back>Back</button>
                    <button type="button" class="btn btn-primary" data-link-save>Save link</button>
                </div>
            </section>
            <section class="presto-screen hidden" data-link-screen="2">${previewMarkup()}
                <div class="presto-actions">
                    <button type="button" class="btn btn-ghost" data-link-copy>Copy link</button>
                    <button type="button" class="btn btn-primary" data-link-done>Done</button>
                </div>
            </section>
        </div>
    `;
}

/** Renders the flow into `container`. `onClose` runs on Cancel, Done, and when they turn out to have a link already. */
export function initEmojiLinkFlow({
    container, profile, origin, onClose = () => {},
    isTaken = isLinkTaken, reserve = reserveUsername, // swapped only by the dev-only sample
}) {
    container.innerHTML = flowMarkup();
    const $ = selector => container.querySelector(selector);
    const slots = [...container.querySelectorAll('.emoji-link-slot')];
    const items = [...container.querySelectorAll('.emoji-link-item')];
    const status = $('[data-link-status]');
    const continueButton = $('[data-link-continue]');
    const saveButton = $('[data-link-save]');

    const nameInput = $('#emoji-link-name');
    const nameStatus = $('[data-link-name-status]');
    const needsName = !profile.getDisplayName();
    $('[data-link-name]').classList.toggle('hidden', !needsName);

    const picked = [null, null, null];
    let active = 0; // the slot the next emoji goes in
    let check = 0; // only the newest availability check counts

    const slug = () => Identity.toSlug(picked);
    const address = () => `${origin.replace(/^https?:\/\//, '')}/user/${slug()}`;
    const setStatus = (message, state = '') => {
        status.textContent = message;
        status.classList.toggle('is-free', state === 'free');
        status.classList.toggle('is-taken', state === 'taken');
        continueButton.disabled = state !== 'free';
    };

    const showStep = index => {
        container.querySelectorAll('[data-link-screen]').forEach(screen => {
            screen.classList.toggle('hidden', Number(screen.dataset.linkScreen) !== index);
        });
        container.querySelectorAll('.presto-steps li').forEach(item => {
            const itemIndex = Number(item.dataset.step);
            item.classList.toggle('is-current', itemIndex === index);
            item.classList.toggle('is-done', itemIndex < index);
        });
        if (index === 0) return;
        container.querySelectorAll('[data-link-emojis]').forEach(el => { el.textContent = Identity.toEmojis(slug()); });
        container.querySelectorAll('[data-link-url]').forEach(el => { el.textContent = address(); });
    };

    const renderPicks = () => {
        slots.forEach((slot, index) => {
            slot.textContent = Identity.LIBRARY[picked[index]] || '+';
            slot.classList.toggle('is-active', index === active);
            slot.setAttribute('aria-label', `Emoji ${index + 1}: ${picked[index] || 'not picked'}`);
        });
        items.forEach(item => { item.disabled = picked.includes(item.dataset.key); });
    };

    const checkLink = async () => {
        const current = ++check;
        if (!picked.every(Boolean)) {
            setStatus('Pick three emojis.');
            return;
        }
        const link = address();
        setStatus(link);
        try {
            const taken = await isTaken(slug());
            if (current !== check) return;
            if (taken) setStatus(TAKEN_MESSAGE, 'taken');
            else setStatus(`${link} is free`, 'free');
        } catch (error) {
            if (current !== check) return;
            console.error('Emoji link check failed:', error);
            setStatus('Couldn’t check that link. Check your connection, then swap an emoji.', 'taken');
        }
    };

    slots.forEach((slot, index) => slot.addEventListener('click', () => {
        active = index;
        renderPicks();
    }));
    items.forEach(item => item.addEventListener('click', () => {
        picked[active] = item.dataset.key;
        // On to the next empty slot; once all three are full, another tap swaps the same one.
        const empty = picked.indexOf(null);
        if (empty !== -1) active = empty;
        renderPicks();
        void checkLink();
    }));

    $('[data-link-cancel]').addEventListener('click', () => onClose());
    $('[data-link-done]').addEventListener('click', () => onClose());
    $('[data-link-back]').addEventListener('click', () => showStep(0));
    continueButton.addEventListener('click', () => showStep(1));
    nameInput.addEventListener('input', () => { nameStatus.textContent = ''; });
    nameInput.addEventListener('keydown', event => { if (event.key === 'Enter') saveButton.click(); });
    saveButton.addEventListener('click', async () => {
        const checked = needsName ? checkFirstName(nameInput.value) : { ok: true, name: '' };
        if (!checked.ok) {
            nameStatus.textContent = nameProblem(checked.reason);
            nameInput.focus();
            return;
        }
        saveButton.disabled = true;
        saveButton.textContent = 'Saving…';
        $('[data-link-back]').disabled = true;
        const result = await reserve(profile, slug(), checked.name);
        saveButton.disabled = false;
        saveButton.textContent = 'Save link';
        $('[data-link-back]').disabled = false;
        if (result === 'saved') showStep(2);
        if (result === 'exists') onClose();
        if (result === 'taken') {
            showStep(0);
            setStatus(TAKEN_MESSAGE, 'taken');
        }
    });
    $('[data-link-copy]').addEventListener('click', () => copyLink({
        url: `${origin}/user/${slug()}`,
        title: `${profile.getDisplayName() || 'My'} TransitStats`,
        notify: UI.showNotification,
    }));

    renderPicks();
    void checkLink();
    showStep(0);
}
