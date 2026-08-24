# Part 2 — MAIN_FUND_FLOW 语义纠偏与归档迁移

状态：`COMPLETED_REVIEW_AUTOMATION_BLOCKED_EXTERNAL_ACCEPTANCE`  
依赖：Part 1 出口门完成  
阻塞后继：Part 3 市场回答验收、Part 6 Archive/VR、Part 7 发布  
对应决策：DEC-02、DEC-04、Q18、Q27、Q35–Q48

## 1. 阶段目标

从 LLM、Archive V1/V2、数据归档 UI 和回测脚本中清除 `f136–f140 = Northbound` 的错误语义，建立全新的 `MAIN_FUND_FLOW` 数据域，同时保留但严格隔离官方“互联互通成交活跃度”。

## 2. 不变量

1. `secid=1.000001` 只代表上证综合指数，不代表全市场或沪深股通。
2. 第一阶段仅使用：
   - `f137`：有符号主力净流向方向。
   - `f140`：有符号超大单净流向方向。
3. 原始单位、字段观察时点、算法阈值和修订规则闭合前，不向 LLM 展示未经验证的金额。
4. 运行键固定为 `mainFundFlow`、`MAIN_FUND_FLOW`、`archive-main-fund-flow`。
5. 旧 `northbound` 键和历史记录不得重命名后继续使用。
6. 第一阶段状态固定为 `DEGRADED_CONTEXT_ONLY`，只影响实际引用它的 claim。
7. `MAIN_FUND_FLOW` 是 Archive V2 非关键域；缺失不得让整份正式归档降级。
8. 每个有效交易日只保存一个收盘后正式快照；盘中值不写入同一历史序列。
9. 官方 `NORTHBOUND_DAILY_TURNOVER` 在用户侧称为“互联互通成交活跃度”，只表达成交总额/笔数。
10. 后续最小指数集合为上证综指、深证成指、创业板指、科创50；四条序列不能求和。

## 3. 允许修改路径

### 3.1 LLM 与证据

```text
src/utils/ai/main-fund-flow.js                 新增
src/test/mainFundFlowEvidence.test.js           新增
src/utils/ai/market-snapshot.js
src/utils/ai/orchestrator.js
src/utils/ai/northbound-evidence.js
src/utils/ai/prompts/system.js
src/test/marketSnapshotEvidence.test.js
src/test/marketSnapshotStatus.test.js
src/test/quantitativeSnapshot.test.js
src/test/pendingEvidenceDecisions.test.js
src/test/northboundDailyTurnover.test.js
src/test/systemPrompt.test.js
docs/ai/NORTHBOUND_FIELD_CONTRACT.md
```

### 3.2 Archive 与 UI

```text
CONTEXT.md
src/services/archiveDataFetcher.js
src/services/dataArchive.js
src/services/dataArchiveV2/domain.js
src/services/dataArchiveV2/quality.js
src/services/dataArchiveV2/legacyAdapter.js
src/services/archiveTrend.js
src/components/DataArchive/TodayCaptureWorkspace.jsx
src/components/DataArchive/ArchiveHistoryWorkspace.jsx
src/components/DataArchive/SourceValidationWorkspace.jsx
src/components/DataArchive/ArchiveTrendModal.jsx
src/components/DataArchive/MarketDataDetail.jsx
src/components/DataArchive/marketDetail.js
src/test/archiveDataFetcher.test.js
src/test/dataArchive.test.js
src/test/archiveTrend.test.js
src/test/ArchiveTrendModal.test.jsx
src/test/marketDataDetail.test.js
src/test/dataArchiveV2Domain.test.js
src/test/dataArchiveV2Quality.test.js
src/test/dataArchiveV2Certification.test.js
src/test/DataArchiveExperienceV2.test.jsx
```

本次 Part 2 复核额外纳入 `CONTEXT.md` 与 `src/test/DataArchiveExperienceV2.test.jsx`：前者用于记录已确认的领域词汇边界，后者用于证明归档 UI 不再把已退役的北向资金作为当前入口；两者均属于该出口门的公共边界证据。

### 3.3 回测隔离

```text
scripts/backtest/data_ingest/fetch_northbound_all.py
scripts/backtest/data_ingest/fetch_northbound_enhanced.py
scripts/backtest/data_ingest/fetch_northbound.py
scripts/backtest/data_ingest/audit_historical_data_foundation_v2.py
scripts/backtest/data_ingest/run_all.py
scripts/backtest/data_ingest/smoke_test.py
```

## 4. 数据合同

`src/utils/ai/main-fund-flow.js` 输出：

第一阶段唯一候选接口：

```text
https://push2delay.eastmoney.com/api/qt/stock/get?secid=1.000001&fields=f136,f137,f138,f139,f140
```

