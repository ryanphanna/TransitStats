import { ctx as story, TOPROUTES } from './ctx.js';
import * as clock from './clock.js';
import { badgeText, pathD, placeTags, project, tagOf } from './shapes.js';

// The rider's own mascot, small and quiet, somewhere in the station. Anyone without one (an unknown city)
// gets nothing extra, and nobody gets another city's.
function stationMascot(name) {
  switch (name) {
    case 'Bagel': return `<g><rect x="89.6" y="159" width="8.8" height="11" rx=".6" fill="#3a3f49"/><path d="M88.6 159l.9 -4h8.6l.9 4z" fill="#5b4a3f"/><path d="M91 159l.4 -4M94 159l.1 -4M97 159l-.3 -4" stroke="#7a6454" stroke-width=".7"/>
      <rect x="90.8" y="162.4" width="6.4" height="3.6" rx=".5" fill="#252932"/><circle cx="94" cy="152.6" r="2" fill="none" stroke="#b58a52" stroke-width="1.2"/></g>`;
    case 'Bodega': return `<g transform="translate(66 158.4)"><ellipse rx="4" ry="2.1" fill="#9a6b3e"/><path d="M-3.4 -1.2l-.4 -2.6l1.6 1.1z M-.4 -1.8l.5 -2.5l1.4 1.5z" fill="#9a6b3e" transform="translate(-1.2 .2)"/>
      <circle cx="-3.2" cy="-.6" r="1.7" fill="#a8774a"/><path d="M3.6 .8q2.2 .4 2 -1.6" fill="none" stroke="#9a6b3e" stroke-width="1" stroke-linecap="round"/><path d="M-1 -1.8q.8 1.6 0 3.4M1.2 -1.9q.8 1.6 0 3.4" stroke="#7a5230" stroke-width=".5" fill="none"/></g>`;
    case 'Sourdough': return `<g><path d="M52.4 158.4q1.2 -1.4 3 -.6" fill="none" stroke="#2f343d" stroke-width=".5"/><rect x="52" y="157.4" width="4.8" height="5.8" rx="1" fill="#6a5646"/>
      <g transform="rotate(-30 54.6 156.6)"><ellipse cx="54.6" cy="156.6" rx="3" ry="1.5" fill="#c99a5e"/><path d="M53.4 155.7l.8 1.7M55 155.5l.8 1.8" stroke="#e8cc98" stroke-width=".45"/></g></g>`;
    case 'Umbrella': return `<g><path d="M81.6 173.6L85 154.5" stroke="#4c556a" stroke-width=".9" stroke-linecap="round"/><path d="M85 154.5l-1.2 -3.6q-2.4 1.4 -3 4.8z" fill="#5a6b8c"/><path d="M81.6 173.6q-.1 1.6 -1.4 1.2" fill="none" stroke="#6a7384" stroke-width=".8" stroke-linecap="round"/></g>`;
    default: return '';
  }
}

// The same train as on the seasons screen, at the same size and track height (that screen draws
// its scene at .476 phone units per unit with the rail at 149.4), so it pulls in looking identical.
// The tunnel draws it too, at the spot where the station's train starts rolling in.
export const RAIL = 149.4, TRAIN_FROM = -4, TRAIN_REST = 6.7;
export function trainMarkup(stripe) {
  const K = .476;
  const car = (x, front) => `<g transform="translate(${x} 0)"><rect width="100" height="26" rx="${front ? 7 : 5}" fill="#f5f7fa"/><rect y="15" width="100" height="3" fill="${stripe}"/>
    ${(front ? [10, 30, 50, 70] : [8, 28, 48, 68]).map(w => `<rect x="${w}" y="5" width="13" height="8" rx="2" fill="#2b3440"/>`).join('')}
    ${front ? '<path d="M86 5h7a4 4 0 0 1 4 4v4h-11z" fill="#2b3440"/>' : '<rect x="86" y="4" width="8" height="18" rx="1.5" fill="#2b3440"/>'}
    <circle cx="18" cy="27" r="3.4" fill="#2b2f36"/><circle cx="82" cy="27" r="3.4" fill="#2b2f36"/></g>`;
  return `<g transform="translate(0 ${(RAIL - 30 * K).toFixed(2)}) scale(${K})">${car(-106, false)}<rect x="-7" y="16" width="8" height="3" fill="#2b2f36"/>${car(0, true)}</g>`;
}

