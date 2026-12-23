import { profileAddress } from '../shared/short-links.js';
import { UI } from '../ui-utils.js';
import { getPublicProfileUrl } from '../shared/function-urls.js';
import { endScreen } from './end-screen.js';
import { PICTURES, loadPictureFonts, renderPicture, renderLinkPreview } from './pictures.js';
import { findStoryLink, saveStoryLink, stopStoryLink } from './story-link.js';

const LINKS = { find: findStoryLink, save: saveStoryLink, stop: stopStoryLink };

const $ = id => document.getElementById(id);
const toBlob = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The picture could not be made'))), 'image/png'));

/** The full-size picture as a file, made ahead so Share can open the share sheet straight from the tap. */
async function pictureFile(model, id) {
    await loadPictureFonts();
    const blob = await toBlob(renderPicture(model, id));
    return new File([blob], `transitstats-${model.YEAR}-${id}.png`, { type: 'image/png' });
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
export function initShare(model, { uid = null, shared = false, friendModel = null, links = LINKS } = {}) {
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
    const shareLink = uid ? storyLinkButton(model, { uid, friendModel, links }) : null;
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

// "Share story link". The link is made only when the rider taps it: nothing about their story is public before
// that. Once there is one, the settings button beside the replay icon has a switch that turns it off, and back on.
function storyLinkButton(model, { uid, friendModel, links }) {
    const linkBtn = document.createElement('button'), gear = $('endSettings'), menu = $('endMenu'), toggle = $('linkOn');
    linkBtn.type = 'button'; linkBtn.className = 'storyBtn primary'; linkBtn.textContent = 'Share story link';
    let linkId = null;   // kept while the switch is off, so turning it back on brings back the same link
    const showLink = (id, on) => { linkId = id; gear.hidden = !id; toggle.checked = on; };
    const openMenu = open => { menu.hidden = !open; gear.setAttribute('aria-expanded', String(open)); };
    links.find(uid, model.YEAR).then(id => showLink(id, !!id)).catch(error => console.error('Annual Pass link check failed:', error));
    gear.addEventListener('click', () => openMenu(menu.hidden));
    $('passEnd').addEventListener('click', e => { if (!menu.hidden && !e.target.closest('#endMenu, #endSettings')) openMenu(false); });
    addEventListener('keydown', e => { if (e.key === 'Escape') openMenu(false); });
    const save = async () => {
        const shared = friendModel || model;
        let preview = null;
        try { await loadPictureFonts(); preview = renderLinkPreview(shared).toDataURL('image/jpeg', .82); } catch (error) { console.error('Link preview failed:', error); }
        const url = await links.save(shared, uid, preview && preview.length < 400000 ? preview : null, linkId);
        showLink(url.split('/').pop(), true);
        return url;
    };
    toggle.addEventListener('change', async () => {
        const on = toggle.checked;
        toggle.disabled = linkBtn.disabled = true;
        try { if (on) await save(); else await links.stop(linkId); }
        catch (error) { console.error('Annual Pass link switch failed:', error); toggle.checked = !on; UI.showNotification(`Your link could not be turned ${on ? 'on' : 'off'}. Try again.`); }
        finally { toggle.disabled = linkBtn.disabled = false; }
    });
    linkBtn.addEventListener('click', async () => {
        linkBtn.disabled = toggle.disabled = true;
        try {
            const url = await save();
            if (navigator.share) {
                try { await navigator.share({ url, title: `My ${model.YEAR} on transit` }); } catch (error) { if (error?.name !== 'AbortError') throw error; }
            } else {
                await navigator.clipboard.writeText(url);
                UI.showNotification('Link copied.');
            }
        } catch (error) {
            console.error('Annual Pass link failed:', error);
            UI.showNotification('The link could not be made. Try again.');
        } finally { linkBtn.disabled = toggle.disabled = false; }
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

/** The share pictures, each with an icon that shares it. */
function pictureRow(model) {
    let busy = false;
    // The full-size files are made ahead, so an icon can open the share sheet straight from the tap.
    const files = new Map();
    const readyFile = id => {
        if (!files.has(id)) files.set(id, pictureFile(model, id).catch(error => { files.delete(id); throw error; }));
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
            const item = document.createElement('div');
            item.className = 'shareItem'; item.setAttribute('role', 'img'); item.setAttribute('aria-label', `The ${label.toLowerCase()} picture`);
            item.appendChild(renderPicture(model, id, width));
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
