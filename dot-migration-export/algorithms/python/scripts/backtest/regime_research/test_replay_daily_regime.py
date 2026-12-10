"""Tests for point-in-time daily market-regime replay labels."""

from __future__ import annotations

import unittest

from scripts.backtest.regime_research.replay_daily_regime import replay_daily_regime


def feature(value: float, date: str) -> dict:
    return {
        "status": "available",
        "date": date,
        "availableOn": f"{date}T15:10:00+08:00",
        "source": "fixture",
        "value": value,
    }


def row(date: str, close: float, permission: str = "NEUTRAL") -> dict:
    return {
        "decisionDate": date,
        "decisionTimestamp": f"{date}T16:15:00+08:00",
        "cioPermission": permission,
        "features": {
            "equity.close": feature(close, date),
            "valuation.pePercentile": feature(50, date),
            "market.turnover": feature(100, date),
            "breadth.upCount": feature(500, date),
            "breadth.downCount": feature(500, date),
            "index.intraday_5m": {"status": "unavailable", "reason": "fixture"},
        },
    }


class DailyRegimeReplayTests(unittest.TestCase):
    def test_labels_forward_return_and_max_drawdown_without_using_future_features(self) -> None:
        rows = [
            row("2025-01-02", 100, "DEFENSIVE"),
            row("2025-01-03", 90),
            row("2025-01-06", 110),
            row("2025-01-07", 120),
        ]

        records = replay_daily_regime(rows, horizons=(2,))

        self.assertEqual(len(records), 2)
        first = records[0]
        self.assertEqual(first["permission"], "DEFENSIVE")
        self.assertEqual(first["outcomes"]["forwardReturn2d"], 0.1)
        self.assertEqual(first["outcomes"]["forwardMaxDrawdown2d"], -0.1)
        self.assertEqual(first["evidence"]["trend"]["historyCount"], 1)

    def test_excludes_decision_dates_without_a_complete_forward_horizon(self) -> None:
        rows = [
            row("2025-01-02", 100),
            row("2025-01-03", 101),
            row("2025-01-06", 102),
            row("2025-01-07", 103),
        ]

        records = replay_daily_regime(rows, horizons=(2, 3))

        self.assertEqual([record["decisionDate"] for record in records], ["2025-01-02"])

    def test_rejects_invalid_panel_rows_before_replay(self) -> None:
        invalid = row("2025-01-02", 100)
        invalid["features"]["equity.close"]["availableOn"] = "2025-01-03T09:00:00+08:00"

        with self.assertRaises(ValueError):
            replay_daily_regime([invalid], horizons=(1,))


if __name__ == "__main__":
    unittest.main()
