# Archive V2 实体模型与历史兼容

## 范围与结论

这里描述当前源代码中的市场数据归档实体与写入路径，未读取 Firestore、IndexedDB 实例或任何真实归档数据。正式归档只覆盖人工触发的当日市场数据域；App 明确排除行情轮询、基金净值刷新和组合状态。当前 UI 使用 V2 两阶段发布器。旧版 V1 写入函数仍在 dataArchive.js 中导出，但在 src 中未找到调用点；旧版读取路径仍被当前 listener 兼容。

归档记录的六个数据域是 market、breadth、turnover、mainFundFlow、sectorFlow、macro。正式归档记录是市场证据快照，不是持仓流水或交易凭证。day、version、record、chunk 在 Firestore 中是不同文档；V2 的 manifest 字段与 version 生命周期元数据共存于同一个 version 文档，没有独立的 manifests 子集合。

完整的 observed entity $defs 在 schemas/archive_entities.schema.json，合成例子在 examples/archive.synthetic.json。Schema 根是便于打包和验证的导出 envelope，不对应一个 Firestore 文档。

## V2 正式文档路径

用户范围路径由 getUserArchiveBasePath(appId, userId) 构造为 artifacts/{appId}/users/{userId}/data_archive_days。一日结构如下：

| 实体 | Firestore 路径 | 作用 |
|---|---|---|
| Day | .../data_archive_days/{dayKey} | 当前正式版本指针、版本数、存储统计与质量摘要 |
| Version + manifest | .../{dayKey}/versions/{versionId} | 一次采集版本的 manifest、发布状态、hash、质量和存储元数据 |
| Record | .../{dayKey}/versions/{versionId}/records/{recordId} | 一个市场数据域的规范记录 |
| Raw chunk | .../records/{recordId}/chunks/{index} | 超过分块阈值的 rawPayload JSON 文本片段 |

### Day 文档

发布成功后，day 文档写入 schemaVersion、dayKey、archivePolicyStartedAt、activeOfficialVersionId、activeLifecycleStatus、versionCount、storageBytes、writeCount、domainBytes、summary、updatedAt。activeOfficialVersionId 是正式读路径指针；void 当前指向版本时它被置为 null，没有自动回滚到上一个 superseded 版本。

summary 是精简 qualitySnapshot，含各 domain/profile 状态、问题数、阻塞数、未解决冲突数和 hasRawEvidence。Day 文档并不内嵌版本记录。

### Version / manifest 文档

versionId 从 dayKey 和 capturedAt 拼成，要求捕获时间归属于该日。初始 manifest 含 schemaVersion、dayKey、versionId、capturedAt、lifecycleStatus=STAGING、expectedRecordCount、persistedRecordCount、recordHashes、rawChunkCount、issueSummary、manifestHash。写入 version 文档时去掉内存用的 prepared 数组，并增加 degradedReason、storageMetrics、qualitySnapshot、updatedAt。

manifestHash 是初始 manifest base 的 hash；发布、失败、作废时更新 lifecycleStatus 和时间/原因字段，但不会重算该 hash。版本文档生命周期实际使用 STAGING、OFFICIAL_READY、OFFICIAL_DEGRADED、SAVE_FAILED、SUPERSEDED、VOIDED。Domain 文件还列出 PREVIEW、LOCAL_DRAFT、MISSING_DAY 等概念状态，但它们不是 version 文档当前写入的值。

### Record 与 chunk

UI 在采集阶段先以 data_archive.v1 规范形状构造六条记录；V2 manifest 准备函数把 schemaVersion 改为 data_archive.v2，补全/规范 recordId 并计算 recordHash。记录 envelope 的实际字段包括：

- 身份与时点：schemaVersion、recordId、dayKey、domainId、kind、capturedAt、asOf；
- 来源与状态：source、sourceUrl、sourceUrls、status、missingReason；
- 业务载荷：data、derived、quality、meta、provenance；
- 原始响应：若输入拥有 rawPayload 则计算 rawHash；序列化内容超过默认 200000 个字符串字符时删去 rawPayload 并写 rawRef，其中有 chunkCount、encoding=json、rawHash；
- 完整性/更新时间：recordHash、updatedAt。

常见 data 结构按 domain 记录在 JSON Schema 中，包括指数报价与分时/K线、涨跌家数与范围、当日/历史成交额、主力资金字段、行业资金流明细，以及宏观指标。外部源会演进，因此这些载荷 schema 对未列明的源字段保持开放；外层归档实体字段仍具体列出。

V2 chunk 文档字段为 schemaVersion、recordId、index、data、updatedAt；文档 ID 是四位补零的序号。data 是 canonical JSON 字符串的片段，不是直接解析后的对象。若 rawPayload 未超过分块阈值，不产生 chunk，record 保留 raw payload 与 hash。

## 写入和生命周期

