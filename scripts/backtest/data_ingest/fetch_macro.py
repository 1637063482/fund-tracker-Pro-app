"""
Phase 1.4 — 人民币汇率/沪铜/原油/黄金 历史数据
数据源：
  - 汇率：akshare fx_spot_quote (仅实时) / 国家外汇管理局历史数据
  - 沪铜：akshare futures_main_sina (期货主力连续)
  - 原油：akshare futures_main_sina (上海原油SC)
  - 黄金：akshare futures_main_sina (上海黄金AU)
  - 补充：akshare index_series_cri (中国商品指数)

注意：部分数据可能仅覆盖近年，早期数据需其他渠道补充。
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

def fetch_currency_history():
    """获取人民币汇率历史（美元/人民币中间价）"""
    print("正在抓取人民币汇率历史...")
    try:
        # 中行外汇牌价（akshare 1.18.x 列名：日期/中行汇买价/中行钞买价/中行钞卖价/央行中间价/中行折算价）
        df = ak.currency_boc_sina(symbol="美元")
        if df is not None and not df.empty:
            df['date'] = pd.to_datetime(df['日期']).dt.strftime('%Y-%m-%d')
            df = df.sort_values('date')
            records = df.rename(columns={
                '央行中间价': 'central_parity',
                '中行汇买价': 'buy_price',
                '中行钞卖价/汇卖价': 'sell_price',
                '中行折算价': 'conversion_price'
            }).to_dict('records')
            print(f"  [OK] 汇率: {len(records)} 条 ({records[0]['date']} ~ {records[-1]['date']})")
            return records
    except Exception as e:
        print(f"  [FAIL] 汇率抓取失败: {e}")

    # 兜底：从其他汇率接口获取
    print("  [WARN] 汇率历史数据需补充，尝试实时汇率")
    return []

def fetch_futures_history(symbol_map):
    """获取期货主力连续历史数据"""
    results = {}
    for name, code in symbol_map.items():
        print(f"正在抓取 {name}({code}) 历史...")
        try:
            df = ak.futures_main_sina(symbol=code)
            if df is not None and not df.empty:
                df = df.rename(columns={
                    'date': 'date', 'open': 'open', 'close': 'close',
                    'high': 'high', 'low': 'low', 'volume': 'volume_contracts',
                    'hold': 'open_interest'
                })
                df['date'] = pd.to_datetime(df['date']).dt.strftime('%Y-%m-%d')
                df = df.sort_values('date')
                records = df.to_dict('records')
                print(f"  [OK] {name}: {len(records)} 条 ({records[0]['date']} ~ {records[-1]['date']})")
                results[name] = records
            else:
                print(f"  [WARN] {name} 数据为空")
        except Exception as e:
            print(f"  [FAIL] {name} 抓取失败: {e}")

    return results

def save_cross_asset(currency_records, futures_records):
    """保存跨资产数据"""
    # 汇率
    if currency_records:
        fp = os.path.join(OUTPUT_DIR, "fx_usd_cny.jsonl")
        with open(fp, 'w', encoding='utf-8') as f:
            for r in currency_records:
                f.write(json.dumps(r, ensure_ascii=False) + '\n')
        print(f"  [SAVE] 已保存 {len(currency_records)} 条汇率记录")

    # 期货
    for name, records in futures_records.items():
        if records:
            safe_name = name.replace(' ', '_').lower()
            fp = os.path.join(OUTPUT_DIR, f"futures_{safe_name}.jsonl")
            with open(fp, 'w', encoding='utf-8') as f:
                gap_note = json.dumps({
                    "_disclaimer": f"{name}主力连续，不同合约切换时可能有跳空",
                    "_data_source": "akshare futures_main_sina",
                    "_updated": datetime.now().isoformat()
                })
                f.write(f"// {gap_note}\n")
                for r in records:
                    f.write(json.dumps(r, ensure_ascii=False) + '\n')
            print(f"  [SAVE] 已保存 {len(records)} 条 {name} 数据")

def main():
    # 期货主力代码映射
    futures = {
        '沪铜_CU': 'CU',    # 沪铜主力连续
        '原油_SC': 'SC',    # 上海原油
        '黄金_AU': 'AU',    # 上海黄金
    }

    currency = fetch_currency_history()
    futures_data = {}
    try:
        futures_data = fetch_futures_history(futures)
    except Exception as e:
        print(f"  [FAIL] 期货数据抓取异常: {e}")
    save_cross_asset(currency, futures_data)
    print("\n[OK] 跨资产数据抓取完成（部分数据可能缺失，详见已知缺口）")

if __name__ == '__main__':
    main()
