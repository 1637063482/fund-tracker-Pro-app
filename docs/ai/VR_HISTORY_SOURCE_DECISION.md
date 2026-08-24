# DEC-03 VR History Source Decision

Decision status: DECIDED

Runtime state: ARCHIVE_V2_OFFICIAL_READY

DEC-03: ARCHIVE_V2_READ_ONLY_ACCEPTED

Decision date: 2026-08-25

Selected option: B — Archive V2 按需只读接入

Accepted architecture boundary: VR 只能消费统一 `readArchiveMarketHistory` reader 返回的 `TURNOVER.eligibleRecords`。reader 负责 owner、active version、生命周期和 `asOf` 过滤；`market-snapshot` 在 VR 边界再次拒绝不合格记录。归档仍然是独立证据库，LLM 不获得写入、发布、作废或迁移权限。

## Strict VR contract

- Reader method: `archive-v2-history-reader.v2`。
- VR method: `archive-v2-strict-vr.v1`。
- 可计算记录必须是当前用户、查询 `asOf` 下活动的 `OFFICIAL_READY` 版本，`capturePhase=POST_CLOSE`、`completeness=COMPLETE`，且 `publishedAt` 与 `effectiveAvailableAt` 都不晚于 `asOf`。
- VR 边界继续拒绝 `OFFICIAL_DEGRADED`、`VOIDED`、`SUPERSEDED`、`LEGACY_*`、未来发布或未来生效记录；不从 `fetchedAt` 推断发布或有效可用时间。
- 目标交易日和前 5 个有效交易日必须都有完整正式成交额。少于 5 条、断档、今日缺失/不完整、任一关键记录不合格或前 5 日均值为零时，`vr=null`，返回明确 `reasonCode/status`。
- 交易日序列使用项目 `holidayCalendar` 合同；周末和法定休市日不算断档，不按自然日连续猜测。
- 近 20 个有效交易日均值是附加统计。历史不足 20 日时 VR 仍可 `READY`，`average20Status=WARMING`；20 日均值无效时标记 `UNAVAILABLE`，不否定已有 5 日 VR。

## Time and lineage fields

今日输入和历史输入保持分开：

- `todayDayKey/todayTurnoverYi/todayInputRef` 指向目标 as-of 可用的今日正式记录。
- `prior5TurnoverYi/prior5InputRefs` 指向按最新到最旧排列的前 5 个有效交易日记录；`inputRefs` 只能由实际 reader 返回并参与计算的记录构造。
- 每个输入保留 `fetchedAt`、`publishedAt`、`effectiveAvailableAt` 和 `observedAt`；`fetchedAt` 只表示采集，不替代来源发布时间或生效时间。

`MAIN_FUND_FLOW` 只允许作为历史方向上下文，不参与 VR 或评分；VR 不从日 OHLCV 重建 POC/VA，也不改变 F3 阈值。

## Fallback boundary

`MISSING_HISTORY_CONTRACT` 仅表示没有统一 Archive V2 reader 合同、旧快照/旧历史说明或真实 reader 不可用的 fallback；它不是有合格 Archive V2 输入时的正常运行状态。旧集合不得被回读来猜测 VR。

## Verification boundary

本决策已由本地 reader/纯合同测试锁定；真实 Firestore、Provider、Worker 和部署验收仍属于后续环境验收，不在本地 GREEN_FOCUSED 结论内。
