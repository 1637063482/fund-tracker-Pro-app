# LLM 全工具证据审计

## 1. Unit A 结论

本文件是 `Unit A` 的静态基线，不是外部数据源或 Provider 的实测报告。

| 项目 | 已冻结值 |
| --- | --- |
| 分支 | `feat/llm-data-audit-remediation` |
| HEAD | `86e21c6` |
| 定义入口 | `src/utils/ai/tools-definitions.js:4` 的 `defineTools(settings)` |
| Handler 入口 | `src/utils/ai/tools/handlers.js:2724` 的 `HANDLER_MAP` |
| 注册/暴露入口 | `src/utils/ai/tools/registry.js:75` 的 `ToolRegistry` |
| 全配置工具数 | 27 |
| 本 Unit 修改 | 本审计文件与 `src/test/llmToolContract.test.js` |
| 外部调用 | 未调用真实 Provider、代理、行情/资讯接口或 Firestore |

Unit A 的 `STATIC_PASS` 只表示：定义名称、Handler 映射、注册中心暴露和 Provider 请求协议之间逐工具一致；它不表示 Handler 返回值、字段语义、时间新鲜度、外部接口或持久化已经通过。

## 2. 静态链路与过滤规则

### 2.1 定义到 Handler

`defineTools(ALL_SEARCH_SETTINGS)` 生成完整 27 项工具。`HANDLER_MAP` 必须恰好包含同一组名称，不能仅以数量相等作为通过条件。`ToolRegistry.has(name)` 同时检查当前暴露定义和 Handler，因此某个工具只有在两者都存在时才可执行。

### 2.2 Provider 转换

- OpenAI、DeepSeek、SiliconFlow 通过 `OpenAIAdapter` 使用相同的 `tools[].function` 结构；DeepSeek 不会获得另一套工具名称或隐式白名单。
- Gemini 通过 `GeminiAdapter` 将每一项转换为 `functionDeclarations`，递归清理 Gemini 不支持的 `additionalProperties`。
- `src/utils/ai/context-router.js:32` 当前固定返回 `FULL_REVIEW`；Unit A 未发现轻量模式对工具定义进行裁剪的路径。

### 2.3 有意存在的过滤

过滤不是“证据不足”判断，必须与工具名称逐项对应：

| 条件 | 保留/移除 | 代码位置 |
| --- | --- | --- |
| `useWebSearch=false` | 移除 5 个 Web 工具；其余非 Web 工具保留 | `registry.js:50-67,84-90` |
| `search_fund_products` 无 `serperApiKey`/`exaApiKey` | 移除该工具 | `registry.js:70-72` |
| `google_macro_search` 无 `serperApiKey` | 定义阶段不生成 | `tools-definitions.js:102-117` |
| `tavily_news_search` 无 `tavilyApiKey` | 定义阶段不生成 | `tools-definitions.js:120-135` |
| `exa_research` 无 `exaApiKey` | 定义阶段不生成 | `tools-definitions.js:138-146` |
| Gemini 2.x 无外部搜索密钥且联网开启 | 不组合内置搜索与函数搜索，保留非 Web 函数 | `registry.js:56-63` |
| Gemini 3 且联网开启 | 函数工具与 `googleSearch` 组合 | `registry.js:64-65`, `gemini.js:70-76` |

除上述密钥、联网开关和 Gemini 组合约束外，本 Unit 没有发现按“市场请求类型”“证据状态”或“成本”裁剪全量函数工具的静态过滤。

## 3. 27 项工具矩阵

矩阵中的 `STATIC_PASS` 仅覆盖 Unit A 的静态契约。Unit B 已完成八个指定 Handler 的受控动态测试；Unit C 已完成下方 11 个工具的源级受控审计；Unit D 已完成本节列出的八个工具的受控 Handler/Pipeline 动态测试。未执行项不能当作已验证结果。

