# LLM 数据审计整改闭环矩阵

## 2026-08-21 当前审计增量

当前业务审计对象为 `2228bd05fd7a1ba66f47f72389dfa8c76967d096`。本轮 `cde2f7f` 收口 Worker 鉴权缺省绕过、旧债券路由、CCDC 时间字段、非 READY 正文和 Action cancellation；`workerRouteTopology.test.js`、Worker 独立构建与 canonical lint 合同均已纳入验证。

本次验证记录：全量串行 Vitest **106 files / 654 tests（654 passed / 1 skipped / 0 failed）**；生产构建 **1873 modules**；Worker 独立构建 **4 modules**；LLM regression **PASS（5 files / 12 errors / 0 warnings / newFiles=11）**；LLM diff-aware **PASS（39 changed files / 0 added-line errors）**；全仓 ESLint **475 errors / 8 warnings** 为既有基线。线上 Worker、Cloudflare secret/KV/Cron、Firestore rules/测试账户、真实四 Provider、浏览器交互与 CCDC/Cboe 许可仍为 `PENDING`。

## 结论与口径

本矩阵对应当前审计对象（生成报告前业务提交）`2228bd0`（完整 SHA：`2228bd05fd7a1ba66f47f72389dfa8c76967d096`）；该提交包含 Worker/聊天安全修复、独立构建合同和 canonical lint 合同，前序 `eec6693` 补齐历史 K 线非数值/负成交量校验。业务代码比较基准为 `d321069f120c320bdef7c41acc45d5513b2b74e7`；报告提交仅更新审计产物，不构成线上部署证明。

右下角 `PortfolioChat` 普通投资助手的完整链路（Context/Wrapper → provider → tool registry/handlers → 结果回灌）是主验收范围；单基/组合一键分析是次要旁路，保留其独立 finding 与关闭状态，但不主导总体运行验收结论。

- `24 CONFIRMED_CODE_DEFECTS`：全部已在代码层消除不安全输出，或以 fail-closed/禁用状态隔离；其中若干能力仍等待真实 Provider、浏览器或数据产品验收。
- `2 PENDING_DECISION_OR_EXTERNAL_EVIDENCE`：DEC-01 目标金额语义、DEC-02 北向字段语义。
- `1 ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE`：Archive V2 是否接入 LLM。
- `27 TOTAL_AUDIT_FINDINGS`：由 2026-08-12 修订基线 23 项加本轮沿 PortfolioChat 实际注入链路发现的 4 项确定性问题组成；这是当前 HEAD 的工作基线，不是最终封顶数量。

状态解释：`CLOSED_CODE` 表示自动化证据支持代码缺陷已关闭；`SAFE_DISABLED` 表示错误能力已不可达，但真实能力尚未恢复；`RUNTIME_ACCEPTANCE_PENDING` 表示不能据自动化测试宣称真实 Provider/浏览器已验收；`OWNER_DECISION_PENDING` 表示不得由实现线程代替产品所有者决策。

## 27 项闭环记录

