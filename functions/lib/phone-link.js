/**
 * Link or unlink a phone from Settings → Account (the web version of texting
 * REGISTER). The signed-in rider enters a number, we text it a 6-digit code,
 * and entering the code links the number to their account.
 *
 *  - Texts go out through the same limited sender as phone sign-in
 *    (otp.js sendLimitedCode): Turnstile, per-number cooldown and daily cap,
 *    per-IP cap and the global daily cap all apply.
 *  - Only an invited account with a verified email can link (as the app API).
 *  - One phone per account and one account per phone. Whether a number is
 *    already linked elsewhere is only said after the code proves the caller
 *    holds that phone, so the form can't be used to look numbers up.
 *  - Codes live in phoneLinkVerification/{phone} with the caller's uid, so a
 *    link code can't sign anyone in and a sign-in code can't link.
 */
const { FieldValue: AdminFieldValue } = require('firebase-admin/firestore');
const { normalizePhoneNumber } = require('./otp');
const { MASKED_FIELD, writeLinkedPhoneMasked } = require('./linked-phone');

const MAX_ATTEMPTS = 3;

function phoneLinkCodeText(code) {
  return `Your TransitStats code to link this phone is: ${code}.\n\nThis code expires in 10 minutes.`
    + `\n\n@transitstats.fyi #${code}`;
}

function createPhoneLinkHandlers({
  db, passesTurnstile, sendLimitedCode, logger, FieldValue = AdminFieldValue,
}) {
  const log = logger || { info() {}, warn() {}, error() {} };

  async function isInvitedEmail(email, emailVerified) {
    if (!email || emailVerified !== true) return false;
    return (await db.collection('allowedUsers').doc(email.toLowerCase()).get()).exists;
  }

  async function linkedPhonesFor(uid) {
    const snap = await db.collection('phoneNumbers').where('userId', '==', uid).limit(5).get();
    return snap.docs.map(doc => doc.id);
  }

  function readPhone(req, res) {
    const phoneNumber = normalizePhoneNumber(req.body?.phoneNumber);
    if (phoneNumber.length < 8 || phoneNumber.length > 16) {
      res.status(400).json({ error: 'Enter a valid phone number.' });
      return null;
    }
    return phoneNumber;
  }

  async function handleRequestLink(req, res, { uid, email, emailVerified, traceId }) {
    const phoneNumber = readPhone(req, res);
    if (!phoneNumber) return;

    if (!(await isInvitedEmail(email, emailVerified))) {
      res.status(403).json({ error: 'Only invited accounts with a confirmed email can link a phone.' });
      return;
    }
    if ((await linkedPhonesFor(uid)).length > 0) {
      res.status(409).json({ error: 'Your account already has a phone linked. Unlink it first.' });
      return;
    }
    if (!(await passesTurnstile(req, res, traceId))) return;

    await sendLimitedCode(req, res, traceId, {
      phoneNumber,
      eligible: true,
      verificationRef: db.collection('phoneLinkVerification').doc(phoneNumber),
      message: phoneLinkCodeText,
      extraFields: { userId: uid, email: email.toLowerCase() },
    });
  }

  async function handleVerifyLink(req, res, { uid, email, emailVerified, traceId }) {
    const phoneNumber = readPhone(req, res);
    if (!phoneNumber) return;
    const code = String(req.body?.code || '').trim();
    if (!code) {
      res.status(400).json({ error: 'Enter the code we texted you.' });
      return;
    }
    if (!(await isInvitedEmail(email, emailVerified))) {
      res.status(403).json({ error: 'Only invited accounts with a confirmed email can link a phone.' });
      return;
    }

    // Check, count and consume the code in one transaction (as phone sign-in).
    const verifyRef = db.collection('phoneLinkVerification').doc(phoneNumber);
    const outcome = await db.runTransaction(async transaction => {
      const snap = await transaction.get(verifyRef);
      if (!snap.exists) return 'missing';
      const data = snap.data();
      // Someone else's pending code for this number is not the caller's to use.
      if (data.userId !== uid) return 'missing';
      if (!data.expiresAt?.toDate || data.expiresAt.toDate() < new Date()) {
        transaction.delete(verifyRef);
        return 'expired';
      }
      if (Number(data.attempts || 0) >= MAX_ATTEMPTS) {
        transaction.delete(verifyRef);
        return 'locked';
      }
      if (!data.code || data.code !== code) {
        transaction.update(verifyRef, { attempts: FieldValue.increment(1) });
        return 'invalid';
      }
      transaction.delete(verifyRef);
      return 'ok';
    });

    const failures = {
      missing: 'No code is waiting for this number. Ask for a new one.',
      expired: 'That code has expired. Ask for a new one.',
      locked: 'Too many wrong codes. Ask for a new one.',
      invalid: 'That code isn\'t right.',
    };
    if (outcome !== 'ok') {
      res.status(400).json({ error: failures[outcome] });
      return;
    }

    // The caller has now shown they hold the phone, so conflicts can be named.
    const invite = await db.collection('allowedUsers').where('phone', '==', phoneNumber).limit(2).get();
    if (invite.docs.some(doc => String(doc.id).toLowerCase() !== email.toLowerCase())) {
      res.status(409).json({ error: 'That number is already linked to another account.' });
      return;
    }
    const otherLinks = (await linkedPhonesFor(uid)).filter(phone => phone !== phoneNumber);
    if (otherLinks.length > 0) {
      res.status(409).json({ error: 'Your account already has a phone linked. Unlink it first.' });
      return;
    }

    const phoneRef = db.collection('phoneNumbers').doc(phoneNumber);
    const linked = await db.runTransaction(async transaction => {
      const existing = await transaction.get(phoneRef);
      if (existing.exists) {
        if (existing.data().userId !== uid) return 'taken';
        // Already this rider's: just make sure it counts as confirmed.
        if (existing.data().loginConfirmed !== true) transaction.update(phoneRef, { loginConfirmed: true });
        return 'ok';
      }
      transaction.set(phoneRef, {
        userId: uid,
        email: email.toLowerCase(),
        registeredAt: FieldValue.serverTimestamp(),
        // The code went to this phone, so the number is proven.
        loginConfirmed: true,
        linkedFrom: 'web',
      });
      return 'ok';
    });
    if (linked === 'taken') {
      res.status(409).json({ error: 'That number is already linked to another account.' });
      return;
    }

    // Any half-finished texted flow from before the link no longer applies.
    await db.collection('smsState').doc(phoneNumber).delete().catch(() => {});
    const masked = await writeLinkedPhoneMasked(db, uid, phoneNumber, log);
    log.info('Phone linked from Settings', { uid, traceId }, traceId);
    res.status(200).json({ success: true, linkedPhoneMasked: masked });
  }

  async function handleUnlink(req, res, { uid, email, emailVerified, traceId }) {
    // A phone-only account signs in by text, so unlinking would lock it out.
    if (!email || emailVerified !== true) {
      res.status(400).json({
        error: 'Your phone is how you sign in. Link and confirm an email first, then you can unlink it.',
      });
      return;
    }
    const phones = await linkedPhonesFor(uid);
    for (const phone of phones) {
      const batch = db.batch();
      batch.delete(db.collection('phoneNumbers').doc(phone));
      batch.delete(db.collection('smsState').doc(phone));
      batch.delete(db.collection('smsVerification').doc(phone));
      batch.delete(db.collection('phoneLoginVerification').doc(phone));
      batch.delete(db.collection('phoneLinkVerification').doc(phone));
      await batch.commit();
    }
    await db.collection('profiles').doc(uid).set({ [MASKED_FIELD]: FieldValue.delete() }, { merge: true });
    log.info('Phone unlinked from Settings', { uid, count: phones.length, traceId }, traceId);
    res.status(200).json({ success: true, unlinked: phones.length });
  }

  return { handleRequestLink, handleVerifyLink, handleUnlink };
}

module.exports = { createPhoneLinkHandlers, phoneLinkCodeText };
