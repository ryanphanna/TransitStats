// The ride dots on the first two screens. Each dot has a home in the number and, if it was an after-dark
// ride, a window in the skyline. DOTS.t runs 0 (number) to 1 (night); at dawn the lit windows turn to snow.
import { ctx as story } from './ctx.js';
import * as clock from './clock.js';
import { rainyWinter } from './seasons.js';

// 1 and 2: the ride dots. Each dot has a home in the number and, if it was a night ride,
// a window in the skyline. DOTS.t runs 0 (number) to 1 (night).
export const DOTS = { pts:[], r:0, t:0, target:0, fill:0, dawn:0, dawnTarget:0 };
export function rand(seed) { let h = seed; return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) + 1 >>> 0) / 4294967296); }
export function buildDots(model) {
  const c = document.getElementById('dots'), PW = c.clientWidth, PH = c.clientHeight, dpr = devicePixelRatio || 1;
  c.width = PW * dpr; c.height = PH * dpr;
  const ctx = c.getContext('2d'); ctx.scale(dpr, dpr);
  // The number, laid out along the bottom of the phone.
  // Kept clear of the bottom edge: Instagram's reply bar covers the bottom of a shared story.
  const W = PW, H = Math.round(W * .76), top0 = PH - H - PW * .28;
  const off = document.createElement('canvas'); off.width = W; off.height = H;
  const ox = off.getContext('2d');
  const text = model.total.toLocaleString('en-US');
  // One dot per ride only in the middle range: a tiny total would draw a few giant dots and a huge
  // one grey mush, so the number always gets between 600 and 2,500 dots.
  const DOT_N = Math.max(600, Math.min(2500, model.total));
  let size = H * 1.05; ox.font = `800 ${size}px 'Schibsted Grotesk'`;
  size *= Math.min(1, (W * .97) / ox.measureText(text).width); ox.font = `800 ${size}px 'Schibsted Grotesk'`;
  // Stretch the digits tall, like towers, so they read as the skyline they become next.
  const base = H * .87, stretch = (base - H * .02) / (size * .72);
  ox.save(); ox.translate((W - ox.measureText(text).width) / 2, base); ox.scale(1, stretch); ox.fillText(text, 0, 0); ox.lineJoin = 'round'; ox.lineWidth = size * .03; ox.strokeStyle = '#000'; ox.strokeText(text, 0, 0); ox.restore();
  const px = ox.getImageData(0, 0, W, H).data, inside = (x, y) => px[(Math.round(y) * W + Math.round(x)) * 4 + 3] > 128;
  let lo = 1, hi = 40, pts = [], r = 0;
  for (let k = 0; k < 18; k++) {
    const g = (lo + hi) / 2, found = [];
    for (let y = g / 2; y < H; y += g) for (let x = g / 2; x < W; x += g) if (inside(x, y)) found.push([x, y + top0]);
    if (found.length > DOT_N) lo = g; else hi = g;
    if (found.length >= DOT_N && (!pts.length || found.length < pts.length)) { pts = found; r = g * .36; DOTS.g = g; }
  }
  // Trim the few extra grid points, spread evenly, so it's exactly one dot per ride.
  const extra = pts.length - DOT_N;
  for (let k = 0; k < extra; k++) pts.splice(Math.floor((k + .5) * pts.length / extra) % pts.length, 1);
  // The skyline: buildings along the bottom with a grid of windows.
  const R = rand(7), u = PW / 100, buildings = [], windows = [];
  for (let x = -2 * u; x < PW; ) {
    const w = (10 + R() * 16) * u, h = (26 + R() * 44) * u, y = PH - h;
    buildings.push([x, y, w, h]);
    for (let wy = y + 2.6 * u; wy < PH - 2 * u; wy += 2.6 * u) for (let wx = x + 1.8 * u; wx < x + w - 1.2 * u; wx += 2.3 * u) windows.push([wx, wy]);
    x += w + (1 + R() * 2) * u;
  }
  // The rider's city gets its landmark among the buildings, so the skyline reads as home.
  const mark = landmarkFor(model.skylineCity, { PW, PH, u, top: skyTop(c) });
  // Clear the plain buildings off its footprint so the landmark stands out whole.
  if (mark) buildings.splice(0, buildings.length, ...buildings.filter(([bx, , bw]) => bx + bw < mark.span[0] || bx > mark.span[1]), ...mark.blocks);
  for (let i = windows.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [windows[i], windows[j]] = [windows[j], windows[i]]; }
  // Nothing moves: dots that sit over a building become its windows (187 of them lit, at
  // random), and dots over open sky switch off.
  const inBuilding = (x, y) => buildings.some(([bx, by, bw]) => x > bx + r && x < bx + bw - r && y > by + r);
  const over = pts.map((p, i) => i).filter(i => inBuilding(pts[i][0], pts[i][1]));
  for (let i = over.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [over[i], over[j]] = [over[j], over[i]]; }
  // The lit windows are a picture, not a count: about 1 window in 5, so the digits never show through.
  const lit = new Set(over.slice(0, Math.min(model.night, Math.round(over.length * .22)))), overSet = new Set(over);
  // Every other window on the same grid stays dark, so whole buildings have windows and the
  // digits' outline doesn't show in the skyline.
  const g = DOTS.g, taken = new Set(pts.map(([x, y]) => `${Math.round((x - g / 2) / g)},${Math.round((y - top0 - g / 2) / g)}`)), dark = [];
  for (let j = Math.floor(-top0 / g) - 1; g / 2 + j * g + top0 < PH; j++) for (let i = 0; g / 2 + i * g < W; i++) {
    const x = g / 2 + i * g, y = g / 2 + j * g + top0;
    if (!taken.has(`${i},${j}`) && inBuilding(x, y)) dark.push([x, y]);
  }
  DOTS.dark = dark;
  DOTS.pts = pts.map((p, i) => ({ x:p[0], y:p[1], night:lit.has(i), window:overSet.has(i), delay:R() * .6, fillAt:R() }))
    .sort((a, b) => a.fillAt - b.fillAt);
  // Put the words around the number: "That's" just above its top, the rest just below.
  const numTop = Math.min(...pts.map(p => p[1]));
  const above = document.getElementById('numAbove'), below = document.getElementById('numBelow');
  // Below means below the digits over the words: a comma's tail only pushes them down when they'd run into it.
  const left = below.getBoundingClientRect().left - c.getBoundingClientRect().left - PW * .02;
  const numBottom = Math.max(...pts.filter(p => p[0] > left).map(p => p[1]));
  // In --u, so they stay with the number when the window changes size.
  above.style.top = `calc(var(--u) * ${((numTop - above.offsetHeight) / u - 2).toFixed(2)})`;
  below.style.top = `calc(var(--u) * ${(numBottom / u + 3).toFixed(2)})`;
  Object.assign(DOTS, { rain: rainyWinter(model), ctx, PW, PH, r, buildings, u, windows, mark });
  // The drawing keeps its layout at a new size; only its pixels are redone, so it stays sharp.
  new ResizeObserver(() => {
    if (!c.clientWidth || c.width === Math.round(c.clientWidth * dpr)) return;
    c.width = Math.round(c.clientWidth * dpr); c.height = Math.round(c.clientHeight * dpr);
    ctx.scale(c.width / PW, c.height / PH);
  }).observe(c);
  requestAnimationFrame(tick);
}
// Where the sky starts: just under the night screen's words, so a tall landmark never runs into them.
function skyTop(canvas) {
  const say = document.getElementById('nightSay');
  return say ? say.getBoundingClientRect().bottom - canvas.getBoundingClientRect().top : 0;
}

