import { profileAddress } from '../shared/short-links.js';
import { badgeText, pathD, placeTags, project, tagOf } from './shapes.js';

// The Annual Pass share pictures: 1080 x 1920 story pictures drawn on a canvas from the model. Everything is
// laid out in "u" (1% of the width, like the page), so the sizes match the story screens and the mockup.
export const PICTURES = [
    { id: 'nickname', label: 'Nickname' },
    { id: 'summary', label: 'Your year' },
    { id: 'board', label: 'Top routes' },
    { id: 'list', label: 'Ride stats' },
];
const FONT = "'Schibsted Grotesk', Inter, system-ui, sans-serif";
const EMOJI_FONT = "'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif";
const H_U = 100 * 16 / 9;
const FOOT_RIGHT = 'Annual Pass';
const BG = { nickname: '#4a3d5c', summary: '#b06a5c', board: '#1b1f27', list: '#3d5a73', blank: '#b06a5c' };
// What the board ranks: a year from a PRESTO file has no routes, so its stops.
const ranks = model => (model.rankedBy === 'stops' ? 'stops' : 'routes');
const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five'];

/** The web fonts the pictures use must be loaded before anything is drawn on a canvas. */
export async function loadPictureFonts() {
    try {
        await Promise.all([500, 600, 700, 800].map(w => document.fonts.load(`${w} 20px 'Schibsted Grotesk'`)));
        await document.fonts.ready;
    } catch { /* the fallback font draws instead */ }
}

const font = (c, weight, size) => { c.font = `${weight} ${size}px ${FONT}`; };
const spacing = (c, em, size) => { if ('letterSpacing' in c) c.letterSpacing = `${em * size}px`; };
const PAGE_SCREEN = { nickname: '.sk', summary: '.s4', board: '.s3', blank: '.s4' };
const bgOf = kind => (PAGE_SCREEN[kind] && document.querySelector(PAGE_SCREEN[kind])?.dataset.bg) || BG[kind];
const mixWhite = (hex, share) => '#' + [1, 3, 5].map(i => Math.round(255 * share + parseInt(hex.slice(i, i + 2), 16) * (1 - share)).toString(16).padStart(2, '0')).join('');

/** Draws text whose line box starts at `top` and is `lh` tall, so it sits where the page's CSS would put it. */
function textAt(c, text, x, top, lh) {
    c.textBaseline = 'alphabetic'; // before measuring: the font box is measured from the current baseline
    const m = c.measureText('Hg'); // the same line metrics for every string of one font
    const asc = m.fontBoundingBoxAscent ?? lh * .8, desc = m.fontBoundingBoxDescent ?? lh * .2;
    c.fillText(text, x, top + (lh - (asc + desc)) / 2 + asc);
}
/** The text cut to fit `maxW` with an ellipsis. */
function fit(c, text, maxW) {
    if (c.measureText(text).width <= maxW) return text;
    let s = text;
    while (s.length > 1 && c.measureText(`${s.trimEnd()}…`).width > maxW) s = s.slice(0, -1);
    return `${s.trimEnd()}…`;
}
/** The largest size (down to `min`) at which every text fits `maxW`. */
function fitSize(c, texts, weight, size, min, maxW, em = 0) {
    let s = size;
    for (; s > min; s -= .2) {
        font(c, weight, s); spacing(c, em, s);
        if (texts.every(t => c.measureText(t).width <= maxW)) break;
    }
    return Math.max(s, min);
}
const roundRect = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, r); };

