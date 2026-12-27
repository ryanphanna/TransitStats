/**
 * Emails someone a website sign-in link: our own email first, and Firebase's stock one if that
 * fails for any reason (Cloudflare down, its daily limit reached, no link made), so nobody is
 * locked out. Both happen here on the server, so a browser never learns which was used.
 */
const { applicationDefault } = require('firebase-admin/app');
const { sendEmail: sendCloudflareEmail } = require('./email');
const { saveLinkEmail } = require('./link-emails');

const PROJECT_ID = process.env.GCLOUD_PROJECT || 'transitstats-21ba4';
const OOB_URL = `https://identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:sendOobCode`;
const STEP_TIMEOUT_MS = 5000;

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Firebase's link opens its own domain, which only forwards mode, oobCode and apiKey to `url`.
 * The website's SDK reads just those three from the address, so link to `url` directly.
 * Falls back to Firebase's link if it ever stops carrying them.
 */
function directLink(firebaseLink, url) {
  const outer = new URL(firebaseLink);
  const params = new URL(outer.searchParams.get('link') || firebaseLink).searchParams;
  const link = new URL(url);
  for (const name of ['mode', 'oobCode', 'apiKey']) {
    if (!params.get(name)) return firebaseLink;
    link.searchParams.set(name, params.get(name));
  }
  return link.toString();
}

/** Has Firebase send its stock sign-in email: the call the browser SDK makes, with our own credential. Throws if it can't. */
async function sendFirebaseEmail(email, url, { fetchImpl = fetch, getAccessToken } = {}) {
  if (process.env.FUNCTIONS_EMULATOR === 'true') throw Object.assign(new Error('emulator'), { code: 'emulator' });
  const accessToken = getAccessToken
    ? await getAccessToken()
    : (await withTimeout(applicationDefault().getAccessToken(), STEP_TIMEOUT_MS)).access_token;
  // Leaving out returnOobLink is what makes Firebase send the email rather than return the link.
  const response = await fetchImpl(OOB_URL, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requestType: 'EMAIL_SIGNIN', email, continueUrl: url, canHandleCodeInApp: true, clientType: 'CLIENT_TYPE_WEB',
    }),
    signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
  });
  if (!response.ok) throw Object.assign(new Error('refused'), { code: `http_${response.status}` });
}

function createSignInLinkSender({
  db, adminAuth, logger, sendEmail = sendCloudflareEmail, sendFallback = sendFirebaseEmail, timeoutMs = STEP_TIMEOUT_MS,
}) {
  async function sendOurs(email, url, message) {
    let link;
    try {
      link = directLink(await withTimeout(
        adminAuth.generateSignInWithEmailLink(email, { url, handleCodeInApp: true }), timeoutMs), url);
    } catch (error) {
      logger?.error('Sign-in link could not be made', { reason: String(error?.code || 'timeout') });
      return false;
    }
    // Saved before sending, so it's there however fast the link is opened. Without it the website asks for the email.
    await withTimeout(saveLinkEmail(db, link, email), timeoutMs).catch(error => {
      logger?.warn('Sign-in link email not saved', { reason: String(error?.code || 'unknown') });
    });
    return sendEmail({ to: email, ...message(link) });
  }

  /**
   * Never throws.
   * @param {string} email
   * @param {{ url: string, message: (link: string) => object }} options - page the link opens, and the email's words
   * @returns {Promise<boolean>} whether either email was sent
   */
  return async function sendSignInLink(email, { url, message }) {
    if (await sendOurs(email, url, message)) return true;
    try {
      await sendFallback(email, url);
      logger?.warn('Sign-in link sent by Firebase instead');
      return true;
    } catch (error) {
      logger?.error('Sign-in link not sent: Firebase failed too', { reason: String(error?.code || error?.name) });
      return false;
    }
  };
}

module.exports = { createSignInLinkSender, sendFirebaseEmail, directLink };
