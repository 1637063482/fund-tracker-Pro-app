# 右下角投资决策助手实施计划

> 状态（2026-08-25 交接）：`PART_0_PLAN_VERIFIED / PART_1_GREEN_FOCUSED / PART_2_COMPLETED_REVIEW_AUTOMATION_BLOCKED_EXTERNAL_ACCEPTANCE / PART_3_GREEN_FOCUSED / PART_4_GREEN_FOCUSED / PART_5_GREEN_FOCUSED / PART_6_GREEN_FOCUSED / PART_7A_AUTOMATED_ACCEPTED / PART_7B_BROWSER_PARTIAL / PART_7_IN_PROGRESS / PROVIDER_FIRESTORE_WORKER_PROXY_BLOCKED_EXTERNAL_ACCEPTANCE / DEPLOYMENT_NOT_DEPLOYED`  
> Part 2 当前代码与自动化已完成但外部验收阻塞；Part 7 总体仍为 `IN_PROGRESS`，不得据此宣称浏览器、外部验收或发布完成。  
> Part 7B Firestore 当前为 `EMULATOR_ACCEPTED_LOG_SAFE / BLOCKED_EXTERNAL_ACCEPTANCE`：Rules `7/7`、wrapper harness `2/2`、分层全量 `117 files / 838 passed / 1 skipped`；生产 Firestore/Rules、Provider、Worker/proxy 与 deployment 仍由外部阻塞。  
> 2026-08-25 发布前阻塞修复候选：business SHA `830ab2228d88fb9d462eaf02d4c4c8b891f1730e`；主力资金归档、发布门、LLM 正文恢复、证据聚合、市场决策分析与运行时北向清退已完成自动化复核。浏览器由用户人工验收，状态仍为 `PART_7_IN_PROGRESS / NOT_DEPLOYED`。  
> 记录日期：2026-08-24（Asia/Tokyo）  
> 目标组件：`src/components/Chat/PortfolioChat.jsx` 及其 AI、证据、归档与持久化链路  
> 产品边界：投资决策支持，不连接券商，不自动交易，不以模型文本替代事实证据

## 1. 当前仓库基线与保护边界

- 当前分支：`feat/llm-data-audit-remediation`
- `main` 分叉基点：`d321069f120c320bdef7c41acc45d5513b2b74e7`
- 计划编写时 HEAD：`e8780e354a0b`
- 基点到 HEAD：164 个提交
- 本次发布前阻塞修复候选业务 HEAD：`830ab2228d88fb9d462eaf02d4c4c8b891f1730e`
- 本次交接审计 `main..HEAD`：189 个提交
- 当前工作树是混合工作树，已有 LLM 源码、测试和研究文档修改；不得 reset、checkout、stash、覆盖或把无关路径混入提交。
- 用户数据备份已按用户授权原样迁移到仓库内、Git 忽略的 `.local-backups/fundtracker-draft-backup-2026-08-18.json`；不得修改、删除、提交或用于自动测试。
- Q1–Q48 的 owner 决策已经关闭；用户已授权审计、整理工作区并提交，仍未授权推送或部署。

## 0. 分阶段实施分册

| Part | 文件 | 入口条件 | 核心交付 |
|---|---|---|---|
| 0 | [part_0_execution_baseline.md](part_0_execution_baseline.md) | Q1–Q48 已签署 | 基线、工作树保护、证据等级 |
| 1 | [part_1_wealth_goal.md](part_1_wealth_goal.md) | Part 0 | 累计收益目标纯函数、Hook、UI、Wrapper |
| 2 | [part_2_main_fund_flow.md](part_2_main_fund_flow.md) | Part 1 出口门 | MAIN_FUND_FLOW、Archive 迁移、旧数据隔离 |
| 3 | [part_3_answer_evidence_and_actions.md](part_3_answer_evidence_and_actions.md) | Part 0、Part 2 证据命名冻结 | 完整正文、claims 审计、动作门 |
| 4 | [part_4_reasoning_persistence.md](part_4_reasoning_persistence.md) | Part 3 回答结构冻结 | reasoning 持久化、历史过滤、兼容渲染 |
| 5 | [part_5_evidence_recovery_and_telemetry.md](part_5_evidence_recovery_and_telemetry.md) | Part 4 出口门 | 有界恢复、Abort、SLO、遥测 |
| 6 | [part_6_archive_v2_and_vr.md](part_6_archive_v2_and_vr.md) | Part 5 出口门 | Archive 只读工具、as-of、严格 VR |
| 7 | [part_7_acceptance_and_release.md](part_7_acceptance_and_release.md) | Part 1–6 GREEN_FOCUSED | 自动化、浏览器、外部服务、发布门 |

## 实际执行/交接快照（2026-08-25）

以下状态来自各 Part 执行记录、Part 7 artifacts/manifest 与当前 `git log`；核心 SHA 均为仓库实际提交，不把候选业务 SHA 与证据封装 SHA 混同。

