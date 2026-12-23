// The story: which screen is showing, the cut between screens, auto-advance, tap to skip and hold to pause.
import { ctx, MONTHS, TOPROUTES, NICK, SUMMARY } from './ctx.js';
import { DOTS, startDawn } from './dots.js';
import { runMonths, beginTunnel } from './seasons.js';
import { ARRIVED_EARLY, runStation } from './station.js';
import * as clock from './clock.js';

let phone, screens, bars, cur = -1, M = null;
const NIGHT = 1;
const skipNight = () => M && M.night === 0;

let busy = false;
export function go(n) {
  n = Math.max(0, Math.min(screens.length - 1, n));
  // No rides after dark: there is no night screen, so the story steps over it both ways.
  if (n === NIGHT && skipNight()) n = cur < NIGHT ? MONTHS : 0;
  if (busy || n === cur) return;
  if (cur === NICK && n === SUMMARY) {
    busy = true; clock.cancel(AUTO.timer);
    phone.classList.add('keepTicket');
    clock.after(() => {
      const pr = phone.getBoundingClientRect(), h = document.querySelector('#ticket .stamp .core').getBoundingClientRect(), s4 = screens[SUMMARY];
      s4.style.setProperty('--px', (h.left + h.width / 2 - pr.left) + 'px');
      s4.style.setProperty('--py', (h.top + h.height / 2 - pr.top) + 'px');
      const px = h.left + h.width / 2 - pr.left, py = h.top + h.height / 2 - pr.top, r = h.width / 2;
      // Zoom until the hole covers the farthest corner of the screen.
      const far = Math.max(Math.hypot(px, py), Math.hypot(pr.width - px, py), Math.hypot(px, pr.height - py), Math.hypot(pr.width - px, pr.height - py));
      const zoom = far / r * 1.05;
      s4.style.setProperty('--bg', s4.dataset.bg);  // its text tints from its own colour while the purple is still behind it
      s4.style.setProperty('--r', r + 'px'); s4.style.setProperty('--r2', (r * zoom) + 'px');
      phone.style.setProperty('--zoom', zoom);
      const tw = document.getElementById('ticketWrap'), wr = tw.getBoundingClientRect();
      tw.style.transformOrigin = `${px - (wr.left - pr.left)}px ${py - (wr.top - pr.top)}px`;
      screens[NICK].style.transformOrigin = `${px}px ${py}px`;
      phone.classList.add('irising');
      show(n);
      phone.classList.add('keepTicket');
      // Outside the hole, the nickname screen stays exactly as it was until the hole covers it.
      phone.style.transition = 'none'; phone.style.setProperty('--bg', screens[NICK].dataset.bg);
      requestAnimationFrame(() => requestAnimationFrame(() => phone.classList.add('open')));
      clock.after(() => {
        busy = false;
        phone.classList.add('cutscreens');
        phone.classList.remove('irising', 'open', 'keepTicket');
        document.getElementById('ticketWrap').style.transformOrigin = ''; screens[NICK].style.transformOrigin = '';
        phone.style.setProperty('--bg', screens[SUMMARY].dataset.bg);
        requestAnimationFrame(() => { phone.style.transition = ''; });
        requestAnimationFrame(() => requestAnimationFrame(() => phone.classList.remove('cutscreens')));
      }, 1400);
    }, 150);
    return;
  }
  if (cur === TOPROUTES && n === NICK) {
    // Pan down from the board to a fare machine, which prints the nickname ticket; the ticket
    // then rises to the middle and carries straight onto the nickname screen.
    busy = true; clock.cancel(AUTO.timer);
    const s3 = screens[TOPROUTES];
    s3.classList.add('pan');
    clock.after(() => { phone.classList.add('printing'); requestAnimationFrame(() => requestAnimationFrame(() => phone.classList.add('feeding'))); }, 1250);
    clock.after(() => { phone.classList.add('lift'); s3.classList.add('away'); phone.style.setProperty('--bg', screens[NICK].dataset.bg); }, 3000);
    clock.after(() => {
      busy = false;
      phone.classList.add('cutscreens');
      phone.classList.remove('printing', 'feeding', 'lift');
      show(n);
      requestAnimationFrame(() => requestAnimationFrame(() => phone.classList.remove('cutscreens')));
    }, 4350);
    return;
  }
  if (cur === MONTHS && n === TOPROUTES) {
    // The train drives into the snowy mountain's tunnel, the dark opens out from the portal and fills
    // the screen, then the train pulls into the station, which slides in and stops (tunnel.js). The switch to
    // the station's own screen changes nothing on screen, so there is no cut to see.
    busy = true;
    clock.cancel(AUTO.timer);
    screens[MONTHS].classList.add('tunnel');
    const ms = beginTunnel();
    // The December snowmen wave goodbye as the train heads off.
    document.getElementById('months').classList.add('waving');
    clock.after(() => {
      busy = false;
      phone.classList.add('cutscreens');
      show(n, { arrived: !!ms });
      requestAnimationFrame(() => requestAnimationFrame(() => phone.classList.remove('cutscreens')));
    }, ms || 1650);
    return;
  }
  show(n);
}
// Opening from the loading screen, the first screen waits for the ride to fade out (1.25s) and then a beat of
// empty sky before its words. pass.css holds the words back by the same time (.opening).
const OPENING = 2000;
function show(n, { arrived = false } = {}) {
  const prev = cur;
  const opening = prev === -1 && n === 0 && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  phone.classList.toggle('opening', opening);
  const early = arrived ? ARRIVED_EARLY : opening ? -OPENING : 0;
  if (n === MONTHS) screens[MONTHS].classList.remove('running', 'tunnel', 'dive');
  cur = ctx.cur = n;
  phone.classList.toggle('dawn', cur === MONTHS && prev === 1);
  phone.style.setProperty('--bg', screens[cur].dataset.bg);
  screens.forEach((s, i) => s.classList.toggle('on', i === cur));
  [...bars.children].forEach((b, i) => { b.className = i < cur ? 'done' : ''; b.style.setProperty('--dur', (screens[i].dataset.dur || 8) - (i === cur ? early / 1000 : 0) + 's'); });
  void bars.offsetWidth;
  bars.children[cur].className = 'on';
  startAuto(early);
  // The dots live on screens 1 and 2 only.
  const dots = document.getElementById('dots');
  clock.cancel(DOTS.dawnTimer);
  if (cur === MONTHS && prev === NIGHT) startDawn(dots);
  // Straight from the number: its dots fall as the first snow of winter.
  else if (cur === MONTHS && prev === 0 && skipNight()) startDawn(dots, { fromNumber: true });
  else { DOTS.dawn = DOTS.dawnTarget = 0; DOTS.dawnStart = 0; dots.classList.toggle('off', cur > 1); }
  if (cur === 0 && prev !== 1) { DOTS.fill = 0; DOTS.holdUntil = clock.now() + 2900 + (opening ? OPENING : 0); }
  // Into winter from the night screen, the city stays standing and fades out with the dawn (dots.js).
  const dawning = cur === MONTHS && prev === NIGHT;
  DOTS.target = cur === NIGHT || dawning ? 1 : 0;
  if (cur > 1 && !dawning) DOTS.t = 0;
  if (cur === MONTHS && prev !== MONTHS) runMonths(M);
  if (cur === TOPROUTES && prev !== TOPROUTES) runStation({ arrived });
  phone.classList.toggle('ticketed', cur === NICK);
  // On the summary the year tag reads "Ryan's 2026", in the same spot as the plain year on the others.
  phone.classList.toggle('noYear', cur === SUMMARY);
  const tag = document.getElementById('yearTag');
  if (tag.dataset.year && tag.dataset.summary) tag.textContent = cur === SUMMARY ? tag.dataset.summary : tag.dataset.year;
  if (cur !== MONTHS) phone.style.removeProperty('--edgeBottom');
}
// Auto-advance: each screen moves on when its bar fills; the last screen stays. Holding a finger down pauses the bar and the timer.
const AUTO = { timer:null, held:false };
// The auto-advance timer runs on the story's clock, so it freezes and resumes with everything else.
function startAuto(early = 0) {
  clock.cancel(AUTO.timer);
  const sc = screens[cur], last = cur === screens.length - 1;
  // When the last screen's bar fills, the end screen comes up over it (end-screen.js).
  AUTO.timer = clock.after(() => (last ? ctx.onEnd?.() : go(cur + 1)), (sc.dataset.dur || 8) * 1000 - early);
}

