# Analysis Regeneration Deployment Checklist

## Scope

- Batch: `Batch 0`
- Scope: one-click single-fund and portfolio analysis safety gate, single-shot dispatch, evidence-safe prompts, and integration tests.
- Excluded: Batch 1–5 and the independent data-source RFC backlog.
- Production rule: `VITE_ENABLE_AI_ANALYSIS_REGENERATION` remains unset or not equal to `true` until an owner-authorized deployment.

## Task evidence

| Task | RED evidence | GREEN evidence | Commit |
| --- | --- | --- | --- |
| 0.1 | Initial UI test found both modals exposed regeneration without a maintenance gate; repair test then failed because cached reports had no persisted read path. | `aiAnalysisFeatureFlag.test.jsx`: default-off single/portfolio gates, zero analyzer/fetch calls, and cached report rendering; 3 tests passed. Owner-scoped cache hook/DAO/rules tests also pass. | `d57f938` + repair commit |
| 0.2 | Dispatch test reproduced `TypeError: adapter.sendMessage is not a function`; repair test also caught missing OpenAI/custom credential resolution and analysis web-search defaulting on. | `analysisDispatch.test.js` plus direct flag test: Gemini, DeepSeek, OpenAI, SiliconFlow/custom OpenAI-compatible request/response contracts, reasoning/text, API/empty/cancel/config errors, and central closed-flag guard; all pass. | `be600e9` + repair commit |
| 0.3 | Prompt tests found false certainty, unsupported precise execution language, and non-finite/missing-value paths that could still produce numeric allocation output. | `analysisPrompt.test.js`: VERIFIED/DERIVED/STALE/MISSING states, no-tool boundary, conditional advice, and finite numeric boundaries; 6 tests passed. | `40af219` + repair commit |
| 0.4 | Direct analysis dispatch bypassed the UI gate; modal integration had no abort/cancel contract and could not prove persisted report handoff. | Central dispatch guard, owner-scoped report save/read, single/portfolio success/failure/cancel integration, and maintenance-state UI all pass. | `92124ea` + repair commit |

## Automated gates

- [x] Batch 0 focused tests pass: 9 files / 45 tests.
- [x] Full Vitest suite passes serially: 56 files / 286 tests.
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

## Deployment gate

`READY_FOR_DEPLOY` may be recorded only after the automated gates above and the four-provider, prompt, and integration contracts are complete. `READY_FOR_DEPLOY` does not enable the flag and does not mean production verification.

- Status: `READY_FOR_DEPLOY`
- Test account: `N/A — no external account used`
- Deployment SHA: `N/A — not deployed`
- Production flag: `OFF`
