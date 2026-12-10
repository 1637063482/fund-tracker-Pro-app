# Part 5 — 有界证据恢复、SLO 与隐私安全遥测

状态：`GREEN_FOCUSED`（仅代表本地验证；Unit 5A 与 Unit 5B 已完成，Part 7 外部验收仍未完成）  
依赖：Part 4 出口门完成；Part 3 状态轴和 claim audit 已稳定  
阻塞后继：Part 7 外部验收与运行观测  
对应决策：Q15、Q23、Q24、Q33、Q34、Q42、Q43

## 1. 阶段目标

降低本可避免的 `MISSING/ERROR`：先重试原来源，再尝试一个经过合同声明的等价备用源；全链路支持取消。同时仅记录不含问题、回答、持仓金额和原始负载的最小遥测，以区分“合理降级”和“系统获取失败”。

## 2. 恢复策略

固定顺序：

```text
primary attempt
  -> primary retry once
  -> one contract-equivalent fallback
  -> normalize final evidence status
```

规则：

1. 每个请求有独立 timeout；不设置会掩盖慢源位置的统一硬总时限。
2. 同一个 `AbortSignal` 贯穿 primary、retry、fallback 和解析。
3. 用户取消后不能发起新请求，不能保存动作，不能显示误导性 provider error。
4. 备用源必须在 registry 中声明同实体、同字段语义、同单位、同时点兼容和同用途许可。
5. 近似指标、不同发布频率、不同资产范围不能作为等价源。
6. fallback 成功也保留原来源失败记录和 provenance，不能伪装成 primary READY。

## 3. 遥测合同

事件集合：`users/{uid}/ai_evidence_events/{eventId}`  
日聚合集合：`users/{uid}/ai_evidence_daily/{dayKey}`

允许字段：

```text
route
toolName
domain
finalStatus
reasonCode
durationMs
attemptCount
retried
fallbackUsed
recovered
cancelled
createdAt
expiresAt
```

禁止字段：prompt、question、answer、reasoning、claim text、持仓、金额、基金代码、raw payload、完整 URL、API key、用户 memo/todo。

保留期：原始事件 30 天，日聚合 180 天。清理器每用户每天最多执行一次，每批最多删除 50 条，只能清理这两个集合。

## 4. 初始 SLO

使用滚动 20 个有效交易日，只作为运行质量门，不作为行情真实性证明：

```text
核心证据 unexpected READY/MIXED 比例 >= 95%
核心证据 unexpected MISSING/ERROR 比例 <= 2%
恢复成功率、P50/P95 时延、取消率 = 持续报告，不设虚假通过值
```

以下不计入 unexpected failure：用户取消、显式禁用、非交易时段按合同跳过、可选域缺失且未被 claim 引用。Provider 格式错误和代理异常单独计数。

## 5. 允许修改路径

```text
src/utils/ai/evidence/recovery.js                新增
src/utils/ai/evidence/telemetry.js               新增
src/test/evidenceRecovery.test.js                新增
src/test/evidenceTelemetry.test.js               新增
src/utils/ai/tools/registry.js
src/utils/ai/tools/channel.js
src/utils/ai/tools/handlers.js
src/utils/ai/pipelines/chat-pipeline.js
src/services/firestoreDao.js
src/firestore.rules
src/test/firestoreDao.test.js
src/test/firestoreRules.test.js
src/test/actionCancellationIntegration.test.js
src/test/marketToolProxyFreshness.test.js
```

## 6. TDD 实施步骤

### Task 5.1：定义等价源合同

状态：`GREEN`。已新增 `src/utils/ai/evidence/recovery.js` 与
`src/test/evidenceRecovery.test.js`，覆盖实体、字段语义、单位、观测时点和用途许可的合同等价校验。

1. 在 `evidenceRecovery.test.js` 新增 `rejects fallback with different entity unit or observed-time contract`。
2. 新增 `accepts exactly one declared equivalent fallback`。
3. RED：recovery 模块不存在。
4. 新增 `src/utils/ai/evidence/recovery.js`，实现纯函数合同校验和执行器。
5. GREEN：

```powershell
rtk npx vitest run src/test/evidenceRecovery.test.js --no-file-parallelism --maxWorkers=1
```

### Task 5.2：锁定重试次数和 provenance

