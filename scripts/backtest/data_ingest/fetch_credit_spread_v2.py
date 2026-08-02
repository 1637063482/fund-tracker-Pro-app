"""获取中债 AAA 中短期票据相对国债的真实收益率信用利差。"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pandas as pd


CURVE_COLUMN = "曲线名称"
DATE_COLUMN = "日期"
GOVERNMENT_CURVE = "中债国债收益率曲线"
AAA_MTN_CURVE = "中债中短期票据收益率曲线(AAA)"
TENORS = {"1y": "1年", "3y": "3年", "5y": "5年"}


def _number(value: Any) -> float | None:
    if value is None or pd.isna(value):
        return None
    result = float(value)
    return result if math.isfinite(result) else None


def normalize_credit_spread(frame: pd.DataFrame) -> list[dict[str, Any]]:
    """按日期对齐 AAA 中短票与国债曲线，输出以 bp 为单位的期限信用利差。"""
    required = {CURVE_COLUMN, DATE_COLUMN, *TENORS.values()}
    missing = required.difference(str(column) for column in frame.columns)
    if missing:
        raise ValueError(f"credit curve frame missing columns: {sorted(missing)}")
    clean = frame.copy()
    clean[DATE_COLUMN] = pd.to_datetime(clean[DATE_COLUMN], errors="coerce")
    clean = clean.dropna(subset=[DATE_COLUMN]).drop_duplicates([DATE_COLUMN, CURVE_COLUMN], keep="last")
    records: list[dict[str, Any]] = []
    for timestamp, group in clean.groupby(DATE_COLUMN, sort=True):
        by_curve = {str(row[CURVE_COLUMN]): row for _, row in group.iterrows()}
        government = by_curve.get(GOVERNMENT_CURVE)
        credit = by_curve.get(AAA_MTN_CURVE)
        missing_reasons = []
        if government is None:
            missing_reasons.append("government_curve_missing")
        if credit is None:
            missing_reasons.append("AAA_MTN_curve_missing")
        record: dict[str, Any] = {
            "date": timestamp.strftime("%Y-%m-%d"),
            "governmentCurve": GOVERNMENT_CURVE,
            "creditCurve": AAA_MTN_CURVE,
            "source": "AKShare.bond_china_yield / ChinaBond",
            "sourceUrl": "https://yield.chinabond.com.cn/",
            "sourceAvailableAt": "T+1 conservative",
            "sourceLagDays": 1,
            "availability": "missing" if missing_reasons else "observed",
            "missingReason": ",".join(missing_reasons) if missing_reasons else None,
        }
        for suffix, column in TENORS.items():
            gov_yield = _number(government[column]) if government is not None else None
            credit_yield = _number(credit[column]) if credit is not None else None
            record[f"government{suffix}YieldPct"] = gov_yield
            record[f"credit{suffix}YieldPct"] = credit_yield
            record[f"spread{suffix}Bp"] = (
                (credit_yield - gov_yield) * 100.0
                if credit_yield is not None and gov_yield is not None else None
            )
        records.append(record)

    previous: float | None = None
    for record in records:
        current = record["spread3yBp"]
        change = current - previous if current is not None and previous is not None else None
        record["spread3yChangeBp"] = change
        record["direction"] = (
            "widen" if change is not None and change > 1.0
            else "narrow" if change is not None and change < -1.0
            else "stable" if change is not None
            else None
        )
        if current is not None:
            previous = current
    return records


def _atomic_write(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(content, encoding="utf-8", newline="\n")
    os.replace(temporary, path)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _date_chunks(start: date, end: date, days: int = 330):
    cursor = start
    while cursor <= end:
        chunk_end = min(cursor + timedelta(days=days), end)
        yield cursor, chunk_end
        cursor = chunk_end + timedelta(days=1)


def fetch_credit_spread(start: date, end: date, output_root: Path) -> dict[str, Any]:
    """分段抓取不足一年的中债曲线，并保存 raw、normalized 和 manifest。"""
    import akshare as ak

    raw_dir = output_root / "raw" / "credit_spread_v2"
    normalized_dir = output_root / "normalized" / "credit_spread_v2"
    frames = []
    chunks = []
    for chunk_start, chunk_end in _date_chunks(start, end):
        last_error: Exception | None = None
        frame = None
        for attempt in range(1, 4):
            try:
                frame = ak.bond_china_yield(
                    start_date=chunk_start.strftime("%Y%m%d"),
                    end_date=chunk_end.strftime("%Y%m%d"),
                )
                break
            except Exception as error:
                last_error = error
                time.sleep(attempt * 2)
        if frame is None:
            raise RuntimeError(f"credit curve chunk failed {chunk_start}..{chunk_end}: {last_error}")
        raw_path = raw_dir / f"chinabond_{chunk_start}_{chunk_end}.json"
        raw_payload = {
            "provider": "AKShare.bond_china_yield / ChinaBond",
            "fetchedAt": datetime.now(timezone.utc).isoformat(),
            "startDate": chunk_start.isoformat(),
            "endDate": chunk_end.isoformat(),
            "columns": [str(column) for column in frame.columns],
            "records": json.loads(frame.to_json(orient="records", date_format="iso", force_ascii=False)),
        }
        _atomic_write(raw_path, json.dumps(raw_payload, ensure_ascii=False, separators=(",", ":")) + "\n")
        frames.append(frame)
        chunks.append({
            "startDate": chunk_start.isoformat(), "endDate": chunk_end.isoformat(),
            "rowCount": len(frame), "rawFile": raw_path.name, "sha256": _sha256(raw_path),
        })
        print(f"OK_CHUNK {chunk_start}..{chunk_end} rows={len(frame)}")

    combined = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    records = normalize_credit_spread(combined)
    if not records:
        raise ValueError("refusing to write empty credit spread dataset")
    data_path = normalized_dir / "credit_spread_aaa_mtn_gov_daily.jsonl"
    _atomic_write(
        data_path,
        "".join(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n" for row in records),
    )
    manifest = {
        "schemaVersion": "credit_spread_v2.1",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "researchOnly": True,
        "rowCount": len(records),
        "observedRowCount": sum(row["availability"] == "observed" for row in records),
        "firstDate": records[0]["date"],
        "lastDate": records[-1]["date"],
        "dataFile": data_path.name,
        "bytes": data_path.stat().st_size,
        "sha256": _sha256(data_path),
        "sourceLagDays": 1,
        "spreadDefinition": "ChinaBond AAA medium-short term note yield minus ChinaBond government yield",
        "tenors": list(TENORS),
        "chunks": chunks,
    }
    _atomic_write(normalized_dir / "manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch ChinaBond AAA MTN-government credit spreads")
    parser.add_argument("--start", default="2015-01-01")
    parser.add_argument("--end", default=date.today().isoformat())
    parser.add_argument("--output-root", type=Path, default=Path(__file__).resolve().parents[1] / "output")
    args = parser.parse_args()
    manifest = fetch_credit_spread(date.fromisoformat(args.start), date.fromisoformat(args.end), args.output_root)
    print(f"OK rows={manifest['rowCount']} range={manifest['firstDate']}..{manifest['lastDate']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
