/**
 * ASK: answers a rider's question about their own trips, with tools Claude can call.
 */
const logger = require('./logger');
const { ASK_FAILED } = require('./sms-text');
const { buildPrestoTrips } = require('./presto-trips');
const { sameAgency } = require('./agency-aliases');
const { askStopNames, spaced } = require('./stop-display');
const {
  boardingStop,
  countAgencies,
  countRoutes,
  countedRides,
  durationSummary,
  exitStop,
  finishedTrips,
  ridingStreaks,
  sortedCounts,
  stopIdentityResolver,
  storedTripTimeZone,
  totalTripHours,
  tripAgency,
  tripLocalDay,
  tripLocalHour,
  tripStartDate,
  tripsBetweenDays,
  tripsByAgency,
  tripsByDate,
  tripsByRoute,
  routeKey,
  tripsByStop,
} = require('./trip-stats');
const {
  anthropicApiKey,
  CLAUDE_MODEL,
  CLAUDE_EFFORT,
  getClient,
  claudeErrorKind,
  finishedText,
} = require('./claude-client');

// Output caps include the model's own reasoning, so they sit well above the short replies expected.
const MAX_TOKENS_ASK = 2000;
// Tool rounds allowed per ASK question before the model has to answer with what it has.
const MAX_TOOL_ROUNDS = 3;
// ASK: one deadline across every request in the tool loop. A time zone lookup
// (up to about 17 s) can run first in the same function call, so 35 s keeps the
// total under 60 s with room for the Firestore reads and the reply.
const ASK_DEADLINE_MS = 35000;
const ASK_ATTEMPT_TIMEOUT_MS = 15000;
// Below this much time left, a new request is not worth starting.
const ASK_MIN_REQUEST_MS = 1000;

// Tools the ASK feature can call. Every one reads only the asking user's own trips.
// Counts cover every counted ride (countedRides in trip-stats, the same list the
// dashboard counts); durations cover finished trips only (finishedTrips), and
// each duration result says how many.
// Strict mode: the API only produces inputs that match these schemas. Every
// property is required; optional filters are sent as null.
const toolInput = (properties = {}) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const DATE_ERROR = 'Dates must be in YYYY-MM-DD format.';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const dateInput = (description) => ({ type: 'string', format: 'date', description });
// No "format" here: with strict tools a date format on a nullable field stops the model sending null.
const optionalDateInput = (description) => ({ type: ['string', 'null'], description });

/**
 * Reject a date the tools cannot use, so the model is told and can correct it.
 * @param {*} value
 * @returns {string}
 */
function requireDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value) || Number.isNaN(Date.parse(`${value}T12:00:00Z`))) {
    throw new Error(DATE_ERROR);
  }
  return value;
}

// The API allows 16 nullable fields across all strict tools, so find_rides takes "" for "any" instead of null.
const filterInput = (description) => ({ type: 'string', description: `${description}, or "" for any` });

