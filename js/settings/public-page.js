// Whether other people can open the rider's page. The profile decides; every trip carries a copy.
import { db, auth } from '../firebase.js';
import { UI } from '../ui-utils.js';

/** Marks every trip to match the page. A failure is explained, not thrown. */
export async function markTripsPublic(isPublic) {
    try {
        const user = auth.currentUser;
        const tripsSnap = await db.collection('trips').where('userId', '==', user.uid).get();
        for (let start = 0; start < tripsSnap.docs.length; start += 500) {
            const batch = db.batch();
            tripsSnap.docs.slice(start, start + 500).forEach(doc => {
                batch.update(doc.ref, { isPublic });
            });
            await batch.commit();
        }
    } catch (error) {
        console.error('Trip sync failed:', error);
        UI.showNotification('Failed to sync trips: ' + error.message);
    }
}

/** Shows or hides the page. False when it couldn't be saved. */
export async function setPagePublic(profile, isPublic) {
    if (!await profile.updateSetting('isPublic', isPublic)) return false;
    await markTripsPublic(isPublic);
    return true;
}
