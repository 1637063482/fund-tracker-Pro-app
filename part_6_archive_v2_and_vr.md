# Part 6 — Archive V2 只读历史工具与严格 VR

状态：`GREEN_FOCUSED（仅本地）`
依赖：Part 5 出口门完成；Part 2 Archive 新旧数据域边界完成；Part 3 claim evidenceRefs 可用  
阻塞后继：Part 7 历史分析验收  
对应决策：DEC-03、Q31、Q37–Q40

## 1. 阶段目标

让投资助手能够按需查询 Archive V2 的正式历史证据，并用严格时间旅行和生命周期过滤恢复 VR；不把整个归档动态注入每轮上下文，不允许 LLM 工具写入、发布、作废或迁移归档。

## 2. Archive 可用性合同

只有同时满足以下条件的记录可进入数值计算：

```text
record belongs to current user
record version is active at query asOf
publicationStatus = OFFICIAL_READY
capturePhase = POST_CLOSE
completeness = COMPLETE
publishedAt <= asOf
effectiveAvailableAt <= asOf
not SUPERSEDED
not VOIDED
not LEGACY_UNKNOWN
not LEGACY_SEMANTICALLY_INVALID
```

`OFFICIAL_DEGRADED` 可返回排除原因供审计 UI 展示，但不能进入均值。抓取时间 `fetchedAt` 不能代替 `publishedAt/effectiveAvailableAt`。

## 3. 只读工具合同

新增工具名：`get_archive_market_history`。

输入：

```text
domain: TURNOVER | INDEX_DAILY | MARKET_BREADTH | MAIN_FUND_FLOW
startDay: YYYY-MM-DD
endDay: YYYY-MM-DD
asOf: ISO timestamp
limit: integer, 1..60
```

输出：

```text
eligibleRecords[]
excludedSummary[]: { reasonCode, count }
asOf
methodVersion
inputRefs[]
status: READY | DEGRADED | MISSING
```

限制：

- `MAIN_FUND_FLOW` 第一阶段只能用于历史方向上下文，不能参与 VR 或评分。
- 工具不得接受任意 Firestore path、uid、collection 或写操作参数。
- handler 从已认证上下文取得 uid，不能信任模型传入用户标识。
- Gemini schema 不使用 `additionalProperties`，所有 enum 是字符串。

## 4. VR 合同

保持现有定义：

```text
VR = 今日沪深两市完整成交额 / 前 5 个完整交易日成交额均值
```

规则：

1. 今日值必须是目标 as-of 下可用的完整交易日成交额。
2. 前 5 条必须是连续的有效交易日 `OFFICIAL_READY` 记录。
3. 少于 5 条、均值为 0、任一条状态不合格或时间旅行不可用时，VR 为 null。
4. 近 20 日均值可作为附加统计；缺少 20 条不能在已有 5 条合格时否定 VR，但必须标记 20 日统计不可用。
5. 输出保存 `methodVersion`、今日 inputRef 和前 5 日 inputRefs。
6. 不从日 OHLCV 重建成交量分布、POC 或 VA。

## 5. 允许修改路径

```text
src/utils/ai/tools-definitions.js
src/utils/ai/tools/handlers.js
src/utils/ai/pipelines/chat-pipeline.js
src/utils/ai/prompts/system.js
src/utils/ai/providers/shared.js
src/services/dataArchive.js
src/services/dataArchiveV2/domain.js
src/services/dataArchiveV2/quality.js
src/utils/ai/market-snapshot.js
src/test/archiveHistoryTool.test.js                    新增
src/test/toolCapabilityPolicy.test.js
src/test/toolEvidenceChannel.test.js
src/test/marketSnapshotStatus.test.js
src/test/pendingEvidenceDecisions.test.js
src/test/dataArchiveV2Domain.test.js
src/test/dataArchiveV2Quality.test.js
src/test/dataArchiveV2Certification.test.js
src/test/firestoreRules.test.js
docs/ai/VR_HISTORY_SOURCE_DECISION.md
docs/data-archive/DATA_ARCHIVE_V2_SPEC.md
```

### 5.1 Part 6A 严格时间旅行扩展

Archive V2 reader 必须列出每个交易日的 `versions` 子集合，并按查询 `asOf` 选择唯一、最新的活动官方版本；不得把 `data_archive_days.activeOfficialVersionId` 当作历史查询时点的事实。版本选择仍受 `ownerId`、`OFFICIAL_READY`、`POST_CLOSE`、`COMPLETE`、`publishedAt <= asOf` 和 `effectiveAvailableAt <= asOf` 约束。`SUPERSEDED` 版本仅在 `asOf < supersededAt` 时保留为当时活动版本；`VOIDED`、`OFFICIAL_DEGRADED`、`LEGACY_*` 永远不得进入数值记录。

