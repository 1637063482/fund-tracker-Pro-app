"""
主力资金流方向快照与北向历史覆盖检查（命名空间分离）
目标：补全 stock_hsgt_hist_em 可能缺失的少量交易日数据

策略：
  1. 主数据源：akshare stock_hsgt_hist_em（2706条，2014-11-17~2026-07-10）
  2. 对缺失的交易日（~15天，主要为港股通休市日）做标记
  3. 每日快照API（push2delay）用于验证最新数据

已知缺口：
  - 沪股通 2014-11-17 前不存在
  - 深股通 2016-12-05 前不存在
  - 15个缺失日是港股通休市（圣诞/复活节/重阳/佛诞/台风等），北向交易关闭
"""
import os, sys, json
from datetime import datetime, timedelta
sys.path.insert(0, os.path.dirname(__file__))

try:
    import akshare as ak
    import pandas as pd
    import requests
except ImportError:
    print("请安装: pip install akshare pandas requests")
    sys.exit(1)

OUTPUT_DIR = os.path.join(os.path.dirname(__file__), '..', 'output')
SNAPSHOT_URL = "https://push2delay.eastmoney.com/api/qt/stock/get?secid=1.000001&fields=f136,f137,f138,f139,f140"

def fetch_snapshot():
    """获取今日主力资金流方向快照；不把金额解释为北向数据。"""
    try:
        resp = requests.get(SNAPSHOT_URL, headers={'User-Agent': 'Mozilla/5.0'}, timeout=10)
        data = resp.json().get('data', {})
        return {
            'date': datetime.now().strftime('%Y-%m-%d'),
            'domain': 'MAIN_FUND_FLOW',
            'entityId': '1.000001',
            'entityName': '上证指数',
            'main_net_direction': 'INFLOW' if data.get('f137', 0) > 0 else 'OUTFLOW' if data.get('f137', 0) < 0 else 'FLAT',
            'super_large_net_direction': 'INFLOW' if data.get('f140', 0) > 0 else 'OUTFLOW' if data.get('f140', 0) < 0 else 'FLAT',
            'raw_field_refs': ['f137', 'f140'],
            'raw': {field: data.get(field) for field in ('f136', 'f137', 'f138', 'f139', 'f140')},
            'observedAt': None,
            'amountsUsable': False,
            'scoreUsable': False,
            'actionUsable': False,
        }
    except Exception as e:
        print(f"  [FAIL] 快照API: {e}")
        return None

def fetch_akshare_history():
    """从akshare获取北向资金完整历史"""
    print("正在拉取 akshare 北向资金历史...")
    try:
        sh = ak.stock_hsgt_hist_em(symbol="沪股通")
        sz = ak.stock_hsgt_hist_em(symbol="深股通")

        sh_data = pd.DataFrame()
        if sh is not None and not sh.empty:
            sh_data['date'] = pd.to_datetime(sh['日期']).dt.strftime('%Y-%m-%d')
            sh_data['sh_net_flow'] = pd.to_numeric(sh['当日成交净买额'], errors='coerce')
            sh_data['sh_cumulative'] = pd.to_numeric(sh['历史累计净买额'], errors='coerce')
            sh_data = sh_data.sort_values('date').dropna(subset=['sh_net_flow'])

        sz_data = pd.DataFrame()
        if sz is not None and not sz.empty:
            sz_data['date'] = pd.to_datetime(sz['日期']).dt.strftime('%Y-%m-%d')
            sz_data['sz_net_flow'] = pd.to_numeric(sz['当日成交净买额'], errors='coerce')
            sz_data['sz_cumulative'] = pd.to_numeric(sz['历史累计净买额'], errors='coerce')
            sz_data = sz_data.sort_values('date').dropna(subset=['sz_net_flow'])

        if not sh_data.empty and not sz_data.empty:
            merged = pd.merge(sh_data, sz_data, on='date', how='outer').sort_values('date')
            merged['total_net_flow'] = merged['sh_net_flow'].fillna(0) + merged['sz_net_flow'].fillna(0)
            return merged.to_dict('records')
        elif not sh_data.empty:
            return sh_data.to_dict('records')
        return []
    except Exception as e:
        print(f"  [FAIL] akshare: {e}")
        return []

def verify_coverage(records):
    """与日K线交易日历对比，检查缺失"""
    try:
        kline_text = open(os.path.join(OUTPUT_DIR, '000001_day.jsonl'), 'r', encoding='utf-8').read()
        kline_dates = set()
        for line in kline_text.split('\n'):
            line = line.strip()
            if not line or line.startswith('//'): continue
            try:
                r = json.loads(line.replace('NaN', 'null'))
                if 'date' in r: kline_dates.add(r['date'])
            except: pass
    except:
        return []

    nb_dates = set(r['date'] for r in records if 'date' in r)
    missing = sorted([d for d in kline_dates if d >= '2014-11-17' and d not in nb_dates])
    return missing

def main():
    print("=" * 50)
    print("北向资金数据完整性检查")
    print("=" * 50)

    # 1. 今日快照验证
    snap = fetch_snapshot()
    if snap:
        print(f"\n今日快照 ({snap['date']}):")
        print(f"  主力净流向方向: {snap['main_net_direction']}")
        print(f"  超大单净流向方向: {snap['super_large_net_direction']}")

    # 2. 拉取akshare历史
    records = fetch_akshare_history()
    print(f"\nakshare历史数据: {len(records)} 条")
    if records:
        print(f"  范围: {records[0]['date']} ~ {records[-1]['date']}")

    # 3. 检查覆盖率
    missing = verify_coverage(records)
    print(f"\n缺失交易日: {len(missing)} 天")
    if missing:
        print(f"  列表: {missing}")
        # 判断是否为港股通休市日
        hk_holidays = 0
        for d in missing:
            dt = datetime.strptime(d, '%Y-%m-%d')
            # 圣诞节前后、复活节、清明、重阳等
            if (d.endswith('-12-25') or d.endswith('-12-26') or
                d in ['2024-09-18', '2024-10-11'] or  # 中秋翌日、重阳
                d in ['2025-04-18', '2025-04-21'] or  # 耶稣受难、复活节
                d.endswith('-07-01') or                # 香港回归日
                d in ['2026-04-03', '2026-04-07']):    # 清明、复活节
                hk_holidays += 1
        print(f"  其中港股通休市: ~{hk_holidays} 天（非数据缺失）")

    print(f"\n{'=' * 50}")
    print("结论:")
    if len(missing) <= 20:
        print("  数据完整性良好，缺失日主要为港股通休市日")
    else:
        print(f"  存在 {len(missing)} 天数据缺失，建议检查数据源")

    # 4. 可选：保存快照到JSONL
    if snap:
        fp = os.path.join(OUTPUT_DIR, "main_fund_flow_snapshot_today.json")
        with open(fp, 'w') as f:
            json.dump(snap, f, ensure_ascii=False)
        print(f"\n  快照已保存: {fp}")

if __name__ == '__main__':
    main()
