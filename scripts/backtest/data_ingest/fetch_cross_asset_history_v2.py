"""采集并标准化 F4 所需的铜、原油和黄金历史日频数据。"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Iterable

import pandas as pd


FUTURES_POSITIONAL_COLUMNS = (
    "date", "open", "high", "low", "close", "volume", "openInterest", "settlement"
)
NORMALIZED_FIELDS = (
    "date", "timestamp", "symbol", "open", "high", "low", "close", "volume", "amount",
    "previousClose", "openInterest", "settlement", "sourceAvailableAt", "sourceLagDays",
    "availability", "missingReason", "rollFlag", "rollFlagStatus", "source", "dataType",
    "qualityFlags",
)


def _number(value: Any) -> float | None:
    if value is None or pd.isna(value):
        return None
    result = float(value)
    if not math.isfinite(result):
        return None
    return result


def _date_string(value: Any) -> str:
    parsed = pd.to_datetime(value, errors="coerce")
    if pd.isna(parsed):
        raise ValueError(f"invalid date: {value!r}")
    return parsed.strftime("%Y-%m-%d")


def _base_record(symbol: str, source: str, data_type: str) -> dict[str, Any]:
    return {
        "timestamp": None,
        "symbol": symbol,
        "amount": None,
        "previousClose": None,
        "sourceAvailableAt": "next_trading_day_conservative",
        "sourceLagDays": 1,
        "availability": "observed",
        "missingReason": None,
        "rollFlag": None,
        "rollFlagStatus": "provider_not_disclosed",
        "source": source,
        "dataType": data_type,
        "qualityFlags": [],
    }


def _ohlc_inconsistent(open_: float | None, high: float | None, low: float | None, close: float | None) -> bool:
    if any(value is None for value in (open_, high, low, close)):
        return True
    return high < max(open_, close, low) or low > min(open_, close, high)


def normalize_futures_frame(frame: pd.DataFrame, symbol: str) -> list[dict[str, Any]]:
    """标准化新浪主力连续日线；按官方接口稳定的列顺序读取，避免中文编码差异。"""
    if frame is None or frame.empty:
        return []
    if len(frame.columns) < len(FUTURES_POSITIONAL_COLUMNS):
        raise ValueError(
            f"futures frame needs at least {len(FUTURES_POSITIONAL_COLUMNS)} columns, got {len(frame.columns)}"
        )

    records: list[dict[str, Any]] = []
    for values in frame.iloc[:, : len(FUTURES_POSITIONAL_COLUMNS)].itertuples(index=False, name=None):
        row = dict(zip(FUTURES_POSITIONAL_COLUMNS, values))
        record = _base_record(symbol, "AKShare.futures_main_sina", "commodity_main_continuous_daily")
        values = {
            "date": _date_string(row["date"]),
            "open": _number(row["open"]),
            "high": _number(row["high"]),
            "low": _number(row["low"]),
            "close": _number(row["close"]),
            "volume": _number(row["volume"]),
            "openInterest": _number(row["openInterest"]),
            "settlement": _number(row["settlement"]),
        }
        record.update(values)
        records.append({field: record.get(field) for field in NORMALIZED_FIELDS})
    return validate_records(records)


def normalize_sge_frame(frame: pd.DataFrame, symbol: str = "Au99.99") -> list[dict[str, Any]]:
    """标准化上海黄金交易所现货历史日线。"""
    if frame is None or frame.empty:
        return []
    required = {"date", "open", "close", "low", "high"}
    missing = required.difference(str(column) for column in frame.columns)
    if missing:
        raise ValueError(f"SGE frame missing columns: {sorted(missing)}")

    records: list[dict[str, Any]] = []
    for _, row in frame.iterrows():
        record = _base_record(symbol, "AKShare.spot_hist_sge", "shanghai_gold_spot_daily")
        values = {
            "date": _date_string(row["date"]),
            "open": _number(row["open"]),
            "high": _number(row["high"]),
            "low": _number(row["low"]),
            "close": _number(row["close"]),
            "volume": None,
            "openInterest": None,
            "settlement": None,
        }
        if _ohlc_inconsistent(values["open"], values["high"], values["low"], values["close"]):
            values["qualityFlags"] = ["provider_ohlc_inconsistent"]
        record.update(values)
        records.append({field: record.get(field) for field in NORMALIZED_FIELDS})
    return validate_records(records)


def validate_records(records: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """验证唯一键、排序与 OHLC 基本不变量，不以 0 填补缺失。"""
    ordered = sorted(list(records), key=lambda item: (item.get("symbol", ""), item.get("date", "")))
    seen: set[tuple[str, str]] = set()
    for record in ordered:
        key = (record.get("symbol"), record.get("date"))
        if key in seen:
            raise ValueError(f"duplicate symbol/date: {key}")
        seen.add(key)
        if not key[0] or not key[1]:
            raise ValueError("symbol/date cannot be empty")

        values = [record.get(name) for name in ("open", "high", "low", "close")]
        if any(value is None for value in values):
            raise ValueError(f"OHLC contains missing value: {key}")
        open_, high, low, close = values
        inconsistent = _ohlc_inconsistent(open_, high, low, close)
        acknowledged = "provider_ohlc_inconsistent" in (record.get("qualityFlags") or [])
        if inconsistent and not acknowledged:
            raise ValueError(f"OHLC invariant failed: {key}")
    return ordered


def _atomic_write_text(path: Path, content: str) -> None:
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


def write_dataset_bundle(
    records: Iterable[dict[str, Any]], output_path: Path, manifest_path: Path
) -> dict[str, Any]:
    """原子写入 JSONL 和可审计 manifest。"""
    validated = validate_records(records)
    if not validated:
        raise ValueError("refusing to write an empty dataset")
    content = "".join(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n" for row in validated)
    _atomic_write_text(output_path, content)
    manifest = {
        "schemaVersion": "cross_asset_daily_v2.1",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "researchOnly": True,
        "symbol": validated[0]["symbol"],
        "source": validated[0]["source"],
        "rowCount": len(validated),
        "firstDate": validated[0]["date"],
        "lastDate": validated[-1]["date"],
        "sourceLagDays": validated[0]["sourceLagDays"],
        "missingCloseCount": sum(row["close"] is None for row in validated),
        "qualityFlagCounts": {
            flag: sum(flag in (row.get("qualityFlags") or []) for row in validated)
            for flag in sorted({flag for row in validated for flag in (row.get("qualityFlags") or [])})
        },
        "rollFlagStatus": validated[0]["rollFlagStatus"],
        "sha256": _sha256(output_path),
        "relativeDataFile": output_path.name,
    }
    _atomic_write_text(manifest_path, json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    return manifest


def _write_raw_frame(frame: pd.DataFrame, path: Path, provider: str, symbol: str) -> None:
    payload = {
        "provider": provider,
        "symbol": symbol,
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
        "columns": [str(column) for column in frame.columns],
        "records": json.loads(frame.to_json(orient="records", date_format="iso", force_ascii=False)),
    }
    _atomic_write_text(path, json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n")


def fetch_and_store(start_date: str, end_date: str, output_root: Path) -> list[dict[str, Any]]:
    """调用 AKShare 获取全部已登记跨资产数据并写入新目录。"""
    import akshare as ak

    raw_dir = output_root / "raw" / "cross_asset_v2"
    normalized_dir = output_root / "normalized" / "cross_asset_v2"
    manifests: list[dict[str, Any]] = []
    for symbol in ("CU0", "SC0", "AU0"):
        frame = ak.futures_main_sina(symbol=symbol, start_date=start_date, end_date=end_date)
        _write_raw_frame(frame, raw_dir / f"{symbol.lower()}_akshare_raw.json", "AKShare.futures_main_sina", symbol)
        records = normalize_futures_frame(frame, symbol)
        manifests.append(write_dataset_bundle(
            records,
            normalized_dir / f"{symbol.lower()}_daily.jsonl",
            normalized_dir / f"{symbol.lower()}_daily.manifest.json",
        ))

    gold_frame = ak.spot_hist_sge(symbol="Au99.99")
    start = pd.to_datetime(start_date)
    end = pd.to_datetime(end_date)
    gold_dates = pd.to_datetime(gold_frame["date"], errors="coerce")
    gold_frame = gold_frame.loc[(gold_dates >= start) & (gold_dates <= end)].copy()
    _write_raw_frame(gold_frame, raw_dir / "au9999_akshare_raw.json", "AKShare.spot_hist_sge", "Au99.99")
    gold_records = normalize_sge_frame(gold_frame, "Au99.99")
    manifests.append(write_dataset_bundle(
        gold_records,
        normalized_dir / "au9999_daily.jsonl",
        normalized_dir / "au9999_daily.manifest.json",
    ))

    catalog = {
        "catalogVersion": "cross_asset_v2.1",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "researchOnly": True,
        "datasets": manifests,
    }
    _atomic_write_text(normalized_dir / "catalog.json", json.dumps(catalog, ensure_ascii=False, indent=2) + "\n")
    return manifests


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch research-only F4 cross-asset daily history")
    parser.add_argument("--start", default="20150101", help="YYYYMMDD")
    parser.add_argument("--end", default=date.today().strftime("%Y%m%d"), help="YYYYMMDD")
    parser.add_argument(
        "--output-root",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "output",
    )
    args = parser.parse_args()
    manifests = fetch_and_store(args.start, args.end, args.output_root)
    for manifest in manifests:
        print(
            f"OK {manifest['symbol']} rows={manifest['rowCount']} "
            f"range={manifest['firstDate']}..{manifest['lastDate']} sha256={manifest['sha256'][:12]}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