// Landmarks, drawn in u (1% of the width) from the ground up, centred on x = 0. Blocks are buildings
// with windows; parts are plain silhouette (spires, pods, antennas); lights are red tips; glow is what's lit up at
// night: [shape, colour at its foot, colour at its top].
// A lit line along a curved roof: half an ellipse centred on x = 0, `w` thick.
const vault = (y, rx, ry, w = 0) => { const arc = d => Array.from({ length: 17 }, (_, i) => [-Math.cos(i * Math.PI / 16) * (rx - d), y + Math.sin(i * Math.PI / 16) * (ry - d)]); return w ? [...arc(0), ...arc(w).reverse()] : arc(0); };
const box = (x, y, w, h) => [[x, y], [x, y + h], [x + w, y + h], [x + w, y]];
const LANDMARKS = {
  Toronto: { // The CN Tower.
    parts: [[[-2.6, 0], [-1.3, 60], [1.3, 60], [2.6, 0]], [[-5.2, 59], [-5.6, 62], [-4.4, 66], [4.4, 66], [5.6, 62], [5.2, 59]],
      [[-1.2, 66], [-1.2, 77], [1.2, 77], [1.2, 66]], [[-1.9, 77], [-1.9, 79.5], [1.9, 79.5], [1.9, 77]], [[-.5, 79.5], [-.2, 98], [.2, 98], [.5, 79.5]]],
    lights: [[0, 98]],
    // Lit red, as it is most nights: up the elevator shaft, around both pods, with the restaurant's windows on.
    glow: [[[[-.75, 0], [-.5, 59], [.5, 59], [.75, 0]], 'rgba(226,59,59,.25)', '#ff5a52'], [[[-.5, 66.4], [-.5, 76.6], [.5, 76.6], [.5, 66.4]], '#ff5a52', '#ff5a52'],
      [[[-5.45, 60.6], [-5.55, 61.9], [5.55, 61.9], [5.45, 60.6]], '#ff5a52', '#ff5a52'], [[[-1.8, 77.8], [-1.8, 78.7], [1.8, 78.7], [1.8, 77.8]], '#ff5a52', '#ff5a52'],
      ...[-3.9, -2.6, -1.3, 0, 1.3, 2.6, 3.9].map(x => [[[x - .4, 63.3], [x - .4, 64.3], [x + .4, 64.3], [x + .4, 63.3]], '#ffd27a', '#ffd27a'])],
  },
  'New York': { // The Empire State Building.
    blocks: [[-11, 40, 22], [-8, 58, 16], [-5.5, 70, 11]],
    parts: [[[-3.5, 70], [-3.5, 76], [3.5, 76], [3.5, 70]], [[-2.2, 76], [-2.2, 82], [2.2, 82], [2.2, 76]], [[-.9, 82], [-.3, 95], [.3, 95], [.9, 82]]],
    lights: [[0, 95]],
    // Its top is floodlit white, up into the mast.
    glow: [[box(-3.3, 70.3, 6.6, 5.4), '#fffdf4', 'rgba(255,250,232,.45)'], [box(-2, 76.3, 4, 5.4), '#fffdf4', 'rgba(255,250,232,.5)'], [[[-.55, 82.3], [-.2, 94], [.2, 94], [.55, 82.3]], '#fffdf4', 'rgba(255,250,232,.6)']],
  },
  Chicago: { // The Willis Tower.
    blocks: [[-9, 62, 18], [-6, 76, 12], [-3, 86, 6]],
    parts: [[[-2.6, 86], [-2.6, 100], [-1.8, 100], [-1.8, 86]], [[1.8, 86], [1.8, 98], [2.6, 98], [2.6, 86]]],
    lights: [[-2.2, 100], [2.2, 98]],
    // Both antennas are lit, with a bright line around the roof.
    glow: [[box(-2.45, 86.5, .5, 12.8), '#dfeaff', '#dfeaff'], [box(1.95, 86.5, .5, 10.8), '#dfeaff', '#dfeaff'], [box(-3, 84.9, 6, .9), '#dfeaff', '#dfeaff']],
  },
  'San Francisco': { // The Transamerica Pyramid.
    parts: [[[-7, 0], [-1.6, 80], [0, 92], [1.6, 80], [7, 0]], [[-5.6, 40], [-6.8, 46], [-4.8, 52]], [[5.6, 40], [6.8, 46], [4.8, 52]]],
    lights: [[0, 92]],
    // The tip glows, over floors of offices with some still on.
    glow: [[[[-1.5, 80.5], [-.1, 91], [.1, 91], [1.5, 80.5]], 'rgba(255,244,214,.55)', '#fff8e4'],
      ...[[12, -4.6, 5], [19, -.6, 5], [26, -4, 3.4], [33, -.8, 4.2], [40, -3.2, 3.6], [47, .2, 2.4], [54, -2.6, 2.6], [61, -.4, 2.2], [68, -1.6, 2.2]].map(([y, x, w]) => [box(x, y, w, .9), '#ffd27a', '#ffd27a'])],
  },
  Montreal: { // The Olympic Stadium and its leaning tower.
    parts: [[[-8, 0], [2, 0], [17, 70], [11.5, 73]], [[4, 0], [6, 9], [14, 15], [26, 17], [38, 14], [44, 8], [46, 0]]],
    lights: [[14.5, 72]],
    // Light runs up the leaning tower and around the rim of the stadium's roof.
    glow: [[[[-3.4, 1], [13.1, 69.5], [14.3, 69], [-1.4, 1]], 'rgba(127,190,255,.3)', '#9fd0ff'],
      [[[6, 9], [14, 15], [26, 17], [38, 14], [44, 8], [43.4, 7.6], [37.7, 13.2], [26, 16.1], [14.3, 14.2], [6.4, 8.4]], '#9fd0ff', '#9fd0ff']],
  },
  Vancouver: { // Harbour Centre, with the North Shore mountains behind.
    blocks: [[-4.5, 56, 9]],
    parts: [[[-7.5, 56], [-7.5, 61], [7.5, 61], [7.5, 56]], [[-6, 61], [-5, 63], [5, 63], [6, 61]], [[-.5, 63], [-.3, 74], [.3, 74], [.5, 63]]],
    lights: [[0, 74]],
    // The round lookout on top: a lit rim, and its windows on.
    glow: [[box(-7.5, 60.1, 15, .9), '#7fe0d4', '#7fe0d4'], ...[-6.2, -4.4, -2.6, -.8, 1, 2.8, 4.6].map(x => [box(x, 57.4, 1.2, 1.3), '#ffd27a', '#ffd27a'])],
    mountains: [[0, 52], [14, 70], [26, 58], [40, 80], [55, 62], [68, 74], [84, 56], [100, 66]],
    snow: [[7, 61], [14, 70], [20, 64], [26, 58], [33, 69], [40, 80], [47, 71.500], [55, 62], [61.500, 68], [68, 74], [76, 65], [84, 56], [92, 61], [100, 66], [100, 58], [95, 59], [90, 57], [84, 53], [77, 58], [72, 62], [68, 58], [63, 62], [55, 57], [49, 62], [45, 70], [41, 62], [36, 68], [31, 60], [26, 54], [21, 57], [17, 62], [13, 57]],
  },
  Ottawa: { // The Peace Tower on Parliament Hill.
    parts: [[[-23, 0], [-23, 19], [-20, 25], [-7, 25], [-7, 0]], [[7, 0], [7, 25], [20, 25], [23, 19], [23, 0]], [[-7, 0], [-7, 22], [7, 22], [7, 0]],
      [[-3.6, 0], [-3.6, 57], [3.6, 57], [3.6, 0]], [[-4.3, 57], [-4.3, 59.5], [4.3, 59.5], [4.3, 57]], [[-3.6, 59.5], [-.7, 74], [.7, 74], [3.6, 59.5]], [[-.25, 74], [-.25, 84], [.25, 84], [.25, 74]],
      [[-21.5, 19], [-20, 31], [-18.5, 19]], [[18.5, 19], [20, 31], [21.5, 19]]],
    lights: [[0, 84]],
    // The clock and the belfry are lit under its green copper roof, and the windows of the Centre Block are on.
    glow: [[Array.from({ length: 16 }, (_, i) => [Math.cos(i * Math.PI / 8) * 2.1, 53 + Math.sin(i * Math.PI / 8) * 2.1]), '#fff3cf', '#fff3cf'],
      ...[-2.5, -.6, 1.3].map(x => [box(x, 38, 1.2, 9.5), '#ffcf7a', '#ffcf7a']), [[[-3, 60], [-.5, 73.4], [.5, 73.4], [3, 60]], 'rgba(120,205,170,.75)', 'rgba(120,205,170,.35)'],
      ...[-18.6, -15.6, -12.6, -9.6, 8.4, 11.4, 14.4, 17.4].map(x => [box(x, 11, 1.2, 4.6), '#ffcf7a', '#ffcf7a'])],
  },
  Calgary: { // The Calgary Tower, with the Rockies far off behind.
    parts: [[[-3.4, 0], [-2.1, 12], [-1.9, 60], [1.9, 60], [2.1, 12], [3.4, 0]], [[-1.9, 57], [-7, 63], [-7.8, 65], [-7.8, 69], [-6.6, 71], [6.6, 71], [7.8, 69], [7.8, 65], [7, 63], [1.9, 57]],
      [[-4.6, 71], [-3.6, 74.5], [3.6, 74.5], [4.6, 71]], [[-1.2, 74.5], [-1.8, 77.5], [1.8, 77.5], [1.2, 74.5]], [[-.25, 77.5], [-.25, 86], [.25, 86], [.25, 77.5]]],
    lights: [[0, 86]],
    // Red light climbs the tower, the restaurant's windows are on, and red rings sit above and below them.
    glow: [[[[-1.300, 8], [-1.200, 57], [1.200, 57], [1.300, 8]], 'rgba(255,92,80,.12)', '#ff6a5c'], ...[-6.8, -4.8, -2.8, -.8, 1.2, 3.2, 5.2].map(x => [box(x, 66, 1.5, 2.300), '#ffd27a', '#ffd27a']), [box(-7.4, 63.700, 14.8, .8), '#ff6a5c', '#ff6a5c'], [box(-6.4, 70.200, 12.8, .8), '#ff6a5c', '#ff6a5c']],
    mountains: [[0, 34], [5, 44], [9, 39], [15, 50], [20, 43], [33, 40], [42, 48], [49, 42], [57, 52], [64, 45], [73, 49], [80, 41], [89, 47], [100, 38]],
  },
  Denver: { // The "Cash Register Building" with its curved roof, and the Rockies behind.
    blocks: [[-12, 57, 24], [-7, 68, 14]],
    parts: [vault(57, 12, 8), vault(68, 7, 8)],
    lights: [[0, 76]],
    // Both curves of the roof are lit, and so are the windows under the top one.
    glow: [[vault(57, 12, 8, .7), '#ffe2a6', '#ffe2a6'], [vault(68, 7, 8, .7), '#ffe2a6', '#ffe2a6'], ...[-4.6, -2.2, .2, 2.6].map(x => [box(x, 68.4, 1.7, 3), '#ffcf7a', '#ffcf7a'])],
    mountains: [[0, 40], [6, 52], [11, 47], [18, 58], [25, 50], [34, 61], [43, 52], [50, 66], [58, 57], [66, 70], [74, 58], [83, 64], [91, 54], [100, 60]],
  },
  Seattle: { // The Space Needle, with Mount Rainier behind.
    parts: [[[-5.6, 0], [-1.5, 36], [-1.9, 57], [-.6, 57], [-.4, 36], [-3.6, 0]], [[5.6, 0], [1.5, 36], [1.9, 57], [.6, 57], [.4, 36], [3.6, 0]], [[-.8, 0], [-.8, 58], [.8, 58], [.8, 0]],
      [[-2, 57], [-6.4, 60.4], [-8.8, 61.6], [-8.8, 62.6], [-5, 64.4], [-3.4, 66.6], [3.4, 66.6], [5, 64.4], [8.8, 62.6], [8.8, 61.6], [6.4, 60.4], [2, 57]], [[-1, 66.6], [-.25, 71], [-.15, 84], [.15, 84], [.25, 71], [1, 66.6]]],
    lights: [[0, 84]],
    // The halo around the top is lit white, the restaurant's windows are on, and light climbs the core.
    glow: [[box(-.4, 1, .8, 55.5), 'rgba(214,232,255,.12)', '#d6e8ff'], [box(-8.8, 61.7, 17.6, .9), '#eef6ff', '#eef6ff'], ...[-5, -3.4, -1.8, -.2, 1.4, 3, 4.6].map(x => [box(x - .4, 59.9, 1, 1), '#ffd27a', '#ffd27a']), [box(-3, 65.3, 6, .7), '#eef6ff', '#eef6ff']],
    mountains: [[0, 58], [5, 66], [10, 74], [13, 76.5], [17, 76], [20, 73], [26, 63], [34, 53], [46, 43], [64, 36], [82, 38], [100, 31]],
    // Rainier's snow: down the ridges in points, like the glaciers.
    snow: [[0, 58], [5, 66], [10, 74], [13, 76.5], [17, 76], [20, 73], [26, 63], [30.500, 57.400], [27, 58.500], [24.500, 54], [21.500, 61], [18.500, 52], [15.500, 60], [12, 51], [8.500, 59], [5, 52], [2.500, 56], [0, 50]],
  },
};

