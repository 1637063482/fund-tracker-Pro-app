# 数据归档中心 V2 开发规格

## 1. 目标与边界

数据归档中心 V2 同时承担三个职责：保存跨日后无法重取的易失数据、形成可审计的收盘正式版本、用真实采集证据验证数据获取方式。它不直接向 LLM 注入数据，也不承诺提高模型准确率。

本阶段仍以桌面端人工流程为归档写入边界：用户在收盘后打开应用，点击采集，检查预览，再确认保存。Part 6B 增加 LLM 的 Archive V2 历史只读消费者，但不改变采集、发布、作废或迁移生命周期；不实现 Cloudflare Worker 自动采集、提醒、自动补档、R2 冷存储或移动端适配。

## 2. 数据范围

V2 固定六个数据域：

1. 市场行情：13 个指数或 ETF 的收盘事实、1 分钟分时，以及最多 120 根日、周、月 K 线事实。
2. 市场宽度：上涨、下跌、平盘、涨停、跌停及分布口径。
3. 成交额：当日成交额，以及由正式 Archive V2 历史记录计算的 5 日、20 日均值和严格 VR。
4. 上证指数主力资金流（东方财富口径）：保存东方财富原始金额与方向证据；WAP 合同把 `f135` 至 `f140` 直接映射为 `mainInflow=f135`、`mainOutflow=f136`、`mainNetInflow=f137`、`superLargeInflow=f138`、`superLargeOutflow=f139`、`superLargeNetInflow=f140`，并保留六个原始字段引用；仅展示原始值并明确单位待核验。`mainInflow` 由 `f135` 采集，缺失显示为 `MISSING` 并作为正式完整性字段；金额不进入 VR 或评分。收盘后 MISSING、ERROR 或任一六个必需金额不完整时禁止普通正式发布，只允许填写人工理由后发布降级正式版。
5. 行业资金流：保存完整分页快照，Top 10 仅为派生结果。
6. 宏观数据：逐指标保存统计期、发布时间、有效可用时间和采集时间。

市场行情的关键资产为上证指数、深证成指、创业板指、科创 50、沪深 300、中证 500、中证 1000。补充资产为上证 50、深证 100、北证 50、中证全指、10 年国债 ETF、30 年国债 ETF。除这六个补充资产外，数据域事实字段在具备计算资格后进入关键集合；`MAIN_FUND_FLOW` 仍不进入 VR/评分，但收盘后六个确认金额与两个方向字段是正式发布完整性门槛。

旧 `northbound` / `archive-northbound` 记录仅作为 `LEGACY_SEMANTICALLY_INVALID` 的只读审计记录保留，不是当前数据域或 UI 能力。

新采集分别保存最多 120 根日、周、月 K 线，以便在三个周期上形成 MA5、MA20、MA60；旧归档缺少周/月事实时才由日线派生，样本不足必须显示为不足。1 分钟分时按日全量保存。重复发布的宏观内容使用内容哈希引用，避免重复负载。

## 3. 状态模型

### 3.1 请求与字段

- 请求状态：`FETCHED | PARTIAL | FAILED`。
- 字段质量：`AVAILABLE | MISSING | STALE | INVALID | CONFLICT | UNAVAILABLE_DEPENDENCY | NOT_YET_ELIGIBLE`。
- 数据域状态：`READY | DEGRADED | FAILED`。

`NOT_YET_ELIGIBLE` 只适用于历史样本尚不足的派生指标，不降低正式版本。当指标达到 5 日或 20 日计算条件后，计算失败或缺失按关键字段处理。`INVALID` 只保存为失败证据，不进入趋势。`CONFLICT` 必须在保存前选择数据源或明确排除。

### 3.2 版本生命周期

`PREVIEW | LOCAL_DRAFT | STAGING | OFFICIAL_READY | OFFICIAL_DEGRADED | SAVE_FAILED | SUPERSEDED | VOIDED | MISSING_DAY`。

