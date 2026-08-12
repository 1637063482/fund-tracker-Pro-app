# Analysis Regeneration Deployment Checklist

## Scope

- Batch: `Batch 0`
- Scope: one-click single-fund and portfolio analysis safety gate, single-shot dispatch, evidence-safe prompts, and integration tests.
- Excluded: Batch 1–5 and the independent data-source RFC backlog.
- Production rule: `VITE_ENABLE_AI_ANALYSIS_REGENERATION` remains unset or not equal to `true` until an owner-authorized deployment.

## Task evidence

| Task | RED evidence | GREEN evidence | Commit |
| --- | --- | --- | --- |
| 0.1 | UI test failed because both modals rendered generation buttons and had no maintenance gate. | `aiAnalysisFeatureFlag.test.jsx`: disabled default, zero analyzer/fetch calls; 2 tests passed. | `d57f938` |
| 0.2 | Dispatch test reproduced `TypeError: adapter.sendMessage is not a function` at `orchestrator.js:28`. | `analysisDispatch.test.js`: four provider families, request contracts, web-search capability, reasoning/text, API/empty/cancel errors; 10 tests passed. | `be600e9` |
| 0.3 | Prompt tests found `Ground Truth`, `交易执行引擎`, false certainty, and exact execution language. | `analysisPrompt.test.js`: evidence states, snapshot timestamps, no-tool boundary, missing idle-funds handling, safe core system contract; 3 tests passed. | `40af219` |
| 0.4 | Direct core-entry test returned a mock report instead of `AI_ANALYSIS_DISABLED`; enabled modal test initially exposed the fixture's missing legacy `aiApiKey`. | Core guard blocks prefetch/search/provider calls when closed; enabled single-fund/portfolio success and failure paths pass; existing report render/push/close path is covered. | final Batch 0 delivery commit |

## Automated gates

- [x] Batch 0 focused tests pass: 4 files / 19 tests.
- [x] Full Vitest suite passes serially: 53 files / 272 tests.
- [x] `npm run build` passes: Vite 8 production build.
- [x] Scoped ESLint passes for all modified source and test files: 0 issues.
- [x] `git diff --check` passes for each staged task and final staged diff.
- [x] Production flag is confirmed false in the build environment: process env absent and code default is false.

Full `npm run lint` remains a repository-wide baseline failure: 516 problems across generated Android assets, `_patch-pchat.mjs`, and unrelated existing files. It is not a failure in the modified-file scoped lint gate.

## Evidence boundaries

- Closed-flag zero-request evidence covers the analysis entry points and direct core service boundary. General application market refreshes outside these entry points are not disabled by this flag.
- The current repository has no persisted analysis-report field or Firestore report reader; `aiReport` is modal-local state. This batch preserves its existing render, push, and close branches but does not claim historical persisted-cache acceptance.
- Provider tests use mocked HTTP responses. No real Gemini, DeepSeek, OpenAI, SiliconFlow, custom endpoint, Firestore, or production account was used.
- No browser visual acceptance, deployment, remote push, or production flag enablement was performed.

## Deployment gate

`READY_FOR_DEPLOY` may be recorded only after the automated gates above and the four-provider, prompt, and integration contracts are complete. `READY_FOR_DEPLOY` does not enable the flag and does not mean production verification.

- Status: `READY_FOR_DEPLOY`
- Test account: `N/A — no external account used`
- Deployment SHA: `N/A — not deployed`
- Production flag: `OFF`
