"""Tests for daily-only market-regime factor evidence."""

from __future__ import annotations

import unittest

from scripts.backtest.regime_research.factor_evidence import build_daily_factor_evidence


def feature(value: float, date: str) -> dict:
    return {
        "status": "available",
        "date": date,
        "availableOn": f"{date}T15:10:00+08:00",
        "source": "fixture",
        "value": value,
    }


def row(date: str, close: float, valuation: float, turnover: float, up: float, down: float) -> dict:
    return {
        "decisionDate": date,
        "decisionTimestamp": f"{date}T16:15:00+08:00",
        "features": {
            "equity.close": feature(close, date),
            "valuation.pe": feature(valuation, date),
            "market.turnover": feature(turnover, date),
            "breadth.upCount": feature(up, date),
            "breadth.downCount": feature(down, date),
            "index.intraday_5m": {
                "status": "unavailable",
                "reason": "No point-in-time minute history",
            },
        },
    }


class FactorEvidenceTests(unittest.TestCase):
    def test_valuation_percentile_is_causal(self) -> None:
        rows = [
            row("2025-01-02", 100, 10, 100, 500, 500),
            row("2025-01-03", 101, 20, 100, 500, 500),
            row("2025-01-06", 102, 30, 100, 500, 500),
        ]

        before_future_append = build_daily_factor_evidence(rows, minimum_history=2)
        after_future_append = build_daily_factor_evidence(
            rows + [row("2025-01-07", 103, 0, 100, 500, 500)], minimum_history=2
        )

        self.assertEqual(before_future_append[2]["valuation"]["causalPercentile"], 100.0)
        self.assertEqual(before_future_append, after_future_append[:3])

    def test_trend_breadth_and_turnover_are_calculated_from_daily_inputs(self) -> None:
        rows = [
            row("2025-01-02", 100, 50, 100, 500, 500),
            row("2025-01-03", 102, 50, 120, 900, 300),
            row("2025-01-06", 105, 50, 180, 1200, 300),
        ]

        evidence = build_daily_factor_evidence(rows, minimum_history=2, trend_window=3, turnover_window=2)[2]

        self.assertEqual(evidence["trend"]["status"], "available")
        self.assertEqual(evidence["trend"]["direction"], "up")
        self.assertEqual(evidence["breadth"]["upRatio"], 0.8)
        self.assertEqual(evidence["breadth"]["signal"], "broad_strength")
        self.assertEqual(evidence["participation"]["turnoverRatio"], 1.64)

    def test_missing_intraday_history_stays_unavailable_not_neutral(self) -> None:
        evidence = build_daily_factor_evidence(
            [row("2025-01-02", 100, 50, 100, 500, 500)], minimum_history=2
        )[0]

        self.assertEqual(evidence["intraday"]["status"], "unavailable")
        self.assertNotIn("score", evidence["intraday"])

    def test_missing_required_daily_feature_is_unavailable(self) -> None:
        incomplete = row("2025-01-02", 100, 50, 100, 500, 500)
        del incomplete["features"]["breadth.downCount"]

        evidence = build_daily_factor_evidence([incomplete], minimum_history=2)[0]

        self.assertEqual(evidence["breadth"]["status"], "unavailable")
        self.assertIn("breadth.downCount", evidence["breadth"]["missing"])


if __name__ == "__main__":
    unittest.main()
