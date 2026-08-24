# Part 0 — 实施基线、边界与证据账本

状态：`PLAN_VERIFIED`  
总纲：`INVESTMENT_ASSISTANT_IMPLEMENTATION_PLAN.md`  
前置依赖：Q1–Q48 已签署  
后续依赖方：Part 1–Part 7

## 1. 本阶段目标
在不改业务行为的前提下，冻结实施候选基线、识别用户既有修改、建立每个 Part 的证据记录规则，并验证总纲中的路径和数据边界仍与当前 checkout 一致。
本阶段结束时必须能回答：

1. 实施从哪个 branch、HEAD、merge-base 开始？
2. 哪些 dirty paths 是用户既有修改，哪些是本计划产生的文档？
3. 哪些外部验证尚未执行，不能被自动化测试替代？
4. Part 1–Part 7 各自允许修改哪些文件、如何回退？

## 2. 不在本阶段做的事

- 不修改 `src/`、`scripts/`、Firestore Rules 或 Worker 业务代码。
- 不暂存、提交、推送、部署或清理用户文件。
- 不运行真实 Provider 请求，不使用真实交易数据。
- 不把历史验收文档中的旧 SHA 当成当前候选证据。

## 3. 已冻结产品边界
- 产品是投资决策支持助手，不接真实交易执行。
- LLM 正文不得因缺证被删除；证据审计和持久化动作门必须分离。
- `f136–f140` 不得解释为 Northbound。
- `MAIN_FUND_FLOW` 第一阶段仅表示上证指数、东方财富口径、方向性上下文。
- 官方 `NORTHBOUND_DAILY_TURNOVER` 保留为“互联互通成交活跃度”，不得表达资金方向。
- Archive V2 与普通聊天动态注入是两条独立数据路径。
- 自动化、登录态浏览器、真实 Provider、Firestore、Worker、代理和部署分别报告。

## 4. 工作树保护清单
开始实施前执行并保存完整输出：

```powershell
rtk git branch --show-current
rtk git rev-parse HEAD
rtk git rev-parse --short=12 HEAD
rtk git merge-base main HEAD
rtk git status --short
rtk git diff --stat
rtk git diff --cached --stat
rtk git log --oneline --decorate main..HEAD
```

当前实施冻结基线：

```text
branch = feat/llm-data-audit-remediation
head_full = e8780e354a0b3344d591a3b728501dcf894a4c10
head_short = e8780e354a0b
merge_base_main = d321069f120c320bdef7c41acc45d5513b2b74e7
range_commit_count = 164
staging_status = CLEAN (0 files staged)
```

实施开始时重新执行命令并记录新基线。

### 4.1 已知用户工作树
以下 15 个路径在拆分计划之前已经是 modified，属于用户既有修改，实施者必须先阅读相关 diff，再对重叠文件做最小补丁，严禁覆盖、reset 或清理：

```text
docs/ai/NORTHBOUND_FIELD_CONTRACT.md
src/test/chatPipelineTermination.test.js
src/test/contextRoutingSemantics.test.js
src/test/marketData.test.js
src/test/marketSnapshotStatus.test.js
src/test/marketToolProxyFreshness.test.js
src/test/portfolioChatRuntimeAcceptance.test.js
src/test/systemPrompt.test.js
src/utils/ai/context-router.js
src/utils/ai/market-data.js
src/utils/ai/market-snapshot.js
src/utils/ai/orchestrator.js
src/utils/ai/pipelines/chat-pipeline.js
src/utils/ai/prompts/system.js
src/utils/ai/tools/handlers.js
```

以下用户备份保持只读，不纳入应用、测试 fixture、格式化或清理：

```text
fundtracker-draft-backup-2026-08-18.json
```

## 5. 任务拆分

### Task 0.1：验证总纲与分册完整性
跨平台（Windows PowerShell 兼容）执行命令：
1. 运行 `rtk rg --files -g "part_*.md"`，预期恰好列出 Part 0–Part 7 八个文件（退出码 `0`）。
2. 运行 `rtk rg -n "BLOCKED_BY_OWNER_DECISIO[N]" -g "INVESTMENT_ASSISTANT_IMPLEMENTATION_PLAN.md" -g "part_*.md" .`，预期无命中（退出码 `1` 为预期成功）。
3. 运行 `rtk rg -n "T[B]D|待[补]|稍后[填]写|类似上[一]步|implement late[r]" -g "INVESTMENT_ASSISTANT_IMPLEMENTATION_PLAN.md" -g "part_*.md" .`，预期无命中（退出码 `1` 为预期成功）。
4. 运行 `rtk rg -n "T[O]DO" -g "part_*.md" .`，预期退出码 `0`，且只允许命中 Part 3 的待办动作枚举和动作矩阵（这里命中的是产品动作类型，不是计划占位符）。
5. 逐个核对 Part 的入口门、出口门、RED/GREEN 命令、回退边界和后继依赖。