/** Wires the screens up. Call once the markup is on the page and the model is built. */
export function initStory(model) {
  M = model;
  phone = ctx.phone = document.getElementById('phone');
  screens = ctx.screens = [...document.querySelectorAll('.screen')];
  bars = document.getElementById('bars');
  edgesFollowScene();
  bars.innerHTML = screens.map(() => '<i><b></b></i>').join('');
  if (skipNight()) bars.children[NIGHT].hidden = true;
  // Holding freezes the whole story; letting go (or the touch being cancelled) carries on from the same moment.
  // A long press is only a pause, never a tap.
  let pressT = 0, long = false;
  const letGo = () => { if (!AUTO.held) return; AUTO.held = false; long = performance.now() - pressT > 350; phone.classList.remove('held'); clock.release(); };
  // A long press is a pause, never a text selection or the browser's press-and-hold menu.
  ['contextmenu', 'selectstart'].forEach(type => phone.addEventListener(type, e => e.preventDefault()));
  phone.addEventListener('pointerdown', () => { pressT = performance.now(); long = false; AUTO.held = true; clock.hold(); phone.classList.add('held'); });
  addEventListener('pointerup', letGo);
  addEventListener('pointercancel', letGo);
  addEventListener('touchcancel', letGo);
  addEventListener('blur', letGo);
  phone.addEventListener('click', e => { if (long && !e.target.closest('.passEnd')) { long = false; e.stopPropagation(); } }, true);
  // Past the last screen is the end screen, without waiting for its bar.
  const forward = () => {
    if (cur < screens.length - 1) go(cur + 1);
    else if (!busy) { clock.cancel(AUTO.timer); ctx.onEnd?.(); }
  };
  document.getElementById('next').onclick = forward;
  document.getElementById('prev').onclick = () => go(cur - 1);
  addEventListener('keydown', e => { if (e.key === 'ArrowRight') forward(); if (e.key === 'ArrowLeft') go(cur - 1); });
  
}

