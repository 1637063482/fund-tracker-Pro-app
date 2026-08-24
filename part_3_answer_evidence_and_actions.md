# Part 3 — 完整回答、主张证据审计与动作安全门

状态：`GREEN_FOCUSED`  
依赖：Part 2 出口门完成，证据域名称冻结  
阻塞后继：Part 4 reasoning 持久化、Part 5 遥测、Part 7 验收  
对应决策：Q1–Q8、Q12、Q14、Q17、Q22、Q26、Q32、Q34、Q41–Q43

## 1. 阶段目标

取消“证据不足就删除/打码 LLM 正文”的后置机制，改成：

```text
完整可见回答
+ 结构化 claims/evidenceRefs/uncertainty
+ 明确的数据盲区和 If-Then 条件
+ 确定性的持久化动作门
```

助手可以在不完全信息下分析，但不得把缺证推理伪装成已验证事实，也不得把缺证结论直接转换为资金动作。

## 2. 四个正交状态轴

```text
completionStatus = COMPLETE | PARTIAL | EMPTY | TOOL_LIMIT | PROVIDER_ERROR
evidenceStatus   = READY | MIXED | DEGRADED | MISSING | UNSUPPORTED
answerMode       = GENERIC | PERSONALIZED | SCENARIO_ONLY
actionStatus     = NONE | PROPOSED | BLOCKED | CONFIRMATION_REQUIRED
```

禁止继续用一个 `terminationReason` 同时表达回答是否完成、证据是否完整和动作是否允许。

## 3. 回答合同

新增 `src/utils/ai/answer-contract.js`，验证以下 provider 输出：

```text
content: string
claims[]:
  id: string
  text: string
  kind: FACT | INFERENCE | SCENARIO | RECOMMENDATION
  evidenceRefs[]: { callId, domain, status, requiredFor }
  supportStatus: SUPPORTED | PARTIALLY_SUPPORTED | UNSUPPORTED
  uncertainty: LOW | MEDIUM | HIGH | UNKNOWN
  conditions[]: string
  invalidators[]: string
proposedActions[]:
  type: MEMO | TODO | LEDGER | REVIEW
  sourceClaimIds[]: string
  requiresConfirmation: true
```

`content` 是用户可见原文；主张校验不得重写或删减它。

## 4. 动作矩阵

| 动作 | DATA_GAP 下是否允许 | 持久化条件 |
|---|---:|---|
| MEMO | 是 | 只能记录盲区、观察条件、If-Then 或用户明确意图；确认后写入 |
| TODO | 是 | 只能补证、复查、等待条件；确认后写入 |
| LEDGER | 否 | 仅用户明确陈述的既成交易事实；确认后写入 |
| 正式市场复盘 | 否 | 所需证据满足正式发布门 |
| DEGRADED_ATTEMPT | 是 | 自动保存为独立审计记录，不能覆盖正式复盘 |

否定句如“不建议买入1000元”不能因为包含金额而被误判成买入动作。

## 5. 允许修改路径

```text
src/utils/ai/answer-contract.js                     新增
src/test/answerContract.test.js                     新增
src/utils/ai/prompts/system.js
src/utils/ai/prompts/wrapper.js
src/utils/ai/pipelines/chat-pipeline.js
src/utils/ai/evidence/schema.js
src/utils/ai/evidence/normalize.js
src/components/Chat/PortfolioChat.jsx
src/components/Chat/ActionCard.jsx
src/components/Chat/actionHandlers.js
src/utils/renderMarkdown.jsx
src/test/systemPrompt.test.js
src/test/chatPipelineTermination.test.js
src/test/actionCancellationIntegration.test.js
src/test/renderMarkdown.test.jsx
src/test/portfolioChatRuntimeAcceptance.test.js
src/utils/ai/context-router.js
src/test/contextRoutingSemantics.test.js
src/utils/ai/core.js
src/utils/ai/adapters/openai.js
src/utils/ai/adapters/gemini.js
src/test/providerAnswerContract.test.js
```

> 计划自洽修正：Task 3.7 明确要求验证并可能最小修改通用/个性化路由边界，因此将 `context-router.js` 与其公共边界测试加入本阶段允许路径；除这两条路径外，本阶段仍严格限定在上述清单内。
> 执行边界记录：Task 3.6 的结构化 claims 必须从 pipeline 经 `core.js` 传递给 PortfolioChat；若不修改该传输边界，组件只能收到字符串，无法消费结构化审计。故将 `core.js` 作为本阶段必要的最小路径补入，禁止扩展到其他核心模块。

