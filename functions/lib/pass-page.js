const fs = require('node:fs');
const path = require('node:path');
const { onRequest } = require('firebase-functions/v2/https');

// A shared Annual Pass link (/pass/<id>): the Pass page with preview tags naming the rider's year, so
// iMessage and social apps show their story instead of the generic card. The picture is the one the
// rider's phone drew when they shared (passShares/{id}.preview), served by passPreview.
// The page is a copy of dist/pass.html made by every build (scripts/sync-public-profile-template.mjs).
const TEMPLATE_PATH = path.join(__dirname, '..', 'pass-template.html');
let template = null;
function getTemplate() {
  if (template === null) template = fs.readFileSync(TEMPLATE_PATH, 'utf8');
  return template;
}
const ORIGIN = 'https://transitstats.fyi';
const ID = /^[a-z0-9]{8,40}$/;

const escapeHtml = value => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

async function readShare(id) {
  if (!ID.test(id)) return null;
  const { db } = require('./db/core');
  const snap = await db.collection('passShares').doc(id).get();
  return snap.exists ? snap.data() : null;
}

/** The preview tags for one shared story, or null when the story can't be read. */
function previewTags(id, share) {
  let model;
  try { model = JSON.parse(share.model); } catch { return null; }
  const name = String(model.NAME || '').replace(/<[^>]*>/g, '').slice(0, 40);
  const year = Number(share.year) || '';
  const rides = Number(model.total) || 0;
  const title = name ? `${name}’s ${year} on transit` : `A ${year} on transit`;
  const description = `${rides.toLocaleString('en-US')} rides, told as a story you tap through. An Annual Pass from TransitStats.`;
  const url = `${ORIGIN}/pass/${id}`;
  const image = share.preview ? `${ORIGIN}/pass-preview/${id}-${Number(share.updatedAt) || 0}.jpg` : `${ORIGIN}/brand/og-pass.png`;
  return `
    <meta property="og:title" content="${escapeHtml(title)}">
    <meta property="og:description" content="${escapeHtml(description)}">
    <meta property="og:url" content="${escapeHtml(url)}">
    <meta property="og:image" content="${escapeHtml(image)}">
    <meta name="twitter:title" content="${escapeHtml(title)}">
    <meta name="twitter:image" content="${escapeHtml(image)}">`;
}

/** The built page with its generic preview tags swapped for this story's. */
function pageFor(html, tags) {
  if (!tags) return html;
  const stripped = html.replace(/\s*<meta (?:property="og:(?:title|description|url|image)"|name="twitter:(?:title|image)")[^>]*>/g, '');
  return stripped.replace('</head>', () => `${tags}\n</head>`);
}

async function handlePassPage(req, res) {
  const id = String(req.path || '').match(/^\/pass\/([a-z0-9]+)\/?$/)?.[1] || '';
  let tags = null;
  try {
    const share = await readShare(id);
    if (share) tags = previewTags(id, share);
  } catch (error) {
    console.error('Pass page lookup failed:', error.message);
  }
  res.set('Content-Type', 'text/html; charset=utf-8');
  res.set('Cache-Control', 'no-cache');
  res.status(200).send(pageFor(getTemplate(), tags));
}

async function handlePassPreview(req, res) {
  const id = String(req.path || '').match(/^\/pass-preview\/([a-z0-9]+)(?:-\d+)?\.jpg$/)?.[1] || '';
  const share = await readShare(id).catch(() => null);
  const data = String(share?.preview || '').match(/^data:image\/jpeg;base64,(.+)$/)?.[1];
  if (!data) { res.redirect(302, '/brand/og-pass.png'); return; }
  res.set('Content-Type', 'image/jpeg');
  res.set('Cache-Control', 'public, max-age=300, s-maxage=3600');
  res.status(200).send(Buffer.from(data, 'base64'));
}

exports.passPage = onRequest({ concurrency: 40, maxInstances: 4 }, handlePassPage);
exports.passPreview = onRequest({ concurrency: 40, maxInstances: 4 }, handlePassPreview);
exports.previewTags = previewTags;
exports.pageFor = pageFor;
