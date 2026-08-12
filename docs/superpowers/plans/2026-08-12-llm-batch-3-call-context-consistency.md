# Batch 3：Provider、工具与上下文一致性

## 目标

让联网开关、工具声明、工具结果回灌、轮次终止、缓存新鲜度和附件上下文在 Gemini、DeepSeek、OpenAI、SiliconFlow/自定义 OpenAI 兼容路径中表现一致。

## 依赖

- Batch 0 已建立可测试的 provider dispatch。
- Batch 1 已阻止不可靠工具输出继续注入。

## Task 3.1：在注册表层统一过滤工具能力

**Files**

- Modify: `src/utils/ai/tools/registry.js`
- Modify: `src/utils/ai/tools-definitions.js`
- Modify: `src/utils/ai/adapters/openai.js`
- Modify: `src/utils/ai/adapters/gemini.js`
- Create: `src/test/toolCapabilityPolicy.test.js`

**TDD**

1. 建立 `provider + model capability + user switch + available key` 的工具策略矩阵。
2. `useWebSearch=false` 时所有 provider 均不得声明或调用联网工具。
3. Gemini 内置搜索与函数工具冲突时采用显式策略，不依赖“工具数组恰好为空”的不可达分支。
4. DeepSeek、OpenAI、SiliconFlow/自定义 OpenAI 兼容路径使用同一过滤结果。
5. Prompt 工具清单从实际已启用工具生成或经一致性测试锁定。

**Commit:** `fix(ai): centralize provider tool capability filtering`

## Task 3.2：按唯一调用身份回灌 Gemini 工具结果

**Files**

- Modify: `src/utils/ai/tools/channel.js`
- Modify: `src/utils/ai/adapters/gemini.js`
- Create: `src/test/geminiToolResultIdentity.test.js`

**TDD**

1. 同一轮同名、不同参数的两次调用返回不同结果，并故意让完成顺序颠倒。
2. 结果必须按 provider call id；若协议未给 id，则按本地生成的稳定序号关联。
3. 缺失、重复或未知 identity 必须终止该轮并返回可诊断错误，不能回退到按工具名取最后结果。

**Commit:** `fix(ai): correlate gemini tool results by call identity`

## Task 3.3：统一工具循环轮次与终止原因

**Files**

- Modify: `src/utils/ai/pipelines/chat-pipeline.js`
- Modify: `src/components/Chat/PortfolioChat.jsx`
- Create: `src/test/chatPipelineTermination.test.js`

**TDD**

1. 设置页的 2/4/6 轮选择与实际执行上限一致。
2. 区分正常完成、达到轮次上限、工具错误、取消和空响应。
3. 达到上限时 UI 与 LLM 上下文都收到明确的 `MAX_TOOL_ROUNDS`，不得假装分析完成。

**Commit:** `fix(ai): align tool round settings and termination states`

## Task 3.4：统一缓存与 NAV 新鲜度

**Files**

- Modify: `src/utils/ai/context-manager.js`
- Modify: `src/utils/ai/precompute.js`
- Modify: `src/utils/ai/market-snapshot.js`
- Create: `src/test/aiContextFreshness.test.js`

**TDD**

1. 每类上下文声明 `observedAt/fetchedAt/staleAfter`。
2. NAV、估值和行情不得共用一个无语义的全局缓存时间。
3. 过期数据保留来源但标记 `STALE`；不得被包装成当前实时数据。

**Commit:** `fix(ai): enforce context-specific freshness policies`

## Task 3.5：补齐 OCR 附件上下文

**Files**

- Modify: `src/components/Chat/PortfolioChat.jsx`
- Modify: `src/utils/ai/context-manager.js`
- Create: `src/test/ocrContextInjection.test.jsx`

**TDD**

1. OCR 文本、文件名、页码/图片序号和提取时间进入本轮上下文。
2. OCR 结果标记为用户提供的非结构化证据，不升级为市场事实。
3. 删除附件、切换会话和重试不得把旧 OCR 串入新会话。

**Commit:** `fix(ai): inject scoped ocr evidence into chat context`

## Task 3.6：修复轻量路由与历史语义

**Files**

- Modify: `src/utils/ai/context-router.js`
- Modify: `src/utils/ai/context/history.js`
- Modify: `src/utils/ai/prompts/wrapper.js`
- Create: `src/test/contextRoutingSemantics.test.js`

**TDD**

1. 轻量请求仍保留必要的防幻觉和数据时效合同。
2. 历史降采样不得把旧 assistant 推断变成当前事实。
3. 动态 wrapper 明确区分持仓账本、市场观测、用户输入和模型历史。

**Commit:** `fix(ai): preserve evidence semantics across routed context`

## Task 3.7：关闭目标金额语义决策

**Decision dependency:** `DEC-01 TARGET_AMOUNT_SEMANTICS`

**Files**

- Modify: `src/utils/ai/precompute.js`
- Modify: `src/utils/ai/prompts/wrapper.js`
- Create: `src/test/targetAmountSemantics.test.js`

只有产品所有者明确选择“目标总资产”或“目标累计盈利”，并给出 UI 字段定义后才能实施。未决期间字段从 LLM 上下文移除或标记 `AMBIGUOUS_FIELD`。

**Commit:** `fix(ai): encode approved target amount semantics`

## Batch exit gate

- 四类 provider 的工具暴露矩阵和联网关闭测试全部通过。
- Gemini 同名工具调用不会串线。
- 轮次、缓存、OCR、历史上下文都有失败和隔离测试。
- DEC-01 未关闭不阻止本 Batch 其他任务交付，但 Task 3.7 保持 `BLOCKED_BY_DECISION`。
