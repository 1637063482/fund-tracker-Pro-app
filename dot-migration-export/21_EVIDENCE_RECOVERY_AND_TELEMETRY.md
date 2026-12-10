# Evidence 恢复与遥测：调用、持久化和边界

## 审计范围

按当前工作树代码追踪 `runBoundedRecovery` 的实际调用方、chat pipeline 遥测事件构造、取消路径、Firestore DAO 和 `firestore.rules`。没有调用真实 provider、网络、Firebase 或 Firestore；没有检查部署状态。行号用于定位当前文件，不证明线上部署规则与工作树一致。

## 有界恢复

### 固定上限与合同

`runBoundedRecovery` 的固定值为：一次主请求 + **最多 1 次主请求重试** + **最多 1 个备用来源尝试**，最多 3 次 source attempt；默认每次 10 秒超时。fallback 列表超过 1 个会拒绝。成功状态包括 `READY`、`DEGRADED`、`STALE`，所以 degraded/stale 会结束恢复流程，不会继续试备用源。调用方取消时直接中止，不启动下一次重试或备用。`src/utils/ai/evidence/recovery.js:3-6, 267-358`。

主/备用合同必须同时给出且精确一致：实体、字段/字段语义、单位、生效观测时间语义及允许用途。字段和用途先归一化、排序后比较；任何一项缺失或不等都会以 `RECOVERY_CONTRACT_MISMATCH` 拒绝恢复。`src/utils/ai/evidence/recovery.js:14-76, 267-283`。

### 实际接入范围

工作树内只有一条 handler 路径实际调用 `ctx.recover`：`get_market_historical_intraday` → `handleGetMarketHistoricalIntraday` → `fetchJsonWithHandlerRecovery`。它为该代码、K 线周期、OHLCV 字段、生效时间和用途建立合同，再用候选数组第 0、1 个代理作主源和备用源。工具注册表给 handler 传入固定 `recover` 函数和 `TOOL_RECOVERY_POLICY`，模型不能选择备用来源。`src/utils/ai/tools/registry.js:8-10,130-165`; `src/utils/ai/tools/handlers.js:67-87,1093-1118`。

候选来源顺序来自 `buildCorsProxyCandidates`：公共模式下是 AllOrigins → corsproxy.io → CodeTabs；自定义代理模式下是 custom → AllOrigins → corsproxy.io → CodeTabs。**有界恢复只用前两个候选**，因此公共模式不会在这条路径尝试 CodeTabs，自定义模式的备用是 AllOrigins。`src/utils/ai/proxy.js:17-27`; `handlers.js:67-87`。源码中的其他 `fetchJsonWithProxyFallback` 使用点属于通用代理循环，不经过 `runBoundedRecovery`，也不附上 recovery attempt metadata；它们的 fallback 成功通常不会被下方遥测计为 retried/fallbackUsed。`proxy.js:87-123`; `handlers.js:391,541,549,652,710,776,1882,2396,2417,2833-2834`; `market-data.js`; `market-snapshot.js`; `northbound-evidence.js`。

### Timeout 与并发边界

每次 attempt 都拿独立 AbortSignal；调用方取消会转发到该信号，10 秒定时器仅中止本次 source/parse。`awaitAttemptOperation` 会竞速监听中止，但在超时分支启动下次尝试前，会先等待旧 operation Promise settle，避免被中止的请求仍在运行时与 retry/fallback 重叠。恢复尝试按顺序执行，不并行启动。

这项无重叠约束依赖 source 遵守 AbortSignal 并最终 settle：如果 source 忽略信号且一直不 settle，代码会在等待旧 Promise 时继续悬挂，10 秒超时不会强行放行备用源。当前 K 线 source 将 signal 传入 `fetch`，但本次未对线上代理行为作验证。`recovery.js:108-169,178-228,284-358`; `handlers.js:51-65,67-87`。

## Evidence telemetry 实际写链

### 采集入口与事件字段

唯一生产调用入口是普通聊天的 `chat-pipeline`。每轮工具执行完成后，pipeline 为有记录的原始工具调用排入 `queueToolTelemetry`；route 固定 `full_review`，domain 根据工具是否在 `OPTIONAL_CONTEXT_TOOL_NAMES` 中标成 `optional` 或 `core`。事件仅从工具结果的状态、第一条 evidence 的 reason/source、recovery 元数据、执行时间导出；不把 evidence data、工具 arguments 或工具输出传入 event。`src/utils/ai/pipelines/chat-pipeline.js:54-75,89-115,136-150,784`; `src/utils/ai/tools/registry.js:130-165`。

