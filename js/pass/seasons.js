// The seasons screen: a train drives through the year while the scenery changes with the months.
import { ctx as story, MONTHS } from './ctx.js';
import { rand } from './dots.js';
import * as clock from './clock.js';
import { critterMarkup, critterSeasons, nextScene, throwParts, throwSnowball } from './critters.js';
import { placeTunnel, tunnelLength } from './tunnel.js';

// Seasons: a train drives through the year. The scenery scrolls past (far hills slowest,
// trees, then the track and a station sign for each month), the season changes the sky,
// ground and trees, and the copy follows the month the train is passing.
export const SEASONS = [
  { name:'winter', bg:'#6d87a3', ground:'#e6ecf2', hills:'#a9b9ca', leaf:'rgba(224,138,52,0)', trunk:'#3d4a5a', cabin:'#ffd27a', glow:1 },
  { name:'spring', bg:'#6e9479', ground:'#9fc08f', hills:'#86a986', leaf:'#8cc07a', trunk:'#4a4034', cabin:'#a39470', glow:.35 },
  { name:'summer', bg:'#b0944e', ground:'#e8d29c', hills:'#74914c', leaf:'#4f8a3c', trunk:'#4a4034', cabin:'#2b3440', glow:0 },
  { name:'fall',   bg:'#ad6c4c', ground:'#c49a64', hills:'#9c7a52', leaf:'#e08a34', trunk:'#4a3a2c', cabin:'#c9a35a', glow:.5 },
];
// Where winter is rain, not snow (Ryan, 2026-12-22): a grey sky over wet grass, puddles, and no snowmen.
const RAINY_CITIES = ['Vancouver', 'San Francisco', 'Seattle'], RAINY_WINTER = { ...SEASONS[0], bg:'#66767f', ground:'#84a07c', hills:'#7b9389' };
export const rainyWinter = model => RAINY_CITIES.includes(model?.skylineCity);
let rainy = false;
// The lines about snow and cold, as they read where winter is rain.
const RAINY_WORDS = [['in the cold of January', 'in the rain of January'], ['bundled up through January', 'under an umbrella through January'], ['as the snow melted', 'as the rain let up'],
  ['the cold came back', 'the rain came back'], ['back to the cold', 'back to the rain']];
