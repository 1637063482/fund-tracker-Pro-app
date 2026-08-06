"""Provenance and corroboration rules for research-only market-news events."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Iterable
from urllib.parse import urlparse


_SOURCE_TIERS = {"primary", "professional", "context"}
_IMPACT_DIRECTIONS = {"risk_on", "risk_off", "mixed"}


@dataclass(frozen=True)
class EventUsability:
    eligible_as_auxiliary_evidence: bool
    reason: str


@dataclass
class EventAssessment:
    errors: list[str] = field(default_factory=list)
    usability: dict[str, EventUsability] = field(default_factory=dict)


def assess_event_records(records: Iterable[dict[str, Any]]) -> EventAssessment:
    """Validate event provenance and decide whether it may assist an LLM judgment.

    Events are never numerical factor scores. A valid primary-source event may be
    auxiliary evidence on its own; professional reporting needs two independent
    source domains in the same semantic event cluster. Commentary is context only.
    """

    materialized = list(records)
    assessment = EventAssessment()
    valid_ids: set[str] = set()
    cluster_domains: dict[str, set[str]] = {}
    parsed_events: list[tuple[str, dict[str, Any], bool]] = []

    for record in materialized:
        event_id, is_valid = _validate_record(record, assessment.errors, valid_ids)
        parsed_events.append((event_id, record, is_valid))
        if is_valid:
            valid_ids.add(event_id)
            cluster_id = record["clusterId"]
            cluster_domains.setdefault(cluster_id, set()).add(urlparse(record["sourceUrl"]).netloc.lower())

    for event_id, record, is_valid in parsed_events:
        if not is_valid:
            assessment.usability[event_id] = EventUsability(False, "invalid_event_record")
            continue
        tier = record["sourceTier"]
        if tier == "primary":
            assessment.usability[event_id] = EventUsability(True, "primary_source")
        elif tier == "professional":
            domains = cluster_domains[record["clusterId"]]
            if len(domains) >= 2:
                assessment.usability[event_id] = EventUsability(True, "independent_professional_corroboration")
            else:
                assessment.usability[event_id] = EventUsability(False, "needs_independent_corroboration")
        else:
            assessment.usability[event_id] = EventUsability(False, "context_only_source")

    return assessment


def _validate_record(record: Any, errors: list[str], known_ids: set[str]) -> tuple[str, bool]:
    if not isinstance(record, dict):
        errors.append("event record must be an object")
        return "<invalid>", False
    event_id = record.get("eventId")
    safe_event_id = event_id if isinstance(event_id, str) and event_id else "<invalid>"
    valid = True
    if safe_event_id == "<invalid>":
        errors.append("event requires eventId")
        valid = False
    elif safe_event_id in known_ids:
        errors.append(f"duplicate eventId: {safe_event_id}")
        valid = False

    source_url = record.get("sourceUrl")
    parsed_url = urlparse(source_url) if isinstance(source_url, str) else None
    if not parsed_url or parsed_url.scheme not in {"http", "https"} or not parsed_url.netloc:
        errors.append(f"{safe_event_id} requires an absolute sourceUrl")
        valid = False

    published = _parse_timestamp(record.get("publishedAt"), f"{safe_event_id} publishedAt", errors)
    first_seen = _parse_timestamp(record.get("firstSeenAt"), f"{safe_event_id} firstSeenAt", errors)
    expires = _parse_timestamp(record.get("expiresAt"), f"{safe_event_id} expiresAt", errors)
    if published and first_seen and first_seen < published:
        errors.append(f"{safe_event_id} firstSeenAt cannot precede publishedAt")
        valid = False
    if published and expires and expires <= published:
        errors.append(f"{safe_event_id} expiresAt must be after publishedAt")
        valid = False

    if record.get("sourceTier") not in _SOURCE_TIERS:
        errors.append(f"{safe_event_id} sourceTier must be primary, professional, or context")
        valid = False
    if not isinstance(record.get("clusterId"), str) or not record["clusterId"].strip():
        errors.append(f"{safe_event_id} requires clusterId")
        valid = False
    if not isinstance(record.get("eventType"), str) or not record["eventType"].strip():
        errors.append(f"{safe_event_id} requires eventType")
        valid = False
    factors = record.get("affectedFactors")
    if not isinstance(factors, list) or not factors or not all(isinstance(item, str) and item for item in factors):
        errors.append(f"{safe_event_id} requires affectedFactors")
        valid = False
    confidence = record.get("evidenceConfidence")
    if not isinstance(confidence, (int, float)) or isinstance(confidence, bool) or not 0 <= confidence <= 1:
        errors.append(f"{safe_event_id} evidenceConfidence must be between 0 and 1")
        valid = False

    impact = record.get("marketImpact")
    if not isinstance(impact, dict):
        errors.append(f"{safe_event_id} requires marketImpact")
        valid = False
    else:
        if impact.get("direction") not in _IMPACT_DIRECTIONS:
            errors.append(f"{safe_event_id} marketImpact direction is invalid")
            valid = False
        if not isinstance(impact.get("rationale"), str) or not impact["rationale"].strip():
            errors.append(f"{safe_event_id} marketImpact requires a rationale")
            valid = False
    return safe_event_id, valid


def _parse_timestamp(value: Any, label: str, errors: list[str]) -> datetime | None:
    if not isinstance(value, str):
        errors.append(f"{label} must be an ISO timestamp with timezone")
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        errors.append(f"{label} must be an ISO timestamp with timezone")
        return None
    if parsed.tzinfo is None:
        errors.append(f"{label} must be an ISO timestamp with timezone")
        return None
    return parsed
