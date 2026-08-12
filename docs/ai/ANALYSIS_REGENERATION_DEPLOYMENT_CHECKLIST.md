# Analysis Regeneration Deployment Checklist

## Scope

- Batch: `Batch 0`
- Scope: one-click single-fund and portfolio analysis safety gate, single-shot dispatch, evidence-safe prompts, and integration tests.
- Excluded: Batch 1–5 and the independent data-source RFC backlog.
- Production rule: `VITE_ENABLE_AI_ANALYSIS_REGENERATION` remains unset or not equal to `true` until an owner-authorized deployment.

## Task evidence

| Task | RED evidence | GREEN evidence | Commit |
| --- | --- | --- | --- |
| 0.1 | Initial UI test found both modals exposed regeneration without a maintenance gate; repair test then failed because cached reports had no persisted read path. | `aiAnalysisFeatureFlag.test.jsx`: default-off single/portfolio gates, zero analyzer/fetch calls, and cached report rendering; 3 tests passed. Owner-scoped cache hook/DAO/rules tests also pass. | `d57f938`, `6be7791` |
| 0.2 | Dispatch test reproduced `TypeError: adapter.sendMessage is not a function`; review tests then caught incomplete custom providers falling through to the OpenAI endpoint. | Gemini, DeepSeek, OpenAI, SiliconFlow/custom OpenAI-compatible request/response contracts pass. Custom providers now fail closed before dispatch when key/model/endpoint is missing or unsafe. | `be600e9`, `6be7791`, `f0d92e2` |
| 0.3 | Prompt tests found false certainty, unsupported precise execution language, non-finite values, and derived profile metrics incorrectly labelled VERIFIED. | `analysisPrompt.test.js`: VERIFIED/DERIVED/STALE/MISSING states, no-tool boundary, conditional advice, finite values, legacy-market exclusion, and DERIVED + STALE profile metrics; 13 tests passed. | `40af219`, `6be7791`, `7f904fc`, `f0d92e2` |
| 0.4 | Direct analysis dispatch bypassed the UI gate; modal integration had no abort/cancel contract; the core Tencent quote also bypassed the required CORS proxy. | Central guard, report persistence, success/failure/cancel integration, degraded-chain blocking, and proxy-only Tencent quote routing all pass. | `92124ea`, `6be7791`, `7f904fc`, `f0d92e2` |

## Automated gates

- [x] Batch 0 focused tests pass: 11 files / 66 tests.
- [x] Full Vitest suite passes serially: 58 files / 306 tests.
- [x] `npm run build` passes: Vite 8 production build (existing large-chunk warning only).
- [x] Scoped ESLint passes for all modified source and test files: 0 new issues; `App.jsx` retains its baseline 15 errors / 3 warnings, unchanged by this batch.
- [x] `git diff --check` passes for each staged task and final staged diff.
- [x] Production flag is confirmed false in the build environment: process env absent and code default is false.

Full `npm run lint` remains a repository-wide baseline failure: 515 problems across generated Android assets, `_patch-pchat.mjs`, and unrelated existing files. It is not a failure in the modified-file scoped lint gate; one pre-existing unused setter in the touched settings file was removed without changing behavior.

## Evidence boundaries

- Closed-flag zero-request evidence covers the analysis entry points and direct core service boundary. General application market refreshes outside these entry points are not disabled by this flag.
- Analysis reports now use the owner-scoped `ai_analysis_reports` Firestore collection and are readable while regeneration remains disabled. The repository had no prior persisted report reader/field, so this repair adds the cache path for newly saved reports; it does not claim migration of nonexistent legacy report records.
- Provider tests use mocked HTTP responses. No real Gemini, DeepSeek, OpenAI, SiliconFlow, custom endpoint, Firestore, or production account was used.
- Modal cancellation is covered by an in-flight AbortController integration test; no browser visual acceptance, deployment, remote push, or production flag enablement was performed.
- Cancellable analysis prefetch passes the caller signal to all market fetch paths, uses cache-only Firestore reads, skips the uncancellable quantitative snapshot write, and stops before provider dispatch when aborted.
- Full market snapshots require READY intraday and day/week/month K-line subdomains; missing child data produces DEGRADED and the analysis guard surfaces that state in both modal entry paths.
- The degraded-chain integration test exercises the real market snapshot, quantitative wrapper, and single-fund analysis guard; only the network responses are stubbed.
- The core Tencent quote uses a configured custom proxy or AllOrigins; browser-direct Tencent requests are forbidden by the project CORS contract.
- Fund profile ranks, stage returns, and maximum drawdown without source/freshness metadata are labelled `DERIVED + STALE`, not VERIFIED.

## Deployment gate

`READY_FOR_DEPLOY` may be recorded only after the automated gates above and the four-provider, prompt, and integration contracts are complete. `READY_FOR_DEPLOY` does not enable the flag and does not mean production verification.

- Status: `READY_FOR_DEPLOY`
- Candidate code SHA: `f0d92e2e424085cea96aa3c5003ea22cec45ffdf`
- Test account: `N/A — no external account used`
- Deployment SHA: `N/A — not deployed`
- Production flag: `OFF`
