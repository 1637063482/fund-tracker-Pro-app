# Part 7 — 全链路验收、证据封装与发布门

状态：`IN_PROGRESS`（Part 7A 自动化/静态证据已记录；Part 7B browser=`PARTIAL`；Part 7B Firestore 本地=`EMULATOR_ACCEPTED_LOG_SAFE / BLOCKED_EXTERNAL_ACCEPTANCE`；生产/真实外部验收仍阻塞）  
依赖：Part 1–Part 6 分别达到 `GREEN_FOCUSED`  
后继：仅在额外授权后提交、推送或部署  
对应目标：把右下角投资对话组件交付为可信的投资决策分析助手

## 1. 阶段目标

对同一候选代码执行定向自动化、全量自动化、登录态本地浏览器、真实 Provider、测试 Firestore、Worker/代理和发布前审计；每层分别记录证据，任何一层不能代替另一层。

## 2. 候选证据目录

本阶段允许新增：

```text
artifacts/investment-assistant-remediation-2026-08-24/manifest.json
artifacts/investment-assistant-remediation-2026-08-24/automated.md
artifacts/investment-assistant-remediation-2026-08-24/browser.md
artifacts/investment-assistant-remediation-2026-08-24/providers.md
artifacts/investment-assistant-remediation-2026-08-24/firestore.md
artifacts/investment-assistant-remediation-2026-08-24/worker-proxy.md
```

所有日志必须脱敏。禁止保存 API key、登录密码、真实持仓金额、问题全文、reasoning、raw tool payload 或用户备份内容。

`manifest.json` 必须记录：branch、candidate HEAD、merge-base、dirty path 摘要、测试命令、各证据文件 hash、部署状态。旧 SHA 的 artifact 只能作为历史参考。

## 3. 文档同步路径

```text
docs/ai/NORTHBOUND_FIELD_CONTRACT.md
docs/ai/VR_HISTORY_SOURCE_DECISION.md
docs/ai/LLM_RUNTIME_ACCEPTANCE.md
docs/ai/LLM_DATA_REMEDIATION_MATRIX.md
docs/data-archive/DATA_ARCHIVE_V2_SPEC.md
INVESTMENT_ASSISTANT_IMPLEMENTATION_PLAN.md
part_0_execution_baseline.md ... part_7_acceptance_and_release.md
```

## 4. 实施步骤

### Task 7.1：冻结候选 SHA 和 diff

1. 执行：

```powershell
rtk git branch --show-current
rtk git rev-parse HEAD
rtk git merge-base main HEAD
rtk git status --short
rtk git diff --stat
rtk git diff --check
```

2. 把完整 SHA 写入 manifest；不得使用实施开始前的 `e8780e354a0b` 代替最终候选。
3. 确认 `.local-backups/fundtracker-draft-backup-2026-08-18.json` 未被修改、引用、暂存或复制进 artifact，并核对冻结的 SHA-256。
4. 如 diff 中存在本计划以外的用户修改，在 manifest 标为 pre-existing，不声称由本任务验证其业务含义。

### Task 7.2：执行定向自动化门

运行：

```powershell
rtk npx vitest run src/test/wealthGoal.test.js src/test/targetAmountSemantics.test.js src/test/mainFundFlowEvidence.test.js src/test/answerContract.test.js src/test/chatPipelineTermination.test.js src/test/actionCancellationIntegration.test.js src/test/renderMarkdown.test.jsx src/test/conversationMeta.test.js src/test/evidenceRecovery.test.js src/test/evidenceTelemetry.test.js src/test/archiveHistoryTool.test.js src/test/marketSnapshotStatus.test.js src/test/dataArchiveV2Certification.test.js src/test/portfolioChatRuntimeAcceptance.test.js --no-file-parallelism --maxWorkers=1
```

要求：

- 先保存每个 Part 的 RED 证据，再保存最终 GREEN 输出。
- 记录文件数、测试数、通过、失败、跳过和退出码。
- 如果测试错误而不是目标断言失败，修复测试环境后重新确认 RED。
- 重跑不能覆盖第一次失败；在 automated.md 中记录原因和修复。