实际前端请求仍必须经过项目现有代理/CORS 构造器；这里的直链只用于锁定 upstream 合同，不授权 JSX 或浏览器业务代码绕过代理。

```text
domain                 MAIN_FUND_FLOW
entityId               1.000001
entityName             上证综合指数
provider               EASTMONEY
methodLabel            东方财富口径
status                 DEGRADED_CONTEXT_ONLY
mainNetDirection       INFLOW | OUTFLOW | FLAT | MISSING
superLargeNetDirection INFLOW | OUTFLOW | FLAT | MISSING
rawFieldRefs           f137, f140
fetchedAt              ISO timestamp
observedAt             null
amountsUsable          false
scoreUsable            false
actionUsable           false
limitations[]          缺单位/时点/方法/修订合同
```

方向只按数值符号派生；`null`、非数值和上游错误返回 `MISSING`，不能归为 `FLAT`。

## 5. TDD 实施步骤

### Task 2.1：证明旧映射是语义错误

1. 在 `src/test/pendingEvidenceDecisions.test.js` 新增 `rejects f136-f140 as northbound evidence`。
2. fixture 使用 `secid=1.000001` 和完整 f 字段，断言 Northbound 路径返回 `NORTHBOUND_SEMANTIC_MISMATCH`，不能返回 READY。
3. RED：

```powershell
rtk npx vitest run src/test/pendingEvidenceDecisions.test.js --no-file-parallelism --maxWorkers=1
```

预期：旧实现仍接受或错误标注该数据，测试失败。

### Task 2.2：建立独立方向证据模块

1. 新增 `src/test/mainFundFlowEvidence.test.js`，覆盖正、负、零、null、非数值和字段缺失。
2. 断言只输出方向，`amountsUsable/scoreUsable/actionUsable` 均为 false。
3. RED：模块不存在，测试失败。
4. 新增 `src/utils/ai/main-fund-flow.js`，实现最小解析和证据 envelope。
5. GREEN：

```powershell
rtk npx vitest run src/test/mainFundFlowEvidence.test.js src/test/pendingEvidenceDecisions.test.js --no-file-parallelism --maxWorkers=1
```

### Task 2.3：替换市场快照槽位

1. 在 `marketSnapshotEvidence.test.js` 新增 `exposes mainFundFlow without populating northbound`。
2. 在 `marketSnapshotStatus.test.js` 新增 `does not downgrade unrelated snapshot domains`。
3. 在 `quantitativeSnapshot.test.js` 新增 `excludes main fund flow from scores and trade permission`。
4. RED：旧 `NORTHBOUND_URL/createUnverifiedNorthboundDataset` 路径导致失败。
5. 修改 `market-snapshot.js` 和 `orchestrator.js`：
   - 使用现有代理/CORS 路径抓取，不在 JSX 直接 fetch。
   - 注入 `mainFundFlow` 可选证据。
   - 保留官方互联互通活跃度为独立键。
   - 无关回答不继承该域降级状态。
6. GREEN：

```powershell
rtk npx vitest run src/test/mainFundFlowEvidence.test.js src/test/marketSnapshotEvidence.test.js src/test/marketSnapshotStatus.test.js src/test/quantitativeSnapshot.test.js --no-file-parallelism --maxWorkers=1
```

### Task 2.4：新增 Archive V2 非关键域

1. 在 `archiveDataFetcher.test.js` 新增 `captures post-close main fund flow with raw provenance`。
2. 在 `dataArchiveV2Domain.test.js` 新增 `registers archive-main-fund-flow as non-critical`。
3. 在 `dataArchiveV2Quality.test.js` 新增 `keeps official archive status when optional main fund flow degrades`。
4. RED：旧域仍使用 `archive-northbound/northbound`，测试失败。
5. 修改 `archiveDataFetcher.js`、`dataArchive.js`、`domain.js`、`quality.js`：
   - 保存 raw payload/hash、方向派生值、`fetchedAt` 和 `observedAt: null`。
   - 只允许交易日收盘后正式捕获；盘中调用不写入正式序列。
   - 不保存经错误单位换算的亿元金额。
6. GREEN：运行上述三个测试和 `dataArchive.test.js`。

### Task 2.5：隔离历史误标记录

1. 新增 legacy fixture：`kind=archive-northbound`、`domainId=northbound`、raw 中含 f136–f140。
2. 在 `dataArchiveV2Certification.test.js` 断言状态为 `LEGACY_SEMANTICALLY_INVALID`。
3. 在 `archiveTrend.test.js` 断言该记录不进入趋势、认证、VR 或回测输入。
4. RED：现有 `legacyAdapter` 仍可能把 READY 转 AVAILABLE。
5. 修改 `legacyAdapter.js`、`domain.js`、`archiveTrend.js`，只读隔离旧记录，不批量写回 Firestore。
6. GREEN：

