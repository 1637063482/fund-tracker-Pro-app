"""Tests for point-in-time daily market-regime panel validation."""

from __future__ import annotations

import unittest

from scripts.backtest.regime_research.canonical_panel import validate_panel_rows


def available_feature(*, date: str, available_on: str, value: float = 1.0) -> dict:
    return {
        "status": "available",
        "date": date,
        "availableOn": available_on,
        "source": "fixture",
        "value": value,
    }


class CanonicalPanelValidationTests(unittest.TestCase):
    def test_accepts_point_in_time_available_and_explicitly_unavailable_features(self) -> None:
        report = validate_panel_rows([
            {
                "decisionDate": "2025-01-02",
                "decisionTimestamp": "2025-01-02T16:15:00+08:00",
                "features": {
                    "sh000001.close": available_feature(
                        date="2025-01-02", available_on="2025-01-02T15:10:00+08:00", value=3250.0
                    ),
                    "index.intraday_5m": {
                        "status": "unavailable",
                        "reason": "No point-in-time historical source",
                    },
                },
            }
        ])

        self.assertTrue(report.is_valid)
        self.assertEqual(report.unavailable_features, ["index.intraday_5m"])
        self.assertEqual(report.errors, [])

    def test_rejects_duplicate_decision_dates(self) -> None:
        row = {
            "decisionDate": "2025-01-02",
            "decisionTimestamp": "2025-01-02T16:15:00+08:00",
            "features": {"sh000001.close": available_feature(date="2025-01-02", available_on="2025-01-02T15:10:00+08:00")},
        }

        report = validate_panel_rows([row, row])

        self.assertFalse(report.is_valid)
        self.assertIn("duplicate decisionDate: 2025-01-02", report.errors)

    def test_rejects_feature_known_after_the_decision_timestamp(self) -> None:
        report = validate_panel_rows([
            {
                "decisionDate": "2025-01-02",
                "decisionTimestamp": "2025-01-02T16:15:00+08:00",
                "features": {
                    "credit.spread": available_feature(
                        date="2025-01-02", available_on="2025-01-03T09:00:00+08:00"
                    )
                },
            }
        ])

        self.assertFalse(report.is_valid)
        self.assertIn("credit.spread availableOn is after decisionTimestamp", report.errors)

    def test_rejects_feature_observed_after_its_decision_date(self) -> None:
        report = validate_panel_rows([
            {
                "decisionDate": "2025-01-02",
                "decisionTimestamp": "2025-01-02T16:15:00+08:00",
                "features": {
                    "sh000001.close": available_feature(
                        date="2025-01-03", available_on="2025-01-02T15:10:00+08:00"
                    )
                },
            }
        ])

        self.assertFalse(report.is_valid)
        self.assertIn("sh000001.close date is after decisionDate", report.errors)

    def test_rejects_available_feature_without_source_or_value(self) -> None:
        report = validate_panel_rows([
            {
                "decisionDate": "2025-01-02",
                "decisionTimestamp": "2025-01-02T16:15:00+08:00",
                "features": {
                    "turnover": {
                        "status": "available",
                        "date": "2025-01-02",
                        "availableOn": "2025-01-02T15:10:00+08:00",
                        "source": "",
                        "value": None,
                    }
                },
            }
        ])

        self.assertFalse(report.is_valid)
        self.assertIn("turnover available feature requires source", report.errors)
        self.assertIn("turnover available feature requires numeric value", report.errors)

    def test_rejects_non_finite_available_feature_values(self) -> None:
        report = validate_panel_rows([
            {
                "decisionDate": "2025-01-02",
                "decisionTimestamp": "2025-01-02T16:15:00+08:00",
                "features": {
                    "valuation.pePercentile": available_feature(
                        date="2025-01-02",
                        available_on="2025-01-02T15:10:00+08:00",
                        value=float("nan"),
                    )
                },
            }
        ])

        self.assertFalse(report.is_valid)
        self.assertIn("valuation.pePercentile available feature requires numeric value", report.errors)


if __name__ == "__main__":
    unittest.main()
