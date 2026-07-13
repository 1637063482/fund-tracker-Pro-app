"""
Phase 1.7 — 北向资金历史数据
数据源：akshare stock_hsgt_hist_em

数据缺口（不可弥补）：
  - 沪股通 2014-11-17 前不存在
  - 深股通 2016-12-05 前不存在
  - 缺口区间标记为 N/A，不做插值填充
"""
import os, sys, json
from datetime import datetime
sys.path.insert(0, os.path.dirname(__file__))

try:
    import akshare as ak
    import pandas as pd
except ImportError:
    print(json.dumps({"error": "请先安装 akshare: pip install akshare pandas"}))
    sys.exit(1)

OUTPUT_DIR = os.path.join(os.path.dirname(__file__), '..', 'output')

def fetch_northbound_history():
    """获取北向资金历史流向数据"""
    print("正在抓取北向资金历史数据...")
    try:
        # 沪股通历史 (akshare 1.18.x: stock_hsgt_hist_em)
        sh_df = ak.stock_hsgt_hist_em(symbol="沪股通")
        sz_df = ak.stock_hsgt_hist_em(symbol="深股通")

        records = []
        if sh_df is not None and not sh_df.empty:
            # 列名: 日期, 当日成交净买额, 买入成交额, 卖出成交额, 历史累计净买额
            sh_data = pd.DataFrame()
            sh_data['date'] = pd.to_datetime(sh_df['日期']).dt.strftime('%Y-%m-%d')
            sh_data['sh_net_flow'] = pd.to_numeric(sh_df['当日成交净买额'], errors='coerce')
            sh_data['sh_cumulative'] = pd.to_numeric(sh_df['历史累计净买额'], errors='coerce')
            sh_data = sh_data.sort_values('date')
            print(f"  [OK] 沪股通: {len(sh_data)} 条 ({sh_data['date'].iloc[0]} ~ {sh_data['date'].iloc[-1]})")
        else:
            sh_data = pd.DataFrame()

        if sz_df is not None and not sz_df.empty:
            sz_data = pd.DataFrame()
            sz_data['date'] = pd.to_datetime(sz_df['日期']).dt.strftime('%Y-%m-%d')
            sz_data['sz_net_flow'] = pd.to_numeric(sz_df['当日成交净买额'], errors='coerce')
            sz_data['sz_cumulative'] = pd.to_numeric(sz_df['历史累计净买额'], errors='coerce')
            sz_data = sz_data.sort_values('date')
            print(f"  [OK] 深股通: {len(sz_data)} 条 ({sz_data['date'].iloc[0]} ~ {sz_data['date'].iloc[-1]})")
        else:
            sz_data = pd.DataFrame()

        # 合并
        if not sh_data.empty and not sz_data.empty:
            merged = pd.merge(sh_data, sz_data, on='date', how='outer').sort_values('date')
            merged['total_net_flow'] = merged['sh_net_flow'].fillna(0) + merged['sz_net_flow'].fillna(0)
            records = merged.to_dict('records')
        elif not sh_data.empty:
            records = sh_data.to_dict('records')
        elif not sz_data.empty:
            records = sz_data.to_dict('records')

        print(f"  [OK] 合并: {len(records)} 条北向资金记录")
        return records

    except Exception as e:
        print(f"  [FAIL] 北向资金抓取失败: {e}")
        return []

def save_northbound(records):
    """保存北向资金数据"""
    if not records:
        return
    fp = os.path.join(OUTPUT_DIR, "northbound_daily.jsonl")
    with open(fp, 'w', encoding='utf-8') as f:
        gap_note = json.dumps({
            "_gap_markers": {
                "sh_connect_start": "2014-11-17",
                "sz_connect_start": "2016-12-05",
                "before_sh_start": "沪股通开通前数据不存在",
                "before_sz_start": "深股通开通前数据不存在"
            },
            "_data_source": "akshare stock_hsgt_hist_em",
            "_updated": datetime.now().isoformat()
        })
        f.write(f"// {gap_note}\n")
        for r in records:
            r_out = dict(r)
            if pd.isna(r.get('sh_net_flow')) if hasattr(pd, 'isna') else not r.get('sh_net_flow'):
                r_out['sh_net_flow_note'] = '沪股通未开通'
            if pd.isna(r.get('sz_net_flow')) if hasattr(pd, 'isna') else not r.get('sz_net_flow'):
                r_out['sz_net_flow_note'] = '深股通未开通'
            f.write(json.dumps(r_out, ensure_ascii=False) + '\n')
    print(f"  [SAVE] 已保存 {len(records)} 条到 northbound_daily.jsonl")

def main():
    records = fetch_northbound_history()
    save_northbound(records)
    print("\n[OK] 北向资金数据抓取完成")

if __name__ == '__main__':
    main()
