"""通达信沪深京日线解析与市场宽度聚合的数据合同测试。"""
import os
import struct
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))

from parse_tdx_full_a_v2 import aggregate_breadth, is_a_share_symbol, parse_day_bytes


def pack_day(day, open_, high, low, close, amount, volume, reserved=65536):
    return struct.pack(
        "<5if2i",
        day,
        round(open_ * 100),
        round(high * 100),
        round(low * 100),
        round(close * 100),
        amount,
        volume,
        reserved,
    )


class TdxFullAContractTest(unittest.TestCase):
    def test_filters_a_shares_and_excludes_indices_funds_and_b_shares(self):
        accepted = ["sh600000", "sh688001", "sz000001", "sz002001", "sz300001", "bj430017", "bj920001"]
        rejected = ["sh000001", "sh510050", "sh900901", "sz399006", "sz159001", "sz200001"]
        self.assertTrue(all(is_a_share_symbol(symbol) for symbol in accepted))
        self.assertTrue(all(not is_a_share_symbol(symbol) for symbol in rejected))

    def test_derives_preclose_from_prior_record_and_ignores_reserved_field(self):
        payload = b"".join([
            pack_day(20191231, 9.9, 10.1, 9.8, 10, 500_000, 3000, 65536),
            pack_day(20200102, 10, 11, 9, 10.5, 1_000_000, 5000, 65536),
            pack_day(20200103, 10.5, 10.5, 10.5, 10.5, 0, 0, 65536),
        ])

        records = parse_day_bytes(payload, "sh600000", "2020-01-01", "2020-12-31")

        self.assertEqual(records[0]["date"], "2020-01-02")
        self.assertEqual(records[0]["previousClose"], 10.0)
        self.assertAlmostEqual(records[0]["returnPct"], 5.0)
        self.assertTrue(records[0]["isTraded"])
        self.assertFalse(records[1]["isTraded"])
        self.assertIsNone(records[1]["returnPct"])

    def test_rejects_partial_binary_record(self):
        with self.assertRaisesRegex(ValueError, "multiple of 32"):
            parse_day_bytes(b"broken", "sh600000", "2020-01-01", "2020-12-31")

    def test_aggregates_up_down_flat_without_filling_suspensions(self):
        records = [
            {"date": "2020-01-02", "market": "sh", "isTraded": True, "returnPct": 1.0, "volume": 100, "amount": 1000},
            {"date": "2020-01-02", "market": "sz", "isTraded": True, "returnPct": -2.0, "volume": 200, "amount": 2000},
            {"date": "2020-01-02", "market": "bj", "isTraded": True, "returnPct": 0.0, "volume": 300, "amount": 3000},
            {"date": "2020-01-02", "market": "sh", "isTraded": False, "returnPct": None, "volume": 0, "amount": 0},
        ]

        result = aggregate_breadth(records)

        self.assertEqual(result[0]["upCount"], 1)
        self.assertEqual(result[0]["downCount"], 1)
        self.assertEqual(result[0]["flatCount"], 1)
        self.assertEqual(result[0]["suspendedOrNoTradeCount"], 1)
        self.assertEqual(result[0]["totalAmount"], 6000.0)
        self.assertEqual(result[0]["upVolume"], 100)
        self.assertEqual(result[0]["downVolume"], 200)


if __name__ == "__main__":
    unittest.main()
