"""Tests for building the daily research panel from raw historical files."""

from __future__ import annotations

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from scripts.backtest.regime_research.panel_builder import build_index_daily_panel


def write_jsonl(path: Path, rows: list[dict]) -> None:
    path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")


class PanelBuilderTests(unittest.TestCase):
    def test_uses_same_day_close_and_conservatively_lagged_valuation(self) -> None:
        with TemporaryDirectory() as directory:
            root = Path(directory)
            daily = root / "index.jsonl"
            valuation = root / "valuation.jsonl"
            write_jsonl(daily, [
                {"date": "2025-01-02", "close": 3200},
                {"date": "2025-01-03", "close": 3210},
            ])
            write_jsonl(valuation, [
                {"date": "2025-01-02", "pe": 10.0, "pe_percentile": 25.0},
                {"date": "2025-01-03", "pe": 11.0, "pe_percentile": 30.0},
            ])

            panel = build_index_daily_panel(daily, valuation)

        self.assertEqual(panel[0]["features"]["equity.close"]["value"], 3200.0)
        self.assertEqual(panel[0]["features"]["valuation.pePercentile"]["status"], "unavailable")
        second_valuation = panel[1]["features"]["valuation.pePercentile"]
        self.assertEqual(second_valuation["date"], "2025-01-02")
        self.assertEqual(second_valuation["value"], 25.0)
        self.assertEqual(second_valuation["availableOn"], "2025-01-03T16:15:00+08:00")
        self.assertEqual(panel[1]["features"]["valuation.pe"]["value"], 10.0)

    def test_marks_nonreplayable_inputs_as_unavailable(self) -> None:
        with TemporaryDirectory() as directory:
            root = Path(directory)
            daily = root / "index.jsonl"
            valuation = root / "valuation.jsonl"
            write_jsonl(daily, [{"date": "2025-01-02", "close": 3200}])
            write_jsonl(valuation, [])

            panel = build_index_daily_panel(daily, valuation)

        features = panel[0]["features"]
        self.assertEqual(features["market.turnover"]["status"], "unavailable")
        self.assertEqual(features["breadth.upCount"]["status"], "unavailable")
        self.assertEqual(features["index.intraday_5m"]["status"], "unavailable")

    def test_joins_only_same_day_full_a_breadth_without_future_backfill(self) -> None:
        with TemporaryDirectory() as directory:
            root = Path(directory)
            daily = root / "index.jsonl"
            valuation = root / "valuation.jsonl"
            breadth = root / "breadth.jsonl"
            write_jsonl(daily, [
                {"date": "2025-01-02", "close": 3200},
                {"date": "2025-01-03", "close": 3210},
            ])
            write_jsonl(valuation, [])
            write_jsonl(breadth, [{
                "date": "2025-01-03",
                "upCount": 110,
                "downCount": 90,
                "totalAmount": 123456.0,
                "source": "official full-A daily archive",
            }])

            panel = build_index_daily_panel(daily, valuation, breadth_path=breadth)

        first_features = panel[0]["features"]
        self.assertEqual(first_features["breadth.upCount"]["status"], "unavailable")
        self.assertEqual(first_features["market.turnover"]["status"], "unavailable")
        second_features = panel[1]["features"]
        self.assertEqual(second_features["breadth.upCount"]["value"], 110.0)
        self.assertEqual(second_features["breadth.downCount"]["value"], 90.0)
        self.assertEqual(second_features["market.turnover"]["value"], 123456.0)
        self.assertEqual(
            second_features["breadth.upCount"]["availableOn"], "2025-01-03T16:15:00+08:00"
        )

    def test_keeps_non_finite_valuation_observations_unavailable(self) -> None:
        with TemporaryDirectory() as directory:
            root = Path(directory)
            daily = root / "index.jsonl"
            valuation = root / "valuation.jsonl"
            write_jsonl(daily, [
                {"date": "2025-01-02", "close": 3200},
                {"date": "2025-01-03", "close": 3210},
                {"date": "2025-01-06", "close": 3220},
            ])
            write_jsonl(valuation, [
                {"date": "2025-01-02", "pe_percentile": float("nan")},
                {"date": "2025-01-03", "pe_percentile": 35.0},
            ])

            panel = build_index_daily_panel(daily, valuation)

        self.assertEqual(panel[1]["features"]["valuation.pePercentile"]["status"], "unavailable")
        self.assertEqual(panel[2]["features"]["valuation.pePercentile"]["value"], 35.0)


if __name__ == "__main__":
    unittest.main()