### Task 7.3：执行全量自动化门

```powershell
rtk npx vitest run src/test --no-file-parallelism --maxWorkers=1
rtk npm run build
rtk npm run build:worker
rtk npm run lint:llm:regression
rtk npm run lint:llm:diff
rtk git diff --check
```

Windows 若出现 Vitest `EBADF`，只允许用上述串行参数重跑，并在证据中保留第一次错误。全仓 `npm run lint` 记录既有基线和新增错误差异；不能把既有大量 lint 错误误报成本功能失败，也不能忽略本任务新增错误。

### Task 7.4：执行全仓语义扫描

```powershell
rtk rg -n "f136|f137|f138|f139|f140|northbound|北向|MAIN_FUND_FLOW|sanitizeDependentUnsafeConclusions|reasoning|MISSING_HISTORY_CONTRACT" src docs scripts
```

逐项分类：

- MAIN_FUND_FLOW 合法引用。
- 互联互通成交活跃度合法引用。
- 旧历史隔离/研究说明合法引用。
- 生产错误语义、内容删除或 reasoning 回灌不得存在。

### Task 7.5：登录态本地浏览器验收

使用测试账户和脱敏 fixture，重新打开页面以避免 hot reload/stale Service Worker 误导。至少验证：

1. 普通市场问题不注入持仓；明确“我的组合”才个性化。
2. 主力资金显示“上证指数/东方财富口径/上下文参考”，无北向或全市场误称。
3. 局部缺证时正文完整，claim audit 默认折叠且可展开。
4. 缺证精确金额仍可见，但没有 ledger/买入动作。
5. DATA_GAP memo/todo 可确认和取消。
6. 用户既成交易事实可产生待确认 ledger；模型建议不能。
7. reasoning 默认折叠、刷新后保留、切会话不串线、下一轮 payload 不含 reasoning。
8. 格式修复失败显示 `UNVERIFIED_OUTPUT_FORMAT`，正文保留且动作为空。
9. 取消证据恢复后无后续请求或误导错误。
10. Archive 历史按需调用；VR 在历史不足时明确 MISSING。
11. 移动窄屏、桌面宽屏、亮色、暗色、隐私模式无截断或金额泄露。

在 browser.md 记录浏览器版本、页面地址、candidate SHA、登录方式类别、每个场景结果和脱敏截图文件名。登录态本地通过不代表真实 Provider 或部署通过。

### Task 7.6：真实 Provider 矩阵

对以下配置分别执行同一组脱敏场景：

```text
Gemini
DeepSeek
SiliconFlow
Custom OpenAI-compatible
```

每项记录实际 provider、精确模型名、请求时间、是否返回独立 reasoning、tool call id 行为、schema 修复次数、最终状态和取消行为。不能从 adapter 单元测试推断真实服务兼容。

场景：通用市场问题、个性化组合问题、MAIN_FUND_FLOW 降级、一个工具失败后恢复、schema 格式错误、安全动作门、Archive 历史查询。

缺少测试 key 或真实调用授权时，在 providers.md 写 `BLOCKED_EXTERNAL_ACCEPTANCE`，不得写 PASS。

### Task 7.7：测试 Firestore 与 Rules

使用专用测试用户和脱敏数据验证：

1. conversation 的 content/reasoning/claims 刷新后保持。
2. 其他用户无法读取对话、Archive 或遥测。
3. memo/todo/ledger 均需要用户确认；取消不写入。
4. telemetry 只含白名单字段，30/180 天清理只影响目标集合。
5. Archive reader 只能读 active/eligible 记录，不能写、发布或作废。
6. 旧 `archive-northbound` 只读隔离，不被迁移或删除。

没有 Rules 部署权限时，只能报告 emulator/自动化结果和 `BLOCKED_EXTERNAL_ACCEPTANCE`。

### Task 7.8：Worker 与代理验收

分别记录：

```text
src/worker.js          cfWorkerUrl 路由
src/my-cors-proxy.js   customProxyUrl/CORS 代理
public/sw.js           静态资源缓存
```

