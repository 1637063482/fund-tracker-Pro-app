# 独立算法副本

来源为本次工作区，不导入原应用、不访问网络、不读数据库。`manifest.json`记录复制/导入改写边界；公式与原算法一致，**不是已经修正的金融算法库**。

运行：

```powershell
rtk proxy node dot-migration-export/algorithms/js/examples.test.mjs
# cd dot-migration-export/algorithms/python 后：
rtk proxy python -m unittest discover -s scripts/backtest/regime_research -p "test_*.py"
```

`ledger-math.js`的XIRR括区/多根问题、`fifo.js`的7日便利函数空档问题、单位净值分红口径和复盘字段回撤命名均保留，使用前读04与15。`ohlc-math.js` ATR为EMA平滑。Python模块只含研究基础层，未包含网络采集器或投资实盘引擎。示例全部为人工构造。
