// Signs localhost in to one real account, so the signed-in site can be seen on this computer.
// Used only by `npm run dev:me`. The live site's login check doesn't accept localhost, on purpose.
//
// Every page already asks /auth/session whether it is still signed in. On the live site a Cloud
// Function answers; here the dev server does, with a sign-in token made by the admin key on this
// computer. The site's own code doesn't change, so nothing here can reach a build.
//
// Needs two lines in .env.local (gitignored):
//   DEV_SIGN_IN_UID=<the account's user id>
//   DEV_SIGN_IN_KEY=<path to the Firebase admin key>
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Only pages of this dev server, opened on this computer, may ask for a token. */
export function isOwnPage(req) {
    const host = String(req.headers.host || '').replace(/:\d+$/, '');
    return LOOPBACK.has(req.socket.remoteAddress)
        && LOCAL_HOSTS.has(host)
        && req.headers['sec-fetch-site'] === 'same-origin';
}

/** Answers /auth/session the way the live Cloud Function does. makeToken() returns a sign-in token. */
export function createSessionHandler(makeToken) {
    let signedOut = false;
    return async (req, res, next) => {
        if (req.url.split('?')[0] !== '/auth/session') return next();
        const send = (status, body) => {
            res.statusCode = status;
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Cache-Control', 'no-store');
            res.end(body ? JSON.stringify(body) : undefined);
        };
        if (!isOwnPage(req)) return send(403, { error: 'Only for pages on this computer' });
        if (req.method === 'DELETE') signedOut = true; // Log out stays logged out until a restart.
        if (req.method !== 'GET') return send(204);
        if (signedOut) return send(401, { error: 'Logged out. Restart npm run dev:me to sign in again.' });
        try {
            return send(200, { token: await makeToken() });
        } catch (error) {
            console.error('[dev-sign-in] Could not make a sign-in token:', error.message);
            return send(500, { error: 'Could not sign in' });
        }
    };
}

export function devSignIn({ uid, keyPath }) {
    return {
        name: 'dev-sign-in',
        apply: 'serve',
        configureServer(server) {
            if (!uid || !keyPath) throw new Error('npm run dev:me needs DEV_SIGN_IN_UID and DEV_SIGN_IN_KEY in .env.local');
            const require = createRequire(new URL('../functions/package.json', import.meta.url));
            const { initializeApp, cert } = require('firebase-admin/app');
            const { getAuth } = require('firebase-admin/auth');
            const app = initializeApp({ credential: cert(JSON.parse(readFileSync(keyPath, 'utf8'))) }, 'dev-sign-in');
            server.middlewares.use(createSessionHandler(() => getAuth(app).createCustomToken(uid)));
            server.config.logger.warn('\n  Signed in with a real account: changes you make here are real.\n');
        },
    };
}