// Rich text: [{ text, bold }] runs that wrap word by word.
function layoutRich(c, runs, maxW, { weight, boldWeight, size, em }) {
    const words = [[]];
    for (const run of runs) {
        for (const ch of run.text) {
            if (/\s/.test(ch)) { if (words.at(-1).length) words.push([]); continue; }
            const word = words.at(-1), last = word.at(-1);
            if (last && last.bold === run.bold) last.text += ch; else word.push({ text: ch, bold: run.bold });
        }
        // Whitespace inside a run already split the word; a run's end never glues two words together.
    }
    const lines = [];
    let line = null;
    const measure = word => word.reduce((w, r) => { font(c, r.bold ? boldWeight : weight, size); spacing(c, em, size); return w + c.measureText(r.text).width; }, 0);
    font(c, weight, size); spacing(c, em, size);
    const space = c.measureText(' ').width;
    for (const word of words.filter(w => w.length)) {
        const w = measure(word);
        if (line && line.width + space + w <= maxW) { line.words.push({ word, x: line.width + space }); line.width += space + w; }
        else { line = { words: [{ word, x: 0 }], width: w }; lines.push(line); }
    }
    return lines;
}
function drawRich(c, lines, x, top, lh, { weight, boldWeight, size, em, color, boldColor }) {
    lines.forEach((line, i) => {
        for (const { word, x: wx } of line.words) {
            let dx = x + wx;
            for (const r of word) {
                font(c, r.bold ? boldWeight : weight, size); spacing(c, em, size);
                c.fillStyle = r.bold ? boldColor : color;
                textAt(c, r.text, dx, top + i * lh, lh);
                dx += c.measureText(r.text).width;
            }
        }
    });
}
const runsOfHtml = html => String(html).split(/<\/?b>/).map((text, i) => ({ text, bold: i % 2 === 1 })).filter(r => r.text);

function foot(c, kind, model) {
    const summary = kind === 'summary', x = summary ? 6 : 8, weight = summary ? 600 : 700, lh = 3.4 * 1.2;
    // A public profile's address, so someone who sees the picture can find the rider.
    const address = model.profileUser ? profileAddress(model.profileUser) : 'transitstats.fyi';
    const right = (summary && model.through) || FOOT_RIGHT;
    // A long address makes both smaller, so they never run into each other.
    let size = 3.4;
    const width = () => { font(c, weight, size); spacing(c, 0, size); return c.measureText(address).width + c.measureText(right).width; };
    while (width() > 100 - 2 * x - 4 && size > 2) size -= .1;
    c.fillStyle = '#fff'; c.globalAlpha = summary ? 1 : .75;
    const top = H_U - (summary ? 6 : 8) - lh;
    c.textAlign = 'left'; textAt(c, address, x, top, lh);
    c.textAlign = 'right'; textAt(c, right, 100 - x, top, lh);
    c.textAlign = 'left'; c.globalAlpha = 1;
}
function label(c, text, model) {
    font(c, 800, 5); spacing(c, 0, 5);
    c.fillStyle = '#fff'; c.globalAlpha = .85; c.textAlign = 'left';
    textAt(c, fit(c, text, 84), 8, 10, 6); c.globalAlpha = 1;
}

