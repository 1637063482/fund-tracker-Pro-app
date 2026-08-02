"""中债 AAA 中短票相对国债信用利差的数据合同测试。"""
import os
import sys
import unittest

import pandas as pd

sys.path.insert(0, os.path.dirname(__file__))

from fetch_credit_spread_v2 import normalize_credit_spread


class CreditSpreadContractTest(unittest.TestCase):
    def test_computes_spreads_in_basis_points(self):
        frame = pd.DataFrame([
            {"曲线名称": "中债国债收益率曲线", "日期": "2020-01-02", "1年": 2.5, "3年": 2.8, "5年": 3.0},
            {"曲线名称": "中债中短期票据收益率曲线(AAA)", "日期": "2020-01-02", "1年": 3.1, "3年": 3.5, "5年": 3.8},
        ])

        records = normalize_credit_spread(frame)

        self.assertEqual(records[0]["date"], "2020-01-02")
        self.assertAlmostEqual(records[0]["spread1yBp"], 60.0)
        self.assertAlmostEqual(records[0]["spread3yBp"], 70.0)
        self.assertAlmostEqual(records[0]["spread5yBp"], 80.0)
        self.assertEqual(records[0]["availability"], "observed")
        self.assertEqual(records[0]["sourceLagDays"], 1)

    def test_preserves_missing_curve_instead_of_filling_stable(self):
        frame = pd.DataFrame([
            {"曲线名称": "中债国债收益率曲线", "日期": "2020-01-02", "1年": 2.5, "3年": 2.8, "5年": 3.0},
        ])

        records = normalize_credit_spread(frame)

        self.assertIsNone(records[0]["spread3yBp"])
        self.assertEqual(records[0]["availability"], "missing")
        self.assertEqual(records[0]["missingReason"], "AAA_MTN_curve_missing")

    def test_deduplicates_identical_chunk_overlap(self):
        rows = [
            {"曲线名称": "中债国债收益率曲线", "日期": "2020-01-02", "1年": 2.5, "3年": 2.8, "5年": 3.0},
            {"曲线名称": "中债中短期票据收益率曲线(AAA)", "日期": "2020-01-02", "1年": 3.1, "3年": 3.5, "5年": 3.8},
        ]

        records = normalize_credit_spread(pd.DataFrame(rows + rows))

        self.assertEqual(len(records), 1)


if __name__ == "__main__":
    unittest.main()
