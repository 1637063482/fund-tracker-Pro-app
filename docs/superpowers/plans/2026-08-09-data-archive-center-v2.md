# 数据归档中心 V2 实施计划

> 执行原则：每个生产改动必须先有失败测试；每完成一组任务立即运行对应测试。现有 `data_archive.v1` 数据和 API 在迁移期保持可读，不以重写历史换取表面一致。

**目标：** 把当前单次抓取加覆盖式保存升级为可验证、不可变、可追踪的数据归档中心，同时保留人工收盘确认流程，并严格隔离 LLM 数据注入。

**架构：** 新增纯领域层负责状态、质量和认证；V2 仓储采用日索引、不可变版本、记录/分块和活动指针；UI 拆成今日采集、历史归档、数据源验证三个桌面工作区。旧 V1 通过适配器读取，不改写原文档。

**技术栈：** React 19、Vitest/Testing Library、Firebase Firestore、IndexedDB、SheetJS、Vite。

---

## 阶段 A：冻结文档基线

### Task A1：建立领域语言和架构决策

**Files:**
- Create: `CONTEXT.md`
- Create: `docs/adr/0001-versioned-official-archive.md`
- Create: `docs/adr/0002-separate-archive-and-llm-acquisition.md`

1. 记录归档、质量、认证、推广候选等唯一术语。
2. 记录不可变版本/两阶段发布以及归档—LLM 隔离的不可逆取舍。
3. 运行 `git diff --check`。

### Task A2：建立规格和追踪矩阵

**Files:**
- Create: `docs/data-archive/DATA_ARCHIVE_V2_SPEC.md`
- Create: `docs/data-archive/TRACEABILITY_MATRIX.md`
- Create: `docs/superpowers/plans/2026-08-09-data-archive-center-v2.md`

1. 把已确认的 61 项访谈决策压缩为可实现合同。
2. 给每条需求分配稳定 ID、实现位置和验收证据。
3. 文档单独提交，形成代码开发前基线。

## 阶段 B：领域模型与质量引擎

### Task B1：定义 V2 领域常量与聚合

**Files:**
- Create: `src/services/dataArchiveV2/domain.js`
- Test: `src/test/dataArchiveV2Domain.test.js`

1. 先写失败测试：六域、13 资产、关键/补充集合、全状态枚举。
2. 实现常量和 `summarizeArchiveQuality`。
3. 覆盖普通保存、降级保存和冲突门禁。
4. 运行 `npm test -- --run src/test/dataArchiveV2Domain.test.js`。

### Task B2：实现分域质量校验

**Files:**
- Create: `src/services/dataArchiveV2/validators.js`
- Test: `src/test/dataArchiveV2Validators.test.js`

1. 先写 1 分钟数据的交易日、时间单调、午休、98% 覆盖、正价格、收盘一致性失败测试。
2. 实现市场数据校验并使测试转绿。
3. 先写宽度、行业资金流、宏观和成交额资格边界测试。
4. 实现各域校验，保证空值不转零、INVALID 不进入投影。
5. 运行验证器测试。

### Task B3：实现采集配置认证状态机

**Files:**
- Create: `src/services/dataArchiveV2/certification.js`
- Test: `src/test/dataArchiveV2Certification.test.js`

1. 先写 5/10 日、非连续观察、失败演练、版本变化重置、连续两异常暂停测试。
2. 实现纯状态转换函数。
3. 加入人工跨应用核验证据结构校验。
4. 运行认证测试。

## 阶段 C：持久化、迁移与草稿

### Task C1：定义稳定标识、哈希和清单

**Files:**
- Create: `src/services/dataArchiveV2/manifest.js`
- Test: `src/test/dataArchiveV2Manifest.test.js`

1. 先写稳定版本 ID、记录 ID、规范序列化和清单哈希测试。
2. 实现确定性清单构建和分块描述。
3. 验证同一输入同一哈希、任何关键变化都改变哈希。

### Task C2：实现两阶段 Firestore 仓储

