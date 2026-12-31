// GENERATED from js/shared/agency-timezones.js by scripts/sync-shared.mjs. Do not edit.
// Where each agency runs: its country, time zone and a point to work out sunset from. Shared by the
// web app and the Cloud Functions (functions/lib/agency-timezones.js is generated from this file by
// scripts/sync-shared.mjs).
const { agencyKey } = require('./agency-aliases');

// Points [lat, lng]. Agencies close enough to share a sunset share one.
const TORONTO = [43.65, -79.38];
const HAMILTON = [43.26, -79.87];
const NIAGARA = [43.09, -79.08];
const MONTREAL = [45.5, -73.57];
const BUFFALO = [42.89, -78.88];
const ALBANY = [42.65, -73.75];
const NEW_YORK = [40.71, -74.0];
const PITTSBURGH = [40.44, -80.0];
const CLEVELAND = [41.5, -81.69];
const CHICAGO = [41.88, -87.63];
const DENVER = [39.74, -104.99];
const SALT_LAKE_CITY = [40.76, -111.89];
const LOS_ANGELES = [34.05, -118.24];
const SAN_DIEGO = [32.72, -117.16];
const SAN_FRANCISCO = [37.77, -122.42];
const SANTA_ROSA = [38.44, -122.71];
const SACRAMENTO = [38.58, -121.49];
const RENO = [39.53, -119.81];
const PORTLAND = [45.52, -122.68];
const SEATTLE = [47.61, -122.33];
const SPOKANE = [47.66, -117.43];
const PARIS = [48.86, 2.35];
const BARCELONA = [41.39, 2.17];
const BRUSSELS = [50.85, 4.35];
const CHARLEROI = [50.41, 4.44];

const place = (country, zone, point) => ({ country, zone, lat: point?.[0] ?? null, lng: point?.[1] ?? null });
const canada = (zone, point) => place('Canada', zone, point);
const usa = (zone, point) => place('United States', zone, point);
const ontario = (point = TORONTO) => canada('America/Toronto', point);
const quebec = () => canada('America/Toronto', MONTREAL);
const eastern = point => usa('America/New_York', point);
const pacific = point => usa('America/Los_Angeles', point);

/**
 * Keyed by canonical agency name (as stored on trips, see agency-aliases.js). The first agency
 * listed for a time zone also stands in for that zone's sunset (sunPointForZone). lat and lng are
 * null for agencies that cross the country.
 */
