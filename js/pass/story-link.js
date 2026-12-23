import { db } from '../firebase.js';

// A shared Annual Pass: a saved copy of the story's model in passShares/{id}, which anyone with the link
// can open. Nothing is saved until the rider taps Share story link; each rider has one link per year, refreshed
// with their latest numbers every time they share it.

const SHARES = 'passShares';
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(36).padStart(2, '0')).join('').slice(0, 20);

/** Saves (or refreshes) the rider's shared copy of this year's story and returns its link. */
export async function saveStoryLink(model, uid, preview = null, lastId = null) {
    const id = (await findStoryLink(uid, model.YEAR)) || lastId || randomId();   // lastId: a link turned off a moment ago comes back as the same link
    // preview: the link's preview picture as a JPEG data URL, served to apps by the passPage function.
    const doc = { ownerId: uid, year: model.YEAR, model: JSON.stringify(model), updatedAt: Date.now() };
    if (preview) doc.preview = preview;
    await db.collection(SHARES).doc(id).set(doc);
    return `${location.origin}/pass/${id}`;
}

/** The rider's link for this year, if they have shared one. */
export async function findStoryLink(uid, year) {
    const mine = await db.collection(SHARES).where('ownerId', '==', uid).where('year', '==', year).limit(1).get();
    return mine.empty ? null : mine.docs[0].id;
}

/** Turns the link off: the saved copy is deleted, so the link stops working. */
export async function stopStoryLink(id) {
    await db.collection(SHARES).doc(id).delete();
}

/** The shared story behind a link, cleaned so a tampered copy can't put markup or scripts on the page. */
export async function loadStoryLink(id) {
    if (!/^[a-z0-9]{8,40}$/.test(id)) return null;
    const snap = await db.collection(SHARES).doc(id).get();
    if (!snap.exists()) return null;
    try { return cleanModel(JSON.parse(snap.data().model)); } catch { return null; }
}

// The story's own copy marks key words with <b>; nothing else in it is markup. Every string keeps only
// those tags and loses the characters that could open another tag or leave an attribute, and anything
// named a colour must be a hex colour.
const HEX = /^#[0-9a-f]{3,8}$/i;
function cleanString(text, key) {
    if (/colou?r/i.test(key)) return HEX.test(text) ? text : '#5b6472';
    return text.replace(/<(?!\/?b>)[^>]*>?/gi, '').replace(/<(\/?)b>/gi, '\u0001$1\u0002').replace(/[<>"`]/g, '').replace(/\u0001(\/?)\u0002/g, '<$1b>');
}
export function cleanModel(value, key = '') {
    if (typeof value === 'string') return cleanString(value, key);
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'boolean' || value === null) return value;
    if (Array.isArray(value)) return value.map(item => cleanModel(item, key));
    if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [cleanString(k, ''), cleanModel(v, k)]));
    return null;
}
