"""Fixed-definition, research-only audits of daily market factor evidence."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from statistics import fmean, median
from typing import Any, Iterable

from scripts.backtest.regime_research.canonical_panel import read_jsonl
from scripts.backtest.regime_research.factor_evidence import build_daily_factor_evidence


def build_factor_outcome_rows(
    rows: Iterable[dict[str, Any]],
    *,
    horizon_days: int = 20,
    minimum_history: int = 250,
    trend_window: int = 60,
    turnover_window: int = 20,
) -> tuple[list[dict[str, Any]], int]:
    """Attach future-only labels to fixed daily factor states for research.

    The signals are calculated before any future close is read. Forward return
    and maximum loss versus the entry close are labels only; they are not a
    trading simulation or a recommendation engine.
    """

    if horizon_days < 1:
        raise ValueError("horizon_days must be at least one")
    ordered_rows = sorted(rows, key=lambda item: item.get("decisionDate", ""))
    evidence = build_daily_factor_evidence(
        ordered_rows,
        minimum_history=minimum_history,
        trend_window=trend_window,
        turnover_window=turnover_window,
    )
    closes = [_available_close(row) for row in ordered_rows]
    output: list[dict[str, Any]] = []
    excluded = 0

    for index, (row, close, row_evidence) in enumerate(zip(ordered_rows, closes, evidence)):
        future_slice = closes[index + 1:index + horizon_days + 1]
        if len(future_slice) != horizon_days or close is None or any(value is None for value in future_slice):
            excluded += 1
            continue
        future_closes = [float(value) for value in future_slice if value is not None]
        path_returns = [(value / close - 1) * 100 for value in future_closes]
        output.append({
            "decisionDate": row.get("decisionDate"),
            "signals": _fixed_signals(row_evidence),
            "outcome": {
                "forwardReturnPct": round(path_returns[-1], 2),
                "maxDrawdownPct": round(min(0.0, min(path_returns)), 2),
            },
        })

    return output, excluded


def summarize_factor_outcomes(
    records: Iterable[dict[str, Any]], *, split_date: str = "2022-01-01"
) -> dict[str, dict[str, dict[str, float | int]]]:
    """Summarize fixed factor states in a predeclared development/confirmation split."""

    grouped: dict[str, dict[str, list[dict[str, float]]]] = {
        "development": {"__baseline__": []},
        "confirmation": {"__baseline__": []},
    }
    for record in records:
        decision_date = record.get("decisionDate")
        outcome = record.get("outcome")
        if not isinstance(decision_date, str) or not isinstance(outcome, dict):
            continue
        forward_return = outcome.get("forwardReturnPct")
        max_drawdown = outcome.get("maxDrawdownPct")
        if not _finite_number(forward_return) or not _finite_number(max_drawdown):
            continue
        segment = "development" if decision_date < split_date else "confirmation"
        metric_row = {
            "forwardReturnPct": float(forward_return),
            "maxDrawdownPct": float(max_drawdown),
        }
        grouped[segment]["__baseline__"].append(metric_row)
        signals = record.get("signals")
        if not isinstance(signals, list):
            continue
        for signal in set(signal for signal in signals if isinstance(signal, str)):
            grouped[segment].setdefault(signal, []).append(metric_row)

    return {
        segment: {
            signal: _metrics(values)
            for signal, values in sorted(signal_groups.items())
        }
        for segment, signal_groups in grouped.items()
    }


def _fixed_signals(evidence: dict[str, Any]) -> list[str]:
    signals: list[str] = []
    valuation = evidence.get("valuation")
    if isinstance(valuation, dict) and valuation.get("status") == "available":
        percentile = valuation.get("causalPercentile")
        if _finite_number(percentile):
            if float(percentile) <= 20:
                signals.append("valuation.low_pe")
            elif float(percentile) >= 80:
                signals.append("valuation.high_pe")
            else:
                signals.append("valuation.mid_pe")

    trend = evidence.get("trend")
    if isinstance(trend, dict) and trend.get("status") == "available":
        direction = trend.get("direction")
        if direction in {"up", "down", "flat"}:
            signals.append(f"trend.{direction}")

    breadth = evidence.get("breadth")
    if isinstance(breadth, dict) and breadth.get("status") == "available":
        signal = breadth.get("signal")
        if signal in {"broad_strength", "broad_weakness", "mixed"}:
            signals.append(f"breadth.{signal}")

    participation = evidence.get("participation")
    if isinstance(participation, dict) and participation.get("status") == "available":
        ratio = participation.get("turnoverRatio")
        if _finite_number(ratio):
            if float(ratio) >= 1.2:
                signals.append("participation.expanding")
            elif float(ratio) <= 0.8:
                signals.append("participation.contracting")
            else:
                signals.append("participation.normal")

    return signals


def _available_close(row: dict[str, Any]) -> float | None:
    features = row.get("features")
    if not isinstance(features, dict):
        return None
    close = features.get("equity.close")
    if not isinstance(close, dict) or close.get("status") != "available":
        return None
    value = close.get("value")
    return float(value) if _finite_number(value) and float(value) > 0 else None


def _metrics(values: list[dict[str, float]]) -> dict[str, float | int]:
    returns = [value["forwardReturnPct"] for value in values]
    drawdowns = [value["maxDrawdownPct"] for value in values]
    return {
        "sampleSize": len(values),
        "meanForwardReturnPct": round(fmean(returns), 2),
        "medianForwardReturnPct": round(median(returns), 2),
        "positiveRatePct": round(sum(value > 0 for value in returns) / len(returns) * 100, 2),
        "meanMaxDrawdownPct": round(fmean(drawdowns), 2),
    }


def _finite_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and float("-inf") < float(value) < float("inf")


def main() -> int:
    parser = argparse.ArgumentParser(description="Audit fixed daily market factor states without trading rules")
    parser.add_argument("--panel", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--horizon-days", type=int, default=20)
    parser.add_argument("--split-date", default="2022-01-01")
    parser.add_argument("--minimum-history", type=int, default=250)
    parser.add_argument("--trend-window", type=int, default=60)
    parser.add_argument("--turnover-window", type=int, default=20)
    args = parser.parse_args()

    records, excluded = build_factor_outcome_rows(
        read_jsonl(args.panel),
        horizon_days=args.horizon_days,
        minimum_history=args.minimum_history,
        trend_window=args.trend_window,
        turnover_window=args.turnover_window,
    )
    output = {
        "researchOnly": True,
        "horizonTradingDays": args.horizon_days,
        "splitDate": args.split_date,
        "signalDefinitions": {
            "valuation": "raw PE causal percentile: low <=20, high >=80",
            "trend": "close relative to trailing rolling mean",
            "breadth": "up ratio: strength >=0.65, weakness <=0.35",
            "participation": "turnover ratio to trailing mean: expanding >=1.2, contracting <=0.8",
        },
        "recordCount": len(records),
        "excludedIncompleteOutcomes": excluded,
        "summary": summarize_factor_outcomes(records, split_date=args.split_date),
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"OK records={len(records)} excluded={excluded} output={args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
