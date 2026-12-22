// The seasons screen: a train drives through the year while the scenery changes with the months.
import { ctx as story, MONTHS } from './ctx.js';
import { rand } from './dots.js';
import * as clock from './clock.js';
import { RAIL, TRAIN_FROM, trainMarkup } from './station.js';

// Seasons: a train drives through the year. The scenery scrolls past (far hills slowest,
// trees, then the track and a station sign for each month), the season changes the sky,
// ground and trees, and the copy follows the month the train is passing.
export const SEASONS = [
  { name:'winter', bg:'#6d87a3', ground:'#e6ecf2', hills:'#a9b9ca', leaf:'rgba(224,138,52,0)', trunk:'#3d4a5a', cabin:'#ffd27a', glow:1 },
  { name:'spring', bg:'#6e9479', ground:'#9fc08f', hills:'#86a986', leaf:'#8cc07a', trunk:'#4a4034', cabin:'#a39470', glow:.35 },
  { name:'summer', bg:'#b0944e', ground:'#e8d29c', hills:'#74914c', leaf:'#4f8a3c', trunk:'#4a4034', cabin:'#2b3440', glow:0 },
  { name:'fall',   bg:'#ad6c4c', ground:'#c49a64', hills:'#9c7a52', leaf:'#e08a34', trunk:'#4a3a2c', cabin:'#c9a35a', glow:.5 },
];
export const seasonOfMonth = m => m <= 1 || m === 11 ? 0 : m <= 4 ? 1 : m <= 7 ? 2 : 3;
export const TRIP = { W:300, H:290, track:232, trainX:150, x0:300, sp:150, start:3.5, drive:11 };
function setSeasonCopy(html) {
  const el = document.getElementById('seasonSay');
  if (el.dataset.html === html) return;
  el.dataset.html = html;
  el.classList.add('swap');
  clock.after(() => { el.innerHTML = html; el.classList.remove('swap'); }, 350);
}
export function setSeasonLook(i) {
  const S = SEASONS[i], svg = document.getElementById('months');
  story.phone.style.setProperty('--bg', S.bg);
  story.phone.style.setProperty('--edgeBottom', S.ground);
  for (const k of ['ground', 'hills', 'leaf', 'trunk', 'cabin']) svg.style.setProperty('--' + k, S[k]);
  // Headlight: on in winter, dimmer in spring and fall, off in summer.
  svg.style.setProperty('--glow', S.glow);
  svg.dataset.season = S.name;
  document.getElementById('snowfall').classList.toggle('on', S.name === 'winter');
}
// The December mountain: a snowy peak on the horizon past December, with a stone portal standing out at track level
// sized to the train. Drawn twice from one shape: behind the train, and again in front of it from the
// opening's far side on, with the dark of the opening over it (a crisp edge, not a long fade, which read as a
// smudge). So the train passes in front of the portal's near side, vanishes into the dark as it goes in, and is gone by the far side: it drives in, not behind the portal.
// Coordinates are the screen's at the December camera; PEAK_X puts them in the track's own distances.
const PEAK_X = TRIP.x0 + TRIP.sp * 11 - TRIP.trainX + 48;
const ARCH = 'M176 233V199a13 13 0 0 1 26 0V233Z';   // tall enough that the whole train fits under the arch
function mountainDefs(track) {
  const pine = (x, y, k) => `<g transform="translate(${x} ${y}) scale(${k})"><path d="M0 0L-7 0L0 -17L7 0Z" fill="#5d7389"/><path d="M0 -8L-5.5 -8L0 -22L5.5 -8Z" fill="#5d7389"/><path d="M0 -22L-3.2 -15L0 -16L3.2 -15Z" fill="#f1f5f9"/></g>`;
  // The mountain sits with its left foot just short of the portal, so the train meets the portal, not the slope.
  return `<g id="mtnShape"><g transform="translate(40 0)">
      <path d="M110 233L190 110L300 233Z" fill="#9db1c6"/><path d="M190 110L300 233L212 233Z" fill="#8399b0"/>
      <path d="M190 110L170.3 140L177 135L183 143L190 134L197 144L204 136L217 140Z" fill="#f1f5f9"/>
      ${pine(128, 206, .9)}${pine(141, 186, .8)}${pine(156, 163, .9)}${pine(222, 146, .8)}${pine(244, 174, .9)}</g>
      <path d="M170 233V199A19 19 0 0 1 208 199V233H202V199A13 13 0 0 0 176 199V233Z" fill="#7f95ab"/><path d="${ARCH}" fill="#0b0d10"/>
      <path d="M171.5 197.5A17.5 17.5 0 0 1 206.5 197.5" fill="none" stroke="#f1f5f9" stroke-width="3" stroke-linecap="round"/></g>
    <clipPath id="mtnClip"><path d="M202 165H400V233H202Z"/></clipPath>
    <linearGradient id="mtnDark" gradientUnits="userSpaceOnUse" x1="175.6" x2="177.4"><stop offset="0" stop-color="#0b0d10" stop-opacity="0"/><stop offset="1" stop-color="#0b0d10"/></linearGradient>`;
}
export function drawMonths(model) {
  const svg = document.getElementById('months'), { W, H, track, x0, sp } = TRIP, R = rand(11);
  const M = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' '), end = x0 + sp * 11 + W;
  // Zoomed in on the track so the train and signs read at phone size.
  svg.setAttribute('viewBox', `40 90 210 200`); svg.setAttribute('preserveAspectRatio', 'xMidYMax slice');
  // Far hills, a soft wave.
  let hills = `M0 ${H}`; for (let x = 0; x <= end * .35 + W; x += 30) hills += `L${x} ${track - 28 - Math.sin(x / 70) * 14 - Math.sin(x / 23) * 5}`; hills += `L${end * .35 + W} ${H}Z`;
  // Trees, each a trunk and a round crown, with a snow cap and falling leaves for their seasons.
  let trees = '';
  // Each tree is dressed for the stretch of track it stands beside, so the seasons change as the
  // train drives into them instead of fading: bare in winter, green in spring and summer, mixed
  // colours with falling leaves in fall.
  const FALL = ['#e08a34', '#c9462f', '#e9b93c'];
  for (let x = 20; x < end * .7 + W; x += 26 + R() * 30) {
    const h = 26 + R() * 22, c = 11 + R() * 7, y = track - 10;
    // Each tree's month is nudged up to most of a month either way, so bare and leafy trees mix
    // around every change of season instead of switching at a hard line.
    const along = (x - TRIP.trainX) / .6 + TRIP.trainX, m = Math.floor((along - x0 + sp * .5) / sp + (R() - .5) * 1.6);
    const season = m < 0 ? 0 : seasonOfMonth(Math.min(11, m));
    const crown = season === 0 ? '' : `<circle cy="${-h}" r="${c}" fill="${season === 3 ? FALL[Math.floor(R() * 3)] : season === 1 ? '#8cc07a' : '#4f8a3c'}"/>`;
    const drops = season === 3 ? [0, 1, 2].map(() => `<circle class="leafdrop" r="1.6" cx="${((R() - .5) * c * 2).toFixed(1)}" cy="${(-h + c * .4).toFixed(1)}" style="animation-delay:${(R() * 2.4).toFixed(2)}s"/>`).join('') : '';
    trees += `<g transform="translate(${x.toFixed(1)} ${y})"><path d="M0 0V${-h}M0 ${-h * .6}l${-c * .6} ${-c * .7}M0 ${-h * .75}l${c * .55} ${-c * .6}" class="trunk"/>${crown}${drops}</g>`;
  }
  // Station signs: one per month, taller for busier months; September's is the big one.
  const max = Math.max(...model.months);
  const signs = model.months.map((n, m) => {
    const x = x0 + sp * m, h = 34 + 46 * n / max, big = m === model.BUSY, w = big ? 62 : 46;
    return `<g class="sign ${big ? 'big' : ''}" transform="translate(${x} ${track - 8})"><path d="M0 0V${-h}" class="post"/>
      <rect x="${-w / 2}" y="${-h - 34}" width="${w}" height="34" rx="5" class="plate"/>
      <text y="${-h - 20}" class="sm1">${M[m]}</text><text y="${-h - 6}" class="sm2">${n} rides</text></g>`;
  }).join('');
  // A little snowman beside the track in January and again in December; he melts away with winter.
  const snowman = (x, k = .9, flip = 1, dec = false) => `<g class="snowman ${dec ? 'dec' : ''} ${k < .7 ? 'friend' : ''}" transform="translate(${x} ${track + 50}) scale(${k * flip} ${k})">
      <path d="M-10 -17q-6 -2 -9 -7" class="arm"/><path d="M10 -17q6 -2 9 -8" class="arm wave"/>
      <circle cy="-9" r="11" class="snow"/><circle cy="-27" r="9" class="snow"/>
      <path d="M-8.4 -20.5q8.4 3.4 16.8 0v3.2q-8.4 3.4 -16.8 0z" class="scarf"/><path d="M4 -18.5l1.5 7h3.4l-1.8 -7.6z" class="scarf"/>
      <path d="M-8.6 -30q.4 -9.6 8.6 -9.6t8.6 9.6q-8.6 -2.4 -17.2 0z" class="beanie"/><circle cy="-40.6" r="2.4" class="pom"/>
      <circle cx="-3.2" cy="-27.4" r="1.35" class="coal"/><circle cx="3.2" cy="-27.4" r="1.35" class="coal"/>
      <circle cx="-2.8" cy="-27.9" r=".45" class="shine"/><circle cx="3.6" cy="-27.9" r=".45" class="shine"/>
      <ellipse cx="-5.6" cy="-24.2" rx="1.7" ry="1.1" class="blush"/><ellipse cx="5.6" cy="-24.2" rx="1.7" ry="1.1" class="blush"/>
      <path d="M0 -25.6l3.6 .9l-3.6 1z" class="carrot"/>
      <path d="M-1.8 -22.6q1.8 1.4 3.6 0" class="smile"/>
      <circle cy="-11" r="1" class="coal"/><circle cy="-6.5" r="1" class="coal"/></g>`;
  // In December he's back with a smaller friend, turned to face him.
  const snowmen = snowman(205) + snowman(x0 + sp * 11 + 50, .9, 1, true) + snowman(x0 + sp * 11 + 76, .62, -1, true);
  // Pumpkins along the track in October only (Halloween); they appear with the season.
  // Each sits at its own depth and tilt, sometimes in a pair, so the row doesn't look laid out with a ruler.
  const pumpkin = (x, k) => `<g class="pumpkin" transform="translate(${x.toFixed(1)} ${(track + 11 + R() * 18).toFixed(1)}) rotate(${((R() - .5) * 26).toFixed(1)}) scale(${k.toFixed(2)})">
      <ellipse rx="7.5" ry="5.6" class="pk"/><ellipse rx="3.4" ry="5.6" class="pk2"/><path d="M0 -5.2q.6 -2.6 2.4 -3.4" class="stem"/></g>`;
  let pumpkins = ''; for (let x = x0 + sp * 8.6; x < x0 + sp * 9.9; x += 18 + R() * 40) { pumpkins += pumpkin(x, .65 + R() * .65); if (R() < .3) pumpkins += pumpkin(x + 9 + R() * 4, .5 + R() * .25); }
  // The Toronto rider's raccoon hides somewhere different each time the story plays: behind a snowbank
  // in winter, a bush in spring, raiding a picnic in summer or behind a pumpkin in fall. All four
  // are drawn; runMonths picks which one shows, and it fades in with its season.
  const head = (dx = 0, dy = 0) => `<g transform="translate(${dx} ${dy})"><path d="M-9.5 -3.5l1.2 -4.6l3.4 2.2z M-2.6 -5.9l3.4 -2.2l1.2 4.6z" fill="#6b7078"/>
      <ellipse cx="-4" cy="-1.2" rx="6.2" ry="4.6" fill="#8b9098"/><path d="M-9.6 -2.6q5.6 -2.4 11.2 0v1.8q-5.6 1 -11.2 0z" fill="#3a3e45"/>
      <circle cx="-6.4" cy="-1.8" r=".8" fill="#fff"/><circle cx="-1.6" cy="-1.8" r=".8" fill="#fff"/><ellipse cx="-4" cy=".6" rx="1.1" ry=".8" fill="#2b2f36"/></g>`;
  const hideout = (season, month, dy, cover, peek = true) => `<g class="critter r-${season}" transform="translate(${(x0 + sp * month).toFixed(1)} ${track + dy})">${peek ? head() : ''}${cover}</g>`;
  const raccoon = model.mascot !== 'Raccoon' ? '' : [
    // Winter: out playing beside January's snowman. As the train pulls away it throws the snowball at him.
    `<g class="critter r-winter" transform="translate(228 ${track + 50})">
      <g class="rHop"><path d="M4 -4q9 -1 9 -9" fill="none" stroke="#6b7078" stroke-width="3.4" stroke-linecap="round"/><path d="M8.6 -6.2l2.6 1.6M11 -9.6l2.8 .6" stroke="#3a3e45" stroke-width="1.4"/>
      <ellipse cx="0" cy="-5" rx="5.2" ry="5" fill="#8b9098"/><ellipse cx="-.6" cy="-4" rx="3" ry="3.2" fill="#b9bec5"/>
      <g class="rArm" transform="translate(-4 -7)"><path d="M0 0l-3.4 -5" stroke="#8b9098" stroke-width="2" stroke-linecap="round"/></g>
      <rect x="-3.4" y="-1" width="2.4" height="2.2" rx="1" fill="#6b7078"/><rect x="1.2" y="-1" width="2.4" height="2.2" rx="1" fill="#6b7078"/>
      ${head(4, -11)}</g>
      <g class="splat" transform="translate(${THROW_AT.join(' ')})" opacity="0"><ellipse rx="3.4" ry="2.2" fill="#fbfcfe"/><circle cx="-3.6" cy="-1.8" r=".8" fill="#fbfcfe"/><circle cx="3.4" cy="1.6" r=".7" fill="#fbfcfe"/><circle cx="2.6" cy="-2.4" r=".55" fill="#fbfcfe"/></g>
      <circle class="ball" r="2.4" fill="#fbfcfe" stroke="#cdd7e2" stroke-width=".5"/></g>`,
    hideout('spring', 3.6, 26, '<circle cx="-2" cy="5" r="6.5" fill="#6faa5c"/><circle cx="5" cy="4" r="6" fill="#7fbb69"/><circle cx="1.5" cy="1" r="5" fill="#8cc07a"/><circle cx="-1" cy="2" r="1" fill="#f4a3c4"/><circle cx="5.5" cy="0" r="1" fill="#fff3a8"/>'),
    // Summer: raiding someone's picnic, a sandwich already in its mouth.
    hideout('summer', 6.2, 26, '<ellipse cx="2" cy="6" rx="15" ry="3.2" fill="#e05a4f"/><path d="M-9 4.2l3 3.6M-3 3.4l3 4.4M3 3.4l3 4.4M9 4.2l3 3.6" stroke="#fff" stroke-width="1.6" opacity=".85"/>'
      + '<path d="M3 -3.2q5 -6 10 0" fill="none" stroke="#8a5a32" stroke-width="1.3"/><path d="M1.5 -3h13l-1.6 8h-9.8z" fill="#c08a4e"/><path d="M2.4 0h11.4" stroke="#8a5a32" stroke-width=".8"/>'
      + '<path d="M-5.4 1.2l4.6 -1.6l.6 3.4z" fill="#f3d38a"/><path d="M-5 1.6l4.2 -1.4" stroke="#7fbb69" stroke-width=".9"/>'),
    hideout('fall', 9.6, 26, '<g class="pumpkin" transform="translate(2.5 3.5)"><ellipse rx="8.4" ry="6.2" class="pk"/><ellipse rx="3.8" ry="6.2" class="pk2"/><path d="M0 -5.9q.6 -2.6 2.4 -3.4" class="stem"/></g>'),
  ].join('');
  // New York's bodega cat, also somewhere different each play: in the warm bodega window, stalking a
  // butterfly, napping under a beach umbrella, or diving into a leaf pile.
  const C = '#e0954a', CS = '#b8692c';
  const cat = (extra = '') => `<path d="M4.5 -3q6 0 5.5 -8" fill="none" stroke="${C}" stroke-width="1.8" stroke-linecap="round"/>
      <ellipse cx="0" cy="-5" rx="5.5" ry="4.8" fill="${C}"/><path d="M-1 -9.2v2.4M1.6 -9v2.6M3.8 -7.6v2.2" stroke="${CS}" stroke-width=".9" stroke-linecap="round"/>
      <path d="M-7.6 -13.2l.4 -4.2l2.8 2.6z M-3.4 -14.6l2.2 -3l1.1 3.6z" fill="${C}"/><circle cx="-4.5" cy="-11" r="3.8" fill="${C}"/>
      <circle cx="-5.9" cy="-11.4" r=".55" fill="#2b2f36"/><circle cx="-3.3" cy="-11.4" r=".55" fill="#2b2f36"/><path d="M-4.6 -10.1l-.5 .5h1z" fill="#e88a9a"/>${extra}`;
  const bodegaCat = model.mascot !== 'Bodega' ? '' : [
    // Winter: cats don't do cold, so it stays in the warm bodega window watching the snow.
    hideout('winter', 1.3, 50, `<rect x="-16" y="-30" width="32" height="30" fill="#7a4a3a"/><path d="M-18 -30h36l-2.4 -5h-31.2z" fill="#d94b4b"/><path d="M-12 -35l-1 5M-4 -35v5M4 -35v5M12 -35l1 5" stroke="#fff" stroke-width="1.6" opacity=".85"/>
      <rect x="-13" y="-25" width="17" height="15" rx="1" fill="#ffd98f"/><rect x="7" y="-25" width="6" height="25" rx=".6" fill="#3a2a24"/><path d="M-13 -10h17" stroke="#5a3a2c" stroke-width="1.6"/>
      <g transform="translate(-3 -10.8) scale(.82)">${cat()}</g><path d="M-16 0h32" stroke="#f1f5f9" stroke-width="1.4"/><path d="M-18 -35q18 -3 36 0" stroke="#f8fbfd" stroke-width="1.6" fill="none"/>`, false),
    hideout('spring', 3.4, 50, `<g transform="translate(0 1.5) scale(1 .8)">${cat()}</g><g class="flutter"><path d="M-10 -20q-2.2 -2.4 -2.6 .2q2.2 1 2.6 -.2zM-10 -20q2.2 -2.4 2.6 .2q-2.2 1 -2.6 -.2z" fill="#f4a3c4"/></g>`, false),
    hideout('summer', 6.2, 44, `<path d="M10 2V-16" stroke="#5b4a3a" stroke-width="1.2"/><path d="M-4 -14a14 8 0 0 1 28 0z" fill="#3f8fc4"/><path d="M5.4 -14a4.6 8 0 0 1 9.2 0z" fill="#fff" opacity=".85"/>
      <ellipse cx="0" cy="-2.6" rx="7" ry="3.4" fill="${C}"/><circle cx="-6.4" cy="-3.6" r="3.1" fill="${C}"/><path d="M-8.8 -5.6l.3 -3l2 1.8z M-5.6 -6.4l1.6 -2.4l.9 2.6z" fill="${C}"/>
      <path d="M-7.6 -3.6q.6 .5 1.2 0M-5.6 -3.6q.6 .5 1.2 0" stroke="#2b2f36" stroke-width=".5" fill="none"/><path d="M6.6 -2q3 2 -1 3" stroke="${C}" stroke-width="1.6" fill="none" stroke-linecap="round"/>
      <text class="zzz" x="-4" y="-9" font-size="4" font-weight="800" fill="#fff">z</text>`, false),
    hideout('fall', 9.9, 50, `<g class="pile">${[[-8, 0, '#d9622b'], [-3, -2, '#e8a33c'], [3, 0, '#c94b2b'], [7, -1, '#e8a33c'], [0, 1, '#d9622b'], [-5, 2, '#c94b2b'], [5, 2, '#d9622b']].map(([x, y, c]) => `<ellipse cx="${x}" cy="${y - 2}" rx="4.4" ry="2.6" fill="${c}"/>`).join('')}</g>
      <g transform="translate(1.5 -2)"><path d="M-7.6 -6.2l.4 -4.2l2.8 2.6z M-3.4 -7.6l2.2 -3l1.1 3.6z" fill="${C}"/><circle cx="-4.5" cy="-4" r="3.8" fill="${C}"/><circle cx="-5.9" cy="-4.4" r=".55" fill="#2b2f36"/><circle cx="-3.3" cy="-4.4" r=".55" fill="#2b2f36"/></g>
      ${[[-6, '#e8a33c', 0], [2, '#c94b2b', .5], [7, '#d9622b', 1]].map(([x, c, d]) => `<ellipse class="leafup" cx="${x}" cy="-4" rx="1.6" ry=".9" fill="${c}" style="animation-delay:${d}s"/>`).join('')}`, false),
  ].join('');
  // Beach umbrellas along the summer stretch of track.
  let umbrellas = '';
  for (let x = x0 + sp * 4.6; x < x0 + sp * 7.5; x += 34 + R() * 30) {
    if ((raccoon || bodegaCat) && Math.abs(x - (x0 + sp * 6.2)) < 34) continue;   // keep clear of the summer critter
    const c = ['#e05a4f', '#f2b33d', '#3f8fc4'][Math.floor(R() * 3)];
    umbrellas += `<g class="umbrella" transform="translate(${x.toFixed(1)} ${track + 34})"><path d="M0 0V-20" class="pole"/><path d="M-12 -18a12 8 0 0 1 24 0z" fill="${c}"/><path d="M-4 -18a4 8 0 0 1 8 0z" fill="#fff" opacity=".85"/><ellipse cx="7" cy="1" rx="8" ry="2.2" class="towel" fill="${c}"/></g>`;
  }
  // Ties: all there from the start (the middle ones used to fade in late, which looked odd).
  let ties = ''; for (let x = 4; x < end; x += 14) ties += `<rect class="tie" x="${x}" y="${track - 1}" width="6" height="7" rx="1.5"/>`;
  svg.innerHTML = `
    <defs>${mountainDefs(track)}<linearGradient id="beamFade" x1="0" x2="1"><stop offset="0" stop-color="#fff4c8"/><stop offset="1" stop-color="#fff4c8" stop-opacity="0"/></linearGradient><filter id="lampGlow" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="1.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
    <g id="far"><path d="${hills}" class="hills"/></g>
    <rect x="0" y="${track}" width="${W}" height="${H - track}" class="ground"/>
    <g id="lake"><rect x="0" y="${track - 34}" width="${W}" height="34" class="water"/>
      ${[0, 1, 2, 3].map(k => `<path d="M${60 + k * 48} ${track - 22 + (k % 2) * 9}h14" class="ripple"/>`).join('')}
      ${model.mascot === 'Bean' ? `<g transform="translate(192 ${track - 33})"><ellipse cx="0" cy="1.2" rx="6.4" ry=".9" fill="#2f6a8f" opacity=".5"/><path d="M-6 0.4q0 -5.6 6 -5.6t6 5.6q0 1.2 -2.4 1.2q-3.6 -2 -7.2 0q-2.4 0 -2.4 -1.2z" fill="#c6ced6"/><path d="M-3.8 -2.6q2.6 -1.8 5.4 -.8" fill="none" stroke="#fff" stroke-width=".9" stroke-linecap="round" opacity=".8"/></g>` : ''}
      <g class="boat"><path d="M0 0h18l-3 4h-12z" class="hull"/><path d="M9 -1v-15l8 14z" class="sail"/><path d="M8 -1v-11l-6 10z" class="sail2"/></g></g>
    <g id="gulls">${[[0, 128, 22, .62, 0], [1, 146, 27, .7, -9], [2, 118, 31, .56, -17]].map(([i, y, dur, flap, delay]) =>
      `<g class="gull" style="--y:${y}px;animation-duration:${dur}s;animation-delay:${delay}s"><g class="wings" style="animation-duration:${flap}s"><path d="M-5 0q2.5 -3.4 5 0q2.5 -3.4 5 0"/></g></g>`).join('')}</g>
    <g id="mid">${trees}</g>
    <g id="near"><g transform="translate(${PEAK_X} 0)"><use href="#mtnShape"/></g>${signs}${ties}${snowmen}${pumpkins}${raccoon}${bodegaCat}${umbrellas}</g>
    <path id="sep" d="M0 ${track - 2}H${W}" class="rail"/>
    <path class="run" pathLength="1" d="M${TRIP.trainX + 50} ${track - 2}H${W + 60}" stroke="${model.stripeColor}" stroke-width="5"/>
    <g id="train" transform="translate(${TRIP.trainX - 96} ${track - 30})">
      <g transform="translate(-106 0)"><rect width="100" height="26" rx="5" class="body"/><rect x="0" y="15" width="100" height="3" class="stripe" fill="${model.stripeColor}"/>
        ${[8, 28, 48, 68].map(x => `<rect x="${x}" y="5" width="13" height="8" rx="2" class="win"/>`).join('')}<rect x="86" y="4" width="8" height="18" rx="1.5" class="win"/>
        <circle cx="18" cy="27" r="3.4" class="wheel"/><circle cx="82" cy="27" r="3.4" class="wheel"/></g>
      <rect x="-7" y="16" width="8" height="3" class="wheel"/>
      <rect width="100" height="26" rx="7" class="body"/><rect x="0" y="15" width="100" height="3" class="stripe" fill="${model.stripeColor}"/>
      ${[10, 30, 50, 70].map(x => `<rect x="${x}" y="5" width="13" height="8" rx="2" class="win"/>`).join('')}
      <path d="M86 5h7a4 4 0 0 1 4 4v4h-11z" class="win"/>
      <path d="M98 17L210 4V34Z" fill="url(#beamFade)" class="beam"/>
      <circle cx="97.5" cy="18.5" r="2.2" class="lamp" filter="url(#lampGlow)"/>
      <circle cx="18" cy="27" r="3.4" class="wheel"/><circle cx="82" cy="27" r="3.4" class="wheel"/>
    </g>
    <g id="mtnFront"><use href="#mtnShape" clip-path="url(#mtnClip)"/><path d="${ARCH}" fill="url(#mtnDark)"/></g>`;
  document.getElementById('snowfall').innerHTML = Array.from({ length:70 }, () => {
    const size = (.6 + R() * .9).toFixed(2), dur = (6 + R() * 5).toFixed(1);
    return `<i style="left:${(R() * 104).toFixed(1)}%;width:calc(var(--u) * ${size});height:calc(var(--u) * ${size});animation-duration:${dur}s;animation-delay:-${(R() * 11).toFixed(1)}s"></i>`;
  }).join('');
  setSeasonLook(0);
}