| # | 分类 | 工具 | Handler | LLM 可获得的能力/数据边界 | Unit A 静态状态 | Unit B：Handler/证据动态测试 | Unit C：源/存储动态测试 | Unit D：Provider/管道动态测试 | Unit E：浏览器/真实验收 |
|---:|---|---|---|---|---|---|---|---|---|
| 1 | 净值行情 | `get_realtime_fund_data` | `handleGetRealtimeFundData` | 单只公募基金最新确认日净值、同类排名、阶段表现；不是盘中估值 | STATIC_PASS | PASS：2 项 fixture，READY/错代码 MISSING、时点/单位/实体 | 未执行：天天/新浪/蛋卷响应与代理解析 | 未执行：三类 Provider 工具调用续轮 | 未执行：登录后查询持仓基金并核对展示 |
| 2 | 净值行情 | `get_batch_fund_data` | `handleGetBatchFundData` | 批量最多 15 只基金的确认日净值与阶段表现 | STATIC_PASS | PASS：3 项 fixture，逐基金身份与 STALE | 未执行：批量去重、源切换、返回时点 | 未执行：批量 function call 与结果关联 | 未执行：多基金查询与页面展示 |
| 3 | 净值行情 | `get_fund_comparison` | `handleGetFundComparison` | 2-5 只基金资料、收益、费率；相关性需足够同日样本 | STATIC_PASS | PASS：2 项 fixture，日期对齐相关性与错代码 | 未执行：历史净值日期对齐与源失败 | 未执行：结构化结果续轮 | 未执行：对比结果可读性 |
| 4 | 净值行情 | `get_fund_history_data` | `handleGetFundHistoryData` | 近 30 个交易日确认日净值序列与最新确认日 | STATIC_PASS | PASS：2 项 fixture，有效序列 READY、空序列 MISSING | 未执行：历史接口/GBK/代理 | 未执行：图表前后工具链 | 未执行：对话中趋势分析 |
| 5 | 净值行情 | `get_market_historical_intraday` | `handleGetMarketHistoricalIntraday` | 指数/ETF 日周月 OHLCV、MA、ATR、RSI、暖机后的 MACD/布林；POC/VA 明确不可由日线还原 | STATIC_PASS | PASS：3 项 fixture，OHLCV/技术分层、全源 ERROR、节假日时效 | 未执行：腾讯/新浪/雪球及代理、交易日时效 | 未执行：多周期调用与证据引用 | 未执行：大盘复核真实数据链路 |
| 6 | 资讯搜索 | `get_financial_news` | `handleGetFinancialNews` | 新浪快讯及已配置搜索源的新闻；保留 URL/时间/来源等级，不查数字数据 | STATIC_PASS | 未执行：新闻上下文与可引用时间字段 | 未执行：新浪/Tavily/Exa/Serper 聚合去重 | 未执行：搜索结果 function call 续轮 | 未执行：联网复核与来源显示 |
| 7 | 资讯搜索 | `search_fund_products` | `handleSearchFundProducts` | 按策略检索最多 5 个待核验基金候选；不能直接推荐/记账 | STATIC_PASS | 未执行：密钥缺失、候选字段、后续核验要求 | 未执行：搜索源与 URL 解析 | 未执行：检索→基金数据核验串联 | 未执行：候选卡片与人工确认 |
| 8 | 资讯搜索 | `google_macro_search` | `handleSearchTools` | Serper 宏观/政策/事件定性搜索；禁查数字数据 | STATIC_PASS | 未执行：参数与上下文证据状态 | 未执行：Serper 真实响应（需配置） | 未执行：OpenAI-compatible/Gemini 搜索调用 | 未执行：联网开关开启后的页面流程 |
| 9 | 资讯搜索 | `tavily_news_search` | `handleSearchTools` | Tavily 突发事件、大盘异动和政策定性搜索；禁查数字数据 | STATIC_PASS | 未执行：时间范围与结果结构 | 未执行：Tavily 真实响应（需配置） | 未执行：工具结果注入与续轮 | 未执行：真实联网市场复核 |
| 10 | 资讯搜索 | `exa_research` | `handleSearchTools` | Exa 机构策略/中长期宏观长文检索；禁查净值/价格 | STATIC_PASS | 未执行：结果来源等级和缺口 | 未执行：Exa 真实响应（需配置） | 未执行：长文结果续轮容量 | 未执行：真实联网深度分析 |
| 11 | 市场机会池 | `get_market_opportunities` | `handleGetMarketOpportunities` | 读取活跃机会研究记录及上次条件；不读取或创建待办 | STATIC_PASS | 未执行：空池、过期、实体字段证据 | 未执行：Firestore 用户范围读取 | PASS：Firestore 查询成功且当前活跃集合为空时返回 READY/`CONFIRMED_EMPTY_STATE`，显式 `querySucceeded/historyComplete=true`；有效结果 READY 且保留实体/字段证据 | 未执行：机会池页面与对话一致性 |
| 12 | 市场机会池 | `upsert_market_opportunities` | `handleUpsertMarketOpportunities` | 新增/更新机会研究记录；必须有入场与失效条件；不记账 | STATIC_PASS | 未执行：条件完整性、DATA_GAP 保留 | 未执行：Firestore 写入/重复键/用户范围 | CONTRACT_GAP（已修复）：无效状态/代码/基金身份/许可边界均返回原生错误证据；有效记录是待持久化候选，不创建账本卡 | 未执行：人工确认后的机会池更新 |
| 13 | 实体操作 | `update_ledger` | `handleUpdateLedger` | 买入/卖出/补录交易流水；属于人工确认后的真实记账入口 | STATIC_PASS | 未执行：金额、日期、实体和错误证据 | 未执行：Firestore 交易写入与重复保护 | PASS：Schema/handler 强制 `evidenceMode/evidenceRefs`；删除强制传入稳定 `transactionId` 并按 ID 精确定位；新交易保存已核验 `unitNav/sharesDelta/fee`，旧记录缺历史回滚字段时 fail-closed；Pipeline 保留带证据状态的确认卡 | 未执行：拒绝/确认后的账本变化 |
| 14 | 实体操作 | `manage_plan_todo` | `handleManagePlanTodo` | 生成/修改/删除具体基金交易计划；指数只能出现在市场观察中 | STATIC_PASS | 未执行：基金/指数区分、DATA_GAP 候选卡 | 未执行：Firestore 待办写入与 ID | PASS：受控 valid action 返回原生确认证据并只生成待办候选；指数/宏观观察不得伪装成基金交易 | 未执行：指数计划拦截与基金计划确认 |
| 15 | 实体操作 | `update_decision_memo` | `handleUpdateDecisionMemo` | 写入战略备忘录；支持全局与基金代码层级及 Markdown | STATIC_PASS | 未执行：三层隔离、Markdown、证据引用 | 未执行：Firestore 备忘录写入/覆写 | CONTRACT_GAP（已修复）：handler 与 Schema 统一字符串 `coreLogic`、`target` 和 evidence refs；错误返回 `INVALID_MEMO_CORE_LOGIC_ARGS`，有效调用仅生成确认卡 | 未执行：备忘录历史展示 |
| 16 | 可视化与计算 | `generate_trend_chart` | `handleGenerateTrendChart` | 根据已提供数据生成金融图表，不负责补造数据 | STATIC_PASS | 未执行：数据长度、双轴、标记与边界 | 未执行：无外部源；核对 UI 图表渲染 | 未执行：图表调用与正文并存 | 未执行：真实对话图表可读性 |
| 17 | 可视化与计算 | `execute_javascript` | `handleExecuteJavascript` | Worker 沙箱中的探索性计算；结果标注为 LLM 计算，不重建禁用指标 | STATIC_PASS | 未执行：正常结果、异常、禁用指标边界 | 未执行：Worker 执行环境 | 未执行：计算结果续轮与证据标记 | 未执行：真实计算请求与页面展示 |
| 18 | 交易流水 | `get_fund_transaction_history` | `handleGetFundTransactionHistory` | 读取单只基金完整买入/卖出/分红流水 | STATIC_PASS | 未执行：空流水、排序、字段证据 | 未执行：Firestore 用户范围读取 | FALSE_DEGRADED（已修复）：空数组为 `MISSING/EMPTY_TRANSACTION_HISTORY` 且 `historyComplete=false`；非空历史 READY 并带完整元数据 | 未执行：组合复核中读取流水 |
| 19 | 宏观与估值 | `get_index_valuation` | `handleGetIndexValuation` | 指数 PE/PB/ROE/股息率及历史分位；含蛋卷评估标签 | STATIC_PASS | PASS：2 项 fixture，行情/估值分证据、缺估值时点 DEGRADED | 未执行：蛋卷响应字段映射与时效 | 未执行：多指数调用与引用 | 未执行：复核中估值可读性 |
| 20 | 宏观与估值 | `get_cross_asset_data` | `handleGetCrossAssetData` | 汇率、铜、油、黄金、期货等跨资产环境数据 | STATIC_PASS | 未执行：previous close、STALE、source observedAt | 未执行：腾讯/新浪期货源与交易时段 | 未执行：辅助工具结果不阻塞主结论 | 未执行：周末/盘中真实时效展示 |
| 21 | 宏观与估值 | `get_bond_market_data` | `handleGetBondMarketData` | 中债同日同期限 AAA-国债信用利差，单位 bp；不可用时 DATA_GAP | STATIC_PASS | 未执行：缺行、前日、方向、单位证据 | 未执行：CCDC 页面/代理可用性 | 未执行：错误结果不崩溃续轮 | 未执行：真实债市数据与缺口呈现 |
| 22 | 宏观与估值 | `get_macro_data` | `handleGetMacroData` | 读取 M2/社融/LPR 预计算快照及 CPI/PMI 补充；缺失不能搜索数字替代 | STATIC_PASS | 未执行：发布时间、预计算快照、DATA_GAP | 未执行：宏观数据源与字段映射 | 未执行：宏观结果注入 | 未执行：复核中宏观信息展示 |
| 23 | 风险指标 | `get_fund_risk_metrics` | `handleGetFundRiskMetrics` | 显式兼容基准上的 Beta/Alpha/下行风险/跟踪误差/Sharpe/回撤 | STATIC_PASS | PASS：1 项 fixture，按日期对齐、20 样本、基准元数据 | 未执行：基金与 CN 指数/ETF 日期对齐 | 未执行：风险工具调用与正文引用 | 未执行：单基金深度分析 |
| 24 | 打分存储 | `get_recent_scores` | `handleGetRecentScores` | 读取最近市场复核摘要、情景、许可、缺口与反证 | STATIC_PASS | 未执行：排序、正式/降级记录区分 | 未执行：Firestore 历史读范围 | PASS：受控空查询为显式确认的空状态且只读（无 setDoc/updateDoc/addDoc）；历史记录保留时点与实体/字段引用 | 未执行：市场复核历史查看 |
| 25 | 打分存储 | `store_scoring_snapshot` | `handleStoreScoringSnapshot` | 生成市场复核持久化候选，要求数据时点、反证、缺口和触发条件 | STATIC_PASS | 未执行：READY/DATA_GAP、INTRADAY/CLOSE 合同 | PIPELINE_LOSS（已修复）：完整复核正式记录保留许可、7日/20日展望、触发条件；DATA_GAP 自动降级尝试保留 previousPermission 与 assessmentContext；不完整持久化返回真实错误码 | 未执行：历史新增记录真实验收 |
| 26 | 深度微观结构 | `get_market_microstructure` | `handleGetMarketMicrostructure` | GC001/GC007 回购代理、期指基差；不得等同银行间 DR 或单独改变许可 | STATIC_PASS | 未执行：盘中/非盘中、数据源缺口 | 未执行：交易所行情源/代理 | 未执行：按需调用不阻塞主复核 | 未执行：真实大盘雷达按需探测 |
| 27 | Archive V2 历史查询 | `get_archive_market_history` | `handleGetArchiveMarketHistory` | 读取活动正式版本；排除降级/作废/旧记录；主力资金仅作带盲区上下文 | STATIC_PASS | PASS：2 项 fixture，asOf/正式收盘完整与排除摘要 | 未执行：Firestore 版本/记录/用户范围 | 未执行：历史证据进入复核 | 未执行：归档中心与对话数据一致性 |