状态：`GREEN`。registry 固定一次同源重试和最多一个显式声明的等价 fallback；handler 只能通过 registry 注入的
`ctx.recover` 执行恢复，channel 保留安全 recovery provenance，模型不参与来源选择。

1. 新增测试：primary 成功不重试；primary 失败只重试一次；随后最多一个 fallback。
2. 断言最终结果含每次 attempt 的 source/status/duration，但 provider-facing evidence 只暴露规范化结果和必要 provenance。
3. RED：现有 handler/proxy 自行重试，缺统一上限或记录。
4. 在 `tools/registry.js` 声明 recovery policy，在 handler 边界调用 recovery；不得让 LLM 自由选择“看起来类似”的工具。
5. GREEN：运行 recovery 和 `marketToolProxyFreshness.test.js`。

### Task 5.3：实现全链路取消

状态：`GREEN`。registry、handler、channel、pipeline 贯穿调用方 AbortSignal；取消后不再发起 retry/fallback，
不记录 ToolResult、不保留 pending action，也不转化为 provider error。

1. 在 `actionCancellationIntegration.test.js` 新增 `aborts primary retry fallback and persistence`。
2. 在 primary 完成前、retry 前和 fallback 中分别触发 Abort。
3. 断言后续 fetch 未调用、ToolResultChannel 无重复结果、pending action 为空。
4. RED：任一边界未传 signal 时失败。
5. 修改 registry/channel/handlers/pipeline 的信号传递。
6. GREEN：运行 cancellation、recovery 和 pipeline termination 测试。

### Task 5.4：建立最小事件 schema

1. 新增 `evidenceTelemetry.test.js`：允许字段完整写入。
2. 增加敏感字段 fixture，断言在持久化前被拒绝而非静默保留。
3. 增加 URL fixture，断言只保存规范化 source id，不保存 query/key。
4. RED：telemetry 模块不存在。
5. 新增 `src/utils/ai/evidence/telemetry.js`，实现 event builder、redaction guard 和日聚合 reducer。
6. GREEN：运行 telemetry 测试。

### Task 5.5：接入 Firestore DAO 和 Rules

1. 在 `firestoreDao.test.js` 新增 owner-only 写入、日聚合 merge 和有界删除测试。
2. 在 `firestoreRules.test.js` 新增：其他用户拒绝、非法字段拒绝、过期时间边界、其他集合不受清理影响。
3. RED：DAO 方法和 Rules 路径不存在。
4. 修改 `firestoreDao.js`；组件不得直接写 Firestore。
5. 修改 `src/firestore.rules`，只开放用户自己的两个遥测子集合。
6. GREEN：

```powershell
rtk npx vitest run src/test/evidenceTelemetry.test.js src/test/firestoreDao.test.js src/test/firestoreRules.test.js --no-file-parallelism --maxWorkers=1
```

### Task 5.6：实现 30/180 天有界清理

1. 冻结测试时钟，生成 29/30/31 天事件和 179/180/181 天聚合。
2. 断言边界内保留、边界外删除；单批最多 50。
3. 断言每用户每天第二次调用不再查询/删除。
4. RED：清理器不存在。
5. 在 DAO 中实现按集合和 expiresAt 的有界清理；不依赖尚未部署的 Firestore TTL。
6. GREEN：运行 DAO/Rules/telemetry 测试。

### Task 5.7：接入状态与 SLO 聚合

1. 新增 reducer 测试，区分 unexpected failure、optional missing、disabled、non-trading skip、cancelled。
2. 断言缺证事件记录失败不阻塞用户回答。
3. RED：pipeline 尚未发出规范事件。
4. 在 pipeline/tool result 边界发送 metadata-only event；写入失败只记录受控日志。
5. 生成滚动 20 交易日 SLO 汇总，不以自然日补零。
6. GREEN：运行 telemetry、pipeline 和 routing 测试。

## 7. 阶段验收场景

1. primary 首次成功：一次请求、无 fallback。
2. primary 首次失败后成功：两次同源请求、provenance 完整。
3. primary 两次失败、fallback 成功：最终可用但明确 recovered/source。
4. 无等价源：保持 MISSING，不做语义替换。
5. 用户取消：无后续请求、动作或错误保存。
6. Firestore 中看不到任何问题、回答、金额或 raw payload。
7. 遥测写入失败不阻塞回答。