事件白名单字段是 `route, toolName, domain, finalStatus, reasonCode, source, durationMs, attemptCount, retried, fallbackUsed, recovered, cancelled, createdAt, expiresAt`。事件终态允许 `READY/MIXED/DEGRADED/STALE/MISSING/ERROR/DISABLED/CANCELLED/SKIPPED`。`reasonCode` 只保留符合标识符规则的代码，否则变成 `UNSPECIFIED_REASON`；source label 经规范化，URL 只能变成不带认证、query、hash 的 hostname 后再归一化。实际结构见 [`schemas/evidence_telemetry.schema.json`](schemas/evidence_telemetry.schema.json)。`telemetry.js:4-32,50-114,234-275`; `chat-pipeline.js:98-115`。

### 取消后的写入语义

若取消发生在 `executeAll` 周围的 catch 路径，pipeline 会对本轮 raw tool call 调用 `queueCancelledToolTelemetry`，将 telemetry writer 所用 signal 覆盖为 `null`，因此这个明确的取消路径仍可写事件。若已有 tool record，则沿用它的状态/recovery 数据；没有 record 才构造合成 `CANCELLED/USER_CANCELLED` 事件，所以一个取消请求中已完成的调用未必被标成 cancelled。此辅助函数不创建 pending action。

正常路径也会对工具预算拦截后已记录为 `DISABLED` 的调用排遥测。未产生 tool record 的调用则跳过。普通 writer 只在 `persistEvidenceTelemetry` 开始时检查 signal：若此时已 aborted 就 skip；一旦通过初始检查并开始 DAO 写链，后续取消不会撤销或中断它。取消发生在此工具执行 catch 路径之外时，本段专用的 synthetic cancellation 遥测不会触发。`chat-pipeline.js:118-160,730-785`; `telemetry.js:417-425`。

### 数据库授权、开关与 no-save

排队函数没有 await 写入：它调用 writer 后挂 `.catch`，因此答复不等待遥测落库。默认 writer 是 `emitEvidenceTelemetry`；`ctx.telemetryWriter` 只是注入覆盖点。真正持久化需同时具备 `firestoreContext.userId`、`db`、`appId`，且该调用的 signal 未取消；不满足时返回 skipped。前端为已登录且 `db` 存在时构造该 context；analysis pipeline 未接入工具遥测。`PortfolioChat.jsx:941-942`; `orchestrator.js:390-436,559-571`; `chat-pipeline.js:136-150`; `telemetry.js:417-425`。

在当前 `src` 中没有找到 telemetry 开关、用户 opt-in/opt-out 设置或产品级关闭路径；Firebase context 是否存在是当前代码可见的写入前置条件。显式“只读/不保存”标记只管市场快照和市场记录路径，`queueToolTelemetry` 不读取该标记，因而不会抑制 AI 证据遥测。不能据此推断产品是否另有独立隐私告知，也不能断言规则已部署。`context-router.js:38-41`; `orchestrator.js:446-512`; `chat-pipeline.js:136-150,784`; source 搜索 `telemetryEnabled|telemetryOpt|disableTelemetry|evidenceTelemetry`。

代码路径为 `artifacts/{appId}/users/{userId}/ai_evidence_events/{autoId}` 和 `artifacts/{appId}/users/{userId}/ai_evidence_daily/{YYYY-MM-DD}`。路径 builder 使用当前模块 Firebase `db` 和 `appId`；telemetry emitter 仅用传入 context 的 `db/appId` 作非空 gate，DAO 本身并不把这两个 context 值传入 path builder。身份由 UID 放在路径中，event body 不含 userId 或 conversationId。`src/services/firestoreDao.js:11-22,25-26,145-185`; `telemetry.js:417-441`。

规则当前要求 owner：`request.auth != null && request.auth.uid == userId`。事件允许 owner read/create/delete、禁止 update；仅白名单字段可写，expiry 不超过创建时间加 30 天。日聚合允许 owner read/create/update/delete；只接受列出的聚合字段，expiry 不超过 updatedAt 加 180 天。DAO 和 rules 的字段/类型校验略有差异：应用 event builder 每次会产出 `reasonCode`（无值为 null），而 event rule 的 `hasAll` 没要求它；rules 对 event source 不检查基金代码，但应用 normalizer 与 DAO 会拒绝六位基金代码。`firestore.rules:6-8,90-140`; `firestoreDao.js:61-98`; `telemetry.js:234-275`。