## 4. Unit A 回归测试

新增 `src/test/llmToolContract.test.js`，测试的是公开静态边界：

1. 逐项冻结 27 个名称和分类，并校验定义名称集合与 `HANDLER_MAP` 集合完全相等。
2. 对每项逐项校验 `type=function`、参数对象、描述、Handler 函数、`ToolRegistry.has` 和 Prompt capability notice。
3. 对 OpenAI、DeepSeek、SiliconFlow 逐项校验请求体中的 `tools` 与注册定义一致。
4. 对 Gemini 逐项校验 `functionDeclarations` 名称、描述和参数不丢失，并确认没有 `additionalProperties`。
5. 逐工具验证联网关闭、密钥缺失、Gemini 2.x 组合限制和 Gemini 3 内置搜索分支。

执行结果：

```text
rtk vitest run src/test/llmToolContract.test.js
PASS (37) FAIL (0)

rtk vitest run src/test/toolCapabilityPolicy.test.js src/test/archiveHistoryTool.test.js src/test/providerAnswerContract.test.js
PASS (32) FAIL (0)
```

## 5. Unit A 发现与边界

### 已验证

- 全配置工具定义、Handler 映射和注册中心名称集合一致，当前为 27 项。
- OpenAI、DeepSeek、SiliconFlow 共享同一套逐工具函数定义；Gemini 有逐工具协议转换。
- 联网、外部搜索密钥和 Gemini 2/3 搜索组合是唯一在本静态链路中发现的工具暴露过滤来源。
- 当前上下文路由返回 `FULL_REVIEW`，没有发现轻量模式裁剪工具的静态路径。