const QUERY_TOOLS = [
  {
    name: 'find_rides',
    description: 'Search the rides with any mix of filters: dates, agency, route, stops, start hour, weekday and direction. ' +
      'Returns the total, the first and last matching ride (dates included), the busiest days, the days with most recorded ' +
      'riding time, the longest break between rides, days ridden, counts by month, weekday and direction, the top routes, boarding stops and exit stops, and recorded hours. Every matching ride is ' +
      'listed when there are 30 or fewer. Call this for "when did I last/first ...?", "what was my busiest day?", "which ' +
      'stops did I use most this year?", "longest I have gone without riding?", "more northbound or southbound?", "list my ' +
      'rides on ...", hours spent riding, and any question that combines filters, such as a route at a time of day.',
    input_schema: toolInput({
      start_date: filterInput('First day, YYYY-MM-DD'),
      end_date: filterInput('Last day, YYYY-MM-DD (inclusive)'),
      agency: filterInput('Agency name (e.g. "TTC")'),
      route: filterInput('Route; a plain number includes its branches, shuttles and short turns ("510" also finds 510A and 510 Shuttle); ' +
        '"510A" finds only rides saved as 510A. Lettered routes that are separate (PRT 71A) are not part of the plain number. A number alone matches it at every agency, though each is a separate route: ' +
        'pass agency, or use top_routes to split them'),
      stop: filterInput('Part of a stop name, at either end of the ride'),
      start_stop: filterInput('Part of the boarding stop name'),
      end_stop: filterInput('Part of the exit stop name; rides with no exit recorded cannot match'),
      direction: filterInput('Direction, e.g. "Northbound"'),
      weekday: filterInput('A day name, "weekday" or "weekend"'),
      from_hour: { type: 'integer', description: 'Local start hour from 0; use 0 with to_hour 24 for any time' },
      to_hour: { type: 'integer', description: 'Hour to stop before, up to 24: 17 to 19 is 5:00 to 6:59 p.m., 22 to 4 runs past midnight' },
    }),
  },
  {
    name: 'get_all_time_stats',
    description: 'Get all-time totals: trips, different routes, stops and agencies, plus timedTrips, ' +
      'the number of trips that have a recorded duration, and firstTripDate / lastTripDate. ' +
      'Call this for "total ever", "all time", or "since I started" questions.',
  },
  {
    name: 'get_all_time_stop_stats',
    description: 'Get the top boarding and exit stops (up to 20 each) across all time. ' +
      'Call this for all-time stop frequency questions.',
  },
  {
    name: 'get_all_time_route_stats',
    description: 'Get the number of different routes and the most-ridden routes (up to 50) with their ' +
      'trip counts across all time. Each route is listed with its agency, ' +
      'e.g. "1 (TTC)" and "1 (STM)"; a route is an agency plus a number, so route_count counts "1 (TTC)" and "1 (STM)" as two. ' +
      'Branches, shuttles and short turns count as one route (510A and "510 Shuttle" are 510), except where an agency\'s letters are ' +
      'separate routes (PRT 61A, 61B). To count one branch, use find_rides with route "510A". Call this for all-time route frequency questions.',
  },
  {
    name: 'get_monthly_trip_counts',
    description: 'Get trip counts for every month (by_month) and every year (by_year) across all time, ' +
      'with the all-time total. Months with no trips between the first and last are listed as 0. Call this for questions about a specific month or year, such as ' +
      '"how many trips this year?", and for per-month averages. Read a year from by_year instead of ' +
      'adding months up.',
  },
  {
    name: 'get_day_of_week_stats',
    description: 'Get trip counts by day of week (Monday, Tuesday, etc.) across all time. ' +
      'Call this for questions about busiest days, Fridays, weekdays vs weekends, etc. ' +
      'Does NOT filter by year — use get_day_of_week_stats_for_year for year-specific questions.',
  },
  {
    name: 'get_day_of_week_stats_for_year',
    description: 'Get trip counts by day of week filtered to a specific year. ' +
      'Call this for questions like "how many Tuesdays in 2026" or "busiest day this year". ' +
      'Requires a year parameter (e.g. 2026).',
    input_schema: toolInput({
      year: { type: 'integer', description: 'The year to filter by (e.g. 2026)' },
    }),
  },
  {
    name: 'get_trips_for_date',
    description: 'Get the COUNT of trips taken on a specific calendar date. ' +
      'Call this ONLY for questions like "how many trips on March 1?", "did I ride on Jan 1?". ' +
      'Do NOT call this when the user asks which trips, what routes, or trip details — use get_trip_details_for_date instead.',
    input_schema: toolInput({
      date: dateInput('The date in YYYY-MM-DD format (e.g. "2026-03-01")'),
    }),
  },
  {
    name: 'get_trip_details_for_date',
    description: 'Get the full details of each trip taken on a specific date — agency, route, direction, ' +
      'boarding stop, exit stop, and time. ' +
      'Call this when the user asks "which trips", "what routes", "where did I go", "what did I ride", ' +
      'or any question about the specific trips taken on a day (not just the count).',
    input_schema: toolInput({
      date: dateInput('The date in YYYY-MM-DD format (e.g. "2026-03-01")'),
    }),
  },
  {
    name: 'get_trips_for_date_range',
    description: 'Get the number of trips taken between two dates (inclusive). ' +
      'Call this for questions like "how many trips between March 1 and March 15?" or ' +
      '"how many trips in the first two weeks of February?".',
    input_schema: toolInput({
      start_date: dateInput('Start date in YYYY-MM-DD format (inclusive)'),
      end_date: dateInput('End date in YYYY-MM-DD format (inclusive)'),
    }),
  },
  {
    name: 'get_route_stats_for_period',
    description: 'Get trip counts per route between two dates, or across all time with both dates null, ' +
      'optionally for one agency. Each route is listed with its agency, ' +
      'e.g. "1 (TTC)" and "1 (STM)". Branches, shuttles and short turns count as one route (510A is 510), except separate lettered ' +
      'routes such as PRT 61A. Trips with no route recorded are left out. ' +
      'Call this for questions like "how often did I take the 505 this month?" or ' +
      '"what routes did I use in February?".',
    input_schema: toolInput({
      start_date: optionalDateInput('Start date in YYYY-MM-DD format (inclusive), or null for all time'),
      end_date: optionalDateInput('End date in YYYY-MM-DD format (inclusive), or null for all time'),
      agency: { type: ['string', 'null'], description: 'Agency name as get_agency_stats gives it (e.g. "RATP"), or null for all' },
    }),
  },
  {
    name: 'get_time_of_day_stats',
    description: 'Get trip counts by the local hour they started, "00h" (midnight to 12:59 a.m.) to "23h" (11 p.m. to ' +
      'midnight), across all time or between two dates. Call this for questions like "how many rides after 10 p.m.?", ' +
      '"when do I usually ride?" or "how many early morning trips this year?".',
    input_schema: toolInput({
      start_date: optionalDateInput('Start date in YYYY-MM-DD format (inclusive), or null for all time'),
      end_date: optionalDateInput('End date in YYYY-MM-DD format (inclusive), or null for all time'),
    }),
  },
  {
    name: 'get_agency_stats',
    description: 'Get trip counts per transit agency (e.g. TTC, GO Transit), the number of different agencies, ' +
      'and how many trips have no agency recorded. For an all-time answer set both dates to null; do not ' +
      'pass an early start date instead. Set both dates only when the question names a period. ' +
      'Call this for questions like "how many different agencies have I ridden?", ' +
      '"which agency do I ride most?" or "how many GO Transit trips this year?".',
    input_schema: toolInput({
      start_date: optionalDateInput('Start date in YYYY-MM-DD format (inclusive), or null for all time'),
      end_date: optionalDateInput('End date in YYYY-MM-DD format (inclusive), or null for all time'),
    }),
  },
  {
    name: 'get_riding_streak',
    description: 'Get the longest streak of consecutive days with at least one trip and its first and last day, ' +
      'the current streak and the number of different days ridden. Call this for questions like "what\'s my longest streak?" ' +
      'or "how many days in a row have I ridden?".',
  },
  {
    name: 'get_average_trip_duration',
    description: 'Get the average, longest and shortest trip duration in minutes, optionally filtered by route and agency, ' +
      'and which trips were that long (longest_trips, newest first, up to 5; longest_trip_count is how many tie; the same for shortest). ' +
      'Durations exist only for trips with a recorded end time: timed_trips is how many the figures ' +
      'cover and total_trips is every trip counted. ' +
      'Call this for questions like "what is my average commute time?", "what was my longest trip?" or ' +
      '"how long is a typical 505 trip?".',
    input_schema: toolInput({
      route: {
        type: ['string', 'null'],
        description: 'Route to filter by (e.g. "505", which includes 505A; "505A" counts alone; separate lettered routes such as PRT 71A are not part of "71"). A number alone matches it at every agency, each a separate route: pass agency, or use routes_counted to split them. Null for all routes',
      },
      agency: { type: ['string', 'null'], description: 'Agency name (e.g. "TTC"), or null for all' },
    }),
  },
  {
    name: 'get_weekday_vs_weekend_stats',
    description: 'Get all-time trip counts split between weekdays (Mon–Fri) and weekends (Sat–Sun). ' +
      'Call this for questions like "do I ride more on weekdays or weekends?".',
  },
  {
    name: 'get_busiest_weeks',
    description: 'Get the top weeks by trip count across all time. ' +
      'Call this for questions like "what was my busiest week?" or "when do I ride the most?".',
  },
  {
    name: 'get_unique_stops',
    description: 'Get the total number of unique stops visited and a full list. ' +
      'Call this for questions like "how many unique stops have I visited?" or "what stops have I used?".',
  },
  {
    name: 'get_stop_pair_stats',
    description: 'Get trip counts AND run times for a specific origin and/or destination stop, with ' +
      'counts by day of week. Run times cover only the timed_trips that have a recorded end time; ' +
      'individual run times are listed when there are 100 or fewer. When an exit stop is asked for, ' +
      'trips_without_exit_stop is how many trips from start_stop have no exit recorded and so could not be ' +
      'matched: say so when it is not 0. Call this for questions like ' +
      '"how many times have I gone from Spadina to York University?", ' +
      '"what days do I travel to York U?", "how often do I board at Bloor?", ' +
      '"what are all the run times between Queens Park and York U?", or ' +
      '"what is the fastest/slowest/average trip between two stops?".',
    input_schema: toolInput({
      start_stop: {
        type: ['string', 'null'],
        description: 'Partial or full name of the boarding stop, or null for any',
      },
      end_stop: { type: ['string', 'null'], description: 'Partial or full name of the exit stop, or null for any' },
    }),
  },
// find_rides is not strict: the API can refuse a request whose strict schemas are too complex together, which
// would fail every question. Its executor takes missing filters as "any" and checks the dates itself.
].map((tool) => ({ input_schema: toolInput(), ...tool, strict: tool.name !== 'find_rides' }));

