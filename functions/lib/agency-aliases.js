// GENERATED from js/shared/agency-aliases.js by scripts/sync-shared.mjs. Do not edit.
// Single list of agency aliases, shared by the web app and the Cloud Functions
// (functions/lib/agency-aliases.js is generated from this file by scripts/sync-shared.mjs).
// Maps any recognized alias (lowercase) to the canonical stored agency name.
// Anything not in this map is stored as typed.
const AGENCY_ALIASES = {
  // TTC
  'ttc': 'TTC',
  'toronto transit commission': 'TTC',
  // GO
  'go': 'GO Transit',
  'go transit': 'GO Transit',
  // Metrolinx runs GO; some stops in the library are tagged Metrolinx (CIV-1463)
  'metrolinx': 'GO Transit',
  // MiWay
  'miway': 'MiWay',
  'mississauga transit': 'MiWay',
  // YRT
  'yrt': 'YRT',
  'york region transit': 'YRT',
  // OC Transpo
  'oc transpo': 'OC Transpo',
  'octranspo': 'OC Transpo',
  // Oakville Transit: texts often say just "Oakville"; the stop library and PRESTO say Oakville Transit
  'oakville': 'Oakville Transit',
  'oakville transit': 'Oakville Transit',
  // Brampton Transit
  'brampton transit': 'Brampton Transit',
  // Durham Transit
  'durham transit': 'Durham Transit',
  'durham region transit': 'Durham Transit',
  // HSR
  'hsr': 'HSR',
  'hamilton street railway': 'HSR',
  // GRT
  'grt': 'GRT',
  'grand river transit': 'GRT',
  // STM
  'stm': 'STM',
  'société de transport de montréal': 'STM',
  // TransLink
  'translink': 'TransLink',
  // NYC MTA
  'nyc mta': 'NYC MTA',
  'mta nyc': 'NYC MTA',
  'new york mta': 'NYC MTA',
  'new york city transit': 'NYC MTA',
  // Seattle
  'king county metro': 'King County Metro',
  'kc metro': 'King County Metro',
  'sound transit': 'Sound Transit',
  'seattle streetcar': 'Seattle Streetcar',
  // Calgary
  'calgary transit': 'Calgary Transit',
  // Denver
  'rtd': 'RTD',
  'rtd denver': 'RTD',
  'denver rtd': 'RTD',
  // CTA
  'cta': 'CTA',
  'chicago transit authority': 'CTA',
  // LA Metro
  'la metro': 'LA Metro',
  'lametro': 'LA Metro',
  'los angeles metro': 'LA Metro',
  // 'metro' and 'mta' intentionally omitted — ambiguous across cities
  // LADOT
  'ladot': 'LADOT',
  'los angeles department of transportation': 'LADOT',
  // Big Blue Bus
  'big blue bus': 'Big Blue Bus',
  'bbb': 'Big Blue Bus',
  'santa monica big blue bus': 'Big Blue Bus',
  // Culver CityBus
  'culver citybus': 'Culver CityBus',
  'culver city bus': 'Culver CityBus',
  // BART
  'bart': 'BART',
  'bay area rapid transit': 'BART',
  // Muni
  'muni': 'Muni',
  'sf muni': 'Muni',
  'sfmuni': 'Muni',
  'sfmta': 'Muni',
  'san francisco municipal transportation agency': 'Muni',
  // Caltrain
  'caltrain': 'Caltrain',
  // VTA
  'vta': 'VTA',
  'santa clara valley transportation authority': 'VTA',
  // AC Transit
  'ac transit': 'AC Transit',
  'actransit': 'AC Transit',
  'alameda-contra costa transit district': 'AC Transit',
  // SamTrans
  'samtrans': 'SamTrans',
  'san mateo county transit district': 'SamTrans',
  // MTS (San Diego)
  'mts': 'MTS',
  'sd mts': 'MTS',
  'san diego mts': 'MTS',
  'sdmts': 'MTS',
  'san diego metropolitan transit system': 'MTS',
  // LADOT variants
  'la dot': 'LADOT',
  // Amtrak
  'amtrak': 'Amtrak',
  // VIA Rail Canada
  'via': 'VIA Rail',
  'via rail': 'VIA Rail',
  'via rail canada': 'VIA Rail',
  // Golden Gate Transit
  'golden gate transit': 'Golden Gate Transit',
  'ggt': 'Golden Gate Transit',
  // NFTA Metro (Buffalo). MFTA is the common mistyping of NFTA.
  'nfta': 'NFTA Metro',
  'nfta metro': 'NFTA Metro',
  'mfta': 'NFTA Metro',
  'niagara frontier transportation authority': 'NFTA Metro',
  // PRT (Pittsburgh Regional Transit, formerly Port Authority)
  'prt': 'PRT',
  'pittsburgh regional transit': 'PRT',
  'port authority of allegheny county': 'PRT',
  // SMART
  'smart': 'SMART',
  'sonoma-marin area rail transit': 'SMART',
  // Santa Rosa CityBus
  'santa rosa citybus': 'Santa Rosa CityBus',
  'citybus': 'Santa Rosa CityBus',
  'srcitybus': 'Santa Rosa CityBus',
};

/** Canonical stored name for a recognized alias; unknown names come back trimmed and unchanged. */
function canonicalAgency(name) {
    if (!name) return name;
    const trimmed = String(name).trim();
    return AGENCY_ALIASES[trimmed.toLowerCase()] || trimmed;
}

/** Lowercased canonical name, for comparing agency labels ("GO", "Metrolinx" -> "go transit"). Empty for no agency. */
function agencyKey(name) {
    if (name === null || name === undefined) return '';
    return String(canonicalAgency(String(name)) || '').toLowerCase();
}

/** True when two agency labels name the same agency under the alias list. */
function sameAgency(a, b) {
    return agencyKey(a) === agencyKey(b);
}

/**
 * Whether a stops-library entry serves the trip's agency, by canonical name (CIV-1463).
 * A stop with no agency, or a trip with no agency, matches everything.
 */
function stopBelongsToAgency(stop, agency) {
    const candidates = [...new Set(stop?.agencies || (stop?.agency ? [stop.agency] : []))]
        .filter(Boolean)
        .map(agencyKey);
    const target = agencyKey(agency);
    if (!target || candidates.length === 0) return true;
    return candidates.includes(target);
}

module.exports = { AGENCY_ALIASES, canonicalAgency, agencyKey, sameAgency, stopBelongsToAgency };
