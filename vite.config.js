
import { defineConfig, loadEnv } from 'vite';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { syncPageTemplates } from './scripts/sync-page-templates.mjs';
import { restoreStyleOrder } from './scripts/style-order.mjs';
import { devSignIn } from './scripts/dev-sign-in.mjs';

const requireFunctions = createRequire(import.meta.url);
const { leanRouteShapes } = requireFunctions('./functions/lib/atlas-route-shapes.js');
// Same agency lookup as the deployed atlasRoutes/atlasStops functions.
const { resolveAtlasAgency } = requireFunctions('./functions/atlas-agency.js');

const themeBootstrap = fs.readFileSync(new URL('./js/theme.js', import.meta.url), 'utf8');
const requiredFirebaseEnv = [
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_PROJECT_ID',
    'VITE_FIREBASE_STORAGE_BUCKET',
    'VITE_FIREBASE_MESSAGING_SENDER_ID',
    'VITE_FIREBASE_APP_ID',
];

export default defineConfig(({ mode, command }) => {
    const env = loadEnv(mode, process.cwd(), '');
    const missingFirebaseEnv = requiredFirebaseEnv.filter((key) => !env[key]);
    if (command === 'build' && missingFirebaseEnv.length > 0) {
        throw new Error(`Missing Firebase build configuration: ${missingFirebaseEnv.join(', ')}`);
    }

    return {
        root: './',
        build: {
            outDir: 'dist',
            emptyOutDir: true,
            rollupOptions: {
                input: {
                    index: './index.html',
                    public: './public.html',
                    dashboard: './dashboard.html',
                    terms: './terms.html',
                    privacy: './privacy.html',
                    import: './import.html',
                    welcome: './welcome.html',
                    'connect-phone': './connect-phone.html',
                    recap: './recap.html',
                    pass: './pass.html',
                },
                output: {
                    // Name the shared vendor chunk after what it is (Rollup otherwise borrows a module's name).
                    manualChunks(id) {
                        if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) return 'firebase';
                        if (id.includes('node_modules/lucide')) return 'lucide';
                        return undefined;
                    },
                    // Every file is content-hashed so a deploy never pairs new pages with
                    // hour-old cached CSS/JS. The /user/** template is copied from
                    // dist/public.html on each build, so it picks up the hashed names.
                    entryFileNames: 'assets/[name]-[hash].js',
                    assetFileNames: 'assets/[name]-[hash][extname]',
                },
            },
        },
        server: {
            // Keep Firebase's localhost session on one origin. Vite otherwise
            // silently increments the port when another dev server is running,
            // which makes a valid session appear logged out.
            port: 5177,
            strictPort: true,
            open: false,
        },
        plugins: [
            // `npm run dev:me`: localhost signed in to the account named in .env.local.
            ...(command === 'serve' && mode === 'me' ? [devSignIn({ uid: env.DEV_SIGN_IN_UID, keyPath: env.DEV_SIGN_IN_KEY })] : []),
            {
                name: 'style-order',
                apply: 'build',
                transformIndexHtml: {
                    order: 'post',
                    handler: (html, { filename }) => restoreStyleOrder(html, fs.readFileSync(filename, 'utf8')),
                },
            },
            {
                // /user/** and /pass/<link> are served by functions from copies of the built pages;
                // keep those copies identical to dist after every build.
                name: 'page-templates',
                apply: 'build',
                closeBundle() {
                    const problem = syncPageTemplates();
                    if (problem) throw new Error(problem);
                },
            },
            {
                name: 'html-ext-fallback',
                configureServer(server) {
                const atlasCache = new Map();
                server.middlewares.use((req, res, next) => {
                    const url = req.url.split('?')[0];
                    // Wrapped became the Annual Pass: /wrapped and /wrapped/2025 forward to /pass.
                    if (url === '/wrapped' || url.startsWith('/wrapped/')) {
                        res.statusCode = 301;
                        res.setHeader('Location', '/pass' + (req.url.includes('?') ? '?' + req.url.split('?')[1] : ''));
                        res.end();
                        return;
                    }
                    if (url === '/r') { res.statusCode = 302; res.setHeader('Location', '/user/r'); res.end(); return; }
                    if (url === '/route-heatmap' || url === '/route-heatmap.html') {
                        res.statusCode = 301;
                        res.setHeader('Location', '/dashboard' + (req.url.includes('?') ? '?' + req.url.split('?')[1] : ''));
                        res.end();
                        return;
                    }
                    const targets = ['/dashboard', '/public', '/terms', '/privacy', '/import', '/welcome', '/connect-phone', '/recap', '/pass'];
                    const isUserProfilePath = url === '/user' || url.startsWith('/user/');
                    if (targets.includes(url)) {
                        req.url = url + '.html' + (req.url.includes('?') ? '?' + req.url.split('?')[1] : '');
                    } else if (url === '/import/presto') {
                        req.url = '/import.html' + (req.url.includes('?') ? '?' + req.url.split('?')[1] : '');
                    } else if (url.startsWith('/pass/')) {
                        // A shared Annual Pass link (/pass/<code>) is the Pass page.
                        req.url = '/pass.html' + (req.url.includes('?') ? '?' + req.url.split('?')[1] : '');
                    } else if (isUserProfilePath) {
                        req.url = '/public.html' + (req.url.includes('?') ? '?' + req.url.split('?')[1] : '');
                    }
                    next();
                });

                server.middlewares.use(async (req, res, next) => {
                    const requestUrl = new URL(req.url, 'http://localhost');
                    const match = requestUrl.pathname.match(/^\/atlas-dev\/(stops|routes)$/);
                    if (!match) {
                        next();
                        return;
                    }

                    const requestedAgency = requestUrl.searchParams.get('agency');
                    let agency;
                    try {
                        agency = await resolveAtlasAgency(requestedAgency);
                    } catch (error) {
                        res.statusCode = 502;
                        res.end(JSON.stringify({ error: error.message }));
                        return;
                    }
                    if (!agency) {
                        res.statusCode = 404;
                        res.end(JSON.stringify({ error: 'Agency inventory unavailable' }));
                        return;
                    }

                    try {
                        const artifact = `${agency}${match[1] === 'stops' ? '-stops' : ''}.json`;
                        let data = atlasCache.get(artifact);
                        if (!data) {
                            const response = await fetch(`https://data.transitatlas.fyi/atlas/${artifact}`);
                            if (!response.ok) throw new Error(`Atlas returned ${response.status}`);
                            data = await response.json();
                            atlasCache.set(artifact, data);
                        }

                        if (match[1] === 'routes') {
                            const routes = new Set((requestUrl.searchParams.get('routes') || '').split(',').filter(Boolean));
                            if (requestUrl.searchParams.get('all') === 'true') {
                                const routeMetadata = new Map();
                                for (const feature of data.features || []) {
                                    const props = feature.properties || {};
                                    const routeShortName = String(props.routeShortName || '').trim();
                                    if (!routeShortName || routeMetadata.has(routeShortName)) continue;
                                    routeMetadata.set(routeShortName, {
                                        routeShortName,
                                        routeLongName: String(props.routeLongName || '').trim(),
                                    });
                                }
                                data = { routes: [...routeMetadata.values()] };
                            } else {
                                data = {
                                    type: 'FeatureCollection',
                                    features: leanRouteShapes(data.features, routes),
                                };
                            }
                        }

                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify(data));
                    } catch (error) {
                        res.statusCode = 502;
                        res.end(JSON.stringify({ error: error.message }));
                    }
                });
                },
                transformIndexHtml() {
                    const buildId = env.VITE_BUILD_SHA || 'local';
                    return [{
                        tag: 'meta',
                        attrs: {
                            name: 'transitstats-build',
                            content: buildId,
                        },
                        injectTo: 'head-prepend',
                    }, {
                        tag: 'script',
                        children: themeBootstrap,
                        injectTo: 'head-prepend',
                    }];
                }
            }
        ],
        test: {
            globals: true,
            environment: 'jsdom',
            // setupFiles: ['./tests/setup.js'],
            include: ['tests/**/*.test.js'],
            exclude: [
                '**/node_modules/**',
                '**/_legacy_v1/**',
                '**/dist/**',
                '**/.claude/**',
                '**/.agent/**',
                'tests/firestore.rules.test.js',
                'tests/storage.rules.test.js',
            ],
        },
    };
});
