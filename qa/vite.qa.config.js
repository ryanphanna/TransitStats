// Vite config for QA: runs the real app against the Firebase emulators, with no app code changes.
// Usage (from the repo root): npx vite --config qa/vite.qa.config.js
import { defineConfig } from 'vite';
import baseConfig from '../vite.config.js';

const AUTH = 'http://127.0.0.1:9150';
const FIRESTORE_HOST = '127.0.0.1';
const FIRESTORE_PORT = 8150;

// Points the app's Firebase client at the emulators. Function URLs come from config now
// (VITE_PUBLIC_PROFILE_URL, set by qa/up.sh), so nothing else needs rewriting.
function emulatorPlugin() {
    return {
        name: 'qa-emulators',
        enforce: 'pre',
        configResolved(config) {
            const projectId = config.env.VITE_FIREBASE_PROJECT_ID || '';
            if (!projectId.startsWith('demo-')) {
                throw new Error(`QA refuses to run with project "${projectId}". Use up.sh (it sets a demo- project).`);
            }
        },
        transform(code, id) {
            const path = id.split('?')[0];
            if (!path.includes('/js/')) return null;
            let out = code;
            if (path.endsWith('/js/firebase.js')) {
                out = out.replace(
                    'const firestoreClient = getFirestore(app);',
                    `const firestoreClient = getFirestore(app);
connectAuthEmulator(authClient, '${AUTH}', { disableWarnings: true });
connectFirestoreEmulator(firestoreClient, '${FIRESTORE_HOST}', ${FIRESTORE_PORT});`,
                );
                out = `import { connectAuthEmulator } from 'firebase/auth';\nimport { connectFirestoreEmulator } from 'firebase/firestore';\n${out}`;
                if (!out.includes('connectAuthEmulator(authClient')) {
                    throw new Error('QA could not patch js/firebase.js; the emulator hook is missing.');
                }
            }
            return out === code ? null : { code: out, map: null };
        },
    };
}

// /qa-sign-in?as=empty signs this browser in as a seeded user and opens the dashboard. The token is
// unsigned, so only the auth emulator accepts it.
function signInPlugin() {
    return {
        name: 'qa-sign-in',
        configureServer(server) {
            server.middlewares.use('/qa-sign-in', async (req, res) => {
                const who = new URL(req.url, 'http://localhost').searchParams.get('as') || 'empty';
                const response = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=qa`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email: `${who}@qa.test`, password: 'qa-password', returnSecureToken: true }),
                });
                const { localId } = await response.json();
                if (!localId) {
                    res.statusCode = 404;
                    res.end('No such QA user');
                    return;
                }
                const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
                const now = Math.floor(Date.now() / 1000);
                const token = `${part({ alg: 'none', typ: 'JWT' })}.${part({
                    uid: localId,
                    iat: now,
                    exp: now + 3600,
                    aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
                })}.`;
                res.setHeader('Content-Type', 'text/html');
                res.end(`<script type="module">
                    import { auth } from '/js/firebase.js';
                    await auth.signInWithCustomToken('${token}');
                    location.replace('/dashboard');
                </script>`);
            });
        },
    };
}

export default defineConfig(env => {
    const base = typeof baseConfig === 'function' ? baseConfig(env) : baseConfig;
    return {
        ...base,
        plugins: [emulatorPlugin(), signInPlugin(), ...(base.plugins || [])],
        server: {
            ...(base.server || {}),
            port: 5188,
            strictPort: true,
            proxy: {
                '/auth/session': {
                    target: 'http://127.0.0.1:5150',
                    rewrite: () => '/demo-transitstats/us-central1/authSession',
                },
            },
        },
    };
});
