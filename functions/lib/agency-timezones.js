// GENERATED from js/shared/agency-timezones.js by scripts/sync-shared.mjs. Do not edit.
// Which time zone each agency runs in, shared by the web app and the Cloud Functions
// (functions/lib/agency-timezones.js is generated from this file by scripts/sync-shared.mjs).
const { canonicalAgency } = require('./agency-aliases');

// Maps canonical agency name (as stored on trips, see agency-aliases.js) to its IANA timezone.
// The one table for every timezone decision: trip creation (db/trips.js), the agency timezone
// lookup (agency-timezone.js), the recompute after an agency correction (finalization.js), local-time
// habit/ML features (habit.js, ml_utils.js), and counting a trip that saved no timezone
// (trip-stats.js).
const AGENCY_TIMEZONE = {
  // Ontario
  'TTC': 'America/Toronto',
  'GO Transit': 'America/Toronto',
  'MiWay': 'America/Toronto',
  'YRT': 'America/Toronto',
  'Brampton Transit': 'America/Toronto',
  'Durham Transit': 'America/Toronto',
  'HSR': 'America/Toronto',
  'GRT': 'America/Toronto',
  'OC Transpo': 'America/Toronto',
  'Oakville Transit': 'America/Toronto',
  'GTAA Terminal Link': 'America/Toronto',
  'Niagara Region Transit': 'America/Toronto',
  // Quebec
  'STM': 'America/Toronto',
  // BC
  'TransLink': 'America/Vancouver',
  // New York State and Pennsylvania
  'NYC MTA': 'America/New_York',
  'NFTA Metro': 'America/New_York',
  'PRT': 'America/New_York',
  // LA
  'LA Metro': 'America/Los_Angeles',
  'LADOT': 'America/Los_Angeles',
  'Big Blue Bus': 'America/Los_Angeles',
  'Culver CityBus': 'America/Los_Angeles',
  // SF Bay Area and North Bay
  'BART': 'America/Los_Angeles',
  'Muni': 'America/Los_Angeles',
  'Caltrain': 'America/Los_Angeles',
  'VTA': 'America/Los_Angeles',
  'AC Transit': 'America/Los_Angeles',
  'SamTrans': 'America/Los_Angeles',
  'Golden Gate Transit': 'America/Los_Angeles',
  'SMART': 'America/Los_Angeles',
  'Santa Rosa CityBus': 'America/Los_Angeles',
  'Flagship Cruises & Events': 'America/Los_Angeles',
  // San Diego
  'MTS': 'America/Los_Angeles',
  // Seattle
  'King County Metro': 'America/Los_Angeles',
  'Sound Transit': 'America/Los_Angeles',
  'Seattle Streetcar': 'America/Los_Angeles',
  // Chicago
  'CTA': 'America/Chicago',
  // Calgary
  'Calgary Transit': 'America/Edmonton',
  // Denver
  'RTD': 'America/Denver',
  // National
  'Amtrak': 'America/New_York',
  'VIA Rail': 'America/Toronto',
};

/**
 * IANA timezone for an agency name (aliases resolve to the canonical name first), or null when
 * the agency isn't in AGENCY_TIMEZONE. Callers keep their own fallback for null.
 * @param {string} agency
 * @returns {string|null}
 */
function timezoneForAgency(agency) {
  if (!agency) return null;
  return AGENCY_TIMEZONE[canonicalAgency(agency)] || null;
}

module.exports = { AGENCY_TIMEZONE, timezoneForAgency };