const AGENCIES = {
  // Ontario
  'TTC': ontario(),
  'GO Transit': ontario(),
  'MiWay': ontario(),
  'YRT': ontario(),
  'Brampton Transit': ontario(),
  'Durham Transit': ontario(),
  'HSR': ontario(HAMILTON),
  'GRT': ontario([43.45, -80.49]),
  'OC Transpo': ontario([45.42, -75.7]),
  'Oakville Transit': ontario(),
  'Burlington Transit': ontario(HAMILTON),
  'GTAA Terminal Link': ontario(),
  'Niagara Region Transit': ontario(NIAGARA),
  'Niagara Parks': ontario(NIAGARA),
  'Toronto Parks, Forestry & Recreation': ontario(),
  // Quebec
  'STM': quebec(),
  'STL': quebec(),
  'RTL': quebec(),
  'Exo': quebec(),
  'CDPQ Infra': quebec(),
  'ARTM': quebec(),
  // BC and Alberta
  'TransLink': canada('America/Vancouver', [49.28, -123.12]),
  'Calgary Transit': canada('America/Edmonton', [51.05, -114.07]),
  // National
  'VIA Rail': canada('America/Toronto', null),
  'Amtrak': eastern(null),
  // New York State, Pennsylvania and Ohio
  'NYC MTA': eastern(NEW_YORK),
  'NFTA Metro': eastern(BUFFALO),
  'CDTA': eastern(ALBANY),
  'PRT': eastern(PITTSBURGH),
  'GCRTA': eastern(CLEVELAND),
  // Chicago
  'CTA': usa('America/Chicago', CHICAGO),
  // Colorado and Utah
  'RTD': usa('America/Denver', DENVER),
  'Utah Transit Authority': usa('America/Denver', SALT_LAKE_CITY),
  'High Valley Transit': usa('America/Denver', [40.65, -111.5]),
  // LA and San Diego
  'LA Metro': pacific(LOS_ANGELES),
  'LADOT': pacific(LOS_ANGELES),
  // habit.js and ml_utils.js look AGENCY_TIMEZONE up by the name as stored, so this spelling stays.
  'Los Angeles Department of Transportation': pacific(LOS_ANGELES),
  'Big Blue Bus': pacific(LOS_ANGELES),
  'Culver CityBus': pacific(LOS_ANGELES),
  'MTS': pacific(SAN_DIEGO),
  'Flagship Cruises & Events': pacific(SAN_DIEGO),
  // SF Bay Area, North Bay, Sacramento and Reno
  'BART': pacific(SAN_FRANCISCO),
  'Muni': pacific(SAN_FRANCISCO),
  'Caltrain': pacific(SAN_FRANCISCO),
  'VTA': pacific([37.34, -121.89]),
  'AC Transit': pacific(SAN_FRANCISCO),
  'SamTrans': pacific(SAN_FRANCISCO),
  'San Francisco Bay Ferry': pacific(SAN_FRANCISCO),
  'Golden Gate Transit': pacific(SAN_FRANCISCO),
  'SMART': pacific(SANTA_ROSA),
  'Santa Rosa CityBus': pacific(SANTA_ROSA),
  'Sacramento Regional Transit': pacific(SACRAMENTO),
  'RTC Washoe': pacific(RENO),
  // Oregon and Washington
  'TriMet': pacific(PORTLAND),
  'C-Tran': pacific(PORTLAND),
  'Portland Aerial Tram': pacific(PORTLAND),
  'Portland Parks & Recreation': pacific(PORTLAND),
  'King County Metro': pacific(SEATTLE),
  'Sound Transit': pacific(SEATTLE),
  'Seattle Streetcar': pacific(SEATTLE),
  'Seattle Center Monorail': pacific(SEATTLE),
  'Community Transit': pacific([47.98, -122.2]),
  'Spokane Transit': pacific(SPOKANE),
  // France
  'RATP': place('France', 'Europe/Paris', PARIS),
  'SNCF Transilien': place('France', 'Europe/Paris', PARIS),
  // Spain
  'TMB': place('Spain', 'Europe/Madrid', BARCELONA),
  'FGC': place('Spain', 'Europe/Madrid', BARCELONA),
  'Rodalies de Catalunya': place('Spain', 'Europe/Madrid', BARCELONA),
  'TRAM Barcelona': place('Spain', 'Europe/Madrid', BARCELONA),
  'Direxis TUSGSAL': place('Spain', 'Europe/Madrid', BARCELONA),
  'Monbus i Julià': place('Spain', 'Europe/Madrid', BARCELONA),
  // Belgium
  'STIB-MIVB': place('Belgium', 'Europe/Brussels', BRUSSELS),
  'SNCB/NMBS': place('Belgium', 'Europe/Brussels', BRUSSELS),
  'TEC Charleroi': place('Belgium', 'Europe/Brussels', CHARLEROI),
};

// Each agency's time zone. The one table for every timezone decision: trip creation (db/trips.js),
// the agency timezone lookup (agency-timezone.js), the recompute after an agency correction
// (finalization.js), local-time habit/ML features (habit.js, ml_utils.js), and counting a trip
// that saved no timezone (trip-stats.js).
const AGENCY_TIMEZONE = Object.fromEntries(Object.entries(AGENCIES).map(([name, info]) => [name, info.zone]));

const AGENCIES_BY_KEY = new Map(Object.entries(AGENCIES).map(([name, info]) => [agencyKey(name), info]));

/** What the table knows about an agency, whatever its alias or capitals, or null. */
function agencyInfo(agency) {
  return (agency && AGENCIES_BY_KEY.get(agencyKey(agency))) || null;
}

/** A point { lat, lng } standing for a time zone, or null when no listed agency runs in it. */
function sunPointForZone(zone) {
  const info = Object.values(AGENCIES).find(entry => entry.zone === zone && entry.lat !== null);
  return info ? { lat: info.lat, lng: info.lng } : null;
}

/**
 * IANA timezone for an agency name, or null when the agency isn't in the table.
 * Callers keep their own fallback for null.
 * @param {string} agency
 * @returns {string|null}
 */
function timezoneForAgency(agency) {
  return agencyInfo(agency)?.zone || null;
}

module.exports = { AGENCIES, AGENCY_TIMEZONE, agencyInfo, sunPointForZone, timezoneForAgency };
