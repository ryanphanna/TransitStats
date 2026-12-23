// A city's animal on the seasons screen: it hides somewhere different each time the story plays.

// The winter raccoon's throw, in its own units: the shoulder, and where the snowman's face is.
const SHOULDER = [-4, -7], ARM = 6, THROW_AT = [-20.5, -24];

/** The rider's city animal, drawn once for each season it's around ('' when their city has none). The second argument is the track's layout (TRIP). */
export function critterMarkup(mascot, { track, x0, sp }, { rainy = false } = {}) {
  // The Toronto rider's raccoon hides somewhere different each time the story plays: behind a snowbank
  // in winter, a bush in spring, raiding a picnic in summer or behind a pumpkin in fall. All four
  // are drawn; runMonths picks which one shows, and it fades in with its season.
  const head = (dx = 0, dy = 0) => `<g transform="translate(${dx} ${dy})"><path d="M-9.5 -3.5l1.2 -4.6l3.4 2.2z M-2.6 -5.9l3.4 -2.2l1.2 4.6z" fill="#6b7078"/>
      <ellipse cx="-4" cy="-1.2" rx="6.2" ry="4.6" fill="#8b9098"/><path d="M-9.6 -2.6q5.6 -2.4 11.2 0v1.8q-5.6 1 -11.2 0z" fill="#3a3e45"/>
      <circle cx="-6.4" cy="-1.8" r=".8" fill="#fff"/><circle cx="-1.6" cy="-1.8" r=".8" fill="#fff"/><ellipse cx="-4" cy=".6" rx="1.1" ry=".8" fill="#2b2f36"/></g>`;
  const hideout = (season, month, dy, cover, peek = true) => `<g class="critter r-${season}" transform="translate(${(x0 + sp * month).toFixed(1)} ${track + dy})">${peek ? head() : ''}${cover}</g>`;
  // A summer swimmer, out in the water behind the track: what's under the waterline (y = 0) is hidden.
  const swimmer = (body, r = 17) => hideout('summer', 6.45, -13, `<clipPath id="swimClip"><rect x="-60" y="-70" width="120" height="70"/></clipPath><ellipse cx="0" cy=".4" rx="${r}" ry="2.200" fill="#2f6a8f" opacity=".35"/><g clip-path="url(#swimClip)"><g class="swim">${body}</g></g>
      <path d="M${-r - 3} .6q3 -1.600 6 0t6 0M${r - 9} .8q3 -1.600 6 0t6 0M-4 2.600h9" stroke="#d6ecf6" stroke-width=".9" fill="none" stroke-linecap="round"/>`, false);
  const raccoon = () => [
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
  const bodegaCat = () => [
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
  // Vancouver's crow, a different scene each season: off with the snowman's carrot, up in the cherry
  // blossoms, stealing fries at the beach, or waiting out the fall rain under an umbrella.
  const K = '#23262e', KS = '#3d4352', B = '#4a4f5c';
  const crow = (extra = '') => `<path d="M4.4 -5.2L12.4 -2.6L11.4 -.9L3.6 -2.6z" fill="${K}"/><path d="M-1.6 -1.6V1.4M1.4 -1.6V1.4M-3 1.4h2.6M0 1.4h2.6" stroke="${B}" stroke-width=".9" stroke-linecap="round"/>
      <ellipse cx="0" cy="-5" rx="6.2" ry="4.3" transform="rotate(14 0 -5)" fill="${K}"/><path d="M-2.4 -7q6.4 -.6 10.2 4.4q-7 1.4 -10.2 -4.4z" fill="${KS}"/>
      <circle cx="-5.2" cy="-9.4" r="3.5" fill="${K}"/><path d="M-8.2 -10.6L-13 -8.9L-8 -7.7z" fill="${B}"/><circle cx="-6.2" cy="-10" r=".85" fill="#fff"/><circle cx="-6.4" cy="-10" r=".4" fill="#111"/>${extra}`;
  const petal = (x, y, r = 1.5) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#f7bcd3"/>`;
  const vancouverCrow = () => [
    // Splashing in a puddle where winter is rain; otherwise beside January's snowman, who has no nose while it's there (pass.css).
    rainy ? `<g class="critter r-winter" transform="translate(238 ${track + 45})"><ellipse cx="0" cy="2" rx="17" ry="3.6" fill="#a9c3cf"/><ellipse cx="-3" cy="1.4" rx="11" ry="1.8" fill="#c6dae2"/>${crow()}${[[-11, 0], [-7, .8], [8, .4], [12, 1.2]].map(([x, d]) => `<ellipse class="leafup" cx="${x}" cy="-1" rx=".9" ry="1.5" fill="#e2eff6" style="animation-delay:${d}s"/>`).join('')}</g>` : `<g class="critter r-winter carrotThief" transform="translate(238 ${track + 49})">${crow('<path d="M-10.6 -10.8l-.6 3.4l-7.2 -.5z" fill="#ee8a3c"/><path d="M-10.6 -9.8l2 -1.6M-10.7 -8.8l2.2 .3" stroke="#6faa5c" stroke-width=".7" stroke-linecap="round"/>')}</g>`,
    hideout('spring', 3.4, 50, `<path d="M9 0V-15M9 -8L-9 -17M9 -13L17 -22M9 -15L4 -26" stroke="#5b4038" stroke-width="2" stroke-linecap="round" fill="none"/>
      ${[[4, -28, 5.6], [12, -27, 5.8], [18, -22, 5], [9, -21, 4.6], [-10, -18, 3]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#f4a3c4"/>`).join('')}${petal(2, -30)}${petal(8, -26)}${petal(14, -29)}${petal(18, -23)}${petal(11, -21)}${petal(-10, -19, 1.1)}
      <g transform="translate(-2 -15.4) scale(.8)">${crow()}</g>${[[-4, 0], [6, 1.1], [15, .5]].map(([x, d]) => `<ellipse class="leafup" cx="${x}" cy="-6" rx="1.3" ry=".8" fill="#f7bcd3" style="animation-delay:${d}s"/>`).join('')}`, false),
    hideout('summer', 6.2, 46, `<path d="M-23 -7.5l1.4 8h7.2l1.4 -8z" fill="#e05a4f"/><path d="M-21.6 -7.5l-.6 -4.6M-19.6 -7.5v-5.6M-17.6 -7.5l.3 -4.8M-15.4 -7.5l.8 -5" stroke="#f2c14e" stroke-width="1.4" stroke-linecap="round"/>
      ${crow('<path d="M-12.2 -11.8l-1 5.6" stroke="#f2c14e" stroke-width="1.4" stroke-linecap="round"/>')}`, false),
    hideout('fall', 10.1, 50, `<path d="M5 1V-24" stroke="#5b4a3a" stroke-width="1.2" stroke-linecap="round"/><path d="M-13 -20a18 11 0 0 1 36 0q-3 -2.4 -6 0q-3 -2.4 -6 0q-3 -2.4 -6 0q-3 -2.4 -6 0q-3 -2.4 -6 0q-3 -2.4 -6 0z" fill="#3f6fa8"/><path d="M-1 -20q0 -8 6 -11q6 3 6 11q-3 -2.4 -6 0q-3 -2.4 -6 0z" fill="#5a8cc4"/>
      <ellipse cx="-2" cy="2.2" rx="11" ry="1.6" fill="#8fb2cc" opacity=".6"/>${crow()}
      ${[[-17, -8], [-20, -20], [27, -12], [24, -2], [-14, -30], [29, -26]].map(([x, y]) => `<path d="M${x} ${y}l-1 4" stroke="#cfe2f0" stroke-width=".9" stroke-linecap="round"/>`).join('')}`, false),
  ].join('');
  // San Francisco's sea lion: balancing a snowball, napping on the pier among the poppies, balancing a
  // beach ball, or beside a sourdough bowl of chowder in the fog.
  const F = '#7a5238', FD = '#5d3c28', FL = '#98704f';
  const lion = (extra = '') => `<path d="M9 -2.4q5 -.6 7.4 -3.6q.8 2.4 -.8 4q2 .4 2.4 2.2q-4.6 .8 -9.4 -.4z" fill="${FD}"/>
      <path d="M-4.6 -19q-3.2 2.6 -2.2 8.4q.6 4.8 -.6 8.6q-.4 1.8 1.6 1.9h12.6q5.4 -.3 5 -3q-.7 -4 -6.4 -6.4q-4.6 -2.2 -4.8 -6.6q-.2 -3.8 -2.4 -4.4z" fill="${F}"/>
      <path d="M-5.6 -11q.4 5.4 -.4 9.4q3.6 -.4 4 -4.4q.2 -3.4 -3.6 -5z" fill="${FL}"/>
      <path d="M-1.4 -7.6q3.6 2.8 1.4 7.8l-5.6 .1q-.6 -1.4 1.6 -2q1.8 -2 2.6 -5.9z" fill="${FD}"/>
      <path d="M-.4 -19.6q-.4 -3.6 -4 -3.4q-1.8 .1 -3 -1l-2.6 -1.4q-1.4 -.2 -1.5 1.2l.8 2.6q1.8 4.8 6 5.2q3.6 0 4.3 -3.2z" fill="${F}"/>
      <ellipse cx="-10.6" cy="-24.4" rx="1.1" ry=".9" fill="#2b2018"/><circle cx="-5.6" cy="-20.9" r=".85" fill="#1c1510"/><circle cx="-5.9" cy="-21.2" r=".28" fill="#fff"/><path d="M-1.8 -20.4q1.6 .4 1.4 2" stroke="${FD}" stroke-width=".9" fill="none" stroke-linecap="round"/>
      <path d="M-9 -21.4l-2.6 .9M-8.6 -20.6l-2 1.6" stroke="#e8d9c4" stroke-width=".35" stroke-linecap="round"/>${extra}`;
  const nap = `<path d="M12 -2.6q5 -1.6 7 -4.4q1 2.6 -.8 4.2q1.8 .8 1.8 2.4q-4.4 .4 -8.6 -.6z" fill="${FD}"/><path d="M-13.6 -.2q-3.4 -.4 -3.2 -3q.4 -2.8 3.8 -3.4q3 -.2 4.4 .4q5 -3.8 11.6 -2.8q7.6 1.4 10.4 6.6q.6 2 -1.6 2.2z" fill="${F}"/>
      <path d="M-4 -3.6q3.8 1.6 3 3.9l-6 0q.2 -2.2 3 -3.9z" fill="${FD}"/><path d="M-13.4 -3.6q.8 .8 1.7 .1" stroke="#1c1510" stroke-width=".55" fill="none" stroke-linecap="round"/><ellipse cx="-16.6" cy="-2.9" rx=".9" ry=".7" fill="#2b2018"/>`;
  const seaLion = () => [
    `<g class="critter r-winter" transform="translate(248 ${track + 49})">${lion(rainy ? '<circle cx="-11.6" cy="-29.4" r="4.6" fill="#d94b4b"/><path d="M-16 -30.4q4.4 2.2 8.8 0" stroke="#fff" stroke-width="1.2" fill="none"/><path d="M-13.8 -32.2q.8 -.9 2 -1" stroke="#f3a6a0" stroke-width=".7" fill="none" stroke-linecap="round"/>' : '<circle cx="-11.6" cy="-29.2" r="4.2" fill="#fbfcfe" stroke="#cdd7e2" stroke-width=".5"/><path d="M-13.6 -30.6q.9 -1.6 2.6 -1.6" stroke="#dfe7ef" stroke-width=".7" fill="none" stroke-linecap="round"/>')}</g>`,
    hideout('spring', 3.4, 46, `<path d="M-15 -2V6M0 -2V6M15 -2V6" stroke="#5a4030" stroke-width="2.6"/><rect x="-22" y="-4" width="44" height="3.6" rx=".6" fill="#8a6444"/><path d="M-11 -4v3.6M0 -4v3.6M11 -4v3.6" stroke="#6d4d34" stroke-width=".6"/>
      <g transform="translate(0 -3.8)">${nap}<text class="zzz" x="-15" y="-9" font-size="4.4" font-weight="800" fill="#fff">z</text></g>
      ${[[-26, 5], [-21, 7], [23, 6], [27, 4]].map(([x, y]) => `<path d="M${x} ${y}v-5" stroke="#5c8a4c" stroke-width=".8"/><path d="M${x - 2.2} ${y - 7.4}q2.2 1.6 4.4 0q.2 3.4 -2.2 3.6q-2.4 -.2 -2.2 -3.6z" fill="#f28c28"/>`).join('')}`, false),
    swimmer(`<g transform="translate(0 6)">${lion('<circle cx="-11.8" cy="-30.6" r="5.6" fill="#fff"/><path d="M-11.8 -36.2a5.6 5.6 0 0 0 -4.9 8.3q3.6 -2 4.9 -8.3z" fill="#e05a4f"/><path d="M-11.8 -36.2q4.6 1 5.5 5.1q-.1 2.2 -1.2 3.8q-3.6 -2.6 -4.3 -8.9z" fill="#3f8fc4"/><path d="M-14.4 -25.6q2.6 -1.6 4.8 .1q-2.2 .9 -4.8 -.1z" fill="#f2b33d"/>')}</g>`),
    hideout('fall', 10.1, 50, `${lion()}<path d="M-29 -5.6q6.4 -2.6 12.8 0l-.8 4q-5.6 2.8 -11.2 0z" fill="#c98f4e"/><ellipse cx="-22.6" cy="-5.8" rx="6.4" ry="2.1" fill="#a86f38"/><ellipse cx="-22.6" cy="-5.8" rx="5" ry="1.4" fill="#f6ecd6"/><circle cx="-24" cy="-6" r=".5" fill="#e8a33c"/><circle cx="-21.4" cy="-5.5" r=".5" fill="#7fbb69"/>
      <path d="M-24.4 -8.6q-1.4 -1.6 0 -3.2q1.4 -1.6 0 -3.2M-20.8 -8.6q-1.4 -1.6 0 -3.2q1.4 -1.6 0 -3.2" stroke="#fff" stroke-width=".8" fill="none" stroke-linecap="round" opacity=".75"/>
      <g fill="#fff" opacity=".28"><rect x="-34" y="-1.5" width="40" height="3.4" rx="1.7"/><rect x="-8" y="1.6" width="36" height="3" rx="1.5"/><rect x="4" y="-6" width="26" height="2.8" rx="1.4"/></g>`, false),
  ].join('');
  // Montreal's groundhog, from Mount Royal: eating the tulips, at a picnic with a bag of bagels, or filling up
  // on apples in September. No winter scene and nothing after October: it hibernates (Ryan, 2026-12-22: an
  // animal is never shown when it wouldn't really be seen).
  const G = '#a07a50', GD = '#74553a', GL = '#cfae82';
  const hog = (extra = '') => `<path d="M5 -2.6q6 .2 7.6 -3.4q2 3.4 -1 5.4q-3 1.4 -6.8 .4z" fill="${GD}"/>
      <path d="M-5.6 -.2q-2.4 -6.6 .4 -11.6q2 -3.4 5.2 -3.2q4.4 .4 6 6.4q1.4 5 -.4 8.4z" fill="${G}"/><ellipse cx="-1.6" cy="-5.6" rx="3.5" ry="5" fill="${GL}"/>
      <ellipse cx="-3.4" cy="-.1" rx="2.8" ry="1.2" fill="${GD}"/><ellipse cx="3" cy="-.1" rx="2.8" ry="1.2" fill="${GD}"/>
      <circle cx="-3" cy="-20.6" r="1.4" fill="${GD}"/><circle cx="2.6" cy="-20" r="1.6" fill="${GD}"/><ellipse cx="-1" cy="-16.8" rx="5" ry="4.4" fill="${G}"/><ellipse cx="-4.4" cy="-15.6" rx="2.8" ry="2.2" fill="${GL}"/>
      <ellipse cx="-6.4" cy="-16.6" rx=".95" ry=".75" fill="#2b2018"/><path d="M-5.9 -14.6h1.5v1.7h-1.5z" fill="#fff"/><circle cx="-2.6" cy="-17.8" r=".8" fill="#1c1510"/><circle cx="-2.9" cy="-18.1" r=".27" fill="#fff"/>
      <path d="M2.2 -10.6q-2.4 2.6 -6.2 2.2M-4.4 -10.8q-.6 1.6 -1.6 2.2" stroke="${GD}" stroke-width="1.9" stroke-linecap="round" fill="none"/>${extra}`;
  const leaf = (x, y, c, r = 0) => `<path d="M0 -2.6l.8 1.4l1.6 -.5l-.6 1.6l1 .9l-2 .5l-.8 1.3l-.8 -1.3l-2 -.5l1 -.9l-.6 -1.6l1.6 .5z" fill="${c}" transform="translate(${x} ${y}) rotate(${r})"/>`;
  const groundhog = () => [
    hideout('spring', 3.4, 48, `${hog('<path d="M-5.6 -9l-2.6 -3.6" stroke="#5c8a4c" stroke-width=".9" stroke-linecap="round"/>')}<path d="M-11 -15.8q1.8 1.4 3.4 -.6q1.2 3 -.6 4.2q-2.6 .2 -2.8 -3.6z" fill="#e5464f"/>
      ${[[-20, 2, '#f2b33d'], [-14, 4, '#e5464f'], [13, 4, '#f4a3c4'], [18, 1.6, '#e5464f'], [23, 4, '#f2b33d']].map(([x, y, c]) => `<path d="M${x} ${y}v-7M${x} ${y - 1}q-2.4 -1 -2.6 -4" stroke="#4f8a45" stroke-width="1" fill="none" stroke-linecap="round"/><path d="M${x - 2.2} ${y - 10.8}l1.2 1.4l1 -1.8l1 1.8l1.2 -1.4q.6 4.6 -2.2 4.8q-2.8 -.2 -2.2 -4.8z" fill="${c}"/>`).join('')}`, false),
    hideout('summer', 6.2, 46, `<ellipse cx="-4" cy="2.4" rx="21" ry="4" fill="#4f8fbf"/><path d="M-19 0.6l4 4.6M-10 -.8l3.6 7M0 -1.2l3 7.4M10 -.2l2.4 5" stroke="#fff" stroke-width="1.5" opacity=".7"/>${hog()}
      <circle cx="-7.4" cy="-9.6" r="2.6" fill="none" stroke="#d29a55" stroke-width="2"/><path d="M-9.2 -11.2l.4 .3M-7.2 -12.3v.5M-5.4 -11.2l-.3 .3M-9.6 -8.8l.5 -.1" stroke="#fff3d6" stroke-width=".5" stroke-linecap="round"/>
      <path d="M-22 1.4l.8 -5.4h6.8l.8 5.4z" fill="#b98248"/><path d="M-21 -4q3.2 -3 6.4 0" stroke="#8a5a32" stroke-width="1" fill="none"/><circle cx="-19.6" cy="-4.4" r="1.5" fill="none" stroke="#d29a55" stroke-width="1.3"/><circle cx="-16.2" cy="-4.4" r="1.5" fill="none" stroke="#d29a55" stroke-width="1.3"/>`, false),
    hideout('fall', 8.2, 48, `${hog('<circle cx="-7" cy="-9.4" r="2.7" fill="#c9342c"/><path d="M-7 -12q.2 -1.4 1.2 -1.8" stroke="#5b4038" stroke-width=".7" fill="none" stroke-linecap="round"/><path d="M-9.6 -10q1.6 .4 1.4 2" stroke="#f6ecd6" stroke-width="1" fill="none"/>')}
      ${[[-15, 1, '#d9422b', 20], [-10, 3, '#e8a33c', -30], [9, 2, '#d9422b', 50], [15, 0.4, '#e27a2c', 10], [20, 3, '#d9422b', -20], [-20, 3.4, '#e27a2c', 70], [2, 4, '#e8a33c', 0]].map(a => leaf(...a)).join('')}
      <circle cx="12" cy="-1" r="2.5" fill="#c9342c"/><circle cx="16" cy="-.8" r="2.4" fill="#d9542c"/><circle cx="14" cy="-4.4" r="2.4" fill="#c9342c"/>`, false),
  ].join('');
  // Chicago's coyote, out all year: howling in the snow, with its pups in May (when they first leave the den),
  // off with a hot dog at the beach, or eyeing a deep-dish pizza.
  const Y = '#a8916f', YD = '#6f5c46', YL = '#e6d8bf', YR = '#b9764a';
  const yHead = `<path d="M-1.6 -3l-.6 -6.4l4 4z" fill="${YR}"/><path d="M1.4 -3.2l2.6 -6l1.8 6.6z" fill="${YR}"/><path d="M-1.2 -4.2l-.2 -3l1.8 2z M2.6 -4l1.5 -3.2l.7 3.4z" fill="${YL}"/>
      <path d="M-3.8 -2.4q2.4 -2.6 6 -1.8q4 1 3.8 4.2q-.4 3.6 -4.2 3.8q-2.6 .2 -4.4 -.8l-4.9 -.3q-1.6 -.3 -1.4 -1.5q.2 -1 1.4 -1.2z" fill="${Y}"/>
      <path d="M-2.4 3q-2.4 .2 -5 -.3q-1.4 -.2 -1.6 -1.2q3.4 .6 6 -.4q2 1.6 4.8 1.2q-1.4 1.8 -4.2 .7z" fill="${YL}"/><ellipse cx="-8.8" cy=".4" rx="1" ry=".85" fill="#2b2018"/>
      <circle cx="-2.2" cy="-1.2" r=".8" fill="#1c1510"/><circle cx="-2.5" cy="-1.5" r=".27" fill="#fff"/>`;
  const yote = (extra = '', head = yHead) => `<path d="M6 -2.6q6 1 9.6 -2.6q1.6 -1.4 2.6 -.4q.4 3.4 -3.4 5.2q-4.6 1.8 -9 .4z" fill="${YD}"/><path d="M15.6 -5.2q1.6 -1.4 2.6 -.4q.2 1.6 -.7 3q-1.4 -.8 -1.9 -2.6z" fill="#2f2823"/>
      <path d="M-4.6 -14q3 -2.6 6 0q5.4 4.6 6.6 9.6q.8 4 -1.8 4.4h-8.6z" fill="${Y}"/><path d="M.6 -14.4q5.8 4.6 7.2 9.4q-4.4 -2.6 -7.2 -9.4z" fill="${YD}"/>
      <path d="M-5 -14q-1.6 4 -.4 7.4q1.6 .8 3 -.6q1 -4 .6 -7z" fill="${YL}"/><path d="M-3.6 -8v7.6M-.8 -8v7.6" stroke="${YR}" stroke-width="1.9" stroke-linecap="round"/>
      <path d="M1 -.1q-.6 -5 3.4 -5.4q3.4 .4 3 5.4z" fill="${Y}"/><ellipse cx="2" cy="-.2" rx="2.6" ry="1" fill="${YR}"/><ellipse cx="-4.2" cy="-.1" rx="1.6" ry=".9" fill="${YR}"/>
      <g transform="translate(-2.4 -16.6)">${head}</g>${extra}`;
  const pup = (x, y, s = .5) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M4 -3q5 -.4 6 -4q2 4 -1.4 6z" fill="${YD}"/><ellipse cx="1" cy="-4.6" rx="5.6" ry="4.8" fill="${YD}"/><ellipse cx="-1.6" cy="-3.6" rx="2.6" ry="3.4" fill="${YL}"/><g transform="translate(-1.6 -11) scale(1.05)">${yHead}</g></g>`;
  const fallen = (x, y, c, r = 0) => `<ellipse cx="${x}" cy="${y}" rx="2.4" ry="1.2" fill="${c}" transform="rotate(${r} ${x} ${y})"/>`;
  const coyote = () => [
    `<g class="critter r-winter" transform="translate(250 ${track + 49})">${`${yote('', `<g transform="rotate(48)">${yHead}</g>`)}<path d="M-16 .6q5 -2.4 10 -.6q6 1.4 12 -.2q6 -1.4 11 .8q1 3 -3 3.2h-27q-4 -.2 -3 -3.2z" fill="#f8fbfd"/>
      <path d="M-14.6 -27.6q-1.8 -1.6 -1.4 -4M-17.6 -26q-2.8 -2.4 -2.2 -6.2" stroke="#fff" stroke-width=".9" fill="none" stroke-linecap="round" opacity=".8"/>`}</g>`,
    hideout('spring', 4.2, 47, `${yote()}${pup(-17, 3)}${pup(-8, 5, .46)}${[[-26, 4], [14, 4], [21, 3]].map(([x, y]) => `<path d="M${x} ${y}v-4" stroke="#4f8a45" stroke-width=".8"/><circle cx="${x}" cy="${y - 4.6}" r="1.5" fill="#f2d14e"/>`).join('')}`, false),
    hideout('summer', 6.2, 49, yote(`<g transform="translate(-10.4 -12.2) rotate(-8)"><rect x="-6" y="-1" width="12" height="3.6" rx="1.8" fill="#e3b06a"/><rect x="-7" y="-2" width="14" height="2.6" rx="1.3" fill="#b8432f"/><path d="M-5 -1.4l1.6 .9l1.6 -.9l1.6 .9l1.6 -.9l1.6 .9l1.6 -.9" stroke="#f2c62e" stroke-width=".7" fill="none"/><circle cx="-3" cy="-1.9" r=".6" fill="#5fa04a"/><circle cx="2.6" cy="-1.9" r=".6" fill="#5fa04a"/></g>`), false),
    hideout('fall', 10.1, 47, `${[[-24, 3, '#d9622b', 20], [12, 3, '#e8a33c', -20], [19, 1, '#c94b2b', 30], [24, 4, '#d9622b', 0], [-9, 4.4, '#e8a33c', 10], [4, 4, '#c94b2b', -10]].map(a => fallen(...a)).join('')}${yote()}
      <path d="M-28 -2v2.6a10 3.6 0 0 0 20 0v-2.6z" fill="#3a3a40"/><ellipse cx="-18" cy="-2" rx="10" ry="3.8" fill="#dba662"/><ellipse cx="-18" cy="-2" rx="8.4" ry="2.9" fill="#c9402c"/><path d="M-18 -2L-12.6 1.2A10 3.8 0 0 0 -8.2 -1.2z" fill="#3a3a40"/>
      ${[[-23, -2.4], [-19.6, -3.8], [-14.6, -3.4], [-20.4, -.6], [-17, -2.8]].map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="1.3" ry=".7" fill="#f6dc8a"/>`).join('')}<path d="M-22 -3.4l1.4 .4M-16.6 -.4l1 -.6" stroke="#5fa04a" stroke-width=".8" stroke-linecap="round"/>
      <path d="M-20 -7q-1.2 -1.4 0 -2.8M-16.4 -7q-1.2 -1.4 0 -2.8" stroke="#fff" stroke-width=".8" fill="none" stroke-linecap="round" opacity=".75"/>`, false),
  ].join('');
  // Ottawa's beaver: at the tulip festival, paddling the Rideau Canal in summer, or hauling a branch home before the
  // freeze. No winter scene: it stays in its lodge under the ice.
  const V = '#7d5233', VD = '#55361f', VL = '#ab7c50';
  const beaver = (extra = '', tail = true) => `${tail ? `<g transform="rotate(-8 13 -1.6)"><ellipse cx="13.4" cy="-1.6" rx="8" ry="2.9" fill="${VD}"/><path d="M8 -3l4 2.8M12 -4l4 4.4M16.4 -4l3 3.2M8 -.2l4 -3.4M12 .8l5 -4.8M16.6 .6l3.4 -3" stroke="#7a5638" stroke-width=".5"/></g>` : ''}
      <path d="M-6 0q-2.6 -7 .6 -11.6q2.6 -3.2 6 -2.8q5 .6 6.8 6.6q1.2 4.8 -.6 7.8z" fill="${V}"/><ellipse cx="-1.8" cy="-5.2" rx="3.7" ry="4.7" fill="${VL}"/>
      <ellipse cx="-3.8" cy="-.1" rx="3" ry="1.2" fill="${VD}"/><ellipse cx="3" cy="-.1" rx="3" ry="1.2" fill="${VD}"/>
      <circle cx="-3" cy="-20" r="1.3" fill="${VD}"/><circle cx="3" cy="-19.6" r="1.5" fill="${VD}"/><ellipse cx="-.6" cy="-15.8" rx="5.6" ry="4.6" fill="${V}"/><ellipse cx="-4.4" cy="-14.4" rx="3" ry="2.5" fill="${VL}"/>
      <ellipse cx="-6.6" cy="-15.7" rx="1.25" ry=".95" fill="#2b2018"/><path d="M-6 -12.6h1.9v2.4h-1.9z" fill="#fff8e6"/><path d="M-5.05 -12.6v2.4" stroke="#d9c9a4" stroke-width=".3"/><circle cx="-2.4" cy="-17" r=".85" fill="#1c1510"/><circle cx="-2.7" cy="-17.3" r=".28" fill="#fff"/>${extra}`;
  const tulip = (x, y, c) => `<path d="M${x} ${y}v-7M${x} ${y - 1}q-2.4 -1 -2.6 -4" stroke="#4f8a45" stroke-width="1" fill="none" stroke-linecap="round"/><path d="M${x - 2.2} ${y - 10.8}l1.2 1.4l1 -1.8l1 1.8l1.2 -1.4q.5 4.6 -2.2 4.8q-2.7 -.2 -2.2 -4.8z" fill="${c}"/>`;
  const maple = (x, y, c, r = 0) => leaf(x, y, c, r);
  const ottawaBeaver = () => [
    hideout('spring', 3.4, 48, `${[[-24, 0, '#f4a3c4'], [-19, 1, '#e5464f'], [21, 0, '#f2b33d'], [27, 1.4, '#e5464f']].map(a => tulip(...a)).join('')}${beaver('<path d="M-6.6 -7.6l-3 -1.2" stroke="#55361f" stroke-width="1.9" stroke-linecap="round"/><path d="M-10 -7v-5" stroke="#4f8a45" stroke-width="1" stroke-linecap="round"/><path d="M-12.2 -15.8l1.2 1.4l1 -1.8l1 1.8l1.2 -1.4q.5 4.6 -2.2 4.8q-2.7 -.2 -2.2 -4.8z" fill="#e5464f"/>')}
      ${[[-22, 5, '#f2b33d'], [-15, 5.4, '#f4a3c4'], [14, 5.4, '#e5464f'], [23, 5.4, '#f4a3c4']].map(a => tulip(...a)).join('')}`, false),
    swimmer(`<g transform="translate(0 -1)"><g transform="translate(2 -1)">${beaver('', false)}<path d="M-6.4 -8.6L-12.4 -4.8" stroke="#55361f" stroke-width="1.9" stroke-linecap="round"/><path d="M-8.6 -15.4L-16.8 4.6" stroke="#d9b070" stroke-width="1.1" stroke-linecap="round"/><path d="M-15.4 1l-1.8 -.7q-2.4 4.4 -2 6.6q2.2 -.8 3.8 -5.9z" fill="#d9b070"/></g>
      <path d="M-20 -5.4q1.4 3 5 3.2h30q3.6 -.2 5 -3.2q2.8 6.6 -3 9.6h-34q-5.800 -3 -3 -9.6z" fill="#c9402c"/><path d="M-18.6 -2.400q2 1.600 4.600 1.600h28q2.600 0 4.600 -1.600" stroke="#f6ecd6" stroke-width=".8" fill="none"/></g>`, 21),
    hideout('fall', 9.9, 48, `${[[-19, 3, '#d9422b', 20], [11, 4, '#e8a33c', -20], [25, 2.400, '#d9422b', 40], [-26, 4.600, '#e27a2c', 0]].map(a => maple(...a)).join('')}${beaver('<path d="M-22 -7.6L8 -11.4" stroke="#6d4d34" stroke-width="1.900" stroke-linecap="round"/><path d="M-15 -8.600l-3.600 -4.400M-19 -8l-3 3.400" stroke="#6d4d34" stroke-width="1" stroke-linecap="round"/><path d="M-6.800 -6l-2.200 -2.800M1 -7.400l.6 -2.600" stroke="#55361f" stroke-width="1.900" stroke-linecap="round"/>')}
      ${maple(-18.6, -14, '#d9422b', 10)}${maple(-23, -4, '#e27a2c', -30)}${maple(-23.4, -9, '#e8a33c', 30)}`, false),
  ].join('');
  // Seattle's river otter, around all year: out in the rain in a yellow hat, with a fish among the spring
  // flowers, floating on its back in the Sound, or with a coffee in the fall leaves.
  const O = '#6d4c38', OD = '#4a3224', OL = '#cfb294';
  const otterHead = `<circle cx="2.6" cy="-20.600" r="1.150" fill="${OD}"/><circle cx="-3.400" cy="-21" r="1" fill="${OD}"/><ellipse cx="-.8" cy="-17.800" rx="4.900" ry="4" fill="${O}"/><ellipse cx="-3.900" cy="-16.400" rx="2.900" ry="2.100" fill="${OL}"/><ellipse cx="-6.200" cy="-17.500" rx="1.100" ry=".8" fill="#231813"/>
      <circle cx="-2.200" cy="-19" r=".8" fill="#1c1510"/><circle cx="-2.500" cy="-19.300" r=".27" fill="#fff"/><path d="M-5.400 -15.200q1 .8 2 .1" stroke="${OD}" stroke-width=".45" fill="none" stroke-linecap="round"/><path d="M-3 -16l3.400 -.2M-3 -15.400l3.200 .7" stroke="#f3e6d3" stroke-width=".3" stroke-linecap="round"/>`;
  const otter = (extra = '') => `<path d="M3 -3.200q6 1 10.600 -.6q3.800 -1.400 6.400 .2q-2 3.800 -8.600 4q-6 .2 -8.800 -.6z" fill="${OD}"/><path d="M-4.400 0q-2 -8 .2 -14.400q3.400 -2.800 6.400 0q4.200 7 3.200 14.400z" fill="${O}"/><path d="M-4.200 -14q-1.400 6.600 -.2 12.600q2.600 1.200 4.200 -1q1 -6.400 -.6 -11.600z" fill="${OL}"/>
      <ellipse cx="-3.400" cy="-.1" rx="2.700" ry="1.050" fill="${OD}"/><ellipse cx="2.800" cy="-.1" rx="2.700" ry="1.050" fill="${OD}"/>${otterHead}${extra}`;
  const seattleOtter = () => [
    `<g class="critter r-winter" transform="translate(246 ${track + 49})"><ellipse cx="0" cy="1.600" rx="16" ry="3.200" fill="#a9c3cf"/>${otter('<path d="M-8.200 -20.200q3 -1.600 6.600 -1.700q4.600 0 8 3.200q-3 .9 -5.400 .3q-4 -.9 -9.200 -1.800z" fill="#e0a92a"/><path d="M-4.600 -21.400q.4 -4.200 4.200 -4.100q3.800 .3 4.200 5q-4.200 -1.700 -8.400 -.9z" fill="#f2c53d"/><path d="M-4 -9.600l-3 2.200M1.600 -10l-2.600 3" stroke="#4a3224" stroke-width="1.800" stroke-linecap="round"/>')}
      ${[[-13, 0], [-9, .7], [10, .4], [14, 1.100]].map(([x, d]) => `<ellipse class="leafup" cx="${x}" cy="0" rx=".8" ry="1.400" fill="#e2eff6" style="animation-delay:${d}s"/>`).join('')}</g>`,
    hideout('spring', 3.4, 48, `${otter('<path d="M-4 -10.400l-4 -.2M1.400 -10l-6.400 1.800" stroke="#4a3224" stroke-width="1.800" stroke-linecap="round"/><path d="M-16.400 -10.600q4 -3.800 9 -.6l2.800 -2v5l-2.800 -1.600q-5 3.200 -9 -.8z" fill="#ef8f73"/><path d="M-13.400 -12.200q1.200 1.800 0 3.400" stroke="#c9674f" stroke-width=".5" fill="none"/><circle cx="-14.600" cy="-11" r=".5" fill="#1c1510"/>')}
      ${[[-20, 3], [15, 4], [22, 2]].map(([x, y]) => `<path d="M${x} ${y}v-5" stroke="#4f8a45" stroke-width=".9"/><circle cx="${x}" cy="${y - 6}" r="2" fill="#fff"/><circle cx="${x}" cy="${y - 6}" r=".8" fill="#f0a030"/>`).join('')}`, false),
    swimmer(`<path d="M14 0q6 -2.600 9.600 -1.400q.6 2.400 -2.600 3.400q-4 .8 -8 .4z" fill="${OD}"/><path d="M-15 1.400q0 -5.400 6 -5.400h16q8 .4 9 5.600q-15 4.600 -31 -.2z" fill="${O}"/><path d="M-10 -2.800q8 -2.400 18 0q3 1 3 2.400q-10 2.600 -21 0z" fill="${OL}"/>
      <ellipse cx="-14.600" cy="-1.600" rx="4.200" ry="4.400" fill="${O}"/><circle cx="-18" cy="-4.400" r="1" fill="${OD}"/><ellipse cx="-13.400" cy="-3.400" rx="2.200" ry="2.600" fill="${OL}"/><ellipse cx="-12.600" cy="-5.400" rx=".9" ry=".8" fill="#231813"/><path d="M-17.600 -3.200l2.600 -2.800" stroke="#20242c" stroke-width="2.200" stroke-linecap="round"/>
      <path d="M-3 -2.200q-1.600 -3.600 1 -4.600M4 -2.200q.8 -3.400 -1.600 -4.600" stroke="${OD}" stroke-width="1.700" fill="none" stroke-linecap="round"/><path d="M-2.800 -6.800q3 -4.200 6 0q-3 2 -6 0z" fill="#f0e3d0" stroke="#b99f84" stroke-width=".4"/><path d="M15 -1.600l1.600 -3.800M12.600 -2l.4 -3.800" stroke="${OD}" stroke-width="1.900" stroke-linecap="round"/>`, 20),
    hideout('fall', 10.1, 48, `${[[-22, 3, '#d9622b', 20], [12, 4, '#e8a33c', -20], [20, 2, '#c94b2b', 30], [25, 4.400, '#d9622b', 0]].map(a => fallen(...a)).join('')}${otter('<path d="M-4 -10.400l-4.400 1.400M1.400 -9.800l-7 2.400" stroke="#4a3224" stroke-width="1.800" stroke-linecap="round"/><path d="M-12.800 -12.600h5.200l-.8 7.200h-3.600z" fill="#fbfaf6"/><path d="M-12.500 -10.400h4.600l-.3 2.800h-4z" fill="#2f7d5b"/><path d="M-13.200 -13.800h6v1.400h-6z" fill="#3a3a40"/>')}
      <path d="M-11.400 -16q-1.300 -1.500 0 -3M-9 -16q-1.300 -1.500 0 -3" stroke="#fff" stroke-width=".8" fill="none" stroke-linecap="round" opacity=".8"/>`, false),
  ].join('');
  // Denver's prairie dog, at its burrow all year: bundled up in the snow, calling out beside a pup in spring,
  // with a slice of watermelon in summer, or nose to nose with a friend in the golden aspen leaves.
  const P = '#cf9f66', PD = '#9a6d3e', PL = '#f0d7ad';
  const prairieDog = (extra = '') => `<path d="M4 -2.4q5.4 .6 8.6 -3.4" stroke="${P}" stroke-width="2.8" fill="none" stroke-linecap="round"/><path d="M11 -4.2l1.8 -1.8" stroke="#3a2a1e" stroke-width="2.8" stroke-linecap="round"/>
      <path d="M-5 0q-2 -7.6 1 -13q3.4 -2.8 6.6 0q4.4 6 3 13z" fill="${P}"/><path d="M-4.4 -12q-2 6 -.4 11q3 1.2 4.6 -.8q1 -5.800 -.8 -10.400z" fill="${PL}"/>
      <ellipse cx="-3" cy="-.1" rx="2.700" ry="1" fill="${PD}"/><ellipse cx="3" cy="-.1" rx="2.700" ry="1" fill="${PD}"/>
      <ellipse cx="2.800" cy="-19.600" rx="1.100" ry="1.300" fill="${PD}"/><ellipse cx="-.8" cy="-16.800" rx="5" ry="4.300" fill="${P}"/><ellipse cx="-3.800" cy="-15.400" rx="2.700" ry="2.200" fill="${PL}"/>
      <ellipse cx="-6" cy="-16.400" rx=".9" ry=".7" fill="#231813"/><circle cx="-2.200" cy="-18" r=".9" fill="#1c1510"/><circle cx="-2.500" cy="-18.300" r=".3" fill="#fff"/>${extra}`;
  const dogArms = `<path d="M-3.600 -10.400l-3 1.600M1.800 -10l-5.600 2.400" stroke="${PD}" stroke-width="1.700" stroke-linecap="round"/>`;
  const burrow = (c, top) => `<path d="M-17 4q4 -7 11 -7h12q7 0 11 7q-17 4 -34 0z" fill="${c}"/><ellipse cx="0" cy="-1.600" rx="8" ry="2" fill="${top}"/>`;
  const denverPrairieDog = () => [
    `<g class="critter r-winter" transform="translate(246 ${track + 48})">${burrow('#f8fbfd', '#6d4d34')}<g transform="translate(0 -1.400)">${prairieDog(`<path d="M-4.600 -13.600q4 2.400 8 .2l.4 2.400q-4.400 2 -8.600 -.2z" fill="#d94b4b"/><path d="M2 -11.600l2.400 5.400l2.200 -.8l-2 -5.600z" fill="#c23c3c"/><path d="M-4.800 -19.200q.6 -4.600 4.600 -4.600q3.800 .4 4 4.800q-4.200 -1.600 -8.600 -.2z" fill="#3f8fc4"/><path d="M-5.400 -18.600q4.600 -2.200 9.800 .2l-.2 -1.900q-4.800 -1.900 -9.400 0z" fill="#fff"/><circle cx="-.2" cy="-24.400" r="1.500" fill="#fff"/>${dogArms}`)}</g>
      <path d="M-17 4q5 -3.400 10 -2.600q7 1.800 14 0q5 -.8 10 2.600q-17 3.600 -34 0z" fill="#f8fbfd"/></g>`,
    hideout('spring', 3.4, 48, `${burrow('#a9794a', '#5e4027')}<g transform="translate(-2 -1.400)">${prairieDog(`<path d="M-3.400 -10.600l-2.600 -4.600M2.400 -10.600l3.800 -4.200" stroke="${PD}" stroke-width="1.700" stroke-linecap="round"/><ellipse cx="-4.900" cy="-14.200" rx=".9" ry="1.100" fill="#6b2f2a"/>`)}</g><g transform="translate(13 2.600) scale(.55)">${prairieDog(dogArms)}</g>
      <path d="M-11 -20l-2.600 -1.600M-11.400 -17.400l-3.200 -.2M-11 -14.800l-2.600 1.200" stroke="#fff" stroke-width=".9" stroke-linecap="round"/>
      ${[[-22, 4, '#8a7fd6'], [-18, 6, '#8a7fd6'], [21, 6, '#f2b33d'], [25, 4, '#8a7fd6']].map(([x, y, c]) => `<path d="M${x} ${y}v-5" stroke="#4f8a45" stroke-width=".9"/><circle cx="${x}" cy="${y - 6}" r="2" fill="${c}"/><circle cx="${x}" cy="${y - 6}" r=".9" fill="#fff"/>`).join('')}`, false),
    hideout('summer', 6.2, 46, `${burrow('#c79a5e', '#5e4027')}<g transform="translate(0 -1.400)">${prairieDog(`<path d="M-7.400 -18.900h7.600v1.200q-.4 1.700 -2 1.700t-1.900 -1.700q-.4 1.700 -1.800 1.700t-1.900 -1.700z" fill="#20242c"/>${dogArms}<path d="M-14.600 -11.600q5 5.600 11 1.800l-7.400 -5.400z" fill="#e5464f"/><path d="M-14.600 -11.600q5 5.600 11 1.800l.7 .9q-7 4.600 -12.500 -2z" fill="#3f8a45"/><path d="M-11.400 -11.600v.8M-9 -10.800v.8M-10 -13v.7" stroke="#2b1a14" stroke-width=".7" stroke-linecap="round"/>`)}</g>
      ${[[-21, 4], [20, 5]].map(([x, y]) => `<path d="M${x} ${y}l-2 -5M${x} ${y}v-6.400M${x} ${y}l2 -5" stroke="#b89a4a" stroke-width=".9" stroke-linecap="round"/>`).join('')}`, false),
    hideout('fall', 9.9, 48, `${[[-24, 3, '#f2c233', 20], [-15, 5, '#e8a33c', -20], [15, 5, '#f2c233', 30], [23, 3, '#e8a33c', 0], [0, 5.400, '#f2c233', -10]].map(a => fallen(...a)).join('')}<g transform="translate(6.400 0)">${prairieDog(dogArms)}</g><g transform="translate(-6.400 0) scale(-1 1)">${prairieDog(dogArms)}</g>
      <path d="M0 -21.400q-3.200 -2.400 -1.800 -4.200q1.200 -1 1.800 .6q.6 -1.600 1.800 -.6q1.400 1.800 -1.800 4.200z" fill="#e5464f"/>`, false),
  ].join('');
  // Calgary's jackrabbit, whose coat changes with the year: white in the snow, patchy among the prairie
  // crocuses, brown under a cowboy hat for Stampede, and bounding through the leaves as the white comes back.
  const jackHead = (c, d, extra = '') => `<path d="M-1.6 -18.6q-2.600 -9 -.6 -14.600q3.600 4.600 3.400 14z" fill="${c}"/><path d="M2 -18q.6 -9.400 4.800 -13.600q1.600 5.600 -1.600 14.600z" fill="${c}"/><path d="M-.9 -20q-1.400 -6 -.7 -10q1.900 4 1.700 9.800zM3.200 -19.400q.6 -6 2.800 -9.200q.4 4.200 -1.200 9.600z" fill="#e6b3a6"/>
      <path d="M-2.900 -29.600q0 -2 .7 -3.600q1.400 1.700 2.100 3.700zM4.600 -28.300q.9 -2 2.200 -3.300q.7 1.900 .4 4z" fill="#2b2622"/>
      <ellipse cx="-.4" cy="-15.600" rx="4.900" ry="4.100" fill="${c}"/><ellipse cx="-3.600" cy="-14.300" rx="2.400" ry="1.900" fill="${d}"/><path d="M-6.300 -15.300h1.700l-.85 1.100z" fill="#d98a86"/><circle cx="-1.900" cy="-16.700" r=".95" fill="#1c1510"/><circle cx="-2.200" cy="-17" r=".3" fill="#fff"/><path d="M-3.400 -13.900l-3.800 .7M-3.400 -13.400l-3.200 1.700" stroke="#fff" stroke-width=".3"/>${extra}`;
  const jack = (c, d, foot, extra = '', patches = '') => `<circle cx="9.800" cy="-3.600" r="2.500" fill="#fdfdfd"/><ellipse cx="3.600" cy="-5.800" rx="6.600" ry="6" fill="${c}"/><path d="M-4 0q-1.600 -7 .2 -12.600h5.600q3 6 1.600 12.600z" fill="${c}"/><path d="M-3.400 -11.400q-1.300 5.600 -.2 10.400q2.500 .6 3.300 -1q.6 -5 -.7 -9.400z" fill="${d}"/>${patches}
      <path d="M1.400 -2.600q2.400 -5.600 7 -3.400" stroke="${foot}" stroke-width=".7" fill="none" stroke-linecap="round"/><ellipse cx="4.600" cy="-.3" rx="4.800" ry="1.300" fill="${foot}"/><ellipse cx="-2.600" cy="-.2" rx="2.200" ry="1" fill="${foot}"/>${jackHead(c, d, extra)}`;
  const calgaryJackrabbit = () => [
    `<g class="critter r-winter" transform="translate(246 ${track + 49})"><ellipse cx="2" cy="1" rx="14" ry="2.600" fill="#b9cbd9"/><g stroke="#a9bccd" stroke-width=".55">${jack('#f7f9fb', '#ffffff', '#b3c3d1')}</g><path d="M-14 3q4 -3.600 9 -2.200q8 1.600 14 -.2q5 -.6 8 2.400q-15 3 -31 0z" fill="#f8fbfd"/></g>`,
    hideout('spring', 3.4, 48, `${[[-19, 1], [20, 1]].map(([x, y]) => `<path d="M${x} ${y}v-4" stroke="#6f9a5c" stroke-width=".9"/><path d="M${x - 2.6} ${y - 8}q1 3.800 2.600 4.200q1.600 -.4 2.600 -4.200l-1.500 1l-1.100 -1.800l-1.100 1.800z" fill="#9b83d6"/>`).join('')}${jack('#b0906c', '#f1e9dc', '#8a6c4c', '<path d="M-6.400 -13.200l-4.400 1.600" stroke="#6f9a5c" stroke-width=".9"/><path d="M-13.900 -13.200q.4 3.400 2.800 3.600q1.700 -1.100 1.600 -3.700l-1.500 .7l-1.100 -1.500l-.6 1.500z" fill="#9b83d6"/>', '<path d="M4 -11.300q4 .4 5.400 3.600q-2.600 1.700 -5 .2q-1.700 -1.900 -.4 -3.800zM6.400 -4.400q2 -.7 3.200 .4q-.6 2 -2.600 2q-1.300 -1 -.6 -2.400z" fill="#f3f1ec"/>')}
      ${[[-24, 5], [-14, 5.4], [15, 5.4], [25, 5]].map(([x, y]) => `<path d="M${x} ${y}v-4" stroke="#6f9a5c" stroke-width=".9"/><path d="M${x - 2.6} ${y - 8}q1 3.800 2.600 4.200q1.600 -.4 2.600 -4.200l-1.500 1l-1.100 -1.800l-1.100 1.800z" fill="#9b83d6"/><circle cx="${x}" cy="${y - 6.8}" r=".7" fill="#f7c948"/>`).join('')}`, false),
    hideout('summer', 6.2, 46, `<ellipse cx="14" cy="1.4" rx="9" ry="2" fill="#c99a3a"/><rect x="6" y="-9.6" width="17" height="10.800" rx="1.400" fill="#e3b64e"/><path d="M6 -6.400h17M6 -2.400h17" stroke="#b98a2c" stroke-width=".9"/><path d="M9 -9l2 2M14 -5.400l2 2M19 -8.600l-1.600 1.800M10 -1.400l1.800 1.600" stroke="#c99a3a" stroke-width=".7" stroke-linecap="round"/><g transform="translate(-5 2)">${jack('#a98560', '#eee0cb', '#836344', '<g transform="translate(.4 -1.9)"><path d="M-8.600 -18.900q9 3.200 17 -.6q-1.600 3 -8 3.300q-6.800 .2 -9 -2.700z" fill="#8a5a32"/><path d="M-4.600 -18.300q-.4 -5.400 1.800 -5.600q1.700 .9 3.300 .1q3 -.4 3.700 5q-4.400 1.700 -8.800 .5z" fill="#a06b3c"/><path d="M-4.600 -18.900q4.400 1.300 8.700 -.4l.1 1.100q-4.400 1.600 -8.800 .4z" fill="#e5464f"/></g><path d="M-4 -12.200q3.600 1.700 7 .1l-3.800 4.400z" fill="#e5464f"/>')}</g>`, false),
    hideout('fall', 9.9, 48, `${[[-24, 3, '#f2c233', 20], [-15, 5, '#e8a33c', -20], [-4, 4, '#d9622b', 10], [9, 5, '#f2c233', 30], [22, 3, '#e8a33c', 0]].map(a => fallen(...a)).join('')}<ellipse cx="1" cy="1.600" rx="12" ry="1.500" fill="#000" opacity=".14"/>
      <g transform="translate(0 -7)"><circle cx="13.400" cy="-6.600" r="2.500" fill="#fdfdfd"/><path d="M9 -3.600q6 1.600 9.600 5.600" stroke="#eceae6" stroke-width="2.600" fill="none" stroke-linecap="round"/><path d="M-6 -3.400q-5 .6 -8.600 4" stroke="#eceae6" stroke-width="2" fill="none" stroke-linecap="round"/><path d="M-9 -6q3 -5.600 10 -5.200q9 .2 12 4.600q-1.400 5 -9 4.800q-9 .4 -13 -4.200z" fill="#a98560"/><path d="M-8 -4.400q7 3.600 16 2.200q-3 1.600 -8 1.500q-5.600 0 -8 -3.700z" fill="#f3f1ec"/><g transform="translate(-9.600 6.600)">${jackHead('#a98560', '#f3f1ec')}</g></g>
      <path d="M19 -12h6M20 -8h7" stroke="#fff" stroke-width=".9" stroke-linecap="round" opacity=".8"/>`, false),
  ].join('');
  if (mascot === 'Caesar') return calgaryJackrabbit();
  if (mascot === 'Omelette') return denverPrairieDog();
  if (mascot === 'Tulip') return ottawaBeaver();
  if (mascot === 'Espresso') return seattleOtter();
  if (mascot === 'Umbrella') return vancouverCrow();
  if (mascot === 'Bean') return coyote();
  if (mascot === 'Bagel') return groundhog();
  if (mascot === 'Sourdough') return seaLion();
  if (mascot === 'Raccoon') return raccoon();
  return mascot === 'Bodega' ? bodegaCat() : '';
}

/** Which scene plays this time: a random one the viewer hasn't had yet, until they've had them all. */
export function nextScene(mascot, seasons, rand = Math.random) {
  if (!seasons.length) return '';
  const key = `ts:passScenes:${mascot}`;
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem(key)) || []; } catch { /* no storage: any scene will do */ }
  let left = seasons.filter(season => !seen.includes(season));
  // Starting over, the one just shown isn't first again.
  if (!left.length) { left = seasons.filter(season => seasons.length === 1 || season !== seen.at(-1)); seen = []; }
  const pick = left[Math.floor(rand() * left.length)];
  try { localStorage.setItem(key, JSON.stringify([...seen, pick])); } catch { /* fine without */ }
  return pick;
}
/** The seasons this rider's animal has a scene for. */
export const critterSeasons = svg => ['winter', 'spring', 'summer', 'fall'].filter(season => svg.querySelector(`.critter.r-${season}`));
export function throwParts(svg) {
  const g = svg.querySelector('.r-winter');
  return g?.querySelector('.rArm') && { arm: g.querySelector('.rArm'), ball: g.querySelector('.ball'), splat: g.querySelector('.splat'), hop: g.querySelector('.rHop') };
}
// s: seconds since the wind-up began. The arm draws back behind the head, whips forward and lets go
// part way through the swing; the ball flies in an arc, spinning, and bursts on the snowman's face,
// leaving a splat; the raccoon gives a little hop.
export function throwSnowball(P, s) {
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