| Part | 实际状态 | 核心提交（按实际序列） | 本地证据 | 外部/人工阻塞 |
|---|---|---|---|---|
| 0 | `PLAN_VERIFIED` | `09a914db8fe53ee831f129cfe8c48f4bb2f49b3a`（计划与分册） | `part_0_execution_baseline.md`：基线、边界、证据等级核验 | 浏览器、Provider、Firestore、Worker/代理与部署不由本 Part 代替验收 |
| 1 | `GREEN_FOCUSED` | `287bad82e8b14ec7f67c93f1109184fa87276448`（财富目标接线） | `part_1_wealth_goal.md`：定向测试、构建与串行回归记录 | 登录态浏览器和外部服务仍待 Part 7 验收 |
| 2 | `COMPLETED_REVIEW_AUTOMATION_BLOCKED_EXTERNAL_ACCEPTANCE` | `c21f9b21a7c6c50558a57a5d9e1bc647e8847a99` → `82f8e2b268dea8f5edfe5b51bccf384c8df37a8a` → `470b52bd9a3f19963a2520e37fa56ea71f8ee904` | `part_2_main_fund_flow.md`：16 文件/163 测试、定向 15 文件/151 测试、smoke 5/5、构建 | Eastmoney/官方源实际 proxy、Provider、Firestore、Worker/代理、条款与部署验收阻塞 |
| 3 | `GREEN_FOCUSED` | `98da992835a28797dad3ea9138bcef471234b780` → `d120d2eb9b91baa9199477c810b2e0a03bf62190` | `part_3_answer_evidence_and_actions.md`：Provider 合同接线、8 文件 121/121、串行全量回归 | 真实 Provider、浏览器、Firebase/Firestore、Worker 与部署未验收 |
| 4 | `GREEN_FOCUSED` | `4f2311bde37640170bdf2ebf24f607003339b2a5` | `part_4_reasoning_persistence.md`：定向 4 文件/50、串行全量回归 | 真实 Provider、浏览器、Firebase/Firestore、Worker 与部署未验收 |
| 5 | `GREEN_FOCUSED`（仅本地） | `f270b5b9aaed763a6030232d7e7aa7685188d13f` → `243ab1e5c73b513faab55b09a358bd12dee76bfe` → `75707acd5143ce8169171ce027c3d733aa0929ea` → `bb6b03bb88e278b8dac9f9089d21245fea569ec7` | `part_5_evidence_recovery_and_telemetry.md`：Unit 5A/5B recovery、Abort、telemetry、Rules 文本合同与串行测试 | 本地 Firestore emulator 已接受且日志安全；生产/真实 Firestore Rules、Provider、Worker/代理与部署仍阻塞 |
| 6 | `GREEN_FOCUSED`（仅本地） | `d040d6bf19a4f1a79d4449f61e1dae52fded48ca` → `c1035589fc7ecf9f26fea96a634934b18f294777` → `f335a60f0d9c9373300817a3293f25e195d12a37` → `0b25b5cd2de0e9bf31d7723a0958f6d2c2a146eb` → `640b0a887d7cc07a9ea5b560fb194d54c5d7d46d` | `part_6_archive_v2_and_vr.md`：只读历史/as-of/严格 VR，Part 6B 定向 26/26、相关 10 文件/106 | V2 writer 完整 metadata wiring、真实 Firestore、Provider、Worker 与部署未验收 |
| 7A | `AUTOMATED_ACCEPTED` | `fc0affbe58bf204477d1bb8938a0002c1ae67686d` → `ce10673ea4f7daa22cbc5ea8574cfe2dcecca4cb` → `7d905d30bc714aab6f7076bfb9b1a9cac93e1fee` → `bb2ff870943572b3a40c5f13dce6de64cac3a057` | `automated.md`/manifest：定向 16 文件/200、全量 116 文件/836、构建/LLM gates/语义门通过；完整 lint 保留既有 baseline | 浏览器、Provider、Firestore/Rules、Worker/代理仍未外部验收 |
| 7B browser | `PARTIAL` | `1c69cca104a6b3a879db3f19977da8194e87a6d5`（浏览器证据封装；candidate business SHA 仍为 `7d905d30bc714aab6f7076bfb9b1a9cac93e1fee`） | `browser.md`/manifest：11 场景 1 项 `PASS`、10 项 `BLOCKED`，仅完成脱敏本地 UI 检查 | 专用脱敏 fixture/测试账号、真实 Provider 调用、Firestore 写入/Rules、payload 观察及 Worker/代理部署授权缺失 |
| 7B Firestore | `EMULATOR_ACCEPTED_LOG_SAFE / BLOCKED_EXTERNAL_ACCEPTANCE` | `b3bfdeeaca0a99365749414a64a9e7337ebd67e3` → `6301ef8879fe64cfbb828ff0c6037af174b33982`（candidate business SHA 仍为 `7d905d30bc714aab6f7076bfb9b1a9cac93e1fee`） | `firestore.md`/manifest：Rules `7/7`、wrapper harness `2/2`、分层全量 `117 files / 838 passed / 1 skipped` | 生产/真实 Firestore Rules、Provider、Worker/proxy 与 deployment 仍外部阻塞 |
| Part 7 总体 | `IN_PROGRESS` | 以上 Part 7A/7B 序列 | 自动化最高为 `AUTOMATED_ACCEPTED`；browser 为 `PARTIAL`；Firestore 本地为 `EMULATOR_ACCEPTED_LOG_SAFE` | 生产/真实 Firestore Rules、Provider、Worker-proxy=`BLOCKED_EXTERNAL_ACCEPTANCE`；deployment=`NOT_DEPLOYED` |

Part 2–7 每个已完成 Implementation Unit 均有对应的中文提交；Part 7B 的 `1c69cca104a6b3a879db3f19977da8194e87a6d5` 仅封装浏览器证据，不得改写 candidate business SHA `7d905d30bc714aab6f7076bfb9b1a9cac93e1fee`。

当前是混合工作树，多个 Part 会依次修改 Prompt、pipeline、handler 和测试，因此默认实施顺序固定为 `Part 0 → 1 → 2 → 3 → 4 → 5 → 6 → 7`。只有前一 Part 达到出口门并完成 diff 复核，才进入下一 Part；不在同一 checkout 并行修改重叠路径。