- `PREVIEW` 仅在内存中存在。
- `LOCAL_DRAFT` 保存在 IndexedDB，按交易日最多一个当前草稿，24 小时后自动清除。
- 普通保存只允许生成 `OFFICIAL_READY`。
- 关键问题存在时禁用普通保存；用户查看问题、输入原因并再次确认后可生成 `OFFICIAL_DEGRADED`。
- `VOIDED` 必须填写原因，不物理删除正式版本。

### 3.3 数据源认证

`CANDIDATE | OBSERVING | CERTIFIED | SUSPENDED`。

普通采集配置需要 5 个有效观察交易日，关键采集配置需要 10 个；观察日不要求连续，缺失日不清零。进入认证还要求至少一次失败路径演练。适配器版本、配置版本、模式版本或运行时路径变化会重新开始观察。认证后连续两次异常转为 `SUSPENDED`。

认证状态不降低某日正式版本质量；它只约束能否生成 LLM 推广候选。现有一周运行证据可计入抓取稳定性，但没有原始响应或哈希的日期不能自动升级为完整语义证据。

## 4. 质量门槛

### 4.1 市场 1 分钟数据

- 交易日与归档日一致，时间戳单调且无重复。
- 同时覆盖上午和下午交易时段，午间休市缺口合法。
- 有收盘区间数据，时间槽覆盖率不低于 98%。
- 价格为有限正数。
- 最后一分钟与收盘报价差异在采集配置容差内。
- 保存点数、缺失时间槽、原始响应哈希、适配器/配置/模式版本和运行时路径。

### 4.2 市场宽度

- 观察时间接近收盘，数量为非负整数，总数在合理区间。
- 上涨、下跌、平盘和细分分布必须自洽，并明确市场口径。
- 涨停或跌停缺失时数据域为 `DEGRADED`。
- 东方财富兜底因口径不同固定为 `DEGRADED`。

### 4.3 行业资金流

- 页数和记录数与接口总数相符为 `READY`。
- 部分页缺失为 `DEGRADED`；空数据或结构无效为 `FAILED`。
- 保存完整行业快照，Top 10 流入和流出从完整快照派生。

### 4.4 宏观数据

- 每个指标分别保存 `period`、`publishedAt`、`effectiveAvailableAt`、`capturedAt` 和来源。
- 只能选择归档采集时点已经依法公开的最新值。
- 到预期更新时间仍是旧值标记 `STALE`；单指标不可核验为 `DEGRADED`；全部不可核验为 `FAILED`。
- 缺失值不得转成零。

## 5. 保存协议与 Firestore 模型

模式版本为 `data_archive.v2`。建议路径：

```text
data_archive_days/{dayKey}
  activeOfficialVersionId
  archivePolicyStartedAt
  versionCount
  summary
  versions/{versionId}
    lifecycleStatus
    manifestHash
    expectedRecordCount
    persistedRecordCount
    issueSummary
    degradedReason
    records/{recordId}
      normalized
      rawRef/rawHash
      quality
      provenance
      chunks/{chunkId}
```

保存事务分为：建立 `STAGING` 清单、写记录和分块、回读校验数量与哈希、发布正式版本并切换活动指针。任何步骤失败都不得显示成功，版本进入 `SAVE_FAILED`，本地草稿继续保留；重试只补写缺失项。新版本发布成功后旧活动版本进入 `SUPERSEDED`。

V1 数据保持不可变，通过兼容读取器标记为 `LEGACY_PARTIALLY_VERIFIED`。归档政策从 2026-08-03 起计算：此前为 `NOT_IN_SCOPE`，周末和节假日为 `NON_TRADING_DAY`。

## 6. 桌面端工作区

### 6.1 今日采集

- 六个数据域任务卡并行执行；市场行情卡内部显示 13 个资产进度。
- 状态为等待、采集中、校验中、就绪、降级或失败。
- 问题列表置顶；失败重试不清除已成功数据。
- 底部固定保存栏区分普通保存和降级保存。
- 草稿支持恢复、重新采集和删除；成功保存后清除。