### Unit A 未验证

- 每个 Handler 是否真实获取了完整数据、字段映射是否正确、单位和时间是否完整。
- 外部 API/代理是否可用，数据源失败后的恢复是否正确。
- `READY`/`DEGRADED`/`DATA_GAP` 是否在每个工具的证据生产中被正确判定。
- 工具调用循环是否让 DeepSeek/Gemini/OpenAI 完整接收结果并继续分析。
- Firestore 写入、待办/备忘录卡片、市场复核历史和浏览器真实展示。

## 6. Unit B：八个读取 Handler 与证据动态审计

### 6.1 范围与方法

Unit B 在执行基线 `f825444` 上完成，范围严格限定为以下八个读取工具：

`get_realtime_fund_data`、`get_batch_fund_data`、`get_fund_history_data`、`get_fund_comparison`、`get_market_historical_intraday`、`get_index_valuation`、`get_fund_risk_metrics`、`get_archive_market_history`。

新增 `src/test/llmToolEvidenceUnitB.test.js`，使用受控响应和存储 fixture，直接调用 `HANDLER_MAP`，断言真实返回的 `evidence.status/reason`、实体/字段绑定、时间点、单位和方法边界。共 17 项测试通过；其中“周五日 K 遇下一个法定节假日”的测试先在旧实现下红灯，再在使用 `holidayCalendar.isTradingDayKey` 的最小修复后转绿。

本 Unit 未调用真实 Provider、生产 Firestore 或 LLM 余额。未执行无密钥公共源采样（`PUBLIC_SAMPLE_NOT_RUN`）：当前没有安全配置的代理/录制源可供一次性采样；因此下面的自动化通过不代表外部源当前可用。

### 6.2 八个工具结果

| 工具 | 自动化证据 | 已确认边界 | 外部/后续边界 |
|---|---|---|---|
| `get_realtime_fund_data` | PASS：确认日净值 READY；返回代码不一致为 MISSING | NAV 明确是确认日净值，不冒充盘中估值；绑定基金实体、字段和精确交易用途 | 蛋卷接口及代理未做真实采样；源返回缺字段仍会降级 |
| `get_batch_fund_data` | PASS：逐基金身份不一致不纳入有效结果；旧净值为 STALE | 蛋卷失败后才使用东方财富结构；批量结果按基金实体分别产证据 | 两个外部源/代理未做真实采样；源不返回身份时不能证明代码归属 |
| `get_fund_history_data` | PASS：有效日期/净值序列 READY；空或全无效序列为 MISSING | 序列按日期规范化，空历史不会被当作可绘图或可交易证据 | 东方财富历史接口、代理和编码链路未做真实采样 |
| `get_fund_comparison` | PASS：两只有效基金及日期对齐相关性产证据；错代码不会成为有效实体 | 相关性要求至少 20 个同日收益样本；未满足时不产生伪精确值 | 蛋卷/历史源未做真实采样；外部源字段异常仍需 Unit C |
| `get_market_historical_intraday` | PASS：原始 OHLCV READY、技术窗口单独降级/禁用、全源失败为 ERROR；节假日延后时效边界 | POC/VA 保持 DISABLED；周五收盘后的 staleAfter 按项目节假日日历寻找下一个交易日 09:45，不硬编码周一 | 腾讯/代理未做真实采样；日线不能恢复真实价位成交量分布，指标窗口不足仍是合法边界 |
| `get_index_valuation` | PASS：行情与估值分别产证据；数值存在但估值观测时点缺失为 DEGRADED | 负 PE 不冒充有效 PE；估值的观测时点、现价时点和字段分别保留 | 蛋卷估值/腾讯行情未做真实采样；节假日行情时效仍需源级验证 |
| `get_fund_risk_metrics` | PASS：基金/基准先按日期对齐后计算，元数据与最新观测日绑定 | 基准合同、至少 20 个样本、价格类型和 `asOf` 必须满足；缺失/非法序列不会 READY | 东方财富/腾讯源未做真实采样；生产基准元数据与真实日期覆盖留待 Unit C/E |
| `get_archive_market_history` | PASS：`asOf` 之前的正式、收盘后、完整记录可 READY；不完整候选保留 DEGRADED | 归档读取为只读；正式版本、时间截面、排除摘要和记录实体均进入证据 | 未访问生产 Firestore；真实版本发布/权限/集合范围留待 Unit C/E |

