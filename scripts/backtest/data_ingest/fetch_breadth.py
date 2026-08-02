"""
Phase 1.3 — 全市场涨跌家数、两市成交额历史
数据源：akshare stock_zh_a_spot_em（实时行情，不提供历史归档）
       补充：东方财富历史每日概况页面（需要自行获取，akshare 不提供归档）
       兜底：用指数K线的成交量近似估算

注意：涨跌家数详细的每日历史数据难以从公开API获取完整覆盖。
     当前脚本提供一个基于akshare的尽力获取方案，数据缺口需在报告中标注。
     推荐替代数据源：Wind / 同花顺 iFinD（付费终端）
"""
import os, sys, json
from datetime import datetime, timedelta
sys.path.insert(0, os.path.dirname(__file__))

try:
    import akshare as ak
    import pandas as pd
except ImportError:
    print(json.dumps({"error": "请先安装 akshare: pip install akshare pandas"}))
    sys.exit(1)

OUTPUT_DIR = os.path.join(os.path.dirname(__file__), '..', 'output')

def fetch_daily_breadth():
    """
    获取每日涨跌家数。
    akshare 不直接提供历史涨跌家数，此处通过以下方式获取：
    1. stock_zh_a_spot_em 获取当日实时数据
    2. 历史数据需要其他渠道
    3. 从指数K线的成交额/成交量估算市场整体活跃度

    此函数是一个起始框架，实际使用时需补充历史数据源。
    """
    print("正在抓取全市场涨跌家数...")

    # 当日实时概况（仅当日可用）
    try:
        df = ak.stock_zh_a_spot_em()
        if df is not None and not df.empty:
            up_count = len(df[df['涨跌幅'] > 0])
            down_count = len(df[df['涨跌幅'] < 0])
            total_turnover = df['成交额'].sum() / 1e8  # 转换为亿元
            print(f"  今日概况: 上涨{up_count} 下跌{down_count} 成交额{total_turnover:.0f}亿")
            return {
                'up_count': up_count,
                'down_count': down_count,
                'total_turnover': total_turnover,
                'date': datetime.now().strftime('%Y-%m-%d')
            }
    except Exception as e:
        print(f"  [FAIL] 实时概况抓取失败: {e}")

    return None

def estimate_market_turnover_from_index():
    """
    用主要指数K线估算市场成交额历史序列。
    这是用于历史回测的近似方法，精确数据需要专业数据源。
    """
    print("  从指数K线估算历史成交额...")
    try:
        sh = ak.stock_zh_index_daily(symbol="sh000001")
        if sh is not None and not sh.empty:
            sh = sh.rename(columns={'date': 'date', 'volume': 'volume', 'close': 'close'})
            sh['date'] = pd.to_datetime(sh['date']).dt.strftime('%Y-%m-%d')
            sh = sh[sh['date'] >= '2015-01-01'].sort_values('date')

            # 估算成交额（亿元）：成交量 * 均价 * 指数乘数
            sh['estimated_turnover_yi'] = sh.apply(
                lambda r: round((r['volume'] * (r['open'] + r['close']) / 2) / 1e8, 2)
                if r['volume'] > 0 else 0, axis=1
            )

            records = sh[['date', 'close', 'estimated_turnover_yi']].to_dict('records')
            print(f"  [OK] 估算 {len(records)} 日成交额 ({records[0]['date']} ~ {records[-1]['date']})")
            return records
    except Exception as e:
        print(f"  [FAIL] 估算失败: {e}")
    return []

def save_breadth(records, turnover_records):
    """保存涨跌家数和成交额"""
    # 成交额序列
    if turnover_records:
        filename = "breadth_daily_turnover.jsonl"
        filepath = os.path.join(OUTPUT_DIR, filename)
        with open(filepath, 'w', encoding='utf-8') as f:
            gap_note = json.dumps({
                "_disclaimer": "成交额为基于指数成交量的估算值，精确数据需专业数据源",
                "_method": "上证指数K线成交量 * 均价 / 1e8",
                "_updated": datetime.now().isoformat()
            })
            f.write(f"// {gap_note}\n")
            for r in turnover_records:
                f.write(json.dumps(r, ensure_ascii=False) + '\n')
        print(f"  [SAVE] 已保存 {len(turnover_records)} 条到 {filename}")

    # 当日涨跌家数
    if records:
        filename = "breadth_daily.jsonl"
        filepath = os.path.join(OUTPUT_DIR, filename)
        with open(filepath, 'a', encoding='utf-8') as f:
            f.write(json.dumps(records, ensure_ascii=False) + '\n')
        print(f"  [SAVE] 已追加今日涨跌家数到 {filename}")

def main():
    breadth = fetch_daily_breadth()
    turnover = estimate_market_turnover_from_index()
    save_breadth(breadth, turnover)
    print("\n[OK] 市场宽度数据抓取完成")
    print("  [WARN] 注意：涨跌家数的完整历史序列需要专业数据源补充")

if __name__ == '__main__':
    main()