// Where the tunnel ends, left of the station's own picture (so it's off the screen once the train has stopped): a
// concrete end wall with an arch in it. Like the mountain the train went in by (seasons.js), it's drawn in two pieces:
// the wall and the dark arch behind the train, and the arch's near side in front of it. So the train goes behind the
// near side, and its nose comes out of the arch into the station.
const MOUTH = 105;   // how far the station's light reaches back along the tunnel wall
// The near side is wider than the train on screen: it's all out of sight before its nose comes out of the arch.
export const EXIT = { left: -60, right: -3, from: -29, to: -9, top: RAIL - 26 };   // the wall, and the arch in it, whose straight sides are taller than the train
const concrete = (x, w) => `<rect x="${x}" width="${w}" height="${RAIL - 1}" fill="#565e6b"/>${[22, 44, 66, 88, 110].map(y => `<path d="M${x} ${y}h${w}" stroke="#474e5a" stroke-width=".5"/>`).join('')}${[-52, -44, -36].filter(v => v > x && v < x + w).map(v => `<path d="M${v} 0V${RAIL - 1}" stroke="#474e5a" stroke-width=".5"/>`).join('')}`;
function tunnelMouth() {
  const floor = RAIL + 4.4, { left, right, from, to, top } = EXIT, mid = (from + to) / 2, r = (to - from) / 2, foot = RAIL - 1;
  const arch = (d = 0) => `M${from - d} ${foot}V${top + r}A${r + d} ${r + d} 0 0 1 ${to + d} ${top + r}V${foot}`;
  return `<defs>
      <linearGradient id="mouthLight" x1="1" x2="0"><stop offset="0" stop-color="#ffe9bd" stop-opacity=".2"/><stop offset=".5" stop-color="#ffe9bd" stop-opacity=".05"/><stop offset="1" stop-color="#ffe9bd" stop-opacity="0"/></linearGradient>
      <linearGradient id="archDark"><stop offset="0" stop-color="#08090c"/><stop offset="1" stop-color="#1b1f27"/></linearGradient>
    </defs>
    <rect x="${-MOUTH}" width="${MOUTH + left}" height="${RAIL - 1}" fill="url(#mouthLight)"/>
    <rect x="${right}" y="40" width="${1 - right}" height="${RAIL - 41}" fill="#2a2f38"/><rect x="${right}" width="${1 - right}" height="40" fill="#15181e"/>
    ${Array.from({ length: 17 }, (_, i) => `<path d="M${right} ${68 + i * 5}H1" stroke="#323843" stroke-width=".4"/>`).join('')}<rect x="${right}" y="104" width="${1 - right}" height="1.8" fill="#c94b3f"/>
    ${concrete(left, right - left)}<rect x="${right - 1.1}" width="1.1" height="${foot}" fill="#3d444f"/>
    <path d="${arch(2.4)}Z" fill="#7d8795"/><path d="${arch()}Z" fill="url(#archDark)"/>
    <rect x="${mid - 4.5}" y="${top - 11}" width="9" height="1.8" rx=".9" fill="#fff6dc"/>
    <rect x="${left}" y="${foot}" width="${1 - left}" height="1.4" fill="#2b2f36"/>
    <path d="M-28 177.8L-3 ${floor}H1V177.8Z" fill="#8d939c"/><path d="M-28 177.8L-3 ${floor}H1" fill="none" stroke="#f0c43c" stroke-width="1.4" transform="translate(0 .7)"/>`;
}
// The arch's near side, drawn over the train.
const mouthFront = () => { const { left, from, top } = EXIT, edge = top + 10; return `<g clip-path="url(#nearSide)">${concrete(left, from - left)}<rect x="${from - 2.4}" y="${edge}" width="2.4" height="${RAIL - 1 - edge}" fill="#7d8795"/></g><clipPath id="nearSide"><rect x="${left}" y="${edge}" width="${from - left}" height="${RAIL - 1 - edge}"/></clipPath><rect x="${left}" width="1.1" height="${RAIL - 1}" fill="#7d8795"/>`; };