// Fields the ASK tools read. One projection for every read keeps reads small.
const ASK_TRIP_FIELDS = [
  'startTime', 'endTime', 'discarded', 'duration', 'route', 'direction', 'agency', 'source',
  'startStopName', 'startStop', 'startStopCode', 'endStopName', 'endStop', 'endStopCode',
  'timezone',
];
// Fields of an imported PRESTO row that decide whether and when it counts as a ride.
const ASK_PRESTO_FIELDS = ['type', 'agency', 'agencySource', 'amountCents', 'occurredAtSortKey', 'stopMatchStatus', 'matchedStop', 'location', 'raw'];
// Most run times or routes one tool result may list.
const MAX_LISTED_RUN_TIMES = 100;
const MAX_LISTED_ROUTES = 50;
// find_rides: rides listed one by one, and entries in each of its rankings.
const MAX_LISTED_RIDES = 30;
const MAX_RANKED = 10;

/**
 * How ASK tells which stop a trip endpoint is: the app's stop resolution
 * (stops library names, aliases and codes, via the end-stop canonicalizer).
 * Reads the shared stops library unless one is passed (tests). If the library
 * can't be read, stops are counted as typed rather than failing the question.
 * @param {Array} [stopsLibrary]
 * @returns {Promise<Function>} resolver for tripsByStop / stopLabeler
 */
function loadAskStopResolver(stopsLibrary) {
  return Promise.resolve(stopsLibrary || require('./db').getStopsLibrary())
    .catch((error) => {
      logger.error('ASK stops library read failed; counting stops as typed', { error: error.message });
      return [];
    })
    .then((library) => {
      const { PredictionEngine } = require('./predict');
      const engine = Object.create(PredictionEngine);
      engine.stopsLibrary = library;
      return stopIdentityResolver(library, (name, agency) => engine._canonicalizeStop(name, agency));
    });
}

/**
 * Build the ASK tool implementations for one user. Every figure comes from the
 * shared counting module (trip-stats), the same one the dashboard uses.
 * @param {object} db - Firestore instance
 * @param {string} userId - The asking user; every read is filtered to this id
 * @param {string} timezone - IANA timezone used for date bucketing
 * @param {object} [options] - countUnreadableTexts overrides the shared setting and
 *   stopsLibrary replaces the shared stops library (tests only)
 * @returns {object} Map of tool name to async function
 */
