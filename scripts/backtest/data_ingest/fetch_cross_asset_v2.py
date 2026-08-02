#!/usr/bin/env python3
"""
Phase B2/B3: Cross-asset history fetch v2 — CU/SC/AU/credit/onshore FX.
Research-only; does not modify production.
"""
import hashlib, json, os, sys, time
from datetime import datetime, timezone
try:
    import akshare as ak
    import pandas as pd
except ImportError:
    print(json.dumps({"error": "pip install akshare pandas"}))
    sys.exit(1)

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..",".."))
OUTPUT_DIR = os.path.join(ROOT,"scripts","backtest","output")
RAW_DIR = os.path.join(OUTPUT_DIR,"raw")
NORM_DIR = os.path.join(OUTPUT_DIR,"processed")
os.makedirs(RAW_DIR, exist_ok=True)
os.makedirs(NORM_DIR, exist_ok=True)

FETCHED_AT = datetime.now(timezone.utc).isoformat()

def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1<<20), b''):
            h.update(chunk)
    return h.hexdigest()

def save_jsonl(path, records, metadata=None, field_map=None):
    """Save records as JSONL with optional metadata header and field renaming."""
    lines = []
    if metadata:
        # Clean metadata of NaN
        md_clean = {}
        for k, v in metadata.items():
            if isinstance(v, float) and (v != v or v == float('inf') or v == float('-inf')):
                md_clean[k] = None
            else:
                md_clean[k] = v
        lines.append("// " + json.dumps(md_clean, ensure_ascii=False, allow_nan=False))
    for r in records:
        if field_map:
            r2 = {}
            for k, v in r.items():
                nk = field_map.get(k, k)
                r2[nk] = v
            r = r2
        # Clean NaN values for JSON compatibility
        r_clean = {}
        for k, v in r.items():
            if isinstance(v, float) and (v != v):
                r_clean[k] = None
            elif isinstance(v, float) and (v == float('inf') or v == float('-inf')):
                r_clean[k] = None
            else:
                r_clean[k] = v
        lines.append(json.dumps(r_clean, ensure_ascii=False, allow_nan=False))
    with open(path, 'w', encoding='utf-8') as f:
        f.write("\n".join(lines) + "\n")

def fetch_futures(symbol, name):
    """Fetch futures daily data via akshare, return (raw_records, norm_records, error)."""
    sym_map = {'CU0': 'CU0', 'SC0': 'SC0', 'AU0': 'AU0'}
    try:
        df = ak.futures_zh_daily_sina(symbol=sym_map.get(symbol, symbol))
    except Exception as e:
        return None, None, str(e)
    if df is None or df.empty:
        return None, None, f"No data for {symbol}"
    df = df.copy()
    df['date'] = pd.to_datetime(df['date']).dt.strftime('%Y-%m-%d')
    df = df.sort_values('date').reset_index(drop=True)
    # Raw: keep all original columns plus metadata
    field_map_en = {
        'open': 'open', 'high': 'high', 'low': 'low', 'close': 'close',
        'volume': 'volume', 'hold': 'open_interest', 'settle': 'settle',
        'date': 'date'
    }
    try:
        raw_records = df.rename(columns=lambda c: field_map_en.get(c, c)).to_dict('records')
    except:
        raw_records = df.to_dict('records')
    # Add metadata to each raw record
    for r in raw_records:
        r['_source'] = f"akshare futures_zh_daily_sina({symbol})"
        r['_fetchedAt'] = FETCHED_AT
    # Normalized: basic derived features
    norm_records = []
    closes = df['close'].tolist() if 'close' in df.columns else []
    for i, r in enumerate(raw_records):
        nr = {
            'date': r['date'],
            'close': r.get('close'),
            'volume': r.get('volume'),
            'open_interest': r.get('open_interest'),
            'asset': name,
            'symbol': symbol,
            '_source': f"akshare futures_zh_daily_sina({symbol})",
            '_fetchedAt': FETCHED_AT,
        }
        # Returns
        close = r.get('close')
        for w, wname in [(1,'1d'),(2,'2d'),(5,'5d'),(20,'20d')]:
            if i >= w and close is not None and isinstance(closes[i-w], (int,float)):
                nr[f'ret_{wname}'] = close / closes[i-w] - 1
            else:
                nr[f'ret_{wname}'] = None
        # Rolling z-score (20d)
        if i >= 20 and close is not None:
            window = [c for c in closes[i-19:i+1] if isinstance(c, (int,float))]
            if len(window) >= 10:
                mu = sum(window)/len(window)
                var = sum((x-mu)**2 for x in window)/len(window)
                std = var**0.5
                nr['zscore_20d'] = (close - mu) / std if std > 0 else 0.0
            else:
                nr['zscore_20d'] = None
        else:
            nr['zscore_20d'] = None
        # Volatility (20d)
        if i >= 20:
            rets = []
            for j in range(max(0,i-19), i+1):
                if j > 0 and isinstance(closes[j], (int,float)) and isinstance(closes[j-1], (int,float)):
                    rets.append(closes[j]/closes[j-1]-1)
            if len(rets) >= 5:
                mu_r = sum(rets)/len(rets)
                var_r = sum((x-mu_r)**2 for x in rets)/len(rets)
                nr['volatility_20d'] = (var_r**0.5)**0.5  # approximate daily vol
            else:
                nr['volatility_20d'] = None
        else:
            nr['volatility_20d'] = None
        norm_records.append(nr)
    return raw_records, norm_records, None

