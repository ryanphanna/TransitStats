import { profileAddress } from '../shared/short-links.js';
import { UI } from '../ui-utils.js';
import { getPublicProfileUrl } from '../shared/function-urls.js';
import { PICTURES, loadPictureFonts, renderPicture, renderLinkPreview } from './pictures.js';
import { findStoryLink, saveStoryLink, stopStoryLink } from './story-link.js';
import { ctx } from './ctx.js';
import { go } from './story.js';

const $ = id => document.getElementById(id);
const toBlob = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The picture could not be made'))), 'image/png'));

/** The full-size picture as a file, made ahead so Share can open the share sheet straight from the tap. */
async function pictureFile(model, id) {
    await loadPictureFonts();
    const canvas = renderPicture(model, id), blob = await toBlob(canvas);
    return { canvas, file: new File([blob], `transitstats-${model.YEAR}-${id}.png`, { type: 'image/png' }) };
}

// The picture goes to the share sheet when the browser can share files, and is saved as a PNG otherwise.
async function sharePicture(file) {
    const blob = file, name = file.name;
    if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file] }); } catch (error) { if (error?.name !== 'AbortError') throw error; }
        return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = name;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * The Share button on the last screen and the sheet it opens: a link to the story, and the pictures.
 * On someone else's shared story the button is "Get yours" and leads to the homepage instead.
 */
export function initShare(model, { uid = null, shared = false, friendModel = null } = {}) {
    const button = $('shareBtn'), picker = $('sharePicker'), list = $('shareList');
    let thumbsDrawn = false, busy = false;
    if (shared) {
        // Someone else's story: the date takes the Share button's place at the top, and the bottom of the
        // last screen gets the way in (Get yours) and, for a public profile, the way to the rider.
        button.hidden = true;
        $('topDate').textContent = model.through || '';
        const foot = document.querySelector('.s4 .foot');
        const get = document.createElement('a');
        get.className = 'storyBtn primary'; get.href = '/'; get.textContent = 'Get yours';
        foot.replaceChildren(get);
        foot.classList.add('actions');
        for (const type of ['pointerdown', 'pointerup', 'click']) foot.addEventListener(type, e => e.stopPropagation());
        if (model.profileUser) showProfileLink(model, foot).catch(error => console.error('Profile link check failed:', error));
        endScreen(null, () => [...foot.querySelectorAll('.storyBtn')].map(b => b.cloneNode(true)));
        return;
    }

    // The link is made only when the rider taps it: nothing about their story is public before that.
    // Once there is one, Stop sharing turns it off (two taps, like every other destructive button).
    const linkBtn = $('shareLink'), stopBtn = $('stopShare');
    linkBtn.hidden = !uid;
    let linkId = null, armTimer = 0;
    const showStop = id => { linkId = id; stopBtn.hidden = !id; stopBtn.classList.remove('armed'); stopBtn.textContent = 'Stop sharing your link'; };
    if (uid) findStoryLink(uid, model.YEAR).then(showStop).catch(error => console.error('Annual Pass link check failed:', error));
    stopBtn.addEventListener('click', async () => {
        if (!stopBtn.classList.contains('armed')) {
            stopBtn.classList.add('armed'); stopBtn.textContent = 'Tap again to stop sharing';
            clearTimeout(armTimer); armTimer = setTimeout(() => showStop(linkId), 3000);
            return;
        }
        clearTimeout(armTimer); stopBtn.disabled = true;
        try { await stopStoryLink(linkId); showStop(null); UI.showNotification('Your link no longer works.'); }
        catch (error) { console.error('Annual Pass stop sharing failed:', error); UI.showNotification('Sharing could not be stopped. Try again.'); showStop(linkId); }
        finally { stopBtn.disabled = false; }
    });
    linkBtn.addEventListener('click', async () => {
        linkBtn.disabled = true;
        try {
            const shared = friendModel || model;
            let preview = null;
            try { await loadPictureFonts(); preview = renderLinkPreview(shared).toDataURL('image/jpeg', .82); } catch (error) { console.error('Link preview failed:', error); }
            const url = await saveStoryLink(shared, uid, preview && preview.length < 400000 ? preview : null);
            showStop(url.split('/').pop());
            if (navigator.share) {
                try { await navigator.share({ url, title: `My ${model.YEAR} on transit` }); } catch (error) { if (error?.name !== 'AbortError') throw error; }
            } else {
                await navigator.clipboard.writeText(url);
                UI.showNotification('Link copied.');
            }
        } catch (error) {
            console.error('Annual Pass link failed:', error);
            UI.showNotification('The link could not be made. Try again.');
        } finally { linkBtn.disabled = false; }
    });

    // Taps here are not taps on the story: no prev/next, no hold-to-pause.
    for (const el of [button, picker]) {
        for (const type of ['pointerdown', 'pointerup', 'click']) el.addEventListener(type, e => e.stopPropagation());
    }
    // Tapping a picture shows it full size, with Share and Back under it.
    // The picture is shown as its own canvas: the site's security rules don't allow blob: images.
    const preview = $('sharePreview'), previewPic = $('sharePreviewPic');
    let previewFile = null;
    for (const type of ['pointerdown', 'pointerup', 'click']) preview.addEventListener(type, e => e.stopPropagation());
    const closePreview = () => {
        preview.classList.remove('open');
        setTimeout(() => { if (!preview.classList.contains('open')) preview.hidden = true; }, 260);
    };
    const openPreview = async (id, label) => {
        const { canvas, file } = await pictureFile(model, id);
        previewFile = file;
        canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', `The ${label.toLowerCase()} picture`);
        previewPic.replaceChildren(canvas);
        preview.hidden = false;
        void preview.offsetWidth;
        preview.classList.add('open');
    };
    $('sharePreviewBack').addEventListener('click', closePreview);
    $('sharePreviewShare').addEventListener('click', async () => {
        if (!previewFile) return;
        try { await sharePicture(previewFile); closePreview(); close(); }
        catch (error) { console.error('Annual Pass share failed:', error); UI.showNotification('The picture could not be shared. Try again.'); }
    });

    // The panel slides up over a fading backdrop, and back down on close.
    let hideTimer = 0;
    const isOpen = () => picker.classList.contains('open');
    const close = () => {
        if (!isOpen()) return;
        picker.classList.remove('open');
        hideTimer = setTimeout(() => { picker.hidden = true; }, 320);
    };
    const open = async () => {
        clearTimeout(hideTimer);
        picker.hidden = false;
        void picker.offsetWidth; // start from the closed state so the slide runs
        picker.classList.add('open');
        if (thumbsDrawn) return;
        thumbsDrawn = true;
        await loadPictureFonts();
        await pictureButtons(list, list.getBoundingClientRect().width / PICTURES.length);
    };
    // The share pictures as buttons; tapping one opens it full size with Share and Back.
    // Drawn at the size it shows on this screen (times its pixel density), so it's sharp, not stretched.
    const pictureButtons = async (into, shownWidth = 120) => {
        await loadPictureFonts();
        const width = Math.min(1080, Math.ceil(shownWidth * (devicePixelRatio || 1)));
        for (const { id, label } of PICTURES) {
            const item = document.createElement('button');
            item.type = 'button'; item.className = 'shareItem'; item.setAttribute('aria-label', `Share the ${label.toLowerCase()} picture`);
            item.appendChild(renderPicture(model, id, width));
            item.addEventListener('click', async () => {
                if (busy) return;
                busy = true; item.disabled = true;
                try { await openPreview(id, label); }
                catch (error) { console.error('Annual Pass picture failed:', error); UI.showNotification('The picture could not be made. Try again.'); }
                finally { busy = false; item.disabled = false; }
            });
            into.appendChild(item);
        }
    };
    endScreen(pictureButtons, () => {
        const out = [];
        // The same link as the share sheet's "Share a link to your story".
        if (uid) {
            const share = document.createElement('button');
            share.type = 'button'; share.className = 'storyBtn primary'; share.textContent = 'Share your story';
            share.addEventListener('click', () => linkBtn.click());
            out.push(share);
        }
        if (model.profileUser) {
            const link = document.createElement('a');
            link.className = 'storyBtn'; link.href = `/user/${encodeURIComponent(model.profileUser)}`; link.textContent = 'See your profile';
            out.push(link);
        }
        return out;
    });
    button.addEventListener('click', () => (!isOpen() ? open().catch(error => { console.error(error); UI.showNotification('The pictures could not be made. Try again.'); }) : close()));
    picker.addEventListener('click', e => { if (e.target === picker) close(); });
    addEventListener('keydown', e => { if (e.key !== 'Escape') return; if (!preview.hidden) closePreview(); else close(); });
}

