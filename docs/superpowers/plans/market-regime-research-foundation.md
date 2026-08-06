# Market-regime research foundation plan

## Status and scope

- Status: daily research foundation complete; initial production guardrails implemented with user authorization.
- The legacy additive scorecard is excluded from the runtime System Prompt. Production now records an auditable `marketAssessment`; it does not yet use a historical optimizer or an automated trading rule.
- The product policy is: equity allocation is capped at 12% of total investable assets. The LLM may recommend actions within a CIO risk permission, but it may not override this cap.
- The first deliverable is an auditable daily-frequency research panel and data-quality report. It is not a replacement for the historical intraday F2 leaves, which remain unavailable.

## Evidence snapshot (2026-08-02)

- Official TongDaXin full-A archive: 6,134 symbols, 11,674,713 daily rows, 2,813 decision dates (2015-01-05 to 2026-07-31); breadth identity checks passed.
- Shanghai and CSI 300 panels both passed the point-in-time validator. Intraday and microstructure inputs remain explicitly unavailable.
- Fixed 20-trading-day audit: valuation and turnover participation contain conditional information, but no single daily factor delivers a stable 60%–70% positive-return rate across both benchmarks and both time splits.
- The 60-trading-day baseline check reinforced that conclusion: turnover expansion helped in the 20-day confirmation sample but was not persistent at 60 days; low valuation was strong for the Shanghai proxy but did not reproduce reliably in the CSI 300 confirmation sample; 60-day trend and one-day breadth were not stable directional predictors.
- Consequence: factors may be shown as evidence, but are not converted into an additive score, a missing-data neutral value, or an automated buy/sell instruction.

## Research contract

The research model will evaluate two distinct outcomes for every decision date:

1. Downside protection: forward 20-trading-day maximum drawdown after a decision.
2. Return enhancement: forward 20- and 60-trading-day total return.

It will compare every proposed market state with static-allocation and simple-trend baselines. It will not claim that one-day direction accuracy is the primary measure of quality.

## Implementation tasks

### Task 1: Define canonical daily input and quality contract

Files:

- `scripts/backtest/regime_research/canonical_panel.py`
- `scripts/backtest/regime_research/test_canonical_panel.py`

Steps:

1. Write failing tests for duplicate dates, future-dated observations, unavailable inputs, source lags, and a valid point-in-time daily row.
2. Implement a dependency-free JSONL reader and panel validator.
3. Require each feature to carry `date`, `availableOn`, `source`, and `value`; reject observations available after the decision timestamp.
4. Verify with `python -m unittest scripts.backtest.regime_research.test_canonical_panel`.

### Task 2: Build daily-only factor evidence

Files:

- `scripts/backtest/regime_research/factor_evidence.py`
- `scripts/backtest/regime_research/test_factor_evidence.py`

Steps:

1. Write failing tests for causal rolling valuation percentile, daily trend, breadth, turnover ratio, and unavailable intraday data.
2. Implement only daily-frequency features that can be reproduced from canonical inputs.
3. Preserve F1/F2/F3/F4 provenance but do not retain current Prompt thresholds or weights.
4. Explicitly mark intraday and microstructure leaves as unavailable rather than neutral.
5. Verify with the targeted unittest module.

### Task 3: Define CIO risk-permission policy

Files:

- `scripts/backtest/regime_research/cio_policy.py`
- `scripts/backtest/regime_research/test_cio_policy.py`

Steps:

1. Write failing tests for the five permissions: `BLOCK`, `DEFENSIVE`, `NEUTRAL`, `OPPORTUNISTIC`, and `TREND_ALLOWED`.
2. Implement a pure policy object with a hard 12% equity ceiling and state-specific maximum incremental-risk permission.
3. Keep fund selection, trade timing, and amount selection outside this module; they remain LLM responsibilities.
4. Verify that no state can exceed the hard equity cap.

### Task 4: Create point-in-time replay and report

Files:

- `scripts/backtest/regime_research/replay_daily_regime.py`
- `scripts/backtest/regime_research/test_replay_daily_regime.py`
- `scripts/backtest/regime_research/README.md`

Steps:

1. Write failing tests proving that decision-date features never use later observations and that the last incomplete forward horizon is excluded.
2. Produce a daily JSONL evidence record with feature availability, quality state, forward outcomes, and proposed CIO permission.
3. Produce a compact JSON/Markdown research report grouped by permission and by time split.
4. Verify using synthetic fixtures and then the local historical dataset, when it is present.

### Task 5: Establish news-event evidence contract

Files:

- `scripts/backtest/news_research/event_contract.py`
- `scripts/backtest/news_research/test_event_contract.py`
- `scripts/backtest/news_research/README.md`

Steps:

