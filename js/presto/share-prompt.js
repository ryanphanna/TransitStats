// After an import: offers to make a still-private profile public. Nothing changes without a press.
import { Profile } from '../profile/profile.js';
import { setPagePublic } from '../settings/public-page.js';
import { initEmojiLinkFlow } from '../settings/emoji-link-flow.js';
import { profileOrigin, renderProfileLink } from '../settings/profile-tab.js';

const MARKUP = `
    <div data-share-ask>
        <h2 class="presto-title" id="import-share-title">Want to share your map?</h2>
        <p class="presto-lede">Make your profile public and anyone with the link can see your map and totals, never individual trips.</p>
        <div class="import-share-actions">
            <button type="button" class="btn btn-primary" data-share-yes>Make it public</button>
            <button type="button" class="btn btn-link" data-share-no>Not now</button>
        </div>
    </div>
    <div class="hidden" data-share-flow></div>
    <div class="settings-public-profile-group hidden" data-share-done>
        <h2 class="presto-title">Public page</h2>
        <div class="settings-profile-link-slot" data-share-link></div>
    </div>`;

export function createSharePrompt({
    container, user, afterDismiss = () => {},
    profile = Profile, publish = setPagePublic, linkDeps = {},
}) {
    let dismissed = false;
    let turn = 0; // a hide() while the profile loads cancels that offer

    const hide = () => {
        turn += 1;
        container.classList.add('hidden');
        container.innerHTML = '';
    };

    const offer = async () => {
        if (dismissed) return;
        hide();
        const mine = turn;
        await profile.load(user);
        if (mine !== turn || !profile.data || profile.data.isPublic) return;

        container.innerHTML = MARKUP;
        const $ = selector => container.querySelector(selector);
        const ask = $('[data-share-ask]');
        const flow = $('[data-share-flow]');
        const yes = $('[data-share-yes]');

        const showLink = () => {
            ask.classList.add('hidden');
            flow.classList.add('hidden');
            $('[data-share-done]').classList.remove('hidden');
            renderProfileLink($('[data-share-link]'), profile.data.username, profile);
            $('[data-share-link] a')?.focus();
        };

        // No link yet means no page to show: the same three steps Settings opens.
        const chooseLink = () => {
            ask.classList.add('hidden');
            flow.classList.remove('hidden');
            initEmojiLinkFlow({
                ...linkDeps,
                container: flow,
                profile,
                origin: profileOrigin(),
                onClose: () => {
                    if (profile.data?.isPublic) {
                        showLink();
                        return;
                    }
                    flow.classList.add('hidden');
                    flow.innerHTML = '';
                    ask.classList.remove('hidden');
                    yes.focus();
                },
            });
            flow.querySelector('.emoji-link-slot')?.focus();
        };

        yes.addEventListener('click', async () => {
            if (!profile.data.username) {
                chooseLink();
                return;
            }
            yes.disabled = true;
            const saved = await publish(profile, true); // explains its own failure
            yes.disabled = false;
            if (mine !== turn) return;
            if (saved) showLink();
            else yes.focus(); // disabling it dropped the focus
        });
        $('[data-share-no]').addEventListener('click', () => {
            dismissed = true;
            hide();
            afterDismiss();
        });
        container.classList.remove('hidden');
    };

    return { offer, hide };
}