/**
 * Month counts in date order with every month from the first to the last
 * included, so a month with no trips reads as 0 instead of being missing.
 * @param {object} byMonth - 'YYYY-MM' -> count
 * @returns {object}
 */
function everyMonth(byMonth) {
  const keys = Object.keys(byMonth).sort();
  if (!keys.length) return {};
  const out = {};
  let [y, m] = keys[0].split('-').map(Number);
  const last = keys[keys.length - 1];
  for (;;) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    out[key] = byMonth[key] || 0;
    if (key >= last) break;
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

/** Local days of the earliest and latest counted trip (null when there are none). */
function firstAndLastDay(trips, options) {
  const days = trips.map((trip) => tripLocalDay(trip, options)?.dayKey).filter(Boolean).sort();
  return { firstTripDate: days[0] || null, lastTripDate: days[days.length - 1] || null };
}

const onAgency = (agency) => (trip) =>
  !agency || (!!tripAgency(trip) && sameAgency(tripAgency(trip), agency));

/**
 * Whether a ride was on the asked route: as saved, or, for a plain number, anything counted as that route (routeKey),
 * so "510" covers 510A and "510 Shuttle" but "1" leaves out AC Transit's 1T. A branch ("510A") counts alone.
 * A named route takes in its other name at that agency ("Lakeshore West" covers GO's "LSW").
 */
const onRoute = (asked) => {
  const bare = (route) => String(route ?? '').trim().toUpperCase().replace(/^LINE\s+(?=\d)/, '');
  const wanted = bare(asked);
  const counted = (route, agency) => routeKey(route, agency).toUpperCase();
  return (trip) => !wanted || bare(trip.route) === wanted ||
    (/^\d+$/.test(wanted) && counted(trip.route, trip.agency) === wanted) ||
    (!/^\d/.test(wanted) && counted(trip.route, trip.agency) === counted(wanted, trip.agency));
};

/**
 * Trip counts per route, most first, each named with its agency: "1 (TTC)", "301 (GRT)".
 * A bare number gets read as the rider's home agency, even when only another city has it.
 * @param {Array} trips
 * @returns {Array<[string, number]>}
 */
function routesByAgency(trips) {
  return tripsByRoute(trips).routes.map((route) => [`${route.name} (${route.agency || 'no agency'})`, route.count]);
}

/** Trips per route label as saved (capitals aside), so a route filter's answer can say which branches it took in. */
function savedRouteLabels(trips) {
  const groups = new Map();
  trips.forEach((trip) => {
    const route = String(trip.route ?? '').trim();
    if (!route) return;
    const label = `${route} (${tripAgency(trip) || 'no agency'})`;
    const [shown, count] = groups.get(label.toUpperCase()) || [label, 0];
    groups.set(label.toUpperCase(), [shown, count + 1]);
  });
  return [...groups.values()].sort((a, b) => b[1] - a[1]);
}

function buildQueryToolExecutors(db, userId, timezone, { countUnreadableTexts, stopsLibrary } = {}) {
  const zone = { timeZone: timezone };
  // The only place trips are read: the asking user's logged trips and imported
  // PRESTO rows, both filtered by the handler's user id, combined into the one
  // list every tool counts. Read once per question (this memo lives inside one
  // call to buildQueryToolExecutors and is never shared between questions).
  const userDocs = (collection, fields) =>
    db.collection(collection).where('userId', '==', userId).select(...fields).get()
      .then((snapshot) => snapshot.docs.map((doc) => doc.data()));
  let ridesRead = null;
  const allRides = () => {
    if (!ridesRead) {
      const read = Promise.all([
        userDocs('trips', ASK_TRIP_FIELDS),
        userDocs('prestoTransactions', ASK_PRESTO_FIELDS),
      ]).then(([trips, prestoRows]) => countedRides(trips, buildPrestoTrips(prestoRows), { countUnreadableTexts }));
      ridesRead = read;
      // A failed read is not remembered, so the next tool call reads again.
      read.catch(() => { if (ridesRead === read) ridesRead = null; });
    }
    return ridesRead;
  };
  // Stops resolve the way the app resolves them, so spellings of one stop count once.
  let stopResolverRead = null;
  const stopResolver = () => {
    if (!stopResolverRead) stopResolverRead = loadAskStopResolver(stopsLibrary);
    return stopResolverRead;
  };
  const ridesByStop = async () => {
    const [trips, resolveStop] = await Promise.all([allRides(), stopResolver()]);
    return tripsByStop(trips, resolveStop);
  };
  // The names tools report, worked out over all rides so every tool names a stop alike.
  const stopNames = async () => {
    const [trips, resolveStop] = await Promise.all([allRides(), stopResolver()]);
    return askStopNames(trips, resolveStop);
  };
  /** Counted rides on the local calendar days start to end, inclusive. */
  const ridesBetween = async (startDate, endDate) => {
    const from = requireDate(startDate);
    const to = requireDate(endDate);
    return tripsBetweenDays(await allRides(), from, to, zone);
  };
  /** Rides in an optional period; a half-given one is refused before any read. */
  const ridesInPeriod = (startDate, endDate) =>
    (startDate == null && endDate == null ? allRides() : ridesBetween(startDate, endDate));
  /** Tells whether a ride's boarding or exit stop is the asked one. */
  const stopMatcher = async () => {
    const [resolveStop, { label, display, short }] = await Promise.all([stopResolver(), stopNames()]);
    // A stop matches when the asked name is part of its full name, a name
    // tools report or how it was typed, or resolves to the same stop.
    return (trip, side, asked) => {
      if (!asked) return true;
      const stop = label(trip, side);
      if (!stop) return false;
      const typed = side === 'boarding' ? boardingStop(trip) : exitStop(trip);
      const query = asked.toLowerCase();
      const names = [stop.label, display(stop.label), short(stop.label), typed].flatMap(name => [name, spaced(name)]);
      if (names.some(name => String(name).toLowerCase().includes(query))) return true;
      const askedStop = resolveStop({ agency: trip.agency, startStopName: asked }, 'boarding');
      return !!askedStop && askedStop.key === stop.key;
    };
  };
  /** One ride as a tool lists it. Single rides, not rows to count, so always the short stop name. */
  const rideDetails = ({ label, short }) => {
    const stopName = (trip, side) => {
      const stop = label(trip, side);
      return stop ? short(stop.label) : null;
    };
    return (trip) => ({
      time: tripStartDate(trip)?.toLocaleTimeString('en-US', {
        hour: 'numeric', minute: '2-digit', timeZone: storedTripTimeZone(trip),
      }) || null,
      agency: tripAgency(trip),
      route: trip.route || 'Unknown',
      direction: trip.direction || null,
      from: stopName(trip, 'boarding') || 'Unknown',
      to: stopName(trip, 'exit'),
      duration_min: trip.duration || null,
      // An imported PRESTO ride has only a time and an agency.
      ...(trip.imported ? { source: 'PRESTO import' } : {}),
    });
  };
  // Totals shared by the tools that group trips by date.
  const dateTotals = (trips, dates) => ({ total_trips: trips.length, trips_without_date: dates.withoutDate });

  const toolExecutors = {
    find_rides: async ({ start_date, end_date, agency, route, stop, start_stop, end_stop, direction, weekday, from_hour, to_hour }) => {
      const from = start_date ? requireDate(start_date) : null;
      const to = end_date ? requireDate(end_date) : null;
      const [rides, matchesStop, names, resolveStop] = await Promise.all([allRides(), stopMatcher(), stopNames(), stopResolver()]);
      const lower = (value) => String(value || '').trim().toLowerCase();
      const wantedDay = lower(weekday);
      const onDay = (trip) => {
        if (!from && !to && !wantedDay) return true;
        const local = tripLocalDay(trip, zone);
        if (!local || (from && local.dayKey < from) || (to && local.dayKey > to)) return false;
        const weekend = local.weekday === 'Saturday' || local.weekday === 'Sunday';
        return !wantedDay || wantedDay === (weekend ? 'weekend' : 'weekday') || wantedDay === lower(local.weekday);
      };
      const firstHour = from_hour ?? 0;
      const endHour = to_hour ?? 24;
      const inHours = (trip) => {
        if (firstHour === 0 && endHour === 24) return true;
        // to_hour is the hour to stop before, so equal hours hold no time at all.
        if (firstHour === endHour) return false;
        const hour = tripLocalHour(trip, zone);
        if (hour === null) return false;
        return firstHour < endHour ? hour >= firstHour && hour < endHour : hour >= firstHour || hour < endHour;
      };
      const beforeExit = rides.filter((trip) => onDay(trip) && inHours(trip) && onAgency(agency)(trip) && onRoute(route)(trip) &&
        (!direction || lower(trip.direction) === lower(direction)) && matchesStop(trip, 'boarding', start_stop) &&
        (!stop || matchesStop(trip, 'boarding', stop) || matchesStop(trip, 'exit', stop)));
      const matches = beforeExit.filter((trip) => matchesStop(trip, 'exit', end_stop));

      const dates = tripsByDate(matches, zone);
      const days = Object.keys(dates.byDay).sort();
      // Whole days with no matching ride between two days that have one.
      const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) - 1;
      const longestBreak = days.slice(1).reduce((best, day, index) => {
        const free = daysBetween(days[index], day);
        return free > (best?.days_without || 0) ? { days_without: free, last_ride_before: days[index], next_ride: day } : best;
      }, null);
      const details = rideDetails(names);
      const listed = matches.filter(tripStartDate).sort((a, b) => tripStartDate(a) - tripStartDate(b))
        .map((trip) => () => ({ date: tripLocalDay(trip, zone).dayKey, ...details(trip) }));
      const stops = tripsByStop(matches, resolveStop);
      const topStops = (rows) => rows.slice(0, MAX_RANKED).map(([name, count]) => [names.display(name), count]);
      const byDirection = {};
      matches.forEach((trip) => {
        const heading = trip.direction || 'not recorded';
        byDirection[heading] = (byDirection[heading] || 0) + 1;
      });
      const timed = durationSummary(matches);
      const minutesByDay = {};
      finishedTrips(matches).forEach((trip) => {
        const day = tripLocalDay(trip, zone)?.dayKey;
        if (day) minutesByDay[day] = (minutesByDay[day] || 0) + trip.duration;
      });
      return {
        total: matches.length,
        // So a misspelled or unridden agency doesn't read as a plain zero.
        ...(agency && !rides.some(onAgency(agency)) ? { note: 'No ride has this agency. See get_agency_stats for the names used.' } : {}),
        ...(firstHour === endHour ? {
          hours_note: `from_hour and to_hour are both ${firstHour}, which is no time at all. ` +
            `For one hour use to_hour ${firstHour + 1}.`,
        } : {}),
        first_ride: listed[0]?.() || null,
        last_ride: listed.at(-1)?.() || null,
        ...(listed.length <= MAX_LISTED_RIDES ? { rides: listed.map((ride) => ride()) } : {}),
        days_ridden: days.length,
        busiest_days: sortedCounts(dates.byDay).slice(0, MAX_RANKED),
        // From timed rides only, like recorded_hours.
        days_with_most_recorded_minutes: sortedCounts(minutesByDay).slice(0, 3),
        by_month: Object.fromEntries(Object.entries(dates.byMonth).sort(([a], [b]) => a.localeCompare(b))),
        by_weekday: dates.byWeekday,
        longest_break: longestBreak,
        by_direction: sortedCounts(byDirection).slice(0, MAX_RANKED),
        top_routes: routesByAgency(matches).slice(0, MAX_RANKED),
        trips_without_route: tripsByRoute(matches).withoutRoute,
        top_boarding_stops: topStops(stops.boarding),
        top_exit_stops: topStops(stops.exit),
        // With an exit stop asked for: rides that fit everything else but have no exit to check.
        trips_without_exit_stop: beforeExit.filter((trip) => !exitStop(trip)).length,
        timed_trips: timed.count,
        recorded_hours: totalTripHours(matches),
        average_minutes: timed.average,
      };
    },
    get_all_time_stats: async () => {
      const trips = await allRides();
      return {
        totalTrips: trips.length,
        uniqueRoutes: countRoutes(trips),
        uniqueStops: (await ridesByStop()).all.length,
        uniqueAgencies: countAgencies(trips),
        timedTrips: finishedTrips(trips).length,
        ...firstAndLastDay(trips, zone),
      };
    },
    get_all_time_stop_stats: async () => {
      const [stops, { display }] = await Promise.all([ridesByStop(), stopNames()]);
      const top = rows => rows.slice(0, 20).map(([stop, count]) => [display(stop), count]);
      return { topBoardingStops: top(stops.boarding), topExitStops: top(stops.exit) };
    },
    get_all_time_route_stats: async () => {
      const trips = await allRides();
      const routes = tripsByRoute(trips);
      return {
        total_trips: trips.length,
        route_count: routes.routes.length,
        trips_without_route: routes.withoutRoute,
        top_routes: routesByAgency(trips).slice(0, MAX_LISTED_ROUTES),
      };
    },
    get_monthly_trip_counts: async () => {
      const trips = await allRides();
      const dates = tripsByDate(trips, zone);
      return { by_month: everyMonth(dates.byMonth), by_year: dates.byYear, ...dateTotals(trips, dates) };
    },
    get_day_of_week_stats: async () => {
      const trips = await allRides();
      const dates = tripsByDate(trips, zone);
      return { by_day_of_week: dates.byWeekday, ...dateTotals(trips, dates) };
    },
    get_unique_stops: async () => {
      const [byStop, { display }] = await Promise.all([ridesByStop(), stopNames()]);
      const stops = byStop.all.map(([stop]) => display(stop));
      return { unique_stop_count: stops.length, stops: stops.sort() };
    },
    get_busiest_weeks: async () => {
      const weeks = tripsByDate(await allRides(), zone).byWeek;
      return sortedCounts(weeks).slice(0, 5).map(([week, count]) => ({ week_starting: week, trips: count }));
    },
    get_weekday_vs_weekend_stats: async () => {
      const trips = await allRides();
      const dates = tripsByDate(trips, zone);
      const weekends = (dates.byWeekday.Saturday || 0) + (dates.byWeekday.Sunday || 0);
      const dated = trips.length - dates.withoutDate;
      return { weekdays: dated - weekends, weekends, ...dateTotals(trips, dates) };
    },
    get_average_trip_duration: async ({ route, agency }) => {
      const trips = (await allRides())
        .filter(onRoute(route))
        .filter(onAgency(agency));
      const timed = durationSummary(trips);
      const lasting = (minutes) => finishedTrips(trips).filter((trip) => trip.duration === minutes)
        .sort((a, b) => tripStartDate(b) - tripStartDate(a));
      const longest = lasting(timed.longest);
      const shortest = lasting(timed.shortest);
      const { label, short } = longest.length ? await stopNames() : {};
      const stopName = (trip, side) => {
        const stop = label(trip, side);
        return stop ? short(stop.label) : null;
      };
      const named = (trip) => ({
        date: tripLocalDay(trip, zone)?.dayKey || null,
        agency: tripAgency(trip) || null,
        route: trip.route || null,
        from: stopName(trip, 'boarding'),
        to: stopName(trip, 'exit'),
      });
      return {
        average_minutes: timed.average,
        longest_minutes: timed.longest,
        longest_trip_count: longest.length,
        longest_trips: longest.slice(0, 5).map(named),
        shortest_minutes: timed.shortest,
        shortest_trip_count: shortest.length,
        shortest_trips: shortest.slice(0, 5).map(named),
        timed_trips: timed.count,
        total_trips: trips.length,
        ...(route ? { routes_counted: savedRouteLabels(trips).slice(0, MAX_LISTED_ROUTES) } : {}),
      };
    },
    get_stop_pair_stats: async ({ start_stop, end_stop }) => {
      const [trips, matchesStop] = await Promise.all([allRides(), stopMatcher()]);
      const matches = trips.filter((trip) =>
        matchesStop(trip, 'boarding', start_stop) && matchesStop(trip, 'exit', end_stop));
      const timed = durationSummary(matches);

      return {
        total: matches.length,
        ...(end_stop ? {
          trips_without_exit_stop: trips.filter((trip) => matchesStop(trip, 'boarding', start_stop) && !exitStop(trip)).length,
        } : {}),
        by_day_of_week: tripsByDate(matches, zone).byWeekday,
        timed_trips: timed.count,
        // Individual run times only while the list is short.
        run_times_minutes: timed.count <= MAX_LISTED_RUN_TIMES ? timed.minutes : null,
        avg_duration_minutes: timed.average,
        min_duration_minutes: timed.shortest,
        max_duration_minutes: timed.longest,
      };
    },
    get_riding_streak: async () => {
      const streaks = ridingStreaks(await allRides(), zone);
      return {
        longest_streak_days: streaks.longest,
        longest_streak_start: streaks.longestStart || null,
        longest_streak_end: streaks.longestEnd || null,
        current_streak_days: streaks.current,
        days_ridden: streaks.daysRidden,
      };
    },
    get_route_stats_for_period: async ({ start_date, end_date, agency }) => {
      const trips = (await ridesInPeriod(start_date, end_date)).filter(onAgency(agency));
      return Object.fromEntries(routesByAgency(trips));
    },
    get_time_of_day_stats: async ({ start_date, end_date }) => {
      const trips = await ridesInPeriod(start_date, end_date);
      const byHour = Object.fromEntries(Array.from({ length: 24 }, (_, hour) => [`${String(hour).padStart(2, '0')}h`, 0]));
      let withoutDate = 0;
      trips.forEach((trip) => {
        const hour = tripLocalHour(trip, zone);
        if (hour === null) withoutDate++;
        else byHour[`${String(hour).padStart(2, '0')}h`]++;
      });
      return { by_hour: byHour, ...dateTotals(trips, { withoutDate }) };
    },
    get_agency_stats: async ({ start_date, end_date }) => {
      const allTime = start_date == null && end_date == null;
      const trips = await ridesInPeriod(start_date, end_date);
      const agencies = tripsByAgency(trips);
      return {
        period: allTime ? 'all time' : { start_date, end_date },
        total_trips: trips.length,
        agency_count: agencies.counts.length,
        trips_by_agency: agencies.counts,
        trips_without_agency: agencies.withoutAgency,
      };
    },
    get_trips_for_date_range: async ({ start_date, end_date }) => {
      const trips = await ridesBetween(start_date, end_date);
      return { start_date, end_date, count: trips.length };
    },
    get_trips_for_date: async ({ date }) => {
      const trips = await ridesBetween(date, date);
      return { date, count: trips.length };
    },
    get_trip_details_for_date: async ({ date }) => {
      const [dayRides, names] = await Promise.all([ridesBetween(date, date), stopNames()]);
      const trips = dayRides.sort((a, b) => tripStartDate(a) - tripStartDate(b)).map(rideDetails(names));
      return { date, trips };
    },
    get_day_of_week_stats_for_year: async ({ year: rawYear }) => {
      const year = parseInt(rawYear, 10);
      const trips = (await allRides()).filter((trip) => tripLocalDay(trip, zone)?.year === year);
      return { year, by_day_of_week: tripsByDate(trips, zone).byWeekday, total_trips: trips.length };
    },
  };

  return toolExecutors;
}

