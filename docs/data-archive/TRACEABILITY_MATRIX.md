# 数据归档中心 V2 需求追踪矩阵

状态约定：`PLANNED`、`IN_PROGRESS`、`VERIFIED`、`DEFERRED`。验收证据必须指向自动测试、构建结果或人工浏览器检查记录，不能只写“已完成”。

| ID | 已确认需求 | 计划实现位置 | 验收证据 | 状态 |
|---|---|---|---|---|
| ARC-001 | 归档、LLM 注入为两套独立系统 | ADR-0002、推广候选合同 | 无副作用合同测试；代码搜索确认归档路径未写 AI 模块 | VERIFIED |
| ARC-002 | 本期人工收盘采集、预览、确认保存 | `DataArchiveModal`、采集会话模型 | 采集/预览/发布门禁测试；非交易日真实桌面检查 | VERIFIED |
| ARC-003 | 六数据域、13 资产、7 个关键资产 | 领域常量和质量策略 | `dataArchiveV2Domain.test.js`、质量汇总测试 | VERIFIED |
| ARC-004 | 关键问题阻止普通保存，允许有原因的降级保存 | 质量汇总和保存门禁 | 普通/降级/冲突门禁、必填原因、UI 取消确认测试 | VERIFIED |
| ARC-005 | VR 采用 5 日、20 日资格，不足时不降级 | 成交额校验器 | `dataArchiveV2Validators.test.js` 和领域资格测试 | VERIFIED |
| ARC-006 | 1 分钟数据覆盖率、时间、价格、收盘一致性校验 | 市场质量校验器 | 完整午休曲线、重复时间、98% 覆盖率和关键资产缺失测试 | VERIFIED |
| ARC-007 | 宽度、行业流、宏观按各自口径校验 | 分域质量校验器 | 宽度、行业完整性、宏观缺失不置零测试 | VERIFIED |
| ARC-008 | 上证指数主力资金流（东方财富口径）展示五个东方财富原始金额与方向；单位待核验，`mainInflow` 按合同显示 MISSING；收盘后缺失/错误/不完整阻断普通正式发布 | `MAIN_FUND_FLOW` 证据模型、质量门禁、归档详情与历史工作区 | `dataArchiveV2Quality.test.js`、`dataArchiveV2Repository.test.js`、`marketDataDetail.test.js`、`ArchiveTrendModal.test.jsx`；金额不进入 VR/评分，旧 `northbound` 仅作 `LEGACY_SEMANTICALLY_INVALID` 只读审计记录 | VERIFIED |
| ARC-009 | 两阶段保存，不再误报部分成功 | V2 持久化服务 | 全记录回读后发布、部分写入 `SAVE_FAILED`、幂等重试测试 | VERIFIED |
| ARC-010 | 同日多版本、活动指针、SUPERSEDED、VOIDED | 版本仓储 | 同日后版本替代、活动指针、原因必填作废测试 | VERIFIED |
| ARC-011 | V1 五日只读兼容且不伪造证据 | 兼容读取器 | V1 fixture 部分核验测试；真实五日浏览器检查 | VERIFIED |
| ARC-012 | 2026-08-03 后才判定缺失日 | 完整性日历 | 政策前、非交易日、缺失、正式日分类测试；月历检查 | VERIFIED |
| ARC-013 | 本地草稿 24 小时、单日一个、保存后清除 | IndexedDB 草稿仓储 | 到期、同日替换、显式清除测试 | VERIFIED |
| ARC-014 | 今日采集三段式问题优先、域卡、固定保存栏 | 桌面今日采集工作区 | 组件交互测试；真实桌面截图与六卡门禁检查 | VERIFIED |
| ARC-015 | 历史默认完整性、20 日摘要、60 日趋势 | 历史工作区和查询服务 | 查询 `limitCount: 60`；39 日趋势全部点位压入默认画布、最多 6 个横轴标签的回归测试 | VERIFIED |
| ARC-016 | 新采集保存 120 根日周月 K 线并绘制 MA5/20/60；旧档可派生回退；分时最多连续连接 5 日 | 抓取器与趋势投影器 | 真实腾讯接口三周期各返回 120 根；三周期均线测试；五日按日期升序首尾相连；全窗口归一化 | VERIFIED |
| ARC-017 | 数据源 5/10 日认证、变更重置、两次异常暂停 | 认证状态机 | 状态迁移测试通过；真实失败路径演练样本尚未产生 | IN_PROGRESS |
| ARC-018 | 生成但不实施 LLM 推广候选 | 合同生成器和验证工作区 | 无副作用合同测试；未认证真实按钮保持禁用 | VERIFIED |
| ARC-019 | JSON、XLSX、Markdown 三类导出 | 导出服务 | 真 XLSX、JSON/Markdown、大载荷哈希引用、30,000 字符无损分片测试；真实点击显示成功且无 32,767 报错 | VERIFIED |
| ARC-020 | 记录 10 个真实交易日容量再决定 R2 | 存储度量 | 10 日前不建议 R2 测试；历史 UI 显示 0/10 | VERIFIED |
| ARC-021 | 不物理删除正式数据 | 服务接口和 Firestore 规则 | 删除 API 已移除；仓储仅支持原因必填作废 | VERIFIED |
| ARC-022 | 桌面端范围，文案不宣称训练用途 | 所有归档 UI | 旧 UI/训练文案代码搜索；真实桌面完整交互检查 | VERIFIED |
| ARC-023 | Worker 自动采集、提醒、R2、LLM 历史工具留待后期 | 仅文档记录 | 代码边界检查 | DEFERRED |