### 6.3 Unit B 结论

- 已排除八个 Handler 中受测场景的几类代码误判：错基金代码被当成正确实体、空历史被当作有效序列、估值缺少观测时点却 READY、风险序列按数组位置对齐、归档不完整记录被静默当作正式数据，以及周五收盘在法定节假日后过早过期。
- `DEGRADED`/`MISSING`/`STALE`/`ERROR` 仍可能在真实运行中出现，但在本 Unit 已明确其对应的字段、样本、时间或外部源边界；这不是把缺口抹掉，也不是用自动化 fixture 证明生产源可用。
- Unit B 只完成上述八个工具。其余 19 个工具仍未执行动态审计，不能由本 Unit 结论替代。

## 7. Unit C：11 个工具源级证据动态审计

本 Unit 以 `e9a612c` 为起点，逐项走过工具定义、`HANDLER_MAP`、受控原始响应、handler 输出和 `EvidenceEnvelope`。新增 `src/test/llmToolEvidenceUnitC.test.js`（12 项确定性测试）以及微观结构源级回归 fixture；先在旧实现上确认 RED，再实施最小修复并转为 GREEN。测试只使用受控响应、Worker mock 和 fake clock，没有真实 LLM、Provider 或 Firestore 写入。

### 7.1 Unit C 矩阵

| 工具 | 分类 | 已确认事实与修复 | 尚未验证边界 |
|---|---|---|---|
| `get_financial_news` | `CONTRACT_GAP`（已修复） | 保留正文、URL、publisher、发布时间，并补齐 `observedAt`/`effectiveAvailableAt`/`staleAfter`、实体和字段引用；修正新浪时间先转无时区字符串后被本地时区二次解释的问题。`NEWS_CONTEXT_ONLY` 仍为 `DEGRADED`，只限制硬结论，不抹掉正文。 | 新浪及搜索源生产可用性、部署后的聚合结果未做外部采样。 |
| `search_fund_products` | `CONTRACT_GAP`（已修复） | 保留搜索源 URL/来源和候选代码引用；从 URL 行剔除六位数字提取，避免文章编号冒充基金代码；缺 key 明确为 `MISSING_SEARCH_PROVIDER_KEY`，候选仍保持 `UNVERIFIED_FUND_CANDIDATES`。 | 搜索源真实响应、候选基金后续净值核验和人工确认未验证。 |
| `google_macro_search` | `CONTRACT_GAP`（已修复） | Serper 原始结果 URL 进入摘要及结构化证据；缺 key 为显式 capability gap；摘要不是原文，继续 `DEGRADED`，不升级为事实证据。 | Serper key、代理和真实搜索响应未验证。 |
| `tavily_news_search` | `CONTRACT_GAP`（已修复） | 保留 Tavily URL、provider 和字段引用，明确搜索摘要只作上下文。 | Tavily key、代理和真实新闻时效未验证。 |
| `exa_research` | `CONTRACT_GAP`（已修复） | Exa 长文结果补回 `url` 来源，结构化证据保留查询、摘要和 source refs；不把摘要升级为原始文档。 | Exa key、代理和真实长文响应未验证。 |
| `generate_trend_chart` | `CONTRACT_GAP`（已修复） | 图表输出新增 `DERIVED`、`quickchart-config.v1` 的 `READY` 证据，仅标记为表达层，不声明市场事实；输入引用、实体/字段引用均保留。 | 未做浏览器图表渲染或 QuickChart 网络验证。 |
| `execute_javascript` | `CONTRACT_GAP`（已修复） | 普通 Worker 结果标记为 `DERIVED`/`LLM_CALCULATION_ONLY`，不能成为市场原始证据；POC/VA/VPVR 等重建请求继续 `DISABLED_FINANCIAL_RECONSTRUCTION`。 | Worker 真实运行环境和复杂用户代码未验证。 |
| `get_cross_asset_data` | `FALSE_DEGRADED`（已修复） | `previousClose` 缺失不再被源 `changePct` 掩盖；跨资产证据补齐 source、时间、单位、实体/字段引用。`FX_24X5`、`SGE`/`SHFE_OR_INE` 使用交易日历和各自开盘窗口计算 freshness，周末/节假日不硬编码为下一自然日。 | 腾讯/新浪真实响应、代理和部署时钟未验证。 |
| `get_bond_market_data` | `PASS`（源失败仍显式降级） | 受控的中债同日同期限 AAA-国债利差以 `BASIS_POINTS` 产出，spread/maturity/asOf 引用完整；源失败路径保留真实 `ERROR`，不以指数涨跌替代信用利差。 | 未调用真实 CCDC 页面/代理，许可、源可用性和前后日方向仍是外部边界。 |
| `get_macro_data` | `FALSE_DEGRADED`（已修复） | CPI/PMI 的 slash/date-time 发布时间可解析并进入 `observedAt`，计算 `staleAfter`；有效数值不再因发布时间解析失败而错误降级，缺发布时间仍显式 `DEGRADED`。 | Eastmoney 真实字段、发布时间语义和生产代理未验证。 |
| `get_market_microstructure` | `FALSE_DEGRADED`（已修复） | Sina/Worker 完整响应不再被固定覆盖为 `DATA_GAP`；保留 `overall_signal` 和 freshness 时间戳，fresh 且完整时为 `READY`，过期为 `STALE`。历史回放/合约口径仍以 `MISSING_REPLAY_CONTRACT` 质量旗标保留，不能单独改变许可。 | 真实新浪行情、Cloudflare Worker 部署和历史回放契约未验证。 |

