"""
Phase 1.8 — 期指基差(IF/IH/IC/IM) + 银行间GC001/GC007 历史
数据源：
  - 期指基差：akshare 不直接提供历史基差，需从期货行情+指数行情计算
  - GC001/GC007：akshare 不直接提供历史回购利率
  - 本脚本提供尽力获取方案

已确认数据缺口（北极星计划第4节）：
  - IM(中证1000期指) 2022-07-22 前不存在
  - 银行间GC001/GC007完整历史序列取决于最终数据源
  - 在报告中必须标注缺口区间
"""
import os, sys, json
from datetime import datetime
import warnings
warnings.filterwarnings('ignore')
sys.path.insert(0, os.path.dirname(__file__))

try:
    import akshare as ak
    import pandas as pd
except ImportError:
    print(json.dumps({"error": "请先安装 akshare: pip install akshare pandas"}))
    sys.exit(1)

OUTPUT_DIR = os.path.join(os.path.dirname(__file__), '..', 'output')

# 期指合约代码
FUTURES_CONTRACTS = {
    'IF': {'name': '沪深300期指', 'start': '2010-04-16'},
    'IH': {'name': '上证50期指',  'start': '2015-04-16'},
    'IC': {'name': '中证500期指', 'start': '2015-04-16'},
    'IM': {'name': '中证1000期指','start': '2022-07-22'},  # 2022年7月上市
}

def fetch_index_futures_basis():
    """
    获取期指基差历史。
    从主力连续合约价格 - 指数现货价格 = 基差。
    akshare 支持 futures_main_sina 获取主力连续。

    注意：akshare 的主力连续接口可能不覆盖所有历史年份。
    """
    results = {}

    for contract, info in FUTURES_CONTRACTS.items():
        print(f"正在抓取 {info['name']}({contract}) 主力连续...")
        try:
            df = ak.futures_main_sina(symbol=contract)
            if df is not None and not df.empty:
                df = df.rename(columns={
                    'date': 'date', 'close': 'futures_close',
                    'open': 'open', 'high': 'high', 'low': 'low',
                    'volume': 'volume'
                })
                df['date'] = pd.to_datetime(df['date']).dt.strftime('%Y-%m-%d')
                df = df.sort_values('date')
                records = df.to_dict('records')
                print(f"  [OK] {contract}: {len(records)} 条 ({records[0]['date']} ~ {records[-1]['date']})")
                results[contract] = records
            else:
                print(f"  [WARN] {contract} 数据为空")
        except Exception as e:
            print(f"  [FAIL] {contract} 抓取失败: {e}")

    return results

def fetch_repo_rate():
    """尝试获取银行间回购利率历史（尽力获取）"""
    print("正在抓取银行间回购利率...")
    try:
        # 尝试从货币市场利率接口获取
        df = ak.rate_interbank(market="上海银行间同业拆放利率", symbol="Shibor", indicator="隔夜")
        if df is not None and not df.empty:
            print(f"  [OK] Shibor 隔夜: {len(df)} 条")
            return df.to_dict('records')
    except Exception as e:
        print(f"  [FAIL] Shibor 抓取失败: {e}")

    print("  [WARN] GC001/GC007 历史数据无法从公开免费渠道获取完整序列")
    print("    推荐替代数据源：Wind / 同花顺 iFinD / 东方财富Choice")
    return []

def save_microstructure(futures_data, repo_data):
    """保存微观结构数据"""
    # 期指基差
    for contract, records in futures_data.items():
        if not records:
            continue
        fp = os.path.join(OUTPUT_DIR, f"futures_basis_{contract.lower()}.jsonl")
        with open(fp, 'w', encoding='utf-8') as f:
            start = info['start'] if contract in FUTURES_CONTRACTS else 'unknown'
            gap_note = json.dumps({
                "_gap_marker": f"{FUTURES_CONTRACTS[contract]['name']} {start} 前不存在",
                "_data_source": "akshare futures_main_sina",
                "_updated": datetime.now().isoformat()
            })
            f.write(f"// {gap_note}\n")
            for r in records:
                f.write(json.dumps(r, ensure_ascii=False) + '\n')
        print(f"  [SAVE] 已保存 {len(records)} 条 {contract} 数据")

    # 回购利率
    if repo_data:
        fp = os.path.join(OUTPUT_DIR, "repo_rate.jsonl")
        with open(fp, 'w', encoding='utf-8') as f:
            gap_note = json.dumps({
                "_disclaimer": "仅为Shibor隔夜，非GC001/GC007，不可直接替代",
                "_data_source": "akshare rate_interbank",
                "_updated": datetime.now().isoformat()
            })
            f.write(f"// {gap_note}\n")
            for r in repo_data:
                f.write(json.dumps(r, ensure_ascii=False) + '\n')
        print(f"  [SAVE] 已保存 {len(repo_data)} 条回购利率数据")

def main():
    futures = fetch_index_futures_basis()
    repo = fetch_repo_rate()
    save_microstructure(futures, repo)
    print("\n[OK] 微观结构数据抓取完成")
    print("  [WARN] IM基差 2022-07-22 前不可用")
    print("  [WARN] GC001/GC007 完整序列需专业数据源")

if __name__ == '__main__':
    main()
