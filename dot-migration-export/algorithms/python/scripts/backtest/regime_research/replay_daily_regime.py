"""Point-in-time replay labels for daily market-regime research."""

from __future__ import annotations

from typing import Any, Iterable, Sequence

from scripts.backtest.regime_research.canonical_panel import validate_panel_rows
from scripts.backtest.regime_research.factor_evidence import build_daily_factor_evidence


def replay_daily_regime(
    rows: Iterable[dict[str, Any]], *, horizons: Sequence[int] = (20, 60)
) -> list[dict[str, Any]]:
    """Create research labels while keeping decision-date evidence point-in-time.

    Future closes are used only in the returned outcome labels. The evidence
    attached to a decision record is built from observations through that record.
    Rows lacking every requested forward horizon are excluded.
    """

    normalized_horizons = _validate_horizons(horizons)
    ordered_rows = sorted(rows, key=lambda item: item.get("decisionDate", ""))
    quality = validate_panel_rows(ordered_rows)
    if not quality.is_valid:
        raise ValueError("invalid canonical panel: " + "; ".join(quality.errors))

    closes = [_close_from_row(row) for row in ordered_rows]
    if any(close is None for close in closes):
        raise ValueError("all replay rows require an available equity.close feature")

    evidence_by_row = build_daily_factor_evidence(ordered_rows)
    maximum_horizon = max(normalized_horizons)
    records: list[dict[str, Any]] = []
    for index, row in enumerate(ordered_rows):
        if index + maximum_horizon >= len(ordered_rows):
            continue
        current_close = closes[index]
        assert current_close is not None
        outcomes = {}
        for horizon in normalized_horizons:
            future_closes = closes[index + 1:index + horizon + 1]
            if any(value is None for value in future_closes):
                raise ValueError("forward horizon contains unavailable equity.close feature")
            numeric_future = [float(value) for value in future_closes]
            outcomes[f"forwardReturn{horizon}d"] = round(
                numeric_future[-1] / current_close - 1, 6
            )
            outcomes[f"forwardMaxDrawdown{horizon}d"] = round(
                min(numeric_future) / current_close - 1, 6
            )

        records.append({
            "decisionDate": row.get("decisionDate"),
            "permission": row.get("cioPermission", "UNSPECIFIED"),
            "evidence": evidence_by_row[index],
            "outcomes": outcomes,
        })
    return records


def _validate_horizons(horizons: Sequence[int]) -> tuple[int, ...]:
    if not horizons:
        raise ValueError("at least one forward horizon is required")
    normalized = tuple(sorted(set(horizons)))
    if any(not isinstance(horizon, int) or horizon <= 0 for horizon in normalized):
        raise ValueError("forward horizons must be positive integers")
    return normalized


def _close_from_row(row: dict[str, Any]) -> float | None:
    features = row.get("features")
    if not isinstance(features, dict):
        return None
    close = features.get("equity.close")
    if not isinstance(close, dict) or close.get("status") != "available":
        return None
    value = close.get("value")
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    return None
