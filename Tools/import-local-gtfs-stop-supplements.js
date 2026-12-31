/**
 * Import the verified local-GTFS stop supplements into the normalized stop
 * library. Raw trip documents are never touched.
 *
 * Usage:
 *   node Tools/import-local-gtfs-stop-supplements.js          # dry run
 *   node Tools/import-local-gtfs-stop-supplements.js --apply
 */
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { normalCaps } = require('../functions/lib/stop-names');

const KEY_PATH = require('os').homedir() + '/Developer/Credentials/Firebase for TransitStats.json';
const APPLY = process.argv.includes('--apply');

initializeApp({ credential: cert(require(KEY_PATH)) });
const db = getFirestore();

async function run() {
  const LOCAL_GTFS_STOP_SUPPLEMENTS = require('../js/stops/supplements.json').local;
  const snapshot = await db.collection('stops').get();
  const existing = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  let created = 0;
  let updated = 0;

  if (!APPLY) console.log('DRY RUN — no Firestore writes');

  for (const [agency, stops] of Object.entries(LOCAL_GTFS_STOP_SUPPLEMENTS)) {
    for (const stop of stops) {
      const found = existing.find((candidate) => {
        const agencies = candidate.agencies || [candidate.agency];
        if (!agencies.includes(agency)) return false;
        if (stop.code) return String(candidate.code || '') === String(stop.code);
        return String(candidate.name || '').toLowerCase() === stop.name.toLowerCase();
      });

      // A bare number is a stop code: only the stop's own code may be an alias (RYN-977).
      const own = String(stop.code || '').trim();
      const aliases = [...new Set(stop.aliases || [])]
        .filter((alias) => alias !== stop.name && (!/^\d+$/.test(String(alias).trim()) || String(alias).trim() === own));
      const data = {
        name: normalCaps(stop.name),
        code: stop.code || '',
        agency,
        agencies: [agency],
        aliases,
        ...(stop.sourceAgency ? { sourceAgency: stop.sourceAgency } : {}),
        lat: stop.lat,
        lng: stop.lng,
        source: 'gtfs',
        gtfsVerified: true,
        updatedAt: FieldValue.serverTimestamp(),
      };

      if (found) {
        console.log(`UPDATE ${agency} · ${stop.name}${aliases.length ? ` (+${aliases.length} alias)` : ''}`);
        if (APPLY) await db.collection('stops').doc(found.id).set(data, { merge: true });
        updated++;
      } else {
        console.log(`CREATE ${agency} · ${stop.name}${aliases.length ? ` (+${aliases.length} alias)` : ''}`);
        if (APPLY) {
          await db.collection('stops').add({
            ...data,
            createdAt: FieldValue.serverTimestamp(),
          });
        }
        created++;
      }
    }
  }

  console.log(`\n${APPLY ? 'Applied' : 'Proposed'} ${created} creates and ${updated} updates.`);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
