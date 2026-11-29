#!/usr/bin/env node
/**
 * One-time backfill: give every rider whose phone was linked before
 * `linkedPhoneMasked` existed the masked copy Settings reads
 * (profiles/{uid}.linkedPhoneMasked, last 4 digits only). New links write it
 * themselves (functions/lib/linked-phone.js).
 *
 *   node scripts/backfill-linked-phone.js [--dry-run]
 *
 * Needs Admin credentials, e.g. GOOGLE_APPLICATION_CREDENTIALS pointing at a
 * service account for the transitstats-21ba4 project. Safe to run twice: it
 * only merges that one field. Prints counts, never phone numbers.
 */
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { MASKED_FIELD, maskPhone } = require('../lib/linked-phone');

/** `db` is injectable for tests. */
async function backfillLinkedPhones({ db, dryRun = false }) {
  const result = { links: 0, written: 0, unchanged: 0, skipped: 0 };
  const snapshot = await db.collection('phoneNumbers').get();
  for (const doc of snapshot.docs) {
    result.links += 1;
    const userId = doc.data()?.userId;
    const masked = maskPhone(doc.id);
    if (!userId || !masked) { result.skipped += 1; continue; }
    const profileRef = db.collection('profiles').doc(userId);
    const profile = await profileRef.get();
    if (profile.exists && profile.data()?.[MASKED_FIELD] === masked) { result.unchanged += 1; continue; }
    if (!dryRun) await profileRef.set({ [MASKED_FIELD]: masked }, { merge: true });
    result.written += 1;
  }
  return result;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  initializeApp({ credential: applicationDefault(), projectId: 'transitstats-21ba4' });
  const result = await backfillLinkedPhones({ db: getFirestore(), dryRun });
  console.log(`${dryRun ? 'Dry run: would write' : 'Wrote'} ${result.written} profile(s); `
    + `${result.unchanged} already set, ${result.skipped} skipped, ${result.links} link(s) checked.`);
}

if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exit(1); });
}

module.exports = { backfillLinkedPhones };
