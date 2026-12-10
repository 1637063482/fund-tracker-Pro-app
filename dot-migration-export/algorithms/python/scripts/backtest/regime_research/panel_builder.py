"""Build a conservative daily canonical panel from historical index sources."""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any

from scripts.backtest.regime_research.canonical_panel import read_jsonl


_DECISION_SUFFIX = "T16:15:00+08:00"


def build_index_daily_panel(
    index_daily_path: Path,
    valuation_path: Path,
    *,
    valuation_proxy_label: str = "unspecified",
    breadth_path: Path | None = None,
) -> list[dict[str, Any]]:
    """Build daily decision rows using close-at-close and prior-date valuation only.

    The valuation provider does not provide an archival publication timestamp in
    this dataset, so valuation is intentionally lagged to the previous observed
    date.  The builder carries known unavailable inputs explicitly rather than
    constructing proxy values for intraday or microstructure evidence. When a
    full-A breadth file is supplied, its same-date values are attached at the
    documented post-close decision timestamp; missing dates stay unavailable.
    """

    index_rows = sorted(read_jsonl(index_daily_path), key=lambda item: item.get("date", ""))
    valuation_rows = sorted(read_jsonl(valuation_path), key=lambda item: item.get("date", ""))
    breadth_rows = read_jsonl(breadth_path) if breadth_path else []
    _validate_index_rows(index_rows)
    _validate_valuation_rows(valuation_rows)
    _validate_breadth_rows(breadth_rows)
    breadth_by_date = {row["date"]: row for row in breadth_rows}

    panel: list[dict[str, Any]] = []
    valuation_index = 0
    prior_valuation: dict[str, Any] | None = None

    for index_row in index_rows:
        decision_date = index_row["date"]
        while valuation_index < len(valuation_rows) and valuation_rows[valuation_index]["date"] < decision_date:
            candidate = valuation_rows[valuation_index]
            if _numeric(candidate.get("pe")) or _numeric(candidate.get("pe_percentile")):
                prior_valuation = candidate
            valuation_index += 1

        breadth_row = breadth_by_date.get(decision_date)

        features = {
            "equity.close": _available(
                date=decision_date,
                available_on=_decision_timestamp(decision_date),
                source="AKShare.stock_zh_index_daily",
                value=float(index_row["close"]),
            ),
            "valuation.pePercentile": _valuation_feature(
                prior_valuation,
                decision_date,
                valuation_proxy_label,
                field="pe_percentile",
                missing_reason="No prior finite valuation percentile observation",
            ),
            "valuation.pe": _valuation_feature(
                prior_valuation,
                decision_date,
                valuation_proxy_label,
                field="pe",
                missing_reason="No prior finite raw PE observation",
            ),
            "market.turnover": _breadth_feature(
                breadth_row, "totalAmount", decision_date, "No same-day full-A turnover observation"
            ),
            "breadth.upCount": _breadth_feature(
                breadth_row, "upCount", decision_date, "No same-day full-A breadth observation"
            ),
            "breadth.downCount": _breadth_feature(
                breadth_row, "downCount", decision_date, "No same-day full-A breadth observation"
            ),
            "index.intraday_5m": _unavailable("No point-in-time index minute history"),
            "market.microstructure": _unavailable("No point-in-time microstructure history"),
        }
        panel.append({
            "decisionDate": decision_date,
            "decisionTimestamp": _decision_timestamp(decision_date),
            "features": features,
        })

    return panel


def _valuation_feature(
    row: dict[str, Any] | None,
    decision_date: str,
    proxy_label: str,
    *,
    field: str,
    missing_reason: str,
) -> dict[str, Any]:
    if row is None or not _numeric(row.get(field)):
        return _unavailable(missing_reason)
    return _available(
        date=row["date"],
        available_on=_decision_timestamp(decision_date),
        source=f"Legulegu via AKShare; valuation proxy: {proxy_label}",
        value=float(row[field]),
    )


def _breadth_feature(
    row: dict[str, Any] | None, field: str, decision_date: str, missing_reason: str
) -> dict[str, Any]:
    if row is None:
        return _unavailable(missing_reason)
    return _available(
        date=row["date"],
        available_on=_decision_timestamp(decision_date),
        source=str(row.get("source") or "Full-A daily breadth archive"),
        value=float(row[field]),
    )


def _available(*, date: str, available_on: str, source: str, value: float) -> dict[str, Any]:
    return {
        "status": "available",
        "date": date,
        "availableOn": available_on,
        "source": source,
        "value": value,
    }


def _unavailable(reason: str) -> dict[str, str]:
    return {"status": "unavailable", "reason": reason}


def _decision_timestamp(decision_date: str) -> str:
    return f"{decision_date}{_DECISION_SUFFIX}"


def _validate_index_rows(rows: list[dict[str, Any]]) -> None:
    if not rows:
        raise ValueError("index daily dataset is empty")
    for row in rows:
        if not isinstance(row.get("date"), str) or not _numeric(row.get("close")):
            raise ValueError("index daily rows require date and numeric close")


def _validate_valuation_rows(rows: list[dict[str, Any]]) -> None:
    for row in rows:
        if not isinstance(row.get("date"), str):
            raise ValueError("valuation rows require a date")
        for field in ("pe", "pe_percentile"):
            if field in row and not _numeric_or_non_finite(row[field]):
                raise ValueError(f"valuation row {field} must be numeric when present")
        if "pe" not in row and "pe_percentile" not in row:
            raise ValueError("valuation rows require pe or pe_percentile")


def _validate_breadth_rows(rows: list[dict[str, Any]]) -> None:
    seen_dates: set[str] = set()
    for row in rows:
        date = row.get("date")
        if (
            not isinstance(date, str)
            or date in seen_dates
            or not _numeric(row.get("upCount"))
            or not _numeric(row.get("downCount"))
            or not _numeric(row.get("totalAmount"))
        ):
            raise ValueError("breadth rows require unique date, upCount, downCount, and totalAmount")
        seen_dates.add(date)


def _numeric(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


def _numeric_or_non_finite(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def main() -> int:
    parser = argparse.ArgumentParser(description="Build a research-only daily market panel")
    parser.add_argument("--index-daily", type=Path, required=True)
    parser.add_argument("--valuation", type=Path, required=True)
    parser.add_argument("--valuation-proxy", required=True)
    parser.add_argument("--breadth", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    panel = build_index_daily_panel(
        args.index_daily,
        args.valuation,
        valuation_proxy_label=args.valuation_proxy,
        breadth_path=args.breadth,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in panel), encoding="utf-8"
    )
    print(f"OK rows={len(panel)} output={args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