验收必须比较源 candidate SHA、实际部署 SHA、路由、鉴权、请求编码和脱敏响应。`npm run build:worker` 只证明可构建，不证明 Cloudflare 已部署。若 Eastmoney 仍返回 520，比较精确代理 URL/revision、headers 和 Service Worker cache，不能直接归因上游。

未获部署授权时不执行部署，只记录 `BLOCKED_EXTERNAL_ACCEPTANCE`。

### Task 7.9：最终产品验收矩阵

| 能力 | 自动化 | 浏览器 | 外部 |
|---|---|---|---|
| 累计收益目标 | 纯函数/Hook/Wrapper | 四态、日期、隐私 | 不需要 |
| MAIN_FUND_FLOW | 字段/符号/归档 | 上证限定、无伪金额 | 实际源和代理 |
| 完整正文 | pipeline/否定句 | 回答不被删除 | 四 Provider |
| 动作门 | action integration | 确认/取消/切会话 | 测试 Firestore |
| reasoning | persistence/history/export | 折叠/刷新/串线 | Provider 字段差异 |
| 证据恢复 | retry/equivalence/abort | 状态与取消 | 实际备用源 |
| 遥测 | schema/retention/rules | 无敏感内容 | 测试 Firestore/Rules |
| Archive/VR | lifecycle/as-of/VR | 历史查询和降级 | 测试 Firestore |

任何单元格缺失都必须明确标记，不允许用同列其他能力的结果代替。

### Task 7.10：发布前审计

1. 检查所有 Part 出口门和 artifact hash。
2. 检查 staged diff 仅含明确路径：

```powershell
rtk git diff --cached --name-only
rtk git diff --cached --check
```

3. 未获暂存授权时保持 staging area 不变。
4. 未获提交、推送或部署授权时停止在 `EXTERNAL_ACCEPTED` 或相应阻塞状态。
5. 获得授权后仍需保证 commit SHA、部署 SHA 和 manifest 一致；不部署未验收的新 commit。

## 5. 发布状态定义

```text
SOURCE_COMPLETE          Part 1–6 定向测试通过
AUTOMATED_ACCEPTED       全量测试/构建/LLM lint/diff check 通过
LOCAL_BROWSER_ACCEPTED   同一候选 SHA 的登录态本地场景通过
EXTERNAL_ACCEPTED        Provider/Firestore/Worker/代理所需项通过
READY_FOR_DEPLOY         已满足发布门，但尚未部署
DEPLOYED                 实际部署 SHA 和路由已确认
```

`READY_FOR_DEPLOY` 和 `DEPLOYED` 必须分开。

## 6. 最终出口门

- 所有 Part 的自动化证据来自同一候选代码。
- 浏览器和外部验收明确记录执行/阻塞状态。
- 正文保留与动作安全同时成立，不能二选一。
- 主力资金、互联互通活跃度、Archive 和 VR 语义无混用。
- 没有 reasoning 回灌或敏感遥测。
- 工作树中的用户备份和既有修改得到保护。
- 用户另行授权前，无提交、推送或部署。

## 7. 回退

按 Part 功能开关和提交边界回退；数据安全优先：

- answer contract 故障：完整正文 + 无动作 + 未验证状态。
- MAIN_FUND_FLOW 故障：MISSING，不恢复错误 Northbound。
- reasoning UI 故障：隐藏 reasoning，不拼回正文。
- recovery/telemetry 故障：关闭对应功能，不阻塞回答。
- Archive reader 故障：MISSING，不读取旧无生命周期数据。

## 8. 建议提交与部署边界

本 Part 不自动提交或部署。只有用户逐项授权后，才能提交验收文档/证据，并按已验收 SHA 发布。

## 9. Part 7A 实际执行记录（2026-08-25）

本次执行仅覆盖 Tasks 7.1–7.4，候选业务代码为 `640b0a887d7cc07a9ea5b560fb194d54c5d7d46d`。冻结时 branch、HEAD、`main` merge-base 和工作树状态已记录；受保护备份只计算 SHA-256，未打开、复制、测试或暂存。