export const screenCount = () => screens.length;

// On a phone the page behind the status bar and the bottom toolbar takes the scene's colour (and so does
// the browser's theme colour). On a wide screen the sides take a darker shade of it (pass.css mixes it from
// --scene), so the centred 9:16 story stays framed.
let edgesOn = false;
export function edgesFollowScene() {
  if (edgesOn) return;   // the ride behind the loading screen has it going already
  edgesOn = true;
  phone = phone || document.getElementById('phone');
  const meta = document.querySelector('meta[name="theme-color"]'), narrow = matchMedia('(max-width: 600px)');
  const sync = () => {
    const bg = phone.style.getPropertyValue('--bg').trim();
    if (!bg) return;
    if (meta) meta.setAttribute('content', bg);
    let scene = bg, fade = getComputedStyle(phone).transition;  // fades in step with the scene
    // Flying into the ticket's stamp, the story holds the nickname colour while the summary opens over it;
    // the sides have no opening circle, so they fade to the summary colour over the same time.
    if (!narrow.matches && phone.classList.contains('irising')) {
      scene = screens[SUMMARY].dataset.bg;
      fade = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'none' : 'background-color 1.3s cubic-bezier(.7,0,.3,1)';
    }
    document.documentElement.style.setProperty('--scene', scene);
    for (const el of [document.documentElement, document.body]) {
      el.style.transition = fade;
      el.style.backgroundColor = narrow.matches ? bg : '';
    }
    // The bottom half follows what's at the scene's bottom edge: the ground on the seasons screen.
    const bottom = phone.style.getPropertyValue('--edgeBottom').trim() || bg;
    document.body.style.setProperty('--edge-bottom', narrow.matches ? bottom : 'transparent');
  };
  new MutationObserver(sync).observe(phone, { attributes: true, attributeFilter: ['style'] });
  // Class changes matter only to the sides: the iris starting, and the story's transitions coming back after a cut.
  new MutationObserver(() => { if (!narrow.matches) sync(); }).observe(phone, { attributes: true, attributeFilter: ['class'] });
  narrow.addEventListener('change', sync);
  sync();
}