## 6. TDD 实施步骤

### Task 3.1：Prompt 前置不确定性框架

1. 在 `systemPrompt.test.js` 新增 `requires uncertainty framework for degraded or missing evidence`。
2. 断言 Prompt 要求顺序：已知事实、数据盲区、If-Then、失效条件、下一步验证、序数置信等级。
3. 断言无可复现模型时禁止输出数字概率；不得把 DATA_GAP 描述成 READY。
4. RED：旧 Prompt 缺完整合同而失败。
5. 修改 `system.js`；静态规则留在 System Prompt，动态状态留在 Wrapper。
6. GREEN：运行 `systemPrompt.test.js`，并确认 Token 估算日志仍存在。

### Task 3.2：建立 answer contract validator

1. 新增 `answerContract.test.js`：
   - `accepts supported factual claim`
   - `marks missing callId as unsupported`
   - `does not downgrade unrelated optional evidence`
   - `rejects action without source claim ids`
   - `preserves original content byte for byte`
2. RED：模块不存在，测试失败。
3. 实现 `answer-contract.js` 的 parse、normalize、claim audit 和 action audit。
4. Gemini schema 不使用 `additionalProperties`；enum 全为字符串。
5. GREEN：

```powershell
rtk npx vitest run src/test/answerContract.test.js --no-file-parallelism --maxWorkers=1
```

### Task 3.3：实现一次受限格式修复

1. 新增测试 `allows one schema-only repair without changing content or adding claims`。
2. 记录原始 `content` hash；修复结果改变正文或新增结论时拒绝修复。
3. RED：现有 pipeline 没有该合同而失败。
4. 在 `chat-pipeline.js` 接入一次修复上限；第二次失败直接停止修复。
5. 最终回退：正文原样显示、`evidenceStatus=UNSUPPORTED`、标记 `UNVERIFIED_OUTPUT_FORMAT`、`proposedActions=[]`。
6. GREEN：运行 answer contract 和 pipeline termination 测试。

### Task 3.4：删除内容删除式后置正则

1. 在 `chatPipelineTermination.test.js` 增加 fixture：证据不足但含精确金额的分析正文。
2. 断言正文逐字保留，相关 claim 为 UNSUPPORTED，动作被阻断。
3. 增加否定句 fixture，断言“不建议买入1000元”不被截断且不产生买入动作。
4. RED：`sanitizeDependentUnsafeConclusions` 当前会删行或改写内容。
5. 从 pipeline 移除删除/打码职责；必要时保留同名兼容导出，但实现只能分类 claim，不能改变 `content`。
6. GREEN：

```powershell
rtk npx vitest run src/test/chatPipelineTermination.test.js src/test/answerContract.test.js --no-file-parallelism --maxWorkers=1
```

### Task 3.5：实现确定性动作门

1. 扩展 `actionCancellationIntegration.test.js`，覆盖四种动作和取消。
2. DATA_GAP memo/todo fixture 必须包含补证或条件式目的，普通买卖金额建议不能伪装成 todo。
3. ledger fixture 必须来自用户消息中的既成交易事实；模型推测的交易不得通过。
4. 正式复盘与 `DEGRADED_ATTEMPT` 使用不同记录类型和覆盖规则。
5. RED：旧动作解析只依赖文本/toolType，测试失败。
6. 修改 `actionHandlers.js`、`ActionCard.jsx` 和 pipeline 的动作 gate。
7. GREEN：运行动作集成、pipeline termination 和 runtime acceptance 测试。

### Task 3.6：渲染回答状态与主张审计

1. 在 `renderMarkdown.test.jsx` 新增：
   - `keeps full answer visible when claims are unsupported`
   - `renders collapsed claim audit by default`
   - `shows evidence domain status and invalidators`
2. 在 PortfolioChat 测试中断言顶部状态条显示回答模式和证据状态，但不遮挡正文。
3. RED：结构化审计 UI 不存在。
4. 修改 `renderMarkdown.jsx` 和 `PortfolioChat.jsx`；消费结构化 claim，不从 Markdown 正则反推证据。
5. 复用现有折叠交互和无障碍属性；键盘可展开，触摸目标至少 44×44px。
6. GREEN：

```powershell
rtk npx vitest run src/test/renderMarkdown.test.jsx src/test/portfolioChatRuntimeAcceptance.test.js --no-file-parallelism --maxWorkers=1
```

### Task 3.7：验证通用/个性化路由边界

