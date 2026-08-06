# Data archive center plan

## Scope

Implement a user-owned market-data archive center in the existing React/Firebase app. The feature will add an Apple-style archive button beside the real-time market controls, a FLIP-animated modal with capture status and data-quality visibility, Firestore persistence, daily record indexing, and a real `.xlsx` export. Existing worktree changes remain outside this feature boundary and must be preserved.

The archive model separates metadata from payloads:

- `artifacts/{appId}/users/{uid}/data_archive_days/{YYYY-MM-DD}` stores the daily manifest, capture count, source status summary, and last capture time.
- `artifacts/{appId}/users/{uid}/data_archive_days/{YYYY-MM-DD}/records/{recordId}` stores one source/time-series record with source URL, capture time, normalized data, derived fields, quality state, and explicit missing-data notes.
- Large raw payloads are split into `chunks` documents so one Firestore document is not allowed to exceed the document-size limit.

The first capture bundle includes the current market cards, fund NAV state, portfolio snapshot, quantitative snapshot (including VR/5-day turnover and Northbound/macro/sector status), and the latest captured payloads supplied by the polling path. The capture API is intentionally generic so intraday/K-line/news/search/tool fetchers can append their source payloads without changing the UI contract.

## Task 1: Map the current integration boundary

Files to inspect:

- `src/App.jsx`
- `src/hooks/useMarketPolling.js`
- `src/services/marketFetcher.js`
- `src/services/navFetcher.js`
- `src/components/UI/AnimatedModal.jsx`
- `src/components/UI/Tooltip.jsx`
- `src/firestore.rules`

Steps:

1. Confirm the top market-control DOM boundary, modal trigger conventions, current user-owned Firestore path, and existing export behavior.
2. Keep the archive API optional in polling/fetch paths so current callers and tests remain compatible.
3. Do not modify unrelated market/AI logic while adding the archive surface.

## Task 2: Add failing tests for the archive contract

Files:

- `src/services/dataArchive.js`
- `src/test/dataArchive.test.js`

Steps:

1. Write tests for day-key normalization, stable record IDs, source/status normalization, explicit missing-data preservation, payload chunking, and Firestore path construction.
2. Write tests for flattening an archive bundle into export rows, including nested objects and source metadata.
3. Run `npx vitest run src/test/dataArchive.test.js` and confirm the new tests fail before implementation.

## Task 3: Implement the archive service and Firestore contract

Files:

- `src/services/dataArchive.js`
- `src/firestore.rules`

Steps:

1. Implement pure normalizers and chunking helpers first.
2. Implement `saveArchiveBundle` with a daily manifest, per-record documents, and payload chunks; return per-record success/failure status rather than hiding missing sources.
3. Add owner-only rules for the day documents, records, and chunks.
4. Re-run the focused archive tests and the existing Firestore rules tests.

## Task 4: Implement the UI capture center

Files:

- `src/components/DataArchive/DataArchiveModal.jsx`
- `src/App.jsx`

Steps:

1. Add a Tooltip-wrapped archive button immediately to the left of the existing market-control group, with a 44px touch target, accessible label, and consistent Apple styling.
2. Open/close the archive modal using the existing `AnimatedModal` trigger rectangle and open-request pattern.
3. Show capture date, last capture, source categories, available/missing/degraded states, record count, and a manual “保存本轮数据” action.
4. Show a clear Firestore-unavailable/error state and never present a failed record as successfully archived.

## Task 5: Connect live data capture and Excel export

Files:

- `src/hooks/useMarketPolling.js`
- `src/App.jsx`
- `package.json`
- `package-lock.json`

Steps:

1. Add an optional polling capture callback that records successful market responses with source and capture timestamps in page memory only; preserve the existing fallback behavior and do not auto-write from the frontend.
2. Build the current application snapshot in `App.jsx`, including market cards, fund NAVs, portfolio statistics, and the quantitative snapshot with its source/status/missing-data contract.
3. Add a real `.xlsx` export using SheetJS, with separate sheets for manifest, records, quality gaps, and flattened data rows.
4. Keep export local to the browser; exporting does not delete Firestore data.

## Task 6: Make daily archive independent of the frontend

Files:

- `src/worker.js`
- `src/App.jsx`
- `docs/worker-firestore-archive.md`

Steps:

1. Extend the existing Cloudflare Worker Cron path to capture close-time quote, minute curve, day/week/month K-lines, Northbound, sector flow, macro/LPR, fund NAV, news, and configured search results.
2. Write the Worker archive to Firestore REST with service-account credentials stored only in Cloudflare secrets; chunk large raw responses and preserve source failures.
3. Pass `userId` and `appId` in the existing manual Worker sync so the Cron archive targets the same owner path.
4. Make the archive Cron idempotent by Shanghai day and record the last run status in KV.
5. Verify the Worker with `node --check src/worker.js`; deployment and Firestore rule publishing remain explicit operational steps.

## Task 7: Verify and self-review

Steps:

1. Run `npx vitest run src/test/dataArchive.test.js` and the relevant existing test modules.
2. Run `npm run build`.
3. Run `git diff --check` and inspect the final diff for unrelated changes, Firestore ownership gaps, missing-data masking, modal behavior, and mobile layout.
4. Do not commit, reset, checkout, or push; report any pre-existing full-lint failures separately from this feature.

## Non-goals

- No trade/order execution is added.
- The archive system does not make the LLM calculate missing data; it stores precomputed fields and explicit missing status.
- This implementation does not claim that every historical source is available when the upstream browser/CORS/anti-bot path fails; the UI and export must preserve that failure evidence.