### 7.2 自动验证与证据边界

```text
rtk vitest run src/test/llmToolEvidenceUnitC.test.js --no-file-parallelism --maxWorkers=1
PASS (12) FAIL (0)

rtk vitest run src/test/microstructureSource.test.js --no-file-parallelism --maxWorkers=1
PASS (2) FAIL (0)
```

Unit C 的断言覆盖每个目标工具的定义→handler 连线，以及结果的 `status/reason/source/observedAt/fetchedAt/staleAfter/unit/entityRefs/fieldRefs/requiredFor`；另外覆盖新闻发布时间/URL、搜索 source URL 和 key 缺失、图表/JS 派生边界、跨资产 previous close 与交易时段 freshness、中债同日同期限 bp、宏观发布时间和微观结构源信号。

未执行真实 Provider、真实外部公共源、真实 Cloudflare Worker、浏览器验收或生产 Firestore；因此本 Unit 不能宣称这些部署/网络边界已通过。没有安全且已配置的无密钥公共源可做一次样本调用，记录为 `PUBLIC_SAMPLE_NOT_RUN`。

## 8. Unit D：八个读取/动作/持久化工具动态审计

Unit D 以起始 HEAD `4f1f4f9` 为基线，使用受控 `HANDLER_MAP`、`ToolRegistry`、Pipeline adapter、回调和 Firestore store fixture，逐项覆盖定义→Handler→结果通道→`pendingActions`/证据链。共 30 项 Unit D 回归通过；未调用真实 LLM、DeepSeek、Provider、生产 Firestore 或浏览器，Firestore emulator 记为 `NOT_RUN`。

### 8.1 Unit D 工具矩阵

| 工具 | 分类 | 自动证据与修复 | 持久化/人工确认边界 | 外部边界 |
|---|---|---|---|---|
| `get_market_opportunities` | `PASS` | Firestore 查询成功且当前活跃集合为空时返回 `READY`、`CONFIRMED_EMPTY_STATE`、`querySucceeded=true`、`historyComplete=true`；有记录时 READY，实体/字段/时间元数据完整。 | 只读，不创建 TODO；用户范围 Firestore query 仍未做真实验证。 | 真实 Firestore 权限、部署数据和机会池页面未验证。 |
| `upsert_market_opportunities` | `CONTRACT_GAP`（已修复） | 空输入、状态、稳定 key、基金身份、许可和 ENTERABLE 标的边界均返回原生 ERROR 证据；有效记录带 action receipt。 | 仅生成 `market_opportunity_record` 待持久化候选，不写账本/下单；市场/指数观察不伪装成基金交易。 | 真实 Firestore 写入和人工确认后的机会池更新未验证。 |
| `update_ledger` | `PASS` | Schema/handler 强制 `READY_BACKED|DATA_GAP` 与实际 `evidenceRefs`；删除要求 `transactionId` 精确定位；新交易结果保存 `unitNav/sharesDelta/fee`，结果、Pipeline 卡片保留 `evidenceStatus/evidenceTrace`。 | 只生成 `requiresConfirmation` 记账卡；删除使用目标交易自身 `sharesDelta` 或可严格核验的 `unitNav/fee` 重算；旧记录缺历史字段返回 `MISSING_TRANSACTION_NAV`，不写真实账本，不以当前 `lastNav` 兜底。 | 登录、真实 NAV 代理、Firestore 事务和确认/拒绝 UI 未验证。 |
| `manage_plan_todo` | `PASS` | 受控 valid action 返回结构化确认证据、稳定 action receipt 和待办候选；金额、代码、标的类型边界保留。 | 需人工确认；指数/宏观只允许观察型、复核型待办，不等同交易许可。 | 真实待办回调/Firestore 和 ActionCard 页面未验证。 |
| `update_decision_memo` | `CONTRACT_GAP`（已修复） | Schema、Prompt、handler 对齐：`target`、字符串 `coreLogic`、决策类型和 evidence refs；非法 core logic 原生返回 `INVALID_MEMO_CORE_LOGIC_ARGS`。 | 有效调用只生成可确认/拒绝的 memo 候选，数据 DEGRADED 不静默丢卡；确认前不写正式备忘录。 | Markdown/UI 展示、Firestore 备忘录写入未验证，留待 Unit E。 |
| `get_fund_transaction_history` | `FALSE_DEGRADED`（已修复） | 空数组明确为 `MISSING/EMPTY_TRANSACTION_HISTORY`、`historyComplete=false`；非空 READY；身份、时间、字段引用完整。 | 只读；空结果不作为“完整历史”或交易许可。 | 真实用户范围读和组合复核中的页面链路未验证。 |
| `get_recent_scores` | `PASS` | 空查询是显式 `CONFIRMED_EMPTY_STATE`，历史读取无隐藏写副作用；受控 spy 确认未调用 `setDoc/updateDoc/addDoc`，结果含许可/缺口与证据元数据。 | 只读，不回填或改写历史。 | 真实 Firestore 历史排序、权限和线上数据未验证。 |
| `store_scoring_snapshot` | `PIPELINE_LOSS`（已修复） | 完整 READY 复核和自动持久化保留 `previousPermission`、7 日/20 日场景、许可、entry playbook、changeTriggers；DATA_GAP 降级尝试保留 `assessmentContext`；不完整记录返回 `INCOMPLETE_MARKET_REVIEW`。 | 正式快照由确认后的 action handler 持久化；降级尝试可追溯但不升级为正式许可，失败不吞真实原因。 | 真实 Firestore 写入、权限转换和历史新增记录未验证。 |