function drawNickname(c, model, u) {
    label(c, model.picLabel, model);
    // The emoji for the nickname, over the ticket.
    c.font = `36px ${EMOJI_FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.shadowColor = 'rgba(0,0,0,.3)'; c.shadowBlur = 3 * u; c.shadowOffsetY = 2 * u; c.fillStyle = '#000';
    c.fillText(model.nickEmoji, 50, 24 + 18.5);
    c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0; c.textAlign = 'left';

    const x = 8, y = 72, w = 84, padX = 6, inner = w - padX * 2;
    // The nickname shrinks, rather than overflowing, when a line is long.
    const lines = model.nickname.lines;
    const nameSize = fitSize(c, lines, 800, 9.6, 5, inner, -.02);
    const say = layoutRich(c, model.ticketParts, inner - 25, { weight: 600, boldWeight: 800, size: 4, em: 0 });
    const sayLh = 4 * 1.3, topLh = 3.2 * 1.2;
    const sayTop = 2.2 + 4 + topLh + 3 + lines.length * nameSize + 4.2 + .3 + 3.4;
    const h = sayTop + say.length * sayLh + 4 + topLh + 4.4;

    c.save();
    c.translate(x + w / 2, y + h / 2); c.rotate(-2 * Math.PI / 180); c.translate(-w / 2, -h / 2);
    c.shadowColor = 'rgba(0,0,0,.22)'; c.shadowBlur = 3 * u; c.shadowOffsetY = 1.6 * u;
    c.fillStyle = '#f4ecd8'; roundRect(c, 0, 0, w, h, 1.6); c.fill();
    c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
    c.save(); roundRect(c, 0, 0, w, h, 1.6); c.clip();
    c.fillStyle = model.stripeColor; c.fillRect(0, 0, w, 2.2);
    c.restore();

    c.fillStyle = '#8a7f6c'; font(c, 700, 3.2); spacing(c, 0, 3.2);
    textAt(c, 'Transit nickname', padX, 2.2 + 4, topLh);
    c.fillStyle = '#2a2230';
    font(c, 800, nameSize); spacing(c, -.02, nameSize);
    const nameTop = 2.2 + 4 + topLh + 3;
    lines.forEach((line, i) => textAt(c, fit(c, line, inner), padX, nameTop + i * nameSize, nameSize));
    const ruleY = nameTop + lines.length * nameSize + 4.2 + .15;
    c.strokeStyle = '#cbbfa6'; c.lineWidth = .55; c.setLineDash([1.1, 1.1]);
    c.beginPath(); c.moveTo(padX, ruleY); c.lineTo(w - padX, ruleY); c.stroke(); c.setLineDash([]);
    drawRich(c, say, padX, sayTop, sayLh, { weight: 600, boldWeight: 800, size: 4, em: 0, color: '#5b5160', boldColor: '#2a2230' });
    c.fillStyle = '#8a7f6c'; font(c, 700, 3.2); spacing(c, 0, 3.2);
    textAt(c, `No. ${model.ticketNo}`, padX, sayTop + say.length * sayLh + 4, topLh);

    // The Validated stamp.
    c.save(); c.translate(w - 3 - 13.5, h - 3 - 13.5); c.rotate(-14 * Math.PI / 180);
    c.fillStyle = '#b06a5c'; c.beginPath(); c.arc(0, 0, 13.5, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#f4ecd8'; c.textAlign = 'center';
    font(c, 800, 4.1); spacing(c, .01, 4.1); textAt(c, 'Validated', 0, -2.76, 4.92);
    c.globalAlpha = .85; font(c, 700, 3); spacing(c, 0, 3); textAt(c, String(model.YEAR), 0, 2.16, 3.6);
    c.restore();
    c.restore();
    foot(c, 'nickname', model);
}

function drawSummary(c, model) {
    const bg = bgOf('summary');
    c.textAlign = 'left'; c.fillStyle = '#fff';
    font(c, 600, 3.8); spacing(c, 0, 3.8);
    textAt(c, fit(c, model.picLabel, 88), 6, 17, 3.8 * 1.2);
    const opts = { weight: 700, boldWeight: 700, size: 7.6, em: -.025, color: mixWhite(bg, .48), boldColor: '#fff' };
    const lines = layoutRich(c, runsOfHtml(model.sumPic), 88, opts);
    drawRich(c, lines, 6, 17 + 3.8 * 1.2 + 3, 7.6 * 1.14, opts);

    // The route map: the same square, in the same place, as the story screen. When a top route has
    // no map line, the ranked list stands in for the map, as it does on the screen.
    const ranked = model.order.filter(n => model.shapes[n]);
    if (model.top5.length && !model.top5.every(r => r.hasShape)) drawRows(c, model.top5, bg, H_U - 20);
    else if (ranked.length) {
        const side = H_U * .44, size = 400, f = project(ranked.map(n => model.shapes[n].pts), size, size, 22);
        const max = model.rideCounts[ranked[0]];
        c.save();
        c.translate(50 - side / 2, H_U - 13 - side); c.scale(side / size, side / size);
        c.strokeStyle = '#fff'; c.miterLimit = 4;
        for (const n of [...ranked].reverse()) {
            const share = model.rideCounts[n] / max;
            c.lineWidth = 2 + share * 4; c.globalAlpha = .4 + share * .6;
            c.stroke(new Path2D(pathD(model.shapes[n].pts, f)));
        }
        c.restore();
        routeTags(c, model, ranked, p => { const [px, py] = f(p); return [50 - side / 2 + px * side / size, H_U - 13 - side + py * side / size]; });
    }
    foot(c, 'summary', model);
}


/** A route-number badge at one end of each line on the summary map, nudged so no two overlap. */
function routeTags(c, model, ranked, toPic) {
    const colorOf = key => model.top5.find(r => r.key === key)?.color || '#5b6472';
    font(c, 800, 3.2); spacing(c, 0, 3.2);
    const lines = ranked.map(key => ({ key, pts: model.shapes[key].pts.map(toPic), w: c.measureText(tagOf(key)).width + 2.6 }));
    for (const spot of placeTags(lines, { h: 5, gap: .8, minX: 4, maxX: 96, cx: 50 })) {
        const color = colorOf(spot.key);
        const px = c.getTransform().a; c.shadowColor = 'rgba(0,0,0,.25)'; c.shadowBlur = .8 * px; c.shadowOffsetY = .3 * px;
        c.fillStyle = color; roundRect(c, spot.x, spot.y, spot.w, spot.h, 1.2); c.fill();
        c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
        c.fillStyle = badgeText(color); c.textAlign = 'center'; textAt(c, tagOf(spot.key), spot.x + spot.w / 2, spot.y, spot.h);
    }
    c.textAlign = 'left';
}

function drawBoard(c, model, u) {
    label(c, model.picLabel, model);
    const rows = model.top5, x = 6, y = 30, w = 88, pad = 4, innerW = w - pad * 2;
    const headLh = 3.4 * 1.2, rowsTop = y + pad + headLh + 2.2 + .1 + 1;
    const h = rowsTop + rows.length * 11 + 2 - y;

    c.shadowColor = 'rgba(0,0,0,.4)'; c.shadowBlur = 4 * u; c.shadowOffsetY = 2 * u;
    c.fillStyle = '#0d0f13'; roundRect(c, x, y, w, h, 2); c.fill();
    c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
    c.save(); roundRect(c, x, y, w, h, 2); c.clip();
    c.strokeStyle = '#2b2f37'; c.lineWidth = 1.6; roundRect(c, x, y, w, h, 2); c.stroke();
    c.restore();

    c.fillStyle = '#c98a2e'; font(c, 700, 3.4); spacing(c, 0, 3.4);
    c.textAlign = 'left'; textAt(c, `Top ${ranks(model)}`, x + pad, y + pad, headLh);
    c.textAlign = 'right'; textAt(c, 'Rides', x + w - pad, y + pad, headLh);
    c.fillStyle = '#262a31'; c.fillRect(x + pad, y + pad + headLh + 2.2, innerW, .1);

    rows.forEach((r, i) => {
        const top = rowsTop + i * 11, first = i === 0;
        if (i < rows.length - 1) { c.fillStyle = '#1b1e24'; c.fillRect(x + pad, top + 10.9, innerW, .1); }
        // A named line (Lakeshore West) gets its initials on the badge and its full name beside it.
        // A stop has no badge, so its name starts at the edge.
        const tag = tagOf(r.key), bx = x + pad, bw = 11, nameAt = tag ? bw + 3 : 0;
        if (tag) {
            c.fillStyle = r.color; roundRect(c, bx, top + 2, bw, 7, 1.4); c.fill();
            const tagSize = fitSize(c, [tag], 800, 3.8, 2, bw - 1.6);
            font(c, 800, tagSize); spacing(c, 0, tagSize);
            c.fillStyle = badgeText(r.color); c.textAlign = 'center'; textAt(c, tag, bx + bw / 2, top + 2, 7);
        }
        font(c, 700, 4.4); spacing(c, 0, 4.4);
        const countText = String(r.count), countW = c.measureText(countText).width;
        if (first) { c.shadowColor = 'rgba(255,170,60,.6)'; c.shadowBlur = 2 * u; }
        c.textAlign = 'left'; c.fillStyle = first ? '#ffd98f' : '#ffbf57';
        textAt(c, fit(c, r.name, innerW - nameAt - 3 - countW), bx + nameAt, top, 11);
        c.textAlign = 'right'; c.fillStyle = first ? '#ffd98f' : '#ffcf7a';
        textAt(c, countText, x + w - pad, top, 11);
        c.shadowColor = 'transparent'; c.shadowBlur = 0; c.textAlign = 'left';
    });

    // "145 routes in all, and these five came out on top." (left out when the board shows every route)
    // Only when the board leaves routes out: "5 routes in all, and these five" says nothing.
    if (model.routeCount > rows.length && rows.length) {
        const k = rows.length, these = k <= 5 ? NUMBER_WORDS[k] : String(k);
        const html = `<b>${model.routeCount} ${ranks(model)}</b> in all, and these ${these} came out on top.`;
        const opts = { weight: 600, boldWeight: 800, size: 6.2, em: 0, color: '#fff', boldColor: '#fff' };
        const lines = layoutRich(c, runsOfHtml(html), 84, opts);
        drawRich(c, lines, 8, y + h + 11, 6.2 * 1.2, opts);
    }
    foot(c, 'board', model);
}

// The ranked list: a few numbers the summary picture doesn't use, then the top routes with their ride counts.
function drawList(c, model) {
    const bg = BG.list;
    c.textAlign = 'left'; c.fillStyle = '#fff';
    font(c, 600, 3.8); spacing(c, 0, 3.8);
    textAt(c, fit(c, model.picLabel, 88), 6, 17, 3.8 * 1.2);
    const opts = { weight: 700, boldWeight: 700, size: 7.6, em: -.025, color: mixWhite(bg, .55), boldColor: '#fff' };
    drawRich(c, layoutRich(c, runsOfHtml(model.listPic), 88, opts), 6, 17 + 3.8 * 1.2 + 3, 7.6 * 1.14, opts);

    drawRows(c, model.top5, bg, H_U - 28);
    foot(c, 'summary', model);
}

// What a friend sees at the end of a shared story: the year picture with its numbers and routes left blank.
function drawBlank(c, model, u) {
    const blank = (x, y, w, h, r) => { c.fillStyle = 'rgba(255,255,255,.14)'; roundRect(c, x, y, w, h, r); c.fill(); c.strokeStyle = 'rgba(255,255,255,.6)'; c.lineWidth = .45; c.setLineDash([1.6, 1.2]); c.stroke(); c.setLineDash([]); };
    label(c, `Your ${model.YEAR}`, model);
    [['rides', 25], ['hours on board', 19], ['days in a row', 14]].forEach(([text, w], i) => {
        const top = 24 + i * 11.6;
        blank(8, top, w, 9, 2);
        font(c, 700, 7.6); spacing(c, -.025, 7.6); c.fillStyle = '#fff'; textAt(c, text, 8 + w + 2.6, top, 9);
    });
    [46, 38, 52, 34, 42].forEach((w, i) => {
        const top = 98 + i * 11.7;
        if (i) { c.fillStyle = 'rgba(255,255,255,.16)'; c.fillRect(8, top, 84, .25); }
        blank(8, top + 2.1, 13.3, 7.5, 1.6);
        c.fillStyle = 'rgba(255,255,255,.22)'; roundRect(c, 25, top + 4.2, w, 3.3, 1.65); c.fill(); roundRect(c, 84, top + 4.2, 8, 3.3, 1.65); c.fill();
    });
    c.save(); c.translate(50, 79); c.rotate(-4 * Math.PI / 180);
    c.shadowColor = 'rgba(0,0,0,.28)'; c.shadowBlur = 3 * u; c.shadowOffsetY = 1.4 * u;
    c.fillStyle = '#f4ecd8'; roundRect(c, -39, -9.5, 78, 19, 2); c.fill();
    c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
    c.fillStyle = '#2a2230'; c.textAlign = 'center'; font(c, 800, 9.4); spacing(c, -.02, 9.4); textAt(c, 'Your stats here', 0, -5.6, 11.2);
    c.restore();
    foot(c, 'blank', { YEAR: model.YEAR });   // never the rider's own address: this one is the friend's
}

/** The ranked routes as rows (badge, name, ride count), ending at `bottom`. */
function drawRows(c, rows, bg, bottom) {
    const rowH = 11.7, x = 6, w = 88, top0 = bottom - rows.length * rowH;
    rows.forEach((r, i) => {
        const top = top0 + i * rowH;
        if (i) { c.fillStyle = 'rgba(255,255,255,.16)'; c.fillRect(x, top, w, .25); }
        const tag = tagOf(r.key), bw = 13.3, bh = 7.5, by = top + (rowH - bh) / 2, nameAt = tag ? bw + 3.3 : 0;
        if (tag) {
            c.fillStyle = r.color; roundRect(c, x, by, bw, bh, 1.6); c.fill();
            const tagSize = fitSize(c, [tag], 800, 3.9, 2, bw - 2);
            font(c, 800, tagSize); spacing(c, 0, tagSize);
            c.fillStyle = badgeText(r.color); c.textAlign = 'center'; textAt(c, tag, x + bw / 2, by, bh);
        }
        font(c, 700, 4.7); spacing(c, 0, 4.7);
        const countText = String(r.count), countW = c.measureText(countText).width;
        c.textAlign = 'left'; c.fillStyle = '#fff';
        textAt(c, fit(c, r.name, w - nameAt - 3 - countW), x + nameAt, top, rowH);
        c.textAlign = 'right'; c.fillStyle = mixWhite(bg, .75);
        textAt(c, countText, x + w, top, rowH);
    });
    c.textAlign = 'left';
}

/** One picture as a canvas, `width` px wide (1080 for the file, smaller for a thumbnail). Fonts should be loaded first. */
export function renderPicture(model, kind, width = 1080) {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = Math.round(width * 16 / 9);
    const c = canvas.getContext('2d'), u = width / 100;
    c.fillStyle = bgOf(kind); c.fillRect(0, 0, width, canvas.height);
    c.scale(u, u);
    if (kind === 'nickname') drawNickname(c, model, u);
    else if (kind === 'summary') drawSummary(c, model);
    else if (kind === 'list') drawList(c, model);
    else if (kind === 'blank') drawBlank(c, model, u);
    else drawBoard(c, model, u);
    return canvas;
}

/**
 * The link preview for a shared story (1200 x 630, what iMessage and social apps show for the link):
 * the rider's year on the left, their summary picture on the right.
 */
export function renderLinkPreview(model) {
    const canvas = document.createElement('canvas');
    canvas.width = 1200; canvas.height = 630;
    const c = canvas.getContext('2d'), bg = bgOf('summary');
    c.fillStyle = bg; c.fillRect(0, 0, 1200, 630);
    const pic = renderPicture(model, 'summary', 540);
    c.save(); c.translate(905, 330); c.rotate(-0.05);
    c.shadowColor = 'rgba(0,0,0,.3)'; c.shadowBlur = 40; c.shadowOffsetY = 16;
    const h = 600, w = h * 9 / 16;
    c.beginPath(); c.roundRect(-w / 2, -h / 2 + 40, w, h, 26); c.fillStyle = bg; c.fill(); c.shadowColor = 'transparent';
    c.clip(); c.drawImage(pic, -w / 2, -h / 2 + 40, w, h); c.restore();
    c.fillStyle = '#fff'; c.textBaseline = 'alphabetic'; c.textAlign = 'left';
    const name = model.NAME ? `${model.NAME}’s ${model.YEAR}` : String(model.YEAR);
    font(c, 800, 92); spacing(c, -0.03, 92);
    c.fillText(name, 72, 250);
    c.fillStyle = mixWhite(bg, .55); c.fillText('on transit', 72, 350);
    c.fillStyle = '#fff'; font(c, 700, 40); spacing(c, -0.01, 40);
    c.fillText(`${Number(model.total || 0).toLocaleString('en-US')} rides`, 72, 440);
    font(c, 600, 28); spacing(c, 0, 28); c.globalAlpha = .8;
    c.fillText('TransitStats Annual Pass', 72, 560); c.globalAlpha = 1;
    return canvas;
}