// The mountains on the horizon in cities that have them (Ryan, 2026-12-23), so far off they barely move all year:
// Mount Rainier alone for Seattle, the North Shore range for Vancouver. [slopes, shaded sides, snow, bare rock]; $y is the foot.
const PEAKS = {
  Seattle: ['M96 $y L128 176 L150 152 L168 128 Q174 119 182 117 L192 115.500 L201 118 Q208 121 213 130 L231 153 L254 175 L296 $y Z',
    'M192 115.500 L201 118 Q208 121 213 130 L231 153 L254 175 L296 $y H214 L205 170 L210 146 Z',
    'M150 152 L168 128 Q174 119 182 117 L192 115.500 L201 118 Q208 121 213 130 L231 153 L243 164.500 L236 163 L232 159 L229 167 L224 163 L221 176 L216 161 L212 165 L209 155 L205 171 L201 184 L197 166 L193 172 L189 157 L184 163 L181 181 L176 168 L173 172 L169 158 L163 165 L160 160 L154 171 L152 163 L143 159.600 Z',
    'M180 125 L173 139 L176 138 L170 150 L181 137 Z M193 124 L189 138 L193 137 L190 149 L198 135 Z M207 127 L206 140 L210 139 L212 151 L215 138 Z'],
  Vancouver: ['M-10 $y L14 170 L30 156 L44 165 L66 140 L76 148 L88 134 L104 157 L122 164 L142 142 L153 149 L168 128 L180 143 L190 138 L212 163 L232 151 L248 160 L268 139 L282 150 L298 145 L322 168 L350 $y Z',
    'M88 134 L104 157 L122 164 L112 $y H92 L96 165 Z M168 128 L180 143 L190 138 L212 163 L222 $y H176 L181 164 Z M268 139 L282 150 L298 145 L322 168 L350 $y H284 L278 166 Z M30 156 L44 165 L50 $y H34 Z',
    'M66 140 L76 148 L88 134 L98 148.500 L92 146 L88 154 L82 147 L75 157 L70 149 L58 154 L57 150.200 Z M142 142 L153 149 L168 128 L180 143 L190 138 L200 149.500 L192 148 L187 156 L180 149 L172 160 L166 146 L157 157 L150 150 L138 152 L134 151.200 Z M268 139 L282 150 L298 145 L308 154.500 L299 153 L291 160 L282 154 L273 159 L268 149 L258 153 L258.500 149 Z M30 156 L38 161 L31 163 L25 160.400 Z M232 151 L240 155.500 L233 158 L224 155.500 Z'],
};
function peaksMarkup(model, track) {
  const range = PEAKS[model.skylineCity];
  if (!range) return '';
  const [slopes, shade, snow, rock] = range.map(d => d.replaceAll('$y', track));
  // They fade into haze toward the foot, where the hills and the summer water are.
  return `<g id="peaks"><g mask="url(#haze)"><path d="${slopes}" class="slope"/><path d="${shade}" class="shade"/><path d="${snow}" class="peakSnow"/>${rock ? `<path d="${rock}" class="shade"/>` : ''}</g></g>`;
}
// San Francisco's summer (Ryan, 2026-12-23): the Golden Gate Bridge across the water, its feet lost in fog that never
// stops rolling in. The bridge drifts as slowly as the mountains do; the fog moves on its own.
function bridgeMarkup(model) {
  if (model.skylineCity !== 'San Francisco') return '';
  const L = 118, R = 238, top = 116, deck = 184;
  const cable = x => x < L ? top + 2 + (deck - top - 4) * Math.pow((L - x) / 110, .8) : x > R ? top + 2 + (deck - top - 4) * Math.pow((x - R) / 110, .8) : deck - 5 - (deck - top - 7) * Math.pow((x - 178) / 60, 2);
  const xs = Array.from({ length: 69 }, (_, i) => 8 + i * 5);
  const tower = x => `<path d="M${x - 5} 204V${top + 26}h.8V${top + 10}h.7V${top}h2.300V204ZM${x + 5} 204V${top + 26}h-.8V${top + 10}h-.7V${top}h-2.300V204Z"/>${[3, 16, 30, 46].map(d => `<rect x="${x - 3}" y="${top + d}" width="6" height="3.200"/>`).join('')}`;
  return `<g id="bridge"><path d="${xs.filter(x => Math.abs(x - L) > 6 && Math.abs(x - R) > 6).map(x => `M${x} ${cable(x).toFixed(1)}V${deck}`).join('')}" class="hanger"/>
    <path d="M${xs.concat(L, R).sort((a, b) => a - b).map(x => `${x} ${cable(x).toFixed(1)}`).join('L')}" class="cable"/><rect x="-20" y="${deck}" width="400" height="3.600"/>${tower(L)}${tower(R)}</g>`;
}
// Banks of fog, each a row of soft humps that repeats every 120 so it can roll forever without a seam.
function fogMarkup(model) {
  if (model.skylineCity !== 'San Francisco') return '';
  const bank = (y, k, foot) => `M-10 ${foot}V${y}${Array.from({ length: 4 }, () => [[34, 9], [22, 6], [40, 11], [24, 5]].map(([w, h]) => `q${w / 2} ${-h * 2 * k} ${w} 0`).join('')).join('')}V${foot}Z`;
  return `<g id="fog"><path d="${bank(184, 1, 212)}" class="back"/><path d="${bank(196, .8, 216)}" class="front"/></g>`;
}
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
  const S = i === 0 && rainy ? RAINY_WINTER : SEASONS[i], svg = document.getElementById('months');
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
// opening's far side on. So the train passes over the portal's near side, crosses the dark opening in full
// view and goes behind the far stone edge. Nothing dark is drawn over the train: a fade there read as a
// smudge, and a hard edge looked like the train was driving into a black line.
// Coordinates are the screen's at the December camera; PEAK_X puts them in the track's own distances.
const PEAK_X = TRIP.x0 + TRIP.sp * 11 - TRIP.trainX + 48;
const ARCH = 'M176 233V199a13 13 0 0 1 26 0V233Z';   // tall enough that the whole train fits under the arch
function mountainDefs(track) {
  const pine = (x, y, k) => `<g transform="translate(${x} ${y}) scale(${k})"><path d="M0 0L-7 0L0 -17L7 0Z" fill="#5d7389"/><path d="M0 -8L-5.5 -8L0 -22L5.5 -8Z" fill="#5d7389"/><path d="M0 -22L-3.2 -15L0 -16L3.2 -15Z" fill="#f1f5f9"/></g>`;
  // The mountain sits with its left foot just short of the portal, so the train meets the portal, not the slope.
  return `<g id="mtnShape"><g transform="translate(40 0)">
      <path d="M110 233L128 206L137 194L146 177L153 169L160 153L167 146L176 128L183 121L190 110L197 118L203 129L212 137L219 151L228 157L236 171L249 181L258 196L275 209L300 233Z" fill="#9db1c6"/>
      <path d="M190 110L197 118L203 129L212 137L219 151L228 157L236 171L249 181L258 196L275 209L300 233H214L208 212L215 197L203 179L208 162L196 145L199 130Z" fill="#7f95ac"/>
      <path d="M160 153L168 170L163 185L173 203L169 233H146L152 206L146 191L153 169ZM186 158L193 176L187 196L195 215L191 233H183L185 214L178 197L184 178Z" fill="#8ba1b8"/>
      <path d="M228 157L231 172L225 188L238 207L236 233H252L255 212L246 196L249 181L236 171Z" fill="#6f869e"/>
      <path d="M190 110L183 121L176 128L167 146L160 153L156 162L161 160L164 166L168 156L172 160L175 173L179 159L183 155L187 170L190 161L196 166L200 178L203 160L208 155L212 164L215 153L222 158L219 151L212 137L203 129L197 118Z" fill="#f4f7fa"/>
      <path d="M190 110L197 118L203 129L212 137L219 151L222 158L215 153L212 164L208 155L203 160L200 178L196 166L197 152L195 144L199 130Z" fill="#cfdbe6"/>
      <path d="M182 128L178 139L181 137L177 149L186 136ZM191 131L188 143L192 153L194 141ZM205 139L204 148L210 151Z" fill="#93a8be"/>
      ${pine(128, 206, .9)}${pine(141, 186, .8)}${pine(156, 163, .9)}${pine(225, 157, .7)}${pine(246, 181, .9)}</g>
      <path d="M170 233V199A19 19 0 0 1 208 199V233H202V199A13 13 0 0 0 176 199V233Z" fill="#7f95ab"/><path d="${ARCH}" fill="#0b0d10"/>
      <path d="M171.5 197.5A17.5 17.5 0 0 1 206.5 197.5" fill="none" stroke="#f1f5f9" stroke-width="3" stroke-linecap="round"/></g>
    <clipPath id="mtnClip"><path d="M202 165H400V233H202Z"/></clipPath>`;
}
export function drawMonths(model) {
  const svg = document.getElementById('months'), { W, H, track, x0, sp } = TRIP, R = rand(11);
  rainy = rainyWinter(model);
  svg.dataset.city = model.skylineCity || '';
  story.screens[MONTHS].dataset.bg = (rainy ? RAINY_WINTER : SEASONS[0]).bg;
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
  const puddle = (x, y, k) => `<g class="puddle" transform="translate(${x} ${track + y}) scale(${k})"><ellipse rx="17" ry="3.4" fill="#a9c3cf"/><ellipse cx="-3" cy="-.6" rx="11" ry="1.7" fill="#c6dae2"/>${[[-7, 0], [6, .7]].map(([cx, d]) => `<ellipse class="plop" cx="${cx}" rx="4" ry="1.1" style="animation-delay:${d}s"/>`).join('')}</g>`;
  const snowmen = rainy ? [[178, 24, .8], [205, 48, 1.1], [300, 30, 1], [352, 50, 1.2], [440, 26, .9], [505, 46, 1.1], [x0 + sp * 10.7, 30, .9], [x0 + sp * 11 + 20, 48, 1.2], [x0 + sp * 11 + 78, 32, 1]].map(p => puddle(...p)).join('') : snowman(205) + snowman(x0 + sp * 11 + 50, .9, 1, true) + snowman(x0 + sp * 11 + 76, .62, -1, true);
  // Pumpkins along the track in October only (Halloween); they appear with the season.
  // Each sits at its own depth and tilt, sometimes in a pair, so the row doesn't look laid out with a ruler.
  const pumpkin = (x, k) => `<g class="pumpkin" transform="translate(${x.toFixed(1)} ${(track + 11 + R() * 18).toFixed(1)}) rotate(${((R() - .5) * 26).toFixed(1)}) scale(${k.toFixed(2)})">
      <ellipse rx="7.5" ry="5.6" class="pk"/><ellipse rx="3.4" ry="5.6" class="pk2"/><path d="M0 -5.2q.6 -2.6 2.4 -3.4" class="stem"/></g>`;
  let pumpkins = ''; for (let x = x0 + sp * 8.6; x < x0 + sp * 9.9; x += 18 + R() * 40) { pumpkins += pumpkin(x, .65 + R() * .65); if (R() < .3) pumpkins += pumpkin(x + 9 + R() * 4, .5 + R() * .25); }
  // Spring flowers in the grass, in loose clumps: tulips, daffodils and daisies. They have their own random
  // numbers, so nothing else along the track moves.
  const F = rand(23), BLOOMS = [
    c => `<path d="M-1.9 -9.6q-.4 4 1.9 4t1.9 -4l-1.1 1.2l-.8 -1.6l-.8 1.6z" fill="${c}"/>`,
    c => `<circle cy="-8" r="2.3" fill="${c}"/><circle cy="-8" r="1" fill="#f0a030"/>`,
  ];
  const flower = (x, y, k) => { const tulip = F() < .55, c = (tulip ? ['#e5464f', '#f4a3c4', '#f7c948', '#b57bd0'] : ['#ffffff', '#ffe06b'])[Math.floor(F() * (tulip ? 4 : 2))];
    return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${k.toFixed(2)})"><path d="M0 0V-6.5M0 -1q-2.4 -.6 -2.8 -3.4M0 -1q2.4 -.6 2.8 -3.4" fill="none" stroke="#4f8a45" stroke-width=".9" stroke-linecap="round"/>${BLOOMS[tulip ? 0 : 1](c)}</g>`; };
  const bed = [];
  for (let x = x0 + sp * 1.62; x < x0 + sp * 4.4; x += 13 + F() * 24) {
    const y = track + 15 + F() * 34;
    for (let i = 0, n = 2 + Math.floor(F() * 3); i < n; i++) bed.push([x + (i - n / 2) * 5.5 + F() * 3, y + F() * 6, .8 + F() * .45]);
  }
  const flowers = `<g class="flowers">${bed.sort((a, b) => a[1] - b[1]).map(f => flower(...f)).join('')}</g>`;
  const critter = critterMarkup(model.mascot, TRIP, { rainy });
  // Beach umbrellas along the summer stretch of track, nearer and farther from it. A nearer one is a little bigger and drawn on top.
  const beach = [];
  let row = F();
  for (let x = x0 + sp * 4.6; x < x0 + sp * 7.5; x += 34 + R() * 30) {
    if (critter && Math.abs(x - (x0 + sp * 6.2)) < 34) continue;   // keep clear of the summer critter
    const c = ['#e05a4f', '#f2b33d', '#3f8fc4'][Math.floor(R() * 3)];
    row = (row + .3 + F() * .4) % 1;   // never the same distance twice in a row
    beach.push([row, `<g class="umbrella" transform="translate(${x.toFixed(1)} ${(track + 28 + row * 25).toFixed(1)}) scale(${(.85 + row * .35).toFixed(2)})"><path d="M0 0V-20" class="pole"/><path d="M-12 -18a12 8 0 0 1 24 0z" fill="${c}"/><path d="M-4 -18a4 8 0 0 1 8 0z" fill="#fff" opacity=".85"/><ellipse cx="7" cy="1" rx="8" ry="2.2" class="towel" fill="${c}"/></g>`]);
  }
  const umbrellas = beach.sort((a, b) => a[0] - b[0]).map(u => u[1]).join('');
  // Ties: all there from the start (the middle ones used to fade in late, which looked odd).
  let ties = ''; for (let x = 4; x < end; x += 14) ties += `<rect class="tie" x="${x}" y="${track - 1}" width="6" height="7" rx="1.5"/>`;
  svg.innerHTML = `
    <defs>${mountainDefs(track)}<linearGradient id="fogFade" x1="0" x2="0" y1="0" y2="1"><stop offset=".45" stop-color="#f4f3ee"/><stop offset="1" stop-color="#f4f3ee" stop-opacity="0"/></linearGradient><linearGradient id="hazeFade" x1="0" x2="0" y1="0" y2="1"><stop offset=".4" stop-color="#fff"/><stop offset=".74" stop-color="#000"/></linearGradient><mask id="haze" maskUnits="userSpaceOnUse" x="-20" y="90" width="400" height="150"><rect x="-20" y="90" width="400" height="150" fill="url(#hazeFade)"/></mask><linearGradient id="beamFade" x1="0" x2="1"><stop offset="0" stop-color="#fff4c8"/><stop offset="1" stop-color="#fff4c8" stop-opacity="0"/></linearGradient><filter id="lampGlow" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="1.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
    ${peaksMarkup(model, track)}<g id="far"><path d="${hills}" class="hills"/></g>
    <rect x="0" y="${track}" width="${W}" height="${H - track}" class="ground"/>
    ${bridgeMarkup(model)}<g id="lake"><rect x="0" y="${track - 34}" width="${W}" height="34" class="water"/>
      ${[0, 1, 2, 3].map(k => `<path d="M${60 + k * 48} ${track - 22 + (k % 2) * 9}h14" class="ripple"/>`).join('')}
      ${model.mascot === 'Bean' ? `<g transform="translate(192 ${track - 33})"><ellipse cx="0" cy="1.2" rx="6.4" ry=".9" fill="#2f6a8f" opacity=".5"/><path d="M-6 0.4q0 -5.6 6 -5.6t6 5.6q0 1.2 -2.4 1.2q-3.6 -2 -7.2 0q-2.4 0 -2.4 -1.2z" fill="#c6ced6"/><path d="M-3.8 -2.6q2.6 -1.8 5.4 -.8" fill="none" stroke="#fff" stroke-width=".9" stroke-linecap="round" opacity=".8"/></g>` : ''}
      <g class="boat"><path d="M0 0h18l-3 4h-12z" class="hull"/><path d="M9 -1v-15l8 14z" class="sail"/><path d="M8 -1v-11l-6 10z" class="sail2"/></g></g>
    ${fogMarkup(model)}<g id="gulls">${[[0, 128, 22, .62, 0], [1, 146, 27, .7, -9], [2, 118, 31, .56, -17]].map(([i, y, dur, flap, delay]) =>
      `<g class="gull" style="--y:${y}px;animation-duration:${dur}s;animation-delay:${delay}s"><g class="wings" style="animation-duration:${flap}s"><path d="M-5 0q2.5 -3.4 5 0q2.5 -3.4 5 0"/></g></g>`).join('')}</g>
    <g id="mid">${trees}</g>
    <g id="near"><g transform="translate(${PEAK_X} 0)"><use href="#mtnShape"/></g>${signs}${ties}${flowers}${snowmen}${pumpkins}${critter}${umbrellas}</g>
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
    <g id="mtnFront"><use href="#mtnShape" clip-path="url(#mtnClip)"/></g>`;
  const fall = document.getElementById('snowfall');
  fall.classList.toggle('rain', rainy);
  fall.innerHTML = Array.from({ length: rainy ? 90 : 70 }, () => {
    if (rainy) return `<i style="left:${(R() * 125).toFixed(1)}%;height:calc(var(--u) * ${(4 + R() * 4).toFixed(1)});animation-duration:${(.75 + R() * .5).toFixed(2)}s;animation-delay:-${(R() * 2).toFixed(2)}s"></i>`;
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
  const local = line => rainyWinter(model) ? RAINY_WORDS.reduce((text, [from, to]) => text.replace(from, to), line) : line;
  return {
    seasonSay: model.seasonSay.map((line, i) => local(ok(model.seasonSays?.[i]) ? pick(model.seasonSays[i]) : line)),
    decSay: local(ok(model.decSays) ? pick(model.decSays) : model.decSay),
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
export function beginTunnel() {
  const A = MONTHS_ANIM;
  if (!A.camEnd && A.camEnd !== 0) return 0;
  const cam0 = A.camNow, glide = Math.abs(A.camEnd - cam0) > 8 ? 1.3 : 0;
  A.tun = { t0: clock.now(), cam0, glide, go: glide + .35, dived: false };
  placeTunnel(0);
  return (A.tun.go + TUN_DIVE + tunnelLength()) * 1000;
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
export function runMonths(model) {
  const svg = document.getElementById('months'), A = MONTHS_ANIM, { start, x0, sp, trainX } = TRIP;
  A.t0 = clock.now(); A.month = -1; A.line = null; A.tun = null; A.plan = null;
  svg.classList.remove('waving');
  const train = svg.querySelector('#train'); train.style.transition = 'none';
  const peaks = svg.querySelector('#peaks, #bridge'), far = svg.querySelector('#far'), mid = svg.querySelector('#mid'), near = svg.querySelector('#near'), signs = svg.querySelectorAll('.sign');
  const lines = seasonLines(model);
  const say = document.getElementById('seasonSay'); say.dataset.html = lines.seasonSay[0]; say.innerHTML = lines.seasonSay[0]; say.classList.remove('swap');
  setSeasonLook(0);
  const seasons = critterSeasons(svg);
  svg.dataset.critter = nextScene(model.mascot, seasons);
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
    peaks?.setAttribute('transform', `translate(${(-cam * .03).toFixed(2)} 0)`);
    far.setAttribute('transform', `translate(${(-cam * .25).toFixed(1)} 0)`);
    mid.setAttribute('transform', `translate(${(-cam * .6).toFixed(1)} 0)`);
    near.setAttribute('transform', `translate(${(-cam).toFixed(1)} 0)`);
    // The month the train is passing sets the season's look; the script sets the copy.
    const m = Math.max(0, Math.min(11, Math.floor((cam + trainX - x0 + sp * .5) / sp)));
    // Wound up just before the scenery moves: with an early busiest month the drive is quick, and a later throw landed off screen.
    if (A.throwParts) throwSnowball(A.throwParts, t - start + .3);
    if (A.month !== m) { A.month = m; setSeasonLook(seasonOfMonth(m)); signs.forEach((g, i) => g.classList.toggle('passed', i <= m)); }
    const line = (script.filter(([at]) => at <= t).pop() || script[0])[1];  // a frame can land a hair before the start
    if (A.line !== line) { A.line = line; setSeasonCopy(line); }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}