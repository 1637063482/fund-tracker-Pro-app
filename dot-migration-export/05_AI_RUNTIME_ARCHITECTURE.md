# AI 运行时架构审计

## 范围与证据

本报告依据当前工作树源码追踪普通聊天、单次分析、巡检、提示词组装、上下文新鲜度、工具循环及动作写入路径。行号按本次审计读取的文件版本记录。历史只检查当前 `DEVELOPMENT.md` 与仍保留在源码中的常量；未做 Git 历史考古。文档中的旧架构计划不作为当前运行行为的证据。

主要入口是 `PortfolioChat.handleSend` → `chatWithPortfolioAI` → `orchestratorChat`。普通消息先写入会话，再进入 AI；每个会话有请求级 `AbortController`。如果上传文件，先走 OCR 提取与用户确认流程，初始提交不会直接进入普通对话流水线。参考 `src/components/Chat/PortfolioChat.jsx:handleSend:854-942`、`src/utils/ai/core.js:chatWithPortfolioAI:105-113`。

## 当前请求路径

| 路径 | 实际行为 | 源码依据 |
|---|---|---|
| 普通聊天 | 前端依雷达开关传 `FETCH_NOW` 或按需取行情说明；解析 provider 与工具暴露，必要时预取市场快照，构造动态上下文和降采样历史，然后执行工具循环。 | `PortfolioChat.jsx:handleSend:935-942`; `orchestrator.js:orchestratorChat:440-571` |
| 单基/组合 AI 分析 | `analyzeFundWithAI` / `analyzePortfolioWithAI` 先要求量化快照 READY，再以 `analysisMode:true` 调用编排器。该分支不创建工具注册表、不发送历史、关闭联网搜索，走一次响应的 analysis pipeline。 | `core.js:analyzeFundWithAI:61-80`, `analyzePortfolioWithAI:83-102`; `orchestrator.js:407-436`; `analysis-pipeline.js:4-29` |
| 周五巡检 | UI 检查巡检触发条件后构造 `buildInspectionPrompt()`，作为一条用户请求进入聊天。它不是独立 provider 系统提示词。 | `PortfolioChat.jsx:402-423`; `prompts/inspection.js` |
| 文件 OCR | 上传分支先调用文件解析提示词并显示提取结果；用户确认后才由 `handleDataConfirmation` 将 OCR 证据与原问题拼接，再进入普通聊天。 | `PortfolioChat.jsx:874-931`; `actionHandlers.js:134-162`; `context-manager.js:69-98` |

## 普通聊天的组装顺序

1. **入口与信号。** `PortfolioChat.handleSend` 建立请求控制器、保存用户消息。切换对话时使用请求关联的会话 ID；取消请求会把信号传到编排器和 provider/tool 执行链。`PortfolioChat.jsx:854-873`; `orchestrator.js:390-404, 559-571`。
2. **路由与权限标记。** 当前 `resolveContextMode()` 恒为 `FULL_REVIEW`，`isMarketDecisionAnalysis()` 恒为 `false`。因此旧 Market Decision 主模式不会由当前意图路由选中。实际的只读/不保存判断仅产生两个独立标记：市场记录抑制与待办/备忘卡片抑制。`context-router.js:20-49`; `orchestrator.js:446-452`。
3. **工具集合。** 普通路径建立 `ToolRegistry(settings,{provider,targetModel,useWebSearch})`；系统提示词尾部追加本轮实际可用工具清单。`orchestrator.js:439-452`; `tools/registry.js:50-109`。
4. **大盘雷达。** 仅当 UI 传入 `FETCH_NOW` 才执行有界的量化快照阶段；之后读取快照状态并尝试持久化（若匹配“不保存”则跳过持久化），再获取隔夜证据。阶段超时/外部失败作为降级阶段处理，调用者取消会中止。关闭雷达时不做这组预取。`orchestrator.js:326-388, 454-543`。
5. **静态系统提示。** `buildProviderSystemPrompt(provider)` 组出静态系统层；DeepSeek 使用特定 Markdown 输出规则，其它 provider 用完整结构化答复规则。随后追加 `ToolRegistry.getPromptCapabilityNotice()` 的能力说明。`prompts/system.js:452-474`; `orchestrator.js:451-452`。
6. **动态状态。** `ContextManager.build()` 组合行情文本、时效说明、备忘录、待办、持仓明细与提醒；`buildLatestStateWrapper()` 将最新时间、输出合同、市场资料、备忘、组合数据、持仓、待办及用户原问题拼成动态 wrapper。`orchestrator.js:545-553`; `context-manager.js:100-136, 206-262, 303-`; `prompts/wrapper.js:20-88`。
7. **历史。** 当前用户消息从历史候选中排除，按用户消息真实 role 配对；用本机 `toDateString()` 区分当天与跨日。默认保留当天最近 6 轮、跨日最近 2 轮（`maxHistoryMessages` 可改当天数）；跨日用户消息截为 200 字符，旧助手摘要最多 500 字符，缺少摘要标记则退化为首句。Thinking 与行情噪声被清理；摘要显式标为必须重新核验的历史上下文。这里只压缩发给模型的历史，对话存储本身不因此删除。`context/history.js:27-140`; `PortfolioChat.jsx:515-534, 657-760, 871-873, 1058-1059`。
8. **Provider 序列化。** OpenAI 兼容适配器把 system、历史和状态 wrapper 编进消息体，并附上工具 schema；Gemini 把 systemInstruction 单独发送，将历史/wrapper 放进 contents，并生成 Gemini 可接受的函数声明和 answer contract schema。`adapters/openai.js:283-333`; `adapters/gemini.js:37-112`; `adapters/index.js:1-13`。
9. **工具循环及终止。** `runChatPipeline` 受最多 6 轮工具循环限制（用户设置只可降低，无法提高），并受每工具次数和重复签名预算约束；`execute_javascript` 是配额/重复签名限制的显式例外。工具调用并发执行。普通终止标记包括 `NORMAL_COMPLETION`、`MAX_TOOL_ROUNDS`、`TOOL_ERROR`、`EVIDENCE_INCOMPLETE`、`EMPTY_RESPONSE`、`CANCELLED`；`MARKET_DECISION_INCOMPLETE` 依赖当前不可达的旧模式。普通市场复核若缺少可用评分记录，可在主轮后追加一次专门快照请求，仅允许 `store_scoring_snapshot`。`tool-budget.js:2-90`; `chat-pipeline.js:599-734, 787-934, 981-1034`; `orchestrator.js:446-451`。

