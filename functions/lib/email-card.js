/**
 * The one design for TransitStats emails: the homepage's map, a heading, and a button or
 * a large code. Approved in PLA-1265. Everything passed in is escaped here.
 */
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[char]
  ));
}

// Our own site, so the picture and the button are the only addresses in the email. Drawn from the
// homepage's map; a PNG because mail apps don't show SVG.
const MAP_URL = 'https://transitstats.fyi/brand/email-map.png';
const MAP_BACKGROUND = '#e9efec';

const DARK = '.bg{background:#10201f!important}.card{background:#172b2a!important;border-color:#2a3632!important}'
  + '.ink{color:#eef8f4!important}.grey{color:#8fa39f!important}.muted{color:#c3d7d1!important}';
// The heading stays on one line on the narrowest phones too.
const NARROW = '.heading{font-size:27px!important}';
const FONT = 'font-family:Inter,-apple-system,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;';
const HEAVY = 'font-family:\'Schibsted Grotesk\',Inter,-apple-system,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;'
  + 'font-weight:900;letter-spacing:-.035em;';
const TABLE = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';

function buttonHtml({ label, link }) {
  return `<table ${TABLE}><tr><td align="center" bgcolor="#0a855c" style="background:#0a855c;border-radius:14px;">`
    + `<a href="${escapeHtml(link)}" style="display:block;padding:17px 24px;${FONT}font-size:17px;line-height:20px;`
    + `font-weight:700;color:#ffffff;text-decoration:none;">${escapeHtml(label)}</a></td></tr></table>`;
}

function codeHtml(code) {
  return `<p class="ink" style="margin:0;${HEAVY}font-size:48px;line-height:1;letter-spacing:.04em;color:#102a2a;">`
    + `${escapeHtml(code)}</p>`;
}

// A hyphen that can't break, so "sign-in" is never split over two lines.
const headingHtml = value => escapeHtml(value).replace(/-/g, '&#8209;');

// Both parts are escaped before the tags go in, so neither can add any of its own.
function noteHtml(note, bold) {
  const html = escapeHtml(note);
  return bold ? html.replace(escapeHtml(bold), words => `<strong>${words}</strong>`) : html;
}

/**
 * `greyEnd` is the end of the heading, in the homepage's grey. The map's cell has the map's own
 * background and least height, so a mail app that blocks pictures shows a plain strip there. The
 * picture is inline with an automatic width because Chrome then hides a blocked one completely.
 * `boldNote` is the part of the note to show in bold, word for word.
 * @param {{ title: string, heading: string, greyEnd?: string, note: string, boldNote?: string,
 *   button?: { label: string, link: string }, code?: string }} card
 */
function emailCard({ title, heading, greyEnd, button, code, note, boldNote }) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escapeHtml(title)}</title>
<style>
@media (prefers-color-scheme: dark){${DARK}}
@media (max-width: 359px){${NARROW}}
</style></head>
<body class="bg" style="margin:0;padding:0;background:#f4f7f6;">
<table class="bg" ${TABLE} style="background:#f4f7f6;"><tr><td align="center" style="padding:24px 16px;">
<!--[if mso]><table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table class="card" ${TABLE} style="max-width:480px;border-collapse:separate;background:#ffffff;border:1px solid #dce7e3;border-radius:22px;${FONT}">
<tr><td height="136" valign="top" bgcolor="${MAP_BACKGROUND}" style="height:136px;padding:0;background:${MAP_BACKGROUND};border-radius:21px 21px 0 0;font-size:0;line-height:0;"><img src="${MAP_URL}" width="478" height="228" alt="" style="display:inline;vertical-align:top;width:auto;max-width:100%;height:auto;border:0;border-radius:21px 21px 0 0;"></td></tr>
<tr><td align="left" style="padding:26px 26px 30px;">
<p class="muted" style="margin:0;font-size:16px;line-height:20px;font-weight:800;color:#4d6361;">TransitStats</p>
<h1 class="ink heading" style="margin:12px 0 22px;${HEAVY}font-size:35px;line-height:1;color:#102a2a;">${headingHtml(heading)}${greyEnd ? ` <span class="grey" style="color:#748784;">${headingHtml(greyEnd)}</span>` : ''}</h1>
${button ? buttonHtml(button) : codeHtml(code)}
<p class="muted" style="margin:22px 0 0;font-size:14px;line-height:1.5;color:#4d6361;">${noteHtml(note, boldNote)}</p>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`;
}

module.exports = { emailCard };