def fetch_credit_spread():
    """Fetch bond_china_yield and derive credit spread (AAA - govt 10Y)."""
    try:
        df = ak.bond_china_yield()
    except Exception as e:
        return None, str(e)
    if df is None or df.empty:
        return None, "Empty bond_china_yield"
    df = df.copy()
    # Map known Chinese column positions to English names
    cols = list(df.columns)
    # Column 0: bond type/name (债券类型), Column 1: date
    # Columns 2+: yields for different maturities
    col_map = {}
    for i, c in enumerate(cols):
        if i == 0:
            col_map[c] = 'bondType'
        elif i == 1:
            col_map[c] = 'date'
        else:
            col_map[c] = f'maturity_{i-1}yr'
    df = df.rename(columns=col_map)
    df['date'] = pd.to_datetime(df['date']).dt.strftime('%Y-%m-%d')
    records = []
    for _, row in df.iterrows():
        rec = {'date': row['date'], 'bondType': row['bondType']}
        for c in df.columns:
            if c in ('date', 'bondType'):
                continue
            v = row.get(c)
            if v is not None and not (isinstance(v, float) and (v != v or v == float('inf') or v == float('-inf'))):
                # Convert to float if possible, but safe for JSON
                try:
                    rec[c] = float(v)
                except (ValueError, TypeError):
                    rec[c] = None
            else:
                rec[c] = None
        records.append(rec)
    return records, None

