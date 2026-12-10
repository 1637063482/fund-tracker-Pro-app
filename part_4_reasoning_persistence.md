# Part 4 — Reasoning 独立持久化与兼容渲染

状态：`GREEN_FOCUSED`  
依赖：Part 3 回答合同和 UI 状态结构冻结  
阻塞后继：Part 7 浏览器与 Provider 验收  
对应决策：Q3、Q13、Q21、Q28、Q41

## 1. 阶段目标

把模型 reasoning 从回答 Markdown/HTML 中拆出，作为消息的独立字段持久化；保持默认折叠、刷新后不丢失、切换会话不串线，同时保证 reasoning 不进入下一轮模型历史、分享或 PDF。

## 2. 当前耦合点

当前实现需要被测试锁定后替换：

```text
src/utils/ai/core.js
  -> 从 provider/pipeline 取得 reasoning
  -> 把 reasoning 拼成“AI 深度多轮思考过程”HTML
  -> 与 accumulatedContent 合并

src/utils/renderMarkdown.jsx
  -> 用正文开头正则识别 thinking div
  -> 渲染 CollapsibleThink
```

问题不是折叠 UI 本身，而是 reasoning 被当成正文保存，导致持久化、历史回灌和导出边界只能靠字符串清洗维持。

## 3. 新消息合同

新 assistant 消息最小结构：

```text
role: assistant
content: string
reasoning: string | null
answerContract: object | null
pendingActions: array
createdAt: timestamp
```

约束：

1. `content` 永远不包含系统生成的 thinking HTML。
2. `reasoning` 保存 provider 返回的独立字段；空白归一为 null。
3. `answerContract.claims` 与 reasoning 无关，不能从 reasoning 推导持久化动作。
4. 下一轮 provider history 只包含允许的 `role/content`，明确删除 reasoning、answerContract 和内部审计元数据。
5. 旧消息不批量写回 Firestore；读取时惰性识别旧 thinking block。

## 4. 允许修改路径

```text
src/utils/ai/core.js
src/utils/ai/context/history.js
src/utils/conversationMeta.js
src/components/Chat/PortfolioChat.jsx
src/utils/renderMarkdown.jsx
src/test/conversationMeta.test.js
src/test/renderMarkdown.test.jsx
src/test/contextRoutingSemantics.test.js
src/test/portfolioChatRuntimeAcceptance.test.js
```

## 4a. 真实生产路径扩展边界（Part 4）

本 Part 允许最小扩展 `src/components/Chat/actionHandlers.js`：OCR/ActionCard 确认流通过该文件的 `appendAiReply` 接收 `chatWithPortfolioAI` 结果；若不透传 `reasoning`，该实际生产路径会把独立思考字段丢失。扩展仅限于 assistant reply 的 `reasoning` 透传，保留既有 `answerContract`/`pendingActions` 语义，不修改其它动作或 Provider 实现。

如 provider adapter 不能分别返回 text/reasoning，只允许修改实际受影响的 adapter，并必须先在本 Part 补充对应测试和路径说明。

## 5. TDD 实施步骤

### Task 4.1：锁定新消息的序列化合同

1. 在 `conversationMeta.test.js` 新增 `persists content and reasoning as separate assistant fields`。
2. fixture 包含正文、reasoning、claims 和 pendingActions。
3. 断言保存并重新读取后字段逐项相等，reasoning 不出现在 content。
4. RED：当前消息把 thinking block 内嵌到 content，测试失败。

### Task 4.2：停止 core 拼接 thinking HTML

1. 修改 `src/utils/ai/core.js` 返回结构化 `{ content, reasoning, pendingActions, answerContract }`。
2. 删除把 reasoning 转成 `<div>` 并前置到 accumulatedContent 的生产逻辑。
3. 保留 provider 返回 `<think>...</think>` 的兼容解析，但解析结果必须分别进入 reasoning/content。
4. GREEN：

```powershell
rtk npx vitest run src/test/conversationMeta.test.js src/test/portfolioChatRuntimeAcceptance.test.js --no-file-parallelism --maxWorkers=1
```

### Task 4.3：持久化并防止会话串线

1. 在 PortfolioChat 相关测试新增 `stores reasoning on the pending conversation only`。
2. 模拟发送后立即切换会话，断言 `activeConvIdRef` 与 `pendingConvIdRef` 仍把回答/reasoning 写入原会话。
3. RED：如 reasoning 仍只存在渲染字符串或写入活动会话，测试失败。
4. 修改 `PortfolioChat.jsx` 和 `conversationMeta.js` 的消息保存/加载路径。
5. GREEN：运行 conversation/runtime acceptance 测试。

### Task 4.4：阻断 provider history 回灌

1. 在 `contextRoutingSemantics.test.js` 新增 `strips reasoning and internal audit metadata from provider history`。
2. fixture 同时包含新结构消息和旧 thinking HTML 消息。
3. 断言 provider 请求仅包含清洗后的 role/content；不含 reasoning 文本、thinking 标题、claims、evidenceRefs 或 action gate。
4. RED：旧 history 清洗只能处理部分 HTML 噪音或新字段被展开。
5. 修改 `src/utils/ai/context/history.js`，使用字段白名单构造历史，不做对象整体透传。
6. GREEN：

