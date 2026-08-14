# LLM 数据整改执行索引（27 项工作基线）

> 代码基线：`d321069f120c320bdef7c41acc45d5513b2b74e7`。当前统计口径：`24 CONFIRMED_CODE_DEFECTS + 2 PENDING_DECISION_OR_EXTERNAL_EVIDENCE + 1 ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE = 27 TOTAL_AUDIT_FINDINGS`；其中包含修订基线 23 项与后续自审新增 4 项。不是最终封顶数量。

## 执行边界

- 本项目是个人基金决策支持，不是自动交易系统。
- 每个生产改动先有预期失败测试，再实现 GREEN。
- 所有 shell 命令使用 `rtk` 前缀。
- 同一文件被多个 Batch 修改时必须按依赖顺序执行，不并行落地。
- 任何中间提交都不得绕过 Batch 0 功能开关开放一键分析。
- 历史 8.9、8.12 artifact 不覆盖；新的复核产物独立保存。

## 发现口径

- P0 confirmed：5，其中 Ground Truth 为 `LATENT_P0_BLOCKED_BY_RUNTIME_FAILURE`。
- P1 confirmed：12。
- P2 confirmed：3。
- Pending P1：目标金额语义、北向字段语义。
- Boundary：Archive V2 未接入 LLM，状态为 `ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE`。

## 执行顺序

1. [Batch 0：一键分析安全恢复](./2026-08-12-llm-batch-0-analysis-safety.md)
2. [Batch 1：立即风险止血](./2026-08-12-llm-batch-1-risk-containment.md)
3. [Batch 2：确定性计算与行情完整性](./2026-08-12-llm-batch-2-calculation-integrity.md)
4. [Batch 3：Provider、工具和上下文一致性](./2026-08-12-llm-batch-3-call-context-consistency.md)
5. [Batch 4：证据合同、历史来源与 Archive 决策](./2026-08-12-llm-batch-4-evidence-history.md)
6. [Batch 5：验证、差异门禁与重新审计](./2026-08-12-llm-batch-5-validation-closeout.md)
7. [独立数据源 RFC Backlog](../../ai/rfcs/LLM_DATA_SOURCE_BACKLOG.md)

## 决策门

- `DEC-01 TARGET_AMOUNT_SEMANTICS`：目标总资产还是累计盈利。
- `DEC-02 NORTHBOUND_FIELD_CONTRACT`：f136-f140 的语义、单位、时点与样本。
- `DEC-03 ARCHIVE_LLM_BOUNDARY`：长期接受隔离，或设计按需只读工具。

决策未关闭时，只阻塞对应子任务，不阻塞无关安全修复。

## 批次状态规则

每个 Batch 只能处于：`NOT_STARTED / IN_PROGRESS / BLOCKED_BY_DECISION / READY_FOR_DEPLOY / DEPLOYED / VERIFIED`。测试通过但未完成真实 provider/Firestore 验收时不得标 `VERIFIED`。

## 提交和部署

- 每个任务可独立 commit；Batch 0 的“原子”是部署原子生效，不要求单 commit。
- Batch 0 功能开关默认关闭；完成 dispatch、四 provider、Prompt 安全和集成测试后，才允许同一次部署开启。
- 不推送远端、不合并、不发布，除非用户另行授权。
