/**
 * The rider's own copy of their linked phone, for Settings.
 *
 * phoneNumbers/{phone} is server-only (it maps numbers to accounts), so the
 * website can't read it. Instead, whenever a number is linked or confirmed we
 * write a masked display value to the rider's profile. Only the last four
 * digits are kept. firestore.rules leaves `linkedPhoneMasked` out of the
 * client-writable profile fields, and the public profile never returns it.
 */

const MASKED_FIELD = 'linkedPhoneMasked';

/** "+14165550123" -> "(•••) •••-0123"; other lengths -> "••• 0123". */
function maskPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 4) return null;
  const last4 = digits.slice(-4);
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  return national.length === 10 ? `(•••) •••-${last4}` : `••• ${last4}`;
}

/** Writes the masked number to profiles/{userId}. Never throws: a failed
 *  display value must not undo or block the link itself. */
async function writeLinkedPhoneMasked(db, userId, phone, log = console) {
  const masked = maskPhone(phone);
  if (!userId || !masked) return null;
  try {
    await db.collection('profiles').doc(userId).set({ [MASKED_FIELD]: masked }, { merge: true });
    return masked;
  } catch (error) {
    log.error?.('Could not save the masked linked phone', { error: error.message });
    return null;
  }
}

module.exports = { MASKED_FIELD, maskPhone, writeLinkedPhoneMasked };
