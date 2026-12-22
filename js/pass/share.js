import { UI } from '../ui-utils.js';
import { PICTURES, loadPictureFonts, renderPicture } from './pictures.js';
import { saveStoryLink } from './story-link.js';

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
        button.textContent = 'Get yours';
        for (const type of ['pointerdown', 'pointerup']) button.addEventListener(type, e => e.stopPropagation());
        button.addEventListener('click', e => { e.stopPropagation(); location.href = '/'; });
        return;
    }

    // The link is made only when the rider taps it: nothing about their story is public before that.
    const linkBtn = $('shareLink');
    linkBtn.hidden = !uid;
    linkBtn.addEventListener('click', async () => {
        linkBtn.disabled = true;
        try {
            const url = await saveStoryLink(friendModel || model, uid);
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
        for (const { id, label } of PICTURES) {
            const item = document.createElement('button');
            item.type = 'button'; item.className = 'shareItem'; item.setAttribute('aria-label', `Share the ${label.toLowerCase()} picture`);
            item.appendChild(renderPicture(model, id, 270));
            item.addEventListener('click', async () => {
                if (busy) return;
                busy = true; item.disabled = true;
                try { await openPreview(id, label); }
                catch (error) { console.error('Annual Pass picture failed:', error); UI.showNotification('The picture could not be made. Try again.'); }
                finally { busy = false; item.disabled = false; }
            });
            list.appendChild(item);
        }
    };
    button.addEventListener('click', () => (!isOpen() ? open().catch(error => { console.error(error); UI.showNotification('The pictures could not be made. Try again.'); }) : close()));
    picker.addEventListener('click', e => { if (e.target === picker) close(); });
    addEventListener('keydown', e => { if (e.key !== 'Escape') return; if (!preview.hidden) closePreview(); else close(); });
}
