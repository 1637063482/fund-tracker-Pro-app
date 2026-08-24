# Part 3 — 完整回答、主张证据审计与动作安全门

状态：`PLANNED`  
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
```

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
