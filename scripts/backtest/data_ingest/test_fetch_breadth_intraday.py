"""同花顺历史市场宽度采集器的无网络单元测试。"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(__file__))

from fetch_breadth_intraday import parse_eod_breadth


class ParseEodBreadthTest(unittest.TestCase):
    def test_uses_latest_point_and_counts_limit_stocks_as_advancers_decliners(self):
        payload = {
            "status_code": 0,
            "data": {
                "point_key_list": [
                    {"key": "date"}, {"key": "deuce"},
                    {"key": "limit_up_count"}, {"key": "limit_down_count"},
                    {"key": "down_lv1"}, {"key": "down_lv2"},
                    {"key": "down_lv3"}, {"key": "down_lv4"},
                    {"key": "up_lv1"}, {"key": "up_lv2"},
                    {"key": "up_lv3"}, {"key": "up_lv4"},
                ],
                "point_list": [
                    ["202607100930", "7", "1", "2", "1", "2", "3", "4", "5", "6", "7", "8"],
                    ["202607101500", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19"],
                ],
            },
        }

        result = parse_eod_breadth(payload, "2026-07-10")

        self.assertEqual(result["date"], "2026-07-10")
        self.assertEqual(result["observedAt"], "2026-07-10T15:00:00+08:00")
        self.assertEqual(result["upCount"], 80)
        self.assertEqual(result["downCount"], 65)
        self.assertEqual(result["flatCount"], 9)
        self.assertEqual(result["limitUpCount"], 10)
        self.assertEqual(result["limitDownCount"], 11)

    def test_rejects_payload_without_intraday_points(self):
        with self.assertRaisesRegex(ValueError, "point_list"):
            parse_eod_breadth({"status_code": 0, "data": {"point_key_list": []}}, "2026-07-10")


if __name__ == "__main__":
    unittest.main()