### 6.2 历史归档

- 默认展示完整性而非 K 线：月交易日历、正式/降级/缺失/作废计数、数据域矩阵和存储增长。
- 默认加载 20 日摘要，趋势默认 60 日并可继续分页。
- 默认排除作废和无效数据；可选择包含降级数据并明显区分。
- 分时默认查看单日，最多把 5 个交易日按日期从旧到新首尾相连；绝对价格保留真实隔夜跳空，归一化收益以整个可见区间首个有效点为基准。
- 宏观趋势按发布时间绘制阶梯图。

### 6.3 数据源验证

- 展示 5 日或 10 日观察进度、成功率、版本组合、最后校验、证据和认证状态。
- “生成 LLM 推广候选”只生成技术合同，状态为 `NOT_IMPLEMENTED`，绝不自动修改 LLM 代码。

## 7. 导出与容量控制

导出包括 JSON 证据包、XLSX 分析工作簿和 Markdown 摘要；大型原始负载作为独立文件。XLSX 中的长记录数据按不超过 30,000 字符的单元格片段无损拆分，避免 Excel 32,767 字符上限。每次保存记录字节数、分块数、写入数和各数据域占比。先采集 10 个真实交易日容量数据，再决定 R2 迁移阈值；当前不得因 Firebase 免费额度静默丢弃、覆盖或删除数据。

## 8. LLM 历史只读消费者与严格 VR

LLM 只能通过统一 `readArchiveMarketHistory` reader 按需读取 `TURNOVER` 的 `eligibleRecords`；不得直接读取旧快照集合、任意 Firestore path 或调用归档写入接口。reader 在查询 `asOf` 下证明当前用户、active version、`OFFICIAL_READY`、`capturePhase=POST_CLOSE`、`completeness=COMPLETE`、`publishedAt` 和 `effectiveAvailableAt`，并排除 `OFFICIAL_DEGRADED`、`VOIDED`、`SUPERSEDED`、`LEGACY_*` 及未来可用记录。VR 边界会再次检查这些门槛。

VR methodVersion 为 `archive-v2-strict-vr.v1`，定义为：目标 as-of 可用的今日沪深两市完整成交额，除以前 5 个连续有效交易日的正式成交额均值。目标日、前 5 日少于完整记录、存在交易日断档、今日不完整、任一关键记录不合格或前 5 日均值为零时返回 `vr=null` 和明确的缺口状态；周末与法定休市日按项目交易日合同跳过。近 20 日均值是附加统计，只有 20 条逐条合格输入时才返回 `average20Status=READY` 且带值；不足 20 日返回 `average20Status=WARMING` 且均值为 `null`，不否定已有 5 日 VR。

今日与历史输入必须分开记录：`todayInputRef` 指向今日记录，`prior5InputRefs` 指向前 5 日记录，`inputRefs` 只能来自实际参与计算的 reader 记录。每条输入分别保留 `fetchedAt`（本系统采集时间）、`publishedAt`（来源发布时间）、`effectiveAvailableAt`（对查询可用时间）和 `observedAt`（事实观测时间）；任何时间都不能互相替代。`MAIN_FUND_FLOW` 只作历史方向上下文，不参与 VR 或评分；VR 不从 OHLCV 重建 POC/VA，也不改变 F3 阈值。

`MISSING_HISTORY_CONTRACT` 仅用于没有 reader 合同、旧历史说明或真实 reader 不可用的 fallback，不是有合格 Archive V2 输入时的正常返回值。

## 9. 文案与非目标

统一使用“复盘、审计与研究数据积累”，不使用“供后训练使用”。本阶段不处理移动端、不自动采集、不自动补缺失日、不部署 Worker、不增加 R2、不把 Archive 全量动态注入每轮上下文；历史只读工具必须按需调用。
