"""Tests for fixed-definition, point-in-time daily factor audits."""

from __future__ import annotations

import unittest

from scripts.backtest.regime_research.factor_audit import (
    build_factor_outcome_rows,
    summarize_factor_outcomes,
)


def feature(value: float, date: str) -> dict:
    return {
        "status": "available",
        "date": date,
        "availableOn": f"{date}T16:15:00+08:00",
        "source": "fixture",
        "value": value,
    }


def row(date: str, close: float, pe: float, turnover: float, up: float, down: float) -> dict:
    return {
        "decisionDate": date,
        "decisionTimestamp": f"{date}T16:15:00+08:00",
        "features": {
            "equity.close": feature(close, date),
            "valuation.pe": feature(pe, date),
            "market.turnover": feature(turnover, date),
            "breadth.upCount": feature(up, date),
            "breadth.downCount": feature(down, date),
            "index.intraday_5m": {"status": "unavailable", "reason": "fixture"},
        },
    }


class FactorAuditTests(unittest.TestCase):
    def test_builds_future_labels_and_excludes_incomplete_horizons(self) -> None:
        rows = [
            row("2025-01-02", 100, 10, 100, 500, 500),
            row("2025-01-03", 101, 20, 110, 700, 300),
            row("2025-01-06", 105, 30, 120, 800, 200),
            row("2025-01-07", 90, 40, 130, 200, 800),
        ]

        records, excluded = build_factor_outcome_rows(
            rows, horizon_days=1, minimum_history=2, trend_window=2, turnover_window=1
        )

        self.assertEqual(len(records), 3)
        self.assertEqual(excluded, 1)
        self.assertEqual(records[0]["outcome"]["forwardReturnPct"], 1.0)
        self.assertEqual(records[2]["outcome"]["forwardReturnPct"], -14.29)
        self.assertEqual(records[2]["outcome"]["maxDrawdownPct"], -14.29)
        self.assertIn("trend.up", records[1]["signals"])
        self.assertIn("breadth.broad_strength", records[1]["signals"])

    def test_summarizes_fixed_signals_by_development_and_confirmation_period(self) -> None:
        records = [
            {
                "decisionDate": "2021-12-31",
                "signals": ["trend.up"],
                "outcome": {"forwardReturnPct": 2.0, "maxDrawdownPct": -1.0},
            },
            {
                "decisionDate": "2022-01-04",
                "signals": ["trend.up", "breadth.broad_weakness"],
                "outcome": {"forwardReturnPct": -3.0, "maxDrawdownPct": -4.0},
            },
        ]

        summary = summarize_factor_outcomes(records, split_date="2022-01-01")

        self.assertEqual(summary["development"]["__baseline__"]["sampleSize"], 1)
        self.assertEqual(summary["confirmation"]["__baseline__"]["meanForwardReturnPct"], -3.0)
        self.assertEqual(summary["development"]["trend.up"]["sampleSize"], 1)
        self.assertEqual(summary["development"]["trend.up"]["positiveRatePct"], 100.0)
        self.assertEqual(summary["confirmation"]["trend.up"]["meanForwardReturnPct"], -3.0)
        self.assertEqual(summary["confirmation"]["breadth.broad_weakness"]["sampleSize"], 1)


if __name__ == "__main__":
    unittest.main()