const ASK_SYSTEM_PROMPT = `You answer questions for TransitStats, a personal transit trip tracker.
Each reply is sent to the rider as a single SMS text message.

These rules apply to every reply, including when the message is a greeting, a test, a trip log,
or anything else that is not a real question:
- Keep the whole reply under 300 characters.
- Plain text only. No markdown or formatting characters: no asterisks, underscores for emphasis,
  backticks, headings, bullet points or numbered lists.
- Never write in the first person. The reply must not contain "I", "I'm", "I've", "I'll", "me",
  "we" or "us". Do not introduce yourself or describe what you can do. Address the rider as "you"
  and state the answer directly, e.g. "12 trips on Fridays."
- When something can't be answered, say so without first person, e.g. "That isn't in your trip
  data." or "No trips found for that date." Never "I can't" or "I couldn't".
- When the tools and the data provided do not hold what the question needs, say that it is not
  available in one short sentence. Do not estimate, guess or infer an answer from other fields
  such as stop names or route numbers.
- When the message is not a question about the rider's trips, reply briefly that questions about
  your trips can be answered, and suggest topics rather than quoting a sample question,
  e.g. "Try asking about trips last week or your top route."
- Trip counts cover every logged trip. Durations come only from trips with a recorded duration,
  so a duration answer names how many trips it covers, e.g. "Average 18 min across 1,116 timed
  trips." Never present the timed-trip number as the total number of trips.
- Be concise and friendly.`;

