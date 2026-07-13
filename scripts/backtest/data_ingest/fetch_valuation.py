"""
Phase 1.2 — 指数PE/PB/ROE历史估值
数据源：akshare stock_a_index_pe / stock_a_index_pb
注意：akshare 的估值接口通常提供的是"截至某个日期"的快照分位数，
      而非完整历史序列。需要在回测中自行计算滚动分位数。
      详见北极星计划第4节"前视偏差警告"。

输出格式：JSON Lines, 按指数分别输出日频估值数据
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

INDEX_VALUATION_MAP = {
    '000001': {'name': '上证指数', 'symbol': '000001'},
    '399006': {'name': '创业板指', 'symbol': '399006'},
    '000688': {'name': '科创50',   'symbol': '000688'},
    '000300': {'name': '沪深300',  'symbol': '000300'},
    '000016': {'name': '上证50',   'symbol': '000016'},
    '399905': {'name': '中证500',  'symbol': '399905'},
}

def fetch_index_valuation(code, name):
    """获取指数历史PE/PB"""
    print(f"[{name}] 正在抓取 {code} 历史估值...")
    try:
        # 尝试获取历史PE
        pe_df = ak.stock_a_index_pe(symbol=code)
        if pe_df is not None and not pe_df.empty:
            # 列名标准化
            pe_df = pe_df.rename(columns={
                'date': 'date', 'pe': 'pe', 'pe_percentile': 'pe_percentile',
                'pb': 'pb', 'pb_percentile': 'pb_percentile'
            })
            pe_df['date'] = pd.to_datetime(pe_df['date']).dt.strftime('%Y-%m-%d')
            pe_df = pe_df.sort_values('date')
            records = pe_df.to_dict('records')
            print(f"  ✓ {code}: {len(records)} 条估值记录 ({records[0]['date']} ~ {records[-1]['date']})")
            return records
        else:
            print(f"  ⚠️ {code} 估值数据为空")
            return []
    except Exception as e:
        print(f"  ✗ {code} 估值抓取失败: {e}")
        return []

def save_valuation(records, code):
    """保存估值数据"""
    if not records:
        return
    filename = f"{code}_valuation.jsonl"
    filepath = os.path.join(OUTPUT_DIR, filename)
    with open(filepath, 'w', encoding='utf-8') as f:
        gap_note = json.dumps({
            "_disclaimer": "估值分位数使用全历史计算，回测需按截至日滚动重算",
            "_data_source": "akshare stock_a_index_pe",
            "_updated": datetime.now().isoformat()
        })
        f.write(f"// {gap_note}\n")
        for r in records:
            f.write(json.dumps(r, ensure_ascii=False) + '\n')
    print(f"  💾 已保存 {len(records)} 条到 {filename}")

def main():
    for code, info in INDEX_VALUATION_MAP.items():
        records = fetch_index_valuation(code, info['name'])
        save_valuation(records, code)
    print("\n✅ 估值数据抓取完成")

if __name__ == '__main__':
    main()