- Task 7.1：`PASS`；merge-base=`d321069f120c320bdef7c41acc45d5513b2b74e7`；备份 hash 与既有 Part 0/1 冻结值一致。
- Task 7.2：`PASS`；定向串行 `14 files / 181 tests passed / 0 skipped`。
- Task 7.3：定向之外的全量串行 `115 files / 832 passed / 1 skipped`，应用构建、Worker 构建、LLM regression/diff 和 diff check 均 exit 0；全仓 lint 仍是既有 `465 errors / 7 warnings = 472 problems` 基线，构建生成的 `.worker-build` 另有 12 条产物错误，未作为业务新增。
- Task 7.4：`FAIL_FINDINGS`；`413 matches in 71 files` 中发现 `src/App.jsx` 退役 Northbound profile/回退仍为当前关键路径，以及 analysis pipeline/shared helper 的 reasoning HTML 回灌。未修改业务代码，详见脱敏 artifact `automated.md`。
- Task 7.5–7.8：`NOT_RUN / BLOCKED_EXTERNAL_ACCEPTANCE`；browser、真实四 Provider、Firestore/Rules、Worker/代理生产验收均不得以本地自动化替代。
- deployment：`NOT_DEPLOYED`；Part 7 仍为 `IN_PROGRESS`，不得标记 `AUTOMATED_ACCEPTED`、`LOCAL_BROWSER_ACCEPTED`、`EXTERNAL_ACCEPTED`、`READY_FOR_DEPLOY` 或 `DEPLOYED`。

## 10. Part 7A rerun（2026-08-25，candidate 7d905d30）

本节追加记录候选业务代码 `7d905d30bc714aab6f7076bfb9b1a9cac93e1fee` 的自动化复核；首次针对 `640b0a887d7cc07a9ea5b560fb194d54c5d7d46d` 的 `FAIL_FINDINGS` 历史记录保留，不覆盖。纠正提交为 `ce10673ea4f7daa22cbc5ea8574cfe2dcecca4cb`（归档当前 Northbound 残留改为 `mainFundFlow` 和受控 fallback）及 `7d905d30bc714aab6f7076bfb9b1a9cac93e1fee`（移除 legacy reasoning HTML 回灌）。

- 定向串行验收：`16 files / 200 passed / 0 failed / 0 skipped`。
- 全量串行 Vitest：`116 files / 836 passed / 1 skipped / 0 failed`；应用构建、Worker 构建、LLM regression/diff 和 diff check 通过。
- 完整 lint：`477 errors / 7 warnings`；排除本轮生成 `.worker-build` 后 `465 errors / 7 warnings`，属于既有基线；生成目录已安全删除。
- 语义门：`PASS`。当前 production archive 使用 `mainFundFlow`/`archive-main-fund-flow`；reasoning 与正文分离；证据缺口按 claim/action 降级；MAIN_FUND_FLOW、legacy Northbound 和独立 `NORTHBOUND_DAILY_TURNOVER` 语义保持隔离；market-snapshot 退役 Northbound MISSING 槽不进入当前 READY/action gate。
- 本轮最高自动化分类为 `AUTOMATED_ACCEPTED`；浏览器、真实 Provider、Firestore/Rules、Worker/代理仍 `NOT_RUN`/`BLOCKED_EXTERNAL_ACCEPTANCE`，deployment=`NOT_DEPLOYED`。

## 11. Part 7B 本地浏览器记录（2026-08-25，candidate business 7d905d30）

本节追加记录登录态本地浏览器 UI 检查，不覆盖第 9、10 节的 Part 7A 历史。候选业务代码仍为 `7d905d30bc714aab6f7076bfb9b1a9cac93e1fee`；Part 7A 证据提交 HEAD 为 `bb2ff870943572b3a40c5f13dce6de64cac3a057`，本次 Part 7B browser evidence commit=`1c69cca104a6b3a879db3f19977da8194e87a6d5`，仅封装证据文档/manifest，不改变候选业务 SHA。