**Files:**
- Create: `src/services/dataArchiveV2/repository.js`
- Modify: `src/firestore.rules`
- Test: `src/test/dataArchiveV2Repository.test.js`
- Test: Firestore 规则测试文件（按仓库现有测试结构确定）

1. 用 Firestore mock 先写 STAGING、部分写失败、回读不一致、成功发布测试。
2. 实现 `stageArchiveVersion`、`verifyArchiveVersion`、`publishArchiveVersion`、`retryFailedArchiveWrites`。
3. 发布新版本时更新活动指针并标记旧版 SUPERSEDED。
4. 实现 VOIDED 写入，禁止正式版本物理删除入口。
5. 更新 owner-only 规则并运行规则测试。

### Task C3：兼容 V1 与完整性日历

**Files:**
- Create: `src/services/dataArchiveV2/legacyAdapter.js`
- Create: `src/services/dataArchiveV2/completeness.js`
- Test: `src/test/dataArchiveV2Legacy.test.js`
- Test: `src/test/dataArchiveCompleteness.test.js`

1. 用真实 V1 形状 fixture 写兼容读取测试。
2. 映射为 `LEGACY_PARTIALLY_VERIFIED`，不补造 raw/hash/认证。
3. 写 2026-08-03 前、交易日、周末、节假日的完整性测试。
4. 实现日历投影。

### Task C4：实现 IndexedDB 本地草稿

**Files:**
- Create: `src/services/dataArchiveV2/draftRepository.js`
- Test: `src/test/dataArchiveDraftRepository.test.js`

1. 通过可注入存储适配器先写单日覆盖、24 小时到期、恢复、删除、正式保存后清除测试。
2. 实现 IndexedDB 适配器和不可用降级提示。

## 阶段 D：采集编排与桌面界面

### Task D1：重构采集会话

**Files:**
- Modify: `src/services/archiveDataFetcher.js`
- Create: `src/services/dataArchiveV2/captureSession.js`
- Modify: `src/App.jsx`
- Test: `src/test/dataArchiveCaptureSession.test.js`
- Modify: `src/test/archiveDataFetcher.test.js`

1. 先写六域并行、市场资产进度、失败域重试、保留成功结果、AbortSignal/超时测试。
2. 把来源调用包装为独立域任务；不改变当前接口字段含义。
3. 消除市场 13×多周期无界串行等待，采用受控并发。
4. 产出预览而不自动保存。

### Task D2：拆分三个工作区

**Files:**
- Modify: `src/components/DataArchive/DataArchiveModal.jsx`
- Create: `src/components/DataArchive/TodayCaptureWorkspace.jsx`
- Create: `src/components/DataArchive/ArchiveHistoryWorkspace.jsx`
- Create: `src/components/DataArchive/SourceValidationWorkspace.jsx`
- Create/Modify: 对应 `src/test/*.test.jsx`

1. 先写桌面标签切换、默认完整性页、问题置顶、域卡、固定保存栏测试。
2. 实现今日采集状态和失败重试。
3. 先写降级保存必须审阅问题并输入原因的交互测试，再实现确认框。
4. 实现草稿恢复/重采/删除入口。
5. 实现历史统计、数据域矩阵、存储增长和认证卡片。
6. 使用真实已登录会话做桌面浏览器视觉与交互检查；本期不验收移动端。

### Task D3：接入 App 全局状态和实时读取

**Files:**
- Modify: `src/App.jsx`
- Modify/Create: `src/services/dataArchiveV2/listeners.js`
- Test: `src/test/archiveRealtimeV2.test.js`

1. 先写监听取消、活动版本解析和旧 V1 合并测试。
2. App 仍为全局状态中心；组件不直接写 Firestore。
3. 保存失败不得清预览或显示成功；发布成功后才清除草稿。

## 阶段 E：历史投影、导出与容量

### Task E1：历史查询与趋势投影

**Files:**
- Modify: `src/services/archiveTrend.js`
- Create: `src/services/dataArchiveV2/projections.js`
- Modify: `src/components/DataArchive/ArchiveTrendModal.jsx`
- Test: `src/test/archiveTrendV2.test.js`

