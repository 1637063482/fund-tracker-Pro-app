"""
Phase 1.5-1.6 — 债券市场历史数据
  - 信用利差：国债指数(000012) vs 企业债指数(000013)
  - 10年期国债收益率：akshare bond_zh_us_rate
  - 国债ETF：511260(10年期) / 511090(30年期)

数据缺口：
  - 国债ETF(511090/30年期) 2023年前不存在 → 用10Y收益率+511260替代
  - 信用利差从指数价格计算，非直接利差数据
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

def fetch_china_bond_yield():
    """获取中国国债收益率历史"""
    print("正在抓取中国国债收益率历史...")
    try:
        df = ak.bond_zh_us_rate()
        if df is not None and not df.empty:
            # 列名标准化（akshare 1.18.x：日期, 中国国债收益率2年, 5年, 10年, 30年）
            df = df.rename(columns={
                '日期': 'date',
                '中国国债收益率10年': 'yield_10y',
                '中国国债收益率2年': 'yield_2y',
                '中国国债收益率5年': 'yield_5y',
                '中国国债收益率30年': 'yield_30y'
            })
            df['date'] = pd.to_datetime(df['date']).dt.strftime('%Y-%m-%d')
            df = df.sort_values('date')
            # 计算10-2年利差
            if 'yield_10y' in df.columns and 'yield_2y' in df.columns:
                df['spread_10_2'] = df['yield_10y'] - df['yield_2y']
            records = df.to_dict('records')
            print(f"  [OK] 国债收益率: {len(records)} 条 ({records[0]['date']} ~ {records[-1]['date']})")
            return records
    except Exception as e:
        print(f"  [FAIL] 国债收益率抓取失败: {e}")
    return []

def fetch_bond_index_history():
    """获取债券指数历史（中证国债/企业债指数）"""
    results = {}
    for name, code in [('000012', 'sh000012'), ('000013', 'sh000013')]:
        print(f"正在抓取 {name} 历史K线...")
        try:
            df = ak.stock_zh_index_daily(symbol=code)
            if df is not None and not df.empty:
                df['date'] = pd.to_datetime(df['date']).dt.strftime('%Y-%m-%d')
                df = df.sort_values('date')
                df = df[df['date'] >= '2015-01-01']
                records = df.to_dict('records')
                print(f"  [OK] {name}: {len(records)} 条 ({records[0]['date']} ~ {records[-1]['date']})")
                results[name] = records
            else:
                print(f"  [WARN] {name} 数据为空")
        except Exception as e:
            print(f"  [FAIL] {name} 抓取失败: {e}")
    return results

def fetch_bond_etf_history():
    """获取国债ETF历史K线"""
    results = {}
    for name, code in [('511260', '511260'), ('511090', '511090')]:
        print(f"正在抓取 ETF {name} 历史K线...")
        try:
            df = ak.fund_etf_hist_em(symbol=code, period="daily",
                                      start_date="20150101", end_date="20261231",
                                      adjust="qfq")
            if df is not None and not df.empty:
                df = df.rename(columns={'日期': 'date', '开盘': 'open', '收盘': 'close',
                                         '最高': 'high', '最低': 'low', '成交量': 'volume',
                                         '成交额': 'amount'})
                df['date'] = pd.to_datetime(df['date']).dt.strftime('%Y-%m-%d')
                df = df.sort_values('date')
                records = df.to_dict('records')
                print(f"  [OK] ETF {name}: {len(records)} 条 ({records[0]['date']} ~ {records[-1]['date']})")
                gap = []
                if name == '511090' and records[0]['date'] > '2023-01-01':
                    gap.append(f"511090 从 {records[0]['date']} 起可用（2023年之前不存在）")
                results[name] = {'records': records, 'gaps': gap}
            else:
                print(f"  [WARN] ETF {name} 数据为空")
        except Exception as e:
            print(f"  [FAIL] ETF {name} 抓取失败: {e}")
    return results

def save_bond_data(yield_records, index_records, etf_records):
    """保存债券数据"""
    # 收益率
    if yield_records:
        fp = os.path.join(OUTPUT_DIR, "bond_yields.jsonl")
        with open(fp, 'w', encoding='utf-8') as f:
            gap_note = json.dumps({
                "_data_source": "akshare bond_zh_us_rate",
                "_updated": datetime.now().isoformat()
            })
            f.write(f"// {gap_note}\n")
            for r in yield_records:
                f.write(json.dumps(r, ensure_ascii=False) + '\n')
        print(f"  [SAVE] 已保存 {len(yield_records)} 条收益率记录")

    # 债券指数
    for name, records in index_records.items():
        fp = os.path.join(OUTPUT_DIR, f"bond_index_{name}.jsonl")
        with open(fp, 'w', encoding='utf-8') as f:
            for r in records:
                f.write(json.dumps(r, ensure_ascii=False) + '\n')
        print(f"  [SAVE] 已保存 {len(records)} 条 {name} 数据")

    # ETF
    for name, data in etf_records.items():
        fp = os.path.join(OUTPUT_DIR, f"bond_etf_{name}.jsonl")
        with open(fp, 'w', encoding='utf-8') as f:
            if data['gaps']:
                gap_note = json.dumps({"_gap_marker": data['gaps'], "_updated": datetime.now().isoformat()})
                f.write(f"// {gap_note}\n")
            for r in data['records']:
                f.write(json.dumps(r, ensure_ascii=False) + '\n')
        print(f"  [SAVE] 已保存 {len(data['records'])} 条 ETF {name} 数据")

def main():
    yields = fetch_china_bond_yield()
    indices = fetch_bond_index_history()
    etfs = fetch_bond_etf_history()
    save_bond_data(yields, indices, etfs)
    print("\n[OK] 债券数据抓取完成")

if __name__ == '__main__':
    main()
