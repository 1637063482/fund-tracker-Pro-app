# Market-regime research layer

This directory is research-only. It does not modify the production Prompt, tools, Firestore data, or trading UI.

## Safety contract

- Equity allocation is constrained by a human-set 12% hard cap.
- CIO permissions describe how much additional market risk may be considered; they do not select funds or force transactions.
- Every available feature must state its observation date, availability timestamp, source, and numeric value.
- A missing feature is `unavailable`; it is never converted into a neutral score.
- Future prices may appear only in replay outcome labels, never in decision-date evidence.

## Current modules

- `canonical_panel.py`: point-in-time data-quality validation for daily feature rows.
- `factor_evidence.py`: daily valuation, trend, breadth, and participation evidence with no weights or score thresholds.
- `cio_policy.py`: research CIO risk permissions capped at 12% equity allocation.
- `replay_daily_regime.py`: forward-return and entry-relative forward-drawdown labels for completed horizons.

## Explicit limitation

Historical index minute data is not yet point-in-time complete. Intraday and microstructure evidence must remain unavailable in daily-only research, not imputed as neutral.

## Verification

```powershell
python -m unittest scripts.backtest.regime_research.test_canonical_panel scripts.backtest.regime_research.test_factor_evidence scripts.backtest.regime_research.test_cio_policy scripts.backtest.regime_research.test_replay_daily_regime
```
