// A localhost page showing a public profile's map picture (link preview and Save picture),
// drawn on this computer from live profile data. It redraws by itself when
// functions/lib/profile-picture.js changes, so no deploy or sign-in is needed.
// Usage: node scripts/preview-profile-picture.mjs <username> [port] [--wifi]
// --wifi also lets a phone on the same Wi-Fi open it. It only shows what the public profile shows.
import { createRequire } from 'node:module';
import { statSync } from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const PROFILE_URL = 'https://us-central1-transitstats-21ba4.cloudfunctions.net/publicProfile';
const PERIODS = ['all', 'year', 'month'];
const DRAWING = fileURLToPath(new URL('../functions/lib/profile-picture.js', import.meta.url));
const DOTS = fileURLToPath(new URL('../functions/lib/map-dots.js', import.meta.url));
const require = createRequire(import.meta.url);

const wifi = process.argv.includes('--wifi');
const [username, port = '5473'] = process.argv.slice(2).filter(arg => arg !== '--wifi');
if (!username) {
    console.error('Usage: node scripts/preview-profile-picture.mjs <username> [port] [--wifi]');
    process.exit(1);
}

const profiles = new Map();
async function getProfile(period) {
    if (!profiles.has(period)) {
        const response = await fetch(`${PROFILE_URL}?${new URLSearchParams({ user: username, period })}`);
        if (!response.ok) throw new Error(`Profile request failed: ${response.status}`);
        profiles.set(period, await response.json());
    }
    return profiles.get(period);
}

// Map tiles are kept between redraws: faster, and kinder to OpenStreetMap.
const tiles = new Map();
async function fetchTile(zoom, x, y) {
    const key = `${zoom}/${x}/${y}`;
    if (!tiles.has(key)) {
        const response = await fetch(`https://tile.openstreetmap.org/${key}.png`, {
            headers: { 'User-Agent': 'TransitStats/1.0 (+https://transitstats.fyi; social preview image)' },
        });
        if (!response.ok) return null;
        tiles.set(key, Buffer.from(await response.arrayBuffer()));
    }
    return tiles.get(key);
}

async function draw(shape, period) {
    // Always the code as it is on disk now.
    for (const file of [DRAWING, DOTS]) delete require.cache[file];
    const { renderProfilePicture } = require(DRAWING);
    return renderProfilePicture(await getProfile(period), { shape, fetchTile });
}

const version = () => [DRAWING, DOTS].map(file => statSync(file).mtimeMs).join('-');

const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Share picture preview</title>
<style>
body { margin: 0; padding: 24px; background: #cfd6d3; font: 600 15px system-ui; color: #102a2a; }
nav a { margin-right: 16px; color: inherit; } nav a[aria-current] { color: #087a54; }
main { display: flex; flex-wrap: wrap; gap: 28px; margin-top: 20px; align-items: flex-start; }
figure { margin: 0; flex: 1 1 480px; max-width: 900px; } figcaption { margin-bottom: 8px; }
.phone { flex: 0 1 390px; }
@media (max-width: 600px) { figure { flex-basis: 100%; } .phone { order: -1; } }
img { width: 100%; border-radius: 10px; box-shadow: 0 6px 24px #0003; }
</style>
<nav><a href="?period=all">All time</a><a href="?period=year">This year</a><a href="?period=month">This month</a></nav>
<main><figure><figcaption>Link preview</figcaption><img data-shape="wide" alt=""></figure>
<figure><figcaption>Save picture, Square</figcaption><img data-shape="square" alt=""></figure>
<figure class="phone"><figcaption>Save picture, Tall</figcaption><img data-shape="tall" alt=""></figure></main>
<script>
const period = new URLSearchParams(location.search).get('period') || 'all';
document.querySelector('nav a[href="?period=' + CSS.escape(period) + '"]')?.setAttribute('aria-current', 'page');
let shown = '';
async function check() {
    try {
        const now = await (await fetch('/version')).text();
        if (now === shown) return;
        shown = now;
        for (const img of document.images) img.src = '/' + img.dataset.shape + '.jpg?' + new URLSearchParams({ period, v: now });
    } catch { /* the preview server was stopped */ }
}
check();
setInterval(check, 1000);
</script>`;

http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const shape = url.pathname.match(/^\/(wide|square|tall)\.jpg$/)?.[1];
    const period = PERIODS.includes(url.searchParams.get('period')) ? url.searchParams.get('period') : 'all';
    try {
        if (shape) {
            const image = await draw(shape, period);
            res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' }).end(image);
        } else if (url.pathname === '/version') {
            res.writeHead(200, { 'Content-Type': 'text/plain' }).end(version());
        } else if (url.pathname === '/') {
            res.writeHead(200, { 'Content-Type': 'text/html' }).end(PAGE);
        } else {
            res.writeHead(404).end();
        }
    } catch (error) {
        console.error(error);
        res.writeHead(500, { 'Content-Type': 'text/plain' }).end(error.message);
    }
}).listen(Number(port), wifi ? '0.0.0.0' : '127.0.0.1', () => console.log(`http://localhost:${port}/`));