替代版本发布成功后，V2 repository 只在旧版本元数据上追加 `supersededAt`（使用本次发布的 `capturedAt`）及 `supersededBy`，不重写旧版本记录或原始证据。历史版本缺少 `supersededAt` 时，reader 允许保守地把该版本 `updatedAt` 作为替代边界，但必须在结果的兼容标记中记录 `SUPERSEDED_AT_INFERRED_FROM_UPDATED_AT`；`fetchedAt` 不得承担发布时间或生效时间语义。

历史窗口按 `dayKey`、`publishedAt`、`recordId` 升序返回，并在截断时保留最新的 `limit` 条记录；`inputRefs` 只能从实际返回的 `eligibleRecords` 构造。provider/shared 的工具状态标签与 system prompt 的工具总数必须与 27 个实际工具保持一致，避免出现 27/26 的合同漂移。

## 6. TDD 实施步骤

### Task 6.1：锁定严格时间旅行 reader

1. 在 `dataArchiveV2Certification.test.js` 增加 `returns only active official-ready records available at asOf`。
2. fixture 包含未来发布、未来 effective、SUPERSEDED、VOIDED、DEGRADED、LEGACY 和另一用户记录。
3. 断言 eligible 只有当前用户、目标 as-of 可见的 active OFFICIAL_READY。
4. RED：现有 reader 缺少完整 as-of/状态合同。
5. 在 `dataArchive.js` 或现有 V2 reader 中实现单一只读查询函数；禁止在工具 handler 复制过滤逻辑。
6. GREEN：运行 V2 domain/quality/certification 测试。

### Task 6.2：注册只读历史工具

1. 新增 `src/test/archiveHistoryTool.test.js`，先写 `declares provider-compatible get_archive_market_history schema`。
2. 断言 OpenAI tools 与 Gemini functionDeclarations 均有同一字段和 enum。
3. RED：工具不存在。
4. 修改 `tools-definitions.js` 注册 schema。
5. 修改 `chat-pipeline.js` 的 `TOOL_LABELS`，增加明确只读状态文案。
6. 修改 `system.js` 的 Skill Library，说明能力和禁止写入边界。
7. GREEN：运行 `archiveHistoryTool.test.js`、`toolCapabilityPolicy.test.js` 和 `systemPrompt.test.js`。

### Task 6.3：实现 owner-scoped handler

1. 在 `archiveHistoryTool.test.js` 新增 handler 场景：合法查询、越界日期、limit>60、缺 auth、另一用户隔离、底层读取异常。
2. RED：handler 不存在。
3. 在 `tools/handlers.js` 调用统一 reader；uid 只从运行上下文取得。
4. 返回 eligibleRecords 和 excludedSummary，不返回被排除记录的敏感 raw payload。
5. GREEN：运行 handler、Rules 和 V2 reader 测试。

### Task 6.4：证明它不进入动态 Wrapper

1. 在 `contextRoutingSemantics.test.js` 或 runtime acceptance 测试新增 `does not inject archive history unless tool is explicitly called`。
2. 普通问候、普通市场问题和个性化持仓问题均不应自动读取整个 Archive V2。
3. RED：若实现误接 ContextManager 动态注入，测试失败。
4. 保持工具按需调用，不修改 State Wrapper 增加全量历史。
5. GREEN：运行 routing/runtime acceptance 测试。

### Task 6.5：恢复严格 VR

1. 在 `marketSnapshotStatus.test.js` 新增：
   - `computes VR from today and five prior official-ready turnovers`
   - `keeps VR missing when one prior day is degraded`
   - `keeps VR missing when a record was unavailable at asOf`
   - `keeps VR available while twenty-day statistic is warming up`
2. 在 `pendingEvidenceDecisions.test.js` 把旧固定 `MISSING_HISTORY_CONTRACT` 预期改为合同驱动。
3. RED：当前实现固定返回 `MISSING_HISTORY_CONTRACT`。
4. 修改 `market-snapshot.js`，从统一 reader 接收历史输入并返回 VR、状态、methodVersion、inputRefs。
5. 不更改 F3 评分阈值；本 Task 只恢复可信 VR 输入。
6. GREEN：

```powershell
rtk npx vitest run src/test/marketSnapshotStatus.test.js src/test/pendingEvidenceDecisions.test.js src/test/dataArchiveV2Certification.test.js --no-file-parallelism --maxWorkers=1
```

实现记录：`market-snapshot.js` 只消费 `readArchiveMarketHistory` 的 `TURNOVER.eligibleRecords`，并在纯合同边界复核 owner、asOf、active version、publication、capture、completeness 与生命周期状态。`holidayCalendar.js` 增加项目交易日序列 helper，跳过周末和法定休市日；外部 Eastmoney 日 K 线保留为独立历史 POC，不再作为 VR 输入。今日/前 5 日 inputRef、`fetchedAt`、`publishedAt`、`effectiveAvailableAt` 和 20 日 warming 状态均显式输出。

### Task 6.6：同步决策与规格文档

