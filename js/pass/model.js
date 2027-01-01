import { Utils } from '../utils.js';
import { routeDisplayName } from '../stats.js';
import {
    boardRouteName,
    MIN_RIDES_FOR_HABIT,
    cityOfAgency,
    knowsCity,
    formatNickname,
    habitStat,
    pickHabit,
    seasonTotals,
    shortRouteName,
    shortStopName,
} from '../shared/pass-stats.js';
import { cornerName } from '../shared/stop-names.js';
import { NEUTRAL_ROUTE } from './ctx.js';

const FLAVOUR_EMOJI = { Raccoon: '🦝', Bagel: '🥯', Bodega: '🏪', Sourdough: '🍞', Umbrella: '☂️', Bean: '🫘', Tulip: '🌷', Espresso: '☕', Omelette: '🍳', Caesar: '🍹' };
const HABIT_EMOJI = { night: '🦉', early: '🐦', weekend: '🎉', commuting: '🚆', loyal: '💛', exploring: '🧭', longHaul: '🛤️', transferring: '🔁', regular: '🚌' };
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const esc = Utils.hide;
const fmt = n => Number(n).toLocaleString('en-US');
const rides = n => (n === 0 ? 'No rides' : `${fmt(n)} ${n === 1 ? 'ride' : 'rides'}`);
const count = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many}`;
const listText = parts => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]);
const hoursText = (h, opens = false) => (h < 1 ? (opens ? 'Less than an hour' : 'less than an hour') : count(Math.round(h), 'hour', 'hours'));

/** Which routes need a name or a line from Atlas: the board, the stripe, and the nickname's place. */
export function routesWanted(facts) {
    const wanted = new Map();
    const add = route => { if (route?.id && !wanted.has(route.id)) wanted.set(route.id, { id: route.id, key: route.key, agency: route.agency }); };
    if (!facts.byStop) facts.top5.forEach(add);
    add(facts.recentRoute);
    add(facts.nightTop);
    add(facts.longest);
    add(facts.firstRide);
    add(pickHabit(facts).place);
    return { wanted: [...wanted.values()], shapesFor: new Set([...(facts.byStop ? [] : facts.top5).map(r => r.id), facts.recentRoute?.id].filter(Boolean)) };
}

/**
 * Everything the screens show, worked out once: numbers, the copy (every dynamic word escaped), the
 * nickname and which routes have a map line. `W` is Stats.computeYearWrapped, `facts` is passFacts,
 * `route` is { shapes, names } from Atlas (either may be empty).
 */
export function buildModel({ W, facts, name, route, forFriend = false }) {
    const { shapes, names } = route;
    const YEAR = W.year, NAME = name || '';
    // A route as it reads in a sentence: "Line 1", or "the 510".
    const routeLabel = ({ id, key, agency }) => {
        const shown = routeDisplayName(key, agency);
        if (shown !== key) return shown;
        // A numbered route gets its name too ("the 510 Spadina"), so people who don't know the number follow.
        // Word joiners keep "Bloor–Danforth" on one line.
        const name = boardRouteName(names[id]).replace(/–/g, '\u2060–\u2060');
        return name && name !== key ? `the ${key} ${name}` : `the ${key}`;
    };
    const colorOf = key => shapes[key]?.color || NEUTRAL_ROUTE;
    const stripeKey = facts.recentRoute?.id || null;
    const stripeColor = stripeKey ? colorOf(stripeKey) : NEUTRAL_ROUTE;

    // The board: top 5 merged routes, badge colour from the route's own colour. For a year that mostly came
    // from a PRESTO file (no routes in it), the top 5 stops: just names, no badges and no map lines.
    const byStop = !!facts.byStop;
    const topRoutes = byStop ? [] : facts.top5;
    const order = topRoutes.map(r => r.id);
    const top5 = byStop ? facts.topStops.map(s => ({ key: '', name: cornerName(s.name), count: s.count, color: NEUTRAL_ROUTE, hasShape: false })) : topRoutes.map(r => ({
        key: r.id, // files the line and its colour; shown through tagOf
        count: r.count,
        name: boardRouteName(names[r.id]) || (/^[A-Za-z]/.test(r.key) ? r.key : ''),
        color: colorOf(r.id),
        hasShape: !!shapes[r.id],
    }));
    const rideCounts = Object.fromEntries(topRoutes.map(r => [r.id, r.count]));

    // The nickname.
    const pick = pickHabit(facts);
    // Only cities on our list get a flavour word; anywhere else uses the plain names (Night Owl, Explorer).
    const city = knowsCity(facts.mainAgency) ? cityOfAgency(facts.mainAgency) : { city: null, flavour: null };
    const placeWord = byStop ? (facts.topStops.length ? shortStopName(cornerName(facts.topStops[0].name)) : null) : pick.place ? (shortRouteName(names[pick.place.id]) || pick.place.key) : null;
    const nickname = formatNickname({ habit: pick.habit, placeWord, city });
    const stat = habitStat(facts, pick, routeLabel);

    // Copy ---------------------------------------------------------------------------------
    const BUSY = W.busiestMonth.monthIndex;
    const N = facts.night;
    const nightTop = byStop ? null : facts.nightTop;
    const where = !nightTop ? ''
        : nightTop.count === N ? (N === 1 ? `It was on <b>${esc(routeLabel(nightTop))}</b>` : `All of them were on <b>${esc(routeLabel(nightTop))}</b>`)
            : `More of them were on <b>${esc(routeLabel(nightTop))}</b> than on any other route`;
    // A shared link is watched by a friend: the copy names the rider ("Ryan's rides") instead of "your".
    const yr = forFriend ? (NAME ? `${esc(NAME)}’s` : 'their') : 'your';
    const Yr = yr[0].toUpperCase() + yr.slice(1);
    const late = facts.latest ? `${yr} latest was at <b>${esc(facts.latest.at)}</b>` : '';
    // A few rides at the start of the story or a few after dark: one "just a few" line per rider, never both.
    const fewRides = W.trips < MIN_RIDES_FOR_HABIT, fewNight = !fewRides && N > 0 && N < 5;
    const nightMore = [where, late].filter(Boolean).join(', and ');
    const nightSay = N === 0 ? `<b>None of ${yr} rides</b> were after dark.` // not shown: the story skips the night screen
        : `<b>${fmt(N)} of ${yr} rides</b> ${N === 1 ? 'was' : 'were'} after dark.${nightMore ? ` ${nightMore}.` : ''}${fewNight ? ' Mostly a daytime rider.' : ''}`.replace('. your', '. Your').replace('. their', '. Their');

    // Only what's known: a PRESTO file has no routes or ride times, so its year is days and stops.
    const introFacts = byStop
        ? `${listText([`<b>${count(W.daysRidden, 'day', 'days')}</b> of riding`, facts.stopCount && `<b>${count(facts.stopCount, 'stop', 'stops')}</b>`].filter(Boolean))}.`
        : `<b>${count(facts.routes.length, 'route', 'routes')}</b>, <b>${count(W.stops, 'stop', 'stops')}</b> and <b>${hoursText(W.hours)}</b> on board.`;
    const introSay = `${forFriend ? (NAME ? `This was <b>${esc(NAME)}’s</b> year` : 'This was their year') : `${NAME ? `<b>${esc(NAME)}</b>, this` : 'This'} was your year`} on transit. ${introFacts}${fewRides ? ' Just getting started.' : ''}`;
    const k = top5.length, ranked = byStop ? 'stop' : 'route';
    // A best streak of one day isn't a streak, so it's left out.
    // One sentence for both: on the screen it speaks to the rider ("your best"); on the share picture it
    // can't ("at best"), since whoever sees the picture isn't the rider.
    const sumText = forPicture => `<b>${rides(W.trips)}</b>${facts.agencyCount > 1 ? ` on <b>${facts.agencyCount} agencies</b>` : ''}.${byStop ? '' : ` <b>${hoursText(W.hours, true)}</b> on board.`}${W.bestStreak > 1 ? ` <b>${W.bestStreak} days</b> in a row at ${forPicture ? '' : `${yr} `}best.` : ''}${k === 0 ? '' : ` And ${forPicture
        ? (k === 1 ? `this was the <b>top ${ranked}</b>` : `these were the <b>top ${k} ${ranked}s</b>`)
        : (k === 1 ? `this was <b>${yr} top ${ranked}</b>` : `these were <b>${yr} top ${k} ${ranked}s</b>`)}.`}`;
    // The posters on the tunnel wall: the longest ride, the busiest day and the first ride of the year. Plain text (the
    // page sets textContent); a route reads as on the board, without "the".
    const L = byStop ? null : facts.longest, F = byStop ? facts.firstStop : facts.firstRide, D = facts.busiestDay;
    const shortDay = key => `${MONTH_NAMES[Number(key.slice(5, 7)) - 1].slice(0, 3)} ${Number(key.slice(8, 10))}`;
    const longTime = L && (L.minutes < 60 ? `${L.minutes} min` : `${Math.floor(L.minutes / 60)} h${L.minutes % 60 ? ` ${L.minutes % 60} min` : ''}`);
    const plainRoute = r => routeLabel(r).replace(/^the /, '').replace(/\u2060/g, '');
    const ads = [
        L && { kicker: 'Longest ride', big: longTime, foot: `${plainRoute(L)}. Worth every minute.` },
        D && { kicker: 'Busiest day', big: `${D.count} rides`, foot: `${shortDay(D.dayKey)}. Who needs a car?` },
        F && { kicker: `First ride of ${YEAR}`, big: shortDay(F.dayKey), foot: `${byStop ? cornerName(F.name) : plainRoute(F)}. Where it all started.` },
    ].filter(Boolean);
    const sumSay = sumText(false);
    // The ranked-list share picture: different numbers from the summary picture, so the two don't repeat.
    const avg = byStop ? 0 : facts.habits.longHaul.minutes, top = byStop ? null : facts.routes[0];
    const topShown = top ? routeDisplayName(top.key, top.agency) : '';
    const listPic = [
        byStop ? (facts.stopCount ? `<b>${count(facts.stopCount, 'stop', 'stops')}</b> used.` : '') : `<b>${count(facts.routes.length, 'route', 'routes')}</b> ridden.`,
        avg > 0 ? `<b>${count(avg, 'minute', 'minutes')}</b> a ride on average.` : '',
        W.busiestMonth.count > 0 ? `<b>${MONTH_NAMES[BUSY]}</b> was the busiest month.` : '',
        top && facts.routes.length > 1 ? `And ${topShown !== top.key ? `<b>${esc(topShown)}</b>` : `the <b>${esc(routeLabel(top).replace(/^the /, ''))}</b>`} came out on top.` : '',
        byStop && facts.stopCount > 1 ? `And <b>${esc(cornerName(facts.topStops[0].name))}</b> came out on top.` : '',
    ].filter(Boolean).join(' ');

    // Seasons: winter is Dec-Feb, so December's rides count toward it too.
    const through = W.throughMonthIndex === 11 && W.throughDay === 31 ? '' : `${MONTH_NAMES[W.throughMonthIndex].slice(0, 3)} ${W.throughDay}`;
    const m = W.monthCounts;
    const S = seasonTotals(m);
    const names4 = ['Winter', 'Spring', 'Summer', 'Fall'];
    // A few hand-written endings per season; the story picks one each time it plays (seasonLines in
    // seasons.js). Every ending keeps the same months: winter's always names January and February,
    // since December comes back at the end. The busiest-season line doesn't vary, so its claim can't drift.
    const tails = [
        [' in January and February.', ' through January and February.', ' in the cold of January and February.', ' to start the year, in January and February.', ' bundled up through January and February.'],
        [' as it warmed up.', ' as the snow melted.', ' as the days got longer.', ' as the trees came back.', ' as the patios opened.'],
        [' in the heat.', ' under the summer sun.', ' through the long days.', ' in shorts weather.', ' on the hottest days of the year.'],
        [' as the leaves turned.', ' as the leaves fell.', ' as sweater weather set in.', ' as the days got shorter.', ' through the crisp months.'],
    ];
    // A season with no rides says where the rider was in their year instead of counting zero: still to
    // start, or on a break. `first` is the chapter their rides begin in (4 is December).
    const chapters = [S.winterSoFar, ...S.totals.slice(1), m[11]], first = chapters.findIndex(Boolean);
    const rider = forFriend ? (NAME ? esc(NAME) : 'They') : 'You';
    const waiting = [`${Yr} first ride was still to come.`, 'Still waiting at the stop.', 'Still no bus in sight.', 'Any minute now.'];
    const endings = i => {
        if (!chapters[i]) return [i < first ? waiting[i] : chapters[i - 1] ? `${rider} took a break from transit.` : 'Still on a break.'];
        const n = `<b>${rides(chapters[i])}</b>`, top = i === S.top && i > 0, only = chapters.filter(Boolean).length === 1;
        if (i === first && i > 0) return [top && !only ? `${n}, ${yr} first and busiest season.` : `${n}, and ${yr} year on transit begins.`];
        return top ? [`${n}, ${yr} busiest season.`] : tails[i].map(tail => n + tail);
    };
    const seasonSays = names4.map((n, i) => endings(i).map(ending => `<b>${n}.</b> ${ending}`));
    const seasonSay = seasonSays.map(v => v[0]);
    // When December was the busiest month its number was just shown, so don't repeat it.
    const decOpen = ['Then <b>back to winter</b>.', 'Then <b>winter came back</b>.', 'Then <b>the cold came back</b>.', 'Then <b>winter returned</b>.', 'Then <b>back to the cold</b>.'];
    const winterTop = `winter was still ${yr} busiest season, with <b>${rides(S.totals[0])}</b>`;
    const decSays = decOpen.map(open => first === 4 ? `${open} And there it was, ${yr} <b>first ride</b>.`
        : BUSY === 11 ? open
        : !m[11] ? `${open} A quiet December${through ? ' so far' : ''}${S.top === 0 ? `, but ${winterTop}` : ''}.`
        : `${open} <b>${rides(m[11])}</b> in December${S.top === 0 ? `, making winter ${yr} busiest season with <b>${rides(S.totals[0])}</b>` : ''}.`);
    const decSay = decSays[0];
    const perDay = W.busiestMonth.count / new Date(YEAR, BUSY + 1, 0).getDate();
    const finalSay = `${Yr} busiest month was <b>${MONTH_NAMES[BUSY]}</b>, with <b>${rides(W.busiestMonth.count)}</b>.${perDay >= 1 ? ` That's ${Number.isInteger(perDay) ? '' : 'more than '}<b>${Math.floor(perDay)} a day</b>.` : perDay * 7 >= 1.5 ? ` That's about <b>${Math.round(perDay * 7)} a week</b>.` : ''}${BUSY === 11 && S.top === 0 ? ` Winter was ${yr} busiest season, with <b>${rides(S.totals[0])}</b>.` : ''}`;

    // The share pictures: the emoji above the nickname, the label, and the line under the board.
    const emoji = (city.flavour && FLAVOUR_EMOJI[city.flavour]) || HABIT_EMOJI[pick.habit] || '🚌';

    const ticketSay = stat.map(p => (p.bold ? `<b>${esc(p.text)}</b>` : esc(p.text))).join('');

    return {
        mascot: city.flavour || null,
        stationName: cornerName((byStop ? facts.topStops[0] : facts.topStop)?.name || null),
        rankedBy: byStop ? 'stops' : 'routes', // what the board, the last screen and the pictures rank
        YEAR, NAME, total: W.trips, night: N, months: m, BUSY,
        order, top5, rideCounts, stripeKey, stripeColor, shapes,
        skylineCity: city.city, nickname, ticketParts: stat, nickEmoji: emoji, routeCount: byStop ? facts.stopCount : facts.routes.length, picLabel: NAME ? `${NAME}’s ${YEAR}` : String(YEAR), ticketSay, ticketNo: String(W.trips).padStart(6, '0'),
        introSay, nightSay, sumSay, sumPic: sumText(true), listPic, sumLabel: NAME ? `${NAME}’s ${YEAR}` : `Your ${YEAR}`, through,
        seasonSay, decSay, seasonSays, decSays, finalSay, ads,
        nickIntro: forFriend ? `If ${NAME ? esc(NAME) : 'they'} had a <b>transit nickname</b>, it'd be…` : 'If you had a <b>transit nickname</b>, it\'d be…',
    };
}
