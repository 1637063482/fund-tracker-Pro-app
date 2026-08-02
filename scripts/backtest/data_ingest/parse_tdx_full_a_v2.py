"""解析通达信官方沪深京日线包，生成全 A 日线 Parquet 与逐日市场宽度。"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import struct
import zipfile
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Iterable


DAY_RECORD = struct.Struct("<5if2i")
PARQUET_FIELDS = (
    "date", "symbol", "market", "open", "high", "low", "close", "previousClose",
    "volume", "amount", "returnPct", "isTraded", "sourceAvailableAt", "sourceLagDays", "source",
)


def is_a_share_symbol(symbol: str) -> bool:
    """基于交易所与证券代码规则筛选 A 股，排除指数、基金和 B 股。"""
    value = symbol.lower()
    if len(value) != 8:
        return False
    market, code = value[:2], value[2:]
    if not code.isdigit():
        return False
    if market == "sh":
        return code.startswith(("600", "601", "603", "605", "688", "689"))
    if market == "sz":
        return code.startswith(("000", "001", "002", "003", "300", "301"))
    if market == "bj":
        return code.startswith(("4", "8", "9"))
    return False


def _iso_date(raw: int) -> str:
    value = str(raw)
    if len(value) != 8:
        raise ValueError(f"invalid TDX date: {raw}")
    parsed = datetime.strptime(value, "%Y%m%d")
    return parsed.strftime("%Y-%m-%d")


def parse_day_bytes(payload: bytes, symbol: str, start_date: str, end_date: str) -> list[dict[str, Any]]:
    """解析一个 `.day` 文件；停牌/零成交记录保留但不伪造涨跌方向。"""
    if len(payload) % DAY_RECORD.size:
        raise ValueError(f"TDX payload length must be a multiple of 32: {symbol}")
    records: list[dict[str, Any]] = []
    last_valid_close: float | None = None
    for offset in range(0, len(payload), DAY_RECORD.size):
        day, open_i, high_i, low_i, close_i, amount_f, volume_i, _reserved = DAY_RECORD.unpack_from(payload, offset)
        date_value = _iso_date(day)
        open_ = open_i / 100.0 if open_i > 0 else None
        high = high_i / 100.0 if high_i > 0 else None
        low = low_i / 100.0 if low_i > 0 else None
        close = close_i / 100.0 if close_i > 0 else None
        previous_close = last_valid_close
        volume = int(volume_i) if volume_i >= 0 else None
        amount = float(amount_f) if math.isfinite(amount_f) and amount_f >= 0 else None
        is_traded = bool(volume and close and previous_close)
        return_pct = ((close / previous_close) - 1.0) * 100.0 if is_traded else None
        if close is not None:
            last_valid_close = close
        if date_value < start_date or date_value > end_date:
            continue
        record = {
            "date": date_value,
            "symbol": symbol.lower(),
            "market": symbol[:2].lower(),
            "open": open_,
            "high": high,
            "low": low,
            "close": close,
            "previousClose": previous_close,
            "volume": volume,
            "amount": amount,
            "returnPct": return_pct,
            "isTraded": is_traded,
            "sourceAvailableAt": "T 16:15 Asia/Shanghai",
            "sourceLagDays": 0,
            "source": "TongDaXin official hsjday.zip",
        }
        records.append(record)
    return records


class BreadthAccumulator:
    """仅保留逐日统计量，避免全市场逐行数据驻留内存。"""

    def __init__(self) -> None:
        self.daily: dict[str, dict[str, Any]] = {}

    def add(self, records: Iterable[dict[str, Any]]) -> None:
        for record in records:
            self._add_one(record)

    def _add_one(self, record: dict[str, Any]) -> None:
        day = record["date"]
        item = self.daily.setdefault(day, {
            "date": day,
            "upCount": 0,
            "downCount": 0,
            "flatCount": 0,
            "tradedCount": 0,
            "suspendedOrNoTradeCount": 0,
            "upVolume": 0,
            "downVolume": 0,
            "flatVolume": 0,
            "totalVolume": 0,
            "totalAmount": 0.0,
            "shTradedCount": 0,
            "szTradedCount": 0,
            "bjTradedCount": 0,
            "source": "TongDaXin official hsjday.zip derived",
            "sourceAvailableAt": "T 16:15 Asia/Shanghai",
            "sourceLagDays": 0,
        })
        if not record.get("isTraded") or record.get("returnPct") is None:
            item["suspendedOrNoTradeCount"] += 1
            return
        volume = int(record.get("volume") or 0)
        amount = float(record.get("amount") or 0.0)
        item["tradedCount"] += 1
        market_key = f"{record.get('market', '').lower()}TradedCount"
        if market_key in item:
            item[market_key] += 1
        item["totalVolume"] += volume
        item["totalAmount"] += amount
        if record["returnPct"] > 1e-10:
            item["upCount"] += 1
            item["upVolume"] += volume
        elif record["returnPct"] < -1e-10:
            item["downCount"] += 1
            item["downVolume"] += volume
        else:
            item["flatCount"] += 1
            item["flatVolume"] += volume

    def result(self) -> list[dict[str, Any]]:
        result = []
        for day in sorted(self.daily):
            item = self.daily[day]
            directional = item["upCount"] + item["downCount"]
            item["upRatio"] = item["upCount"] / directional if directional else None
            item["advanceDeclineRatio"] = item["upCount"] / item["downCount"] if item["downCount"] else None
            result.append(item)
        return result


def aggregate_breadth(records: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """按日聚合涨跌家数与量额；只把真实成交记录纳入方向分母。"""
    accumulator = BreadthAccumulator()
    accumulator.add(records)
    return accumulator.result()


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _atomic_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(text, encoding="utf-8", newline="\n")
    os.replace(temporary, path)


class PartitionedParquetWriter:
    """按年份缓冲写入 Parquet，避免把全市场数据一次性载入内存。"""

    def __init__(self, root: Path, batch_size: int = 20_000):
        import pyarrow as pa

        self.root = root
        self.batch_size = batch_size
        self.buffers: dict[int, list[dict[str, Any]]] = defaultdict(list)
        self.writers: dict[int, Any] = {}
        self.paths: dict[int, Path] = {}
        self.row_counts: Counter[int] = Counter()
        self.schema = pa.schema([
            ("date", pa.string()), ("symbol", pa.string()), ("market", pa.string()),
            ("open", pa.float64()), ("high", pa.float64()), ("low", pa.float64()),
            ("close", pa.float64()), ("previousClose", pa.float64()),
            ("volume", pa.int64()), ("amount", pa.float64()), ("returnPct", pa.float64()),
            ("isTraded", pa.bool_()), ("sourceAvailableAt", pa.string()),
            ("sourceLagDays", pa.int32()), ("source", pa.string()),
        ])

    def add(self, records: Iterable[dict[str, Any]]) -> None:
        for record in records:
            year = int(record["date"][:4])
            self.buffers[year].append({field: record.get(field) for field in PARQUET_FIELDS})
            if len(self.buffers[year]) >= self.batch_size:
                self._flush(year)

    def _flush(self, year: int) -> None:
        import pyarrow as pa
        import pyarrow.parquet as pq

        rows = self.buffers[year]
        if not rows:
            return
        if year not in self.writers:
            path = self.root / f"year={year}" / "full_a_daily.parquet"
            path.parent.mkdir(parents=True, exist_ok=True)
            if path.exists():
                raise FileExistsError(f"refusing to overwrite existing partition: {path}")
            self.paths[year] = path
            self.writers[year] = pq.ParquetWriter(path, self.schema, compression="zstd")
        table = pa.Table.from_pylist(rows, schema=self.schema)
        self.writers[year].write_table(table)
        self.row_counts[year] += len(rows)
        rows.clear()

    def close(self) -> list[dict[str, Any]]:
        for year in sorted(self.buffers):
            self._flush(year)
        for writer in self.writers.values():
            writer.close()
        return [{
            "year": year,
            "rowCount": self.row_counts[year],
            "file": str(self.paths[year].relative_to(self.root)),
            "bytes": self.paths[year].stat().st_size,
            "sha256": _sha256(self.paths[year]),
        } for year in sorted(self.paths)]


def parse_archive(zip_path: Path, output_dir: Path, start_date: str, end_date: str) -> dict[str, Any]:
    """解析官方压缩包并输出独立研究版本；输出目录必须不存在。"""
    if output_dir.exists():
        raise FileExistsError(f"refusing to overwrite existing run directory: {output_dir}")
    output_dir.mkdir(parents=True)
    writer = PartitionedParquetWriter(output_dir / "daily")
    breadth_accumulator = BreadthAccumulator()
    total_daily_rows = 0
    symbols_by_market: Counter[str] = Counter()
    skipped_non_stocks = 0
    malformed_files: list[str] = []

    with zipfile.ZipFile(zip_path) as archive:
        bad_entry = archive.testzip()
        if bad_entry:
            raise ValueError(f"zip CRC failure: {bad_entry}")
        names = sorted(name for name in archive.namelist() if name.lower().endswith(".day"))
        for index, name in enumerate(names, start=1):
            symbol = Path(name).stem.lower()
            if not is_a_share_symbol(symbol):
                skipped_non_stocks += 1
                continue
            try:
                records = parse_day_bytes(archive.read(name), symbol, start_date, end_date)
            except ValueError:
                malformed_files.append(name)
                continue
            symbols_by_market[symbol[:2]] += 1
            writer.add(records)
            breadth_accumulator.add(records)
            total_daily_rows += len(records)
            if index % 1000 == 0:
                print(f"PROGRESS archive_entries={index}/{len(names)} stock_rows={total_daily_rows}")

    partitions = writer.close()
    breadth = breadth_accumulator.result()
    breadth_path = output_dir / "breadth_daily.jsonl"
    _atomic_write(
        breadth_path,
        "".join(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n" for row in breadth),
    )
    manifest = {
        "schemaVersion": "tdx_full_a_v2.1",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "researchOnly": True,
        "productionV1Modified": False,
        "sourceUrl": "https://data.tdx.com.cn/vipdoc/hsjday.zip",
        "sourceZip": str(zip_path),
        "sourceZipBytes": zip_path.stat().st_size,
        "sourceZipSha256": _sha256(zip_path),
        "requestedStartDate": start_date,
        "requestedEndDate": end_date,
        "decisionTimestamp": "T 16:15 Asia/Shanghai",
        "symbolsByMarket": dict(symbols_by_market),
        "stockSymbolCount": sum(symbols_by_market.values()),
        "skippedNonStockDayFiles": skipped_non_stocks,
        "malformedFiles": malformed_files,
        "partitions": partitions,
        "totalDailyRows": sum(item["rowCount"] for item in partitions),
        "breadth": {
            "file": breadth_path.name,
            "rowCount": len(breadth),
            "firstDate": breadth[0]["date"] if breadth else None,
            "lastDate": breadth[-1]["date"] if breadth else None,
            "bytes": breadth_path.stat().st_size,
            "sha256": _sha256(breadth_path),
        },
        "knownLimitations": [
            "Official day files do not provide an explicit corporate-action adjustment series.",
            "previousClose and returnPct are derived from the prior valid raw close; ex-right dates can differ from the exchange adjusted previous close.",
            "Breadth includes traded A shares and preserves no-trade rows separately.",
            "Price-limit counts are intentionally not inferred because board/ST/IPO rules vary by date.",
        ],
    }
    _atomic_write(output_dir / "manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Parse official TDX SH/SZ/BJ daily archive")
    parser.add_argument("--zip", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--start", default="2015-01-01")
    parser.add_argument("--end", default=date.today().isoformat())
    args = parser.parse_args()
    manifest = parse_archive(args.zip, args.output_dir, args.start, args.end)
    print(
        f"OK symbols={manifest['stockSymbolCount']} rows={manifest['totalDailyRows']} "
        f"breadth_days={manifest['breadth']['rowCount']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
