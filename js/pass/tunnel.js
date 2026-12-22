// Inside the tunnel, between the seasons screen and the station.
import { RAIL, TRAIN_FROM, trainMarkup } from './station.js';

// Inside the tunnel the camera rides with the train: the train sits where the station's train starts
// rolling in, and the tunnel wall (ribs, lamps, posters) streams past. It slows by each poster so it can
// be read, then picks up speed again before the station. Wall positions are in phone units (100 wide).
// READ: seconds each poster stays nearly still in the middle, long enough to read all of it.
const READ = 2.6;
const AD_W = 72, AD_LEFT = 14, AD_FIRST_AT = 150, AD_SPACING = 170, RIB = 11, LAMP = 25;
const tunnelKeys = n => {
  const keys = [[0, 0]];
  for (let i = 0; i < n; i++) {
    const centred = AD_FIRST_AT + AD_SPACING * i - AD_LEFT;
    keys.push([keys.length === 1 ? 1.1 : keys[keys.length - 1][0] + 1.05, centred - 5], [(keys.length === 1 ? 1.1 : keys[keys.length - 1][0] + 1.05) + READ, centred + 5]);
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
    // A long time ("2 h 54 min") is set smaller so it stays on one line, and the route gets its own line
    // above the closing words, clear of the brand in the corner.
    const [big, foot] = [fig.querySelector('.big'), fig.querySelector('.foot')], cut = foot.textContent.lastIndexOf('. ', foot.textContent.length - 2);
    big.classList.toggle('long', big.textContent.length > 8);
    if (cut > 0) foot.textContent = `${foot.textContent.slice(0, cut + 1)}\n${foot.textContent.slice(cut + 2)}`;
    return fig;
  }));
  const keys = tunnelKeys(ads.length);
  TUNNEL.path = smoothPath(keys); TUNNEL.length = keys[keys.length - 1][0];
}
// Where the wall is, t seconds after the dark starts opening out.
export function placeTunnel(t) {
  const off = TUNNEL.path ? TUNNEL.path(t) : 0, u = document.querySelector('.phone').getBoundingClientRect().width / 100;
  document.getElementById('tunRibs')?.setAttribute('transform', `translate(${(-(off % RIB)).toFixed(2)} 0)`);
  document.getElementById('tunLamps')?.setAttribute('transform', `translate(${(-(off % LAMP)).toFixed(2)} 0)`);
  for (const fig of document.getElementById('tunnelAds').children) fig.style.transform = `translateX(${((+fig.dataset.at - off) * u).toFixed(1)}px)`;
}
/** How long the ride through the tunnel takes, in seconds. */
export const tunnelLength = () => TUNNEL.length;