// The station and departure board.
export function buildStation(model) {
  const st = document.getElementById('station'), stripe = model.stripeColor;
  // The same train as on the seasons screen, at the same size and track height (that screen draws
  // its scene at .476 phone units per unit with the rail at 149.4), so it pulls in looking identical.
  const trainSvg = trainMarkup(stripe);
  st.innerHTML = `<g class="slides">
    <rect width="100" height="177.8" fill="#2a2f38"/>
    <rect y="0" width="100" height="40" fill="#15181e"/>
    ${[12, 37, 62, 87].map(x => `<rect x="${x - 6}" y="38" width="12" height="1.6" rx=".8" fill="#fff6dc" opacity=".9"/>`).join('')}
    <path d="M36 40V66.5M64 40V66.5" stroke="#5b616c" stroke-width=".6"/>
    ${/* tiled wall: a quiet grid */''}
    ${Array.from({ length:17 }, (_, i) => `<path d="M0 ${68 + i * 5}H100" stroke="#323843" stroke-width=".4"/>`).join('')}
    ${Array.from({ length:13 }, (_, i) => `<path d="M${i * 8.4 + 3} 68V149" stroke="#2f343e" stroke-width=".4"/>`).join('')}
    <g opacity=".95">
      <rect x="8" y="72" width="13" height="18" rx=".6" fill="#2d3947"/><circle cx="14.5" cy="79" r="3" fill="#3b4a5a"/><rect x="10.5" y="84" width="8" height="1.2" fill="#3b4a5a"/><rect x="10.5" y="86.4" width="5" height="1.2" fill="#3b4a5a"/>
      <rect x="79" y="74" width="13" height="16" rx=".6" fill="#3a2f3a"/><rect x="81.5" y="77" width="8" height="5" fill="#4a3b4a"/><rect x="81.5" y="84" width="8" height="1.2" fill="#4a3b4a"/><rect x="81.5" y="86.4" width="4.5" height="1.2" fill="#4a3b4a"/>
      <rect x="93.4" y="78" width="5" height="9" rx=".5" fill="#2e3a34"/><rect x="1.4" y="78" width="5" height="9" rx=".5" fill="#32353f"/>
    </g>
    <g id="stationSign"></g>
    <rect y="104" width="100" height="1.8" fill="#c94b3f"/>
    <rect y="${RAIL - 1}" width="100" height="1.4" fill="#2b2f36"/>
    <rect y="${RAIL + .4}" width="100" height="4" fill="#111317"/>
    <rect y="${RAIL + 4.4}" width="100" height="40" fill="#8d939c"/><rect y="${RAIL + 4.4}" width="100" height="1.4" fill="#f0c43c"/>
    ${/* last, so its edge covers the join */ tunnelMouth()}
    </g>
    <g id="stationTrain">${trainSvg}</g>
    <g class="slides">
    ${mouthFront()}
    <g fill="#272b33">
      <rect x="12.6" y="40" width="4.4" height="130"/><rect x="83" y="40" width="4.4" height="130"/>
    </g>
    <g fill="#363c47"><rect x="12.6" y="40" width=".9" height="130"/><rect x="83" y="40" width=".9" height="130"/></g>
    ${[[22, 160], [60, 160]].map(([x, y]) => `<g><rect x="${x}" y="${y}" width="20" height="2" rx=".5" fill="#3c424d"/><rect x="${x + 1.5}" y="${y + 2}" width="1.2" height="5" fill="#2b2f37"/><rect x="${x + 17.3}" y="${y + 2}" width="1.2" height="5" fill="#2b2f37"/></g>`).join('')}
    ${[[27, 153, '#4b5563', '#d2b8a0', 1], [34, 153, '#5a4b57', '#c9ad98', .8]].map(([x, y, c, h, k]) => `<g transform="translate(${x} ${y}) scale(${k})"><rect x="-2" y="0" width="4" height="7" rx="1.6" fill="${c}"/><rect x="-2" y="6" width="7" height="1.8" rx=".8" fill="${c}"/><circle cy="-2.2" r="1.7" fill="${h}"/></g>`).join('')}
    ${[[50, 168, '#44556a', '#d2b8a0', 1.15], [57, 169, '#5a4a40', '#b99a86', .95], [72, 168, '#4a5a4d', '#d8c0aa', 1.1]].map(([x, y, c, h, k]) => `<g transform="translate(${x} ${y}) scale(${k})"><rect x="-1.5" y="-5" width="1.2" height="5" fill="#23262d"/><rect x=".3" y="-5" width="1.2" height="5" fill="#23262d"/><rect x="-2.2" y="-12" width="4.4" height="8" rx="1.8" fill="${c}"/><circle cy="-14.2" r="1.8" fill="${h}"/></g>`).join('')}
    ${stationMascot(model.mascot)}</g>`;
  // The rider's most-used stop on a wall sign, set as text; with no known stop there is no sign.
  if (model.stationName) {
    const NS = 'http://www.w3.org/2000/svg', g = st.querySelector('#stationSign'), el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
    const name = String(model.stationName).trim(), size = name.length > 20 ? 3 : 3.6, text = el('text', { x: 50, y: 114.4, 'text-anchor': 'middle', 'font-size': size, 'font-weight': 700, fill: '#c3cdd8', 'font-family': 'Schibsted Grotesk, sans-serif' });
    text.textContent = name;
    if (name.length * size * .58 > 42) { text.setAttribute('textLength', 42); text.setAttribute('lengthAdjust', 'spacingAndGlyphs'); }
    g.append(el('rect', { x: 27, y: 108, width: 46, height: 9, rx: 1, fill: '#1f3a44' }), el('rect', { x: 27, y: 108, width: 46, height: 9, rx: 1, fill: 'none', stroke: '#3b6270', 'stroke-width': .4 }), text);
  }
  // Names and numbers reach the page as text, never as markup.
  const board = document.getElementById('board');
  board.innerHTML = `<div class="arriveSign" aria-hidden="true">Now arriving</div><div class="head"><span>Top ${model.rankedBy === 'stops' ? 'stops' : 'routes'}</span><span>Rides</span></div>`;   // the sign gives way to the routes as the view zooms in
  // Nothing to rank (no ride matched to a stop): no board, just the platform.
  board.hidden = !model.top5.length;
  model.top5.forEach((r, i) => {
    // A named line (Lakeshore West) gets its initials on the badge and its full name beside it.
    const tag = /^[A-Za-z]/.test(r.key) && r.key.length > 4 ? r.key.split(/\s+/).map(w => w[0]).join('').toUpperCase() : r.key;
    const row = document.createElement('div');
    row.className = `row ${i === 0 ? 'first' : ''}`;
    row.dataset.rank = i;
    const badge = document.createElement('span'), name = document.createElement('span'), n = document.createElement('span');
    badge.className = 'badge'; badge.style.background = r.color; badge.style.color = badgeText(r.color); badge.textContent = tag;
    name.textContent = r.name;
    n.className = 'n'; n.textContent = r.count;
    // A stop has no number of its own, so its row is just the name and the count.
    if (r.key) row.append(badge, name, n); else { row.classList.add('noBadge'); row.append(name, n); }
    board.appendChild(row);
  });
}
/** How much sooner the board comes up when the train is already standing there, in ms. */
export const ARRIVED_EARLY = 2200;
// Back to an empty platform, before the train comes in (again).
export function clearStation() {
  const s3 = document.querySelector('.s3');
  (runStation.timers || []).forEach(clock.cancel); cancelAnimationFrame(runStation.raf);
  s3.classList.remove('zoom', 'lit', 'pan', 'away', 'arriving');
  document.querySelectorAll('#board .row').forEach(r => r.classList.remove('in'));
}
// The camera, `z` times closer (CLOSE in the tunnel): it moves in on the front of the train, with the track lower on the screen.
export const CLOSE = 2.2, CAM_X = 28, DROP = 12;
export const camLeft = z => CAM_X * (1 - z), camTop = z => RAIL * (1 - z) + DROP * (z - 1) / (CLOSE - 1);
export const camera = z => `translate(${camLeft(z).toFixed(3)} ${camTop(z).toFixed(3)}) scale(${z.toFixed(4)})`;
// Everything but the train, `x` phone units to the right of where it stands. The tunnel slides it in (tunnel.js).
export function placeStation(x, trainX, z = 1) {
  const s3 = document.querySelector('.s3');
  const near = x < 105 + MOUTH;   // drawn just before its light comes into view
  s3.classList.toggle('arriving', near);
  if (!near) return;
  s3.querySelectorAll('.slides').forEach(g => g.setAttribute('transform', `${camera(z)} translate(${x.toFixed(2)} 0)`));
  const rig = s3.querySelector('.rig').style;
  rig.translate = x > 0 ? `calc(var(--u) * ${(camLeft(z) + x * z).toFixed(2)}) calc(var(--u) * ${camTop(z).toFixed(2)})` : '';
  rig.scale = z > 1 ? z.toFixed(4) : '';
  document.getElementById('stationTrain').setAttribute('transform', `${camera(z)} translate(${trainX.toFixed(2)} 0)`);
}
/** Runs the station. `arrived`: the train already pulled in from the tunnel, so it goes straight on to the board. */
export function runStation({ arrived = false } = {}) {
  const s3 = document.querySelector('.s3'), train = document.getElementById('stationTrain'), rows = [...document.querySelectorAll('#board .row')];
  clearStation(); placeStation(0, arrived ? TRAIN_REST : TRAIN_FROM); s3.classList.remove('arriving');
  if (arrived) s3.classList.add('lit');
  // Any other way in, the lights come up as the train rolls in.
  else requestAnimationFrame(() => requestAnimationFrame(() => s3.classList.add('lit')));
  // The train glides in and eases to a stop at the platform.
  const t0 = clock.now(), from = TRAIN_FROM, to = TRAIN_REST, early = arrived ? ARRIVED_EARLY : 0;
  const frame = () => {
    const p = Math.min(1, Math.max(0, (clock.now() - t0) / 2300)), e = 1 - Math.pow(1 - p, 3);
    train.setAttribute('transform', `translate(${(from + (to - from) * e).toFixed(2)} 0)`);
    if (p < 1 && story.cur === TOPROUTES) runStation.raf = requestAnimationFrame(frame);
  };
  if (!arrived) runStation.raf = requestAnimationFrame(frame);
  runStation.timers = rows.length ? [clock.after(() => s3.classList.add('zoom'), 2900 - early)] : [];
  // Rows flip in from 5th up to 1st.
  [...rows].reverse().forEach((r, k) => runStation.timers.push(clock.after(() => r.classList.add('in'), 4500 - early + k * 850)));
}

