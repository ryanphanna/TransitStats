/**
 * The local time zone of an Amtrak ride, from the station it was boarded at. Amtrak crosses the whole
 * country, so it has no single zone (agency-timezones.js keeps New York as the last resort).
 */
const { canonicalAgency } = require('./agency-aliases');

// Station code -> name, by time zone.
const STATIONS_BY_ZONE = {
  'America/Chicago': {
    ACD: 'Arcadia Valley', ALN: 'Alton', ALP: 'Alpine', ARK: 'Arkadelphia', ATN: 'Anniston', AUS: 'Austin',
    BAS: 'Bay St. Louis', BHM: 'Birmingham', BIX: 'Biloxi', BMT: 'Beaumont', BNL: 'Bloomington-Normal',
    BRL: 'Burlington', CBR: 'Cleburne', CBS: 'Columbus', CDL: 'Carbondale', CEN: 'Centralia',
    CHI: 'Chicago Union', CHM: 'Champaign-Urbana', CRN: 'Creston', CRV: 'Carlinville', DAL: 'Dallas',
    DDG: 'Dodge City', DLK: 'Detroit Lakes', DQN: 'Du Quoin', DRT: 'Del Rio', DVL: 'Devils Lake',
    DWT: 'Dwight', EFG: 'Effingham', FAR: 'Fargo', FMD: 'Fort Madison', FTW: 'Fort Worth', GBB: 'Galesburg',
    GCK: 'Garden City', GFK: 'Grand Forks', GLM: 'Gilman', GLN: 'Glenview', GUF: 'Gulfport', HAS: 'Hastings',
    HBG: 'Hattiesburg', HEM: 'Hermann', HLD: 'Holdrege', HMI: 'Hammond/Whiting', HMW: 'Homewood', HOP: 'Hope',
    HOS: 'Houston', HUT: 'Hutchinson', IDP: 'Independence', JEF: 'Jefferson City', JOL: 'Joliet',
    KCY: 'Kansas City', KKI: 'Kankakee', KWD: 'Kirkwood', LAP: 'La Plata', LAU: 'Laurel', LCH: 'Lake Charles',
    LCN: 'Lincoln', LEE: 'Lee\'s Summit', LFT: 'Lafayette', LNK: 'Lincoln', LRC: 'Lawrence',
    LRK: 'Little Rock', LSE: 'La Crosse', LVW: 'Longview', MAT: 'Mattoon', MCG: 'McGregor', MCK: 'McCook',
    MDT: 'Mendota', MEI: 'Meridian', MHL: 'Marshall', MIN: 'Mineola', MKA: 'Milwaukee Airport',
    MKE: 'Milwaukee', MOE: 'Mobile', MOT: 'Minot', MSP: 'St. Paul - Minneapolis Union', MTP: 'Mount Pleasant',
    MVN: 'Malvern', NEW: 'Newton', NIB: 'New Iberia', NOL: 'New Orleans', NPV: 'Naperville', OMA: 'Omaha',
    OSC: 'Osceola', OTM: 'Ottumwa', PAG: 'Pascagoula', PBF: 'Poplar Bluff', PCT: 'Princeton', PIC: 'Picayune',
    POG: 'Portage', PON: 'Pontiac', RDW: 'Red Wing', RTL: 'Rantoul', RUG: 'Rugby', SAS: 'San Antonio',
    SCD: 'St. Cloud', SCH: 'Schriever', SDL: 'Slidell', SED: 'Sedalia', SMC: 'San Marcos', SMT: 'Summit',
    SND: 'Sanderson', SPI: 'Springfield', SPL: 'Staples', STL: 'St. Louis Gateway', STN: 'Stanley',
    SVT: 'Sturtevant', TAY: 'Taylor', TCL: 'Tuscaloosa', TOH: 'Tomah', TOP: 'Topeka', TPL: 'Temple',
    TXA: 'Texarkana', WAH: 'Washington', WAR: 'Warrensburg', WDL: 'Wisconsin Dells', WIN: 'Winona',
    WNR: 'Walnut Ridge', WTN: 'Williston',
  },
  'America/Denver': {
    ABQ: 'Albuquerque', CUT: 'Cut Bank', DEM: 'Deming', DEN: 'Denver', ELP: 'El Paso', ESM: 'Essex',
    FMG: 'Fort Morgan', GGW: 'Glasgow', GJT: 'Grand Junction', GLP: 'Gallup', GPK: 'East Glacier Park',
    GRA: 'Granby', GRI: 'Green River', GSC: 'Glenwood Springs', HAV: 'Havre', HER: 'Helper', LAJ: 'La Junta',
    LDB: 'Lordsburg', LIB: 'Libby', LMR: 'Lamar', LMY: 'Lamy', LSV: 'Las Vegas', MAL: 'Malta', PRO: 'Provo',
    RAT: 'Raton', SBY: 'Shelby', SLC: 'Salt Lake City', TRI: 'Trinidad', WFH: 'Whitefish',
    WGL: 'West Glacier', WIP: 'Fraser-Winter Park', WPT: 'Wolf Point',
  },
  'America/Detroit': {
    ARB: 'Ann Arbor', BTL: 'Battle Creek', DER: 'Dearborn', DET: 'Detroit', DOA: 'Dowagiac', DRD: 'Durand',
    FLN: 'Flint', JXN: 'Jackson', KAL: 'Kalamazoo', LNS: 'East Lansing', LPE: 'Lapeer', NBU: 'New Buffalo',
    NLS: 'Niles', PNT: 'Pontiac', PTH: 'Port Huron', ROY: 'Royal Oak', TRM: 'Troy',
  },
  'America/Indiana/Indianapolis': {
    EKH: 'Elkhart', SOB: 'South Bend', WTI: 'Waterloo',
  },
  'America/Los_Angeles': {
    ACA: 'Antioch-Pittsburg', ALY: 'Albany', ANA: 'Anaheim', BAR: 'Barstow', BBK: 'Burbank',
    BEL: 'Bellingham Fairhaven', BFD: 'Bakersfield', BKY: 'Berkeley', BUR: 'Burbank Airport', CIC: 'Chico',
    CML: 'Camarillo', CMO: 'Chemult', COC: 'Corcoran', COX: 'Colfax', CPN: 'Carpinteria', CTL: 'Centralia',
    CWT: 'Chatsworth', DAV: 'Davis', DUN: 'Dunsmuir', EDM: 'Edmonds', ELK: 'Elko', EMY: 'Emeryville',
    EPH: 'Ephrata', EUG: 'Eugene-Springfield', EVR: 'Everett', FFV: 'Fairfield-Vacaville', FMT: 'Fremont',
    FNO: 'Fresno', FUL: 'Fullerton', GAC: 'Santa Clara - Great America', GDL: 'Glendale', GTA: 'Goleta',
    GUA: 'Guadalupe', GVB: 'Grover Beach', HAY: 'Hayward', HNF: 'Hanford', IRV: 'Irvine', KEL: 'Kelso',
    KFS: 'Klamath Falls', LAX: 'Los Angeles Union', LOD: 'Lodi', LPS: 'Lompoc-Surf', LWA: 'Leavenworth',
    MCD: 'Merced', MDR: 'Madera', MOD: 'Modesto', MPK: 'Moorpark', MTZ: 'Martinez', MVW: 'Mount Vernon',
    NDL: 'Needles', NRG: 'Northridge', OAC: 'Oakland Coliseum', OKJ: 'Oakland-Jack London Square',
    OLT: 'San Diego Old Town', OLW: 'Lacey', ONA: 'Ontario', ORC: 'Oregon City', OSD: 'Oceanside',
    OXN: 'Oxnard', PDX: 'Portland', POS: 'Pomona', PRB: 'Paso Robles', PSN: 'Palm Springs', RDD: 'Redding',
    RIC: 'Richmond', RIV: 'Riverside', RNO: 'Reno', RSV: 'Roseville', SAC: 'Sacramento',
    SAN: 'San Diego Santa Fe Depot', SBA: 'Santa Barbara', SCC: 'Santa Clara', SEA: 'Seattle King Street',
    SIM: 'Simi Valley', SJC: 'San Jose Diridon', SKN: 'Stockton San Joaquin Street', SKT: 'Stockton Downtown',
    SLM: 'Salem', SLO: 'San Luis Obispo', SNA: 'Santa Ana', SNB: 'San Bernardino', SNC: 'San Juan Capistrano',
    SNP: 'San Clemente Pier', SNS: 'Salinas', SOL: 'Solana Beach', SPK: 'Spokane', SPT: 'Sandpoint',
    STW: 'Stanwood', SUI: 'Suisun-Fairfield', TAC: 'Tacoma Dome', TRK: 'Turlock-Denair', TRU: 'Truckee',
    TUK: 'Tukwila', VAN: 'Vancouver', VEC: 'Ventura', VNC: 'Van Nuys', VRV: 'Victorville', WAC: 'Wasco',
    WEN: 'Wenatchee', WNN: 'Winnemucca',
  },
  'America/New_York': {
    ABE: 'Aberdeen', ALB: 'Albany-Rensselaer', ALC: 'Alliance', ALT: 'Altoona', ALX: 'Alexandria',
    AMS: 'Amsterdam', ARD: 'Ardmore', ASD: 'Ashland', ATL: 'Atlanta Peachtree', BAL: 'Baltimore Penn',
    BBY: 'Boston Back Bay', BCV: 'Burke Centre', BFX: 'Buffalo-Exchange Street', BNC: 'Burlington',
    BON: 'Boston North', BOS: 'Boston South', BRK: 'Brunswick', BRP: 'Bridgeport', BTN: 'Burlington',
    BUF: 'Buffalo-Depew', BWI: 'Baltimore Airport', BYN: 'Bryan', CAM: 'Camden', CHS: 'Charleston',
    CLB: 'Columbia', CLE: 'Cleveland', CLP: 'Culpeper', CLT: 'Charlotte', CNV: 'Castleton',
    COT: 'Coatesville', COV: 'Connellsville', CRT: 'Croton-Harmon', CSN: 'Clemson', CUM: 'Cumberland',
    CVS: 'Charlottesville', CYN: 'Cary', DAN: 'Danville', DFB: 'Deerfield Beach', DHM: 'Durham-UNH',
    DIL: 'Dillon', DLB: 'Delray Beach', DLD: 'DeLand', DNC: 'Durham', DNK: 'Denmark', DOV: 'Dover',
    DOW: 'Downingtown', ELT: 'Elizabethtown', ELY: 'Elyria', ERI: 'Erie', EWR: 'Newark Airport',
    EXR: 'Exeter', EXT: 'Exton', FAY: 'Fayetteville', FBG: 'Fredericksburg', FED: 'Fort Edward',
    FLO: 'Florence', FRA: 'Framingham', FRE: 'Freeport', FTC: 'Ticonderoga', FTL: 'Fort Lauderdale',
    GAS: 'Gastonia', GNB: 'Greensburg', GNS: 'Gainesville', GRO: 'Greensboro', GRV: 'Greenville',
    HAM: 'Hamlet', HAR: 'Harrisburg', HFY: 'Harpers Ferry', HGD: 'Huntingdon', HHL: 'Haverhill',
    HOL: 'Hollywood', HPT: 'High Point', HUD: 'Hudson', JAX: 'Jacksonville', JSP: 'Jesup', JST: 'Johnstown',
    KAN: 'Kannapolis', KIN: 'Kingston', KIS: 'Kissimmee', KTR: 'Kingstree', LAB: 'Latrobe', LAK: 'Lakeland',
    LEW: 'Lewistown', LKL: 'Lakeland', LNC: 'Lancaster', LOR: 'Lorton', LYH: 'Lynchburg-Kemper Street',
    MBY: 'Middlebury', MET: 'Metropark', MIA: 'Miami', MID: 'Middletown', MJY: 'Mount Joy',
    MRB: 'Martinsburg', MSS: 'Manassas', MYS: 'Mystic', NBK: 'New Brunswick', NCR: 'New Carrollton',
    NFK: 'Norfolk', NFL: 'Niagara Falls', NHV: 'New Haven Union', NLC: 'New London', NPN: 'Newport News',
    NRK: 'Newark', NRO: 'New Rochelle', NWK: 'Newark Penn', NYP: 'New York Penn', OKE: 'Okeechobee',
    ORB: 'Old Orchard Beach', ORL: 'Orlando', OSB: 'Old Saybrook', PAK: 'Palatka', PAO: 'Paoli',
    PAR: 'Parkesburg', PGH: 'Pittsburgh', PHL: 'Philadelphia 30th Street', PIT: 'Pittsfield',
    PJC: 'Princeton Junction', PLB: 'Plattsburgh', POH: 'Port Henry', POR: 'Portland', POU: 'Poughkeepsie',
    PTB: 'Petersburg', PVD: 'Providence', QAN: 'Quantico', RGH: 'Raleigh Union', RHI: 'Rhinecliff-Kingston',
    RKV: 'Rockville', RMT: 'Rocky Mount', RNK: 'Roanoke', ROC: 'Rochester', ROM: 'Rome', RSP: 'Rouses Point',
    RTE: 'Westwood-Route 128', RUD: 'Rutland', RVM: 'Richmond Main Street', RVR: 'Richmond Staples Mill Road',
    SAL: 'Salisbury', SAO: 'Saco-Biddeford', SAR: 'Saratoga Springs', SAV: 'Savannah', SBG: 'Sebring',
    SDY: 'Schenectady', SFA: 'Sanford', SKY: 'Sandusky', SOP: 'Southern Pines', SPB: 'Spartanburg',
    SPG: 'Springfield', SSM: 'Selma', STM: 'Stamford', SYR: 'Syracuse', TCA: 'Toccoa', TOL: 'Toledo',
    TPA: 'Tampa', TRE: 'Trenton', TYR: 'Tyrone', UCA: 'Utica', VRN: 'Ferrisburgh-Vergennes',
    WAS: 'Washington Union', WBG: 'Williamsburg', WDB: 'Woodbridge', WEM: 'Wells', WHL: 'Whitehall',
    WIL: 'Wilmington', WLN: 'Wilson', WLY: 'Westerly', WOB: 'Woburn-Anderson', WOR: 'Worcester',
    WPB: 'West Palm Beach', WPK: 'Winter Park', WSP: 'Westport', WTH: 'Winter Haven', YEM: 'Yemassee',
    YNY: 'Yonkers',
  },
  'America/Phoenix': {
    BEN: 'Benson', FLG: 'Flagstaff', KNG: 'Kingman', MRC: 'Maricopa', TUS: 'Tucson', WLO: 'Winslow',
    YUM: 'Yuma',
  },
  'America/Toronto': {
    AKR: 'Aldershot', GMS: 'Grimsby', MTR: 'Montreal Central', NFS: 'Niagara Falls Ontario', OKL: 'Oakville',
    SCA: 'St. Catharines', SLQ: 'Saint-Lambert', TWO: 'Toronto Union',
  },
  'America/Vancouver': {
    VAC: 'Vancouver Pacific Central',
  },
};

