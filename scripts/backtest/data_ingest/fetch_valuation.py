"""
Phase 1.2 — 指数PE历史数据（逐只指数独立，来源legulegu）
数据源：akshare stock_index_pe_lg（乐咕乐股，5000+历史日频记录）
各指数的PE序列彼此独立，不再全部返回相同值。

注意：
  - 需自行计算滚动分位数（使用截至当日的历史窗口，避免前视偏差）
  - 科创50 不在legulegu覆盖范围内，标注N/A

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

# legulegu 支持指数名 → 用于回测的近义词
INDEX_VALUATION_MAP = {
    '000001': {'name': '上证指数', 'symbol': '上证50'},       # legulegu无上证指数，用上证50替代
    '399006': {'name': '创业板指', 'symbol': '创业板50'},     # legulegu有创业板50
    '000688': {'name': '科创50',   'symbol': None},           # legulegu不覆盖
    '000300': {'name': '沪深300',  'symbol': '沪深300'},
}

def fetch_index_pe_history(code, name, symbol):
    """获取指数历史PE（legulegu源）"""
    if symbol is None:
        print(f"  [WARN] {name}({code}): legulegu不覆盖该指数，标记为N/A")
        return None  # 返回None表示"该指数无条件不可用"

    print(f"[{name}] 正在抓取 {symbol} 历史PE...")
    try:
        df = ak.stock_index_pe_lg(symbol=symbol)
        if df is not None and not df.empty:
            # 列名标准化，用滚动市盈率（TTM PE，比静态更反映当前估值）
            df = df.rename(columns={
                '日期': 'date',
                '滚动市盈率': 'pe',
                '静态市盈率': 'pe_static',
                '滚动市盈率中位数': 'pe_median',
            })
            df['date'] = pd.to_datetime(df['date']).dt.strftime('%Y-%m-%d')
            df = df.sort_values('date').reset_index(drop=True)

            # 用TTM PE，如果缺失则fallback到静态PE
            if 'pe' in df.columns:
                pe_col = 'pe'
            else:
                pe_col = 'pe_static'
            pe_values = df[pe_col].values

            # 计算滚动分位数（截至当日，避免前视偏差）
            percentile = [None] * len(pe_values)
            for i in range(len(pe_values)):
                window = pe_values[:i+1]
                window = window[~np.isnan(window)]
                if len(window) >= 20:
                    percentile[i] = round((window <= pe_values[i]).mean() * 100, 1)

            df['pe_percentile'] = percentile
            # 同时记录原始指数名
            df['index_name'] = name
            records = df.to_dict('records')
            print(f"  [OK] {code}({symbol}): {len(records)} 条PE记录 ({records[0]['date']} ~ {records[-1]['date']})")
            return records
        else:
            print(f"  [WARN] {code} 估值数据为空")
            return []
    except Exception as e:
        print(f"  [FAIL] {code} 估值抓取失败: {e}")
        return []

def save_valuation(records, code):
    """保存估值数据"""
    if records is None:
        # 该指数不可用
        return
    if len(records) == 0:
        return

    filename = f"{code}_valuation.jsonl"
    filepath = os.path.join(OUTPUT_DIR, filename)
    with open(filepath, 'w', encoding='utf-8') as f:
        gap_note = json.dumps({
            "_disclaimer": "PE数据来自legulegu（stock_index_pe_lg），非全市场PE",
            "_method": "滚动分位数（截至当日，避免前视偏差）",
            "_data_source": "legulegu.com via akshare",
            "_updated": datetime.now().isoformat()
        })
        f.write(f"// {gap_note}\n")
        for r in records:
            # 只保留需要的字段，减少文件大小
            out = {
                'date': r['date'],
                'pe': r.get('pe') or r.get('pe_static'),
                'pe_percentile': r['pe_percentile'],
                'index_close': r.get('指数'),
                'index_name': r.get('index_name')
            }
            f.write(json.dumps(out, ensure_ascii=False) + '\n')
    print(f"  [SAVE] 已保存 {len(records)} 条到 {filename}")

def main():
    for code, info in INDEX_VALUATION_MAP.items():
        records = fetch_index_pe_history(code, info['name'], info['symbol'])
        save_valuation(records, code)
    print("\n[OK] 估值数据抓取完成")

if __name__ == '__main__':
    main()