1. 先写默认 20 日、趋势 60 日、分页、默认排除 VOIDED/INVALID 测试。
2. 写 120 根日/周/月正式周期数据与旧档日线派生回退测试。
3. 写分时单日默认、最多 5 日、绝对/归一化模式测试。
4. 写宏观按发布时间阶梯投影测试并实现。

### Task E2：证据导出

**Files:**
- Create: `src/services/dataArchiveV2/exporters.js`
- Modify: `src/App.jsx`
- Test: `src/test/dataArchiveExporters.test.js`

1. 先写 JSON 证据包结构、XLSX 工作表、Markdown 摘要测试。
2. 实现清单、记录、质量问题、来源证据、存储度量工作表。
3. 大型 raw 负载独立导出并在清单中以哈希关联；XLSX 超长记录按 30,000 字符无损分片。

### Task E3：存储度量和 LLM 推广候选

**Files:**
- Create: `src/services/dataArchiveV2/storageMetrics.js`
- Create: `src/services/dataArchiveV2/promotionContract.js`
- Test: `src/test/dataArchiveStorageMetrics.test.js`
- Test: `src/test/dataArchivePromotionContract.test.js`

1. 先写字节、分块、写入、域占比和 10 个真实日门槛测试。
2. 实现度量汇总，未满 10 日不得生成 R2 阈值建议。
3. 先写推广合同字段和无副作用测试。
4. 实现 `NOT_IMPLEMENTED` 合同生成，不导入或修改 AI 模块。

## 阶段 F：验证、审查与交付

### Task F1：回归与静态验证

1. 运行所有新增定向测试并保存结果到追踪矩阵。
2. 运行全部 `npm test -- --run`。
3. 运行 `npm run lint`，区分既有问题和本次新增问题。
4. 运行 `npm run build` 和 `git diff --check`。
5. 搜索禁用文案、物理删除正式归档、归档代码写 AI 模块等边界违规。

### Task F2：真实桌面浏览器验收

1. 使用当前真实登录会话打开数据归档中心。
2. 覆盖成功采集、部分失败重试、普通保存门禁、降级保存原因、草稿恢复、历史完整性和来源认证。
3. 检查浅色/深色、主要桌面宽度、键盘焦点和错误提示。
4. 把截图/检查结果及对应 ARC ID 写入追踪矩阵。

### Task F3：自审、提交和合并

1. 对照 `DATA_ARCHIVE_V2_SPEC.md` 和追踪矩阵逐项审查。
2. 更新每条需求状态和证据，不以构建通过代替产品验收。
3. 在功能分支形成可回溯提交；确认工作区干净。
4. 切回 `restoration/llm-baseline-with-data-ingest`，以非破坏方式合并 `feature/data-archive-center-v2`。
5. 合并后再次运行关键测试和构建；不推送远端。

## 执行记录（2026-08-09）

- A1 至 E3 已按计划实现；旧 `data_archive.v1` 五日数据保持只读兼容，没有重写历史。
- F1 已完成：49 个测试文件、244 个测试通过，生产构建通过，归档范围定向 ESLint 通过。全库 lint 的 541 个既有问题单独记录，不计为本功能通过。
- F2 已完成只读及无破坏交互验收，逐项证据见 `docs/data-archive/UI_ACCEPTANCE_MATRIX.md`。周日没有触发真实采集、发布、作废或草稿删除。
- 趋势画布默认将最多 60 日数据压入当前视口，最多抽样 6 个横轴日期；只有主动放大后才出现横向滚动。
- 多日分时按交易日从旧到新首尾相连；绝对价格保留隔夜跳空，归一化以整个可见区间首点为基准。普通趋势、连续分时和 K 线均恢复跟随光标的证据提示。
- “进入历史研究画布”提升为历史归档首屏唯一主入口，不再埋在数据覆盖卡片内。
- F3 待最终提交、合并和合并后复验；不推送远端。
- ARC-008、ARC-017 仍缺真实持久化/失败演练证据，ARC-023 按确认范围延期；这些边界不伪装为已完成。
