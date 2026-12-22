// Copies built pages the functions serve with preview tags added: dist/public.html to
// functions/public-profile-template.html (publicProfilePage, /user/**) and dist/pass.html to
// functions/pass-template.html (passPage, /pass/<link>).
// The copy is a build output (gitignored), so the template is always the exact page Vite built:
// same asset paths, preloads, theme bootstrap and build id as the hosting deploy next to it.
// Runs after every `vite build` (vite.config.js); --check runs before every functions deploy
// (firebase.json predeploy) and fails when the template is missing or differs from dist.
// Usage: node scripts/sync-page-templates.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const BUILT_PAGE = resolve(root, 'dist/public.html');
export const TEMPLATE = resolve(root, 'functions/public-profile-template.html');
// The Annual Pass page, served the same way for /pass/<link> by the passPage function.
export const PASS_PAGE = resolve(root, 'dist/pass.html');
export const PASS_TEMPLATE = resolve(root, 'functions/pass-template.html');

/** Both pages the functions serve. Returns the first problem, or null. */
export function syncPageTemplates({ check = false } = {}) {
    return syncPageTemplate({ check }) || syncPageTemplate({ builtPage: PASS_PAGE, template: PASS_TEMPLATE, check });
}

function read(path) {
    try { return readFileSync(path, 'utf8'); } catch { return null; }
}

/** Writes (or with check, compares) the template. Returns a problem message, or null when in sync. */
export function syncPageTemplate({ builtPage = BUILT_PAGE, template = TEMPLATE, check = false } = {}) {
    const built = read(builtPage);
    if (built === null) return `${builtPage} is missing; run npm run build`;
    if (read(template) === built) return null;
    if (check) return `${template} is missing or differs from ${builtPage}; run npm run build`;
    writeFileSync(template, built);
    return null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const problem = syncPageTemplates({ check: process.argv.includes('--check') });
    if (problem) {
        console.error(problem);
        process.exit(1);
    }
}