### Task 0.2：冻结路径所有权

1. 为每个 Part 建立“允许修改路径”清单；实施时超出清单必须先更新相应 Part 计划并解释原因。
2. 对当前 dirty path 使用 `rtk git diff -- <exact-path>` 阅读重叠修改。
3. 禁止使用 `git reset --hard`、`git checkout --`、全局 stash 或递归清理。
4. 若后续获准暂存，只能 `git add -- <exact-paths>`，然后运行 `rtk git diff --cached --check`。

### Task 0.3：建立证据等级
每个 Part 的完成报告使用以下固定等级：

```text
PLAN_VERIFIED       = 计划路径、命令和依赖已审阅
RED_CONFIRMED       = 新测试因目标行为缺失而失败
GREEN_FOCUSED       = 定向测试通过
GREEN_FULL          = 全量测试与构建通过
BROWSER_ACCEPTED    = 登录态本地浏览器场景通过
EXTERNAL_ACCEPTED   = 真实 Provider/Firestore/Worker/代理通过
DEPLOYED            = 已记录部署目标、候选 SHA 和部署 SHA
```

禁止从较低等级推断较高等级。例如 `GREEN_FULL` 不代表 `EXTERNAL_ACCEPTED` 或 `DEPLOYED`。

### Task 0.4：验证当前关键路径
只读追踪并记录符号位置：

1. 对话链路：
```text
PortfolioChat
  -> chatWithPortfolioAI
  -> orchestratorChat
  -> ContextManager / wrapper / history
  -> ToolRegistry / ToolResultChannel / chat pipeline
  -> provider adapter
```

2. 归档链路（区分采集与 Archive V2 正式存储）：
```text
采集入口：
App.jsx
  -> fetchArchiveSnapshot / archiveDataFetcher

Archive V2 正式处理与存储：
App.jsx
  -> dataArchiveV2/quality
  -> dataArchiveV2/repository.saveOfficialArchive
  -> dataArchiveV2/firestoreStore
  -> artifacts/{appId}/users/{userId}/data_archive_days
  -> {dayKey}/versions/{versionId}/records/{recordId}

旧版/兼容路径（只读兼容，非 Archive V2 完整链路）：
src/services/dataArchive.js -> data_archive_days/{dayKey}/records
```

命令：
```powershell
rtk rg -n "chatWithPortfolioAI|orchestratorChat|runChatPipeline|ToolRegistry|ToolResultChannel" src
rtk rg -n "archiveDataFetcher|saveOfficialArchive|getUserArchiveBasePath|data_archive_days|effectiveAvailableAt" src/services src/components/DataArchive
```

若路径已变化，先修订所有受影响 Part，再进入编码。

## 6. 阶段验证

```powershell
rtk git diff --check
rtk git status --short
rtk rg -n "PLAN_VERIFIED|RED_CONFIRMED|GREEN_FOCUSED|GREEN_FULL|BROWSER_ACCEPTED|EXTERNAL_ACCEPTED|DEPLOYED" part_0_execution_baseline.md
```

预期：只有计划文档属于本阶段新增；业务代码、测试、暂存区、提交和部署状态不变。

## 7. 出口门
- 八个 Part 文件存在且互相引用正确。
- 新基线已经重新采集，dirty path 所有权明确。
- 总纲和各 Part 不含未签署 owner 决策。
- 候选证据等级定义被后续所有 Part 复用。
- 用户备份仍为只读、未被纳入代码路径。

## 8. 回退

本阶段只创建/修改计划文档。若拆分结构需重做，只回退 `part_*.md` 和总纲中的分册索引；不得触碰任何既有业务修改或用户备份。

## 9. 建议提交边界

仅在用户明确授权提交后，可单独提交计划：

```text
docs(plan): split investment assistant implementation phases
```

---

## 10. 实际执行记录（2026-08-24）

- **执行时间与时区**：`2026-08-24 19:30:00+09:00` (JST / UTC+9)
- **Branch**：`feat/llm-data-audit-remediation`
- **完整 HEAD SHA**：`e8780e354a0b3344d591a3b728501dcf894a4c10`
- **短 HEAD SHA**：`e8780e354a0b`
- **Main Merge-Base**：`d321069f120c320bdef7c41acc45d5513b2b74e7`
- **main..HEAD Commit 数量**：`164`
- **暂存区状态**：干净（0 files staged）

### 10.1 工作树分类
以下数量和路径是 Part 0 启动时冻结的历史快照；进入 Part 1 后新增或修改文件属于预期演进，不应回写覆盖这份基线。

