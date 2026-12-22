import { ctx as story, TOPROUTES } from './ctx.js';
import * as clock from './clock.js';
import { badgeText, pathD, project } from './shapes.js';

// The station and departure board.
export function buildStation(model) {
  const st = document.getElementById('station'), stripe = model.stripeColor;
  // The same train as on the seasons screen, at the same size and track height (that screen draws
  // its scene at .476 phone units per unit with the rail at 149.4), so it pulls in looking identical.
  const K = .476, RAIL = 149.4;
  const car = (x, front) => `<g transform="translate(${x} 0)"><rect width="100" height="26" rx="${front ? 7 : 5}" fill="#f5f7fa"/><rect y="15" width="100" height="3" fill="${stripe}"/>
    ${(front ? [10, 30, 50, 70] : [8, 28, 48, 68]).map(w => `<rect x="${w}" y="5" width="13" height="8" rx="2" fill="#2b3440"/>`).join('')}
    ${front ? '<path d="M86 5h7a4 4 0 0 1 4 4v4h-11z" fill="#2b3440"/>' : '<rect x="86" y="4" width="8" height="18" rx="1.5" fill="#2b3440"/>'}
    <circle cx="18" cy="27" r="3.4" fill="#2b2f36"/><circle cx="82" cy="27" r="3.4" fill="#2b2f36"/></g>`;
  const trainSvg = `<g transform="translate(0 ${(RAIL - 30 * K).toFixed(2)}) scale(${K})">${car(-106, false)}<rect x="-7" y="16" width="8" height="3" fill="#2b2f36"/>${car(0, true)}</g>`;
  st.innerHTML = `
    <rect width="100" height="177.8" fill="#2a2f38"/>
    <rect y="0" width="100" height="40" fill="#15181e"/>
    ${[12, 37, 62, 87].map(x => `<rect x="${x - 6}" y="38" width="12" height="1.6" rx=".8" fill="#fff6dc" opacity=".9"/>`).join('')}
    <path d="M36 40V66.5M64 40V66.5" stroke="#5b616c" stroke-width=".6"/>
    ${Array.from({ length:10 }, (_, i) => `<path d="M0 ${70 + i * 5}H100" stroke="#323843" stroke-width=".4"/>`).join('')}
    <rect y="104" width="100" height="1.8" fill="#c94b3f"/>
    <rect y="${RAIL - 1}" width="100" height="1.4" fill="#2b2f36"/>
    <rect y="${RAIL + .4}" width="100" height="4" fill="#111317"/>
    <rect y="${RAIL + 4.4}" width="100" height="40" fill="#8d939c"/><rect y="${RAIL + 4.4}" width="100" height="1.4" fill="#f0c43c"/>
    <g id="stationTrain">${trainSvg}</g>`;
  // Names and numbers reach the page as text, never as markup.
  const board = document.getElementById('board');
  board.innerHTML = `<div class="head"><span>Top routes</span><span>Rides</span></div>`;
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
    row.append(badge, name, n);
    board.appendChild(row);
  });
}
export function runStation() {
  const s3 = document.querySelector('.s3'), train = document.getElementById('stationTrain'), rows = [...document.querySelectorAll('#board .row')];
  (runStation.timers || []).forEach(clock.cancel); cancelAnimationFrame(runStation.raf);
  s3.classList.remove('zoom', 'lit', 'pan', 'away'); rows.forEach(r => r.classList.remove('in'));
  // The lights come up as the train rolls in out of the tunnel.
  requestAnimationFrame(() => requestAnimationFrame(() => s3.classList.add('lit')));
  // The train glides in and eases to a stop at the platform.
  const t0 = clock.now(), from = -26, to = 6.7;
  const frame = () => {
    const p = Math.min(1, Math.max(0, (clock.now() - t0) / 2300)), e = 1 - Math.pow(1 - p, 3);
    train.setAttribute('transform', `translate(${(from + (to - from) * e).toFixed(2)} 0)`);
    if (p < 1 && story.cur === TOPROUTES) runStation.raf = requestAnimationFrame(frame);
  };
  runStation.raf = requestAnimationFrame(frame);
  runStation.timers = [clock.after(() => s3.classList.add('zoom'), 2900)];
  // Rows flip in from 5th up to 1st.
  [...rows].reverse().forEach((r, k) => runStation.timers.push(clock.after(() => r.classList.add('in'), 4500 + k * 850)));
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
  }).join('');
}