1. 在 `contextRoutingSemantics.test.js` 锁定：普通市场问题不注入持仓；明确“我的持仓/组合/基金/金额/怎么操作”才进入个性化。
2. 断言通用回答即使缺个人数据也不标为 evidence failure。
3. RED：如当前路由仍过度注入或降级，测试失败。
4. 对 `context-router.js` 做最小修正；不得扩张触发词到含混问句。
5. GREEN：运行 context routing 和 runtime acceptance 测试。

## 7. 阶段验收场景

1. 次要市场证据缺失，回答正文完整且无关 claim 仍 SUPPORTED。
2. 精确金额缺证，正文可见、主张审计明确、无 ledger/买入动作。
3. If-Then 情景包含成立条件和失效条件。
4. DATA_GAP 生成补证 todo，确认和取消均正确。
5. 用户明确说“我已经买入1000元”可生成待确认 ledger；“建议买入1000元”不可生成。
6. 格式修复失败后正文仍存在、动作为空。
7. 正式复盘不被 `DEGRADED_ATTEMPT` 覆盖。

## 8. 验证命令

```powershell
rtk npx vitest run src/test/systemPrompt.test.js src/test/answerContract.test.js src/test/chatPipelineTermination.test.js src/test/actionCancellationIntegration.test.js src/test/renderMarkdown.test.jsx src/test/contextRoutingSemantics.test.js src/test/portfolioChatRuntimeAcceptance.test.js --no-file-parallelism --maxWorkers=1
rtk npm run build
rtk npm run lint:llm:regression
rtk npm run lint:llm:diff
rtk git diff --check
```

## 9. 出口门

- `PortfolioChat.jsx` 不再因缺证删除已生成正文。
- 每个 claim 的支持状态由结构化 evidenceRefs 决定。
- DATA_GAP 下 memo/todo 可用，ledger 和正式复盘仍严格受控。
- 一次格式修复不能改变原文或新增结论。
- 定向自动化达到 `GREEN_FOCUSED`；真实 Provider 响应留到 Part 7。

## 10. 回退

结构化 schema/UI 可通过功能开关回退为“完整正文 + 无动作 + 未验证状态”。禁止回退到内容删除正则。动作 gate 故障时采取 fail-closed：保留正文、清空动作。

## 11. 建议提交边界

仅在用户授权后：

```text
feat(ai): add structured claim evidence contract
fix(ai): preserve answers while gating persistence actions
feat(chat): render claim evidence audit
```

## 12. Part 3 实际执行记录（2026-08-24）

本节记录本阶段真实执行的 RED/GREEN 证据；测试通过不等同于真实 Provider、浏览器、Firebase、Worker 或部署验收。

| Task | RED（先测） | GREEN（最小实现后） |
|---|---|---|
| 3.1 Prompt 不确定性框架 | `systemPrompt.test.js` 首次因缺少“已知事实/数据盲区/If-Then/失效条件/下一步验证/序数置信等级”合同失败；补充数字概率禁令后再次收紧断言。 | `systemPrompt.test.js`：15/15；保留 Token 估算日志。 |
| 3.2 answer contract validator | `answerContract.test.js` 首次因 `answer-contract.js` 不存在而失败。 | `answerContract.test.js`：8/8；结构化 evidenceRefs、claim 支持状态、动作来源主张和原文字节保持通过。 |
| 3.3 schema-only repair | 修复测试首次把“新增 claims”误判为 `REPAIRED_ONCE`，暴露需要与原合同比较的边界。 | `answer-contract.js` 与 pipeline 集成；一次修复上限、内容改变/新增主张/重试回退均保留原文并清空动作；相关 contract + pipeline：43/43。 |
| 3.4 完整正文不可变 | 旧 pipeline 测试确认原 `sanitizeDependentUnsafeConclusions` 会删除/改写正文，否定句金额场景先失败。 | 删除后置删行/打码职责；正文逐字可见，证据问题仅进入结构化审计/诊断；`chatPipelineTermination.test.js`：35/35。 |
| 3.5 确定性动作门 | DATA_GAP memo/todo/ledger/review 四类 fixture 首次 4 项失败，旧逻辑未按结构化证据与动作来源拦截。 | `actionCancellationIntegration.test.js`：16/16；DATA_GAP 仅允许补证/条件式 MEMO/TODO，LEDGER 仅用户既成事实且需确认，正式复核与 `DEGRADED_ATTEMPT` 分离；结构化 `ANSWER` 在 OCR 回写路径保持原文与合同。 |
| 3.6 回答状态与主张审计 | 结构化主张审计按钮不存在；PortfolioChat 公开运行时先只能得到字符串。 | `renderMarkdown.test.jsx`：4/4；PortfolioChat runtime：20/20；状态条不遮正文，审计默认折叠、键盘可用、触摸目标至少 44px，并通过 `core.js` 传输合同。 |
| 3.7 通用/个性化路由边界 | 新增的个人市场请求边界测试对旧路由 3 项失败：含“我的组合/基金/持仓”仍会被轻量通用路由命中。 | `context-router.js` 仅增加明确个人对象/“怎么操作”的排除边界；通用市场问题不注入持仓且不因缺个人数据变成 evidence failure；`contextRoutingSemantics.test.js`：11/11。 |