## 证据登记

| 日期 | 提交 | 验证命令或人工检查 | 结果 | 覆盖 ID |
|---|---|---|---|---|
| 2026-08-09 | `feature/data-archive-center-v2` | `docs/data-archive/UI_ACCEPTANCE_MATRIX.md`：逐控件自动化与真实登录桌面验收 | 仅 ARC-017 保留真实证据缺口；旧 `northbound` 仅按 `LEGACY_SEMANTICALLY_INVALID` 只读隔离；ARC-023 按计划延期 | ARC-001 至 ARC-023 |
| 2026-08-09 | `feature/data-archive-center-v2` | `npm test -- --no-file-parallelism --maxWorkers=1` | 49 个测试文件、244 个测试通过 | ARC-001 至 ARC-022 |
| 2026-08-09 | `feature/data-archive-center-v2` | `npm run build` | Vite 生产构建通过；XLSX 保持独立懒加载分块 | ARC-019、ARC-022 |
| 2026-08-09 | `feature/data-archive-center-v2` | 归档范围定向 ESLint | 归档组件、服务和直接测试 0 错误 | ARC-001 至 ARC-022 |
| 2026-08-09 | `feature/data-archive-center-v2` | `npm run lint` | 全库既有基线仍有 541 个问题；本次定向范围无新增问题，不将全库 lint 记为通过 | 工程质量边界 |
| 2026-08-09 | `feature/data-archive-center-v2` | 真实宽度趋势、K 线、分时画布 DOM 测量 | 默认适应均为 0px 横向溢出；主动放大后才滚动；左轴保持原位 | ARC-015、ARC-016、ARC-022 |
| 2026-08-09 | `feature/data-archive-center-v2` | 真实腾讯行情接口只读探测 | 上证指数日、周、月 K 线请求 120 根，三个周期均返回 120 根 | ARC-016 |
| 2026-08-09 | `feature/data-archive-center-v2` | 真实登录桌面点击“导出所选日期证据包” | JSON、XLSX、Markdown 均触发下载；界面显示成功且不再出现 32,767 字符误报 | ARC-019、ARC-022 |
| 2026-08-09 | `feature/data-archive-center-v2` | 真实登录桌面导出后等待，以及关闭后重开 | 成功提示先出现，5 秒后消失；关闭期间计时继续，重开不残留 | ARC-019、ARC-022 |
