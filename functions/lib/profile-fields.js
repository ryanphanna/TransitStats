function normalizeUsername(username) {
  return String(username || '').trim().toLowerCase().replace(/_/g, '-');
}

function getConfiguredAgency(profile = {}) {
  // The automatically worked-out agency always wins; a saved manual choice
  // only fills in until the first trip finishes and the automatic one exists.
  const value = profile.primaryAgency || profile.defaultAgency;
  return String(value || '').trim() || null;
}

function getMapStopMode(profile = {}) {
  return profile.mapStopMode === 'exiting' ? 'exiting' : 'boarding';
}

module.exports = {
  normalizeUsername,
  getConfiguredAgency,
  getMapStopMode,
};
