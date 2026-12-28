// The rider's public links: reading, checking and saving the emoji link, and the admin-only custom link.
import { isAdmin } from '../shared/session.js';
import { db, auth, serverTimestamp } from '../firebase.js';
import { UI } from '../ui-utils.js';
import { Identity } from '../profile/identity.js';
import { UsernameGenerator } from '../profile/username-generator.js';
import { getEmojiUsername } from '../profile/fields.js';
import { clearFirstName } from '../profile/first-name.js';
import { markTripsPublic } from './public-page.js';

/** Reserved under this spelling, or the underscore one older links used. */
export async function isLinkTaken(username) {
    const spellings = [...new Set([username, username.replace(/-/g, '_')])];
    const docs = await Promise.all(spellings.map(name => db.collection('usernames').doc(name).get()));
    return docs.some(existing => existing.exists());
}

// Fills the Emoji link row: the button to choose one, or the link that was saved.
export function syncIdentityRow({ username, emojiUsername }) {
    document.querySelector('.settings-identity-row')?.classList.toggle('is-reserved', Boolean(username));
    const emojis = document.getElementById('emoji-identity-picker');
    if (emojis) emojis.textContent = Identity.toEmojis(emojiUsername);
    const display = document.getElementById('settings-username-display');
    if (display) display.textContent = emojiUsername ? `@${emojiUsername.replace(/_/g, '-')}` : '';
}

/**
 * Saves the link for good, with the rider's first name if they just gave one, and shows the page it opens.
 * Returns 'saved', 'taken', 'exists' (they already have a link) or 'failed'; the last two have already been explained.
 */
export async function reserveUsername(profile, username, displayName = '') {
    const user = auth.currentUser;
    if (!user) return 'failed';

    const usernames = db.collection('usernames');
    const profileRef = db.collection('profiles').doc(user.uid);
    const spellings = [...new Set([username, username.replace(/-/g, '_')])];
    const saved = {
        username,
        emojiUsername: username,
        usernameAliases: [username],
        usernameType: 'emoji',
        isPublic: true,
        ...(displayName && { displayName }),
    };

    let result;
    let current;
    try {
        // One transaction: another tab, or another rider, can't save between the checks and the
        // write, and a failed write can't leave the name reserved.
        result = await db.transaction(async tx => {
            current = (await tx.get(profileRef)).data() || {};
            if (current.username) {
                // Links given out before 2026-12-23 were never reserved, so they don't count.
                const reserved = current.usernameType ? null : await tx.get(usernames.doc(current.username));
                if (!reserved || reserved.data()?.uid === user.uid) return 'exists';
            }
            const docs = await Promise.all(spellings.map(name => tx.get(usernames.doc(name))));
            if (docs.some(existing => existing.exists())) return 'taken';

            tx.set(usernames.doc(username), { uid: user.uid, type: 'emoji', createdAt: serverTimestamp() });
            tx.set(profileRef, { ...saved, updatedAt: serverTimestamp() }, { merge: true });
            return 'saved';
        });
    } catch (error) {
        // Two riders saving at the same moment: the rules refuse the second one.
        if (error?.code === 'permission-denied' && await isLinkTaken(username).catch(() => false)) return 'taken';
        console.error('Username save failed:', error);
        UI.showNotification(error?.code === 'permission-denied'
            ? "Couldn't save your emoji link. Please try again, and contact support if it keeps happening."
            : "Couldn't save your emoji link. Check your connection and try again.");
        return 'failed';
    }

    if (result === 'taken') return result;
    if (result === 'exists') {
        profile.data = { ...profile.data, ...current };
        await profile.syncUI(user.email);
        UI.showNotification('Your emoji link can’t be changed.');
        return result;
    }
    profile.data = { ...profile.data, ...saved };
    if (displayName) clearFirstName(user.uid);
    await markTripsPublic(true);
    await profile.syncUI(user.email);
    return result;
}

export async function reserveCustomUsername(profile, value) {
    const user = auth.currentUser;
    if (!user || !isAdmin()) return;

    const validation = UsernameGenerator.isCustomValid(value);
    if (!validation.valid) {
        UI.showNotification(validation.error);
        return;
    }

    const username = validation.value;
    const currentUsername = profile.data?.username || '';
    if (currentUsername === username) return;

    try {
        const legacyUsername = username.replace(/-/g, '_');
        const usernameDocs = await Promise.all(
            [...new Set([username, legacyUsername])].map(candidate => db.collection('usernames').doc(candidate).get()),
        );
        const occupiedByOtherUser = usernameDocs.some(existing => existing.exists() && existing.data()?.uid !== user.uid);
        if (occupiedByOtherUser) {
            UI.showNotification('That username is already in use. Choose another.');
            return;
        }

        const emojiUsername = getEmojiUsername(profile.data || {}) || currentUsername;
        const aliases = [...new Set([
            ...(profile.data?.usernameAliases || []),
            emojiUsername,
            currentUsername,
        ].filter(Boolean))];

        const batch = db.batch();
        batch.set(db.collection('usernames').doc(username), {
            uid: user.uid,
            type: 'custom',
            createdAt: serverTimestamp(),
        });
        batch.set(db.collection('profiles').doc(user.uid), {
            username,
            emojiUsername,
            usernameAliases: aliases,
            usernameType: 'custom',
            updatedAt: serverTimestamp(),
        }, { merge: true });
        await batch.commit();

        profile.data = { ...profile.data, username, emojiUsername, usernameAliases: aliases, usernameType: 'custom' };
        await profile.syncUI(user.email);
        UI.showNotification('Custom link saved.', 'success');
    } catch (error) {
        console.error('Custom username save failed:', error);
        UI.showNotification("Couldn't save that username. Please try again.");
    }
}
