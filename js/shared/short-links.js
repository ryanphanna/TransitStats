// Short profile addresses: transitstats.fyi/<path> forwards to that rider's /user/<username> page
// (the redirect is in firebase.json). Admins only, set by hand.
export const SHORT_PROFILE_PATHS = { r: 'r' };

/** The address to print for a public profile: the short one when the rider has one. */
export const profileAddress = username => `transitstats.fyi/${SHORT_PROFILE_PATHS[username] || `user/${username}`}`;