// The seasons screen runs from a script worked out once, before it plays: where the camera is at
// every moment, and which line of copy shows when. Nothing is decided frame by frame.
//   Chapters: winter (Jan–Feb), spring, summer, fall, then December. Each chapter's line starts when
//   the train reaches the chapter's first month. The busiest-month line comes right after its
//   chapter's line, never before that line has had SEASON_MIN seconds, and the train waits at the
//   busiest month until it has shown for HOLD seconds. Then the drive goes on to December.
const SEASON_MIN = 4.5, HOLD = 5.5, PER = 1.75;  // PER: seconds per month while driving
const CHAPTERS = [[0, 0], [2, 1], [5, 2], [8, 3], [11, 'dec']];  // [first month, season index or 'dec']
// Steady speed the whole way, easing in and out over the first and last 0.9 s only, so every month
// (and every season) gets the same time on screen whatever the length of the drive.
const glideF = (p, dur = 10) => {
  const a = Math.min(.45, .9 / dur), v = 1 / (1 - a);   // a: share of the drive spent easing at each end
  if (p <= 0) return 0; if (p >= 1) return 1;
  if (p < a) return v * p * p / (2 * a);
  if (p > 1 - a) return 1 - v * (1 - p) * (1 - p) / (2 * a);
  return v * (p - a / 2);
};
// One wording per playback: a line stays put while its scene plays, and a replay can read differently.
// Stories shared before the variants existed only have seasonSay and decSay.
export function seasonLines(model, rand = Math.random) {
  const pick = list => list[Math.floor(rand() * list.length)];
  const ok = list => Array.isArray(list) && list.length;
  return {
    seasonSay: model.seasonSay.map((line, i) => ok(model.seasonSays?.[i]) ? pick(model.seasonSays[i]) : line),
    decSay: ok(model.decSays) ? pick(model.decSays) : model.decSay,
  };
}
export function monthsPlan(model, lines = model) {
  const { start, x0, sp, trainX } = TRIP;
  const camOf = month => x0 + sp * month - trainX + 48;               // camera parked under a month's sign
  const edgeOf = month => x0 - trainX - sp * .5 + sp * month;          // camera where that month begins
  const atBusy = camOf(model.BUSY), atDec = camOf(11), drive = Math.max(1, model.BUSY) * PER, REST = Math.max(.01, (11 - model.BUSY) * PER);
  const driveCam = t => t < start ? 0 : atBusy * glideF(Math.min(1, (t - start) / drive), drive);
  const when = (cam, f, from, to) => { for (let t = from; t <= to; t += .02) if (f(t) >= cam) return t; return to; };
  const chapterOf = month => CHAPTERS.filter(([first]) => first <= month).pop();
  const busyChapter = chapterOf(model.BUSY);
  const chapterAt = busyChapter[0] === 0 ? 0 : when(edgeOf(busyChapter[0]), driveCam, 0, start + drive);
  const busyAt = Math.max(start + drive, chapterAt + SEASON_MIN), goAt = busyAt + HOLD;
  const camAt = t => t < goAt ? driveCam(t) : atBusy + (atDec - atBusy) * glideF(Math.min(1, (t - goAt) / REST), REST);
  const say = ch => ch[1] === 'dec' ? lines.decSay : lines.seasonSay[ch[1]];
  // The script: [start time, copy], in order.
  const script = [];
  CHAPTERS.forEach(ch => {
    if (ch[0] <= model.BUSY) { script.push([ch[0] === 0 ? 0 : when(edgeOf(ch[0]), driveCam, 0, start + drive), say(ch)]); if (ch === busyChapter) script.push([busyAt, model.finalSay]); }
    else script.push([when(edgeOf(ch[0]), camAt, goAt, goAt + REST), say(ch)]);
  });
  script.sort((a, b) => a[0] - b[0]);
  return { camAt, script, camEnd: atDec, total: goAt + REST + 2.6 };
}
// The run into the tunnel, from any point of the drive. Returns how long it takes, in ms.
const TUN_DRIVE = 1.9, TUN_DIVE = 1.35;   // seconds: the train's drive in, and when the dark starts to open out
// Inside the tunnel the camera rides with the train: the train sits where the station's train starts
// rolling in, and the tunnel wall (ribs, lamps, posters) streams past. It slows by each poster so it can
// be read, then picks up speed again before the station. Wall positions are in phone units (100 wide).
const AD_W = 72, AD_LEFT = 14, AD_FIRST_AT = 150, AD_SPACING = 170, RIB = 11, LAMP = 25;
const tunnelKeys = n => {
  const keys = [[0, 0]];
  for (let i = 0; i < n; i++) {
    const centred = AD_FIRST_AT + AD_SPACING * i - AD_LEFT;
    keys.push([keys.length === 1 ? 1.1 : keys[keys.length - 1][0] + 1.05, centred - 5], [keys.length === 1 ? 2.5 : keys[keys.length - 1][0] + 2.4 - 1.05, centred + 5]);
  }
  const [lt, lo] = keys[keys.length - 1];
  keys.push([lt + (n ? .75 : .95), lo + 80]);
  return keys;
};
// A smooth curve through the keys that never runs backwards (monotone cubic), so the speed eases
// instead of jumping between stretches.
function smoothPath(keys) {
  const n = keys.length, d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((keys[i + 1][1] - keys[i][1]) / (keys[i + 1][0] - keys[i][0]));
  m[0] = d[0] * 1.4; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    const h0 = keys[i][0] - keys[i - 1][0], h1 = keys[i + 1][0] - keys[i][0];
    m[i] = d[i - 1] * d[i] <= 0 ? 0 : 3 * (h0 + h1) / ((2 * h1 + h0) / d[i - 1] + (h1 + 2 * h0) / d[i]);   // Fritsch–Butland
  }
  return t => {
    if (t <= 0) return keys[0][1] + m[0] * t;
    let i = 0; while (i < n - 2 && t > keys[i + 1][0]) i++;
    const [t0, y0] = keys[i], [t1, y1] = keys[i + 1], h = t1 - t0, x = Math.min(1, (t - t0) / h);
    const h00 = 2 * x ** 3 - 3 * x ** 2 + 1, h10 = x ** 3 - 2 * x ** 2 + x, h01 = -2 * x ** 3 + 3 * x ** 2, h11 = x ** 3 - x ** 2;
    return h00 * y0 + h10 * h * m[i] + h01 * y1 + h11 * h * m[i + 1];
  };
}
const TUNNEL = { path: null, length: .95 };
export function buildTunnel(model) {
  const scene = document.getElementById('tunnelScene'), wall = document.getElementById('tunnelAds'), ads = model.ads || [];
  scene.innerHTML = `
    <rect width="100" height="177.8" fill="#0b0d10"/>
    <rect y="34" width="100" height="${RAIL - 33}" fill="#161a20"/>
    <g id="tunRibs">${Array.from({ length: 12 }, (_, i) => `<rect x="${i * RIB}" y="34" width="2.2" height="${RAIL - 33}" fill="#1f242c"/>`).join('')}</g>
    <g id="tunLamps">${Array.from({ length: 6 }, (_, i) => `<rect x="${i * LAMP}" y="37" width="9" height="1.4" rx=".7" fill="#ffe3b0"/>`).join('')}</g>
    <rect y="${RAIL - 1}" width="100" height="1.4" fill="#2b2f36"/><rect y="${RAIL + .4}" width="100" height="40" fill="#0e1013"/>
    <g id="tunTrain" transform="translate(${TRAIN_FROM} 0)">${trainMarkup(model.stripeColor)}</g>`;
  wall.replaceChildren(...ads.map((ad, i) => {
    const fig = document.createElement('figure'); fig.className = `ad ad${i % 2}`; fig.dataset.at = AD_FIRST_AT + AD_SPACING * i;
    const brand = document.createElement('span'); brand.className = 'brand'; brand.textContent = 'TransitStats';
    fig.append(...['kicker', 'big', 'foot'].map(k => { const d = document.createElement('div'); d.className = k; d.textContent = ad[k] || ''; return d; }), brand);
    return fig;
  }));
  const keys = tunnelKeys(ads.length);
  TUNNEL.path = smoothPath(keys); TUNNEL.length = keys[keys.length - 1][0];
}
// Where the wall is, t seconds after the dark starts opening out.
function placeTunnel(t) {
  const off = TUNNEL.path ? TUNNEL.path(t) : 0, u = document.querySelector('.phone').getBoundingClientRect().width / 100;
  document.getElementById('tunRibs')?.setAttribute('transform', `translate(${(-(off % RIB)).toFixed(2)} 0)`);
  document.getElementById('tunLamps')?.setAttribute('transform', `translate(${(-(off % LAMP)).toFixed(2)} 0)`);
  for (const fig of document.getElementById('tunnelAds').children) fig.style.transform = `translateX(${((+fig.dataset.at - off) * u).toFixed(1)}px)`;
}
export function beginTunnel() {
  const A = MONTHS_ANIM;
  if (!A.camEnd && A.camEnd !== 0) return 0;
  const cam0 = A.camNow, glide = Math.abs(A.camEnd - cam0) > 8 ? 1.3 : 0;
  A.tun = { t0: clock.now(), cam0, glide, go: glide + .35, dived: false };
  placeTunnel(0);
  return (A.tun.go + TUN_DIVE + TUNNEL.length) * 1000;
}
// The dark opens out from the portal until it fills the screen.
function diveInto(svg, camEnd) {
  const screen = story.screens[MONTHS], iris = screen.querySelector('.tunnelIris');
  const m = svg.getScreenCTM(), pt = svg.createSVGPoint();
  pt.x = PEAK_X + 189 - camEnd; pt.y = 215;
  const p = pt.matrixTransform(m), r = screen.getBoundingClientRect();
  const x = p.x - r.left, y = p.y - r.top;
  iris.style.setProperty('--tx', x + 'px'); iris.style.setProperty('--ty', y + 'px');
  iris.style.setProperty('--tr', Math.ceil(Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y))) + 'px');
  void iris.offsetWidth;   // the circle's centre is set before it starts growing, so it doesn't slide from the middle
  screen.classList.add('dive');
  // The edges around the story (the phone's status bar and toolbar) go dark with the tunnel, so the cut to
  // the station doesn't flash.
  story.phone.style.setProperty('--bg', story.screens[MONTHS + 1].dataset.bg); story.phone.style.removeProperty('--edgeBottom');
}
// The drive: starts once the dawn dots have landed, pauses under the busiest month's sign, then
// runs on through December. Tapping forward then pulls the train off the edge.
const MONTHS_ANIM = {};
// The winter raccoon's throw, in its own units: the shoulder, and where the snowman's face is.
const SHOULDER = [-4, -7], ARM = 6, THROW_AT = [-20.5, -24];
function throwParts(svg) {
  const g = svg.querySelector('.r-winter');
  return g?.querySelector('.rArm') && { arm: g.querySelector('.rArm'), ball: g.querySelector('.ball'), splat: g.querySelector('.splat'), hop: g.querySelector('.rHop') };
}
// s: seconds since the wind-up began. The arm draws back behind the head, whips forward and lets go
// part way through the swing; the ball flies in an arc, spinning, and bursts on the snowman's face,
// leaving a splat; the raccoon gives a little hop.
function throwSnowball(P, s) {
  const ease = x => x * x * (3 - 2 * x), clamp = x => Math.max(0, Math.min(1, x));
  const UP = -34, BACK = 40, FORWARD = -95, RELEASE = .52, FLY = .5;
  const angle = s < .45 ? UP + (BACK - UP) * ease(clamp(s / .45)) : BACK + (FORWARD - BACK) * ease(clamp((s - .45) / .18));
  P.arm.setAttribute('transform', `translate(${SHOULDER.join(' ')}) rotate(${(angle - UP).toFixed(1)})`);
  const handAt = a => { const r = Math.atan2(-5, -3.4) + (a - UP) * Math.PI / 180; return [SHOULDER[0] + Math.cos(r) * ARM, SHOULDER[1] + Math.sin(r) * ARM]; };
  const hand = handAt(angle);
  if (s < RELEASE) { P.ball.setAttribute('transform', `translate(${hand[0].toFixed(2)} ${hand[1].toFixed(2)})`); P.ball.setAttribute('opacity', 1); }
  else {
    const k = clamp((s - RELEASE) / FLY), from = handAt(BACK + (FORWARD - BACK) * ease(clamp((RELEASE - .45) / .18)));
    const x = from[0] + (THROW_AT[0] - from[0]) * k, y = from[1] + (THROW_AT[1] - from[1]) * k - 9 * 4 * k * (1 - k);
    P.ball.setAttribute('transform', `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${(k * 540).toFixed(0)})`);
    P.ball.setAttribute('opacity', k >= 1 ? 0 : 1);
  }
  const hit = s - RELEASE - FLY;
  P.splat.setAttribute('opacity', hit > 0 ? 1 : 0);
  P.splat.setAttribute('transform', `translate(${THROW_AT.join(' ')}) scale(${hit > 0 ? (.5 + .5 * ease(clamp(hit / .12))).toFixed(2) : .5})`);
  const hop = hit > .05 && hit < .55 ? Math.sin(((hit - .05) / .5) * Math.PI) * 3 : 0;
  P.hop.setAttribute('transform', `translate(0 ${(-hop).toFixed(2)})`);
}
export function runMonths(model) {
  const svg = document.getElementById('months'), A = MONTHS_ANIM, { start, x0, sp, trainX } = TRIP;
  A.t0 = clock.now(); A.month = -1; A.line = null; A.tun = null; A.plan = null;
  svg.classList.remove('waving');
  const train = svg.querySelector('#train'); train.style.transition = 'none';
  const far = svg.querySelector('#far'), mid = svg.querySelector('#mid'), near = svg.querySelector('#near'), signs = svg.querySelectorAll('.sign');
  const lines = seasonLines(model);
  const say = document.getElementById('seasonSay'); say.dataset.html = lines.seasonSay[0]; say.innerHTML = lines.seasonSay[0]; say.classList.remove('swap');
  setSeasonLook(0);
  svg.dataset.critter = SEASONS[Math.floor(Math.random() * 4)].name;
  A.throwParts = svg.dataset.critter === 'winter' ? throwParts(svg) : null;
  const { camAt, script, camEnd } = monthsPlan(model, lines);
  A.camEnd = camEnd; A.camNow = 0;
  const front = svg.querySelector('#mtnFront');
  const frame = () => {
    if (story.cur !== MONTHS) return;
    const now = clock.now();
    const t = (now - A.t0) / 1000;
    // Into the tunnel: the camera settles at December's mountain (at once if the train is already
    // there), then the train drives into the portal and the dark opens out from it.
    let cam = camAt(t), dx = 0;
    if (A.tun) {
      const u = (now - A.tun.t0) / 1000, k = Math.min(1, u / Math.max(.01, A.tun.glide));
      cam = A.tun.glide ? A.tun.cam0 + (A.camEnd - A.tun.cam0) * (k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2) : A.camEnd;
      const d = Math.max(0, Math.min(1, (u - A.tun.go) / TUN_DRIVE));
      dx = 260 * d * d;
      if (d > 0) { train.style.transition = 'none'; train.style.transform = `translate(${(54 + dx).toFixed(1)}px, 202px)`; }
      if (u >= A.tun.go + TUN_DIVE && !A.tun.dived) { A.tun.dived = true; diveInto(svg, A.camEnd); }
      if (A.tun.dived) placeTunnel(u - A.tun.go - TUN_DIVE);
    }
    A.camNow = cam;
    front.setAttribute('transform', `translate(${(PEAK_X - cam).toFixed(1)} 0)`);
    // The train drives in from the left edge and slows to its spot just as the scenery starts moving.
    const enter = Math.max(0, Math.min(1, (t - .4) / (start - .4)));
    if (A.tun) { /* the tunnel run places the train */ } else if (enter < 1) train.style.transform = `translate(${(54 - 170 * Math.pow(1 - enter, 2.2)).toFixed(1)}px, 202px)`;
    else if (train.style.transform) { train.style.transform = ''; train.style.transition = ''; }
    far.setAttribute('transform', `translate(${(-cam * .25).toFixed(1)} 0)`);
    mid.setAttribute('transform', `translate(${(-cam * .6).toFixed(1)} 0)`);
    near.setAttribute('transform', `translate(${(-cam).toFixed(1)} 0)`);
    // The month the train is passing sets the season's look; the script sets the copy.
    const m = Math.max(0, Math.min(11, Math.floor((cam + trainX - x0 + sp * .5) / sp)));
    if (A.throwParts) throwSnowball(A.throwParts, t - start - .9);
    if (A.month !== m) { A.month = m; setSeasonLook(seasonOfMonth(m)); signs.forEach((g, i) => g.classList.toggle('passed', i <= m)); }
    const line = (script.filter(([at]) => at <= t).pop() || script[0])[1];  // a frame can land a hair before the start
    if (A.line !== line) { A.line = line; setSeasonCopy(line); }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}