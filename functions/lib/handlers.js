/**
 * Handler modules — barrel re-export for dispatcher compatibility.
 */
const {
  handleHelp,
  handleStatus,
  handleDiscard,
  handleAddNotes,
  handleUnlink,
  handleIncomplete,
  handleRegister,
  handleVerificationCode,
  handleSettings,
} = require('./handlers-commands');

const {
  determineStaleness,
  handleTripLog,
  handleConfirmStart,
  handleEndTrip,
  applyStopSuggestion,
} = require('./handlers-trip');

const finalization = require('./finalization');

const {
  handleQuery,
  handleStatsCommand,
  handleJourneyLink,
} = require('./handlers-query');

const {
  fillPredictions,
  handleMmsTrip,
  scheduledRoute,
  namesStop,
  askAboutStop,
} = require('./handlers-intelligence');

module.exports = {
  handleHelp,
  handleStatus,
  handleDiscard,
  handleAddNotes,
  handleUnlink,
  handleIncomplete,
  handleRegister,
  handleVerificationCode,
  handleSettings,
  handleTripLog,
  handleConfirmStart,
  handleEndTrip,
  applyStopSuggestion,
  handleQuery,
  handleStatsCommand,
  handleJourneyLink,
  handleMmsTrip,
  fillPredictions,
  scheduledRoute,
  namesStop,
  askAboutStop,
};