1. 更新 `VR_HISTORY_SOURCE_DECISION.md`：记录 Archive V2 reader、状态门、as-of 和 VR methodVersion。
2. 更新 `DATA_ARCHIVE_V2_SPEC.md`：增加只读 LLM consumer，明确不改变归档写入/发布生命周期。
3. 文档中区分：今日值、历史均值、fetchedAt、publishedAt、effectiveAvailableAt。
4. 运行：

```powershell
rtk rg -n "MISSING_HISTORY_CONTRACT|OFFICIAL_READY|effectiveAvailableAt|get_archive_market_history|VR" docs src
```

逐项确认固定阻塞仅在历史说明中存在，不再是正常运行返回值。

实现记录：`MISSING_HISTORY_CONTRACT` 仅保留为无 reader 合同或真实 reader 不可用的 fallback；`VR_HISTORY_SOURCE_DECISION.md` 已将 DEC-03 记录为 Archive V2 只读接入，`DATA_ARCHIVE_V2_SPEC.md` 已同步今日/历史和四类时间字段语义。

## 7. 阶段验收场景

1. 查询一个完整正式区间，返回 eligible records 和 methodVersion。
2. 同一天在发布前 as-of 查询为空，发布生效后可见。
3. VOIDED/SUPERSEDED/DEGRADED/LEGACY 只计入 excludedSummary。
4. 五个历史交易日完整时 VR 可计算。
5. 任一关键记录不合格时 VR 为 MISSING/DEGRADED，不猜测。
6. 普通聊天未调用工具时不读取 Archive 历史。
7. 工具无法写入、发布、作废或跨用户读取。

## 8. 验证命令

```powershell
rtk npx vitest run src/test/archiveHistoryTool.test.js src/test/toolCapabilityPolicy.test.js src/test/toolEvidenceChannel.test.js src/test/systemPrompt.test.js src/test/marketSnapshotStatus.test.js src/test/pendingEvidenceDecisions.test.js src/test/dataArchiveV2Domain.test.js src/test/dataArchiveV2Quality.test.js src/test/dataArchiveV2Certification.test.js src/test/firestoreRules.test.js src/test/contextRoutingSemantics.test.js src/test/portfolioChatRuntimeAcceptance.test.js --no-file-parallelism --maxWorkers=1
rtk npm run build
rtk npm run lint:llm:regression
rtk git diff --check
```

## 9. 出口门

- 历史工具 provider schema、handler、TOOL_LABELS 和 Prompt 能力描述一致。
- 所有历史数值都受 active-version、状态、用户和 as-of 约束。
- VR 的 5 日输入和不可用条件有确定性测试。
- Archive 仍是按需只读工具，不是每轮动态注入。
- 达到 `GREEN_FOCUSED`；真实 Firestore 数据和 Rules 留到 Part 7。

## 10. 回退

历史 reader 或工具异常时返回 `MISSING_HISTORY_CONTRACT`/MISSING 并禁用 VR；不得回读旧无生命周期集合，不得用 fetchedAt 代替来源可用时间，也不得开放写工具。

## 11. 建议提交边界

仅在用户授权后：

```text
feat(ai): add read-only archive history tool
feat(ai): derive strict VR from official archive history
```
# Part 6A 状态：COMPLETED（Tasks 6.1–6.4）；Part 6B 状态：GREEN_FOCUSED（Tasks 6.5–6.6，本地验证完成）。
Part 6A 生产链备注：现有 V2 writer 尚未在每条版本/记录上统一写入 capturePhase、completeness、publishedAt、effectiveAvailableAt 等全部严格门槛字段；本次 reader 对缺失字段 fail-closed，producer metadata wiring 留待后续明确授权的 Part 6 工作，不在本次扩展。未进行真实 Firestore、Provider、Worker 或部署验证。
## Part 6B follow-up execution record — partial trading-day warm-up and safe logs (2026-08-25)

- 基线：`0b25b5cd2de0e9bf31d7723a0958f6d2c2a146eb`；执行前工作树干净。
- RED：当交易日 resolver 仅确认 5 个前置日时，`getPreviousTradingDayKeys` 清空 partial 结果，VR 错误返回 `MISSING`；Archive reader 日志会把完整 Error 对象传入 `console.warn`。
- GREEN：helper 保持有界扫描并返回已确认 partial list；VR 只要求至少 5 个前置交易日，20 日均值不足时保持 `WARMING/null`；Eastmoney、Archive 与节假日异常日志仅保留安全 `code/name`，返回值不含错误 message/URL/key。
- 自动化证据：`src/test/marketSnapshotStatus.test.js` 定向 26/26；Part 6 相关测试 10 files / 106 tests 通过（均串行）。
- 范围：仅 `src/utils/holidayCalendar.js`、`src/utils/ai/market-snapshot.js`、相关测试与本执行记录；未触碰 `.local-backups`，未进行凭据、Firestore、Provider、Worker、部署或推送操作。
