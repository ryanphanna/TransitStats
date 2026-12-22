/**
 * Invite codes. An admin makes inviteCodes/{CODE} = { usesLeft: n } (CODE in capitals). A new
 * person enters the code and their email on the sign-in card: if the code has uses left, their
 * email goes on the invite list (allowedUsers) and one use is spent, in one transaction. The
 * page then emails them a sign-in link, so only the email's owner can get in.
 *
 * Behind the same Turnstile check as phone sign-in. An email already on the list spends no use.
 */
const CODE = /^[A-Z0-9-]{4,32}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const normalizeCode = value => String(value || '').trim().toUpperCase();
const normalizeEmail = value => String(value || '').trim().toLowerCase();

/** @returns {Promise<'ok'|'already'|'unknown'|'used-up'|'bad-email'>} */
async function redeemInviteCode({ db, FieldValue, code, email }) {
  const theCode = normalizeCode(code), theEmail = normalizeEmail(email);
  if (!EMAIL.test(theEmail) || theEmail.length > 254) return 'bad-email';
  if (!CODE.test(theCode)) return 'unknown';
  const codeRef = db.collection('inviteCodes').doc(theCode);
  const userRef = db.collection('allowedUsers').doc(theEmail);
  return db.runTransaction(async (tx) => {
    const [codeSnap, userSnap] = await Promise.all([tx.get(codeRef), tx.get(userRef)]);
    if (userSnap.exists) return 'already';
    if (!codeSnap.exists) return 'unknown';
    const usesLeft = Number(codeSnap.data()?.usesLeft) || 0;
    if (usesLeft <= 0) return 'used-up';
    tx.update(codeRef, { usesLeft: usesLeft - 1, lastUsedAt: FieldValue.serverTimestamp() });
    tx.set(userRef, { email: theEmail, isAdmin: false, inviteCode: theCode, updatedAt: FieldValue.serverTimestamp() });
    return 'ok';
  });
}

const ANSWERS = {
  'ok': [200, { success: true }],
  'already': [200, { success: true }],
  'unknown': [400, { error: "That invite code doesn't work. Check it and try again." }],
  'used-up': [400, { error: 'That invite code has been used up.' }],
  'bad-email': [400, { error: 'Enter a valid email address.' }],
};

function createInviteCodeHandler({ db, FieldValue, passesTurnstile, logger }) {
  return async function handleRedeemInvite(req, res, traceId) {
    if (!(await passesTurnstile(req, res, traceId))) return;
    const outcome = await redeemInviteCode({ db, FieldValue, code: req.body?.code, email: req.body?.email });
    logger.info('Invite code redeemed', { outcome, traceId }, traceId);
    const [status, body] = ANSWERS[outcome];
    res.status(status).json(body);
  };
}

module.exports = { redeemInviteCode, createInviteCodeHandler, normalizeCode };
