"""Point-in-time validation for research-only market-regime daily panels."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime
import json
import math
from pathlib import Path
from typing import Any, Iterable


@dataclass
class PanelQualityReport:
    """Validation result for a sequence of decision-date feature rows."""

    errors: list[str] = field(default_factory=list)
    unavailable_features: list[str] = field(default_factory=list)
    row_count: int = 0

    @property
    def is_valid(self) -> bool:
        return not self.errors


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    """Read a JSONL dataset while retaining the repository's comment convention."""

    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
        for line_number, line in enumerate(handle, start=1):
            value = line.strip()
            if not value or value.startswith("//"):
                continue
            parsed = json.loads(value)
            if not isinstance(parsed, dict):
                raise ValueError(f"{path}:{line_number} must contain a JSON object")
            rows.append(parsed)
    return rows


def validate_panel_rows(rows: Iterable[dict[str, Any]]) -> PanelQualityReport:
    """Validate that available research features existed by each decision timestamp.

    A feature is either explicitly ``unavailable`` or has the minimum provenance
    needed for point-in-time replay: its observation date, availability timestamp,
    source, and numeric value.  Missing is not treated as a neutral value.
    """

    report = PanelQualityReport()
    seen_dates: set[str] = set()

    for row in rows:
        report.row_count += 1
        decision_date = _parse_date(row.get("decisionDate"), "decisionDate", report.errors)
        decision_timestamp = _parse_datetime(
            row.get("decisionTimestamp"), "decisionTimestamp", report.errors
        )
        decision_date_text = row.get("decisionDate")
        if isinstance(decision_date_text, str):
            if decision_date_text in seen_dates:
                report.errors.append(f"duplicate decisionDate: {decision_date_text}")
            seen_dates.add(decision_date_text)

        features = row.get("features")
        if not isinstance(features, dict) or not features:
            report.errors.append("features must be a non-empty object")
            continue

        for name, feature in features.items():
            if not isinstance(name, str) or not isinstance(feature, dict):
                report.errors.append("feature entries must be named objects")
                continue

            status = feature.get("status")
            if status == "unavailable":
                report.unavailable_features.append(name)
                continue
            if status != "available":
                report.errors.append(f"{name} status must be available or unavailable")
                continue

            feature_date = _parse_date(feature.get("date"), f"{name} date", report.errors)
            available_on = _parse_datetime(
                feature.get("availableOn"), f"{name} availableOn", report.errors
            )
            source = feature.get("source")
            value = feature.get("value")

            if not isinstance(source, str) or not source.strip():
                report.errors.append(f"{name} available feature requires source")
            if not _is_number(value):
                report.errors.append(f"{name} available feature requires numeric value")
            if feature_date and decision_date and feature_date > decision_date:
                report.errors.append(f"{name} date is after decisionDate")
            if available_on and decision_timestamp and available_on > decision_timestamp:
                report.errors.append(f"{name} availableOn is after decisionTimestamp")

    return report


def _parse_date(value: Any, label: str, errors: list[str]) -> date | None:
    if not isinstance(value, str):
        errors.append(f"{label} must be an ISO date")
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        errors.append(f"{label} must be an ISO date")
        return None


def _parse_datetime(value: Any, label: str, errors: list[str]) -> datetime | None:
    if not isinstance(value, str):
        errors.append(f"{label} must be an ISO timestamp with timezone")
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        errors.append(f"{label} must be an ISO timestamp with timezone")
        return None
    if parsed.tzinfo is None:
        errors.append(f"{label} must include timezone")
        return None
    return parsed


def _is_number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )
