// Inside the tunnel, between the seasons screen and the station.
import { RAIL, TRAIN_FROM, TRAIN_REST, clearStation, placeStation, trainMarkup } from './station.js';

// Inside the tunnel the camera rides with the train: the train sits where the station's train starts
// rolling in, and the tunnel wall (ribs, lamps, posters) streams past at one steady speed, slow enough to
// read the posters (Ryan, 2026-12-22: no slowing down at each one). Positions are in phone units (100 wide).
const SPEED = 40, AD_W = 72, AD_FIRST_AT = 105, AD_SPACING = 90, RIB = 11, LAMP = 25;
// Once the last poster is out of sight the train brakes, and the station slides in from the right and stops with it.
const BRAKE = 2.5, BRAKE_RUN = SPEED * BRAKE / 2;   // seconds, and how far it rolls in that time
const TUNNEL = { brakeAt: 0 };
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
  // With no posters, a short stretch of plain tunnel first.
  TUNNEL.brakeAt = (ads.length ? AD_FIRST_AT + AD_SPACING * (ads.length - 1) + AD_W : 155) / SPEED;
}
// Where the wall is, t seconds after the dark starts opening out.
export function placeTunnel(t) {
  const braking = Math.min(BRAKE, Math.max(0, t - TUNNEL.brakeAt)), k = braking / BRAKE;
  const off = Math.min(Math.max(0, t), TUNNEL.brakeAt) * SPEED + SPEED * braking * (1 - k / 2);
  const train = TRAIN_FROM + (TRAIN_REST - TRAIN_FROM) * k * k * (3 - 2 * k);   // it rolls forward a little as it stops
  document.getElementById('tunTrain')?.setAttribute('transform', `translate(${train.toFixed(2)} 0)`);
  if (t <= 0) clearStation(); else placeStation(TUNNEL.brakeAt * SPEED + BRAKE_RUN - off, train);
  const u = document.querySelector('.phone').getBoundingClientRect().width / 100;
  document.getElementById('tunRibs')?.setAttribute('transform', `translate(${(-(off % RIB)).toFixed(2)} 0)`);
  document.getElementById('tunLamps')?.setAttribute('transform', `translate(${(-(off % LAMP)).toFixed(2)} 0)`);
  for (const fig of document.getElementById('tunnelAds').children) fig.style.transform = `translateX(${((+fig.dataset.at - off) * u).toFixed(1)}px)`;
}
/** How long the ride through the tunnel takes, in seconds, up to standing still in the station. */
export const tunnelLength = () => TUNNEL.brakeAt + BRAKE;
