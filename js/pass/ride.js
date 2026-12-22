// The ride behind the Pass's plain screens (loading, signed out, signing in): a train crosses a long stone
// bridge on a clear day. Its scenery is its own on purpose, so it doesn't give away the story's seasons.
import { edgesFollowScene } from './story.js';

const SKY = '#6796b4', WATER = '#4f86a6';   // the edges of the phone's screen take these too
const SPEED = 34;                          // the bridge's speed, in drawing units a second
const ARCH = 56, LAND = 640, FAR = 420; // how far each layer runs before it repeats
const DECK = 142;

const wave = (width, y, hill) => `M0 200V${y}${Array.from({ length: width / 10 + 1 }, (_, i) => `L${i * 10} ${(y - hill(i * 10 / width * Math.PI * 2)).toFixed(1)}`).join('')}V200Z`;
const twice = (width, inner) => `${inner}<g transform="translate(${width} 0)">${inner}</g>`;
const tree = (x, y, k = 1) => `<g transform="translate(${x} ${y}) scale(${k})"><path d="M0 0V-8" stroke="#3b3a3f" stroke-width="1.6"/><circle cy="-12" r="6" class="leafy"/></g>`;
const pine = (x, y, k = 1) => `<path transform="translate(${x} ${y}) scale(${k})" d="M-5 0L0 -16L5 0Z" class="leafy"/>`;
const windmill = (x, y, k, s) => `<g transform="translate(${x} ${y}) scale(${k})"><path d="M-1.1 0L-.6 -34H.6L1.1 0Z" fill="#eef1f4"/><g transform="translate(0 -34)"><g class="blades" style="animation-duration:${s}s">${[0, 120, 240].map(a => `<path d="M-.8 0Q-1.6 -8 0 -17Q1.4 -8 .8 0Z" fill="#eef1f4" transform="rotate(${a})"/>`).join('')}</g><circle r="1.4" fill="#d5dbe1"/></g></g>`;
const house = (x, y, roof) => `<g transform="translate(${x} ${y})"><rect x="-8" y="-9" width="16" height="9" fill="#efe6d8"/><path d="M-10 -9L0 -16L10 -9Z" fill="${roof}"/><rect x="-5" y="-6.5" width="3.4" height="3.4" class="pane"/><rect x="2" y="-6.5" width="3.4" height="3.4" class="pane"/></g>`;
const lighthouse = (x, y) => `<g transform="translate(${x} ${y})"><path d="M-12 0q12 -7 24 0z" fill="#6d6a72"/><path d="M-4.4 -3L-3 -30H3L4.4 -3Z" fill="#f3efe8"/><path d="M-4 -10L-3.6 -17H3.6L4 -10ZM-3.3 -23L-3 -29H3L3.3 -23Z" fill="#d94b4b"/><rect x="-2.6" y="-35.5" width="5.2" height="5.5" class="pane"/><path d="M-3.8 -35.5L0 -40L3.8 -35.5Z" fill="#d94b4b"/></g>`;
const balloon = (x, y, k, a, b, delay) => `<g transform="translate(${x} ${y}) scale(${k})"><g class="bob" style="animation-delay:${delay}s"><path d="M0 -15a11 11 0 0 1 11 11q0 6 -7.6 12.4h-6.8Q-11 2 -11 -4A11 11 0 0 1 0 -15Z" fill="${a}"/><path d="M0 -15q5 4 5 11q0 6 -2.6 12.4h-4.8Q-5 2 -5 -4q0 -7 5 -11Z" fill="${b}"/><path d="M-3 8.4L-2 13M3 8.4L2 13" stroke="#4a4038" stroke-width=".5"/><rect x="-2.4" y="13" width="4.8" height="3.6" rx=".8" fill="#8a5f3c"/></g></g>`;

const cloud = (x, y, k) => `<g transform="translate(${x} ${y}) scale(${k})" class="cloud"><rect x="-22" y="-7" width="44" height="12" rx="6"/><circle cx="-8" cy="-8" r="8"/><circle cx="5" cy="-10" r="10"/></g>`;

const CAR = (front) => `<rect width="100" height="26" rx="${front ? 7 : 5}" fill="#f5f7fa"/><rect y="15" width="100" height="3" fill="#ee1c25"/>${[10, 30, 50, 70].map(x => `<rect x="${x}" y="5" width="13" height="8" rx="2" class="glass"/>`).join('')}${front ? '<path d="M86 5h7a4 4 0 0 1 4 4v4h-11z" class="glass"/><circle cx="97.5" cy="18.5" r="2.2" fill="#fff3c4"/>' : '<rect x="87" y="4" width="8" height="18" rx="1.5" class="glass"/>'}<circle cx="18" cy="27" r="3.4" fill="#2b2f36"/><circle cx="82" cy="27" r="3.4" fill="#2b2f36"/>`;