/** The landmark for a city, placed left of the moon and scaled down to fit under the words. */
export function landmarkFor(city, { PW, PH, u, top }) {
  const L = LANDMARKS[city];
  if (!L) return null;
  const pts = [...(L.parts || []).flat(), ...(L.blocks || []).map(([x, h, w]) => [x + w, h]), ...(L.lights || [])];
  const tall = Math.max(...pts.map(p => p[1]));
  const k = Math.min(1, Math.max(0, PH - top - 6 * u) / (tall * u)), cx = PW * .3;
  const X = x => cx + x * u, Y = y => PH - y * u * k;
  const shape = new Path2D();
  for (const part of L.parts || []) { part.forEach(([x, y], i) => (i ? shape.lineTo(X(x), Y(y)) : shape.moveTo(X(x), Y(y)))); shape.closePath(); }
  const blocks = (L.blocks || []).map(([x, h, w]) => [X(x), Y(h), w * u, h * u * k]);
  let far = null, snow = null;
  if (L.mountains) {
    far = new Path2D(); far.moveTo(0, PH);
    L.mountains.forEach(([x, y]) => far.lineTo(x * PW / 100, Y(y)));
    far.lineTo(PW, PH); far.closePath();
  }
  const glow = (L.glow || []).map(([points, foot, top]) => {
    const path = new Path2D(); points.forEach(([x, y], i) => (i ? path.lineTo(X(x), Y(y)) : path.moveTo(X(x), Y(y)))); path.closePath();
    const ys = points.map(p => p[1]);
    return { path, foot, top, halo: foot[0] === '#' ? foot : top, from: Y(Math.min(...ys)), to: Y(Math.max(...ys)) };
  });
  const xs = pts.map(p => X(p[0]));
  if (L.snow) { snow = new Path2D(); L.snow.forEach(([x, y], i) => snow[i ? 'lineTo' : 'moveTo'](x * PW / 100, Y(y))); snow.closePath(); }
  return { snow, span: [Math.min(...xs) - u, Math.max(...xs) + u], shape, blocks, far, glow, lights: (L.lights || []).map(([x, y]) => [X(x), Y(y)]) };
}

