// Inside the tunnel, between the seasons screen and the station.
import { CLOSE, EXIT, RAIL, TRAIN_FROM, TRAIN_REST, camLeft, camTop, camera, clearStation, placeStation, trainMarkup } from './station.js';

// Inside the tunnel the camera rides with the train: the train sits where the station's train starts
// rolling in, and the tunnel wall (ribs, lamps, posters) streams past at one steady speed, slow enough to
// read the posters (Ryan, 2026-12-22: no slowing down at each one).
// The camera is right up by the train in there (Ryan, 2026-12-22), so the tunnel fills the whole screen: wall to
// the top, track to the bottom. It moves in as the dark closes around the train, and back out as the train comes
// out of the arch. Positions are in phone units (100 wide) as the station sees them; posters are given the size
// and height they have on screen up close.
const SPEED = 40 / CLOSE, AD_W = 72 / CLOSE, AD_TOP = 58, AD_FIRST_AT = 88, AD_SPACING = 90 / CLOSE, RIB = 7, LAMP = 14, TIE = 4;
const upClose = y => (y - camTop(CLOSE)) / CLOSE;   // from a height on the screen to a height in the tunnel
// The station is LEAVE away when the train's nose shows in the arch; from there it takes ARRIVE seconds to stop.
const LEAVE = 75, ARRIVE = 3.8;
const smooth = p => { p = Math.min(1, Math.max(0, p)); return p * p * (3 - 2 * p); };
const TUNNEL = { from: 0, leaveAt: 0 };
export function buildTunnel(model) {
  const scene = document.getElementById('tunnelScene'), wall = document.getElementById('tunnelAds'), ads = model.ads || [];
  const strip = (id, step, n, item) => `<g id="${id}">${Array.from({ length: n }, (_, i) => item(i * step)).join('')}</g>`;
  scene.innerHTML = `<g id="tunCam">
    <rect y="-2" width="100" height="${RAIL + 2}" fill="#1a1e25"/>
    ${strip('tunRibs', RIB, 17, x => `<rect x="${x}" y="-2" width="1.4" height="${RAIL + 2}" fill="#232932"/>`)}
    <path d="M0 ${upClose(43)}H100M0 ${upClose(46)}H100M0 ${upClose(114)}H100" stroke="#2d343f" stroke-width=".7"/>
    ${strip('tunLamps', LAMP, 9, x => `<rect x="${x}" y="${upClose(32)}" width="4.4" height=".8" rx=".4" fill="#ffe3b0"/>`)}
    <rect y="${RAIL - 1}" width="100" height="34" fill="#23272e"/>
    ${strip('tunTies', TIE, 27, x => `<rect x="${x}" y="${RAIL + .4}" width="2" height="2.2" rx=".3" fill="#3a3632"/>`)}
    <rect y="${RAIL - 1}" width="100" height="1.4" fill="#4a515c"/><rect y="${RAIL + 4.6}" width="100" height="30" fill="#1b1e24"/><rect y="${RAIL + 4.6}" width="100" height=".6" fill="#39404a"/>
    <g id="tunTrain" transform="translate(${TRAIN_FROM} 0)">${trainMarkup(model.stripeColor)}</g></g>`;
  wall.replaceChildren(...ads.map((ad, i) => {
    const fig = document.createElement('figure'); fig.className = `ad ad${i % 3}`; fig.dataset.at = AD_FIRST_AT + AD_SPACING * i;
    const brand = document.createElement('span'); brand.className = 'brand'; brand.textContent = 'TransitStats';
    fig.append(...['kicker', 'big', 'foot'].map(k => { const d = document.createElement('div'); d.className = k; d.textContent = ad[k] || ''; return d; }), brand);
    // A long time ("2 h 54 min") is set smaller so it stays on one line, and the route gets its own line
    // above the closing words, clear of the brand in the corner.
    const [big, foot] = [fig.querySelector('.big'), fig.querySelector('.foot')], cut = foot.textContent.lastIndexOf('. ', foot.textContent.length - 2);
    big.classList.toggle('long', big.textContent.length > 8);
    if (cut > 0) foot.textContent = `${foot.textContent.slice(0, cut + 1)}\n${foot.textContent.slice(cut + 2)}`;
    return fig;
  }));
  // The end wall follows right behind the last poster. With no posters, a short stretch of plain tunnel first.
  TUNNEL.from = (ads.length ? AD_FIRST_AT + AD_SPACING * (ads.length - 1) + AD_W + 3 : 95) - EXIT.left;
  TUNNEL.leaveAt = (TUNNEL.from - LEAVE) / SPEED;
}
// Where the wall is, t seconds after the dark starts opening out.
export function placeTunnel(t) {
  // How far off the station is: steady at first, then from tunnel speed to a stop in one smooth move.
  const k = Math.min(1, Math.max(0, (t - TUNNEL.leaveAt) / ARRIVE));
  const x = k > 0 ? LEAVE * (1 - k) * (1 - k) * (1 + 2 * k) - SPEED * ARRIVE * k * (1 - k) * (1 - k) : TUNNEL.from - SPEED * Math.max(0, t);
  const off = TUNNEL.from - x, z = 1 + (CLOSE - 1) * smooth((t + .35) / 1.5) * (1 - smooth(k / .85));
  const train = TRAIN_FROM + (TRAIN_REST - TRAIN_FROM) * smooth(k);   // it rolls forward a little as it stops
  document.getElementById('tunTrain')?.setAttribute('transform', `translate(${train.toFixed(2)} 0)`);
  document.getElementById('tunCam')?.setAttribute('transform', camera(z));
  if (t <= 0) clearStation(); else placeStation(x, train, z);
  const u = document.querySelector('.phone').getBoundingClientRect().width / 100;
  for (const [id, step] of [['tunRibs', RIB], ['tunLamps', LAMP], ['tunTies', TIE]]) document.getElementById(id)?.setAttribute('transform', `translate(${(-(off % step)).toFixed(2)} 0)`);
  for (const fig of document.getElementById('tunnelAds').children) fig.style.transform = `translate(${((camLeft(z) + (+fig.dataset.at - off) * z) * u).toFixed(1)}px, ${((camTop(z) + upClose(AD_TOP) * z - AD_TOP) * u).toFixed(1)}px) scale(${(z / CLOSE).toFixed(4)})`;
}
/** How long the ride through the tunnel takes, in seconds, up to standing still in the station. */
export const tunnelLength = () => TUNNEL.leaveAt + ARRIVE;