### 8.2 自动验证与限制

```text
rtk vitest run src/test/llmToolEvidenceUnitD.test.js --no-file-parallelism --maxWorkers=1
PASS (30) FAIL (0)

rtk vitest run src/test/llmToolEvidenceUnitD.test.js src/test/actionCancellationIntegration.test.js src/test/handlerNativeEvidence.test.js src/test/recentScoresEvidence.test.js src/test/marketReview.test.js src/test/chatPipelineTermination.test.js src/test/llmToolContract.test.js src/test/systemPrompt.test.js src/test/marketPolicy.test.js --no-file-parallelism --maxWorkers=1
PASS (210) FAIL (0)
```

Unit D 通过受控 fixture 检查每工具的 `status/reason/source/observedAt/fetchedAt/staleAfter/unit/entityRefs/fieldRefs/requiredFor`，以及成功结果是否有可追踪证据、动作是否只是确认卡、历史读取是否只读、市场复核字段是否跨 Pipeline 保留。`src/test/actionCancellationIntegration.test.js` 的 NAV fixture 改为有效受控 NAV，仅用于证明确认后正常写入路径；缺 NAV 的回归仍确认真实写入 fail-closed。未执行真实 Provider/代理/NAV/Firestore/browser，不能把本节自动化结果当作外部部署通过。

跨管道的 Provider 请求协议、答案/证据合同、UI/Markdown 结构和受控 Action dispatcher 已在 Unit E 自动验证；真实 Provider、浏览器登录、生产 Firestore 与外部源仍是后续外部边界。

## 9. Unit E：跨 Provider/Pipeline/UI 合同自动审计

Unit E 以当前起始 HEAD `6378fd8` 为基线，使用 fake adapter、受控 `EvidenceEnvelope`、`ToolResultChannel`、Pipeline 和 Firestore spy fixture；两份 Unit E fixture 测试在本次证据边界修正后共 23 项通过。未调用真实 Provider、真实行情/搜索源、生产 Firestore 或浏览器。