1. handleFetchArchive 人工采集当日快照、计算质量并保存在 React 预览状态，同时尝试写一个本地 IndexedDB draft。
2. mergeCaptureRetry 按 kind 对同日重试结果合并。上一轮为 READY 且本轮为 MISSING/ERROR 时保留上一条，并在它的 meta 写 retryPreservedAt 与 retryFailureReason。这不是单独的持久 capture session 实体。
3. saveOfficialArchive 先检查质量门禁。普通发布要求 canSaveOfficial === true；降级发布需要显式 allowDegraded、可保存的降级质量状态和非空 degradedReason。
4. Writer 先写 version/manifest 与 records/chunks，回读并校验 record hash、chunk 存在和记录数；只有验证完成后才切换 day 指针。
5. 若同一版本文档已有相同 manifest hash 且已正式发布并且记录数相符，则返回幂等结果，不重写 record。
6. 新版本替代当前版本时，旧 version 只标为 SUPERSEDED 并记录 supersededBy / supersededAt；新 version 设为正式状态，再把 day pointer 指向新版本。旧版本和记录仍保留。
7. 部分写入失败时 version 记为 SAVE_FAILED、persistedRecordCount、failedAt、failureReason。day pointer 在失败分支之前未切换，已有正式指针保持原状。
8. voidOfficialVersion 要求非空原因，给 version 写入 VOIDED、voidReason、voidedAt；只有作废版本恰好是 day 当前指针时才清空指针。代码没有删除其 records/chunks，也没有自动恢复前一版本。

## 本地草稿与 capture 状态

草稿存入 IndexedDB：数据库 fund-tracker-pro-data-archive、object store drafts、key archive-draft:{dayKey}。value 是 {dayKey, bundle, savedAt, expiresAt}，两个时间字段为 epoch 毫秒，期限 24 小时。读取时发现已过期才删除；代码没有后台定时清理。显式丢弃草稿和正式发布成功后会删除对应 day 的本地草稿；正式 Firestore 版本与本地草稿分开。

bundle 是 UI 构造的对象，含 dayKey、capturedAt、archiveSnapshot、records、qualitySummary，重试合并时可能有 preservedCount。这是 IndexedDB 内部快照，并非云端 Firestore 实体。archiveSnapshot 来源于专用 fetcher，含 schemaVersion=archive_snapshot.v1、asOf、fetchedAt、六个 domain 的 datasets。

## V1 历史形状及适配边界

旧版 V1 使用同一个用户归档集合和 day key，但没有 version 子集合：day 文档本身是 manifest，记录在 {dayKey}/records/{recordId}，原始片段在 {recordId}/chunks/{index}。Day manifest 包含 schemaVersion=data_archive.v1、dayKey、capturedAt、updatedAt、recordCount、rawRecordCount、displayRecordCount、recordIds、kinds、statusCounts、quality。

V1 record 使用 normalizeArchiveRecord 的字段形状；V1 大型 raw payload 会把原记录的 raw payload 设为 null，加 rawPayloadChunked=true 和 rawPayloadChunkCount。V1 chunk 有 schemaVersion、recordId、dayKey、index、data、updatedAt。旧 writer 对同一 day/record/chunk 路径调用 merge set，没有版本不可变保证；重复保存可能覆盖同路径字段，writer 不会主动删除减少后的旧 chunk 文档。

当前 reader 先查看 day 文档的 activeOfficialVersionId，有值时读取 V2 version records；没有值时回退到旧 V1 {dayKey}/records 集合。adaptLegacyArchiveDay 是独立只读映射函数，给旧数据附加 sourceSchemaVersion、evidenceStatus、readOnly 和记录级 quality/certification 标记。当前 App reader 没有调用此函数；其输出是视图转换，不是 Firestore 写入，也不证明历史字段已完整核验。适配器把某些 northbound 旧记录判为 LEGACY_SEMANTICALLY_INVALID。

## 迁移边界

- 文档只覆盖代码定义的归档结构；未读取 Firestore 实例，所以不统计线上文档数量、实际旧 schema 分布、缺字段比例或原始 chunk 完整性。
- Schema 的 observed V1/V2 结构基于源 writer 与 reader。Domain data 和外部原始载荷以已见字段为主，并允许额外源字段；这不是对任意实际数据库记录的完整性证明。
- 合成示例的哈希和值都是占位演示数据，不代表通过 hash 校验的正式归档。
- V1 saveArchiveBundle 在当前源码中仍可调用，但静态搜索在 src 未发现当前业务调用点；本报告不推断旧版线上是否曾写入。

## 源码与测试定位

- Firestore adapter 和 owner-scoped base path：src/services/dataArchiveV2/firestoreStore.js:4-14。
- V2 schema/status：src/services/dataArchiveV2/domain.js:4-45。
- version ID、记录 raw payload 处理和 manifest：src/services/dataArchiveV2/manifest.js:26-72。
- 两阶段 write、发布指针、失败/作废/覆盖：src/services/dataArchiveV2/repository.js:21-162。
- App 的六类记录、人工采集、保存、丢弃、void 和 draft 恢复：src/App.jsx:71-78,720-847,866-887,918-935。
- IndexedDB key、TTL、过期删除：src/services/dataArchiveV2/draftRepository.js:2-46。
- retry merge：src/services/dataArchiveV2/captureSession.js:2-19。
- V1 paths/record/manifest/writer/read fallback：src/services/dataArchive.js:5-6,361-370,758-762,764-890,1091-1151,1160-1229。
- V1 raw domain payloads：src/services/archiveDataFetcher.js:360-405,470-568,611-763,831-857,932-965,970-1000,1029-1072。
- V1 adapter projection: src/services/dataArchiveV2/legacyAdapter.js:2-23。
- Existing test definitions (not rerun for this supplemental task): src/test/dataArchiveV2Repository.test.js:30-94, src/test/dataArchiveV2Manifest.test.js:5-25, src/test/dataArchiveDraftRepository.test.js:7-22, src/test/dataArchiveCaptureSession.test.js:5-18, src/test/dataArchiveV2Legacy.test.js:5-12, src/test/dataArchive.test.js:114-173,250-293.
