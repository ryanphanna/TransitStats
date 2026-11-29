/**
 * Settings → Account → Delete account. Its own function so a large account
 * (thousands of trips, deleted in 400-doc batches) gets a long timeout without
 * raising it for every `api` request. Acts only on the uid in the caller's
 * verified ID token; the request body is ignored.
 */
const { onRequest } = require('firebase-functions/v2/https');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { createAccountDeleter } = require('./lib/account-delete');
const logger = require('./lib/logger');

// The Admin SDK is initialized in index.js before this module loads.

function createDeleteAccountHandler({ adminAuth, deleteAccount, log = logger }) {
  return async function handleDeleteAccount(req, res) {
    res.set('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      res.set('Access-Control-Allow-Methods', 'POST');
      res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.set('Access-Control-Max-Age', '3600');
      res.status(204).send('');
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    const authHeader = String(req.headers?.authorization || '');
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Please sign in again.' });
      return;
    }
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(authHeader.slice('Bearer '.length));
    } catch {
      res.status(401).json({ error: 'Please sign in again.' });
      return;
    }

    try {
      const result = await deleteAccount({
        uid: decoded.uid,
        email: decoded.email || '',
        emailVerified: decoded.email_verified === true,
      });
      if (result.status === 'admin') {
        res.status(403).json({ error: 'Admin accounts can\'t be deleted here.' });
        return;
      }
      res.status(200).json({ success: true });
    } catch (error) {
      log.error('Account deletion failed', { uid: decoded.uid, error: error.message });
      res.status(500).json({ error: 'Could not finish deleting your account. Please try again.' });
    }
  };
}

let handler = null;
function lazyHandler(req, res) {
  if (!handler) {
    const db = getFirestore();
    const adminAuth = getAuth();
    const { deleteAccount } = createAccountDeleter({ db, adminAuth, logger });
    handler = createDeleteAccountHandler({ adminAuth, deleteAccount });
  }
  return handler(req, res);
}

exports.createDeleteAccountHandler = createDeleteAccountHandler;
exports.deleteAccount = onRequest({ concurrency: 10, maxInstances: 3, timeoutSeconds: 540 }, lazyHandler);