// The end screen: when the last screen's bar fills, the share pictures (the rider's own story only) and
// the ways on (the profile, Get yours on a shared story) come up over it, with Watch again.
function endScreen(pictures, links) {
    const end = $('passEnd'), pics = $('endPics'), actions = $('endActions');
    for (const type of ['pointerdown', 'pointerup', 'click']) end.addEventListener(type, e => e.stopPropagation());
    let drawn = false;
    pics.hidden = !pictures;
    // Touch swipes scroll the row natively; a mouse wheel and a mouse drag scroll it sideways too.
    pics.addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { pics.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    let drag = null;
    pics.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') drag = { x: e.clientX, left: pics.scrollLeft, moved: false }; });
    addEventListener('pointermove', e => { if (!drag) return; const dx = e.clientX - drag.x; if (Math.abs(dx) > 4) { drag.moved = true; pics.style.scrollSnapType = 'none'; } pics.scrollLeft = drag.left - dx; });
    // Capture phase: the end screen stops pointerup from bubbling to the story.
    addEventListener('pointerup', () => { if (!drag) return; const moved = drag.moved; drag = null; pics.style.scrollSnapType = ''; if (moved) pics.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); }, { capture: true, once: true }); }, true);
    ctx.onEnd = async () => {
        const again = document.createElement('button');
        again.type = 'button'; again.className = 'storyBtn'; again.textContent = 'Watch again';
        again.addEventListener('click', () => { end.classList.remove('open'); end.hidden = true; go(0); });
        actions.replaceChildren(again, ...links());
        end.hidden = false; void end.offsetWidth; end.classList.add('open');
        if (pictures && !drawn) {
            drawn = true;
            try { await pictures(pics, pics.getBoundingClientRect().width * .75); } catch (error) { console.error('Annual Pass end pictures failed:', error); pics.hidden = true; }
        }
    };
}

// On a shared story, a button to the rider's profile, checked when the story is opened: if they have
// made their profile private since, only Get yours shows.
async function showProfileLink(model, foot) {
    const user = model.profileUser;
    const res = await fetch(`${getPublicProfileUrl()}?user=${encodeURIComponent(user)}`);
    if (!res.ok) return;
    const link = document.createElement('a');
    link.className = 'storyBtn';
    link.href = `/user/${encodeURIComponent(user)}`;
    link.textContent = model.NAME ? `See ${model.NAME}'s profile` : 'See their profile';
    foot.prepend(link);
}
