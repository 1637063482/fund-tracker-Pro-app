"""
Phase 1 数据源可得性验证脚本
北极星计划"立即可执行的下一步" #1
验证 ak share 是否能正常拉取主要指数历史K线

使用方式（先安装依赖）：
  pip install akshare pandas
  python scripts/backtest/data_ingest/smoke_test.py
"""
import json
import sys
from pathlib import Path


def validate_fund_flow_namespace():
    """Reject f136-f140 contamination of the legacy Northbound output namespace."""
    output_dir = Path(__file__).resolve().parent.parent / 'output'
    northbound_path = output_dir / 'northbound_daily.jsonl'
    if northbound_path.exists():
        for line_number, line in enumerate(northbound_path.read_text(encoding='utf-8').splitlines(), 1):
            stripped = line.strip()
            if not stripped or stripped.startswith('//'):
                continue
            try:
                row = json.loads(stripped)
            except json.JSONDecodeError:
                continue
            raw = row.get('raw') if isinstance(row.get('raw'), dict) else {}
            if row.get('domain') == 'MAIN_FUND_FLOW' or any(field in raw for field in ('f136', 'f137', 'f138', 'f139', 'f140')):
                print(f"  [FAIL] northbound_daily.jsonl 第{line_number}行混入 MAIN_FUND_FLOW/f136-f140")
                return False

    legacy_snapshot = output_dir / 'northbound_snapshot_today.json'
    if legacy_snapshot.exists():
        print('  [FAIL] 发现旧 northbound_snapshot_today.json；主力资金流必须使用独立文件名')
        return False

    main_flow_path = output_dir / 'main_fund_flow_daily.jsonl'
    if main_flow_path.exists():
        for line_number, line in enumerate(main_flow_path.read_text(encoding='utf-8').splitlines(), 1):
            stripped = line.strip()
            if not stripped:
                continue
            row = json.loads(stripped)
            if row.get('domain') != 'MAIN_FUND_FLOW' or row.get('scoreUsable') is not False or row.get('actionUsable') is not False:
                print(f"  [FAIL] main_fund_flow_daily.jsonl 第{line_number}行缺少独立主力资金流限制")
                return False
    print('  [OK] MAIN_FUND_FLOW 与 Northbound 历史输出命名空间隔离')
    return True

def main():
    print("[0] 检查资金流输出命名空间")
    if not validate_fund_flow_namespace():
        return 1

    try:
        import akshare as ak
    except ImportError:
        print("[FAIL] akshare 未安装，请运行: pip install akshare")
        return 1

    print("=" * 50)
    print("Phase 1 数据源可得性验证")
    print("=" * 50)

    tests = [
        ("上证指数日K", "stock_zh_index_daily", {"symbol": "sh000001"}),
        ("创业板指日K", "stock_zh_index_daily", {"symbol": "sz399006"}),
        ("科创50日K",   "stock_zh_index_daily", {"symbol": "sh000688"}),
        ("国债收益率",   "bond_zh_us_rate", {}),
        ("北向资金",     "stock_hsgt_hist_em", {"symbol": "沪股通"}),
    ]

    passed = 0
    for name, func_name, kwargs in tests:
        try:
            func = getattr(ak, func_name)
            df = func(**kwargs)
            rows = len(df) if df is not None else 0
            if rows > 0:
                print(f"  [OK] {name:20s} → {rows:>6} 行数据 ({df['date'].iloc[0] if 'date' in df.columns else '?'} ~ {df['date'].iloc[-1] if 'date' in df.columns else '?'})")
                passed += 1
            else:
                print(f"  [WARN] {name:20s} → 返回空")
        except Exception as e:
            print(f"  [FAIL] {name:20s} → 异常: {str(e)[:80]}")

    print(f"\n结果: {passed}/{len(tests)} 通过")
    print("=" * 50)

    if passed < len(tests):
        print("[WARN] 部分数据源不可用，可能会影响回测覆盖范围")
        return 1
    else:
        print("[OK] 所有数据源可用，满足 Phase 1 基本要求")
        return 0

if __name__ == '__main__':
    sys.exit(main())
