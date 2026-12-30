/**
 * Database module — re-exports all domain modules
 */
const { admin, db, FieldValue, Timestamp } = require('./core');
const { DAILY_REPLY_LIMIT, DAILY_UNSAVED_RIDE_REPLY_LIMIT, countReply, isRateLimited, isGeminiRateLimited, shouldRespondToUnknown, checkIdempotency, checkContentDuplicate, releaseDedupeMarkers, forgetEarlierTexts } = require('./rate-limit');
const {
  getAuthUidByEmail,
  getUserByPhone,
  getUserProfile,
  isEmailAllowed,
  isEmailAdmin,
  isExperimentalIntelligenceEnabled,
  storeVerificationCode,
  getVerificationData,
} = require('./users');
const { getActiveTrip, createTrip, getRecentCompletedTrips, getLatestEndedTrip, hasBlockingCorrection, getPendingState, setPendingState, clearPendingState, getLastTripAgency, getRouteRides, getImportedAgencies, getTripCount } = require('./trips');
const { lookupStop, lookupStopCheck, findMatchingStops, getRoutesAtStop, getRouteStops, getStopsLibrary, invalidateStopsLibrary, resetStopsLibraryForTests } = require('./stops');
const { getConversationHistory, saveConversationTurn } = require('./conversations');

module.exports = {
  admin,
  db,
  FieldValue,
  Timestamp,
  DAILY_REPLY_LIMIT,
  DAILY_UNSAVED_RIDE_REPLY_LIMIT,
  countReply,
  isRateLimited,
  isGeminiRateLimited,
  shouldRespondToUnknown,
  checkIdempotency,
  checkContentDuplicate,
  releaseDedupeMarkers,
  forgetEarlierTexts,
  getAuthUidByEmail,
  getUserByPhone,
  getUserProfile,
  isEmailAllowed,
  isEmailAdmin,
  isExperimentalIntelligenceEnabled,
  storeVerificationCode,
  getVerificationData,
  getActiveTrip,
  createTrip,
  getRecentCompletedTrips,
  getLatestEndedTrip,
  hasBlockingCorrection,
  getPendingState,
  setPendingState,
  clearPendingState,
  lookupStop,
  lookupStopCheck,
  findMatchingStops,
  getRoutesAtStop,
  getRouteStops,
  getStopsLibrary,
  invalidateStopsLibrary,
  resetStopsLibraryForTests,
  getConversationHistory,
  saveConversationTurn,
  getLastTripAgency,
  getRouteRides,
  getImportedAgencies,
  getTripCount,
  getFirestore: () => db,
  getAdmin: () => admin,
};
