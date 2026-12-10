# Batch 2：确定性计算与行情完整性

## 目标

在 Batch 1 已禁用不可靠输出的前提下，修复可由现有数据确定实现的算法与时间语义。只有通过独立纯函数测试和 handler 集成测试的指标才能恢复对 LLM 可见；日线 OHLCV 不足以恢复真实 POC/VA。

## 依赖

- 必须先完成 Batch 1。
- 基金风险指标恢复前，必须先完成 Task 2.3 的最小基准选择合同。
- VR 历史快照不在本 Batch 恢复，转入 Batch 4 做存储合同决策。

## Task 2.1：建立日期对齐与收益率公共函数

**Files**

- Create: `src/utils/ai/metrics/series.js`
- Create: `src/test/aiSeriesMetrics.test.js`

**TDD**

1. 先覆盖乱序、缺日、重复日期、非数值、零或负价格、时区边界和不重叠区间。
2. 实现按交易日期规范化、内连接和 NAV/价格水平转收益率。
3. 明确最小样本量；不足时返回结构化 `MISSING`，不得静默补零或按数组下标对齐。
4. 运行 `rtk npx vitest run src/test/aiSeriesMetrics.test.js --no-file-parallelism --maxWorkers=1`。

**Commit:** `fix(ai): add date-aligned return series primitives`

## Task 2.2：修复相关性与 Sharpe

**Files**

- Modify: `src/utils/ai/tools/handlers.js`
- Create: `src/test/fundCorrelation.test.js`
- Create: `src/test/sharpeMetric.test.js`

**TDD**

1. 相关性必须使用同日收益率，不使用 NAV 水平或数组位置。
2. 相同序列、反向序列、错日期和短样本分别覆盖预期值与降级状态。
3. Sharpe 明确使用频率、年化因子、无风险利率单位和样本标准差口径。
4. 只有达到样本门槛才恢复相关矩阵和 Sharpe 输出。

**Commit:** `fix(ai): calculate correlation and sharpe from aligned returns`

## Task 2.3：建立最小基金基准选择合同

**Files**

- Create: `src/utils/ai/benchmark-contract.js`
- Modify: `src/utils/ai/tools-definitions.js`
- Modify: `src/utils/ai/tools/handlers.js`
- Create: `src/test/fundBenchmarkContract.test.js`

**TDD**

1. 工具允许显式传入基准代码、市场、币种和价格类型。
2. 未显式提供且无可信基金元数据时返回 `MISSING_BENCHMARK`。
3. QDII、商品、债券和混合基金不得默认套用 A 股宽基。
4. 该最小合同先于风险指标恢复；高级自动匹配属于独立数据源 RFC。

**Commit:** `fix(ai): require explicit compatible fund benchmarks`

## Task 2.4：修复风险指标

**Files**

- Modify: `src/utils/ai/tools/handlers.js`
- Create: `src/test/fundRiskMetrics.test.js`

**TDD**

1. 覆盖代理响应解包和空响应。
2. 基金与基准必须按日期连接后再计算 beta、alpha、下行风险和跟踪误差。
3. 最大回撤从历史峰值到谷值计算；恢复日必须在净值重新达到此前峰值时确定。
4. 无恢复、同日峰谷、重复日期和样本不足均有明确结果。
5. 不兼容或缺失基准时返回 `MISSING`，不得给出伪精确数值。

**Commit:** `fix(ai): repair benchmarked fund risk metrics`

## Task 2.5：修复 MACD 与布林窗口

**Files**

- Create: `src/utils/ai/metrics/technical.js`
- Modify: `src/utils/ai/tools/handlers.js`
- Create: `src/test/technicalIndicators.test.js`

**TDD**

1. 用固定向量覆盖 EMA 种子、DIF、DEA、MACD 柱和暖机期。
2. 布林带严格使用声明窗口，不把不足窗口数据伪装为完整指标。
3. 恢复 MACD 前同时更新 `asOf`、样本数和暖机状态。
4. POC/VA 继续禁用；如果保留日线成交量按收盘价直方图，必须使用不同名称并明确其近似语义。

**Commit:** `fix(ai): correct macd and rolling indicator windows`

## Task 2.6：修复行情状态与宏观完整性传播

**Files**

- Modify: `src/utils/ai/market-snapshot.js`
- Modify: `src/utils/ai/market-data.js`
- Modify: `src/utils/ai/tools/handlers.js`
- Create: `src/test/marketSnapshotStatus.test.js`

**TDD**

1. 区分交易时间、数据观测时间、抓取时间和请求完成时间。
2. 子源失败必须传播到总状态，不能仅因部分字段存在就标为 READY。
3. 宏观字段逐项记录单位、频率、来源和缺失状态；不把抓取时间称为来源发布时间。
4. 旧快照未具备生命周期合同前，VR 保持禁用或 `MISSING_HISTORY_CONTRACT`。

**Commit:** `fix(ai): propagate market freshness and completeness states`

## Batch exit gate

- 所有恢复指标均有固定向量测试、边界测试和 handler 集成测试。
- 相关性、Sharpe、风险指标、MACD 的 Prompt 能力描述与运行状态一致。
- POC/VA、伪信用利差和无合同 VR 仍不可供交易或仓位建议引用。