## 8. 验证命令

```powershell
rtk npx vitest run src/test/evidenceRecovery.test.js src/test/evidenceTelemetry.test.js src/test/actionCancellationIntegration.test.js src/test/marketToolProxyFreshness.test.js src/test/firestoreDao.test.js src/test/firestoreRules.test.js --no-file-parallelism --maxWorkers=1
rtk npm run build
rtk git diff --check
```

## 8.1. 2026-08-25 Part 5B 合同校准补丁

- 保留边界：事件和日聚合都以持久化 `expiresAt` 判断清理。事件写入 DAO 时将 `createdAt`/`expiresAt` 转为 Firestore `Timestamp`，Rules 强制 `createdAt <= expiresAt <= createdAt + 30d`；日聚合写入 `updatedAt`/`expiresAt` 为 `Timestamp`，强制 `updatedAt <= expiresAt <= updatedAt + 180d`，并校验路径 `dayKey` 与字段一致及日期形状。清理器每用户每个 UTC 日最多一次、每集合每批最多 50 条，查询条件固定为 `expiresAt <= now`；29/30/31 与 179/180/181 日冻结时钟边界均由测试锁定。真实 Rules emulator 验证仍留 Part 7。
- 并发聚合：日计数通过 Firestore transaction 读取并原子合并，移除仅限单进程的 merge lock，测试覆盖两个并发 delta 不丢计数。仅有日摘要时无法精确合并 P50/P95，因此持久化日摘要将两者置为 `null`；20 日 reducer 只有窗口内每个有效日都收到事件级样本才重算，摘要级或混合输入不再把最后事件冒充全天分位数。
- SLO 分类：provider-format/proxy error 保留独立计数，同时核心 `ERROR/MISSING` 仍计入 unexpected failure；只有显式 `OPTIONAL_UNREFERENCED` 才排除。未标记的 optional `MISSING/ERROR` 保守进入失败分母并计入 unexpected failure，optional `READY/MIXED` 不进入核心成功分母。
- 取消边界：工具执行在 channel 尚无记录时，pipeline 发送 `CANCELLED/USER_CANCELLED` metadata-only telemetry，并绕过已中止 signal 仅完成遥测写入；不创建 channel result、pending action 或错误正文。

## 9. 出口门

- 重试、fallback、timeout 和 abort 行为有确定性测试。
- 等价源由代码合同声明，不由模型猜测。
- 遥测字段白名单和 Rules 均通过。
- 保留/清理边界通过冻结时钟测试。
- 达到 `GREEN_FOCUSED`；真实 Firestore Rules 部署验证留到 Part 7。

## 10. 回退

recovery 故障时关闭 fallback，仅保留原来源一次请求并返回真实状态。遥测故障时关闭写入，不影响回答。不得通过关闭 claim audit 或恢复内容屏蔽来回退。

## 11. 建议提交边界

仅在用户授权后：

```text
feat(ai): add bounded evidence recovery
feat(ai): record privacy-safe evidence metrics
```

## 12. 2026-08-25 Unit 5A 交付记录

- Part 5 仍为 `IN_PROGRESS`；本次仅完成 Task 5.1–5.3，未实施 Task 5.4–5.7 或 Part 6。
- RED：模块不存在时 `src/test/evidenceRecovery.test.js` 无法解析 recovery import；新增取消集成断言在 registry 未注入 `ctx.recover` 时失败。
- GREEN：recovery 合同/重试/超时/Abort 测试、取消集成测试、market handler registry 恢复测试，以及 pipeline termination 回归均通过。
- 生产边界：`get_market_historical_intraday` 仅在真实 registry 注入 `ctx.recover` 时使用固定 primary→retry→一个等价 proxy fallback；直接 handler 测试路径保持既有 transport 行为。
- 文档路径本次按任务要求更新；未读取、修改、测试、暂存或删除 `.local-backups/fundtracker-draft-backup-2026-08-18.json`。
- 验证记录：全量串行 `src/test` 为 112 个文件、775 通过、1 跳过；`rtk npm run build` 成功（Vite 1877 modules）；本单元改动路径定向 ESLint 无问题。
- 全仓 `rtk npm run lint` 仍受基线噪音阻塞（472 problems：465 errors、7 warnings，含仓库已有 `_patch-pchat.mjs`、android bundle、UI/legacy 文件错误）；未发现本单元定向 ESLint 新错误。