- 环境：`http://localhost:5173/`；复用已确认指向本仓库的 Vite（PID 15396），未启动或停止不明进程。浏览器为 Chrome 扩展连接，版本未由浏览器控制接口暴露；登录类别为 `EXISTING_VISIBLE_LOGIN_STATE`。未输入或读取账号、密码、密钥。
- 安全边界：页面进入后启用隐私模式，硬刷新后再次启用；未发送 AI 问题、未调用真实 Provider、未读取网络 payload、未确认会写 Firestore 的 memo/todo/ledger。未截图，记录 `SCREENSHOT_WITHHELD_PRIVACY`。
- UI 检查：默认桌面视口约 `2560x1215` 与 `390x844` 窄屏均无文档横向溢出；投资对话入口、窄屏关闭/输入控件可见；亮暗色切换成功并恢复；Archive 仅打开/关闭只读界面；隐私模式下可见的未脱敏货币文本检查为 0。
- Task 7.5 矩阵：1 `BLOCKED`、2 `BLOCKED`、3 `BLOCKED`、4 `BLOCKED`、5 `BLOCKED`、6 `BLOCKED`、7 `BLOCKED`、8 `BLOCKED`、9 `BLOCKED`、10 `BLOCKED`、11 `PASS`。具体限制和逐项证据见 `artifacts/investment-assistant-remediation-2026-08-24/browser.md`。
- 最高可声明状态仍为 `AUTOMATED_ACCEPTED`（仅 Part 7A）；browser=`PARTIAL`，`part7OverallStatus=IN_PROGRESS`；`providers.md`、`firestore.md`、`worker-proxy.md` 仍 `BLOCKED_EXTERNAL_ACCEPTANCE`，deployment=`NOT_DEPLOYED`。不得标记 `LOCAL_BROWSER_ACCEPTED`、`EXTERNAL_ACCEPTED`、`READY_FOR_DEPLOY` 或 `DEPLOYED`。

## 12. Part 7B Firestore Rules 本地 emulator 记录（2026-08-25）

本节只新增本地 Firestore Rules emulator 证据，不覆盖 Part 7A 的历史失败记录、candidate business SHA `7d905d30bc714aab6f7076bfb9b1a9cac93e1fee`、Part 7B browser `PARTIAL`、Provider/Worker `BLOCKED` 或 deployment=`NOT_DEPLOYED`。

- 工具与环境：`@firebase/rules-unit-testing@3.0.1`（兼容项目 `firebase ^10.0.0`）、`firebase-tools@15.28.1`、Node `v24.14.0`、Java `21.0.11`；demo project=`demo-fund-tracker-pro`，Firestore emulator=`127.0.0.1:8088`。
- 命令：`npm run test:firestore:rules:emulator`，脚本使用 `scripts/test/run-firestore-rules-emulator.mjs` 启动本地 firebase-tools 的 `emulators:exec --only firestore`，结束时自动停止 emulator；未连接生产 Firebase、未部署 Rules、未使用真实账号、未写入用户数据。
- TDD RED：临时将 `isOwner` 放宽为任意已认证用户后，专用 emulator 文件 `7 tests` 中 `4 failed`，跨用户断言出现预期“Expected request to fail, but it succeeded”；恢复原规则后 GREEN。
- GREEN：`1 file / 7 passed / 0 failed / 0 skipped`。覆盖 `chat_convs` content/reasoning/claims 隔离，todos/ai_memos/实际 funds ledger seam，evidence events 30 日与白名单，daily 180 日/dayKey 与白名单，Archive V2 active/eligible 及 legacy `archive-northbound` 读取/删除边界，以及未声明集合默认拒绝。
- 恢复校验：Rules 未作业务修改，开始与恢复后 SHA-256 均为 `6FDC0E646D4F9C19BBDD5EF1BF5C2DC2E2469B7BEA88F075E1A667BD19406232`；纠正后证据状态为 `EMULATOR_ACCEPTED_LOG_SAFE / BLOCKED_EXTERNAL_ACCEPTANCE`，不是 `EXTERNAL_ACCEPTED`。Rules 无法区分 LLM reader 与普通 owner writer，Archive 工具只读边界仍由既有 `archiveHistoryTool` 测试证明。