1. Write failing tests for source tiers, missing URLs/timestamps, duplicate event clusters, and unsupported market-impact claims.
2. Define an event record with source URL, publication time, first-seen time, source tier, event taxonomy, affected factors, evidence confidence, and expiry.
3. Keep events out of the numerical core factor score until a point-in-time event archive exists and shadow evidence validates their incremental value.
4. Verify with synthetic news-event fixtures only; no production search integration in this phase.

### Task 6: Decision review and bounded production guardrails

The research evidence was reviewed with the user before introducing bounded production changes:

1. Daily panel quality report passes point-in-time checks.
2. Each CIO permission has sufficient out-of-sample observations.
3. `BLOCK` and `DEFENSIVE` improve downside outcomes relative to the baseline without unacceptable missed upside.
4. `OPPORTUNISTIC` and `TREND_ALLOWED` improve forward risk-adjusted outcomes.
5. News-event evidence has provenance and at least shadow-period validation.

Implemented guardrails:

1. `system.js` no longer includes the legacy F1–F4 scorecard or mechanical CIO matrix at runtime.
2. `market-policy.js` defines the five risk permissions and the 12% hard ceiling; the LLM keeps trade amount/timing responsibility within that boundary.
3. `store_scoring_snapshot` stores `marketAssessment` (permission, ceiling, evidence, counter-evidence, data gaps, pace and triggers), while retaining legacy fields for historical compatibility.
4. Financial-news retrieval preserves provenance and uses a source-tier contract. Exa supplies semantic retrieval when configured; news remains auxiliary evidence.

Still required before any numerical factor optimizer or automatic permission classifier:

1. Compare each permission against static-allocation and simple-trend baselines, including 60-trading-day outcomes.
2. Demonstrate that `BLOCK`/`DEFENSIVE` improve downside protection without unacceptable missed upside.
3. Create a point-in-time event archive and complete a shadow-period event-evidence evaluation.

## Execution close-out (2026-08-02)

This approved implementation remains advisory-only: it changes neither account
holdings nor order execution. The LLM chooses the market permission and fund
actions; the application records and constrains that recommendation.

### Task 7: Make the 12% boundary machine-checkable

Files:

- `src/test/marketPolicy.test.js`
- `src/utils/ai/market-policy.js`
- `src/utils/ai/tools-definitions.js`
- `src/components/Chat/actionHandlers.js`

Steps:

1. Extend the policy test with an over-cap snapshot assertion and verify it
   fails before implementation.
2. Add a pure market-assessment normalizer that rejects unknown permissions,
   clamps every recorded equity ceiling to the permission ceiling and 12%, and
   preserves only structured decision-review fields.
3. Apply the normalizer before Firestore persistence and expose `maximum: 12`
   in the tool schema.
4. Re-run `src/test/marketPolicy.test.js` and verify it passes.

### Task 8: Preserve forward hypotheses for decision review

Files:

- `src/test/marketPolicy.test.js`
- `src/test/systemPrompt.test.js`
- `src/utils/ai/tools-definitions.js`
- `src/utils/ai/prompts/system.js`
- `src/utils/ai/tools/handlers.js`

Steps:

1. Add assertions requiring a structured 7- and 20-trading-day outlook in a
   market assessment and verify the assertions fail before implementation.
2. Require both outlooks, a decision-data timestamp, evidence, counterevidence,
   data gaps and change triggers in the tool contract.
3. Require the System Prompt to form and save those hypotheses without claiming
   a guaranteed direction; surface the historical hypotheses in
   `get_recent_scores`.
4. Re-run the two targeted test modules and verify they pass.

### Task 9: Remove residual scorecard wording and verify the integration

Files:

- `src/utils/ai/tools-definitions.js`
- `src/utils/ai/pipelines/chat-pipeline.js`
- `src/utils/ai/providers/shared.js`
- `src/test/marketPolicy.test.js`

Steps:

1. Add a failing assertion that the runtime tool description refers to a market
   review snapshot rather than a dual-core scorecard.
2. Rename user-visible status labels and descriptions while retaining the
   legacy Firestore field names only for backward compatibility.
3. Run the targeted Vitest suite, the daily-research unittest suite and
   `npm run build`; inspect each full result.

## Daily-use stabilization and archive split (2026-08-02)

This phase replaces the mixed legacy/current snapshot path without deleting a
single historical record. It does not introduce automatic orders.

### Task 10: Define review metadata and no-intraday-upgrade invariant

Files:

- `src/test/marketReview.test.js`
- `src/utils/ai/market-policy.js`
- `src/utils/ai/tools-definitions.js`

Steps:

1. Write failing tests for close-official and intraday-alert review metadata.
2. Require `reviewType`, prior permission, permission-change flag and change
   reason on each new market review.
