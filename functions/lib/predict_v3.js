/**
 * TransitStats Prediction Engine V3 (Heuristic Voting)
 *
 * Runs in parallel with V4 and V5 (Shadow Mode).
 * Uses weighted voting over historical trips with recency, time, day, and sequence signals.
 *
 * History:
 *   v1 - Additive point scoring across 5 signals (location, sequence, time, day, frequency).
 *   v2 - Stop-first filtering with multiplicative weighted voting.
 *   v3 - Stop canonicalization, distance-based day similarity, trip validity filter.
 *   topology filter - Post-inference for subway/LRT end stop predictions.
 *   v3.5 - End-stop backoff tiers (route, stop, agency) when no exact route+stop history,
 *          library stops with direction words are valid, 500-trip history window.
 *   v3.6 - Confidence is scaled by sample size, n / (n + 2) for n voting trips, so a guess
 *          backed by one past trip tops out at 33 instead of 100. Ranking is unchanged.
 */

let _topology = null;
try { _topology = require('./topology.json'); } catch (e) { /* topology filter disabled */ }

const { NetworkEngine } = require('./network');
const { canonicalAgency } = require('./agency-aliases');
const { normalizeStopName } = require('./stop-names');
const TopologyConstraints = require('./topology-constraints');

// Normalized stop name -> [{ canonical, agencies }] in library order, keyed by stops-library array.
const _stopIndexByLibrary = new WeakMap();
const _EMPTY_LIBRARY = [];