计划编写时脏路径：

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
.local-backups/fundtracker-draft-backup-2026-08-18.json (ignored local backup, read-only)
```

## 2. 产品目标与非目标

### 2.1 目标

把右下角 `PortfolioChat` 做成一个能够：

1. 读取当前组合、交易事实、备忘录、待办和市场证据；
2. 在不完全信息下明确区分事实、推导、假设和数据盲区；
3. 使用 If-Then 情景、失效条件和后续验证支持用户决策；
4. 在固定风险预算下提高决策一致性、可回顾性和证据覆盖率；
5. 保留有价值的模型正文与思考过程，不因局部证据缺失删除整段分析；
6. 对持久化动作、正式市场复盘和账本数据维持确定性安全门；
7. 主动恢复可避免的证据缺口，并量化缺口、恢复率和错误 READY 风险。

### 2.2 非目标

- 不接入真实下单、扣款、券商订单或自动交易。
- 不保证市场数据永不缺失；`false READY` 必须为零，结构性缺口必须可解释。
- 不把模型思考过程、旧模型回答或未经验证的第三方字段当成事实。
- 不把主力资金流称为北向资金，也不把一个上证指数报价外推为全 A 股。
- 不静默重命名、覆盖或删除历史归档证据。
- 不用测试、构建或本地直连冒充真实 Provider、浏览器、Firestore、Worker 或部署验收。

## 3. 已确认决策登记

### 3.1 回答、证据与动作

| ID | 已确认决定 | 实施含义 |
|---|---|---|
| Q1 | 无证据的精确金额正文仍可见 | 显著标注依据、缺口和成立条件；不删除正文 |
| Q2 | Prompt 违规仍保留正文 | 整体标记 `UNSUPPORTED_CLAIM`，进入主张审计 |
| Q3/Q13/Q21/Q28/Q41 | 思考过程默认折叠、持久化、不回灌 | 新消息使用独立 `reasoning` 字段；旧消息惰性兼容当前嵌入格式；PDF/分享排除 |
| Q4/Q14/Q26 | DATA_GAP 可生成待办/备忘录 | 只能生成补证任务、观察条件和条件式备忘；用户确认后写入；不得包装缺证买卖金额 |
| Q4/Q14 | 账本动作维持硬门 | 只有用户明确提供的交易事实才可生成交易流水卡；必须用户确认 |
| Q5/Q15 | 降级市场复盘自动保存 | `DEGRADED_ATTEMPT` 独立审计，不改变正式收盘许可 |
| Q6/Q16 | 个性化路由必须显式触发 | 仅“我的持仓/组合/基金/金额/怎么操作”或显式模式进入个性化；普通市场问题保持通用 |
| Q7 | 数字概率必须来自可复现模型 | 必须有方法版本、样本、回测/校准和 evidenceRefs；否则只用高/中/低等序数置信度 |
| Q8 | 优化目标是固定风险预算下的一致性 | 不以单次收益最大化作为产品目标 |
| Q12/Q22/Q32 | 主张审计使用结构化合同 | `claims[] + evidenceRefs[] + uncertainty`；格式失败只修复一次，仍失败则保留正文、标 `UNVERIFIED_OUTPUT_FORMAT`、禁止持久化动作 |
| Q17 | 缺证时使用结构化不确定性回答 | 已知事实 → 数据盲区 → If-Then → 失效条件 → 下一步验证 → 置信等级 |
| Q23/Q33/Q42 | 建立证据 SLO 与最小遥测 | 不保存问题、回答、持仓金额或原始工具负载；事件 30 天，日聚合 180 天 |
| Q24/Q34/Q43 | 恢复按次数有界，不设统一总时限 | 原来源重试一次、一个合同等价备用源；每次请求独立超时、全链路 Abort、用户可取消 |

### 3.2 财富目标 DEC-01

正式语义：`TARGET_CUMULATIVE_PROFIT`，不是目标总资产。

- `targetAmount` 表示目标日期希望达到的全盘累计收益。
- 全盘累计收益沿用：`当前市值 + 历史卖出回款 + 现金分红 - 历史买入金额 - 费用`，包含清仓归档基金。
- 差额：`max(0, targetCumulativeProfit - currentCumulativeProfit)`。
- 剩余期限按精确天数计算，并可分摊到自然月；不得用简单年月差掩盖月初/月末差异。
- 财富卡只显示累计收益目标、当前差额和月均新增收益金额；不常驻显示隐含收益率。
- 若用户明确询问目标是否合理，助手可按当前持仓总值（不含闲置资金）临时计算隐含收益率和情景，但不得据此放宽风险预算或自动生成交易动作。
- 闲置资金仍可作为用户确认后的配置预算，但不进入财富目标必要收益率分母。
- 目标日前状态可逆：`ACTIVE ↔ CURRENTLY_ACHIEVED`；目标日收盘或用户明确结算后才锁定 `ACHIEVED`；到期未完成为 `OVERDUE`，不得继续强制按一个月计算。
- UI 文案必须改为“累计收益目标（元）”“距累计收益目标还差”“月均新增收益目标”。

### 3.3 北向资金 DEC-02 与主力资金流 DEC-04

已确认事实：

- `secid=1.000001` 是“上证指数”单一报价实体。
- 东方财富第一方 WAP 脚本已验证：`f136=主力流出`、`f137=有符号主力净流向`、`f138=超大单流入`、`f139=超大单流出`、`f140=有符号净超大流入/流出`。
- 这些字段不是 Northbound；现有归档中的沪/深北向映射被第一方证据否定。
- 原始单位、源观察时间、算法阈值/方法、修订规则和衍生使用许可尚未闭合。

已确认产品决定：

- 放弃 `f136–f140` 作为 Northbound 的所有用法。
- 用全新 `MAIN_FUND_FLOW` 数据域替换错误 Northbound 代码/UI槽位，包括数据归档中心。
- 第一阶段只提供“上证指数主力资金流（东方财富口径）”，不得称为全市场主力资金。
- 第一阶段只向 LLM 提供 `f137/f140` 的正负方向，状态 `DEGRADED_CONTEXT_ONLY`；不提供未经验证的亿元金额，不进入评分、风险许可或动作卡。
- 只有实际引用该证据的 claim 才降级；可选证据缺口不得让无关回答整体失败。
- 未来至少扩展到能共同体现 A 股市场结构的其他指数；每个指数必须分别验证 endpoint、字段语义、实体范围、刷新时点和历史稳定性，禁止把重叠指数金额求和。
- 新运行键必须使用 `mainFundFlow` / `MAIN_FUND_FLOW` / `archive-main-fund-flow`；不得复用 `northbound` / `archive-northbound` / `quant-northbound`。
- 旧 `archive-northbound` 记录不可变保留，标记 `LEGACY_SEMANTICALLY_INVALID`，保留 raw payload/hash 供审计，排除趋势、认证、LLM、VR 和回测。
- Q44：保留独立官方 `NORTHBOUND_DAILY_TURNOVER`，用户侧统一命名为“互联互通成交活跃度”；它只能表达成交总额/笔数等活跃程度，禁止推断净流入、资金方向或交易许可，也不得与 `MAIN_FUND_FLOW` 合并。
- Q45：第一阶段 `MAIN_FUND_FLOW` 是 Archive V2 非关键辅助域；其缺失或降级只影响引用它的 claim，不得让整份正式归档降级。数据合同闭合后若要升级为 critical，必须另立决策。
- Q46：第一阶段每个有效交易日只保存一个收盘后正式快照；盘中抓取只服务即时分析，不写入同一正式历史序列。快照必须保留 `fetchedAt`，不得伪造字段级 `observedAt`。
- Q47：多指数目标最小集合为上证综指、深证成指、创业板指、科创50；不阻塞单一上证指数第一阶段，但作为后续“完整市场模式”的升级门。四个指数分别建证据合同和序列，禁止跨指数金额求和。
- Q48：量化因子升级采用条件式门槛：完整数据合同、至少 20 个有效交易日、预先定义的滚动/样本外验证、稳定性与否决条件全部满足后，才允许申请升级。20 个交易日只是最早审查门槛，不是自动升级时点；样本不足以支持验证结论时继续保持 `DEGRADED_CONTEXT_ONLY`，且任何阶段均不得由单因子直接生成动作。

### 3.4 Archive V2 与 VR DEC-03

- 选择 Archive V2 按需只读接入，不复用动态市场注入通道。
- 新增只读历史工具；默认只查询活动正式版本。
- `OFFICIAL_READY` 才进入 VR 数值窗口。
- `OFFICIAL_DEGRADED` 可在审计界面显示，但不得进入均值。
- `INTRADAY_OR_PARTIAL`、`VOIDED`、`LEGACY_UNKNOWN`、`LEGACY_SEMANTICALLY_INVALID` 必须排除。
- 严格使用 `publishedAt/effectiveAvailableAt` 做 as-of/time-travel 过滤；抓取时间不能冒充来源时点。

## 4. 目标架构

```text
PortfolioChat
  ├─ Intent Router
  │    ├─ GENERIC_MARKET
  │    └─ PERSONAL_PORTFOLIO (explicit only)
  ├─ Evidence Acquisition
  │    ├─ current portfolio / ledger / memo / todo
  │    ├─ market tools + bounded equivalent-source recovery
  │    ├─ MAIN_FUND_FLOW (optional, context-only phase 1)
  │    └─ Archive V2 read-only history tool
  ├─ Provider
  │    └─ structured answer envelope
  │         ├─ content
  │         ├─ reasoning
  │         ├─ claims[]
  │         └─ proposedActions[]
  ├─ Deterministic Validation
  │    ├─ evidenceRefs/status/requiredFor
  │    ├─ claim audit
  │    ├─ one schema-only repair
  │    └─ persistent-action gate
  └─ UI/Persistence
       ├─ full visible answer
       ├─ collapsed reasoning
       ├─ collapsed claim/evidence audit
       ├─ confirmed memo/todo/ledger cards
       ├─ automatic DEGRADED_ATTEMPT
       └─ metadata-only evidence telemetry
