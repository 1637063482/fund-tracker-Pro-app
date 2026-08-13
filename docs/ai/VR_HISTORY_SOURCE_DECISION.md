# DEC-03 VR History Source Decision

Decision status: PENDING_OWNER_DECISION

Runtime state: MISSING_HISTORY_CONTRACT

DEC-03: ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE

当前 VR 保持禁用，因为旧的四个行情快照集合没有 `capturePhase/completeness/status/observedAt`
生命周期合同，而 Archive V2 仍是独立证据库，未被批准为 LLM 历史来源。

待产品所有者二选一：

1. 方案 A：为旧快照集合补齐生命周期字段，VR 继续读取旧集合。
2. 方案 B：批准 Archive V2 按需只读接入，VR 仅读取正式发布且完整的历史版本。

方案确定前不修改历史读取路径，也不实施严格时间旅行查询。

## 方案比较

| 维度 | 方案 A：补旧集合合同 | 方案 B：只读 Archive V2 |
|---|---|---|
| 迁移成本 | 中等；需要四个集合逐项补字段、回填策略和读取过滤 | 较高；需要批准 LLM 只读边界、查询适配和历史版本迁移 |
| 数据重复 | 继续维护两套历史数据 | 可收敛到 Archive V2，但会改变现有读取边界 |
| 回退 | 保留旧 reader，在新生命周期字段异常时继续返回 `MISSING_HISTORY_CONTRACT` | 功能开关切回禁用状态，不允许回退到无生命周期旧数据 |
| 主要风险 | 旧记录无法证明 capture phase，回填不得伪造 | Archive V2 的 `publishedAt/effectiveAvailableAt` 仍需严格修正 |

## 验收样本（选择任一方案后必须补齐）

- `OFFICIAL_READY`：收盘正式、字段完整、观测时点已知，可进入 VR 历史窗口。
- `OFFICIAL_DEGRADED`：正式版本但必需子域缺失，只能产生降级状态。
- `INTRADAY_OR_PARTIAL`：盘中或不完整版本，必须排除。
- `VOIDED`：已作废版本，必须排除。
- `LEGACY_UNKNOWN`：旧记录缺生命周期字段，必须返回 `MISSING_HISTORY_CONTRACT`，不得猜测。

## Owner 决策模板

- Selected option: `PENDING`
- Accepted architecture boundary: `PENDING`
- Decision date: `PENDING`
- Rollback owner: `PENDING`
- Approved fixtures / evidence links: `PENDING`