export const ease = p => p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
let last = 0;
function tick() {
  const now = clock.now();
  const dt = Math.min(.05, (now - (last || now)) / 1000); last = now;
  // Move t toward its target over about 2.2 s; fill the number in over about 2.6 s.
  DOTS.t += Math.sign(DOTS.target - DOTS.t) * Math.min(Math.abs(DOTS.target - DOTS.t), dt / 2.2);
  // The dots wait for "That's" to appear first.
  if (DOTS.fill < 1 && now > (DOTS.holdUntil || 0)) DOTS.fill = Math.min(1, DOTS.fill + dt / 3);
  // Dawn: night to the months screen. The moon and buildings sink, the lit windows fly to the stops.
  DOTS.dawn += Math.sign(DOTS.dawnTarget - DOTS.dawn) * Math.min(Math.abs(DOTS.dawnTarget - DOTS.dawn), dt / 3.4);
  const { ctx, PW, PH, r, u } = DOTS, t = DOTS.t;
  // Dawn: the sky slowly brightens to winter blue while the city and moon fade where they stand.
  const dn = ease(DOTS.dawn), sink = 0;
  // The city goes sooner than the moon, so it's gone before the train comes through where it stood.
  const cityGone = ease(Math.min(1, DOTS.dawn * 2.2));
  ctx.clearRect(0, 0, PW, PH);
  if (DOTS.moon && DOTS.dawn > 0) {
    const m = DOTS.moon, g = ctx.createRadialGradient(m.x - m.r * .3, m.y - m.r * .4 + sink * 1.1, 0, m.x, m.y + sink * 1.1, m.r);
    g.addColorStop(0, '#f4f0e4'); g.addColorStop(.7, '#e2ddce'); g.addColorStop(1, '#cfc9b8');
    ctx.globalAlpha = .85 * (1 - dn); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(m.x, m.y + sink * 1.1, m.r, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
  }
  if (t > 0) {
    ctx.globalAlpha = ease(Math.min(1, t * 1.3)) * (1 - cityGone);
    ctx.fillStyle = '#0a0f1d';
    if (DOTS.mark) {
      // Mountains sit back in the haze; the landmark's spires and pods match the buildings.
      if (DOTS.mark.far) { ctx.fillStyle = '#1a2340'; ctx.fill(DOTS.mark.far); if (DOTS.mark.snow) { ctx.fillStyle = '#46537a'; ctx.fill(DOTS.mark.snow); } ctx.fillStyle = '#0a0f1d'; }
      ctx.fill(DOTS.mark.shape);
    }
    for (const [x, y, w, h] of DOTS.buildings) ctx.fillRect(x, y + sink, w, h);
    if (DOTS.mark) {
      for (const g of DOTS.mark.glow) {
        const fill = ctx.createLinearGradient(0, g.from, 0, g.to); fill.addColorStop(0, g.foot); fill.addColorStop(1, g.top);
        ctx.shadowBlur = 12; ctx.shadowColor = g.halo; ctx.fillStyle = fill; ctx.fill(g.path);
      }
      ctx.shadowBlur = 0; ctx.fillStyle = '#e0473c';
      for (const [x, y] of DOTS.mark.lights) { ctx.beginPath(); ctx.arc(x, y, u * .45, 0, 7); ctx.fill(); }
    }
    ctx.globalAlpha = .07 * ease(Math.min(1, t * 1.3)) * (1 - cityGone); ctx.fillStyle = '#fff';
    for (const [x, y] of DOTS.dark) { ctx.beginPath(); ctx.arc(x, y + sink, r, 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1;
  }
  // A few rides, then more and more: the fill speeds up as the year adds up.
  const shown = Math.floor(DOTS.pts.length * Math.pow(DOTS.fill, 2.4));
  for (let i = 0; i < shown; i++) {
    const d = DOTS.pts[i], k = ease(Math.max(0, Math.min(1, (t - d.delay) / (1 - .6))));
    const x = d.x, y = d.y;
    if (d.night) {
      // White ride dot warms into a lit window, with a soft glow. At dawn it cools back to white,
      // lifts up into the sky and comes back down as the first snow of winter.
      let fx = x, fy = y, w = k, rad = r * (1 + .25 * k), alpha = 1;
      if (DOTS.dawnStart) {
        // Some windows just switch off; the rest cool to white and fall from where they are as snow.
        const el = (now - DOTS.dawnStart) / 1000 - d.lag;
        if (!d.toFlake) {
          const off = Math.max(0, Math.min(1, el / 1.6));
          if (off >= 1) continue;
          w = k * (1 - off); alpha = 1 - off;
        } else {
          const cool = Math.max(0, Math.min(1, el / 1.7)), fall = Math.max(0, el - .9);
          w = k * (1 - cool); rad = r * (1 + .25 * w) + (d.flakeR - r) * cool;
          fx = x + Math.sin(fall * 1.3 + d.phase) * u * 1.6 * Math.min(1, fall);
          fy = y + fall * fall * u * 2 + fall * u * d.speed * .5;
          if (DOTS.rain) { fx = x - fall * u * 3; fy = y + fall * fall * u * 26; }   // where winter is rain, they drop as rain
          alpha = 1 - Math.max(0, Math.min(1, (el - 5) / 2.5));
        }
      }
      ctx.globalAlpha = alpha;
      ctx.shadowBlur = 10 * w; ctx.shadowColor = 'rgba(255,190,90,.9)';
      ctx.fillStyle = `rgb(255,${Math.round(255 - 50 * w)},${Math.round(255 - 135 * w)})`;
      const streak = DOTS.rain && DOTS.dawnStart ? Math.min(1, (fy - y) / (u * 8)) * u * 5 : 0;
      ctx.beginPath();
      if (streak > 1) { ctx.globalAlpha = alpha * .6; ctx.lineWidth = u * .35; ctx.strokeStyle = ctx.fillStyle; ctx.moveTo(fx, fy); ctx.lineTo(fx + streak * .1, fy - streak); ctx.stroke(); }
      else { ctx.arc(fx, fy, Math.max(.4, rad), 0, 7); ctx.fill(); }
      ctx.shadowBlur = 0; ctx.globalAlpha = 1;
    } else if (DOTS.dawn > 0) {
      if (d.window) { ctx.globalAlpha = .07 * (1 - cityGone); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y + sink, r, 0, 7); ctx.fill(); ctx.globalAlpha = 1; }
    } else {
      // Switches off: to a faint dark window inside a building, to nothing in the sky.
      const floor = d.window ? .07 : 0;
      ctx.globalAlpha = 1 - (1 - floor) * k; ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
    }
  }
  requestAnimationFrame(tick);
}

// Pair each lit window with a stop on the month lines, top rows to top rows, and start dawn.
export function startDawn(dots, { fromNumber = false } = {}) {
  const phone = story.phone;
  const box = phone.getBoundingClientRect(), moon = document.querySelector('.sn .moon').getBoundingClientRect();
  DOTS.moon = fromNumber ? null : { x:moon.left - box.left + moon.width / 2, y:moon.top - box.top + moon.height / 2, r:moon.width / 2 };
  // With no night screen (no rides after dark), every dot of the number cools and falls as snow instead.
  if (fromNumber) DOTS.pts.forEach(d => { d.night = true; });
  // Each lit window gets a spot in the sky to lift to, a size, a fall speed and a sway.
  DOTS.pts.filter(d => d.night).forEach(d => {
    d.skyY = box.height * (.04 + Math.random() * .5); d.drift = (Math.random() - .5) * 60;
    d.flakeR = DOTS.u * (.3 + Math.random() * .45); d.speed = 14 + Math.random() * 12;
    d.phase = Math.random() * 7; d.lag = Math.random() * 1.2; d.toFlake = Math.random() < .45;
  });
  DOTS.dawnStart = clock.now();
  DOTS.dawn = 0; DOTS.dawnTarget = 1;
  dots.classList.remove('off');
  // Once the flakes have faded into the real snow, hide the canvas.
  DOTS.dawnTimer = clock.after(() => dots.classList.add("off"), 13000);
}
