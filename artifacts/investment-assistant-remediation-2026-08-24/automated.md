# Part 7A 自动化与静态证据

状态：`AUTOMATED_EVIDENCE_CAPTURED_WITH_STATIC_FINDINGS`

本文件只记录同一候选业务代码 `640b0a887d7cc07a9ea5b560fb194d54c5d7d46d` 的本地自动化和静态扫描结果。没有浏览器登录、真实 Provider、Firestore 写入、Worker/代理部署或推送；Part 7B 不在本单元范围内。

## 7.1 基线冻结

- branch：`feat/llm-data-audit-remediation`
- candidate/testedCodeHead：`640b0a887d7cc07a9ea5b560fb194d54c5d7d46d`
- `git merge-base main HEAD`：`d321069f120c320bdef7c41acc45d5513b2b74e7`
- 冻结前工作树：clean；暂存区：clean；tracked diff/stat：empty。
- 远程同名分支 ref 不存在；本轮只使用本地 branch、HEAD 和 `main` merge-base，不推断远程状态。
- 受保护备份只执行 SHA-256 读取：`.local-backups/fundtracker-draft-backup-2026-08-18.json` → `6EA12005DC4E7261940251804A5FC4C28BBC24774E33D5BD0D3AC641E9D8BD4A`。该值与 Part 0/Part 1 冻结记录一致；未打开内容、复制、作为 fixture、纳入 artifact 或暂存。

## 7.2 定向自动化

命令：

```powershell
rtk npx vitest run src/test/wealthGoal.test.js src/test/targetAmountSemantics.test.js src/test/mainFundFlowEvidence.test.js src/test/answerContract.test.js src/test/chatPipelineTermination.test.js src/test/actionCancellationIntegration.test.js src/test/renderMarkdown.test.jsx src/test/conversationMeta.test.js src/test/evidenceRecovery.test.js src/test/evidenceTelemetry.test.js src/test/archiveHistoryTool.test.js src/test/marketSnapshotStatus.test.js src/test/dataArchiveV2Certification.test.js src/test/portfolioChatRuntimeAcceptance.test.js --no-file-parallelism --maxWorkers=1
```

结果：exit `0`；`14 files passed`；`181 tests passed`；`0 failed`；`0 skipped`。

RED 不是本轮伪造，以下均为既有 Part 执行记录中的先测证据：

| Part | 记录位置 | 已记录的 RED 事实 |
|---|---|---|
| 1 | `part_1_wealth_goal.md:167-172` | 领域模块缺失、目标语义未接入及日期边界断言先失败。 |
| 2 | `part_2_main_fund_flow.md:238-246` | 旧字段/归档 Northbound 语义、UI 和回测命名空间先失败。 |
| 3 | `part_3_answer_evidence_and_actions.md:229-235,258-262` | answer contract、正文不可变、动作门及 Provider adapter 接线先失败。 |
| 4 | `part_4_reasoning_persistence.md:176-182` | reasoning HTML 回灌、显式 seam、历史/PDF 边界先失败。 |
| 5 | `part_5_evidence_recovery_and_telemetry.md:219-224,229-237` | recovery/取消/telemetry 模块和 Rules seam 先失败；全仓 lint 既有 472 项基线。 |
| 6 | `part_6_archive_v2_and_vr.md:224-231` | partial trading-day warm-up 和错误日志边界先失败。 |

这些历史 RED 只作为 provenance；本轮只重新记录 GREEN/静态发现，不声称重新复现历史 RED。

## 7.3 全量自动化

| 命令 | 结果 |
|---|---|
| `rtk npx vitest run src/test --no-file-parallelism --maxWorkers=1` | exit `0`；`115 files passed`；`832 passed`；`1 skipped`；`0 failed`（共 833 tests）。仅有既有 jsdom `Window.scrollTo()` 未实现提示。 |
| `rtk npm run build` | exit `0`；Vite `1878 modules transformed`；生成应用构建；仅 chunk-size/plugin timing warning。 |
| `rtk npm run build:worker` | exit `0`；Worker bundle `87.00 kB`；仅证明本地可构建。 |
| `rtk npm run lint:llm:regression` | exit `0`；baseline `d321069f...`；`files=4`、既有 `errors=6`、`warnings=0`、`newFiles=15`；无回归。 |
| `rtk npm run lint:llm:diff` | exit `0`；`changedFiles=45`；`addedLineErrors=0`。 |
| `rtk git diff --check` | exit `0`；无错误。 |
| `rtk git diff --cached --check`（冻结时） | exit `0`；暂存区为空。 |