```powershell
rtk npx vitest run src/test/contextRoutingSemantics.test.js src/test/conversationMeta.test.js --no-file-parallelism --maxWorkers=1
```

### Task 4.5：结构化折叠渲染

1. 在 `renderMarkdown.test.jsx` 新增 `renders explicit reasoning in collapsed panel without parsing content`。
2. 断言默认折叠、按钮有 `aria-expanded=false`、展开后显示 reasoning、正文始终可见。
3. RED：renderer 只接受内嵌 thinking block。
4. 修改 `renderMarkdown.jsx` 和 PortfolioChat 调用，显式传入 reasoning。
5. 继续复用现有 `CollapsibleThink` 视觉与交互；不复制第二套折叠组件。
6. GREEN：运行 renderer 和 runtime acceptance 测试。

### Task 4.6：惰性兼容旧消息

1. 新增 `renders legacy embedded thinking without rewriting stored message`。
2. 读取旧 `### 🧠 AI...<div>` 格式时，内存中拆分显示；保存动作不能修改原始 Firestore 文档。
3. 新消息必须只走显式 reasoning 字段，不能继续生成旧格式。
4. GREEN：运行 renderer、conversation meta 和 history 测试。

### Task 4.7：排除分享和 PDF

1. 在现有导出测试或 `renderMarkdown.test.jsx` 新增 `excludes reasoning from share and print output`。
2. 断言导出包含正文和用户可见的主张审计摘要，不包含 reasoning 原文。
3. RED：旧 content 内嵌模式会把 thinking block 带入导出。
4. 修改 PortfolioChat 的分享/PDF 数据构造，只选择允许字段。
5. GREEN：运行导出相关测试和 renderer 测试。

## 6. 阶段验收场景

1. 新回答默认折叠 reasoning；展开、关闭、再次展开内容不丢失。
2. 刷新页面后 reasoning 仍存在。
3. 发送后切换对话，回复和 reasoning 均进入原会话。
4. 下一轮请求 payload 不含 reasoning。
5. 旧消息仍能折叠显示，但 Firestore 未发生批量改写。
6. 分享和 PDF 不包含 reasoning。
7. 关闭 reasoning 展示不影响正文或 claim audit。

## 7. 验证命令

```powershell
rtk npx vitest run src/test/conversationMeta.test.js src/test/renderMarkdown.test.jsx src/test/contextRoutingSemantics.test.js src/test/portfolioChatRuntimeAcceptance.test.js --no-file-parallelism --maxWorkers=1
rtk npm run build
rtk git diff --check
```

## 8. 出口门

- 新消息中 content/reasoning 物理分离。
- history 使用字段白名单且测试证明 reasoning 不回灌。
- 新旧消息、刷新、切会话、导出均有自动化覆盖。
- 达到 `GREEN_FOCUSED`；真实 Provider 对 reasoning 字段的差异留到 Part 7。

## 9. 回退

若结构化 reasoning UI 出错，回退为“正文正常显示、reasoning 暂不展示”，但仍保持字段分离和 history 过滤。禁止回退到把 reasoning 拼回正文。

## 10. 建议提交边界

仅在用户授权后：

```text
refactor(chat): persist reasoning outside answer content
fix(chat): exclude reasoning from history and exports
```

## 11. 执行证据（2026-08-25）

- 基线：分支 `feat/llm-data-audit-remediation`，起始 HEAD `d120d2eb9b91baa9199477c810b2e0a03bf62190`，工作树干净；未读取、修改、测试、暂存或删除 `.local-backups/fundtracker-draft-backup-2026-08-18.json`。
- RED：新增行为测试首次运行 `5 failed / 45 passed`；失败分别锁定 core 将 reasoning 拼成 thinking HTML、renderer 无显式 reasoning seam、旧 thinking 进入正文/PDF、持久化保留内部审计元数据。
- GREEN focused：`rtk npx vitest run src/test/conversationMeta.test.js src/test/renderMarkdown.test.jsx src/test/contextRoutingSemantics.test.js src/test/portfolioChatRuntimeAcceptance.test.js --no-file-parallelism --maxWorkers=1`，`4 files / 50 passed`。
- 全量串行：`rtk npx vitest run --no-file-parallelism --maxWorkers=1`，`111 files / 765 passed / 1 skipped (766 tests)`，exit 0；仅既有 jsdom `Window.scrollTo()` not implemented 输出。
- 构建：`rtk npm run build` 成功，Vite 转换 1876 modules；仅既有 chunk size warning。
- lint：`rtk npm run lint` exit 1（全仓 465 errors / 7 warnings），为既有 android bundle、`_patch-pchat.mjs`、hooks/UI/worker/test 规则噪音；changed-path lint 仅报告 `PortfolioChat.jsx` 既有 3 个 unused-vars 与 `renderMarkdown.jsx` 既有 13 个规则问题，本 Part 新增行无 lint 报错。
- `rtk git diff --check`：通过。
- 未做真实 Provider、浏览器/Firebase、Firestore、Worker 或部署验证；按 Part 7 留置。
