// The story: which screen is showing, the cut between screens, auto-advance, tap to skip and hold to pause.
import { ctx, MONTHS, TOPROUTES, NICK, SUMMARY } from './ctx.js';
import { DOTS, startDawn } from './dots.js';
import { runMonths, beginTunnel } from './seasons.js';
import { runStation } from './station.js';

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
    busy = true; clearTimeout(AUTO.timer);
    phone.classList.add('keepTicket');
    setTimeout(() => {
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
      setTimeout(() => {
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
    busy = true; clearTimeout(AUTO.timer);
    const s3 = screens[TOPROUTES];
    s3.classList.add('pan');
    setTimeout(() => { phone.classList.add('printing'); requestAnimationFrame(() => requestAnimationFrame(() => phone.classList.add('feeding'))); }, 1250);
    setTimeout(() => { phone.classList.add('lift'); s3.classList.add('away'); phone.style.setProperty('--bg', screens[NICK].dataset.bg); }, 3000);
    setTimeout(() => {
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
    // the screen, then the station lights up. No fade between.
    busy = true;
    clearTimeout(AUTO.timer);
    screens[MONTHS].classList.add('tunnel');
    const ms = beginTunnel();
    // The December snowmen wave goodbye as the train heads off.
    document.getElementById('months').classList.add('waving');
    setTimeout(() => {
      busy = false;
      phone.classList.add('cutscreens');
      show(n);
      requestAnimationFrame(() => requestAnimationFrame(() => phone.classList.remove('cutscreens')));
    }, ms || 1650);
    return;
  }
  show(n);
}
function show(n) {
  const prev = cur;
  if (n === MONTHS) screens[MONTHS].classList.remove('running', 'tunnel', 'dive');
  cur = ctx.cur = n;
  phone.classList.toggle('dawn', cur === MONTHS && prev === 1);
  phone.style.setProperty('--bg', screens[cur].dataset.bg);
  screens.forEach((s, i) => s.classList.toggle('on', i === cur));
  [...bars.children].forEach((b, i) => { b.className = i < cur ? 'done' : ''; b.style.setProperty('--dur', (screens[i].dataset.dur || 8) + 's'); });
  void bars.offsetWidth;
  bars.children[cur].className = 'on';
  startAuto();
  // The dots live on screens 1 and 2 only.
  const dots = document.getElementById('dots');
  clearTimeout(DOTS.dawnTimer);
  if (cur === MONTHS && prev === NIGHT) startDawn(dots);
  // Straight from the number: its dots fall as the first snow of winter.
  else if (cur === MONTHS && prev === 0 && skipNight()) startDawn(dots, { fromNumber: true });
  else { DOTS.dawn = DOTS.dawnTarget = 0; DOTS.dawnStart = 0; dots.classList.toggle('off', cur > 1); }
  if (cur === 0 && prev !== 1) { DOTS.fill = 0; DOTS.holdUntil = performance.now() + 2900; }
  DOTS.target = cur === 1 ? 1 : 0;
  if (cur > 1) DOTS.t = DOTS.target = 0;
  if (cur === MONTHS && prev !== MONTHS) runMonths(M);
  if (cur === TOPROUTES && prev !== TOPROUTES) runStation();
  phone.classList.toggle('ticketed', cur === NICK);
  // The summary has its own "Ryan's 2026" label, so the year tag steps aside there.
  phone.classList.toggle('noYear', cur === SUMMARY);
}
// Auto-advance: each screen moves on when its bar fills; the last screen stays. Holding a finger down pauses the bar and the timer.
const AUTO = { timer:0, left:0, at:0, held:false };
function startAuto() {
  clearTimeout(AUTO.timer);
  const sc = screens[cur], last = cur === screens.length - 1;
  AUTO.left = last ? 0 : (sc.dataset.dur || 8) * 1000;
  if (AUTO.left && !AUTO.held) resumeAuto();
}
function resumeAuto() {
  if (!AUTO.left) return;
  AUTO.at = performance.now();
  clearTimeout(AUTO.timer);
  AUTO.timer = setTimeout(() => go(cur + 1), AUTO.left);
}
function pauseAuto() {
  clearTimeout(AUTO.timer);
  if (AUTO.left) AUTO.left = Math.max(0, AUTO.left - (performance.now() - AUTO.at));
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
  let pressT = 0;
  phone.addEventListener('pointerdown', () => { pressT = performance.now(); AUTO.held = true; pauseAuto(); phone.classList.add('held'); });
  addEventListener('pointerup', () => { if (!AUTO.held) return; AUTO.held = false; phone.classList.remove('held'); resumeAuto(); });
  // A long press only pauses; it doesn't also count as a tap.
  phone.addEventListener('click', e => { if (!e.target.closest('.shareBtn, .sharePicker') && performance.now() - pressT > 350) e.stopPropagation(); }, true);
  document.getElementById('next').onclick = () => go(cur + 1);
  document.getElementById('prev').onclick = () => go(cur - 1);
  addEventListener('keydown', e => { if (e.key === 'ArrowRight') go(cur + 1); if (e.key === 'ArrowLeft') go(cur - 1); });
  
}

export const screenCount = () => screens.length;

// On a phone the page behind the status bar and the bottom toolbar takes the scene's colour (and so does
// the browser's theme colour), instead of showing the page's grey around a dark scene. On a wide screen the
// page keeps its grey so the centred 9:16 story stays framed.
function edgesFollowScene() {
  const meta = document.querySelector('meta[name="theme-color"]'), narrow = matchMedia('(max-width: 600px)');
  const sync = () => {
    const bg = phone.style.getPropertyValue('--bg').trim();
    if (!bg) return;
    if (meta) meta.setAttribute('content', bg);
    for (const el of [document.documentElement, document.body]) {
      el.style.transition = narrow.matches ? getComputedStyle(phone).transition : '';  // fades in step with the scene
      el.style.backgroundColor = narrow.matches ? bg : '';
    }
  };
  new MutationObserver(sync).observe(phone, { attributes: true, attributeFilter: ['style'] });
  sync();
}
