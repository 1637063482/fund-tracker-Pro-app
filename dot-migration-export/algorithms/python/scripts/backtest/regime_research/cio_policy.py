"""Research-only CIO market-risk permissions with a human-set equity cap."""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum


class RiskPermission(str, Enum):
    """Market permissions; none selects funds or forces a transaction."""

    BLOCK = "BLOCK"
    DEFENSIVE = "DEFENSIVE"
    NEUTRAL = "NEUTRAL"
    OPPORTUNISTIC = "OPPORTUNISTIC"
    TREND_ALLOWED = "TREND_ALLOWED"


@dataclass(frozen=True)
class RiskPermissionResult:
    permission: RiskPermission
    state_equity_ceiling: float
    maximum_post_trade_weight: float
    maximum_incremental_weight: float
    additional_risk_allowed: bool
    reduction_may_be_considered: bool


class CioRiskPolicy:
    """Constrain LLM recommendations without making fund-selection decisions."""

    _STATE_CEILINGS = {
        RiskPermission.BLOCK: 0.00,
        RiskPermission.DEFENSIVE: 0.05,
        RiskPermission.NEUTRAL: 0.08,
        RiskPermission.OPPORTUNISTIC: 0.10,
        RiskPermission.TREND_ALLOWED: 0.12,
    }

    def __init__(self, *, hard_equity_cap: float = 0.12) -> None:
        if not 0 < hard_equity_cap <= 1:
            raise ValueError("hard_equity_cap must be between 0 and 1")
        self.hard_equity_cap = hard_equity_cap

    def evaluate(
        self, permission: RiskPermission, *, current_equity_weight: float
    ) -> RiskPermissionResult:
        """Return the maximum permitted post-trade equity weight for a state.

        A restrictive state never forces an immediate sale. It merely prevents
        additional risk and tells the LLM that reduction may be considered from
        the investor's actual holdings, costs, and strategic memo.
        """

        if not 0 <= current_equity_weight <= self.hard_equity_cap:
            raise ValueError("current_equity_weight must be within the hard equity cap")
        try:
            state_ceiling = min(self._STATE_CEILINGS[permission], self.hard_equity_cap)
        except KeyError as error:
            raise ValueError(f"unknown risk permission: {permission}") from error

        maximum_post_trade_weight = min(
            self.hard_equity_cap, max(current_equity_weight, state_ceiling)
        )
        maximum_incremental_weight = round(
            max(0.0, maximum_post_trade_weight - current_equity_weight), 4
        )
        return RiskPermissionResult(
            permission=permission,
            state_equity_ceiling=state_ceiling,
            maximum_post_trade_weight=maximum_post_trade_weight,
            maximum_incremental_weight=maximum_incremental_weight,
            additional_risk_allowed=maximum_incremental_weight > 0,
            reduction_may_be_considered=current_equity_weight > state_ceiling,
        )
