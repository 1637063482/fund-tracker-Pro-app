"""
Phase 1.2 — 指数PE历史数据（需自行计算滚动分位数）
数据源：akshare stock_market_pe_lg（日频总市值+市盈率）

注意：
  - 该接口不提供分位数，回测中需用截至当日的历史数据自行计算滚动分位数
  - 详见北极星计划第4节"前视偏差警告"
  - 使用截至当日的历史窗口计算百分位，而非全历史（避免数据泄露）

输出格式：JSON Lines, 每日一条
"""
import os, sys, json
from datetime import datetime, timedelta
sys.path.insert(0, os.path.dirname(__file__))

try:
    import akshare as ak
    import pandas as pd
    import numpy as np
except ImportError:
    print(json.dumps({"error": "请先安装 akshare: pip install akshare pandas numpy"}))
    sys.exit(1)

OUTPUT_DIR = os.path.join(os.path.dirname(__file__), '..', 'output')

INDEX_VALUATION_MAP = {
    '000001': {'name': '上证指数', 'symbol': '上证指数'},
    '399006': {'name': '创业板指', 'symbol': '创业板指'},
    '000688': {'name': '科创50',   'symbol': '科创50'},
    '000300': {'name': '沪深300',  'symbol': '沪深300'},
}

def fetch_index_pe_history(code, name, symbol):
    """获取指数历史PE"""
    print(f"[{name}] 正在抓取 {code} 历史PE...")
    try:
        df = ak.stock_market_pe_lg(symbol=symbol)
        if df is not None and not df.empty:
            df = df.rename(columns={'日期': 'date', '总市值': 'total_market_cap', '市盈率': 'pe'})
            df['date'] = pd.to_datetime(df['date']).dt.strftime('%Y-%m-%d')
            df = df.sort_values('date').reset_index(drop=True)

            # 计算滚动分位数（截至当日，避免前视偏差）
            pe_values = df['pe'].values
            percentile = [None] * len(pe_values)
            for i in range(len(pe_values)):
                window = pe_values[:i+1]
                window = window[~np.isnan(window)]
                if len(window) >= 20:
                    percentile[i] = round((window <= pe_values[i]).mean() * 100, 1)

            df['pe_percentile'] = percentile
            records = df.to_dict('records')
            print(f"  [OK] {code}: {len(records)} 条PE记录 ({records[0]['date']} ~ {records[-1]['date']})")
            return records
        else:
            print(f"  [WARN] {code} 估值数据为空")
            return []
    except Exception as e:
        print(f"  [FAIL] {code} 估值抓取失败: {e}")
        return []

def save_valuation(records, code):
    """保存估值数据"""
    if not records:
        return
    filename = f"{code}_valuation.jsonl"
    filepath = os.path.join(OUTPUT_DIR, filename)
    with open(filepath, 'w', encoding='utf-8') as f:
        gap_note = json.dumps({
            "_disclaimer": "PE分位数为截至当日的滚动窗口计算（非全历史），回测中需注意窗口长度选择",
            "_data_source": "akshare stock_market_pe_lg",
            "_method": "滚动分位数（截至当日，避免前视偏差）",
            "_updated": datetime.now().isoformat()
        })
        f.write(f"// {gap_note}\n")
        for r in records:
            f.write(json.dumps(r, ensure_ascii=False) + '\n')
    print(f"  [SAVE] 已保存 {len(records)} 条到 {filename}")

def main():
    for code, info in INDEX_VALUATION_MAP.items():
        records = fetch_index_pe_history(code, info['name'], info['symbol'])
        save_valuation(records, code)
    print("\n[OK] 估值数据抓取完成")

if __name__ == '__main__':
    main()
