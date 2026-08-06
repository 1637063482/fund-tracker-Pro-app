"""Daily-frequency evidence extraction for market-regime research only."""

from __future__ import annotations

from statistics import fmean
from typing import Any, Iterable


def build_daily_factor_evidence(
    rows: Iterable[dict[str, Any]],
    *,
    minimum_history: int = 20,
    trend_window: int = 20,
    turnover_window: int = 5,
) -> list[dict[str, Any]]:
    """Build causal factor evidence without weights, scores, or trade decisions.

    Every output uses only rows up to the same decision date. Missing historical
    inputs remain explicit ``unavailable`` evidence; they are never converted to
    neutral scores.
    """

    ordered_rows = sorted(rows, key=lambda item: item.get("decisionDate", ""))
    output: list[dict[str, Any]] = []
    closes: list[float] = []
    valuations: list[float] = []
    turnovers: list[float] = []

    for row in ordered_rows:
        features = row.get("features") if isinstance(row.get("features"), dict) else {}
        close = _available_value(features, "equity.close")
        valuation = _available_value(features, "valuation.pe")
        turnover = _available_value(features, "market.turnover")
        up_count = _available_value(features, "breadth.upCount")
        down_count = _available_value(features, "breadth.downCount")

        if close is not None:
            closes.append(close)
        if valuation is not None:
            valuations.append(valuation)

        trend = _trend_evidence(closes, trend_window, minimum_history)
        valuation_evidence = _valuation_evidence(valuations, minimum_history)
        breadth = _breadth_evidence(up_count, down_count)
        participation = _participation_evidence(turnover, turnovers, turnover_window)
        if turnover is not None:
            turnovers.append(turnover)

        output.append({
            "decisionDate": row.get("decisionDate"),
            "valuation": valuation_evidence,
            "trend": trend,
            "breadth": breadth,
            "participation": participation,
            "intraday": _intraday_evidence(features.get("index.intraday_5m")),
        })

    return output


def _valuation_evidence(values: list[float], minimum_history: int) -> dict[str, Any]:
    if not values:
        return {"status": "unavailable", "missing": ["valuation.pe"]}
    if len(values) < minimum_history:
        return {"status": "insufficient_history", "historyCount": len(values)}
    current = values[-1]
    percentile = round(sum(value <= current for value in values) / len(values) * 100, 2)
    return {
        "status": "available",
        "current": current,
        "causalPercentile": percentile,
        "historyCount": len(values),
    }


def _trend_evidence(values: list[float], trend_window: int, minimum_history: int) -> dict[str, Any]:
    required = max(2, min(trend_window, minimum_history))
    if len(values) < required:
        return {"status": "insufficient_history", "historyCount": len(values)}
    window = values[-min(trend_window, len(values)):]
    average = fmean(window)
    current = window[-1]
    direction = "up" if current > average else "down" if current < average else "flat"
    return {
        "status": "available",
        "close": current,
        "rollingMean": round(average, 4),
        "direction": direction,
        "window": len(window),
    }


def _breadth_evidence(up_count: float | None, down_count: float | None) -> dict[str, Any]:
    missing = []
    if up_count is None:
        missing.append("breadth.upCount")
    if down_count is None:
        missing.append("breadth.downCount")
    if missing:
        return {"status": "unavailable", "missing": missing}
    denominator = up_count + down_count
    if denominator <= 0:
        return {"status": "unavailable", "missing": ["breadth.nonZeroUniverse"]}
    up_ratio = round(up_count / denominator, 4)
    signal = "broad_strength" if up_ratio >= 0.65 else "broad_weakness" if up_ratio <= 0.35 else "mixed"
    return {
        "status": "available",
        "upCount": up_count,
        "downCount": down_count,
        "upRatio": up_ratio,
        "signal": signal,
    }


def _participation_evidence(
    turnover: float | None, previous_turnovers: list[float], turnover_window: int
) -> dict[str, Any]:
    if turnover is None:
        return {"status": "unavailable", "missing": ["market.turnover"]}
    baseline = previous_turnovers[-turnover_window:]
    if not baseline:
        return {"status": "insufficient_history", "historyCount": 0}
    baseline_mean = fmean(baseline)
    if baseline_mean <= 0:
        return {"status": "unavailable", "missing": ["market.turnoverPositiveBaseline"]}
    return {
        "status": "available",
        "turnover": turnover,
        "baselineMean": round(baseline_mean, 4),
        "turnoverRatio": round(turnover / baseline_mean, 2),
        "window": len(baseline),
    }


def _intraday_evidence(feature: Any) -> dict[str, Any]:
    if not isinstance(feature, dict) or feature.get("status") != "available":
        evidence = {"status": "unavailable"}
        if isinstance(feature, dict) and feature.get("reason"):
            evidence["reason"] = feature["reason"]
        return evidence
    return {"status": "available", "source": feature.get("source")}


def _available_value(features: dict[str, Any], name: str) -> float | None:
    feature = features.get(name)
    if not isinstance(feature, dict) or feature.get("status") != "available":
        return None
    value = feature.get("value")
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    return None