```powershell
rtk npx vitest run src/test/dataArchiveV2Domain.test.js src/test/dataArchiveV2Quality.test.js src/test/dataArchiveV2Certification.test.js src/test/archiveTrend.test.js --no-file-parallelism --maxWorkers=1
```

### Task 2.6：替换数据归档 UI

1. 更新组件测试，断言唯一正式名称为“上证指数主力资金流（东方财富口径）”。
2. 断言界面显示“仅供上下文参考”“金额口径未验证”“非关键域”。
3. 断言不出现“沪股通净流入”“深股通净流入”“北向净流入”或“全市场主力资金”。
4. RED：旧文案导致测试失败。
5. 修改五个 DataArchive Workspace/Modal/Detail 组件和 `marketDetail.js`。
6. GREEN：

```powershell
rtk npx vitest run src/test/ArchiveTrendModal.test.jsx src/test/marketDataDetail.test.js src/test/archiveTrend.test.js --no-file-parallelism --maxWorkers=1
```

### Task 2.7：隔离回测数据集

1. 扩展 `smoke_test.py`，拒绝将 f 字段输出到 `northbound_daily.jsonl` 或 Northbound 特征面板。
2. RED：运行 smoke，预期两个 f 字段抓取脚本违反命名空间。
3. 将 `fetch_northbound_all.py` 和 `fetch_northbound_enhanced.py` 的新输出迁到独立 `main_fund_flow` 命名空间，旧产物只读隔离。
4. 将 `fetch_northbound.py` 从默认 `run_all.py` 移除；在其独立数据合同完成前，不接入 LLM、Archive 或量化评分。
5. 更新 `audit_historical_data_foundation_v2.py` 拒绝 `LEGACY_SEMANTICALLY_INVALID`。
6. GREEN：

```powershell
rtk python scripts/backtest/data_ingest/smoke_test.py
rtk python scripts/backtest/data_ingest/audit_historical_data_foundation_v2.py
```

7. 运行 `rtk git diff -- fundtracker-draft-backup-2026-08-18.json`，预期无输出。

### Task 2.8：同步能力文档

1. 在 `systemPrompt.test.js` 断言 Skill Library 分别描述 MAIN_FUND_FLOW 和互联互通成交活跃度，且不存在 f 字段 Northbound、全市场主力资金或方向性互联互通声明。
2. 在 `northboundDailyTurnover.test.js` 断言官方路径只输出交易所成交总额/笔数和活动含义，不能输出 buy/sell/net，也不能被 MAIN_FUND_FLOW 覆盖。
3. RED：旧 Prompt 的 Northbound 能力描述、官方路径方向性误用或缺少新域说明导致失败。
4. 修改 `system.js` 以及必要的 `northbound-evidence.js` 用户侧标签，保持能力与真实实现一致；MAIN_FUND_FLOW 不得进入评分或动作许可。
5. 更新 `docs/ai/NORTHBOUND_FIELD_CONTRACT.md`，分别描述错误链、MAIN_FUND_FLOW 和互联互通活跃度。
6. 全仓扫描每个 f 字段和 Northbound 文案，逐项分类为“错误待删、合法独立活动、历史隔离、研究说明”。
7. 命令：

```powershell
rtk rg -n "f136|f137|f138|f139|f140|northbound|北向|MAIN_FUND_FLOW" src docs scripts
```

不能仅凭“无命中”结束；官方活动路径和历史隔离说明应有预期命中。

## Part 2 实际执行记录（2026-08-24）

状态：`COMPLETED_REVIEW_AUTOMATION_BLOCKED_EXTERNAL_ACCEPTANCE`

### 自动化证据

- Task 2.1：RED 为旧 `FIELD_SEMANTICS_UNVERIFIED`/错误 Northbound 语义断言；GREEN 为 `NORTHBOUND_SEMANTIC_MISMATCH`，保留 fail-closed。
- Task 2.2：RED 为缺少 `main-fund-flow.js`；GREEN 覆盖正/负/零/null/非数值/缺失，且仅输出方向，`amountsUsable/scoreUsable/actionUsable=false`。
- Task 2.3：RED 为快照未暴露 `mainFundFlow`；GREEN 为独立 `MAIN_FUND_FLOW=DEGRADED_CONTEXT_ONLY`，不填充 Northbound、不进入雷达就绪门或评分/交易许可。
- Task 2.4：RED 为 Archive V2 缺少新域；GREEN 为 `archive-main-fund-flow` 非关键域、收盘后方向/原始 provenance，盘中不写正式序列，Northbound 槽位保持语义不匹配。
- Task 2.5：RED 为 legacy 误标记录仍可变为 AVAILABLE；GREEN 为 `LEGACY_SEMANTICALLY_INVALID`、只读、趋势排除。
- Task 2.6：RED 为旧 UI 文案/字段；GREEN 为“上证指数主力资金流（东方财富口径）”方向上下文，并明确“仅供上下文参考 / 金额口径未验证 / 非关键域”。
- Task 2.7：RED 为回测抓取脚本把 f 字段写入 Northbound 命名空间；GREEN 为 `main_fund_flow_*` 独立输出、smoke 命名空间检查和审计 `LEGACY_SEMANTICALLY_INVALID` 隔离。
- Task 2.8：RED 为 Prompt 缺少能力分离；GREEN 为 `MAIN_FUND_FLOW` 与 `NORTHBOUND_DAILY_TURNOVER` 分离描述，官方路径只允许成交总额/笔数背景。

