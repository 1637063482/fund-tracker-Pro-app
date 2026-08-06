"""Tests for attributable and corroborated market-news event evidence."""

from __future__ import annotations

import unittest

from scripts.backtest.news_research.event_contract import assess_event_records


def event(*, event_id: str, source_url: str, tier: str, cluster_id: str = "policy-1") -> dict:
    return {
        "eventId": event_id,
        "clusterId": cluster_id,
        "sourceUrl": source_url,
        "publishedAt": "2025-01-02T10:00:00+08:00",
        "firstSeenAt": "2025-01-02T10:02:00+08:00",
        "expiresAt": "2025-01-05T16:15:00+08:00",
        "sourceTier": tier,
        "eventType": "monetary_policy",
        "affectedFactors": ["macro_liquidity"],
        "evidenceConfidence": 0.8,
        "marketImpact": {"direction": "risk_on", "rationale": "fixture"},
    }


class EventContractTests(unittest.TestCase):
    def test_primary_source_can_be_auxiliary_evidence_on_its_own(self) -> None:
        assessment = assess_event_records([
            event(event_id="pboc-1", source_url="https://www.pbc.gov.cn/notice", tier="primary")
        ])

        self.assertEqual(assessment.errors, [])
        self.assertTrue(assessment.usability["pboc-1"].eligible_as_auxiliary_evidence)

    def test_professional_source_requires_independent_corroboration_in_its_cluster(self) -> None:
        records = [
            event(event_id="news-1", source_url="https://provider-one.example/a", tier="professional"),
            event(event_id="news-2", source_url="https://provider-two.example/b", tier="professional"),
        ]

        assessment = assess_event_records(records)

        self.assertTrue(assessment.usability["news-1"].eligible_as_auxiliary_evidence)
        self.assertTrue(assessment.usability["news-2"].eligible_as_auxiliary_evidence)

    def test_duplicate_reports_from_one_domain_do_not_count_as_corroboration(self) -> None:
        records = [
            event(event_id="news-1", source_url="https://provider.example/a", tier="professional"),
            event(event_id="news-2", source_url="https://provider.example/b", tier="professional"),
        ]

        assessment = assess_event_records(records)

        self.assertFalse(assessment.usability["news-1"].eligible_as_auxiliary_evidence)
        self.assertFalse(assessment.usability["news-2"].eligible_as_auxiliary_evidence)

    def test_missing_url_or_timestamp_and_unsupported_impact_are_rejected(self) -> None:
        invalid = event(event_id="bad-1", source_url="", tier="professional")
        invalid["publishedAt"] = ""
        invalid["marketImpact"] = {"direction": "risk_on"}

        assessment = assess_event_records([invalid])

        self.assertIn("bad-1 requires an absolute sourceUrl", assessment.errors)
        self.assertIn("bad-1 publishedAt must be an ISO timestamp with timezone", assessment.errors)
        self.assertIn("bad-1 marketImpact requires a rationale", assessment.errors)


if __name__ == "__main__":
    unittest.main()
