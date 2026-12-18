# Tools

Operational scripts and small utilities for TransitStats.

Keep reusable scripts here. Do not create a second top-level scripts folder unless the repo develops a clear split between product/admin utilities and build/dev automation.

## MCP server

- `mcp/server.mjs` — read-only, local-only MCP server so other Claude chats can query the admin's own trips. It serves the same tools as SMS ASK (`functions/lib/claude.js`), so numbers match. Registered with `claude mcp add -s user transitstats -- node "<repo>/Tools/mcp/server.mjs"`; run `npm install` in `Tools/mcp` first.

## Most Used

- `inspect-trip-context.js` — inspect one trip with nearby context for the same user
- `list-needs-review.js` — list recent trips still marked `needs_review`
- `find-duplicate-review-candidates.js` — surface likely duplicate trips for manual review
- `clear-route-review-flags.js` — clear route-review flags after confirmation
- `bulk-mark-duplicate-groups.js` — mark duplicate groups in bulk
- `audit-prediction-shadow.js` — summarize shadow prediction accuracy
- `audit-transfer-pair-candidates.js` — review repeated transfer-pair evidence before promoting it

## Review Ops

- `list-needs-review.js`
- `find-duplicate-review-candidates.js`
- `bulk-mark-duplicate-groups.js`
- `clear-route-review-flags.js`
- `retro-verify.js`
- `backfill-presto-stop-matches.js` — dry-run-first: match imported PRESTO rows to the stop library and save the match (also the re-match pass after adding aliases; undo file on `--apply`)
- `backfill-atlas-stops.js` — dry-run-first repair: add missing Atlas stops and mark fully-resolved trips matched (undo file on `--apply`)
- `audit-unresolved.js`
- `repair-trip-directions.js` — dry-run-first repair: turn stored direction typos ("SOUTH", "Northq") into app directions and mark unmarked zero-length trips incomplete (undo file on `--apply`)

## Prediction and Intelligence

- `audit-prediction-shadow.js`
- `inspect-trip-context.js`
- `audit-transfer-pair-candidates.js`
- `replay-endstop-generations.js` — replay past trips through each end-stop prediction version and compare (see `docs/V6_EXPERIMENTS.md`)

## PRESTO

- `presto-import-preview.js` — read a PRESTO usage report CSV and show what would be imported, writing nothing (used by the QA flow)

## Network and Stops

- `inspect-network-graph.js`
- `backfill-network-graph.js`
- `topup-network-graph.js`
- `diagnose-naming-drift.js`
- `create-normalized-stops.js`

## Stop Metadata & Hubs

- `enrich-stops-from-trips.js` — backfill the normalized stops library from trip GPS coordinates
- `backfill-trip-hubs.js` — assign startHubId/endHubId on trips from the stops library
- `backfill-stop-coordinates-from-local-gtfs.js` — fill missing stop coordinates from local GTFS files (dry run unless `--apply`)
- `import-local-gtfs-stop-supplements.js` — import extra stops from local GTFS files (dry run unless `--apply`)

Stop details (directions, routes) now come from Atlas when a stop is created (`functions/lib/atlas-enrich.js`).

All scripts that need the admin key read it from `~/Developer/Credentials/Firebase for TransitStats.json`.

## Account Admin

- `set-admin.js` — grant or revoke admin in one command across both places it's checked (`allowedUsers/{email}` and `profiles/{userId}`), instead of two manual Firestore edits that are easy to get out of sync

## Standalone Utility

- `trip-insights.js` — private, read-only report of trip patterns (steady trips, time-of-day gaps, totals, streaks, trips away) written to `_reports/trip-insights.html` (git-excluded; never commit it)

## Placement Rule

- If you expect to run it again, keep it in `Tools/`.
- If it is a local-only throwaway script, put it in `Tools/scratch/` so it stays out of git.
- If it is a one-off migration or temporary backfill worth keeping, name it clearly as such or remove/archive it after use.
- If a category grows large enough to be annoying, split inside `Tools/` by purpose rather than adding a new repo-root folder.