## 新鲜度、缓存与持久化

- `getDataCache()` 以当日、本地组合值、NAV 证据、持仓/交易信息和设置组成缓存键；缓存用于同轮派生计算，不是行情来源。`precompute.js:14-121`。
- `createContextFreshness()` 以来源观测时间（缺失才退回抓取时间）计算过期点，不会因为刚抓取旧净值而刷新来源年龄。无抓取时间为 `MISSING`；超过 TTL 为 `STALE`；覆盖率不足或缺少观测时间为 `DEGRADED`；其余才是 `READY`。`context-manager.js:11-66, 132-136`。
- 对话保存由 `PortfolioChat.persistConversation()` 写 Firestore 的会话文档；用户消息在请求前保存，助手答复在完成后保存。AI 上下文历史压缩与云端原始对话保存是两条不同路径。`PortfolioChat.jsx:515-534, 871-873, 1058-1059`。

### EvidenceEnvelope 与工具结果

工具证据使用 `evidence.v1`；状态为 `READY/DEGRADED/STALE/MISSING/ERROR/DISABLED`，证据类型为 `TEXT/NUMERIC/MARKET_OBSERVATION`，结构标记为 `STRUCTURED/LEGACY_UNSTRUCTURED`。`MARKET_OBSERVATION` 必须提供观测时间、生效时间和 `staleAfter`；外部来源必须带 URL。决策可用条件为结构化、合同校验通过、状态 READY 且当前时间早于 `staleAfter`。旧的非结构化工具文本会被包装成 `DEGRADED`。`evidence/schema.js:2-40`; `evidence/normalize.js:27-113`; `evidence/tool-result.js:17-53`。

`ToolResultChannel.append()` 会在接收时重新校验证据，把已过期的 READY 标记改为 STALE；证据无效或工具结果非 READY 时，不保留 pending actions。`answer-contract` 再将回答主张绑定到工具证据；动作 gate 在业务写入前再次判断。`tools/channel.js:77-114,181-190`; `answer-contract.js:113-147,441-`; `chat-pipeline.js:493-595`。

## 工具暴露及动作权限

当前源码实际定义 **27 个最大工具 schema、24 个无搜索 key 基线 schema、27 个 handler**；`google_macro_search`、`tavily_news_search`、`exa_research` 是 schema 层的 key 条件项。生成的 [`07_TOOL_CATALOG.json`](07_TOOL_CATALOG.json) 保存全部 schema、handler 对照、暴露场景、实际能力通知，以及逐工具的运行权限标注。注册表还会在无 Serper/Exa key 时隐藏 `search_fund_products`。`tools-definitions.js:4-144`; `tools/handlers.js:3191-3219`; `tools/registry.js:13-19, 50-109`。