/**
 * Use Claude to answer a natural-language question given aggregated trip stats,
 * using tools to search the user's own trips if needed.
 * @param {string} userId - User identifier
 * @param {string} question - User question
 * @param {Array} recentTrips - Most recent 200 trips (raw)
 * @param {object} stats - Aggregated stats for the recent 200 trips
 * @param {Array} conversationHistory - Recent Q&A turns [{ role, text }]
 * @returns {Promise<string>} AI answer
 */
async function answerQueryWithClaude(
  userId,
  question,
  recentTrips,
  stats,
  conversationHistory = [],
  timezone = 'America/Toronto',
  traceId = null
) {
  const apiKey = anthropicApiKey.value();
  if (!apiKey) return 'AI unavailable right now.';

  const { getFirestore } = require('firebase-admin/firestore');
  const db = getFirestore();
  const toolExecutors = buildQueryToolExecutors(db, userId, timezone);

  const today = new Date().toLocaleDateString('en-CA', { timeZone: timezone });
  const introPrompt = `Answer the question below using the rider's personal transit data.

You have access to the most recent 200 trips spanning ${stats.windowStart || '?'} to ${stats.windowEnd || today}:
- Window size (NOT a date-filtered count): ${stats.total} trips
- Top 5 routes in window: ${JSON.stringify(stats.routeStats.slice(0, 5))}
- Top stop pairs: ${JSON.stringify(stats.pairStats.slice(0, 5))}
- Trips by day of week in window: ${JSON.stringify(stats.dayOfWeek || {})}
- Stops visited recently: ${stats.allStops?.join(', ')}
${stats.total ? '' : `- This window holds no logged trips, but the rider may have imported rides, which the tools count. CALL a tool for every count instead of answering that there are no trips.
`}
IMPORTANT:
- "Window size" is NOT the answer to any date-scoped question. For a specific date, "yesterday", "this week", "last month", "this year", or any other period, CALL a tool (get_trips_for_date, get_trips_for_date_range or get_monthly_trip_counts). Never count trips for a date or period from the figures above.
- If the question asks about dates outside ${stats.windowStart || '?'}–${stats.windowEnd || today}, or asks for all-time stats, CALL the appropriate tool. NEVER guess!

Today's date: ${today}
Question: "${question}"`;

  // Earlier turns are stored as { role: 'user' | 'model', text }. Claude calls the
  // second role "assistant" and needs the conversation to open with a user turn.
  const history = conversationHistory
    .filter((turn) => turn && typeof turn.text === 'string' && turn.text.trim())
    .map((turn) => ({ role: turn.role === 'user' ? 'user' : 'assistant', content: turn.text }));
  while (history.length && history[0].role !== 'user') history.shift();

  const messages = [...history, { role: 'user', content: introPrompt }];

  // One deadline for the whole question: each request gets at most the time
  // left, and anything still running when it passes is cancelled.
  const deadline = Date.now() + ASK_DEADLINE_MS;
  const deadlineAbort = new AbortController();
  const deadlineTimer = setTimeout(() => deadlineAbort.abort(), ASK_DEADLINE_MS);

  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const lastRound = round === MAX_TOOL_ROUNDS;
      const remainingMs = deadline - Date.now();
      if (remainingMs < ASK_MIN_REQUEST_MS) {
        logger.error('Claude ASK ran out of time', { rounds: round }, traceId);
        return ASK_FAILED;
      }
      const message = await getClient(apiKey).messages.create({
        model: CLAUDE_MODEL,
        max_tokens: MAX_TOKENS_ASK,
        output_config: { effort: CLAUDE_EFFORT },
        system: ASK_SYSTEM_PROMPT,
        tools: QUERY_TOOLS,
        // After the last allowed tool round the model must answer with what it has.
        ...(lastRound ? { tool_choice: { type: 'none' } } : {}),
        messages,
      }, {
        timeout: Math.min(ASK_ATTEMPT_TIMEOUT_MS, remainingMs),
        maxRetries: 1,
        signal: deadlineAbort.signal,
      });

      if (message.stop_reason !== 'tool_use') {
        return finishedText(message, 'ask', traceId) || ASK_FAILED;
      }

      const calls = message.content.filter((block) => block.type === 'tool_use');
      if (lastRound || calls.length === 0) {
        logger.error('Claude ASK tool loop did not finish', { rounds: round }, traceId);
        return ASK_FAILED;
      }

      // Echo the assistant turn back unchanged, then answer every tool call from
      // this turn in a single user message.
      messages.push({ role: 'assistant', content: message.content });
      const results = await Promise.all(calls.map(async (call) => {
        const executor = Object.hasOwn(toolExecutors, call.name) ? toolExecutors[call.name] : null;
        if (!executor) {
          return { type: 'tool_result', tool_use_id: call.id, content: 'Tool not found', is_error: true };
        }
        // One bad argument fails only that call: the model sees the error and can retry.
        try {
          const data = await executor(call.input || {});
          return { type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(data) };
        } catch (toolError) {
          logger.error('Claude ASK tool failed', { tool: call.name, error: toolError.message }, traceId);
          const hint = toolError.message === DATE_ERROR ? ` ${DATE_ERROR}` : '';
          return {
            type: 'tool_result',
            tool_use_id: call.id,
            content: `Tool call failed. Check the arguments and try again.${hint}`,
            is_error: true,
          };
        }
      }));
      messages.push({ role: 'user', content: results });
    }
    return ASK_FAILED;
  } catch (err) {
    logger.error('Claude Tooling Error', {
      kind: claudeErrorKind(err), error: err.message, stack: err.stack,
    }, traceId);
    return ASK_FAILED;
  } finally {
    clearTimeout(deadlineTimer);
  }
}

module.exports = {
  answerQueryWithClaude,
  buildQueryToolExecutors,
  QUERY_TOOLS,
  loadAskStopResolver,
  ASK_PRESTO_FIELDS,
};