3. Reject an intraday review that attempts to increase the prior risk
   permission; permit a defensive decrease.
4. Verify `src/test/marketReview.test.js` passes.

### Task 11: Copy, never delete, mixed snapshot history

Files:

- `src/test/marketReview.test.js`
- `src/components/Chat/actionHandlers.js`
- `src/components/Chat/PortfolioChat.jsx`
- `src/utils/ai/tools/handlers.js`

Steps:

1. Write failing tests for classifying a complete market review versus a
   legacy scorecard snapshot.
2. Copy legacy scorecards to `legacy_scoring_snapshots` and complete market
   reviews to `market_assessments`; retain all source records.
3. Write new reviews only to `market_assessments` and make the LLM history tool
   read that collection only.
4. Run the market-review test module and confirm it passes.

### Task 12: Attach objective 7/20-trading-day outcomes

Files:

- `src/test/marketReview.test.js`
- `src/utils/ai/market-review-outcomes.js`
- `src/utils/ai/tools/handlers.js`

Steps:

1. Write failing tests for pending, 7-day-ready and 20-day-ready outcomes from
   an explicit daily close sequence.
2. Implement deterministic return and maximum-drawdown calculations using
   the Shanghai Composite daily close series; keep outcome data separate from
   decision-date evidence.
3. During history review, persist ready outcomes and report them with an
   explicit human-review-required status.
4. Verify the targeted test module passes.

### Task 13: Make the Prompt and UI distinguish alert from official review

Files:

- `src/test/systemPrompt.test.js`
- `src/utils/ai/prompts/system.js`
- `src/components/Chat/PortfolioChat.jsx`

Steps:

1. Add failing assertions requiring intraday alerts to preserve or reduce the
   prior permission and close reviews to compare the prior official review.
2. Add the matching runtime instructions and show review type, prior
   permission and change reason in market-review history.
3. Run the full Vitest suite, the research unittest suite, `npm run build`,
   and `git diff --check`.

### Task 14: Require a forward entry playbook with every market review

Files:

- `src/test/marketReview.test.js`
- `src/test/systemPrompt.test.js`
- `src/utils/ai/market-policy.js`
- `src/utils/ai/tools-definitions.js`
- `src/utils/ai/prompts/system.js`

Steps:

1. Add failing tests requiring an entry playbook and rejecting a review that
   records only a risk permission.
2. Define a structured playbook with current posture, no-chase rule, next
   review trigger, and one or more target-level entry/re-entry plans.
3. Require each plan to state a target, action, entry window, observable
   trigger, amount/pace, invalidation condition, and expiry condition.
4. Require the snapshot contract and runtime prompt to save the playbook;
   permit it to say no immediate purchase only when it specifies what would
   make a future purchase valid.
5. Run the two targeted Vitest modules and confirm they pass.

### Task 15: Surface and maintain the entry playbook

Files:

- `src/utils/ai/tools/handlers.js`
- `src/components/Chat/PortfolioChat.jsx`
- `docs/MARKET_REVIEW_USAGE_GUIDE.md`

Steps:

1. Include the latest saved entry playbook in `get_recent_scores` output so
   the LLM starts from prior triggers instead of inventing a fresh plan.
2. Display posture, no-chase rule, and each target plan in market-review
   history.
3. In the runtime prompt, require `manage_plan_todo` for a new or materially
   changed fund-specific plan; the existing action card remains user-confirmed
   and does not place an order.
4. Update the usage guide with the required daily output and the distinction
   between a market permission and a fund entry plan.
5. Run the full Vitest suite, the research unittest suite, `npm run build`,
   and `git diff --check`.

### Task 16: Keep one latest market review per trading date

Files:

- `src/test/marketReview.test.js`
- `src/utils/ai/market-policy.js`
- `src/components/Chat/actionHandlers.js`
- `src/components/Chat/PortfolioChat.jsx`
- `src/utils/ai/tools/handlers.js`

Steps:

1. Add failing tests for stable date document IDs and selecting the latest
   review when historical records contain multiple documents for one date.
2. Write every new intraday or close review to the date document ID, replacing
   the earlier same-day review rather than adding an alert timestamp document.
3. De-duplicate existing records by `date` and `createdAt` when rendering the
   history panel and when supplying official reviews to the LLM.
4. Preserve old source documents; no Firestore deletes are performed.
5. Run the targeted tests, then the full Vitest suite, research tests, build,
   and `git diff --check`.

## Non-goals

- Do not reintroduce `scoring-tree.js`.
- Do not use historical intraday or microstructure signals until a point-in-time source is acquired.
- Do not tune factors against the held-out period.
- Do not allow an LLM, a Prompt, or a historical optimizer to override the 12% equity allocation cap.
