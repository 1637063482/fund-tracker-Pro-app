# Batch 4：证据合同、历史来源与 Archive 决策

## 目标

建立渐进式证据合同，优先覆盖会影响买卖、仓位和风险许可的工具；先决定 VR 历史源与 Archive 边界，再修改历史查询和时间旅行逻辑。

## 依赖

- Batch 2 已修复确定性计算。
- Batch 3 已修复工具声明与结果关联。
- `DEC-02 NORTHBOUND_FIELD_CONTRACT` 和 `DEC-03 ARCHIVE_LLM_BOUNDARY` 分别阻塞对应子任务。

## Task 4.1：定义条件必填的 EvidenceEnvelope

**Files**

- Create: `src/utils/ai/evidence/schema.js`
- Create: `src/utils/ai/evidence/normalize.js`
- Create: `src/test/evidenceEnvelope.test.js`

**合同**

- 所有证据必填：`schemaVersion`、`status`、`source`、`provenance`、`fetchedAt`、`rawOrDerived`、`reason`、`data`。
- 数值证据按类型条件必填：`unit`、`grain`。
- 外部来源条件必填：`sourceUrl`；市场观测条件必填：`observedAt`。
- 历史回溯条件必填：`effectiveAvailableAt`；适用时提供 `staleAfter` 或 `expiresAt`。
- 派生指标条件必填：`methodVersion`、`inputRefs`/`lineage`。
- `qualityFlags` 记录代理、估算、字段不明、部分缺失等质量信息。
- 顶层状态保持 `READY/DEGRADED/STALE/MISSING/ERROR/DISABLED`；旧文本通过 `contractState: LEGACY_UNSTRUCTURED` 或同名质量标记表达，不新增顶层状态。

**TDD**

1. 新闻/公告文本不强制 `unit`，数值行情缺 `unit` 必须失败。
2. 派生指标缺 lineage、历史证据缺有效可用时间必须失败或降级。
3. 时间字段定义固定为来源观测、系统抓取、系统首次可用和失效时间，禁止互相冒充。

**Commit:** `feat(ai): define conditional evidence envelope contract`

## Task 4.2：让工具通道携带证据和唯一身份

**Files**

- Modify: `src/utils/ai/tools/channel.js`
- Modify: `src/utils/ai/pipelines/chat-pipeline.js`
- Create: `src/test/toolEvidenceChannel.test.js`

每个结果保留 call identity、参数摘要、开始/结束时间、EvidenceEnvelope 和可安全展示的错误。通道不得丢弃同名调用，不得把 ERROR 文本包装为 READY。

**Commit:** `feat(ai): carry evidence envelopes through tool channel`

## Task 4.3：优先迁移高风险工具

**Files**

- Modify: `src/utils/ai/tools/handlers.js`
- Modify: `src/utils/ai/market-snapshot.js`
- Modify: `src/utils/ai/prompts/system.js`
- Create: `src/test/highRiskEvidenceMigration.test.js`

优先顺序：行情状态、基金风险、相关性、技术指标、仓位/交易许可相关工具。未迁移旧工具按白名单保留 `LEGACY_UNSTRUCTURED`，但不得被 Prompt 当作 READY；不采取“所有旧文本自动 DEGRADED”的全量切换。

**Commit:** `feat(ai): migrate decision-critical tools to evidence envelopes`

## Task 4.4：补齐来源 URL 与跨资产时间语义

**Files**

- Modify: `src/utils/ai/market-snapshot.js`
- Modify: `src/utils/ai/financial-news.js`
- Modify: `src/utils/ai/tools/handlers.js`
- Create: `src/test/evidenceProvenance.test.js`

跨资产数据必须分别声明交易日历、币种、时区、单位、观测时点和来源 URL。搜索摘要只能作为搜索证据，不得冒充原始公告或官方数据。

**Commit:** `fix(ai): preserve source and timing provenance`

## Task 4.5：先决策 VR 历史存储合同

**Decision record:** Create `docs/ai/VR_HISTORY_SOURCE_DECISION.md`

必须二选一并记录迁移成本、回退和验收样本：

- 方案 A：给四个旧快照集合补 `capturePhase/completeness/status/observedAt`，VR 继续读取旧集合。
- 方案 B：把 VR 历史源迁移到 Archive V2，只读取符合正式生命周期的版本。

决策前 VR 保持 `MISSING_HISTORY_CONTRACT`。不得用 Archive V2 的 fixture 验收仍读取旧集合的实现。

## Task 4.6：扩展严格时间旅行字段与旧版本回退

**Decision dependency:** Task 4.5 已选择 Archive V2，且 `DEC-03 ARCHIVE_LLM_BOUNDARY` 接受按需只读接入。

**Files**

- Modify: `src/services/dataArchiveV2/repository.js`
- Modify: `src/services/archiveDataFetcher.js`
- Modify: `src/firestore.rules`
- Create: `src/test/archiveEffectiveAvailability.test.js`

1. `publishedAt` 仅在来源提供真实发布时间时写入。
2. `effectiveAvailableAt` 表示本系统可据此做决策的最早时间；抓取时间只写 `capturedAt/fetchedAt`。
3. 对旧版本给出明确 fallback 状态，不把旧 `capturedAt` 重命名成真实发布时间。
4. 历史查询按 `effectiveAvailableAt <= decisionTime` 过滤，避免未来数据泄漏。

**Commit:** `feat(archive): add strict evidence availability lineage`

## Task 4.7：关闭北向字段语义

**Decision dependency:** `DEC-02 NORTHBOUND_FIELD_CONTRACT`

只有拿到来源字段字典、单位、样本响应和时点解释后，才允许 f136-f140 进入 EvidenceEnvelope。无法确认时保持 `MISSING_UNVERIFIED_FIELD_SEMANTICS`，不用于方向判断。

## Batch exit gate

- 高风险工具全部结构化，未迁移工具有显式 contractState。
- VR 存储方案已有书面决策且 fixture 与真实读取路径一致。
- 严格时间旅行不得把抓取时间当来源发布时间。
- DEC-02/DEC-03 未关闭时，只阻塞各自子任务。