| 调用情形 | 暴露结果 |
|---|---|
| `useWebSearch=false` | 只保留非 web 工具；Gemini 内置搜索关闭。 |
| OpenAI + web 开启 + 三种搜索 key | 示例配置中暴露 27 个 schema。 |
| Gemini 2.5 + 无外部搜索 key | 为避免同一请求组合冲突，web 函数及 Gemini 内置搜索均关闭；示例暴露 22 个 schema。 |
| Gemini 2.5 + 外部搜索 key | 暴露 web 函数，不开启内置搜索；示例 27 个 schema。 |
| Gemini 3 + 无 key | 可组合内置 Google Search 与函数工具；`search_fund_products` 和三种 key 条件 schema 不可用，示例 23 个 schema。 |

这些是对源码的确定性模拟，使用审计专用占位 key；没有读取或输出用户配置中的凭证。`registry.js:50-90`; `adapters/gemini.js:77-101`。

工具执行返回的 `pendingActions` 与持久化不是同一件事。`update_ledger`、`manage_plan_todo`、`update_decision_memo` 由 AI 产生待确认卡片；用户点击确认后才经 `dispatchAction` 对应处理器写入，并在处理器内再次执行 `evaluateActionGate`。`tool-handlers.js` 注释及 `handlers.js` 中对应处理器；`chat-pipeline.js:493-595`; `ActionCard.jsx`；`actionHandlers.js:173-287, 640-673`; `answer-contract.js:441-`。

有两类不同的记录会在普通聊天流水线完成后自动持久化：`score_record` 经 `handleScoreRecord`，`market_opportunity_record` 经 `handleMarketOpportunityRecord`。它们不走手动 ActionCard 确认。评分记录仍在持久化前验证证据与市场许可；机会记录检查动作回执、状态和可进入权限，但此路径没有独立要求来源 read-tool 的 `evidenceRefs`。`PortfolioChat.jsx:111-117, 951-962, 1012-1024`; `actionHandlers.js:458-583`; `chat-pipeline.js:493-520`。

## 只读表达、风险许可与已发现的不一致

- “只读/不保存”不会移除写工具 schema。当前路由标记只阻止雷达快照持久化，并在最终动作过滤时隐藏 `score_record` / `market_opportunity_record`；TODO/备忘卡片依赖另一组“不生成卡片”措辞；账本卡片未由这两层过滤。最终是否写入仍受动作卡确认门约束。`context-router.js:4-7, 32-41`; `orchestrator.js:446-452, 497-512`; `chat-pipeline.js:1040-1045`。
- 当前有效市场风险权限来自 `CIO_RISK_POLICY_PROMPT` 和 `market-policy` 规范化：离散权限对应 0/5/8/10/12% 权益上限，硬上限 12%；规范化会将模型提出的 ceiling 截到该权限上限，并使 `allowNewRisk` 不超过对应权限。该策略是权限与敞口边界，不是从 F1–F4 累加出来的分数；评分细节另由父任务审计。`prompts/system.js:294-313, 452-474`; `market-policy.js:1-33, 487-557, 569-599`。
- **Prompt/运行行为不一致：**有效提示词称备忘、待办、账本、复核记录均等待用户确认（`system.js:19`; `wrapper.js:45-49`），但评分快照和市场机会记录实际在 `PortfolioChat.persistAutomaticMarketRecords` 自动写入；市场复核提示词还要求把这类记录说成“待确认”（`system.js:308-313`）。
- **只读边界不完整：**只读用语没有裁剪账本 schema；独立“不出卡片”模式只隐藏 TODO/备忘卡；账本 action 仍可作为待确认卡片出现。不能把自然语言只读短语视为全写路径的权限闸门。
- **机会记录证据契约较宽：**评分记录检查来源 read evidence，机会记录管道主要检查写工具自身 action receipt，处理器也未独立验证来源 `evidenceRefs`。这是代码路径事实；本审计不判断是否导致过往误写。

## 当前工作树可获得的历史

`DEVELOPMENT.md` 记录了 v1.5.1 模块化、v1.7.0 System Prompt 压缩、ADR-007 双核评分、ADR-011 三层动态加载和意图路由等历史设计（例如 `DEVELOPMENT.md:101-126, 214-223, 249-266, 318-339`）。这些条目是项目文档历史，不等于当前生效实现；“意图路由按需加载评分”等旧描述与当前 `FULL_REVIEW` 恒定路由及有效风险权限规则不一致。源码保留的旧 scoring/inspection 常量另列于 `06_PROMPT_LIBRARY.md` 和 `prompts/legacy/`。本次未查询 Git 历史，也无法据此确定每个旧提示词首次/最后生效的提交时间。

