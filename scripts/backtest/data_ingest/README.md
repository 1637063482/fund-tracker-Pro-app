# Phase 1 — A股历史数据接入层
# 北极星计划：用 Python/akshare 抓取2015年至今的原始历史数据
# 与生产环境(handlers.js)物理隔离，避免影响实时工具调用
# 输出格式：JSON Lines（每行一个交易日数据），消费方是 shadow-backtest.js
#
# 使用方式：
#   1. pip install akshare pandas
#   2. python run_all.py
#   3. 输出在 scripts/backtest/output/ 目录下
#
# 注意：所有数据抓取需要网络连接，部分早期数据可能不可用
#       （详见北极星计划第4节"已知不可弥补的数据缺口"）