## 13. Part 7.7 emulator 日志安全纠正（2026-08-25）

本节记录基线 `b3bfdeeaca0a99365749414a64a9e7337ebd67e3` 之后的单元纠正。该 SHA 的 Rules `7/7` 业务结果仍有效；首次带父进程 debug 开关复跑时发现 firebase-tools 会枚举继承环境，因此原 `EMULATOR_ACCEPTED / BLOCKED_EXTERNAL_ACCEPTANCE` 证据不能直接作为日志安全出口门。

- package script 现在只调用 `scripts/test/run-firestore-rules-emulator.mjs`。wrapper 通过当前 Node 启动固定本地 firebase-tools CLI，参数固定为 demo project、Firestore-only 和专用 `firestoreRules.emulator.test.js`；`shell=false`，不拼接环境值，并转发退出码/中断信号。
- 子进程环境来自显式 allowlist：Windows/Node 的 `PATH`/`SystemRoot`/`ComSpec`/`PATHEXT`、临时目录、用户/应用目录、`JAVA_HOME`、locale 和 `NO_COLOR`；不复制 `process.env`，不传递 `DEBUG`、代理、session/agent 或 secret-like 键，不输出 env 对象。
- TDD harness 公开边界先 RED（wrapper 不存在），后 GREEN：`1 file / 2 passed / 0 failed`。实际父进程 debug+sentinel wrapper 复跑 exit `0`，Rules `7/7`；捕获 stdout/stderr 与明确生成的 debug log 中 `UNRELATED_SECRET_LIKE_ENV_VALUE` 匹配数均为 `0`。未回显日志内容、未使用真实凭据；已知生成日志在确认仓库根绝对路径后删除。
- 纠正后 Task 7.7 标记为 `EMULATOR_ACCEPTED_LOG_SAFE / BLOCKED_EXTERNAL_ACCEPTANCE`。Rules SHA-256 仍为 `6FDC0E646D4F9C19BBDD5EF1BF5C2DC2E2469B7BEA88F075E1A667BD19406232`；candidate business SHA 保持 `7d905d30bc714aab6f7076bfb9b1a9cac93e1fee`，browser=`PARTIAL`、Provider/Worker=`BLOCKED_EXTERNAL_ACCEPTANCE`、deployment=`NOT_DEPLOYED`。
- Sol 复核安全摘要：公开 package 入口 exit `0`；Rules `7/7`；捕获输出 sentinel 匹配 `0`；已知 debug logs sentinel 匹配 `0`；已知日志发现 `1`，按精确仓库路径删除后 remaining `0`；wrapper harness `2/2`。仅记录计数与状态，不记录环境变量名、值、日志内容或凭据。
- 交接证明：上述日志安全纠正已由仓库提交 `6301ef8879fe64cfbb828ff0c6037af174b33982` 证明，提交链为 `b3bfdeeaca0a99365749414a64a9e7337ebd67e3` → `6301ef8879fe64cfbb828ff0c6037af174b33982`；不再保留 evidence self-reference 待交接状态。该提交是证据/纠正提交，不改变 candidate business SHA `7d905d30bc714aab6f7076bfb9b1a9cac93e1fee`，也不代表生产/真实 Firestore Rules、Provider、Worker、代理或 deployment 外部验收已完成。

## 14. 发布前阻塞修复候选（2026-08-25，candidate business `830ab222`）

本节记录用户在未发布状态下发现的主力资金归档与投资对话回归。候选业务代码为 `830ab2228d88fb9d462eaf02d4c4c8b891f1730e`；浏览器验收由用户人工执行，因此本节不得升级为 `LOCAL_BROWSER_ACCEPTED`、`READY_FOR_DEPLOY` 或 `DEPLOYED`。