const PredictionEngineV3 = {
  VERSION: '3.6.0',

  CONFIG: {
    TIME_SIGMA_HOURS: 1.5,
    DECAY_HALFLIFE_RIDES: 100, // rides on same agency at which a trip's weight halves
    SEQUENCE_WINDOW_HOURS: 3,
    SEQUENCE_BOOST: 1.5,
    // 3.5.0: a library stop name containing a direction word is a real stop, not a bad parse.
    LIBRARY_STOPS_VALID: true,
    // 3.5.0: when no past trip matches route + boarding stop, back off to the same route from
    // any boarding stop, then the same boarding stop on any route, then the whole agency.
    BACKOFF: true,
    BACKOFF_ORDER: ['route', 'stop', 'agency'],
    BACKOFF_CONFIDENCE: { route: 0.6, stop: 0.5, agency: 0.3 },
    // 3.6.0: end-stop confidence is multiplied by n / (n + SAMPLE_PRIOR_TRIPS), where n is the
    // number of past trips that voted. Before this, one matching trip meant confidence 100, and
    // 3.5.0 guesses rated 100 were right about 2 times in 3 (1 in 2 when backed by one trip).
    // 2 was fitted on a replay of Ryan's 2026 trips (ml/EVAL.md). 0 turns the scaling off.
    SAMPLE_PRIOR_TRIPS: 2,
  },

  /**
   * Stops library used for name canonicalization.
   * Each entry: { name: string, aliases: string[] }
   */
  stopsLibrary: [],

  /**
   * Learned network graph for the current trip's route/agency.
   * Set before calling guessEndStop / guessTopEndStops.
   * When set, used to narrow end-stop candidates inside authoritative
   * topology/GTFS-derived constraints.
   */
  networkGraph: null,

  /**
   * Guess the next route given the current stop and time.
   * @param {Array} history - Completed trips (should exclude the trip being evaluated)
   * @param {Object} context - { stopName, time, routesAtStop?, lastEndStopName?, agency? }
   *   routesAtStop: optional array of routeShortNames known to serve this stop.
   *   lastEndStopName: optional name of the stop where the user just finished a trip.
   * @returns {Object|null} { route, direction, stop, confidence, version }
   */
  guess: function (history, context) {
    if (!history || history.length === 0) return null;

    const now = context.time instanceof Date ? context.time : new Date(context.time);
    const stopName = context.stopName ? context.stopName.trim().toLowerCase() : null;

    let candidates = stopName
      ? history.filter(t => this._isValidTrip(t) && this._stopMatch(t.startStopName, stopName, t.agency, context.agency))
      : history.filter(t => this._isValidTrip(t));

    if (context.agency) {
      candidates = candidates.filter(t => this._sameAgency(t.agency, context.agency));
    }

    if (candidates.length === 0) return null;

    if (context.routesAtStop && context.routesAtStop.length > 0) {
      const validFamilies = new Set(context.routesAtStop.map(r => this.baseRoute(r.toString())));
      const filtered = candidates.filter(t => validFamilies.has(this.baseRoute(t.route)));
      if (filtered.length > 0) candidates = filtered;
    }

    // Determine sequence context
    const lastRecentTrip = context.lastEndStopName ? null : this._getLastRecentTrip(history, now);
    const atTransferPoint = context.lastEndStopName
      ? this._stopMatch(context.lastEndStopName, stopName, context.agency)
      : (lastRecentTrip && this._stopMatch(lastRecentTrip.endStopName, stopName, lastRecentTrip.agency, context.agency));

    const ridesAfterMap = this._computeRidesAfter(history);

    const votes = {};
    let totalWeight = 0;

    for (const trip of candidates) {
      const tripTime = trip.startTime && trip.startTime.toDate
        ? trip.startTime.toDate()
        : new Date(trip.startTime);

      const normDir = this._normalizeDirection(trip.direction);
      // Group by route family so 510, 510a, 510b pool votes rather than splitting signal.
      const family = this.baseRoute(trip.route);
      const key = `${family}|${normDir || ''}`;
      const weight =
        this._recencyWeight(ridesAfterMap.get(trip) || 0) *
        this._timeSimilarity(now, tripTime) *
        this._daySimilarity(now.getDay(), tripTime.getDay()) *
        (atTransferPoint ? this.CONFIG.SEQUENCE_BOOST : 1.0);

      if (!votes[key]) {
        votes[key] = {
          family,
          direction: normDir || null,
          stop: trip.startStopName,
          weight: 0,
          specificRoutes: {},
        };
      }
      votes[key].weight += weight;
      totalWeight += weight;
      const routeKey = trip.route.toString().trim();
      votes[key].specificRoutes[routeKey] = (votes[key].specificRoutes[routeKey] || 0) + weight;
    }

    if (totalWeight === 0) return null;

    const sorted = Object.values(votes).sort((a, b) => b.weight - a.weight);
    const top = sorted[0];

    const bestSpecific = Object.entries(top.specificRoutes)
      .sort((a, b) => b[1] - a[1])[0][0];

    return {
      route: bestSpecific,
      routeFamily: top.family,
      direction: top.direction,
      stop: top.stop,
      confidence: Math.round((top.weight / totalWeight) * 100),
      version: this.VERSION,
    };
  },

  /**
   * Predict the most likely exit stop given a known route and boarding stop.
   * @param {Array} history - Completed trips
   * @param {Object} context - { route, startStopName, direction, time, duration?, lastEndStopName? }
   * @returns {Object|null} { stop, confidence, version }
   */
  guessEndStop: function (history, context) {
    const top = this.guessTopEndStops(history, context, 1);
    return top.length > 0 ? top[0] : null;
  },

  /**
   * Return the top N predicted exit stops, ranked by weight.
   * Same voting logic as guessEndStop but returns an array.
   * @param {Array} history - Completed trips
   * @param {Object} context - { route, startStopName, direction, time, duration?, lastEndStopName? }
   * @param {number} topN - Number of predictions to return (default 3)
   * @returns {Array} Array of { stop, confidence, version }, highest confidence first
   */
  guessTopEndStops: function (history, context, topN = 3) {
    if (!history || history.length === 0) return [];

    const now = context.time instanceof Date ? context.time : new Date(context.time);
    const routeFamily = this.baseRoute(context.route);
    const normDir = context.direction ? this._normalizeDirection(context.direction) : null;
    const startStopName = context.startStopName ? context.startStopName.trim().toLowerCase() : null;

    // Every tier votes over valid, same-agency trips that have an end stop.
    const pool = history.filter(t => {
      if (!this._isValidTrip(t)) return false;
      if (!t.endStopName) return false;
      if (context.agency && !this._sameAgency(t.agency, context.agency)) return false;
      return true;
    });

    const sameStart = t => this._stopMatch(t.startStopName, startStopName, t.agency, context.agency);
    const sameFamily = t => this.baseRoute(t.route) === routeFamily;
    const preferDirection = list => {
      if (!normDir) return list;
      const withDir = list.filter(t => {
        const tDir = this._normalizeDirection(t.direction);
        return !tDir || tDir === normDir;
      });
      return withDir.length > 0 ? withDir : list;
    };
    const notBoardingStop = t => !this._stopMatch(t.endStopName, startStopName, t.agency, context.agency);

    // Tier 1 (exact, the only tier before 3.5.0): same route family from the same boarding stop.
    // Backoff tiers fill in only when an earlier tier has no topology-legal candidates, so
    // exact-tier predictions are unchanged. Confidence is scaled down per tier.
    const tiers = [{ tier: 'exact', select: () => preferDirection(pool.filter(t => sameFamily(t) && sameStart(t))) }];
    if (this.CONFIG.BACKOFF) {
      const backoff = {
        route: () => preferDirection(pool.filter(t => sameFamily(t) && notBoardingStop(t))),
        stop: () => preferDirection(pool.filter(t => sameStart(t) && notBoardingStop(t))),
        agency: () => pool.filter(notBoardingStop),
      };
      for (const tier of this.CONFIG.BACKOFF_ORDER) tiers.push({ tier, select: backoff[tier] });
    }

    let atTransferPoint = null;
    let ridesAfterMap = null;
    for (const { tier, select } of tiers) {
      let candidates = select();
      if (candidates.length === 0) continue;
      // Pre-filter: remove trips that ended at a physically impossible stop.
      candidates = this._preFilterCandidatesByTopology(candidates, context.route, startStopName, context.direction, context.agency);
      if (candidates.length === 0) continue;

      if (atTransferPoint === null) {
        // Determine sequence context
        const lastRecent = context.lastEndStopName ? null : this._getLastRecentTrip(history, now);
        atTransferPoint = context.lastEndStopName
          ? this._stopMatch(context.lastEndStopName, startStopName, context.agency)
          : !!(lastRecent && this._stopMatch(lastRecent.endStopName, startStopName, lastRecent.agency, context.agency));
        ridesAfterMap = this._computeRidesAfter(history);
      }

      const ranked = this._voteEndStops(candidates, context, now, atTransferPoint, ridesAfterMap);
      if (ranked.length === 0) continue;
      const scale = (tier === 'exact' ? 1 : this.CONFIG.BACKOFF_CONFIDENCE[tier]) *
        this._sampleSizeFactor(candidates.length);
      return ranked.slice(0, topN).map(v => ({
        stop: v.stop,
        confidence: Math.round(v.share * 100 * scale),
        tier,
        version: this.VERSION,
      }));
    }
    return [];
  },

  /**
   * Shrinks confidence for guesses backed by few past trips: n / (n + SAMPLE_PRIOR_TRIPS).
   * One factor per guess list, so the order of the guesses never changes.
   */
  _sampleSizeFactor: function (n) {
    const k = this.CONFIG.SAMPLE_PRIOR_TRIPS || 0;
    return n > 0 ? n / (n + k) : 0;
  },

  /**
   * Weighted vote over candidate trips' end stops. Returns [{ stop, share }] best first.
   */
  _voteEndStops: function (candidates, context, now, atTransferPoint, ridesAfterMap) {
    const votes = {};
    let totalWeight = 0;

    for (const trip of candidates) {
      const tripTime = trip.startTime && trip.startTime.toDate
        ? trip.startTime.toDate()
        : new Date(trip.startTime);

      const weight =
        this._recencyWeight(ridesAfterMap.get(trip) || 0) *
        this._timeSimilarity(now, tripTime) *
        this._daySimilarity(now.getDay(), tripTime.getDay()) *
        (context.duration && trip.duration ? this._durationSimilarity(context.duration, trip.duration) : 1.0) *
        (atTransferPoint ? this.CONFIG.SEQUENCE_BOOST : 1.0);

      const key = this._canonicalizeStop(trip.endStopName, trip.agency || context.agency);
      if (!votes[key]) votes[key] = { stop: trip.endStopName, weight: 0 };
      votes[key].weight += weight;
      totalWeight += weight;
    }

    if (totalWeight === 0) return [];

    return Object.values(votes)
      .sort((a, b) => b.weight - a.weight)
      .map(v => ({ stop: v.stop, share: v.weight / totalWeight }));
  },

  /**
   * Extract the base route number from a numeric variant like "510a", "510b", "510 Shuttle".
   * Only strips suffixes when the route starts with a digit, so numeric routes pool correctly
   * ("510a" → "510", "52g" → "52") while word-based routes like "Line 1" are left as-is.
   */
  baseRoute: function (route) {
    const s = route.toString().trim();
    // Only strip suffixes if it starts with a digit. 
    // This allows pooling "510a" and "510 Shuttle" into data for "510".
    if (!/^\d/.test(s)) return s;
    const match = s.match(/^\d+/);
    return match ? match[0] : s;
  },

  _normalizeDirection: function (dir) {
    if (!dir) return null;
    const d = dir.toString().toLowerCase().replace(/bound$/i, '').trim();
    if (d === 'n' || d === 'nb' || d === 'north') return 'Northbound';
    if (d === 's' || d === 'sb' || d === 'south') return 'Southbound';
    if (d === 'e' || d === 'eb' || d === 'east' || d === 'eastward') return 'Eastbound';
    if (d === 'w' || d === 'wb' || d === 'west') return 'Westbound';
    return dir.trim();
  },

  /**
   * Returns false for trips with obviously malformed data (bad SMS parses, sentence-as-stop-name, etc.)
   */
  _isValidTrip: function (trip) {
    const stop = trip.startStopName || trip.startStop;
    const route = trip.route;
    if (!stop || !route) return false;

    const stopStr = stop.toString();
    if (stopStr.length > 60) return false;
    const sentenceWords = /\b(i'm|i am|just|boarded|headed|northbound|southbound|eastbound|westbound)\b/i;
    // Real stops can carry a direction word (e.g. a "... Northbound Platform" entry), so a name
    // found in the stops library is never treated as a bad sentence parse.
    if (sentenceWords.test(stopStr) && !(this.CONFIG.LIBRARY_STOPS_VALID && this._isLibraryStop(stopStr))) return false;

    const routeStr = route.toString().trim();
    if (routeStr.length <= 4 && !/\d/.test(routeStr) && !/^line\s*\d/i.test(routeStr)) return false;

    return true;
  },

  // The shared stop-name rule (js/shared/stop-names.js), the same one ML features and the weekly
  // gate use, so live grading and the gate agree on which spellings are one stop (RYN-541).
  _normStopName: function (name) {
    return normalizeStopName(name);
  },

  /**
   * Normalized name/alias -> every library entry that lists it, in library order, as
   * [{ canonical, agencies }]. Rebuilt whenever stopsLibrary is replaced. The same name can
   * belong to stops at different agencies (TTC and LA Metro both have a "Union Station"), so
   * lookups pick by agency in _lookupStop rather than taking the first entry.
   */
  _stopIndex: function () {
    // Cached per library array (not on the engine), so per-request engines built with
    // Object.create share one index for the same library and never write shared state.
    const library = this.stopsLibrary || _EMPTY_LIBRARY;
    let index = _stopIndexByLibrary.get(library);
    if (!index) {
      index = new Map();
      for (const s of library) {
        if (!s || !s.name) continue;
        const entry = {
          canonical: this._normStopName(s.name),
          agencies: new Set([s.agency, ...(s.agencies || [])].filter(Boolean).map(a => this._agencyKey(a))),
        };
        const seen = new Set();
        for (const c of [s.name, ...(s.aliases || [])]) {
          if (!c) continue;
          const key = this._normStopName(c);
          if (seen.has(key)) continue;
          seen.add(key);
          if (!index.has(key)) index.set(key, []);
          index.get(key).push(entry);
        }
      }
      _stopIndexByLibrary.set(library, index);
    }
    return index;
  },

  /**
   * True when the name (or one of its aliases) is an entry in the stops library.
   */
  _isLibraryStop: function (name) {
    if (!name) return false;
    return this._stopIndex().has(this._normStopName(name.toString()));
  },

  _agencyKey: function (agency) {
    return canonicalAgency(agency.toString()).toLowerCase();
  },

  /**
   * Library entry for a normalized name: the first one at the given agency, or, when that agency
   * has no stop by this name (or the agency is unknown), the first entry at any agency.
   */
  _lookupStop: function (key, agency) {
    const entries = this._stopIndex().get(key);
    if (!entries) return null;
    if (agency) {
      const want = this._agencyKey(agency);
      const own = entries.find(e => e.agencies.has(want));
      if (own) return own;
    }
    return entries[0];
  },

  /**
   * Resolve a stop name to its canonical form using the stops library, preferring a stop at
   * the trip's agency so a name shared across agencies (e.g. "Union Station") stays local.
   */
  _canonicalizeStop: function (name, agency) {
    if (!name) return null;
    const lower = this._normStopName(name);
    const entry = this._lookupStop(lower, agency);
    return entry ? entry.canonical : lower;
  },

  /**
   * Same stop after canonicalization. agencyA/agencyB are the agencies of the trips each name
   * came from; agencyB defaults to agencyA.
   */
  _stopMatch: function (a, b, agencyA, agencyB) {
    if (!a || !b) return false;
    return this._canonicalizeStop(a, agencyA) === this._canonicalizeStop(b, agencyB ?? agencyA);
  },

  _sameAgency: function (a, b) {
    return a != null && b != null && a.toString().trim().toLowerCase() === b.toString().trim().toLowerCase();
  },

  // Pre-compute per-trip ride counts: for each trip, how many same-agency
  // trips occurred after it. O(n) single pass from newest to oldest.
  _computeRidesAfter: function (history) {
    const sorted = [...history].sort((a, b) => {
      const ta = a.startTime?.toDate ? a.startTime.toDate() : new Date(a.startTime || 0);
      const tb = b.startTime?.toDate ? b.startTime.toDate() : new Date(b.startTime || 0);
      return ta - tb;
    });
    const agencyCount = {};
    const ridesAfter = new Map();
    for (let i = sorted.length - 1; i >= 0; i--) {
      const trip = sorted[i];
      const agency = trip.agency || 'unknown';
      ridesAfter.set(trip, agencyCount[agency] || 0);
      agencyCount[agency] = (agencyCount[agency] || 0) + 1;
    }
    return ridesAfter;
  },

  _recencyWeight: function (ridesAfter) {
    const lambda = Math.log(2) / this.CONFIG.DECAY_HALFLIFE_RIDES;
    return Math.exp(-lambda * ridesAfter);
  },

  _timeSimilarity: function (now, tripTime) {
    const nowHour = now.getHours() + now.getMinutes() / 60;
    const tripHour = tripTime.getHours() + tripTime.getMinutes() / 60;
    let diff = Math.abs(nowHour - tripHour);
    if (diff > 12) diff = 24 - diff;
    return Math.exp(-(diff ** 2) / (2 * this.CONFIG.TIME_SIGMA_HOURS ** 2));
  },

  _daySimilarity: function (nowDay, tripDay) {
    if (nowDay === tripDay) return 1.0;
    const isWeekend = d => d === 0 || d === 6;
    const nowIsWeekend = isWeekend(nowDay);
    const tripIsWeekend = isWeekend(tripDay);
    if (nowIsWeekend !== tripIsWeekend) return 0.1;
    if (nowIsWeekend) return 0.7;
    // Both weekdays: closer days score higher
    const dist = Math.abs(nowDay - tripDay); // 1–4
    return 1.0 - dist * 0.15;
  },

  _durationSimilarity: function (actualMinutes, pastMinutes) {
    const diff = Math.abs(actualMinutes - pastMinutes);
    return Math.exp(-(diff * diff) / (2 * 25)); // sigma = 5 minutes
  },

  _getLastRecentTrip: function (history, now) {
    return history.find(t => {
      if (!t.endTime) return false;
      const end = t.endTime.toDate ? t.endTime.toDate() : new Date(t.endTime);
      const hoursSince = (now - end) / (1000 * 60 * 60);
      return hoursSince > 0 && hoursSince < this.CONFIG.SEQUENCE_WINDOW_HOURS;
    });
  },

  /**
   * Pre-filter historical trip candidates to only those that ended at a topologically valid stop.
   * Called before voting so the model never scores impossible destinations.
   * Falls back to the unfiltered array if topology doesn't cover this route/stop/direction.
   * @param {Array} candidates - Trip objects with endStopName
   * @param {string} route
   * @param {string} boardingStop
   * @param {string} direction
   * @param {string} [agency] - the trip's agency, for stop-name canonicalization
   * @returns {Array}
   */
  _preFilterCandidatesByTopology: function (candidates, route, boardingStop, direction, agency) {
    if (!boardingStop || !direction) return candidates;

    const constraint = this.getEndStopConstraint({ route, startStopName: boardingStop, direction, agency });
    if (constraint.source === 'topology' || constraint.source === 'topology+network') {
      candidates = TopologyConstraints.filterCandidatesByConstraint(candidates, constraint, {
        canonicalizeStop: name => this._canonicalizeStop(name, agency),
        getStopName: t => t.endStopName,
      });
    }

    if (constraint.source === 'network' || constraint.source === 'topology+network') {
      const filtered = NetworkEngine.filterCandidates(candidates, this.networkGraph, boardingStop, direction);
      candidates = filtered !== null
        ? TopologyConstraints.filterCandidatesByPlatform(filtered, _topology, route, direction, {
          agency,
          baseRoute: this.baseRoute.bind(this),
          getStopName: t => t.endStopName,
        })
        : candidates;
    }

    return candidates;
  },

  /**
   * Filter predicted end stops to only those that are directionally valid per subway topology.
   * Only applies to linear lines (2, 4, 5). Line 1 excluded — U-shape.
   * Falls back to unfiltered array if topology doesn't cover this route/stop.
   * @param {Array} candidates - Array of { stop, weight, ... }
   * @param {string} route
   * @param {string} boardingStop
   * @param {string} direction
   * @returns {Array}
   */
  _applyTopologyFilter: function (candidates, route, boardingStop, direction, agency) {
    const constraint = this.getEndStopConstraint({ route, startStopName: boardingStop, direction, agency });
    if (constraint.source !== 'topology' || !constraint.legalStops) return candidates;
    return TopologyConstraints.filterCandidatesByConstraint(candidates, constraint, {
      canonicalizeStop: name => this._canonicalizeStop(name, agency),
      getStopName: c => c.stop,
    });
  },

  /**
   * Describe the physical destination constraint for a given boarding context.
   * Returns the source that would constrain predictions and the legal downstream
   * stop set when that source is authoritative.
   *
   * @param {Object} context - { route, startStopName, direction, agency? }
   * @returns {{source: string, legalStops: Set<string>|null, routeCovered?: boolean}}
   */
  getEndStopConstraint: function (context) {
    const boardingStop = context?.startStopName;
    const direction = context?.direction;
    const route = context?.route;
    if (!boardingStop || !direction || !route) return { source: 'none', legalStops: null };

    const normDir = this._normalizeDirection(direction);
    if (!normDir) return { source: 'none', legalStops: null };

    const topologyConstraint = TopologyConstraints.getConstraint(_topology, { route, startStopName: boardingStop, direction }, {
      agency: context.agency,
      baseRoute: this.baseRoute.bind(this),
      canonicalizeStop: name => this._canonicalizeStop(name, context.agency),
    });

    if (this.networkGraph) {
      const augGraph = NetworkEngine.withTransitiveEdges(this.networkGraph);
      const reachable = NetworkEngine.getReachableStops(augGraph, boardingStop, normDir);
      if (reachable) {
        if (topologyConstraint.source === 'topology') {
          return { ...topologyConstraint, source: 'topology+network', networkStops: reachable };
        }
        return { source: 'network', legalStops: reachable, routeCovered: true };
      }
    }

    return topologyConstraint;
  },

};

module.exports = { PredictionEngineV3 };
