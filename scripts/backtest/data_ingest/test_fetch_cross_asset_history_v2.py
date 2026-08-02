"""跨资产历史数据采集器的数据合同测试（不访问网络）。"""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

import pandas as pd

sys.path.insert(0, os.path.dirname(__file__))

from fetch_cross_asset_history_v2 import (
    normalize_futures_frame,
    normalize_sge_frame,
    validate_records,
    write_dataset_bundle,
)


class CrossAssetHistoryContractTest(unittest.TestCase):
    def test_normalizes_futures_by_provider_column_order(self):
        frame = pd.DataFrame([
            ["2020-01-02", 49000, 50000, 48000, 49500, 1234, 5678, 49300],
            ["2020-01-03", 49500, 50500, 49000, 50000, 1500, 5800, 49900],
        ], columns=["日期", "开盘价", "最高价", "最低价", "收盘价", "成交量", "持仓量", "动态结算价"])

        records = normalize_futures_frame(frame, "CU0")

        self.assertEqual(records[0]["date"], "2020-01-02")
        self.assertEqual(records[0]["symbol"], "CU0")
        self.assertEqual(records[0]["close"], 49500.0)
        self.assertEqual(records[0]["settlement"], 49300.0)
        self.assertEqual(records[0]["sourceLagDays"], 1)
        self.assertEqual(records[0]["rollFlagStatus"], "provider_not_disclosed")

    def test_normalizes_sge_named_columns_and_preserves_missing_volume(self):
        frame = pd.DataFrame({
            "date": ["2020-01-02"],
            "open": [340.1],
            "close": [342.2],
            "low": [339.8],
            "high": [343.0],
        })

        records = normalize_sge_frame(frame, "Au99.99")

        self.assertEqual(records[0]["high"], 343.0)
        self.assertIsNone(records[0]["volume"])
        self.assertEqual(records[0]["availability"], "observed")
        self.assertEqual(records[0]["sourceLagDays"], 1)

    def test_preserves_and_flags_provider_sge_ohlc_anomaly(self):
        frame = pd.DataFrame({
            "date": ["2017-02-10"],
            "open": [276.2], "close": [272.83], "low": [272.95], "high": [276.69],
        })

        records = normalize_sge_frame(frame, "Au99.99")

        self.assertEqual(records[0]["close"], 272.83)
        self.assertIn("provider_ohlc_inconsistent", records[0]["qualityFlags"])

    def test_validation_rejects_duplicates_and_bad_ohlc(self):
        valid = normalize_sge_frame(pd.DataFrame({
            "date": ["2020-01-02"], "open": [10], "close": [11], "low": [9], "high": [12],
        }), "Au99.99")
        with self.assertRaisesRegex(ValueError, "duplicate"):
            validate_records(valid + valid)

        invalid = [dict(valid[0], high=8.0)]
        with self.assertRaisesRegex(ValueError, "OHLC"):
            validate_records(invalid)

    def test_bundle_writes_manifest_with_checksum_and_coverage(self):
        records = normalize_sge_frame(pd.DataFrame({
            "date": ["2020-01-02", "2020-01-03"],
            "open": [10, 11], "close": [11, 10], "low": [9, 9], "high": [12, 12],
        }), "Au99.99")
        with tempfile.TemporaryDirectory() as tmp:
            output_path = Path(tmp) / "gold.jsonl"
            manifest_path = Path(tmp) / "gold.manifest.json"

            manifest = write_dataset_bundle(records, output_path, manifest_path)

            self.assertEqual(manifest["rowCount"], 2)
            self.assertEqual(manifest["firstDate"], "2020-01-02")
            self.assertEqual(manifest["lastDate"], "2020-01-03")
            self.assertEqual(len(manifest["sha256"]), 64)
            self.assertTrue(output_path.exists())
            stored = json.loads(manifest_path.read_text(encoding="utf-8"))
            self.assertEqual(stored["sha256"], manifest["sha256"])


if __name__ == "__main__":
    unittest.main()
