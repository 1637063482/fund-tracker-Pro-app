"""
Phase 1.1 — 指数日K/周K/月K 历史数据
数据源：akshare stock_zh_index_daily
覆盖指数：上证(sh000001)、创业板(sz399006)、科创50(sh000688)
         深证成指(sz399001)、沪深300(sh000300)、上证50(sh000016)
输出格式：JSON Lines, 按指数分别输出 日K/周K/月K

数据缺口标注：
- 科创50 2020-07-22 前不存在 → 文件包含 gap_marker 注释
"""
import os, sys, json, argparse
from datetime import datetime, timedelta
sys.path.insert(0, os.path.dirname(__file__))

# Windows GBK 控制台兼容
_USE_ASCII = sys.stdout.encoding and sys.stdout.encoding.upper() in ('GBK', 'CP936', 'GB2312')

def _print(msg):
    """安全打印（兼容 Windows GBK 控制台）"""
    try:
        print(msg)
    except UnicodeEncodeError:
        safe = msg.replace('[OK]', '[OK]').replace('[FAIL]', '[FAIL]').replace('[X]', '[X]')
        print(safe)

try:
    import akshare as ak
    import pandas as pd
except ImportError:
    _print(json.dumps({"error": "请先安装 akshare: pip install akshare pandas"}))
    sys.exit(1)

OUTPUT_DIR = os.path.join(os.path.dirname(__file__), '..', 'output')
os.makedirs(OUTPUT_DIR, exist_ok=True)

# 指数代码映射
INDEX_MAP = {
    'sh000001': {'name': '上证指数', 'start': '1990-12-19'},
    'sz399006': {'name': '创业板指', 'start': '2010-06-01'},
    'sh000688': {'name': '科创50',   'start': '2020-07-22'},  # 2020-07-22 发布
    'sz399001': {'name': '深证成指', 'start': '1991-04-03'},
    'sh000300': {'name': '沪深300',  'start': '2005-04-08'},
    'sh000016': {'name': '上证50',   'start': '2004-01-02'},
    'sz399905': {'name': '中证500',  'start': '2007-01-15'},
}

def aggregate_to_weekly(df):
    """将日K聚合成周K（取最后交易日为周K日期）"""
    df = df.copy()
    df['date'] = pd.to_datetime(df['date'])
    df = df.set_index('date')
    weekly = df.resample('W-FRI').agg({
        'open': 'first', 'close': 'last',
        'high': 'max', 'low': 'min',
        'volume': 'sum'
    }).dropna()
    weekly = weekly.reset_index()
    weekly['date'] = weekly['date'].dt.strftime('%Y-%m-%d')
    return weekly

def aggregate_to_monthly(df):
    """将日K聚合成月K"""
    df = df.copy()
    df['date'] = pd.to_datetime(df['date'])
    df = df.set_index('date')
    monthly = df.resample('M').agg({
        'open': 'first', 'close': 'last',
        'high': 'max', 'low': 'min',
        'volume': 'sum'
    }).dropna()
    monthly = monthly.reset_index()
    monthly['date'] = monthly['date'].dt.strftime('%Y-%m-%d')
    return monthly

def fetch_index_kline(code, name, start_date='2015-01-01'):
    """获取一只指数的历史日K线"""
    print(f"[{name}] 正在抓取 {code} 日K线...")
    try:
        df = ak.stock_zh_index_daily(symbol=code)
        if df is None or df.empty:
            print(f"  [WARN] {code} 返回空数据")
            return None

        # 列名标准化
        df = df.rename(columns={
            'date': 'date', 'open': 'open', 'close': 'close',
            'high': 'high', 'low': 'low', 'volume': 'volume'
        })
        df['date'] = pd.to_datetime(df['date']).dt.strftime('%Y-%m-%d')
        df = df[df['date'] >= start_date].sort_values('date')

        records = df.to_dict('records')
        print(f"  [OK] {code}: {len(records)} 根日K线 ({records[0]['date']} ~ {records[-1]['date']})")
        return df
    except Exception as e:
        print(f"  [FAIL] {code} 抓取失败: {e}")
        return None

def save_records(code, period, records, gaps=None):
    """保存记录为 JSON Lines 格式"""
    filename = f"{code.replace('sh', '').replace('sz', '')}_{period}.jsonl"
    filepath = os.path.join(OUTPUT_DIR, filename)

    with open(filepath, 'w', encoding='utf-8') as f:
        # 数据缺口标注（首行注释）
        if gaps:
            gap_note = json.dumps({"_gap_marker": gaps, "_data_source": "akshare stock_zh_index_daily", "_updated": datetime.now().isoformat()})
            f.write(f"// {gap_note}\n")
        for r in records:
            f.write(json.dumps(r, ensure_ascii=False) + '\n')

    print(f"  [SAVE] 已保存 {len(records)} 条到 {filename}")

def main():
    parser = argparse.ArgumentParser(description='抓取指数历史K线数据')
    parser.add_argument('--codes', nargs='*', default=list(INDEX_MAP.keys()),
                       help='指数代码列表，默认全部')
    parser.add_argument('--start', default='2015-01-01', help='起始日期')
    parser.add_argument('--periods', nargs='*', default=['day', 'week', 'month'],
                       help='K线周期: day week month')
    args = parser.parse_args()

    for code in args.codes:
        if code not in INDEX_MAP:
            print(f"[WARN] 未知指数: {code}，跳过")
            continue

        info = INDEX_MAP[code]
        df = fetch_index_kline(code, info['name'], args.start)
        if df is None:
            continue

        records = df.to_dict('records')

        # 数据缺口标注
        gaps = []
        actual_start = records[0]['date']
        if actual_start > args.start:
            gaps.append(f"数据从 {actual_start} 起可用（请求从 {args.start} 起）")
        if code == 'sh000688' and actual_start < '2020-07-22':
            gaps.append("科创50 2020-07-22 前为指数回溯数据，非实时发布")

        if 'day' in args.periods:
            save_records(code, 'day', records, gaps)

        if 'week' in args.periods and len(records) >= 5:
            wk = aggregate_to_weekly(df)
            save_records(code, 'week', wk.to_dict('records'), gaps)

        if 'month' in args.periods and len(records) >= 20:
            mo = aggregate_to_monthly(df)
            save_records(code, 'month', mo.to_dict('records'), gaps)

    print("\n[OK] 指数K线数据抓取完成")

if __name__ == '__main__':
    main()