| ID | 原级别/分类 | 发现 | 代码证据 | 修复提交 | 自动化证据 | 运行时验收/剩余风险 | 当前状态 |
|---:|---|---|---|---|---|---|---|
| 01 | P0 / CONFIRMED | 伪信用利差以两个债券指数涨跌幅相减并冒充 bp 利差 | `tools/handlers.js` 旧指数路径已移除；`tools/handlers.js` 中债 Worker 路径 | `52de7f9`, `6ba7ed6`, `95c76f7`, `bb0251e` | `bondCreditSpread.test.js`, `bondCreditSpreadWorker.test.js`, `bondMarketTool.test.js`；官方源 live 测试 `5/5` | 官方同日同期限水平与前一有效交易日方向已接入；极端利差 fail-closed；95c76f7/bb0251e 仅关闭代码边界，真实 Worker 部署、CCDC 许可、Provider、浏览器和 Firestore 仍为外部 PENDING | `STRUCTURED_SOURCE_IMPLEMENTED_RUNTIME_AND_LICENSE_REVIEW_PENDING` |
| 02 | P0 / CONFIRMED | 基金相关性使用 NAV 水平且按数组位置连接 | `tools/handlers.js:228-243` | `afb2b26`, `703acba`, `c9fbe34`, `fadab02` | `fundMetricSafety.test.js`, `aiSeriesMetrics.test.js` | 仅共同日期收益率且样本不少于 20 才可输出；异常净值/日期/重复日期 fail-closed | `CLOSED_CODE` |
| 03 | P0 / CONFIRMED | 风险指标存在代理解包、日期错配、MDD 恢复和空值传播错误 | `tools/handlers.js:1177-1252` | `91000fb`, `307fa57`, `c9fbe34`, `40ef4dd` | `fundRiskMetrics.test.js`, `highRiskEvidenceMigration.test.js` | 基准必须显式兼容；真实 QDII/债券/商品基准元数据覆盖仍需数据产品建设 | `CLOSED_CODE` |
| 04 | P0 / CONFIRMED | MACD 初始化、量价分桶和布林窗口标签错误 | `tools/handlers.js:360-433,502,701-857` | `5d621f9`, `62d9b13`, `078bc23`, `8843003` | `technicalIndicators.test.js`, `marketTechnicalSafety.test.js` | MACD/ATR/RSI/布林已修；重复日期去重并降级；仅日线 OHLCV 无法恢复真实 POC/VA，继续禁用 | `CLOSED_CODE_AND_SAFE_DISABLED` |
| 05 | P0 / LATENT | 一键分析把有限输入称为绝对 Ground Truth 并要求精确交易动作 | `prompts/analysis.js:29,97` | `40af219`, `6be7791`, `7f904fc` | `analysisPrompt.test.js`, `analysisDegradedChain.test.js`, `analysisModalIntegration.test.jsx` | 功能开关保持 OFF；四 Provider 与浏览器验收通过前不得部署启用 | `CODE_FIXED_RUNTIME_ACCEPTANCE_PENDING` |
| 06 | P1 / CONFIRMED | 联网开关没有在统一能力层过滤，Gemini 搜索与函数工具冲突 | `orchestrator.js:114-115; registry.js:12-13; adapters` | `ef436a3`, `3445b6e` | `toolCapabilityPolicy.test.js` | 真实 Provider 的开/关组合仍需验收；默认 Gemini 保留基础函数 | `CODE_FIXED_RUNTIME_ACCEPTANCE_PENDING` |
| 07 | P1 / CONFIRMED | UI 工具轮次与底层硬上限不一致，终止原因不可靠 | `tool-budget.js:2,38; PortfolioChat.jsx:1629` | `d52520e`, `3445b6e` | `toolBudget.test.js`, `chatPipelineTermination.test.js` | 达到上限时不重复最终文本；真实流式行为待 Provider 验收 | `CLOSED_CODE` |
| 08 | P1 / CONFIRMED | 持仓缓存键无法区分同日等市值换仓 | `precompute.js:8-18` | `c9fbe34`, `81da58e`, `3445b6e` | `contextRoutingSemantics.test.js` 及预计算回归 | 缓存键已包含稳定持仓摘要与证据覆盖；仍需观察大组合性能 | `CLOSED_CODE` |
| 09 | P1 / CONFIRMED | NAV 回退/手工市值缺来源、观察时间和陈旧状态 | `useBaseFundsData.js:37-44; services/navFetcher.js:25-180; utils/ai/context-manager.js:11-42; utils/ai/precompute.js:18-95` | `81da58e`, `341d54e`, `3445b6e`, `8d0bfa5`, `e06fd0f`, `d182009`, `8cf3778`, `6d3d980`, `b4d0ca0`, `12f0d6a`, `bb0251e`, `201ca9a` | `aiContextFreshness.test.js`, `contextRoutingSemantics.test.js`, `fundMetricSafety.test.js`, `navFetcherTransport.test.js` | 按基金保留来源和覆盖率；确认净值来源统一保留 sourceDate/observedAt/effectiveAvailableAt/staleAfter，严格拒绝部分数值；陈旧阈值以来源观测时间为锚点而非抓取时间，effectiveAvailableAt 进入 freshness wrapper 与 Prompt；bb0251e 收紧 staleAfter 边界，201ca9a 将 NAV 证据时点显式回灌工具输出；真实四源日期语义与默认源仍需运行抽样验收，真实 Provider、浏览器、Firestore、Worker 部署和 CCDC license 仍为外部 PENDING | `CLOSED_CODE` |
| 10 | P1 / PENDING | `targetAmount` 与累计利润相减可能不符合总资产目标语义 | `usePortfolioStats.js:60-61` | 未实施 | 仅静态证据；无可验证产品合同 | 等待 DEC-01；公式、UI、Prompt 必须在同一语义下修改 | `OWNER_DECISION_PENDING` |
| 11 | P1 / CONFIRMED | 顶层 READY 未保守聚合必需行情子域 | `market-data.js:468-552` | `dc014c6`, `c9fbe34`, `40ef4dd`, `6b0be20`, `0657d69`, `6ba7ed6`, `95c76f7`, `bb0251e`, `201ca9a`, `eec6693` | `marketSnapshotStatus.test.js`, `marketDataDetail.test.js`, `marketSnapshotEvidence.test.js`, `marketToolProxyFreshness.test.js`, `historicalMarketSourceContract.test.js` | 缺失子域会传播 MISSING/DEGRADED；污染数字字段按资产/子域降级；核心行情与宽度旁路统一代理轮换；201ca9a 修复缺失/降级行情子证据导致的 READY 雷达聚合绕过；eec6693 进一步拒绝非数值或负成交量的 K 线源行；95c76f7/bb0251e/201ca9a/eec6693 仅关闭代码边界，真实 Provider、浏览器、Firestore、Worker 部署和 CCDC 许可仍为外部 PENDING | `CLOSED_CODE` |
| 12 | P1 / CONFIRMED | 行情 `asOf` 使用抓取时间而非观察时间 | `market-data.js:613-616` | `dc014c6`, `c9fbe34`, `3445b6e`, `6b0be20`, `0657d69`, `6ba7ed6`, `95c76f7`, `bb0251e`, `201ca9a`, `eec6693` | `marketData.test.js`, `marketSnapshotStatus.test.js`, `marketSnapshotEvidence.test.js`, `evidenceProvenance.test.js`, `marketToolProxyFreshness.test.js`, `historicalMarketSourceContract.test.js` | `observedAt/fetchedAt/staleAfter` 已分离；未知时间戳或污染数字字段不得 READY；代理首源失败继续轮换；201ca9a 继续强制 freshness 三时间合同并阻止不完整父级放宽 READY 子级；eec6693 进一步拒绝非数值或负成交量的 K 线源行；95c76f7/bb0251e/201ca9a/eec6693 仅关闭代码边界，真实 Provider、浏览器、Firestore、Worker 部署和 CCDC 许可仍为外部 PENDING | `CLOSED_CODE` |
| 13 | P1 / CONFIRMED | 未验证正式收盘的旧快照可进入 VR 历史窗口 | `market-snapshot.js:423-455` | `707d24f`, `40ef4dd`, `dbed20d`, `bb0251e` | `fundMetricSafety.test.js`, `pendingEvidenceDecisions.test.js`, `turnoverHistory.test.js` | 实时 VR 改用东方财富两指数同日历史成交额；bb0251e 收紧共享 freshness 边界；旧快照/Archive V2 仍不作为历史来源，DEC-03 保留为独立归档决策；真实 Provider、浏览器、Firestore、Worker 部署和 CCDC license 仍为外部 PENDING | `EXTERNAL_HISTORY_IMPLEMENTED_ARCHIVE_CONTRACT_PENDING` |
| 14 | P1 / PENDING | 北向 `f136-f140` 仅因可转数字即标 READY，字段语义未证实 | `market-snapshot.js:9,251-272` | `40ef4dd`（fail-closed）, `b6de288`（DEC-02 官方证据更新）, `a161f9f`, `9c77d6f`, `ba08366` | `pendingEvidenceDecisions.test.js`, `northboundDailyTurnover.test.js`；`NORTHBOUND_FIELD_CONTRACT.md` | `b6de288` 核对 [HKEX/SSE/SZSE 官方披露](https://www.hkex.com.hk/News/Market-Communications/2024/2404122news?sc_lang=en)：北向实时买入/卖出/总成交额不再公开；DQB 是含买单、卖单和调整项的额度余额，不是净流入；SH/SZ 买卖日统计属于需授权/付费候选。`a161f9f` 接入独立 `NORTHBOUND_DAILY_TURNOVER` 官方 SH/SZ 收市活动度背景，`9c77d6f` 对齐官方 SSE POST/GET、JSONP 与大写字段，`ba08366` 记录当前直连 live 验证环境；该证据缺少来源观察时刻，状态最多 `DEGRADED`，不得映射净流入、方向或交易许可。`f136-f140` 继续 `MISSING_UNVERIFIED_FIELD_SEMANTICS`，Worker/代理可达性、字段字典和衍生使用许可仍 PENDING，不恢复 READY | `EXTERNAL_EVIDENCE_PENDING` |
| 15 | P1 / CONFIRMED | 跨资产缺时点/来源，且 Prompt 虚称 VIX 已注入 | `utils/ai/tools/handlers.js:1395-1422; utils/ai/orchestrator.js:27-184,233-266` | `40ef4dd`, `4574e95`, `0657d69`, `6ba7ed6`, `95c76f7`, `bb0251e`, `201ca9a`, `053f9e8`, `48d8465`, `bac6205` | `evidenceProvenance.test.js`, `marketSnapshotEvidence.test.js`, `marketToolProxyFreshness.test.js`, `fundRiskMetrics.test.js`, `vixOvernightEvidence.test.js` | 逐资产元数据已补，未知观察时点保持 DEGRADED；053f9e8 接入 Cboe VIX_DAILY_CLOSE 官方日收盘背景，保持 observedAt=null、DEGRADED、licenseReview=PENDING，不得称实时 VIX 或触发交易许可；48d8465 拒绝负值、非有限值和异常 OHLC 行；bac6205 补齐 cross-asset effectiveAvailableAt，risk metrics 过期时同步输出和 evidence 状态；污染字段 fail-closed、代理首源失败轮换；201ca9a 将缺任一 freshness 时间的 READY NUMERIC/MARKET 数据降为 DEGRADED；95c76f7/bb0251e/201ca9a/053f9e8/48d8465/bac6205 仅关闭代码边界，真实 Provider、浏览器、Firestore、Worker 部署和 CCDC 许可仍为外部 PENDING | `SAFE_DEGRADED_DATA_PRODUCT_PENDING` |
| 16 | P1 / CONFIRMED | Exa/Serper 搜索结果丢失 URL，无法核验 | `search-engines.js:149-181` | `40ef4dd` + 当前工作树传输合同 | `newsEvidence.test.js`, `highRiskEvidenceMigration.test.js`, `searchTransportContract.test.js` | 未配置显式搜索代理时 fail-closed；已配置时保留来源，搜索摘要仍只能作 DEGRADED 背景 | `CODE_FIXED_RUNTIME_ACCEPTANCE_PENDING` |
| 17 | P1 / CONFIRMED | 自动 Worker 微观结构数据错误标成 HUMAN_REVIEW | `utils/ai/tools/handlers.js:2202-2227` | `40ef4dd`, `95c76f7`, `bb0251e`, `bac6205` | `highRiskEvidenceMigration.test.js`, `evidenceProvenance.test.js`, `microstructureContract.test.js` | bac6205 将输出标为程序预计算并明确人工复核必需；来源数据本身仍受采集质量约束；95c76f7/bb0251e/bac6205 仅关闭代码边界，真实 Provider、浏览器、Firestore、Worker 部署和 CCDC 许可仍为外部 PENDING | `CLOSED_CODE` |
| 18 | P2 / CONFIRMED | 宏观 READY 必需项不含 CPI/PMI | `market-snapshot.js:407-414` | `dc014c6`, `c9fbe34`, `40ef4dd` | `marketSnapshotStatus.test.js`, `marketSnapshotEvidence.test.js` | 缺失指标逐项 MISSING；真实发布时间语义仍不能由抓取时间代替 | `CLOSED_CODE` |
| 19 | P2 / CONFIRMED | 问候/轻量请求仍注入账户汇总和完整 System Prompt | `context-manager.js; prompts/wrapper.js` | `81da58e`, `341d54e` | `contextRoutingSemantics.test.js`, `systemPrompt.test.js` | minimal wrapper 已收紧；需在浏览器确认不同意图路由没有 UI 回归 | `CLOSED_CODE` |
| 20 | P2 / CONFIRMED | OCR 确认后的 AI 重调用遗漏上下文和状态回调 | `components/Chat/actionHandlers.js:60-63` | `341d54e`, `3445b6e` | `ocrContextInjection.test.js`, `ocrConfirmationCancellation.test.js` | OCR 页码不可得时明确 MISSING；确认链取消仍需浏览器交互验收 | `CODE_FIXED_RUNTIME_ACCEPTANCE_PENDING` |
| 21 | P1 / CONFIRMED | Gemini 同轮同名工具结果按名称串线 | `tools/channel.js:19,30-31; adapters/gemini.js:113-120` | `b9df44f`, `3445b6e`, `40ef4dd` | `geminiToolResultIdentity.test.js`, `toolResultChannel.test.js` | 本地与 Provider function id 已关联；真实 Gemini 并发调用仍待验收 | `CODE_FIXED_PROVIDER_ACCEPTANCE_PENDING` |
| 22 | P1 / CONFIRMED | 一键分析调用不存在的 `adapter.sendMessage` | `orchestrator.js:28; adapters 无 sendMessage` | `be600e9`, `f0d92e2`, `7f904fc` | `analysisDispatch.test.js`, `analysisCancellation.test.js`, `analysisModalIntegration.test.jsx` | provider-neutral single-shot 已恢复；功能开关继续 OFF，等待四 Provider/浏览器原子验收 | `CODE_FIXED_RUNTIME_ACCEPTANCE_PENDING` |
| 23 | — / BOUNDARY | Archive V2 当前不接入 LLM | `src/services/dataArchiveV2/**; src/utils/ai/** 无查询路径` | 未实施 | `pendingEvidenceDecisions.test.js` 与架构静态复核 | 等待所有者接受长期边界，或批准按需只读接入与严格时间旅行工程 | `ARCHITECTURE_BOUNDARY_PENDING_ACCEPTANCE` |
| 24 | P1 / CONFIRMED | 量化快照隐式 staleAfter 以抓取时间而非来源观察时间为锚点，旧行情可能被误标为新鲜 | `utils/ai/market-snapshot.js:596-640,769-790; utils/ai/tools/handlers.js:1395-1422,2052-2103` | `23a3928`, `95c76f7`, `2fbccfb`, `bb0251e`, `201ca9a`, `053f9e8`, `48d8465`, `bac6205` | `quantitativeSnapshot.test.js`, `marketSnapshotEvidence.test.js`, `marketToolProxyFreshness.test.js`, `fundRiskMetrics.test.js`, `vixOvernightEvidence.test.js` | 已按 observedAt/asOf 计算过期时间；缺观察时间或已过期时降级；201ca9a 进一步覆盖所有 READY NUMERIC/MARKET freshness 三时间缺失及父子状态传播；bac6205 补齐 cross-asset/risk NUMERIC evidence 的 effectiveAvailableAt、staleAfter，并在观察日边界同步降为 STALE；053f9e8/48d8465 的 VIX_DAILY_CLOSE 保持 observedAt=null、DEGRADED，不能绕过 freshness 合同；仍需真实源抽样验收；95c76f7/2fbccfb/bb0251e/201ca9a/053f9e8/48d8465/bac6205 仅关闭代码 freshness 边界，真实 Provider、浏览器、Firestore、Worker 部署和 CCDC 许可仍为外部 PENDING | `CLOSED_CODE` |
| 25 | P1 / CONFIRMED | PortfolioChat/core 直接拼接 marketText，绕过统一 EvidenceEnvelope 状态与时效合同 | `utils/ai/orchestrator.js:176-180; utils/ai/core.js:119-124` | `b5492db`, `95c76f7`, `2fbccfb`, `bb0251e`, `201ca9a`, `053f9e8`, `48d8465` | `quantitativeSnapshot.test.js`, `analysisPrompt.test.js`, `vixOvernightEvidence.test.js` | marketText 仅作为结构化快照中的可读摘要注入，非 READY 摘要不得支持确定性建议；201ca9a 要求雷达 READY 必须同时具备显式预取与证据状态标记；053f9e8/48d8465 仅将 Cboe VIX_DAILY_CLOSE 作为带来源的 DEGRADED 日收盘背景，不得冒充实时 VIX 或支持确定性交易许可；仍需真实 Provider payload 验收；95c76f7/2fbccfb/bb0251e/201ca9a/053f9e8/48d8465 仅关闭代码 injection 边界，真实 Provider、浏览器、Firestore、Worker 部署和 CCDC 许可仍为外部 PENDING | `CLOSED_CODE` |
| 26 | P2 / CONFIRMED | 宏观数据集已注入但逐指标记录缺少 observedAt/fetchedAt/qualityFlags，无法区分字段级缺失与可用状态 | `utils/ai/market-snapshot.js:407-438` | `b77540f` | `marketSnapshotStatus.test.js` | 每个指标显式携带时间与质量标记；来源发布时间未知时保持 DEGRADED | `CLOSED_CODE` |
| 27 | P1 / CONFIRMED | `get_macro_data` 在 CPI/PMI 源失败时省略字段级记录，成功字段也仅以字符串摘要返回，LLM 无法区分具体缺失指标 | `utils/ai/tools/handlers.js:1591-1680` | `d822834` | `marketSnapshotStatus.test.js`, `marketToolProxyFreshness.test.js` | CPI/PMI 每个字段均返回结构化 `MISSING`/`DEGRADED` 证据、单位、来源、观测期和质量标记；真实来源发布时间仍需外部验收 | `CLOSED_CODE` |

## 2026-08-21 Worker 路由闭环补充

注：ID 01 表格中的历史 `5/5` 是旧审计记录；本轮未执行 CCDC live 源调用，当前仅保留 fixture 与 Worker 合同证据。

`cde2f7f` 同时覆盖三条统一入口：`/api/bond-credit-spreads` 使用 CCDC 官方源与 Bearer 鉴权，`/api/market-microstructure` 使用同一 `SYNC_SECRET` 与 named bridge，`/api/sync` 在 secret 缺失时固定 `503`，`/api/test_cron` 固定 `404`，旧 `/api/bond-yields` 固定 `410`。`src/test/workerRouteTopology.test.js` 已验证成功路径、未配置 secret、错误凭据和定时入口隔离；`build:worker` 验证独立打包。Worker 线上部署、KV/Cron、Firestore rules、真实 Provider、浏览器和许可仍为 `PENDING`。

## 自动化验收快照

- `rtk npx.cmd vitest run --no-file-parallelism --maxWorkers=1 --silent`：Windows 全量串行完成，合计 **106 files / 654 tests (654 passed / 1 skipped / 0 failed)**；仅有既知 jsdom `window.scrollTo` 环境提示。
- `rtk npx.cmd vitest run src/test/workerRouteTopology.test.js --no-file-parallelism --maxWorkers=1`：统一 Worker 路由拓扑 **1 file / 3 tests passed**；仅证明本地路由/鉴权合同，不证明线上部署。
- 自审计补充：`fadab02` 让异常基金净值/日期/重复日期 fail-closed；`6b0be20` 让行情、分时和 K 线拒绝数字前缀污染；`0657d69` 让指数估值/跨资产/宏观/隔夜外盘拒绝污染数字；`6ba7ed6` 统一行情代理轮换并限制极端信用利差；`8d0bfa5` 让基金工具展示层也不回灌污染数值；`e06fd0f` 让基金对比证据携带净值观测与陈旧时间；对应回归均已纳入上述分组计数。
- `rtk npm run build`：通过；1873 modules；Vite 保留大于 500 kB 的 chunk 提示。
- `$env:RUN_LIVE_CCDC='1'; rtk npx.cmd vitest run src/test/bondCreditSpreadWorker.test.js --no-file-parallelism --maxWorkers=1 --testTimeout=30000`：本轮未调用官方 live 源；fixture 与 Worker 路由合同通过，不等同于 Worker 部署或许可审查通过。
- `rtk npm run lint:llm`：通过；聚合执行 file+rule 与 diff-aware 两道门禁。
- `rtk npm run lint:llm:regression`：通过；当前 LLM 范围 5 个有存量问题文件、12 errors、0 warnings、newFiles=11，没有 file+rule 回归。
- `rtk npm run lint:llm:diff -- --base d321069`：通过；39 个变更文件，新增/修改行 0 个 ESLint error。
- `rtk npm run lint`：未通过；全仓当前 475 errors / 8 warnings，包含 Android 构建产物、临时补丁脚本和历史源码。本批不以修复其他存量错误抵消新增错误。

## 尚不能声明的结论

- 不能声明 Gemini、DeepSeek、OpenAI、SiliconFlow/自定义 OpenAI 兼容路径已在真实服务上通过。
- 不能声明一键分析重新生成可部署启用；功能开关必须继续关闭。
- 不能声明 Firestore、外部行情源、附件上传、手机端或浏览器交互已完成验收；CCDC Worker 部署和许可审查也仍未完成。
- 不能把安全降级的跨资产、北向或 POC/VA 描述成真实数据能力已经恢复；实时 VR 仅在东方财富两指数同日成交额、当前交易日和至少 20 个前置交易日全部满足时可用，旧归档 VR 仍未启用。
- Cboe VIX 仅作为 `VIX_DAILY_CLOSE` 每日收盘背景，保持 `observedAt=null`、`DEGRADED` 和 `licenseReview=PENDING`，不得称实时 VIX 或触发交易许可；真实 Provider、浏览器、Firestore、Worker 部署和许可审查仍为 `PENDING`。