### 12.1 阶段出口门

- 定向 7 文件串行 Vitest：109 passed。
- 全量串行 Vitest：110 files，747 passed，1 skipped（748 tests）；仅有 jsdom `window.scrollTo` 未实现提示。
- `npm run build`：通过；存在 Vite chunk size warning，不影响构建退出码。
- `npm run build:worker`：通过。
- `npm run lint:llm:regression`：通过（基线既有 4 files / 6 errors，未新增回归）。
- `npm run lint:llm:diff`：通过（42 changed files，added-line errors=0）。
- 相关文件 ESLint：代码规则执行结果仍包含既有债务：`PortfolioChat.jsx` 3 个 `no-unused-vars`，`renderMarkdown.jsx` 8 个 `no-useless-escape`、3 个 `no-unused-vars`、2 个 `react-refresh/only-export-components`；未在本阶段扩大范围修复，LLM regression/diff 已证明无新增规则错误。
- `git diff --check`：通过。

### 12.2 未验证与边界

### 12.3 Provider answer-contract 可达性复核（2026-08-25）

主审发现：`buildAnswerContractSchema()` 原先仅存在于合同定义与测试，OpenAI-compatible/Gemini adapter 未把结构化输出约束接入真实请求，也未在 adapter 公共解析边界消费合同；因此真实 Provider 返回合同 JSON 时可能把 raw JSON 当作正文，普通文本也无法稳定形成 `UNSUPPORTED` 合同。该项属于本阶段生产可达性修复，允许路径新增 `src/utils/ai/adapters/openai.js`、`src/utils/ai/adapters/gemini.js` 与 `src/test/providerAnswerContract.test.js`；不扩展到真实 Provider 联调，外部兼容性仍留 Part 7。

### 12.4 Provider 接线单元 RED/GREEN 执行记录（2026-08-25）

| 单元 | RED（先测） | GREEN（最小实现后） |
|---|---|---|
| Provider request contract | 新增 `src/test/providerAnswerContract.test.js` 后，OpenAI/Gemini 请求缺少 `response_format`/`responseSchema`，adapter 无 `parseAnswerContract`，9/9 失败 | OpenAI 直连使用 `json_schema`，DeepSeek/SiliconFlow/自定义兼容端点使用 `json_object`，Gemini 使用 `application/json` + Gemini schema；新增 adapter 测试 11/11 通过 |
| Provider response parsing | 合法合同 JSON 被 `parseText` 原样返回，普通 Markdown 没有合同回退 | OpenAI/Gemini adapter 均只将合法合同的 `content` 作为正文；普通 Markdown 与非法合同原文逐字保留，并回退 `UNSUPPORTED`、清空动作 |
| Pipeline/core reachability | 0 claims/0 actions 的 `answerContract` 经过 `core.js` 会退回字符串，无法进入 PortfolioChat 持久化 | `core.js` 保留 `ACTION_REQUIRED` 优先级，并对任何存在的 `answerContract` 返回 `ANSWER`；OpenAI/Gemini shaped pipeline 与 PortfolioChat runtime 回归通过 |

本次复核验证：Part 3 定向 8 文件 121/121 通过；全量串行 Vitest 111 文件、759 passed、1 skipped、0 failed；app build、Worker build、`lint:llm:regression`、`lint:llm:diff`、相关文件 ESLint 与 `git diff --check` 均通过。真实 Provider 端点、登录态浏览器、Firebase/Firestore、Worker 生产部署仍未验证。

- 尚未进行真实 Gemini/DeepSeek/OpenAI/SiliconFlow Provider 端点联调。
- 尚未进行登录态浏览器交互、真实 Firebase/Firestore 写入、Cloudflare Worker 生产部署或权限验收。
- Part 4 的 reasoning 持久化不属于本阶段，不能以本阶段的回答合同传输声称已完成。