| 分类 | 自动化结论 | 证据与最小修复 | 外部/后续边界 |
|---|---|---|---|
| Provider/续轮 | PASS | OpenAI-compatible（含 DeepSeek `reasoning_content`）与 Gemini `functionCall/functionResponse` 续轮通过；`call.id`、assistant tool-call、tool result evidence、正文与 reasoning 分离保留；有 `tool_calls` 时继续下一轮 | 真实 Provider schema、thinking 行为、配额与网络未验证 |
| Answer-contract/Markdown | CONTRACT_GAP（已修复） | 结构化 answer-contract 的 content 转为可读 Markdown，不泄漏 raw JSON/claims/evidenceRefs；不可解析响应保留正文；普通 Markdown 未带结构化合同标记为 `UNASSESSED`（未完成逐 claim 审计，不等于证据否定，也不升级为 READY），格式损坏/不可信 JSON 仍为 `UNSUPPORTED`；Gemini thought 进入折叠 reasoning；`NOT_MARKET_EVIDENCE` 只阻止 `MARKET_PERMISSION/PRECISION_TRADE`，普通 JS 派生 FACT 仍可绑定，`NOT_FACT_EVIDENCE` 仍阻止图表支撑事实；标题、列表、表格通过实际 React 结构检查，ActionCard 不嵌入正文表格 | 浏览器字体/布局和真实 Provider malformed response 未验证 |
| 证据语义 | CONTRACT_GAP（已修复） | `requiredFor/entityRefs/fieldRefs` 缺省安全；`DEGRADED` 只影响关联 claim；风险指标、新闻/搜索摘要、宏观、估值、历史 K、图表、JS 均不是 precision-trade 的 execution-grade 证据；`NOT_FACT_EVIDENCE`、`NOT_MARKET_EVIDENCE` 保留各自边界；原生缺证据保留 handler 的真实原因 | 真实源时效、完整性和源级错误未验证 |
| pendingActions/存储 | PIPELINE_LOSS/CONTRACT_GAP（已修复） | READY/DATA_GAP 的 TODO/MEMO 保留人工确认卡；ledger 要求所有声明读取依赖整体 READY，且至少一个 `get_realtime_fund_data`/`get_batch_fund_data`/`get_fund_transaction_history` execution-grade READY；额外 READY 背景不否决，真实 DEGRADED/MISSING 仍 fail-closed；完整 score 复核保留字段链并进入 dispatcher/store，降级复核保存为 `DEGRADED_ATTEMPT`；`market_opportunity_record` receipt/dispatcher 路径不丢；确认/拒绝不等于已交易 | 真实 Firestore 权限、线上写入和浏览器 ActionCard 未验证 |
| 27 工具 channel | PASS | 参数化 `defineTools` 全 27 项 round-trip fixture，`toolName/callId/output/evidence/pendingActions` 在 OpenAI/Gemini 结果通道保留 | 未做 27 次真实外部调用 |
| History/Radar | PASS（受控） | 历史首条 user 与 role 顺序保留；现有受控 runtime acceptance 覆盖 Radar `FETCH_NOW`、`DEGRADED`、失败状态进入初始 LLM 请求 | 登录态、真实 Radar source/provider 仍 `UNVERIFIED` |

自动化执行：

```text
rtk vitest run src/test/llmToolEvidenceUnitE.test.js src/test/llmToolEvidenceUnitE.actions.test.js --no-file-parallelism --maxWorkers=1
PASS (23) FAIL (0)

相关 Provider/Pipeline/答案合同/Markdown/Action/history/market-review 回归合计
PASS (199) FAIL (0)
```

本 Unit 的 `PASS` 仅表示受控 fixture 的跨层合同完整；真实 DeepSeek/OpenAI/Gemini、真实外部行情/搜索/代理、生产 Firestore、浏览器登录与 ActionCard 视觉/交互均为 `UNVERIFIED`。本 Unit 未写生产数据、未部署、未调用真实浏览器或 Provider。

## 10.1 Unit F：量化雷达域级并行与超时降级修复

本节基于 `feat/llm-data-audit-remediation` 基线 `8d283d5`，针对量化快照阶段的部分成功数据被整体丢弃缺陷。确认的调用链为 `orchestratorChat` 的单个量化阶段包裹完整 `fetchQuantitativeSnapshot`；快照内部原先串行等待行情、成交额、主力资金流、宏观和行业资金流，任一未完成请求会触发外层阶段超时并由 `createMissingQuantitativeSnapshot` 将五个域统一标记为 `MISSING`。

修复涉及 `src/utils/ai/market-snapshot.js`、`src/utils/ai/market-data.js` 与 `src/test/quantitativeSnapshot.test.js`：行情、主力资金流、宏观和行业资金流按域并行，并分别采用明确的域级预算（market 30s、mainFundFlow 10s、macro 15s、sectorFlow 10s）；成交额在行情结果可用后以 10s 预算单独有界读取。域级超时只生成该域的 `MISSING`/上下文降级状态并保留其他域结果，调用方取消继续传播；行情域通过合并调用方与域超时 signal 保留内部请求中止能力。所有证据状态、快照汇总状态和持久化输入继续由原有结构生成，未将缺失数据伪装为 `READY`。

回归测试先在旧实现上 RED（`PASS (18) FAIL (1)`）：主力资金流 fixture 永不完成时，快照在 25ms 内无法返回；修复后 GREEN（`PASS (19) FAIL (0)`），宏观与行业流仍分别保留 `DEGRADED`/`READY`，主力资金流仅自身为超时降级。受影响编排、取消、行情、证据与策略回归合计 `PASS (220) FAIL (0)`。这些均为本地 fake timer/fixture 自动化证据，不代表真实 Provider、外部行情代理、Firestore、浏览器或部署验收；本 Unit 未调用真实 Provider、未写生产数据、未部署。

## 10. 后续 Unit 的验收门

- **Unit C：数据源与持久化动态测试**：使用录制响应/代理 fixture 以及 Firestore emulator 或受控 store，验证原始响应到结构化证据、版本写入和读取的字段不丢失；失败时保留真实错误原因。Unit B 的八个工具应优先进入源级回归，其余 19 个工具仍待后续覆盖。
- **Unit D：Handler/存储动态测试**：继续补齐其余工具的源级、持久化和权限边界；不得用受控 fixture 替代真实外部源结论。
- **Unit E 后续外部验收**：登录 localhost，按工具分组执行真实行情/搜索/归档/复核操作，核对控制台、正文、证据面板、卡片和 Firestore 历史；涉及真实 Provider 时控制调用次数并记录外部边界。

只有当 B-E 完成后，才能对“工具数据源确实没有证据”与“代码丢失/误判证据”作逐工具结论。Unit A 不对任何真实数据缺口作 READY/FAILED 判定。