const DEFAULT_ZONE = 'America/New_York';
// Words that say nothing about which station it is.
const FILLER = new Set(['amtrak', 'station', 'depot', 'train', 'the', 'at']);

function words(text) {
  return String(text || '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/['.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
    .split(' ').filter(word => word && !FILLER.has(word));
}

const STATIONS = Object.entries(STATIONS_BY_ZONE).flatMap(([zone, stations]) =>
  Object.entries(stations).map(([code, name]) => ({ code, zone, words: words(name) })));

const hasAll = (haystack, needles) => needles.length > 0 && needles.every(word => haystack.includes(word));

function isAmtrak(agency) {
  return !!agency && canonicalAgency(agency) === 'Amtrak';
}

/**
 * The zones the typed station could be in: by code, else by stations whose name contains what was
 * typed ("Santa Fe Depot"), else by stations named inside it ("Portland Union Station"). Several
 * zones mean the name is shared ("Portland" is in Maine and Oregon).
 */
function stationZones(stopCode, stopName) {
  const code = [stopCode, stopName].map(value => String(value || '').trim().toUpperCase())
    .map(value => STATIONS.find(station => station.code === value)).find(Boolean);
  if (code) return [code.zone];
  const typed = words(stopName);
  if (typed.length === 0) return [];
  const tiers = [
    station => hasAll(station.words, typed),
    station => hasAll(typed, station.words),
  ];
  for (const matches of tiers) {
    const zones = [...new Set(STATIONS.filter(matches).map(station => station.zone))];
    if (zones.length > 0) return zones;
  }
  return [];
}

/**
 * The zone of an Amtrak ride. When the station is unknown or shared by several zones, the zone of
 * the rider's previous ride settles it.
 * @param {{ stopCode?: string, stopName?: string, previousZone?: string|null }} ride
 * @returns {string}
 */
function amtrakTimezone({ stopCode = null, stopName = null, previousZone = null } = {}) {
  const zones = stationZones(stopCode, stopName);
  if (zones.length === 1) return zones[0];
  const previous = previousZone && previousZone !== 'UTC' ? previousZone : null;
  if (previous && (zones.length === 0 || zones.includes(previous))) return previous;
  return DEFAULT_ZONE;
}

module.exports = { STATIONS_BY_ZONE, amtrakTimezone, isAmtrak, stationZones };
