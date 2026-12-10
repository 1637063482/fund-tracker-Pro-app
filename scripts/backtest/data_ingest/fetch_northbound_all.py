"""
历史北向数据与主力资金流方向快照（分离输出）
========================================
免费API探测结论：
  - akshare stock_hsgt_hist_em（底层=datacenter-web）：✅ 2014-11 ~ 2024-08-16，2264条有效
  - push2delay（snapshot）：✅ 当日主力资金流方向快照 f137/f140
  - push2his（历史fflow）：❌ 被代理拦截
  - Sina/Tencent/雪球等替代源：❌ 均不可用
  - datacenter-web.NET_DEAL_AMT：❌ 2024-08-16后返回null

结论：东财免费API在2024-08-16后停止提供北向资金净买入明细数据。
      无法补全历史，只能从"今天"起每日快照积累。

策略：北向历史文件保持只读兼容；主力资金流快照写入独立命名空间，不进入北向历史。
"""
import os, sys, json
from datetime import datetime
sys.path.insert(0, os.path.dirname(__file__))

try:
    import akshare as ak
    import pandas as pd
    import requests
except ImportError:
    print("pip install akshare pandas requests")
    sys.exit(1)

OUTPUT_DIR = os.path.join(os.path.dirname(__file__), '..', 'output')
SNAPSHOT_URL = "https://push2delay.eastmoney.com/api/qt/stock/get?secid=1.000001&fields=f136,f137,f138,f139,f140"

def fetch_snapshot():
    """获取今日北向资金快照"""
    print("正在获取今日北向资金快照...")
    try:
        resp = requests.get(SNAPSHOT_URL, headers={'User-Agent': 'Mozilla/5.0'}, timeout=10)
        data = resp.json().get('data', {})
        if not data or data.get('f136') is None:
            print("  [FAIL] API返回空数据")
            return None
        return {
            'date': datetime.now().strftime('%Y-%m-%d'),
            'domain': 'MAIN_FUND_FLOW',
            'entityId': '1.000001',
            'entityName': '上证指数',
            'main_net_direction': 'INFLOW' if data.get('f137', 0) > 0 else 'OUTFLOW' if data.get('f137', 0) < 0 else 'FLAT',
            'super_large_net_direction': 'INFLOW' if data.get('f140', 0) > 0 else 'OUTFLOW' if data.get('f140', 0) < 0 else 'FLAT',
            'raw_field_refs': ['f137', 'f140'],
            'raw': {field: data.get(field) for field in ('f136', 'f137', 'f138', 'f139', 'f140')},
            'observedAt': None,
            'amountsUsable': False,
            'scoreUsable': False,
            'actionUsable': False,
        }
    except Exception as e:
        print(f"  [FAIL] 快照获取失败: {e}")
        return None

def main():
    print("=" * 50)
    print("北向资金：历史+快照采集")
    print("=" * 50)

    # 1. akshare 历史数据
    print("\n[1] 拉取akshare历史数据...")
    try:
        sh = ak.stock_hsgt_hist_em(symbol="沪股通")
        sz = ak.stock_hsgt_hist_em(symbol="深股通")

        def process(df, prefix):
            if df is None or df.empty:
                return pd.DataFrame()
            result = pd.DataFrame()
            result['date'] = pd.to_datetime(df['日期']).dt.strftime('%Y-%m-%d')
            result[f'{prefix}_net_flow'] = pd.to_numeric(df['当日成交净买额'], errors='coerce')
            result[f'{prefix}_cumulative'] = pd.to_numeric(df['历史累计净买额'], errors='coerce')
            return result.sort_values('date')

        sh_data = process(sh, 'sh')
        sz_data = process(sz, 'sz')

        if not sh_data.empty and not sz_data.empty:
            merged = pd.merge(sh_data, sz_data, on='date', how='outer').sort_values('date')
        else:
            merged = sh_data if not sh_data.empty else sz_data

        merged = merged.dropna(subset=['sh_net_flow', 'sz_net_flow'], how='all')
        merged['total_net_flow'] = merged['sh_net_flow'].fillna(0) + merged['sz_net_flow'].fillna(0)
        history = merged.to_dict('records')
        print(f"  [OK] {len(history)} 条 ({history[0]['date']} ~ {history[-1]['date']})")
    except Exception as e:
        print(f"  [FAIL] {e}")
        history = []

    # 2. 今日快照
    print("\n[2] 获取今日快照...")
    snap = fetch_snapshot()
    if snap:
        print(f"  [OK] {snap['date']}: 主力净流向={snap['main_net_direction']} 超大单净流向={snap['super_large_net_direction']}")

    # 3. 写入JSONL
    print("\n[3] 保存数据...")
    fp = os.path.join(OUTPUT_DIR, "northbound_daily.jsonl")
    main_flow_fp = os.path.join(OUTPUT_DIR, "main_fund_flow_daily.jsonl")
    with open(fp, 'w', encoding='utf-8') as f:
        gap_note = json.dumps({
            "_gap_markers": {
                "sh_connect_start": "2014-11-17",
                "sz_connect_start": "2016-12-05",
                "api_data_end": "2024-08-16",
                "note": "东财免费API 2024-08-16后停止提供北向资金净买入明细。当日快照来自push2delay"
            },
            "_data_source": "akshare historical northbound only; post-2024 snapshots are not spliced",
            "_updated": datetime.now().isoformat()
        })
        f.write(f"// {gap_note}\n")

        for r in history:
            f.write(json.dumps(r, ensure_ascii=False) + '\n')

    if snap:
        with open(main_flow_fp, 'a', encoding='utf-8') as f:
            f.write(json.dumps(snap, ensure_ascii=False) + '\n')
        print(f"  [SAVE] 主力资金流方向 → main_fund_flow_daily.jsonl")
    print(f"  [SAVE] {len(history)} 条北向历史 → northbound_daily.jsonl（只读历史，不追加 f136-f140）")
    print(f"\n{'=' * 50}")
    if snap:
        print(f"今日主力资金流方向: 主力={snap['main_net_direction']} 超大单={snap['super_large_net_direction']}")
    print(f"历史数据: {len(history)} 条 (至 {history[-1]['date'] if history else '?'})")
    print(f"2024-08-19后的明细数据需付费数据源(Wind/Choice/iFinD)")

if __name__ == '__main__':
    main()