### Part 2 复核单元：关闭归档北向占位阻塞

本复核单元针对出口门发现的旧占位仍会阻塞正式归档的问题执行。依照允许路径补充了 `CONTEXT.md` 与 `src/test/DataArchiveExperienceV2.test.jsx`：前者冻结当前资金语义，后者验证退役 Northbound 不再作为当前 UI 入口。

- RED：采集快照仍暴露 `datasets.northbound`，快照映射仍生成 `archive-northbound`，质量 fixture 的旧北向记录会形成 critical 阻塞，且 UI 测试仍期待“北向资金”按钮。
- GREEN：采集快照和映射移除 active Northbound；`ARCHIVE_DOMAINS` 不再注册 `northbound`；`MAIN_FUND_FLOW` 缺失或降级保持非关键；旧 Northbound 记录只在历史排序、审计标签和 legacy 适配路径保留，并排除聚焦展示与质量门。
- 领域词汇复核：总数据域与 glossary 均以“主力资金流（上下文）”作为当前域；“互联互通成交活跃度”是独立的市场活动证据，不表示资金方向；旧数据为“历史误标北向记录”。
- 定向验证：7 个文件、58 个测试通过（串行）；Part 2 既有 15 文件加 `DataArchiveExperienceV2` 共 16 个文件、163 个测试通过（串行）。

定向 Vitest：15 files / 151 tests passed（串行）；Python `smoke_test.py`：5/5 passed；历史基础审计：`DAILY_FOUNDATION_READY_INTRADAY_INCOMPLETE`。相关生产文件 ESLint passed；`npm run lint:llm` passed；`npm run build` passed；`git diff --check` passed。

### 尚未验证的外部验收

直连 Eastmoney/官方交换所响应和本地 fixture 不能替代项目实际 proxy/Worker、浏览器缓存路径、Firestore/LLM provider、许可证/衍生使用条款的验收。`MAIN_FUND_FLOW` 仍不得用于 LLM 方向评分、精确交易语言或交易许可；这些外部项保持 `PENDING`。

## 6. 阶段验收

- LLM 只看到上证限定的方向性上下文，无伪金额。
- Archive 新记录使用新域，旧记录只读隔离。
- 主力资金缺失不阻塞其他归档域或无关回答。
- 回测不会把旧错误数据作为 Northbound 因子。
- 官方互联互通成交活跃度仍可用，但不能表达方向。
- 多指数只保留扩展合同，不在第一阶段伪造 endpoint。

## 7. 验证命令

```powershell
rtk npx vitest run src/test/pendingEvidenceDecisions.test.js src/test/mainFundFlowEvidence.test.js src/test/marketSnapshotEvidence.test.js src/test/marketSnapshotStatus.test.js src/test/quantitativeSnapshot.test.js src/test/northboundDailyTurnover.test.js src/test/systemPrompt.test.js src/test/archiveDataFetcher.test.js src/test/dataArchive.test.js src/test/archiveTrend.test.js src/test/ArchiveTrendModal.test.jsx src/test/marketDataDetail.test.js src/test/dataArchiveV2Domain.test.js src/test/dataArchiveV2Quality.test.js src/test/dataArchiveV2Certification.test.js --no-file-parallelism --maxWorkers=1
rtk npm run build
rtk git diff --check
```

## 8. 出口门

- 所有新运行键、归档键和 UI 名称均与 Northbound 分离。
- 旧错误历史无法进入趋势、认证、LLM、VR 或量化评分。
- 定向测试达到 `GREEN_FOCUSED`。
- 实际代理/接口尚未验收时必须标 `BLOCKED_EXTERNAL_ACCEPTANCE`，不得把 fixture 通过描述为真实源通过。

## 9. 回退

按“LLM 快照”“Archive 新域”“UI”“回测”四组分别回退。任何回退都不得恢复 f 字段 Northbound 映射；若新域故障，安全回退是 `MAIN_FUND_FLOW=MISSING`，不是重新启用旧语义。

## 10. 建议提交边界

仅在用户授权后，建议拆为：

```text
fix(ai): separate main fund flow from northbound evidence
fix(archive): quarantine mislabeled northbound history
fix(backtest): isolate false northbound features
```
