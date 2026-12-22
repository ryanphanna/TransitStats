import { profileAddress } from '../shared/short-links.js';
import { UI } from '../ui-utils.js';
import { getPublicProfileUrl } from '../shared/function-urls.js';
import { PICTURES, loadPictureFonts, renderPicture, renderLinkPreview } from './pictures.js';
import { findStoryLink, saveStoryLink, stopStoryLink } from './story-link.js';
import { endScreen } from './end-screen.js';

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
 * What the end screen offers: the share pictures, a link to the story and the way to the profile. On someone
 * else's shared story it's "Get yours" and their profile, which also sit along the bottom of the last screen.
 */
export function initShare(model, { uid = null, shared = false, friendModel = null } = {}) {
    if (shared) {
        // The date goes to the top, and the bottom of the last screen gets the way in (Get yours) and, for a
        // public profile, the way to the rider.
        $('topDate').textContent = model.through || '';
        const foot = document.querySelector('.s4 .foot');
        const get = document.createElement('a');
        get.className = 'storyBtn primary'; get.href = '/'; get.textContent = 'Get yours';
        foot.replaceChildren(get);
        foot.classList.add('actions');
        for (const type of ['pointerdown', 'pointerup', 'click']) foot.addEventListener(type, e => e.stopPropagation());
        if (model.profileUser) showProfileLink(model, foot).catch(error => console.error('Profile link check failed:', error));
        endScreen(blankPicture(model), () => [...foot.querySelectorAll('.storyBtn')].map(b => b.cloneNode(true)));
        return;
    }
    const shareLink = uid ? storyLinkButton(model, { uid, friendModel }) : null;
    endScreen(pictureRow(model), () => {
        const out = shareLink ? [shareLink] : [];
        if (model.profileUser) {
            const link = document.createElement('a');
            link.className = 'storyBtn'; link.href = `/user/${encodeURIComponent(model.profileUser)}`; link.textContent = 'See your profile';
            out.push(link);
        }
        return out;
    });
}

// "Share story link". The link is made only when the rider taps it: nothing about their story is public
// before that. Once there is one, Stop sharing turns it off (two taps, like every other destructive button).
function storyLinkButton(model, { uid, friendModel }) {
    const linkBtn = document.createElement('button'), stopBtn = $('stopShare');
    linkBtn.type = 'button'; linkBtn.className = 'storyBtn primary'; linkBtn.textContent = 'Share story link';
    let linkId = null, armTimer = 0;
    const showStop = id => { linkId = id; stopBtn.hidden = !id; stopBtn.classList.remove('armed'); stopBtn.textContent = 'Stop sharing your link'; };
    findStoryLink(uid, model.YEAR).then(showStop).catch(error => console.error('Annual Pass link check failed:', error));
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
    return linkBtn;
}

/** The end of someone else's story: one share picture with "Your stats here", which goes where Get yours does. */
const blankPicture = model => async (into, shownWidth) => {
    await loadPictureFonts();
    const link = document.createElement('a');
    link.className = 'endPic shareItem'; link.href = '/'; link.setAttribute('aria-label', 'Get your own Annual Pass');
    link.appendChild(renderPicture(model, 'blank', Math.min(1080, Math.ceil(shownWidth * (devicePixelRatio || 1)))));
    into.appendChild(link);
};

/** The share pictures: tap one to see it full size, or its corner icon to share it straight away. */
function pictureRow(model) {
    let busy = false;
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
        try { await sharePicture(previewFile); closePreview(); }
        catch (error) { console.error('Annual Pass share failed:', error); UI.showNotification('The picture could not be shared. Try again.'); }
    });
    addEventListener('keydown', e => { if (e.key === 'Escape' && !preview.hidden) closePreview(); });

    // The full-size files are made ahead, so an icon can open the share sheet straight from the tap.
    const files = new Map();
    const readyFile = id => {
        if (!files.has(id)) files.set(id, pictureFile(model, id).then(({ file }) => file).catch(error => { files.delete(id); throw error; }));
        return files.get(id);
    };
    const shareIcon = (id, label) => {
        const icon = document.createElement('button');
        icon.type = 'button'; icon.className = 'endPicShare'; icon.setAttribute('aria-label', `Share the ${label.toLowerCase()} picture now`);
        icon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3.5M7.5 7.5L12 3.5l4.5 4M8 11H5.5v9.5h13V11H16"/></svg>';
        icon.addEventListener('click', async () => {
            if (busy) return;
            busy = true;
            try { await sharePicture(await readyFile(id)); }
            catch (error) { console.error('Annual Pass share failed:', error); UI.showNotification('The picture could not be shared. Try again.'); }
            finally { busy = false; }
        });
        return icon;
    };
    // Drawn at the size it shows on this screen (times its pixel density), so it's sharp, not stretched.
    return async (into, shownWidth) => {
        await loadPictureFonts();
        const width = Math.min(1080, Math.ceil(shownWidth * (devicePixelRatio || 1)));
        for (const { id, label } of PICTURES) {
            const item = document.createElement('button');
            item.type = 'button'; item.className = 'shareItem'; item.setAttribute('aria-label', `Open the ${label.toLowerCase()} picture`);
            item.appendChild(renderPicture(model, id, width));
            item.addEventListener('click', async () => {
                if (busy) return;
                busy = true; item.disabled = true;
                try { await openPreview(id, label); }
                catch (error) { console.error('Annual Pass picture failed:', error); UI.showNotification('The picture could not be made. Try again.'); }
                finally { busy = false; item.disabled = false; }
            });
            const frame = document.createElement('div');
            frame.className = 'endPic'; frame.append(item, shareIcon(id, label));
            into.appendChild(frame);
        }
        for (const { id } of PICTURES) await readyFile(id).catch(() => {});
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
