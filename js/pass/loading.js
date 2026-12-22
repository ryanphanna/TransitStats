// The opening shot while the Pass checks sign-in and loads trips: a few ride dots drift in from the edges
// and gather loosely in the middle. When the story is ready they flow into the number's dots, so loading
// becomes the first screen with no cut. A light canvas loop with a capped dot count; with reduced motion
// the dots just fade in and out.
import { ctx as story } from './ctx.js';
import { DOTS, rand } from './dots.js';
import * as clock from './clock.js';

const COUNT = 56, STATE = { dots: [], raf: 0, mode: 'idle', c: null, g: null, W: 0, H: 0, t0: 0, flowAt: 0, fadeAt: 0 };
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = p => p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
const outEase = p => 1 - Math.pow(1 - Math.min(1, Math.max(0, p)), 3);

/** Starts the dots drifting in. Safe to call more than once (a retry); it only starts if idle. */
export function showLoading() {
  const c = document.getElementById('loadDots');
  if (!c || STATE.mode === 'gather') return;
  const W = c.clientWidth || 390, H = c.clientHeight || 693, dpr = devicePixelRatio || 1;
  c.width = W * dpr; c.height = H * dpr;
  const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  Object.assign(STATE, { c, g, W, H, mode: 'gather', t0: clock.now() });
  c.classList.remove('off'); c.hidden = false;
  const R = rand(31), cx = W / 2, cy = H * .38, ring = W * .2;
  STATE.dots = Array.from({ length: COUNT }, (_, i) => {
    const a = i * 2.39996 + R(), rr = ring * Math.sqrt((i + .5) / COUNT) * (.8 + R() * .4);
    const side = Math.floor(R() * 3), along = R();
    const sx = side === 0 ? -10 : side === 1 ? W + 10 : along * W, sy = side === 2 ? -10 : H * (.1 + along * .7);
    return { gx: cx + Math.cos(a) * rr, gy: cy + Math.sin(a) * rr * .8, sx, sy, delay: R() * 1.5, dur: 1.6 + R() * .9, ph: R() * 7, r: W * (.008 + R() * .006) };
  });
  cancelAnimationFrame(STATE.raf);
  STATE.raf = requestAnimationFrame(frame);
}

/** The story is ready: the dots flow to the number's dot positions (DOTS.pts must be built). */
export function flowIntoNumber() {
  if (STATE.mode !== 'gather') return;
  if (still() || story.cur !== 0 || !DOTS.pts.length) { fadeOut(); return; }
  const now = clock.now(), n = DOTS.pts.length, R = rand(5);
  STATE.dots.forEach((d, i) => {
    const t = DOTS.pts[Math.min(n - 1, Math.floor((i + .5) * n / STATE.dots.length))];
    const p = place(d, now - STATE.t0);
    Object.assign(d, { fx: p.x, fy: p.y, tx: t.x, ty: t.y, fr: d.r, tr: DOTS.r || d.r, fd: R() * .45 });
  });
  Object.assign(STATE, { mode: 'flow', flowAt: now });
}

/** Stops the dots for good (an empty year keeps them gathered; this is for leaving the loading state). */
export function hideLoading() { fadeOut(); }

function fadeOut() {
  if (STATE.mode === 'idle' || STATE.mode === 'fade') return;
  STATE.mode = 'fade'; STATE.fadeAt = clock.now();
  STATE.c.classList.add('off');
  setTimeout(() => { if (STATE.mode === 'fade') { cancelAnimationFrame(STATE.raf); STATE.g.clearRect(0, 0, STATE.W, STATE.H); STATE.c.hidden = true; STATE.mode = 'idle'; } }, 700);
}

// Where a dot is at time t since it started: drifting in, then bobbing where it gathered.
function place(d, t) {
  const p = outEase((t - d.delay) / d.dur), bob = p >= 1 ? 1 : 0;
  return {
    x: d.sx + (d.gx - d.sx) * p + bob * Math.sin(t * .9 + d.ph) * 2.2,
    y: d.sy + (d.gy - d.sy) * p + bob * Math.cos(t * .8 + d.ph) * 2.2,
    a: still() ? Math.min(1, t / .8) : Math.min(1, Math.max(0, (t - d.delay) / .5)),
  };
}

function frame() {
  const { g, W, H } = STATE, now = clock.now();
  g.clearRect(0, 0, W, H);
  if (STATE.mode === 'gather' || STATE.mode === 'fade') {
    for (const d of STATE.dots) {
      const p = place(d, still() ? 99 : (now - STATE.t0) / 1000);
      g.globalAlpha = (still() ? Math.min(1, (now - STATE.t0) / 800) : p.a) * .85;
      g.fillStyle = '#fff'; g.beginPath(); g.arc(p.x, p.y, d.r, 0, 7); g.fill();
    }
    g.globalAlpha = 1;
  } else if (STATE.mode === 'flow') {
    const el = (now - STATE.flowAt) / 1000;
    let landed = 0;
    for (const d of STATE.dots) {
      const k = ease(Math.min(1, Math.max(0, (el - d.fd) / 1.1)));
      if (k >= 1) landed++;
      g.globalAlpha = (.85 + .15 * k); g.fillStyle = '#fff';
      g.beginPath(); g.arc(d.fx + (d.tx - d.fx) * k, d.fy + (d.ty - d.fy) * k, d.fr + (d.tr - d.fr) * k, 0, 7); g.fill();
    }
    g.globalAlpha = 1;
    // Once they've landed they wait for the number's own dots to fill in around them, then give way.
    if (landed === STATE.dots.length && (DOTS.fill >= .3 || story.cur !== 0)) fadeOut();
  }
  STATE.raf = requestAnimationFrame(frame);
}