def main():
    t0 = time.time()
    manifest = {
        'version': 'v2_cross_asset_fetch',
        'generatedAt': FETCHED_AT,
        'researchOnly': True,
        'sources': {}
    }

    # 1. Futures: CU, SC, AU
    futures = [('CU0', '沪铜_CU'), ('SC0', '原油_SC'), ('AU0', '黄金_AU')]
    for symbol, name in futures:
        print(f"Fetching {name} ({symbol})...")
        raw, norm, err = fetch_futures(symbol, name)
        if err:
            print(f"  [FAIL] {name}: {err}")
            manifest['sources'][name] = {'status': 'FAILED', 'error': err}
            continue

        raw_path = os.path.join(RAW_DIR, f"futures_{symbol.lower()}_raw.jsonl")
        norm_path = os.path.join(NORM_DIR, f"futures_{symbol.lower()}_normalized.jsonl")

        meta = {
            '_source': f'akshare futures_zh_daily_sina({symbol})',
            '_fetchedAt': FETCHED_AT,
            '_symbol': symbol,
            '_name': name,
            '_rollMethod': 'main_contract_continuous',
            '_rollFlag': '0=same_contract',
            '_timezone': 'Asia/Shanghai',
            '_nightSession': 'SHFE夜盘21:00-01:00(T+1), daily bar可能包含T日夜盘',
            '_unit': 'yuan_per_ton(CU)/yuan_per_barrel(SC)/yuan_per_gram(AU)',
        }
        save_jsonl(raw_path, raw, metadata=meta)
        save_jsonl(norm_path, norm, metadata=meta)

        manifest['sources'][name] = {
            'status': 'FETCHED',
            'records': len(raw),
            'firstDate': raw[0]['date'] if raw else None,
            'lastDate': raw[-1]['date'] if raw else None,
            'rawPath': os.path.relpath(raw_path, ROOT),
            'normalizedPath': os.path.relpath(norm_path, ROOT),
            'rawChecksum': sha256_file(raw_path),
            'normChecksum': sha256_file(norm_path),
            'proxy': 'SHFE AU != AU9999' if symbol == 'AU0' else False,
        }
        print(f"  [OK] {len(raw)} rows ({raw[0]['date']}..{raw[-1]['date']})")

    # 2. Credit spread
    print(f"Fetching credit spread data...")
    credit_records, err = fetch_credit_spread()
    if err:
        print(f"  [FAIL] credit spread: {err}")
        manifest['sources']['credit_spread'] = {'status': 'FAILED', 'error': err}
    else:
        raw_path = os.path.join(RAW_DIR, "credit_spread_raw.jsonl")
        save_jsonl(raw_path, credit_records, metadata={
            '_source': 'akshare bond_china_yield()',
            '_fetchedAt': FETCHED_AT,
            '_note': 'Use AAA bond yield - govt bond yield 10Y as credit spread proxy',
            '_warning': 'NOT the same as bond_spread_10_2 (treasury term spread)',
        })
        manifest['sources']['credit_spread'] = {
            'status': 'FETCHED',
            'records': len(credit_records),
            'rawPath': os.path.relpath(raw_path, ROOT),
            'rawChecksum': sha256_file(raw_path),
        }
        print(f"  [OK] {len(credit_records)} rows")

    # 3. Onshore USD/CNY (BOC)
    print(f"Fetching onshore USD/CNY...")
    try:
        df = ak.currency_boc_sina(symbol='美元')
        if df is not None and not df.empty:
            cols = list(df.columns)
            df['date'] = pd.to_datetime(df.iloc[:, 0]).dt.strftime('%Y-%m-%d')
            records = []
            for _, row in df.iterrows():
                rec = {'date': row['date']}
                for i, c in enumerate(cols):
                    if i == 1:  # skip date-like column
                        continue
                    try:
                        rec[c] = float(row[c]) if row[c] is not None else None
                    except:
                        rec[c] = None
                records.append(rec)

            raw_path = os.path.join(RAW_DIR, "fx_usd_cny_onshore_raw.jsonl")
            save_jsonl(raw_path, records, metadata={
                '_source': 'akshare currency_boc_sina(美元)',
                '_fetchedAt': FETCHED_AT,
                '_note': '中国银行外汇牌价，央行中间价',
                '_warning': '数据仅2023+，不覆盖完整回测期',
            })
            manifest['sources']['usd_cny_onshore'] = {
                'status': 'FETCHED',
                'records': len(records),
                'firstDate': records[0]['date'] if records else None,
                'lastDate': records[-1]['date'] if records else None,
                'rawPath': os.path.relpath(raw_path, ROOT),
                'rawChecksum': sha256_file(raw_path),
                'note': 'Only covers 2023+; existing ECB Frankfurter serves as primary',
            }
            print(f"  [OK] {len(records)} rows")
        else:
            manifest['sources']['usd_cny_onshore'] = {'status': 'EMPTY'}
    except Exception as e:
        manifest['sources']['usd_cny_onshore'] = {'status': 'FAILED', 'error': str(e)}
        print(f"  [FAIL] onshore FX: {e}")

    # Save manifest
    man_path = os.path.join(NORM_DIR, "cross_asset_manifest_v2.json")
    with open(man_path, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)

    elapsed = time.time() - t0
    print(f"\nDone: {elapsed:.1f}s")
    print(f"Manifest: {man_path}")
    for name, info in manifest['sources'].items():
        if info.get('status') == 'FETCHED':
            print(f"  {name}: {info.get('records',0)} rows, {info.get('firstDate','?')}..{info.get('lastDate','?')}")
        else:
            print(f"  {name}: {info.get('status','?')}")

if __name__ == '__main__':
    main()