### 写入顺序、聚合、清理及失败

`persistEvidenceTelemetry` 顺序执行：规范 event → `recordEvent` → 对当天 event 生成 delta 并 `mergeDailyAggregate` → `cleanupExpired`。这是三个顺序操作，不是一个跨操作事务；前两步成功、后一步失败时已落地的 event/daily 不回滚。`emitEvidenceTelemetry` 捕获校验或 DAO 错误，返回 `persisted:false` 并只打受控错误码/阶段日志；调用方即便注入会 reject 的 writer，pipeline 也会 catch 并只记 debug 状态。遥测失败不会变成 AI 答复失败（fail-open）。`telemetry.js:401-463`; `chat-pipeline.js:136-150`。

日聚合通过一天一个 doc 的 transaction 做计数增量和比率重算（`maxAttempts:20`）；同一浏览器进程以 `owner:dayKey` 队列串行合并。数据库写入 DAO 会把 `durationMsP50/P95` 固定写为 null，因为单事件 delta 不能合并出精确全天分位数；纯 `reduceEvidenceDaily` 的内存结果可以返回分位数。`firestoreDao.js:161-223`; `telemetry.js:175-231,281-323`。

清理由每次 telemetry 持久化尾部触发，不是本审计确认的定时任务。`cleanupExpired` 每用户/UTC 日在当前进程只领取一次；分别按 expiresAt 查询两类集合，每类最多删除 50 条。清理失败会释放本地 claim，让后续事件可以重试。事件 30 天、daily 180 天的过期时间来自事件/聚合构造；不能据工作树断言 Firebase 自动 TTL 配置或线上定时清理已开启。`firestoreDao.js:130-140,225-245`; `telemetry.js:21-22,245-255,467-471`。

`classifyTelemetryEvent` 和 `reduceEvidenceDaily` 会排除取消、禁用、非交易跳过和 `OPTIONAL_UNREFERENCED` 事件的 SLO 分母；optional 的 `MISSING/ERROR` 仍计入保守失败分母，optional READY/MIXED 不形成核心成功样本。`reduceRollingSlo` 目前是纯 reducer：在运行代码搜索中未找到产品调用方或读取遥测集合的 UI/服务；持久化的日聚合尚未证明被产品消费。`telemetry.js:146-173,281-377`; runtime call site `chat-pipeline.js:136-160,784`; DAO `firestoreDao.js:145-245`。

## 隐私字段边界

遥测键采用事件/日聚合 allowlist，未知键拒绝；`SENSITIVE_KEY_RE` 明确包含 prompt、question、answer、reasoning、claim、portfolio、amount、fund、code、raw、payload、url、api key、token、secret、password、authorization、credential、memo、todo、argument summary、text、message 等关键词。字符串标识符还拒绝控制换行、URL/data/javascript/凭证标志及六位基金代码；事件只保留受限状态代码和指标。不会采集 prompt、用户问题、回答、推理、claim 内容、组合/金额/基金代码、evidence 原始数据、工具参数/输出、memo/todo 内容、网络 URL/查询参数、API key/token/authorization/password/credential 值。UID 只用于 Firestore 路径，不进入 event body。`telemetry.js:4-32,50-109,234-275`; `firestoreDao.js:27-98`; `firestore.rules:90-139`。

这些是当前白名单和过滤规则的源码结论，不等同于独立安全认证、部署规则核验或运行中数据检查。

## 验证结果

- `rtk npm exec -- vitest run src/test/evidenceRecovery.test.js src/test/evidenceTelemetry.test.js`：telemetry 文件通过 14 tests；recovery 文件在 Vitest 启动时失败，错误为 `EBADF: bad file descriptor, read`，位置 `node_modules/aria-query/lib/etc/roles/ariaLiteralRoles.js:7:41`，该次 recovery 未执行测试。
- 单独重试 `rtk npm exec -- vitest run src/test/evidenceRecovery.test.js`：通过 8 tests。总计 22 个 focused unit tests 通过（分文件运行/重试）；组合运行首次的环境启动错误仍如实记录。
- 未运行 DAO emulator / Firestore rules emulator 测试；没有真实数据库或网络请求。
