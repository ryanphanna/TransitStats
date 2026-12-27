/**
 * Every email TransitStats sends goes out through here: Cloudflare Email Service's REST API.
 * https://developers.cloudflare.com/email-service/api/send-emails/rest-api/
 *
 * Never throws. Logs only a reason (an HTTP status and Cloudflare's own error number), because
 * the address, sign-in links and codes in an email must not reach the logs.
 */
const { defineSecret } = require('firebase-functions/params');
const { CLOUDFLARE_ACCOUNT_ID, EMAIL_FROM } = require('./config');
const logger = require('./logger');

const cloudflareEmailToken = defineSecret('CLOUDFLARE_EMAIL_TOKEN');

const SEND_URL = `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/email/sending/send`;
const SEND_TIMEOUT_MS = 5000;

function failureReason(status, data) {
  const codes = Array.isArray(data?.errors) ? data.errors.map(error => Number(error?.code)).filter(Boolean) : [];
  return `http_${status}${codes.length ? `:${codes.join(',')}` : ''}`;
}

async function send({ to, subject, html, text }, { fetchImpl, token, timeoutMs }) {
  // The emulator can hold the real token, and must never email a real person.
  if (process.env.FUNCTIONS_EMULATOR === 'true') return 'emulator';
  if (!token) return 'no_token';
  let response;
  let data;
  try {
    response = await fetchImpl(SEND_URL, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ to, from: EMAIL_FROM, subject, html, text }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    data = await response.json().catch(() => null);
  } catch (error) {
    return error?.name === 'TimeoutError' ? 'timeout' : 'unreachable';
  }
  if (!response.ok || data?.success !== true) return failureReason(response.status, data);
  // A 200 can still name the one recipient as undeliverable.
  if (data.result?.permanent_bounces?.length) return 'bounced';
  if (data.result?.suppressed_recipients?.length) return 'suppressed';
  return null;
}

/** @returns {Promise<boolean>} whether Cloudflare took the email */
async function sendEmail(email, {
  fetchImpl = fetch, token = cloudflareEmailToken.value(), timeoutMs = SEND_TIMEOUT_MS, log = logger,
} = {}) {
  const failure = await send(email, { fetchImpl, token, timeoutMs });
  if (failure) log.error('Email not sent', { reason: failure });
  return !failure;
}

module.exports = { sendEmail, cloudflareEmailToken };
