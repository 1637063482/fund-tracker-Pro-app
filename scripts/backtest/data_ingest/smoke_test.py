"""
Phase 1 数据源可得性验证脚本
北极星计划"立即可执行的下一步" #1
验证 ak share 是否能正常拉取主要指数历史K线

使用方式（先安装依赖）：
  pip install akshare pandas
  python scripts/backtest/data_ingest/smoke_test.py
"""
import sys

def main():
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