// 4: the top routes draw themselves one after another, on one map, biggest first.
export function drawEcho(model) {
  const svg = document.getElementById('echo'), W = 400, H = 400;
  // Only routes we have a map shape for can be drawn (a GO line or a MiWay bus may not have one).
  const shapes = model.shapes, rides = model.rideCounts;
  const ranked = model.order.filter(n => shapes[n]);
  if (!ranked.length) { svg.innerHTML = ''; return; }
  const f = project(ranked.map(n => shapes[n].pts), W, H, 22), max = rides[ranked[0]];
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = [...ranked].reverse().map(n => {
    const i = ranked.indexOf(n), share = rides[n] / max;
    return `<path class="draw" pathLength="1" d="${pathD(shapes[n].pts, f)}" stroke="#fff" stroke-width="${(2 + share * 4).toFixed(1)}" opacity="${(.4 + share * .6).toFixed(2)}" style="--d:${(.5 + i * .55).toFixed(2)}s;--t:1.6s"/>`;
  }).join('') + echoTags(model, ranked, f);
}
// Route numbers at the ends of the summary's lines, as on its share picture. Each fades in as its line
// finishes drawing. Text widths are estimated (the font's digits are about .6 em wide).
function echoTags(model, ranked, f) {
  const colorOf = key => model.top5.find(r => r.key === key)?.color || '#5b6472';
  const H = 26, FONT = 16;
  const lines = ranked.map(key => ({ key, pts: model.shapes[key].pts.map(f), w: tagOf(key).length * FONT * .62 + 14 }));
  return placeTags(lines, { h: H, gap: 4, minX: 4, maxX: 396, cx: 200 }).map(t => {
    const i = ranked.indexOf(t.key), color = colorOf(t.key), label = esc(tagOf(t.key));
    return `<g class="tag" style="--d:${(.5 + i * .55 + 1.3).toFixed(2)}s"><rect x="${t.x.toFixed(1)}" y="${t.y.toFixed(1)}" width="${t.w.toFixed(1)}" height="${H}" rx="6" fill="${color}"/>` +
      `<text x="${(t.x + t.w / 2).toFixed(1)}" y="${(t.y + H / 2).toFixed(1)}" fill="${badgeText(color)}" font-size="${FONT}" font-weight="800" text-anchor="middle" dominant-baseline="central">${label}</text></g>`;
  }).join('');
}
const esc = text => String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
