/**
 * HTTP API for the TransitStats companion app.
 * OTP login and authenticated command dispatch live in their own modules.
 */

const { onRequest } = require('firebase-functions/v2/https');
const { initializeApp, getApps } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { dispatch } = require('./lib/dispatcher');
const { apiContextStorage, sendSmsReply } = require('./lib/twilio');
const { createOtpHandlers } = require('./lib/otp');
const { createInviteCodeHandler } = require('./lib/invite-codes');
const { createSignInEmailHandler } = require('./lib/sign-in-email');
const { createSignInLinkSender } = require('./lib/sign-in-link');
const { createLinkEmailHandler } = require('./lib/link-emails');
const { cloudflareEmailToken } = require('./lib/email');
const { verifyTurnstile, turnstileSecretKey, createTurnstileModeReader } = require('./lib/turnstile');
const { createCommandHandler } = require('./lib/api-command');
const { createPhoneLinkHandlers } = require('./lib/phone-link');
const logger = require('./lib/logger');
const { createClientErrorHandler } = require('./lib/client-error');

if (getApps().length === 0) {
  initializeApp({
    serviceAccountId: 'firebase-adminsdk-fbsvc@transitstats-21ba4.iam.gserviceaccount.com',
  });
}

const db = getFirestore();
const adminAuth = getAuth();

function generateTraceId() {
  try {
    const { randomUUID } = require('crypto');
    return randomUUID().replace(/-/g, '').slice(0, 8);
  } catch {
    return Date.now().toString(36).slice(-8);
  }
}

const { handleRequestOtp, handleVerifyOtp, passesTurnstile, sendLimitedCode } = createOtpHandlers({
  db,
  adminAuth,
  sendSmsReply,
  verifyTurnstile,
  getTurnstileMode: createTurnstileModeReader(db, { logger }),
  logger,
});

const handleAuthenticatedCommand = createCommandHandler({
  db,
  apiContextStorage,
  dispatch,
  logger,
  generateTraceId,
});

const handleClientError = createClientErrorHandler({ logger });

const phoneLink = createPhoneLinkHandlers({ db, passesTurnstile, sendLimitedCode, logger });

const handleRedeemInvite = createInviteCodeHandler({ db, FieldValue, passesTurnstile, logger });

const handleRequestSignInLink = createSignInEmailHandler({
  db, passesTurnstile, sendSignInLink: createSignInLinkSender({ db, adminAuth, logger }), logger,
});

const handleLinkEmail = createLinkEmailHandler({ db, logger });

// Settings → Account phone actions. Each acts only on the caller's own uid, taken
// from the verified ID token.
async function handleAccountAction(action, req, res, caller) {
  if (action === 'link_phone_request') return phoneLink.handleRequestLink(req, res, caller);
  if (action === 'link_phone_verify') return phoneLink.handleVerifyLink(req, res, caller);
  if (action === 'unlink_phone') return phoneLink.handleUnlink(req, res, caller);
  res.status(400).json({ error: 'Unknown action' });
}

const ACCOUNT_ACTIONS = new Set(['link_phone_request', 'link_phone_verify', 'unlink_phone']);

async function handleApiRequest(req, res) {
  const traceId = generateTraceId();

  res.set('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'POST');
    res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.set('Access-Control-Max-Age', '3600');
    res.status(204).send('');
    return;
  }

  try {
    const action = req.body?.action;
    if (action === 'request_otp') {
      await handleRequestOtp(req, res, traceId);
      return;
    }
    if (action === 'verify_otp') {
      await handleVerifyOtp(req, res, traceId);
      return;
    }
    // Sign-in card: a new person's invite code puts their email on the invite list.
    if (action === 'redeem_invite') {
      await handleRedeemInvite(req, res, traceId);
      return;
    }
    // Sign-in card and import page: email a sign-in link.
    if (action === 'request_sign_in_link') {
      await handleRequestSignInLink(req, res, traceId);
      return;
    }
    // A sign-in link opened in a browser that doesn't know whose it is.
    if (action === 'sign_in_link_email') {
      await handleLinkEmail(req, res, traceId);
      return;
    }
    // Browser error reports: no sign-in, so the public profile page can report too.
    if (action === 'client_error') {
      handleClientError(req, res, traceId);
      return;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      logger.warn('API authentication failed: Missing or invalid token format', { traceId }, traceId);
      res.status(401).json({ error: 'Unauthorized: Missing or invalid Authorization header' });
      return;
    }

    let decodedToken;
    try {
      decodedToken = await adminAuth.verifyIdToken(authHeader.slice('Bearer '.length));
    } catch (authError) {
      logger.warn('API authentication failed: Invalid ID token', { error: authError.message, traceId }, traceId);
      res.status(401).json({ error: 'Unauthorized: Invalid token' });
      return;
    }

    if (ACCOUNT_ACTIONS.has(action)) {
      await handleAccountAction(action, req, res, {
        uid: decodedToken.uid,
        email: decodedToken.email || '',
        emailVerified: decodedToken.email_verified === true,
        traceId,
      });
      return;
    }

    await handleAuthenticatedCommand(req, res, {
      uid: decodedToken.uid,
      email: decodedToken.email || '',
      emailVerified: decodedToken.email_verified === true,
      traceId,
    });
  } catch (error) {
    logger.error('CRITICAL API DISPATCH ERROR', {
      error: error.message,
      stack: error.stack,
      request: logger.describeRequest(req.body),
      traceId,
    }, traceId);
    res.status(500).json({ error: 'Internal Server Error', traceId });
  }
}

const { defineSecret } = require('firebase-functions/params');
const geminiApiKey = defineSecret('GEMINI_API_KEY');
const anthropicApiKey = defineSecret('ANTHROPIC_API_KEY');
const twilioAuthToken = defineSecret('TWILIO_AUTH_TOKEN');
const twilioAccountSid = defineSecret('TWILIO_ACCOUNT_SID');
const twilioPhoneNumber = defineSecret('TWILIO_PHONE_NUMBER');

exports.api = onRequest({
  secrets: [
    geminiApiKey, anthropicApiKey, twilioAuthToken, twilioAccountSid, twilioPhoneNumber, turnstileSecretKey,
    cloudflareEmailToken,
  ],
  concurrency: 80,
  maxInstances: 10,
}, handleApiRequest);