```

响应状态必须拆分，禁止用一个 `terminationReason` 同时表达所有含义：

```text
completionStatus = COMPLETE | PARTIAL | EMPTY | TOOL_LIMIT | PROVIDER_ERROR
evidenceStatus   = READY | MIXED | DEGRADED | MISSING | UNSUPPORTED
answerMode       = GENERIC | PERSONALIZED | SCENARIO_ONLY
actionStatus     = NONE | PROPOSED | BLOCKED | CONFIRMATION_REQUIRED
```

## 5. 计划文件影响图

### 5.1 计划新增文件

```text
src/utils/wealthGoal.js
src/utils/ai/main-fund-flow.js
src/utils/ai/answer-contract.js
src/utils/ai/evidence/recovery.js
src/utils/ai/evidence/telemetry.js
src/test/wealthGoal.test.js
src/test/mainFundFlowEvidence.test.js
src/test/answerContract.test.js
src/test/evidenceRecovery.test.js
src/test/evidenceTelemetry.test.js
```

### 5.2 主要修改文件

```text
src/App.jsx
src/hooks/useFundMetrics.js
src/components/Chat/PortfolioChat.jsx
src/components/Chat/ActionCard.jsx
src/components/Chat/actionHandlers.js
src/utils/renderMarkdown.jsx
src/utils/conversationMeta.js
src/utils/ai/core.js
src/utils/ai/context/history.js
src/utils/ai/context-router.js
src/utils/ai/market-snapshot.js
src/utils/ai/orchestrator.js
src/utils/ai/pipelines/chat-pipeline.js
src/utils/ai/prompts/system.js
src/utils/ai/prompts/wrapper.js
src/utils/ai/tools-definitions.js
src/utils/ai/tools/handlers.js
src/utils/ai/evidence/schema.js
src/utils/ai/evidence/normalize.js
src/services/archiveDataFetcher.js
src/services/dataArchive.js
src/services/dataArchiveV2/domain.js
src/services/dataArchiveV2/quality.js
src/services/dataArchiveV2/legacyAdapter.js
src/services/archiveTrend.js
src/components/DataArchive/TodayCaptureWorkspace.jsx
src/components/DataArchive/ArchiveHistoryWorkspace.jsx
src/components/DataArchive/SourceValidationWorkspace.jsx
src/components/DataArchive/ArchiveTrendModal.jsx
src/components/DataArchive/MarketDataDetail.jsx
src/components/DataArchive/marketDetail.js
src/firestore.rules
docs/ai/NORTHBOUND_FIELD_CONTRACT.md
docs/ai/VR_HISTORY_SOURCE_DECISION.md
docs/ai/LLM_RUNTIME_ACCEPTANCE.md
docs/ai/LLM_DATA_REMEDIATION_MATRIX.md
docs/data-archive/DATA_ARCHIVE_V2_SPEC.md
```

### 5.3 需要隔离/修正的历史脚本与测试

```text
scripts/backtest/data_ingest/fetch_northbound_all.py
scripts/backtest/data_ingest/fetch_northbound_enhanced.py
scripts/backtest/data_ingest/fetch_northbound.py
scripts/backtest/data_ingest/audit_historical_data_foundation_v2.py
scripts/backtest/data_ingest/run_all.py
scripts/backtest/data_ingest/smoke_test.py
src/test/pendingEvidenceDecisions.test.js
src/test/quantitativeSnapshot.test.js
src/test/marketSnapshotEvidence.test.js
src/test/archiveDataFetcher.test.js
src/test/dataArchive.test.js
src/test/archiveTrend.test.js
src/test/ArchiveTrendModal.test.jsx
src/test/marketDataDetail.test.js
src/test/dataArchiveV2Domain.test.js
src/test/dataArchiveV2Quality.test.js
src/test/dataArchiveV2Certification.test.js
src/test/chatPipelineTermination.test.js
src/test/contextRoutingSemantics.test.js
src/test/portfolioChatRuntimeAcceptance.test.js
src/test/renderMarkdown.test.jsx
src/test/targetAmountSemantics.test.js
```

## 6. 分阶段 TDD 实施任务

所有生产代码任务遵循 RED → 最小 GREEN → 重构。以下 `Suggested commit` 只是建议边界；没有用户明确授权时不得实际提交。

### Phase 0：关闭剩余 owner 决策并冻结基线

#### Task 0.1：签署最终数据域边界

1. 按第 3.3 节和第 10 节冻结 Q44–Q48：保留独立互联互通活跃度、主力资金为非关键域、每日收盘后单快照、四指数后续最小集合、20 个有效交易日的最早量化审查门槛。
2. 实施时不得把“20 个交易日”简化为自动进入评分；完整合同和滚动/样本外验证仍是共同必要条件。
3. 验证：`rtk rg -n "BLOCKED_BY_OWNER_DECISIO[N]" INVESTMENT_ASSISTANT_IMPLEMENTATION_PLAN.md` 必须无命中后，才允许进入依赖这些选择的归档域改造、生产验收与发布。

#### Task 0.2：刷新实施基线

1. 记录执行开始时 branch、HEAD、merge-base 和 dirty paths。
2. 比较本计划基线，逐项标明用户既有修改与本任务新增修改。
3. 验证：`rtk git diff --check`；只证明 diff 语法，不证明业务正确。

Suggested commit：无；决策和基线记录先保持未提交，等待用户授权。

### Phase 1：关闭 DEC-01 累计收益目标

#### Task 1.1：建立纯函数财富目标合同

1. RED：新增 `src/test/wealthGoal.test.js`，覆盖精确天数、自然月分摊、`ACTIVE/CURRENTLY_ACHIEVED/ACHIEVED/OVERDUE`、目标日前重新跌破、到期结算和非法日期。
2. 验证 RED：`rtk npx vitest run src/test/wealthGoal.test.js --no-file-parallelism --maxWorkers=1`，预期因模块不存在失败。
3. GREEN：新增 `src/utils/wealthGoal.js`，只实现上述确定性合同。
4. 验证 GREEN：同一命令全部通过。
5. Suggested commit：`feat(goal): define cumulative profit goal lifecycle`。

#### Task 1.2：替换 Hook 中的含混目标计算

1. RED：更新 `src/test/targetAmountSemantics.test.js`，要求不再 `BLOCKED_BY_DECISION`，并明确 `TARGET_CUMULATIVE_PROFIT`。
2. 验证 RED：定向运行该测试，预期旧 Wrapper/Hook 仍失败。
3. GREEN：`src/hooks/useFundMetrics.js` 调用 `deriveWealthGoal`，移除简单年月差和 `max(1)` 兜底。
4. 验证 GREEN：`rtk npx vitest run src/test/targetAmountSemantics.test.js src/test/wealthGoal.test.js --no-file-parallelism --maxWorkers=1`。
5. Suggested commit：`fix(goal): align target amount with cumulative profit`。

#### Task 1.3：更新财富目标 UI 与 LLM Wrapper

1. RED：新增/扩展组件测试，断言“累计收益目标”“月均新增收益目标”和四态文案；扩展 `targetAmountSemantics.test.js` 断言 Wrapper 注入语义、日期和差额，不注入总资产歧义。
2. 验证 RED：定向测试必须因旧文案和 `AMBIGUOUS_FIELD` 失败。
3. GREEN：修改 `src/App.jsx`、`src/utils/ai/prompts/wrapper.js`、`src/utils/ai/prompts/system.js`。
4. 验证 GREEN：目标相关测试和 `src/test/systemPrompt.test.js` 全部通过。
5. Suggested commit：`feat(goal): expose cumulative profit planning context`。

### Phase 2：用 MAIN_FUND_FLOW 替换错误 f 字段 Northbound 链

#### Task 2.1：先锁定语义回归测试

1. RED：更新 `src/test/pendingEvidenceDecisions.test.js`，要求 `f136–f140` 的 Northbound 映射为 `NORTHBOUND_SEMANTIC_MISMATCH`；新增 `src/test/mainFundFlowEvidence.test.js`，要求字段标签、符号、单一上证实体和缺失单位/时点状态正确。
2. 验证 RED：定向测试必须因新模块和新状态不存在失败。
3. GREEN：新增 `src/utils/ai/main-fund-flow.js`，输出 `DEGRADED_CONTEXT_ONLY`，只暴露方向，不暴露未经证实金额。
4. 验证 GREEN：两项测试通过。
5. Suggested commit：`feat(ai): define independent main fund flow evidence`。

#### Task 2.2：替换 LLM 快照错误槽位

1. RED：更新 `src/test/marketSnapshotEvidence.test.js`、`src/test/marketSnapshotStatus.test.js`、`src/test/quantitativeSnapshot.test.js`，要求快照包含 `mainFundFlow`，且不存在把 f 字段放入 `northbound` 的路径。
2. 验证 RED：旧 `NORTHBOUND_URL/createUnverifiedNorthboundDataset` 路径必须失败。
3. GREEN：修改 `src/utils/ai/market-snapshot.js`、`src/utils/ai/orchestrator.js`，建立可选 `MAIN_FUND_FLOW` provider context；无关回答不得因它降级。
4. 验证 GREEN：三项测试通过。
5. Suggested commit：`fix(ai): replace false northbound quote mapping`。

#### Task 2.3：建立新 Archive V2 数据域

1. RED：更新 `src/test/archiveDataFetcher.test.js`、`src/test/dataArchiveV2Domain.test.js`、`src/test/dataArchiveV2Quality.test.js`，要求 `archive-main-fund-flow/mainFundFlow`，并禁止新记录使用 `archive-northbound/northbound`。
2. 验证 RED：旧归档映射必须失败。
3. GREEN：修改 `archiveDataFetcher.js`、`dataArchive.js`、`dataArchiveV2/domain.js`、`quality.js`，保存 raw payload/hash 与方向性派生字段；不保存伪亿元金额。
4. 验证 GREEN：归档领域测试通过。
5. Suggested commit：`fix(archive): add main fund flow domain`。

#### Task 2.4：隔离历史误标记录

1. RED：新增 legacy fixture，要求旧 `archive-northbound` 返回 `LEGACY_SEMANTICALLY_INVALID`，不进入趋势、质量认证或正式历史计算。
2. 验证 RED：旧 `legacyAdapter` 把 READY 转 AVAILABLE，测试必须失败。
3. GREEN：修改 `src/services/dataArchiveV2/legacyAdapter.js`、`domain.js`、`archiveTrend.js`。
4. 验证 GREEN：`dataArchiveV2*`、`archiveTrend` 和历史读取测试通过。
5. Suggested commit：`fix(archive): quarantine mislabeled northbound history`。

#### Task 2.5：替换数据归档 UI

1. RED：更新 ArchiveTrendModal、MarketDataDetail、TodayCaptureWorkspace、ArchiveHistoryWorkspace、SourceValidationWorkspace 组件测试，要求“上证指数主力资金流（东方财富口径）”及 `DEGRADED_CONTEXT_ONLY` 边界。
2. 验证 RED：旧“沪/深股通净流入”文案必须失败。
3. GREEN：修改第 5.2 节列出的 DataArchive 组件和 `marketDetail.js`。
4. 验证 GREEN：相关组件测试通过，旧错误文案全仓无命中。
5. Suggested commit：`fix(archive): relabel main fund flow surfaces`。

#### Task 2.6：隔离错误回测数据集

1. RED：扩展脚本 smoke/audit 测试，禁止 f 字段产物写入 `northbound_daily.jsonl`，并拒绝 `LEGACY_SEMANTICALLY_INVALID` 数据进入特征面板。
2. 验证 RED：现有两个 f 字段抓取脚本必须失败。
3. GREEN：把 f 字段脚本输出迁入独立 `main_fund_flow` 命名空间；旧 Northbound 产物只读隔离，不重新解释。
4. 验证 GREEN：脚本 smoke/audit 通过，并检查备份 JSON 未被修改。
5. Suggested commit：`fix(backtest): quarantine false northbound features`。

### Phase 3：取消正文屏蔽，建立结构化主张审计

#### Task 3.1：Prompt 前置不确定性框架

1. RED：扩展 `src/test/systemPrompt.test.js`，要求事实/盲区/If-Then/失效条件/下一步验证/序数置信度；要求禁止把 DATA_GAP 伪装 READY。
2. 验证 RED：旧 Prompt 缺完整合同，测试失败。
3. GREEN：修改 `src/utils/ai/prompts/system.js` 及相关分析 Prompt。
4. 验证 GREEN：Prompt 测试通过，Token 估算日志保持存在。
5. Suggested commit：`feat(ai): move uncertainty handling into prompt contract`。

#### Task 3.2：结构化回答与主张 schema

1. RED：新增 `src/test/answerContract.test.js`，覆盖有效 claims、缺 callId、非 READY 引用、可选证据、无关缺口、格式修复不可新增结论。
2. 验证 RED：模块不存在，测试失败。
3. GREEN：新增 `src/utils/ai/answer-contract.js`；兼容 Gemini 与 OpenAI-compatible，不使用 Gemini 禁止的 `additionalProperties`。
4. 验证 GREEN：回答合同测试通过。
5. Suggested commit：`feat(ai): add structured claim evidence contract`。

#### Task 3.3：移除内容删除式后置正则

1. RED：改写 `src/test/chatPipelineTermination.test.js`，要求原始正文和无支持精确金额仍可见，相关 claim 被标注，且动作被阻断；否定句不得误杀。
2. 验证 RED：当前 `sanitizeDependentUnsafeConclusions` 删除行，测试失败。
3. GREEN：从 `chat-pipeline.js` 移除内容删除逻辑，拆分 completion/evidence/answer/action 状态。
4. 验证 GREEN：聊天终止、工具证据、运行时验收定向测试通过。
5. Suggested commit：`fix(ai): preserve text and audit unsupported claims`。

#### Task 3.4：维持确定性动作门

1. RED：扩展 action cancellation/integration 测试，覆盖 unsupported claim、DATA_GAP memo/todo、用户交易事实 ledger、正式复盘和 `DEGRADED_ATTEMPT`。
2. 验证 RED：旧终止状态和动作解析不符合新矩阵，测试失败。
3. GREEN：修改 `chat-pipeline.js`、`actionHandlers.js`、`ActionCard.jsx`。
4. 验证 GREEN：所有动作测试通过。
5. Suggested commit：`fix(ai): gate persistence by claim evidence`。

#### Task 3.5：渲染回答状态条和主张审计

1. RED：扩展 `src/test/renderMarkdown.test.jsx` 和 PortfolioChat 组件测试，要求正文始终可见、顶部状态、默认折叠审计、逐 claim 证据与修复条件。
2. 验证 RED：新状态 UI 不存在，测试失败。
3. GREEN：修改 `renderMarkdown.jsx`、`PortfolioChat.jsx`，复用折叠交互但消费结构化数据，不从正文正则推断 claim。
4. 验证 GREEN：UI 测试通过。
5. Suggested commit：`feat(chat): render structured claim audit`。

### Phase 4：思考过程结构化持久化

#### Task 4.1：拆分 content/reasoning

1. RED：新增对话持久化测试，要求新消息分别保存 `content/reasoning`，重新加载保留，provider history 永远不包含 reasoning。
2. 验证 RED：当前 content 内嵌格式使结构断言失败。
3. GREEN：修改 `core.js`、`PortfolioChat.jsx`、`conversationMeta.js`、`context/history.js`。
4. 验证 GREEN：持久化、路由语义和历史上下文测试通过。
5. Suggested commit：`refactor(chat): persist reasoning outside answer content`。

#### Task 4.2：惰性兼容旧消息和导出

1. RED：测试旧嵌入格式仍折叠显示，新格式使用 `reasoning`，两者均不进入 PDF/分享/模型历史。
2. 验证 RED：新格式尚未被渲染，测试失败。
3. GREEN：修改 `renderMarkdown.jsx` 与导出路径；不批量改写 Firestore。
4. 验证 GREEN：render/history/export 测试通过。
5. Suggested commit：`fix(chat): preserve legacy reasoning without reinjection`。

### Phase 5：主动证据恢复与 SLO 遥测

#### Task 5.1：合同等价恢复器

1. RED：新增 `src/test/evidenceRecovery.test.js`，覆盖原源一次重试、一个等价备用源、语义不等价源拒绝、每请求超时、Abort 和成功恢复。
2. 验证 RED：模块不存在，测试失败。
3. GREEN：新增 `src/utils/ai/evidence/recovery.js`，由 registry/handler 显式声明等价源组；模型不得自由替代字段语义。
4. 验证 GREEN：恢复测试和现有 proxy fallback 测试通过。
5. Suggested commit：`feat(ai): add bounded evidence recovery`。

#### Task 5.2：最小遥测数据模型

1. RED：新增 `src/test/evidenceTelemetry.test.js`，断言仅保存 route/tool/status/reason/duration/retry/recovered/timestamps，不出现 prompt、answer、amount、raw payload。
2. 验证 RED：模块不存在，测试失败。
3. GREEN：新增 `src/utils/ai/evidence/telemetry.js`，写入用户域 `ai_evidence_events` 与 `ai_evidence_daily`。
4. 验证 GREEN：遥测测试通过。
5. Suggested commit：`feat(ai): record privacy-safe evidence metrics`。

#### Task 5.3：30/180 天保留与规则

1. RED：扩展 Firestore DAO/Rules 测试，覆盖 owner-only、事件 30 天、聚合 180 天、每次最多清理 50 条和取消安全。
2. 验证 RED：集合规则和清理器不存在，测试失败。
3. GREEN：修改 `src/firestore.rules`、`firestoreDao.js`；聊天打开后每用户每天最多执行一次有界清理，不依赖未部署的 Firestore TTL。
4. 验证 GREEN：DAO/Rules 测试通过；不得对其他集合执行删除。
5. Suggested commit：`feat(ai): enforce evidence telemetry retention`。

### Phase 6：Archive V2 只读历史与 VR

#### Task 6.1：只读历史查询工具

1. RED：新增历史工具测试，覆盖活动正式版本、as-of 时间、VOIDED/SUPERSEDED/DEGRADED/LEGACY 排除和用户隔离。
2. 验证 RED：工具不存在，测试失败。
3. GREEN：在 `tools-definitions.js`、`tools/handlers.js`、Prompt 工具列表中新增只读工具；不得复用动态注入通道或写归档。
4. 验证 GREEN：Gemini/OpenAI tool schema 与 handler 测试通过。
5. Suggested commit：`feat(ai): add read-only archive history tool`。

#### Task 6.2：恢复严格 VR

1. RED：更新 `marketSnapshotStatus.test.js` 和 pending decision 测试，要求只用连续、完整、时间可用的 `OFFICIAL_READY` 成交额历史；其他状态保持 MISSING/DEGRADED。
2. 验证 RED：当前 `MISSING_HISTORY_CONTRACT` 固定返回，测试失败。
3. GREEN：实现 Archive V2 reader 到 VR 派生路径，保留 methodVersion/inputRefs。
4. 验证 GREEN：VR、Archive、严格时间旅行测试通过。
5. Suggested commit：`feat(ai): derive VR from official archive history`。

### Phase 7：文档、自动化和真实验收

#### Task 7.1：同步能力合同与决策文档

1. 更新第 5.2 节列出的 docs，关闭 DEC-01/02/03，新增 DEC-04。
2. 更新验收矩阵：Northbound、MAIN_FUND_FLOW、内容保留、主张审计、reasoning、遥测和 Archive 查询。
3. 验证：`rtk rg -n "f136|f137|f138|f139|f140|北向|MAIN_FUND_FLOW" src docs scripts`，逐项确认不存在错误映射或含混能力声明。
4. Suggested commit：`docs(ai): close investment assistant evidence decisions`。

#### Task 7.2：定向自动化门

```text
rtk npx vitest run src/test/wealthGoal.test.js src/test/targetAmountSemantics.test.js src/test/mainFundFlowEvidence.test.js src/test/answerContract.test.js src/test/chatPipelineTermination.test.js src/test/renderMarkdown.test.jsx src/test/evidenceRecovery.test.js src/test/evidenceTelemetry.test.js src/test/portfolioChatRuntimeAcceptance.test.js --no-file-parallelism --maxWorkers=1
```

必须读取完整输出并记录通过/失败/跳过数量；失败不得用重跑掩盖。

#### Task 7.3：全量自动化门

```text
rtk npx vitest run src/test --no-file-parallelism --maxWorkers=1
rtk npm run build
rtk npm run build:worker
rtk npm run lint:llm:regression
rtk npm run lint:llm:diff
rtk git diff --check
```

全仓 `npm run lint` 只记录现有基线与新增错误差异，不能把既有数百项错误误报成本任务失败，也不能忽略本任务新增错误。

#### Task 7.4：登录态本地浏览器验收

使用测试账户和脱敏数据，至少验证：

1. 普通市场问题不注入持仓；明确个性化问题注入持仓。
2. 主力资金只显示“上证指数/东方财富口径/上下文参考”，不出现北向、全市场或交易许可表述。
3. 局部缺证时正文完整，主张审计可展开，未支持金额仍可见但无交易动作。
4. DATA_GAP memo/todo 可确认；账本必须来自用户交易事实；正式复盘不被降级尝试覆盖。
5. reasoning 默认折叠、刷新后存在、切换对话不串线、下一轮请求不含 reasoning。
6. schema 修复失败时显示 `UNVERIFIED_OUTPUT_FORMAT`，正文仍在，动作为空。
7. 取消证据恢复后无后续请求、无误导错误消息。
8. 移动窄屏、桌面宽屏、亮/暗色无截断。

浏览器通过不代表真实 Provider、生产 Worker、Firestore Rules 或部署通过。

#### Task 7.5：真实 Provider/Firestore/Worker 验收

- 四类 Provider 逐项按 `docs/ai/LLM_RUNTIME_ACCEPTANCE.md` 验收并记录精确模型名。
- 测试 Firestore 验证 chat、reasoning、claim audit、遥测、retention、Archive reader；禁止写真实交易数据。
- Worker/代理记录候选 SHA、部署 SHA、路由、鉴权和脱敏日志；本地 build 不能代替部署。
- 未提供专用测试凭据或未授权部署时，状态必须保留 `BLOCKED_EXTERNAL_ACCEPTANCE`，不得声称完成。

## 7. 验收矩阵

| 能力 | 自动化验收 | 浏览器验收 | 外部验收 |
|---|---|---|---|
| 累计收益目标 | 纯函数、Hook、Wrapper 测试 | 目标四态、精确日期、隐私模式 | 无 |
| MAIN_FUND_FLOW | 字段/符号/状态/归档测试 | 上证限定、无伪金额、无北向文案 | 实际源、代理、许可 |
| 正文保留 | pipeline/否定句/金额 fixture | 回答完整、审计可展开 | 四 Provider 真实响应 |
| 动作门 | memo/todo/ledger/review 集成测试 | 确认、取消、切会话 | 测试 Firestore |
| reasoning | 持久化/history/export 测试 | 折叠、刷新、旧消息 | 四 Provider 字段差异 |
| 证据恢复 | retry/equivalence/timeout/abort | 状态、取消、长请求 | 实际代理和备用源 |
| 遥测 | schema/retention/rules 测试 | 无敏感内容可见 | 测试 Firestore/Rules |
| Archive/VR | 生命周期/time-travel/VR 测试 | 历史查询与降级展示 | 测试 Firestore |

## 8. 发布、回退与历史保护

- 不做大爆炸迁移；按 Phase 独立开关或兼容读取。
- 新 `MAIN_FUND_FLOW` 只能写新 domain/kind；旧 `archive-northbound` 永久只读隔离。
- 新消息使用结构化 reasoning；旧消息保持惰性兼容，不批量写回。
- claim schema 或 UI 异常时回退为“完整正文 + 无动作 + 明确未验证状态”，不得回退到内容删除正则。
- Archive 历史工具异常时回退为 `MISSING_HISTORY_CONTRACT`，不得读取旧无生命周期集合。
- 遥测异常不得阻塞用户回答；只记录本身失败，不得写入 prompt 或敏感数据。
- 发布前保留功能开关；没有同一候选 SHA 的自动化、浏览器和外部验收记录时不得声称生产就绪。

## 9. 当前阻塞与人工决策

Q44–Q48 已关闭，当前没有尚待 owner 签署的产品决策。后续未闭合项均属于实施验证或外部验收事实，不用产品默认值代替证据：

1. 四个指数各自的 endpoint、字段合同、刷新时点与历史稳定性仍需实证。
2. 主力资金原始单位、算法口径、修订规则和许可仍需闭合；闭合前维持 `DEGRADED_CONTEXT_ONLY`。
3. 20 个有效交易日后必须实际执行预注册验证；验证失败或统计证据不足时不得升级量化因子。
4. Provider、Firestore、Worker、代理和登录态浏览器仍需按第 7 节分别验收。

## 10. 决策签署区

本节只记录已明确回答，不使用默认值替 owner 决策。

```text
NORTHBOUND_ACTIVITY_RETENTION = RETAIN_AS_CONNECT_PROGRAM_ACTIVITY_ONLY
MAIN_FUND_FLOW_ARCHIVE_CRITICALITY = NON_CRITICAL_PHASE_1
MAIN_FUND_FLOW_CAPTURE_PHASE = ONE_POST_CLOSE_SNAPSHOT_PER_TRADING_DAY
MULTI_INDEX_MINIMUM_SET = SSE_COMPOSITE + SZSE_COMPONENT + CHINEXT + STAR_50
QUANT_FACTOR_PROMOTION = FULL_CONTRACT + MIN_20_ELIGIBLE_TRADING_DAYS + PREREGISTERED_VALIDATION
IMPLEMENTATION_AUTHORIZATION = NOT_REQUESTED
COMMIT_AUTHORIZATION = NOT_REQUESTED
PUSH_DEPLOY_AUTHORIZATION = NOT_REQUESTED
```

## 11. 计划自审合同

计划编写完成后必须执行：

```text
rtk rg -n "T[B]D|T[O]DO|待[补]|稍后[填]写|类似上[一]步" INVESTMENT_ASSISTANT_IMPLEMENTATION_PLAN.md
rtk rg -n "BLOCKED_BY_OWNER_DECISIO[N]" INVESTMENT_ASSISTANT_IMPLEMENTATION_PLAN.md
rtk rg -n "Northbound|北向|MAIN_FUND_FLOW|reasoning|claims\[\]|TARGET_CUMULATIVE_PROFIT|Archive V2|DEGRADED_ATTEMPT" INVESTMENT_ASSISTANT_IMPLEMENTATION_PLAN.md
rtk git diff --no-index --check -- NUL INVESTMENT_ASSISTANT_IMPLEMENTATION_PLAN.md
rtk git status --short -- INVESTMENT_ASSISTANT_IMPLEMENTATION_PLAN.md docs/ai/NORTHBOUND_FIELD_CONTRACT.md
```

说明：计划文件在首次提交前是 untracked，普通 `git diff` 不会检查它；`--no-index --check` 在内容不同且无空白错误时仍会以 1 退出，必须读取输出，允许的唯一提示是仓库既有换行策略产生的 LF/CRLF 警告。

自审必须确认：

- 每个已确认决定都能在第 3 节找到；
- 每个业务改动都有 RED/GREEN 验证路径；
- 新旧 Northbound/Main Fund Flow 不共用运行键或历史序列；
- 可见正文与持久化动作门分离；
- reasoning 持久化与 provider history 分离；
- 目标金额不会改变固定风险预算；
- 自动化、浏览器、真实服务和部署证据分开报告；
- 混合工作树和用户备份得到保护；

## 12. 2026-08-24 计划自审结果

- `PASS`：总纲和八个 `part_*.md` 是本轮唯一新增/修改的根目录计划文档；未修改业务代码、测试、暂存区、提交或部署状态。
- `PASS`：已记录 branch、HEAD、merge-base、当前 dirty paths 和用户备份保护边界。
- `PASS`：第 3 节把 Q1–Q43 的选择收敛为可执行的领域合同；编号用于追溯，实施以完整语义而非单个字母为准。
- `PASS`：财富目标、主力资金流、正文保留、动作门、reasoning、证据恢复、遥测、Archive V2/VR 均有明确文件、RED、GREEN 和验收层级。
- `PASS`：计划引用的既有源文件、测试、脚本和文档路径已逐项存在性检查；计划新增路径已在第 5.1 节单列。
- `PASS`：模糊占位符扫描无命中；`--no-index --check` 未报告空白错误，仅报告仓库换行策略的 LF/CRLF 提示。
- `PASS`：自动化测试、构建、登录态浏览器、真实 Provider、Firestore、Worker 和部署被明确分层，计划编写阶段未将任何一层误报为已通过。
- `PASS`：Q44–Q48 已写入第 3.3、9、10 节，决策签署区不再包含 owner 阻塞标记。
- `PASS`：20 个有效交易日被定义为最早审查门槛而非自动升级条件；验证失败或统计证据不足时继续保持上下文用途。
- `PASS`：Part 0–Part 7 已按当前混合工作树设为串行出口门；每册都有允许修改路径、验证命令、出口门和回退策略。
- `PASS`：分册占位符扫描无命中；Part 3 中的待办枚举仅表示产品动作类型，不是未完成计划标记。
