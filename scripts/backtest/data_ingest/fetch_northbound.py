"""
Phase 1.7 — 北向资金历史数据
数据源：akshare stock_hsgt_hist_em

已知数据缺口：
  - 沪股通 2014-11-17 前不存在
  - 深股通 2016-12-05 前不存在
  - 东方财富免费API从2024-08-19起停止提供北向资金详细数据
    (NET_DEAL_AMT/ACCUM_DEAL_AMT等字段返回null)
  → 数据文件自然截止于2024-08-16，之后标记为"N/A"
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

# 连接开通日期
SH_CONNECT_START = '2014-11-17'
SZ_CONNECT_START = '2016-12-05'
# 东方财富API停止提供净买入数据的时间点
API_DATA_END = '2024-08-16'

def fetch_northbound_history():
    """获取北向资金历史流向数据"""
    print("正在抓取北向资金历史数据...")
    try:
        sh_df = ak.stock_hsgt_hist_em(symbol="沪股通")
        sz_df = ak.stock_hsgt_hist_em(symbol="深股通")

        def process(df, prefix):
            """提取并标准化单个通的数据"""
            if df is None or df.empty:
                return pd.DataFrame()
            result = pd.DataFrame()
            result['date'] = pd.to_datetime(df['日期']).dt.strftime('%Y-%m-%d')
            result[f'{prefix}_net_flow'] = pd.to_numeric(df['当日成交净买额'], errors='coerce')
            result[f'{prefix}_cumulative'] = pd.to_numeric(df['历史累计净买额'], errors='coerce')
            return result.sort_values('date')

        sh_data = process(sh_df, 'sh')
        sz_data = process(sz_df, 'sz')

        if sh_data.empty and sz_data.empty:
            return []

        # 合并
        if not sh_data.empty and not sz_data.empty:
            merged = pd.merge(sh_data, sz_data, on='date', how='outer').sort_values('date')
        elif not sh_data.empty:
            merged = sh_data
        else:
            merged = sz_data

        # 过滤：删除两市净买入均为NaN的行（API返回了行但无数据）
        # 只保留至少有一市有有效净买入数据的行
        has_sh = 'sh_net_flow' in merged.columns
        has_sz = 'sz_net_flow' in merged.columns

        before = len(merged)
        if has_sh and has_sz:
            merged = merged.dropna(subset=['sh_net_flow', 'sz_net_flow'], how='all')
        elif has_sh:
            merged = merged.dropna(subset=['sh_net_flow'])
        else:
            merged = merged.dropna(subset=['sz_net_flow'])

        after = len(merged)
        if before > after:
            print(f"  [INFO] 过滤了 {before - after} 条无数据行（东方财富API在{API_DATA_END}后不再提供净买入数据）")

        # 合成总额
        if 'sh_net_flow' in merged.columns and 'sz_net_flow' in merged.columns:
            merged['total_net_flow'] = merged['sh_net_flow'].fillna(0) + merged['sz_net_flow'].fillna(0)

        records = merged.to_dict('records')
        print(f"  [OK] 合并: {len(records)} 条北向资金记录")
        if records:
            print(f"        范围: {records[0]['date']} ~ {records[-1]['date']}")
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
                "sh_connect_start": SH_CONNECT_START,
                "sz_connect_start": SZ_CONNECT_START,
                "api_data_end": API_DATA_END,
                "post_api_data_end": f"东方财富免费API从{API_DATA_END}起停止提供北向资金净买入明细数据"
            },
            "_data_source": "akshare stock_hsgt_hist_em",
            "_updated": datetime.now().isoformat()
        })
        f.write(f"// {gap_note}\n")
        for r in records:
            r_out = dict(r)
            # 仅对真正的"未开通"日期加注释
            if r.get('sh_net_flow') is None or (isinstance(r.get('sh_net_flow'), float) and pd.isna(r['sh_net_flow'])):
                if r['date'] < SH_CONNECT_START:
                    r_out['sh_note'] = '沪股通未开通'
            if r.get('sz_net_flow') is None or (isinstance(r.get('sz_net_flow'), float) and pd.isna(r['sz_net_flow'])):
                if r['date'] < SZ_CONNECT_START:
                    r_out['sz_note'] = '深股通未开通'
            f.write(json.dumps(r_out, ensure_ascii=False) + '\n')
    print(f"  [SAVE] 已保存 {len(records)} 条到 northbound_daily.jsonl")

def main():
    records = fetch_northbound_history()
    save_northbound(records)
    print("\n[OK] 北向资金数据抓取完成")

if __name__ == '__main__':
    main()
