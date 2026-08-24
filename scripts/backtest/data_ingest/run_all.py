"""
Phase 1 数据管道总调度器
依次执行所有数据抓取脚本，生成全量历史数据集

输出目录：scripts/backtest/output/
输出格式：JSON Lines（每行一个交易日数据）

执行方式：
  python scripts/backtest/data_ingest/run_all.py

依赖：
  pip install akshare pandas

注意：
  - 数据缺口已在各脚本中标注
  - 期指基差(IM)和GC001/GC007存在已知不可弥补缺口
  - 首次运行需要较长时间（多个HTTP请求）
"""
import os
import sys
import time
import subprocess
from datetime import datetime

SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
OUTPUT_DIR = os.path.join(SCRIPTS_DIR, '..', 'output')

SCRIPTS = [
    ('fetch_kline.py',         '指数K线数据'),
    ('fetch_valuation.py',     '指数估值数据'),
    ('fetch_breadth.py',       '市场宽度数据'),
    ('fetch_macro.py',         '跨资产数据'),
    ('fetch_bond.py',          '债券市场数据'),
    # 北向历史脚本仅保留为只读兼容工具；主力资金流方向须单独采集，不能进入默认北向管道。
    ('fetch_microstructure.py','微观结构数据'),
]

def print_header(text):
    width = 60
    print(f"\n{'=' * width}")
    print(f"  {text}")
    print(f"{'=' * width}")

def run_all():
    print_header("Phase 1 — A股历史数据接入层")
    print(f"开始时间: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    print(f"输出目录: {OUTPUT_DIR}")
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    total_start = time.time()
    results = []

    for script, desc in SCRIPTS:
        script_path = os.path.join(SCRIPTS_DIR, script)
        if not os.path.exists(script_path):
            print(f"\n[WARN]  脚本不存在: {script_path}，跳过")
            continue

        print_header(f"{desc} ({script})")
        start = time.time()

        try:
            result = subprocess.run(
                [sys.executable, script_path],
                capture_output=True, text=True, timeout=600
            )
            elapsed = time.time() - start

            # 打印输出
            if result.stdout.strip():
                for line in result.stdout.strip().split('\n'):
                    print(f"  {line}")

            if result.returncode == 0:
                status = '[OK] 完成'
            else:
                status = '[FAIL] 失败'
                if result.stderr.strip():
                    print(f"  错误: {result.stderr.strip()[:500]}")

            results.append({'script': script, 'status': status, 'elapsed': elapsed})
            print(f"  耗时: {elapsed:.1f}s | {status}")

        except subprocess.TimeoutExpired:
            elapsed = time.time() - start
            print(f"  超时(>{600}s)")
            results.append({'script': script, 'status': '[WARN] 超时', 'elapsed': elapsed})
        except Exception as e:
            elapsed = time.time() - start
            print(f"  异常: {e}")
            results.append({'script': script, 'status': '[FAIL] 异常', 'elapsed': elapsed})

    # 汇总
    total_elapsed = time.time() - total_start
    print_header("数据抓取汇总")
    W = 60
    success = 0
    for r in results:
        marker = '[OK]' if r['status'] == '[OK] 完成' else '[FAIL]'
        print(f"  {marker} {r['script']:30s} {r['status']:10s} {r['elapsed']:.1f}s")
        if r['status'] == '[OK] 完成':
            success += 1

    print(f"\n总计: {success}/{len(results)} 成功 | 总耗时: {total_elapsed:.1f}s")

    # 列出输出文件
    print_header("输出文件")
    if os.path.exists(OUTPUT_DIR):
        files = sorted(os.listdir(OUTPUT_DIR))
        for f in files:
            fpath = os.path.join(OUTPUT_DIR, f)
            size = os.path.getsize(fpath)
            print(f"  [FILE] {f:40s} {size:>8,} bytes")

    print(f"\n{'=' * W}")
    print("  数据抓取完成。请查看输出目录检查数据完整性。")
    print("  已知数据缺口详见北极星计划第4节。")
    print(f"{'=' * W}")

if __name__ == '__main__':
    run_all()