## 验证

- 离线导出命令：`rtk node dot-migration-export/audit/generate_ai_export.mjs` → 27 schemas、27 handlers、无缺失/未广告 handler；生成器通过 Vite SSR 读取本地模块，没有调用 provider、网络或数据库。
- 定向测试：8 个现有 Vitest 文件通过，107 tests passed。具体命令和测试清单见 [`audit/ai_receipt.json`](audit/ai_receipt.json)。


## 最终验证计数补充

此前正文记录首组8文件107项；第二组toolEvidenceChannel额外1文件13项，本模块本次合计9文件120项全部通过。命令和范围均见audit/ai_receipt.json。不得将这些本地测试当作真实provider、网络或生产数据库验证。

## 探索性JavaScript工具的实际边界

`execute_javascript`把模型代码拼入Blob Worker的同步函数并取return值；没有注入账本或行情对象，所需输入须由代码文本提供。5秒超时、正常返回和Worker错误均terminate并revokeObjectURL。成功返回`LLM_CALCULATION`及`NOT_MARKET_EVIDENCE`，不能替代标准指标或外部行情来源；POC/VA/VPVR等关键词触发明确DISABLED拦截。此handler没有业务写操作，也未直接绑定请求AbortSignal到Worker终止；整体流水线取消与5秒运行边界要分别理解。证据：src/utils/ai/tools/handlers.js:1524–1601。

这里的“沙盒”是Worker执行和超时机制。源码没有显示全面移除网络等Worker全局能力的措施，不能由“无DOM”推断为已验证的网络隔离或强安全执行环境。本次没有运行模型生成代码；独立算法样例仅是已审阅的合成计算。

## Evidence 有界恢复与遥测补充

- 有界恢复上限为主源最多 2 次（1 次 retry）和最多 1 个备用源，默认每次 10 秒；实体、字段、单位、观测时间语义、允许用途必须一致。超时会先等待已中止的操作 settle 再开下一次请求，避免旧请求与 fallback 并发；若 source 忽略 AbortSignal 且不 settle，代码可能继续等待。生产代码中只有 `get_market_historical_intraday` 实际接入此合同恢复；其他通用代理 fallback 不会自动填充相同的 attempt telemetry。完整路径见 [`21_EVIDENCE_RECOVERY_AND_TELEMETRY.md`](21_EVIDENCE_RECOVERY_AND_TELEMETRY.md)。`src/utils/ai/evidence/recovery.js:3-6,50-76,151-169,267-358`; `src/utils/ai/tools/handlers.js:67-87,1093-1118`。
- 遥测由普通 chat tool-result 路径 fire-and-forget 排队；取消发生在工具执行 catch 分支时会清空 writer signal，仍可能写取消事件。writer 只在启动时检查 signal；写链启动后再取消不回滚。事件 → 每日增量 → 过期清理按顺序执行，单步失败不会影响 AI 回复，但先前成功步骤不回滚。`src/utils/ai/pipelines/chat-pipeline.js:136-160,735,784`; `src/utils/ai/evidence/telemetry.js:417-463`。
- 当前 `src` 未找到 telemetry opt-in/opt-out 开关；缺少 owner `firestoreContext` 才会 skip。只读/不保存市场意图不抑制这类事件遥测。规则路径为用户子集合，事件保留 30 天、日聚合 180 天；清理由后续写入触发，每进程用户/UTC日领取一次、每集合最多删 50 条。源码未证明线上规则或 TTL 部署。`src/services/firestoreDao.js:11-22,130-140,145-245`; `src/firestore.rules:6-8,90-140`。
- 事件是固定元数据 allowlist：状态、来源/工具标识、时长、尝试/恢复标志、代码型原因和时间；不会写问题、回答、推理、claim、组合金额、基金代码、原始 payload、工具参数、URL/query、密钥或 memo/todo 内容。字段及存储形态见 [`schemas/evidence_telemetry.schema.json`](schemas/evidence_telemetry.schema.json)。
- 两个专项单测各自通过：`evidenceTelemetry.test.js` 14 项；`evidenceRecovery.test.js` 单独运行 8 项。二文件合跑时 recovery 首次因 Vitest/aria-query `EBADF` 在收集前失败；单文件重跑通过。测试没有调用真实 Firestore 或网络，也没有重复跑此前的 120 项测试。审计详情：[`audit/ai_evidence_receipt.json`](audit/ai_evidence_receipt.json)。
