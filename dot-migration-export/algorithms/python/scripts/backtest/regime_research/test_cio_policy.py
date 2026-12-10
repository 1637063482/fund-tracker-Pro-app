"""Tests for the research-only CIO market-risk permission policy."""

from __future__ import annotations

import unittest

from scripts.backtest.regime_research.cio_policy import CioRiskPolicy, RiskPermission


class CioRiskPolicyTests(unittest.TestCase):
    def setUp(self) -> None:
        self.policy = CioRiskPolicy(hard_equity_cap=0.12)

    def test_block_and_defensive_never_authorize_new_equity_risk(self) -> None:
        for permission in (RiskPermission.BLOCK, RiskPermission.DEFENSIVE):
            result = self.policy.evaluate(permission, current_equity_weight=0.054)
            self.assertEqual(result.maximum_incremental_weight, 0.0)
            self.assertFalse(result.additional_risk_allowed)

    def test_neutral_opportunistic_and_trend_permissions_have_progressive_ceilings(self) -> None:
        neutral = self.policy.evaluate(RiskPermission.NEUTRAL, current_equity_weight=0.054)
        opportunistic = self.policy.evaluate(RiskPermission.OPPORTUNISTIC, current_equity_weight=0.054)
        trend = self.policy.evaluate(RiskPermission.TREND_ALLOWED, current_equity_weight=0.054)

        self.assertEqual(neutral.state_equity_ceiling, 0.08)
        self.assertEqual(neutral.maximum_incremental_weight, 0.026)
        self.assertEqual(opportunistic.state_equity_ceiling, 0.1)
        self.assertEqual(trend.state_equity_ceiling, 0.12)
        self.assertEqual(trend.maximum_incremental_weight, 0.066)

    def test_no_permission_can_exceed_the_hard_cap(self) -> None:
        result = self.policy.evaluate(RiskPermission.TREND_ALLOWED, current_equity_weight=0.11)

        self.assertEqual(result.maximum_post_trade_weight, 0.12)
        self.assertEqual(result.maximum_incremental_weight, 0.01)
        self.assertLessEqual(result.maximum_post_trade_weight, self.policy.hard_equity_cap)

    def test_existing_weight_above_a_state_ceiling_does_not_force_a_trade(self) -> None:
        result = self.policy.evaluate(RiskPermission.DEFENSIVE, current_equity_weight=0.08)

        self.assertEqual(result.maximum_incremental_weight, 0.0)
        self.assertEqual(result.maximum_post_trade_weight, 0.08)
        self.assertTrue(result.reduction_may_be_considered)

    def test_invalid_current_weight_is_rejected(self) -> None:
        with self.assertRaises(ValueError):
            self.policy.evaluate(RiskPermission.NEUTRAL, current_equity_weight=0.121)


if __name__ == "__main__":
    unittest.main()