### 2026-08-25 Unit 5A 超时信号修复记录

- 根因：`runOneAttempt` 已创建单次 attempt 的派生 `AbortSignal`，但 I/O 上下文在 caller signal 存在时仍传入 caller signal；原 timeout 只让 `Promise.race` 返回，无法中止仍在运行的 runner/parser，可能与 retry/fallback 重叠。
- RED：`evidenceRecovery.test.js` 改写 signal identity，并新增 timeout 后实际 signal 已 abort、前一 attempt 已 settle 且不与 retry/fallback 重叠、caller abort 立即传播且不发后续请求的断言；旧实现失败。
- GREEN：runner 与 parser 统一收到当前 attempt 的派生 signal，caller signal 仅作为取消根和元数据；每次 attempt 只有一个 timeout timer，timeout 会等待 abort-aware operation settle 后才进入下一步，caller abort 立即退出并消费迟到 rejection；recovery 定向 8/8、取消/市场/管道定向 79/79 通过。
- 回归与边界：全量串行 `src/test` 为 112 个文件、777 通过、1 跳过；本次未实施 telemetry/Part 6，未读取、修改、测试、暂存或删除 `.local-backups/fundtracker-draft-backup-2026-08-18.json`。

## 13. 2026-08-25 Unit 5B 交付记录（Task 5.4–5.7）

- 状态：`GREEN_FOCUSED`，只表示本地代码、Rules 文本契约和自动化测试通过；真实 Firestore Rules/Provider/部署观测仍留 Part 7。
- RED：新增 `src/test/evidenceTelemetry.test.js` 后，`src/utils/ai/evidence/telemetry.js` 尚不存在，Vitest 首次失败为模块解析错误；DAO/Rules 与 pipeline seam 首次失败分别为 `evidenceTelemetryDao` 未导出、遥测集合规则缺失和 `telemetryWriter` 未调用。
- GREEN：事件 builder 仅允许 `route/toolName/domain/finalStatus/reasonCode/source/durationMs/attemptCount/retried/fallbackUsed/recovered/cancelled/createdAt/expiresAt`；prompt、question、answer、reasoning、claim text、portfolio、amount、fund code、raw payload、URL query/key、memo、todo、argsSummary 和非原始值在 builder/DAO 边界拒绝。`source` 只保存规范化 ID。
- 路径/合同映射：事件写入 `artifacts/{appId}/users/{uid}/ai_evidence_events/{eventId}`，日聚合写入 `artifacts/{appId}/users/{uid}/ai_evidence_daily/{dayKey}`；`firestoreDao` 集中构建上述路径，pipeline/tool-result 边界只传 metadata-only event，组件不直接写入。事件 `expiresAt` 为 30 天边界，日聚合为 180 天边界；清理器按 `expiresAt` 仅查询/删除这两个集合，每用户 UTC 日最多一次、每集合每批最多 50 条。
- SLO reducer：只取显式提供的有效交易日，滚动窗口最多 20 日且不以自然日补零；准确排除 `cancelled`、`disabled`、非交易跳过、`optional-unreferenced`、provider 格式错误和代理异常。核心 `READY/MIXED` 与 `MISSING/ERROR` 门槛分别为 95%/2%；恢复率、P50/P95、取消率仅报告，不伪造门槛。
- Fail-open：遥测写入失败只输出受控 code/name 日志，不阻塞正文；沿用 Part 5A recovery metadata 的 `attemptCount/retried/fallbackUsed/recovered/cancelled`，不写入 `argsSummary`。
- 本 Unit 未读取、修改、测试、暂存或删除 `.local-backups`，未进入 Part 6；部署和真实 Firestore/Provider 验证由 Part 7 负责。
- 验证记录：遥测定向 `7/7`；最新 DAO/Rules/pipeline 定向回归 `4 files / 61 passed`；前一轮 recovery/market/channel/routing 扩展回归 `10 files / 126 passed`；最终可行全量串行 `113 files / 790 passed / 1 skipped`（共 791 tests）。
- 工具验证：changed-path ESLint `No issues found`；`rtk npm run build` 成功（Vite 1878 modules；仅已有大 chunk warning）；`rtk git diff --check` 成功（仅 CRLF 转换提示）。