const drawing = () => {
  const land = `<path d="${wave(LAND, 130, a => Math.sin(a * 2) * 7 + Math.sin(a * 5) * 3)}" class="hills"/>
    ${windmill(70, 128, 1, 5)}${windmill(98, 131, .8, 4)}${windmill(122, 130, .92, 6)}${house(190, 134, '#b5523f')}${tree(207, 135)}${tree(217, 136, .8)}${pine(262, 131)}${pine(271, 133, 1.2)}${pine(281, 132, .9)}${lighthouse(360, 141)}
    ${tree(430, 134, 1.1)}${tree(443, 136, .8)}${house(470, 135, '#4f6f8f')}${house(492, 136, '#b5523f')}${pine(520, 134, 1.1)}${windmill(570, 131, .9, 5.5)}${tree(612, 134)}`;
  const arch = `<path fill-rule="evenodd" d="M0 ${DECK}H${ARCH}V200H0ZM6 200V174a22 20 0 0 1 44 0V200Z" class="stone"/><path d="M6 174a22 20 0 0 1 44 0" fill="none" class="keystone"/><rect y="${DECK + 4}" width="${ARCH}" height="1.6" class="ledge"/>`;
  return `<circle class="sun" cx="164" cy="30" r="15"/>
    <g data-layer="far"><path d="${wave(FAR, 106, a => Math.abs(Math.sin(a * 2)) * 26 + Math.sin(a * 7) * 3)}" class="far"/></g>
    <g data-layer="sky">${cloud(112, 22, .8)}${cloud(262, 44, 1)}${cloud(392, 14, .7)}${balloon(60, 40, 1, '#e8a33c', '#f6d38a', 0)}${balloon(196, 62, .7, '#d94b4b', '#f3efe8', -2)}${balloon(330, 34, .85, '#4f8fbf', '#d7e6f0', -1)}</g>
    <g data-layer="land">${land}</g><rect x="0" y="138" width="210" height="62" class="water"/>
    ${[[20, 160], [92, 178], [150, 164], [186, 186]].map(([x, y], i) => `<path d="M${x} ${y}h16" class="glint" style="animation-delay:${-i * .7}s"/>`).join('')}
    <g data-layer="arch">${Array.from({ length: 5 }, (_, i) => `<g transform="translate(${i * ARCH} 0)">${arch}</g>`).join('')}</g>
    <path d="M0 ${DECK}H210" stroke="#2b2f36" stroke-width="2.5"/>
    <g transform="translate(14 ${DECK - 30})"><g class="pulls"><g class="sway"><g transform="translate(-106 0)">${CAR(false)}</g><rect x="-7" y="16" width="8" height="3" fill="#2b2f36"/>${CAR(true)}</g></g></g>`;
};

let raf = 0, shownAt = 0;
/** Starts the ride behind whatever plain screen is up. */
export function startRide(host = document.getElementById('passRide')) {
  if (raf || !host) return;
  shownAt = performance.now();
  const phone = document.getElementById('phone'), svg = host.querySelector('svg');
  svg.innerHTML = drawing();
  // Layers that repeat are drawn twice, so there is always one coming in as the other leaves.
  const layers = [['far', FAR, .12], ['sky', FAR, .2], ['land', LAND, .45], ['arch', ARCH, 1]].map(([name, width, pace]) => {
    const g = svg.querySelector(`[data-layer="${name}"]`);
    if (name !== 'arch') g.innerHTML = twice(width, g.innerHTML);
    return { g, width, pace };
  });
  host.hidden = false; host.classList.remove('leaving');
  edgesFollowScene();
  phone.style.setProperty('--bg', SKY); phone.style.setProperty('--edgeBottom', WATER);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const frame = now => {
    const t = still ? 0 : Math.max(0, now - shownAt) / 1000;   // the first frame can be stamped a hair early
    for (const { g, width, pace } of layers) g.setAttribute('transform', `translate(${(-((t * SPEED * pace) % width)).toFixed(2)} 0)`);
    raf = still ? -1 : requestAnimationFrame(frame);
  };
  frame(shownAt);
}

/** Resolves once the ride has been up long enough to be seen, so a quick load doesn't just flash it. */
export const rideSeen = (ms = 2000) => new Promise(resolve => setTimeout(resolve, raf ? Math.max(0, shownAt + ms - performance.now()) : 0));

/** The story takes over: the train pulls away, the scene and the words fade (pass.css), then it all stops. */
export function endRide(host = document.getElementById('passRide'), words = document.getElementById('passStatus')) {
  if (!raf) { words.hidden = true; return; }
  document.getElementById('phone').style.removeProperty('--edgeBottom');
  host.classList.add('leaving'); words.classList.add('leaving');
  setTimeout(() => {
    cancelAnimationFrame(raf); raf = 0;
    host.hidden = true; host.querySelector('svg').replaceChildren();
    words.hidden = true; words.classList.remove('leaving');
  }, 1300);
}