- **用户既有 Modified 文件（15 个）**：
  1. `docs/ai/NORTHBOUND_FIELD_CONTRACT.md`
  2. `src/test/chatPipelineTermination.test.js`
  3. `src/test/contextRoutingSemantics.test.js`
  4. `src/test/marketData.test.js`
  5. `src/test/marketSnapshotStatus.test.js`
  6. `src/test/marketToolProxyFreshness.test.js`
  7. `src/test/portfolioChatRuntimeAcceptance.test.js`
  8. `src/test/systemPrompt.test.js`
  9. `src/utils/ai/context-router.js`
 10. `src/utils/ai/market-data.js`
 11. `src/utils/ai/market-snapshot.js`
 12. `src/utils/ai/orchestrator.js`
 13. `src/utils/ai/pipelines/chat-pipeline.js`
 14. `src/utils/ai/prompts/system.js`
 15. `src/utils/ai/tools/handlers.js`
- **Untracked 文件分类（10 个）**：
  - **用户受保护备份（1 个）**：`fundtracker-draft-backup-2026-08-18.json`
  - **计划与分册文档（9 个）**：
    - `INVESTMENT_ASSISTANT_IMPLEMENTATION_PLAN.md`（总纲）
    - `part_0_execution_baseline.md`（Part 0）
    - `part_1_wealth_goal.md`（Part 1）
    - `part_2_main_fund_flow.md`（Part 2）
    - `part_3_answer_evidence_and_actions.md`（Part 3）
    - `part_4_reasoning_persistence.md`（Part 4）
    - `part_5_evidence_recovery_and_telemetry.md`（Part 5）
    - `part_6_archive_v2_and_vr.md`（Part 6）
    - `part_7_acceptance_and_release.md`（Part 7）

### 10.2 备份文件 SHA-256 基线与说明
- **当前计算 Hash**：`6EA12005DC4E7261940251804A5FC4C28BBC24774E33D5BD0D3AC641E9D8BD4A`
- **审计记录**：
  - 由于没有 Part 0 执行前的备份历史 hash 记录，无法追溯证明此前从未被修改；
  - 该 hash 正式冻结为 **Part 1 启动基线**；
  - Part 1 结束时将再次计算并严格比较；
  - 严禁将单次基线 hash 误报为“前后不变”的证明。

### 10.3 Task 0.1–0.4 审计命令与结论
1. `Task 0.1`：
   - `rtk rg --files -g "part_*.md"` $\rightarrow$ 退出码 `0`，列出全部 8 个分册文档。
   - `rtk rg -n "BLOCKED_BY_OWNER_DECISIO[N]" -g "INVESTMENT_ASSISTANT_IMPLEMENTATION_PLAN.md" -g "part_*.md" .` $\rightarrow$ 退出码 `1`（0 命中，无未决 owner 决策）。
   - `rtk rg -n "T[B]D|待[补]|稍后[填]写|类似上[一]步|implement late[r]" -g "INVESTMENT_ASSISTANT_IMPLEMENTATION_PLAN.md" -g "part_*.md" .` $\rightarrow$ 退出码 `1`（0 命中，无模糊占位符）。
   - `rtk rg -n "T[O]DO" -g "part_*.md" .` $\rightarrow$ 退出码 `0`，仅命中 Part 3 产品动作枚举 `MEMO | T[O]DO | LEDGER | REVIEW` 及动作矩阵行。
2. `Task 0.2`：
   - 阅读 15 个既有 dirty path 的完整 diff，确认未执行破坏性操作；限定 Part 1–7 各自修改边界。
3. `Task 0.3`：
   - 固化 7 级证据等级定义，禁止由低等级推断高等级。
4. `Task 0.4`：
   - 校验符号位置：`chatWithPortfolioAI`、`orchestratorChat`、`runChatPipeline`、`ToolRegistry`、`ToolResultChannel` 链路完整；
   - 校验归档路径：明确区分采集入口（`archiveDataFetcher`）与 Archive V2 正式处理/存储链路（`dataArchiveV2/repository.saveOfficialArchive` $\rightarrow$ `firestoreStore` $\rightarrow$ `artifacts/{appId}/users/{userId}/data_archive_days/{dayKey}/versions/{versionId}/records/{recordId}`），确认 `dataArchive.js` 仅为兼容路径。

### 10.4 证据状态汇总
- **已验证项（VERIFIED）**：基线环境已冻结；15 个既有修改与 1 个备份文件受保护；总纲与分册计划无占位符；代码链路符号核对无漂移。
- **未验证项（UNVERIFIED）**：Part 2–Part 6 业务代码与测试（待各 Part 串行 TDD 验证）；本地登录态浏览器端到端交互（待 Task 7.4）。Part 1 的后续状态记录在 `part_1_wealth_goal.md`，不回写本历史基线。
- **外部阻塞项（BLOCKED_EXTERNAL_ACCEPTANCE）**：真实四 Provider 生产连通性；生产 Firestore Rules 与正式数据写入；Cloudflare Worker / 代理生产部署。

### 10.5 出口门结论
**Part 0 已达成所有出口门要求，状态正式确认为 `PLAN_VERIFIED`。**
