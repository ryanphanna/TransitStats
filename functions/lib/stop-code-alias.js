/**
 * A stop code is an identity, not a spelling. These helpers keep a bare number (a stop code)
 * out of any stop's alias list unless it is that stop's own code, and keep alias matching from
 * resolving one stop's code to another stop's doc (RYN-977).
 */

/** True for a bare number such as "2040": the shape of a stop code, never a real stop name. */
function isBareCode(label) {
  return /^\d+$/.test(String(label ?? '').trim());
}

/** Aliases safe to store or match on: a bare number survives only as the stop's own code. */
function usableAliases(aliases, ownCode) {
  const own = ownCode == null ? '' : String(ownCode).trim();
  return (aliases || []).filter(alias => alias && (!isBareCode(alias) || String(alias).trim() === own));
}

module.exports = { isBareCode, usableAliases };
