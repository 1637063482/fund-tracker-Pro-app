"""汇总历史数据底座覆盖、交叉验证结果与剩余硬缺口。"""
from __future__ import annotations

import argparse
import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    rows = []
    with path.open("r", encoding="utf-8") as handle:
        for line in handle:
            stripped = line.strip()
            if not stripped or stripped.startswith("//"):
                continue
            rows.append(json.loads(stripped, parse_constant=lambda _value: None))
    return rows


def jsonl_coverage(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {"file": str(path), "rowCount": 0, "firstDate": None, "lastDate": None, "status": "MISSING"}
    rows = read_jsonl(path)
    dates = sorted(row["date"] for row in rows if row.get("date"))
    return {
        "file": str(path), "rowCount": len(rows),
        "firstDate": dates[0] if dates else None, "lastDate": dates[-1] if dates else None,
    }


def compare_breadth(tdx_path: Path, reference_path: Path) -> dict[str, Any]:
    tdx = pd.DataFrame(read_jsonl(tdx_path))
    reference = pd.DataFrame(read_jsonl(reference_path))
    tdx["date"] = pd.to_datetime(tdx["date"])
    reference["date"] = pd.to_datetime(reference["date"])
    joined = tdx.merge(reference, on="date", suffixes=("_tdx", "_reference"))
    metrics: dict[str, Any] = {
        "overlapDays": len(joined),
        "firstDate": joined["date"].min().strftime("%Y-%m-%d") if len(joined) else None,
        "lastDate": joined["date"].max().strftime("%Y-%m-%d") if len(joined) else None,
    }
    for field in ("upCount", "downCount", "flatCount"):
        left = joined[f"{field}_tdx"]
        right = joined[f"{field}_reference"]
        metrics[field] = {
            "correlation": float(left.corr(right)),
            "meanAbsoluteDifference": float((left - right).abs().mean()),
            "meanBiasTdxMinusReference": float((left - right).mean()),
        }
    tdx_ratio = joined["upCount_tdx"] / (joined["upCount_tdx"] + joined["downCount_tdx"])
    ref_ratio = joined["upCount_reference"] / (
        joined["upCount_reference"] + joined["downCount_reference"]
    )
    metrics["upRatio"] = {
        "correlation": float(tdx_ratio.corr(ref_ratio)),
        "meanAbsoluteDifference": float((tdx_ratio - ref_ratio).abs().mean()),
        "marketDirectionAgreement": float(((tdx_ratio > 0.5) == (ref_ratio > 0.5)).mean()),
    }
    return metrics


def build_audit(repo_root: Path) -> dict[str, Any]:
    output = repo_root / "scripts" / "backtest" / "output"
    full_a_dir = output / "normalized" / "full_a_daily_v2_1_2026-07-15"
    full_a = json.loads((full_a_dir / "manifest.json").read_text(encoding="utf-8"))
    cross_asset = json.loads(
        (output / "normalized" / "cross_asset_v2" / "catalog.json").read_text(encoding="utf-8")
    )
    credit = json.loads(
        (output / "normalized" / "credit_spread_v2" / "manifest.json").read_text(encoding="utf-8")
    )
    index_daily = {
        code: jsonl_coverage(output / f"{code}_day.jsonl")
        for code in ("000001", "399006", "000688")
    }
    valuation = {
        code: jsonl_coverage(output / f"{code}_valuation.jsonl")
        for code in ("000001", "399006", "000688")
    }
    audit = {
        "auditVersion": "historical_data_foundation_v2.1",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "researchOnly": True,
        "productionV1Modified": False,
        "decisionTimestamp": "T 16:15 Asia/Shanghai",
        "status": "DAILY_FOUNDATION_READY_INTRADAY_INCOMPLETE",
        "datasets": {
            "indexDaily": index_daily,
            "indexValuation": valuation,
            "fullAShareDaily": full_a,
            "marketBreadth": {
                **full_a["breadth"],
                "crossValidation": compare_breadth(
                    full_a_dir / "breadth_daily.jsonl",
                    output / "breadth_10jqka_eod_2023_present.jsonl",
                ),
            },
            "usdCny": jsonl_coverage(output / "fx_usd_cny.jsonl"),
            "crossAsset": cross_asset,
            "creditSpread": credit,
            "governmentYieldCurve": jsonl_coverage(output / "bond_yields.jsonl"),
            "northboundLegacyReadOnly": jsonl_coverage(output / "northbound_daily.jsonl"),
            "mainFundFlow": jsonl_coverage(output / "main_fund_flow_daily.jsonl"),
        },
        "gates": {
            "dailyCanonicalPanelCanBeRebuilt": True,
            "f3HistoricalBreadthReady": True,
            "f4HistoricalInputsReady": True,
            "exactV1ReplayReady": False,
            "modelTrainingMayResume": False,
            "reason": "Build and validate Canonical Panel V2 first; full historical index intraday and exact ex-right previous close remain incomplete.",
        },
        "remainingGaps": [
            {
                "priority": "P0",
                "dataset": "index_5m_intraday_2015_present",
                "impact": "Exact replay of F2 deep-V/intraday-stable leaves is impossible.",
                "evidence": "Eastmoney failed in the current network; BaoStock returned zero index minute rows; mootdx public servers were intermittent/recent-window oriented.",
                "nextAction": "Acquire a licensed/local TDX lc5 archive or another point-in-time minute source; otherwise preregister a daily-only model and keep intraday fields missing.",
            },
            {
                "priority": "P1",
                "dataset": "corporate_actions_and_adjusted_previous_close",
                "impact": "Individual-stock raw return can be distorted on ex-right dates; breadth cross-check shows this is small in aggregate but it matters for stock-level features.",
                "nextAction": "Acquire TDX gbbq/official adjustment factors and rebuild stock-level returns; do not overwrite raw OHLC.",
            },
            {
                "priority": "P1",
                "dataset": "source_publication_timestamp_history",
                "impact": "Same-day availability must remain conservative for ChinaBond and futures.",
                "nextAction": "Keep one-day lag until historical publication timing is proven.",
            },
            {
                "priority": "P2",
                "dataset": "legacy_northbound_f136_f140",
                "impact": "旧聚合字段已标记 LEGACY_SEMANTICALLY_INVALID，不能进入趋势、认证、VR 或回测。",
                "nextAction": "保持旧文件只读；仅在独立 MAIN_FUND_FLOW 合同完成后研究方向特征，不得静默重标历史。",
            },
        ],
    }
    return audit


def markdown(audit: dict[str, Any]) -> str:
    breadth = audit["datasets"]["marketBreadth"]["crossValidation"]
    full_a = audit["datasets"]["fullAShareDaily"]
    credit = audit["datasets"]["creditSpread"]
    cross = audit["datasets"]["crossAsset"]["datasets"]
    cross_rows = "\n".join(
        f"| {item['symbol']} | {item['firstDate']} | {item['lastDate']} | {item['rowCount']:,} | {item['sourceLagDays']} |"
        for item in cross
    )
    gaps = "\n".join(
        f"| {item['priority']} | {item['dataset']} | {item['impact']} | {item['nextAction']} |"
        for item in audit["remainingGaps"]
    )
    return f"""# 历史数据底座 V2 审计报告

日期：2026-07-15  
状态：`{audit['status']}`  
边界：仅研究数据与回测基础设施；未修改生产 V1。

## 结论

日频训练所需的核心数据已经基本补齐，但还不能立即开始模型训练。下一步必须先重建 Canonical Panel V2，并通过时间对齐、future-mutation 和缺失值质量门。当前 V1 的精确历史重放仍缺 2015 至今指数 5 分钟数据；这不应阻止独立的日频 V2 研究，但必须把两者明确分开。

## 已完成数据

- 通达信官方沪深京原始包：{full_a['sourceZipBytes']:,} bytes，SHA-256 `{full_a['sourceZipSha256']}`；
- 全 A 日线：{full_a['totalDailyRows']:,} 行、{full_a['stockSymbolCount']:,} 个代码，覆盖 SH/SZ/BJ 与历史退市文件；
- 逐日市场宽度：{full_a['breadth']['firstDate']} 至 {full_a['breadth']['lastDate']}，{full_a['breadth']['rowCount']:,} 个交易日；
- 真实信用利差：AAA 中短票减国债，{credit['firstDate']} 至 {credit['lastDate']}，{credit['rowCount']:,} 日，保守滞后 1 个来源日；
- USD/CNY、指数日线、指数估值、国债曲线均已有 2015 至今覆盖。

### F4 跨资产

| 标的 | 起始 | 截止 | 行数 | 默认滞后日 |
|---|---:|---:|---:|---:|
{cross_rows}

期货主力连续的换月方法未由供应商披露，因此当前不使用 T 日连续合约日线生成 T 日 16:15 特征，默认滞后一天。

## F3 广度交叉验证

通达信逐股重建值与同花顺历史宽度在 {breadth['firstDate']} 至 {breadth['lastDate']} 的 {breadth['overlapDays']} 个重叠交易日上：

- 上涨家数相关系数：{breadth['upCount']['correlation']:.4f}；
- 下跌家数相关系数：{breadth['downCount']['correlation']:.4f}；
- 上涨比例相关系数：{breadth['upRatio']['correlation']:.4f}；
- 上涨/下跌占优方向一致率：{breadth['upRatio']['marketDirectionAgreement']:.2%}；
- 上涨比例平均绝对差：{breadth['upRatio']['meanAbsoluteDifference']:.2%}。

该结果支持把重建宽度用于 F3 日频研究。差异不能被忽略，来源包括证券池口径、除权前收盘和停牌处理。

## 剩余缺口

| 优先级 | 数据 | 影响 | 下一步 |
|---|---|---|---|
{gaps}

## 是否可以训练

- 可以：开始构建和验证新的日频 Canonical Panel V2；
- 暂不可以：直接在现有 P3 面板上继续调参或宣布模型准确率；
- 暂不可以：声称 V1 的 F2 分时叶子已被完整历史重放；
- 允许的降级路径：预注册“日频 V2”，完全移除分时输入，而不是把分时缺失填成中性。
"""


def main() -> int:
    parser = argparse.ArgumentParser(description="Audit historical data foundation V2")
    parser.add_argument("--repo-root", type=Path, default=Path(__file__).resolve().parents[3])
    parser.add_argument("--json", type=Path)
    parser.add_argument("--markdown", type=Path)
    args = parser.parse_args()
    report_dir = args.repo_root / "scripts" / "backtest" / "reports"
    json_path = args.json or report_dir / "historical_data_foundation_audit_v2_2026-07-15.json"
    markdown_path = args.markdown or report_dir / "historical_data_foundation_audit_v2_2026-07-15.md"
    audit = build_audit(args.repo_root)
    json_path.write_text(json.dumps(audit, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    markdown_path.write_text(markdown(audit), encoding="utf-8")
    print(f"OK {audit['status']} json={json_path} markdown={markdown_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
