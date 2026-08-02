"""回补同花顺 2023 年起的逐日市场宽度，并保留来源与时点。"""
import argparse
import json
import os
import time
from datetime import datetime

import requests


SOURCE_URL = "https://eq.10jqka.com.cn/open/api/quote_review/rise_fall/v1/chart"
SOURCE_NAME = "10jqka rise_fall intraday chart via Zhu-Aemon/slingshot"
SOURCE_REPO = "https://github.com/Zhu-Aemon/slingshot"
HEADERS = {
    "User-Agent": "Mozilla/5.0",
    "Referer": "https://eq.10jqka.com.cn/",
}
DEFAULT_OUTPUT = os.path.join(os.path.dirname(__file__), "..", "output", "breadth_10jqka_eod_2023_present.jsonl")
DEFAULT_ERRORS = os.path.join(os.path.dirname(__file__), "..", "output", "breadth_10jqka_eod_errors.jsonl")
DEFAULT_CALENDAR = os.path.join(os.path.dirname(__file__), "..", "output", "000001_day.jsonl")


def _to_int(value):
    return int(float(value))


def parse_eod_breadth(payload, requested_date):
    """把一个交易日的同花顺分时分布压缩为收盘可用的宽度快照。"""
    data = payload.get("data") or {}
    keys = [item.get("key") for item in data.get("point_key_list") or []]
    points = data.get("point_list") or []
    if not points:
        raise ValueError("point_list is empty")
    if not keys or any(len(point) != len(keys) for point in points):
        raise ValueError("point_key_list does not match point_list")

    rows = [dict(zip(keys, point)) for point in points]
    close_row = next((row for row in reversed(rows) if str(row.get("date", "")).endswith("1500")), rows[-1])
    required = [
        "date", "deuce", "limit_up_count", "limit_down_count",
        "down_lv1", "down_lv2", "down_lv3", "down_lv4",
        "up_lv1", "up_lv2", "up_lv3", "up_lv4",
    ]
    missing = [key for key in required if key not in close_row]
    if missing:
        raise ValueError(f"missing required breadth fields: {','.join(missing)}")

    observed = str(close_row["date"])
    if len(observed) != 12:
        raise ValueError("invalid breadth observed timestamp")
    distribution = {key: _to_int(close_row[key]) for key in required if key != "date"}
    return {
        "date": requested_date,
        "observedAt": f"{observed[:4]}-{observed[4:6]}-{observed[6:8]}T{observed[8:10]}:{observed[10:12]}:00+08:00",
        "upCount": distribution["up_lv1"] + distribution["up_lv2"] + distribution["up_lv3"] + distribution["up_lv4"] + distribution["limit_up_count"],
        "downCount": distribution["down_lv1"] + distribution["down_lv2"] + distribution["down_lv3"] + distribution["down_lv4"] + distribution["limit_down_count"],
        "flatCount": distribution["deuce"],
        "limitUpCount": distribution["limit_up_count"],
        "limitDownCount": distribution["limit_down_count"],
        "distribution": distribution,
        "source": SOURCE_NAME,
        "sourceRepo": SOURCE_REPO,
        "sourceStatus": "historical_intraday_eod",
    }


def load_calendar_dates(path, start_date, end_date):
    """从已有上证日线读取交易日，避免把非交易日请求给源站。"""
    dates = []
    with open(path, "r", encoding="utf-8") as file:
        for line in file:
            if not line.startswith("{"):
                continue
            item = json.loads(line)
            date = item.get("date")
            if date and start_date <= date <= end_date:
                dates.append(date)
    return sorted(set(dates))


def load_written_dates(path):
    if not os.path.exists(path):
        return set()
    with open(path, "r", encoding="utf-8") as file:
        return {
            item.get("date")
            for line in file
            if line.startswith("{")
            for item in [json.loads(line)]
            if item.get("date")
        }


def fetch_payload(session, date):
    response = session.get(SOURCE_URL, params={"level": 11, "date": date.replace("-", "")}, headers=HEADERS, timeout=25)
    response.raise_for_status()
    payload = response.json()
    if payload.get("status_code") != 0:
        raise ValueError(f"source status={payload.get('status_code')} message={payload.get('status_msg')}")
    return payload


def append_json_line(path, record):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "a", encoding="utf-8") as file:
        file.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")


def run_backfill(dates, output_path, error_path, sleep_seconds):
    """逐日、可断点续传地拉取；失败日记录下来而不伪造缺失值。"""
    written = load_written_dates(output_path)
    session = requests.Session()
    result = {"requested": len(dates), "skipped": 0, "written": 0, "failed": 0}
    for index, date in enumerate(dates, start=1):
        if date in written:
            result["skipped"] += 1
            continue
        try:
            record = parse_eod_breadth(fetch_payload(session, date), date)
            append_json_line(output_path, record)
            result["written"] += 1
            print(f"[OK] {index}/{len(dates)} {date} ↑{record['upCount']} ↓{record['downCount']}")
        except Exception as error:
            result["failed"] += 1
            append_json_line(error_path, {
                "date": date,
                "source": SOURCE_NAME,
                "attemptedAt": datetime.now().astimezone().isoformat(),
                "error": str(error)[:500],
            })
            print(f"[FAIL] {index}/{len(dates)} {date} {error}")
        if sleep_seconds > 0 and index < len(dates):
            time.sleep(sleep_seconds)
    return result


def main():
    parser = argparse.ArgumentParser(description="回补 2023 年起同花顺日末市场宽度")
    parser.add_argument("--start", default="2023-01-01")
    parser.add_argument("--end", default=datetime.now().strftime("%Y-%m-%d"))
    parser.add_argument("--calendar", default=DEFAULT_CALENDAR)
    parser.add_argument("--output", default=DEFAULT_OUTPUT)
    parser.add_argument("--errors", default=DEFAULT_ERRORS)
    parser.add_argument("--sleep", type=float, default=0.35)
    args = parser.parse_args()

    dates = load_calendar_dates(args.calendar, args.start, args.end)
    if not dates:
        raise SystemExit("no calendar dates in selected range")
    print(f"[START] {len(dates)} trading days {dates[0]}..{dates[-1]}")
    print(f"[OUTPUT] {args.output}")
    result = run_backfill(dates, args.output, args.errors, args.sleep)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