- 修复提交链：`0336031a4848b3a742d2e59b00e15753de756d09`（收盘后采集阶段）→ `be7efdb840942eee124218f1437d9e4cf61ebc13`（正式发布门与金额展示）→ `7f15eaaf0a8399ba796407bfb557ff770f053465`（正文合同恢复与证据聚合）→ `f3c6b3874bbe5f0fac2c95fc59b41421168c1f15`（f135 主力流入）→ `4a9327d61b43c4160c27a2995ba3aae3507050b6`（市场决策分析模式）→ `830ab2228d88fb9d462eaf02d4c4c8b891f1730e`（LLM 六字段主力资金与运行时北向清退）。
- Archive：默认按 `Asia/Shanghai` 15:00 判断收盘后阶段；新快照请求 `f135`–`f140` 六字段。主力资金缺失或金额不完整时普通正式发布失败关闭，仅允许填写人工理由后发布降级版本。流入/正净流入使用红色语义，流出/负净流入使用绿色语义；缺失值不补零。
- LLM：轻微损坏的 answer-contract JSON 通过 256 KiB 有界状态机修复，恢复出的 Markdown 正文继续走既有净化渲染；无法可信恢复时保留原文但清空动作。同一调用、同一状态/原因/来源/时点的证据缺口聚合显示，实体引用合并，不隐藏真实缺口。
- 决策分析：请求“评价/分析近期行情并询问后续操作”进入 `MARKET_DECISION_ANALYSIS`；读取完整个人上下文但只暴露读取类工具，不持久化快照，不创建待办、备忘录、账本或机会写入。输出合同要求结论、核心证据看板、7/20 个交易日情景、组合含义与条件式行动、反证/盲区/复核触发。单轮并行取得完整覆盖可以结束，不把轮数当作深度指标。
- 当前资金语义：运行时不再抓取北向成交背景，也不再生成当前 `northbound` 数据集。LLM 使用上证指数东方财富 `f135`–`f140` 六项原始金额与 `f137/f140` 方向；原始单位、观测时点、方法阈值、修订与许可仍未验证，因此保持 `DEGRADED_CONTEXT_ONLY`，可作带盲区的上下文分析，但不得单因子评分、授权交易或产生精确交易金额。旧 northbound 记录只保留 `LEGACY_SEMANTICALLY_INVALID` 隔离与审计。
- 自动化：各 Implementation Unit 的分层全量最高记录为 `117 files / 864 passed / 1 skipped`；本地 Firestore Rules emulator `7/7`。Sol 跨提交聚焦回归为 `15 files / 237 passed`，生产构建通过（仅既有 chunk-size warning），`79d0025..830ab22` 的 `git diff --check` 通过。
- 未执行：真实 Provider、生产 Firestore/Rules、Worker/代理部署与正式发布均未执行；状态保持 `BLOCKED_EXTERNAL_ACCEPTANCE / NOT_DEPLOYED`。

### 14.1 用户人工浏览器验收清单

1. 收盘后重新采集：确认主力流入、主力流出、主力净流入、超大单流入、超大单流出、超大单净流入均有具体原始值；不再出现 `mainInflow=MISSING`。
2. 颜色与文案：流入/正净流入为红，流出/负净流入为绿；标题为“上证指数主力资金流（东方财富口径）”，无当前北向资金文案。
3. 发布门：人为制造主力资金缺失时，“发布正式版本”不可用；降级发布必须填写非空理由。六字段完整时普通正式发布资格恢复。
4. 对话正文：发送“评价分析一下最近的行情，后续如何操作”，正文不得显示 raw JSON，Markdown 标题和表格应正常渲染。
5. 分析深度：回答至少包含结论与当前姿态、核心证据看板、未来 7/20 个交易日情景、组合含义与条件式行动、反证/盲区/下一次复核触发。
6. 证据缺口：相同 `callId/status/reason/source/time` 的估值缺口只显示一个聚合项并列出受影响实体；POC/VA 不可用只作为局部限制，不屏蔽其他分析。
7. 只读边界：该决策分析不生成待确认账本、待办、备忘录、机会池或正式复核快照；明确要求写动作时仍走原有确认流程。
8. 回归：关闭并重新打开思考过程仍可查看，切换会话不串线；刷新后正文与折叠状态不丢失。