全仓 lint 分层：

- `rtk npm run lint` 在本地构建产物已生成后 exit `1`，报告 `477 errors / 7 warnings = 484 problems`；其中 `.worker-build/worker.js` 自身贡献 12 个生成文件错误。
- 使用同一 ESLint、排除生成目录的复核命令 `rtk npx eslint . --ignore-pattern .worker-build` exit `1`，报告 `465 errors / 7 warnings`，共 `472 problems / 33 files`。这与 Part 5 已有基线一致，归类为既有 lint 基线，不是 Part 7A 新增业务代码错误。
- 本单元未修改 `src/` 或 `scripts/`；LLM changed-line gate 的新增行错误为 `0`。`.worker-build/` 为本地构建产物，不纳入提交。

## 7.4 语义扫描与分类

原始命令：

```powershell
rtk rg -n "f136|f137|f138|f139|f140|northbound|北向|MAIN_FUND_FLOW|sanitizeDependentUnsafeConclusions|reasoning|MISSING_HISTORY_CONTRACT" src docs scripts
```

结果：exit `0`；`413 matches in 71 files`。分类如下：

| 扫描项 | 分类 | 结论 |
|---|---|---|
| `f136`–`f140` | 合法 `MAIN_FUND_FLOW` 方向上下文、收盘后 Archive provenance、分离的回测输出；legacy 记录在只读适配/审计路径 | 未发现把这些字段重新声明为 Northbound 当前证据的新增代码；测试/契约命中属于防回归 fixture。 |
| `northbound` / `北向` | 官方 SSE/SZSE 成交额与成交笔数活动度背景、历史误标只读隔离、测试/研究说明 | 发现 `P7A-SEM-001`（见下）。 |
| `MAIN_FUND_FLOW` | 上证限定、方向-only、`amountsUsable/scoreUsable/actionUsable=false`；Prompt/工具合同明确不进入 VR、评分、交易许可 | 合同语义本身通过静态复核。 |
| `sanitizeDependentUnsafeConclusions` | 当前 `src docs scripts` 无命中，命令 exit `1` | 未发现该旧符号仍在运行时；仍需独立检查正文/推理边界。 |
| `reasoning` | 独立消息字段、渲染/历史清洗/telemetry 禁止列表属于合法路径 | 发现 `P7A-SEM-002`：analysis 单次管道仍把 reasoning 拼成正文 HTML；另有旧 shared helper 同样回灌。 |
| `MISSING_HISTORY_CONTRACT` | Archive V2 reader 不可用时的 fail-closed fallback 与测试/计划说明 | 未发现把该状态当作可用历史的新增静态路径。 |

### 静态 findings（门失败）

1. `P7A-SEM-001`：`src/App.jsx:640` 仍注册 `northbound`/“北向资金”为 `critical=true` 的当前归档 certification profile，`src/App.jsx:756` 的采集异常回退仍生成 `northbound`。这与 Part 2 已冻结的退役/legacy-only 语义冲突，可能让当前归档验证把退役域当作关键域。`Task 7.4 semantic gate = FAIL`。
2. `P7A-SEM-002`：`src/utils/ai/pipelines/analysis-pipeline.js:25-27` 将 provider reasoning 拼成 thinking HTML 并与正文串联；该管道由 `src/utils/ai/orchestrator.js:321` 的 `analysisMode` 调用，属于可达的单基/组合分析路径。`src/utils/ai/providers/shared.js:137-140` 还保留同样行为的旧 helper（当前无 src caller）。这违反 Part 4 的独立 reasoning 字段边界，构成 reasoning 回灌风险。`Task 7.4 semantic gate = FAIL`。

本单元不修改上述业务代码；因此 Part 7 保持 `IN_PROGRESS`，不能升级为 `AUTOMATED_ACCEPTED`、`LOCAL_BROWSER_ACCEPTED` 或任何外部/部署状态。

## 7A 门结果

- Task 7.1：`PASS`（冻结和备份 hash 核对）。
- Task 7.2：`PASS`（定向串行测试）。
- Task 7.3：自动化测试/构建/LLM lint/diff check `PASS`；全仓 lint 为既有 `472` 项基线阻塞，不能写成全仓 lint PASS。
- Task 7.4：`FAIL_FINDINGS`（`P7A-SEM-001`、`P7A-SEM-002`）。
- Task 7.5–7.8：`NOT_RUN / BLOCKED_EXTERNAL_ACCEPTANCE`，详见同目录 browser/providers/firestore/worker-proxy。
- deployment：`NOT_DEPLOYED`。
