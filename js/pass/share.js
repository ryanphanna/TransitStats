import { UI } from '../ui-utils.js';
import { PICTURES, loadPictureFonts, renderPicture } from './pictures.js';

const $ = id => document.getElementById(id);
const toBlob = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The picture could not be made'))), 'image/png'));

// The picture goes to the share sheet when the browser can share files, and is saved as a PNG otherwise.
async function sharePicture(model, id) {
    await loadPictureFonts();
    const blob = await toBlob(renderPicture(model, id));
    const name = `transitstats-${model.YEAR}-${id}.png`;
    const file = new File([blob], name, { type: 'image/png' });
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

/** The Share button on the last screen and the picker of the three pictures it opens. */
export function initShare(model) {
    const button = $('shareBtn'), picker = $('sharePicker'), list = $('shareList');
    let thumbsDrawn = false, busy = false;

    // Taps here are not taps on the story: no prev/next, no hold-to-pause.
    for (const el of [button, picker]) {
        for (const type of ['pointerdown', 'pointerup', 'click']) el.addEventListener(type, e => e.stopPropagation());
    }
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
                try { await sharePicture(model, id); close(); }
                catch (error) { console.error('Annual Pass share failed:', error); UI.showNotification('The picture could not be shared. Try again.'); }
                finally { busy = false; item.disabled = false; }
            });
            list.appendChild(item);
        }
    };
    button.addEventListener('click', () => (!isOpen() ? open().catch(error => { console.error(error); UI.showNotification('The pictures could not be made. Try again.'); }) : close()));
    picker.addEventListener('click', e => { if (e.target === picker) close(); });
    addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
}
