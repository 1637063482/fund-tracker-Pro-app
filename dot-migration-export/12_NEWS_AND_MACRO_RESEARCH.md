# 新闻与宏观数据研究路径

## 1. 运行时新闻路径

`fetchFinancialNews` 并发取得新浪聚合新闻和可选搜索结果，然后按标题合并、排序并构建证据包（[financial-news.js](../src/utils/ai/financial-news.js:176)）。新浪主题 feed 编号在同一模块 7–28 行定义：宏观 2509/2516/2511/2514，市场 2510/2515/2509，债券 2512/2509，基金 2513/2509。Feed 响应解析 `title/intro/ctime/url`；`ctime` 为秒级时间戳，优先 24 小时窗口，少于 3 条才放宽到 72 小时（同文件 34–75 行）。这是新闻聚合数据，不保证是公告原文。

搜索适配器可选 Tavily、Exa 与 Serper：Tavily POST 请求含 query/depth/topic/time window/domain filter；Exa 请求 query、numResults、published-date 下界与 highlights；Serper 请求 q/num/tbs。凭据只通过设置字段读取（`tavilyApiKey`、`exaApiKey`、`serperApiKey`），且 search module 要求自定义代理配置，不会直连失败后绕过代理（[search-engines.js](../src/utils/ai/search-engines.js:4), [search-engines.js](../src/utils/ai/search-engines.js:22), [search-engines.js](../src/utils/ai/search-engines.js:61), [search-engines.js](../src/utils/ai/search-engines.js:98)）。本次导出只列字段名，不包括密钥或代理主机。

搜索结果统一作为 `SEARCH_SUMMARY`，并带 `SEARCH_SUMMARY_NOT_ORIGINAL_DOCUMENT` 标记；无 URL 或发布时间会形成数据质量缺口。新闻簇只有在及时的一手来源直接文件可用，或有至少两个不同专业媒体域名支持时，才可进入 actionable clustering；context tier 和搜索摘要不作为官方行情、公告或政策原文（[news-evidence.js](../src/utils/ai/news-evidence.js:3), [news-evidence.js](../src/utils/ai/news-evidence.js:43), [news-evidence.js](../src/utils/ai/news-evidence.js:69), [news-evidence.js](../src/utils/ai/news-evidence.js:93)）。工具输出也显式显示来源等级、证据形式、链接、发布时间、首次抓取及过期时间；搜索结果即使有搜索引擎域名，也不因此变成原始市场报价（[handlers.js](../src/utils/ai/tools/handlers.js:892), [handlers.js](../src/utils/ai/tools/handlers.js:909), [handlers.js](../src/utils/ai/tools/handlers.js:958)）。

旧的非结构化搜索回退路径可能只保留标题/摘要，缺少 URL 和发布时间；这种结果不满足一手来源条件（[financial-news.js](../src/utils/ai/financial-news.js:81), [financial-news.js](../src/utils/ai/financial-news.js:88)）。若所有上游结果失败，工具返回 MISSING 或空，不把传闻补成事实。

源码还包含单独的 `src/my-cors-proxy.js` 新闻/search 代理路径：`/api/news`、RSSHub、Tavily、Exa、Serper 与 worker-search 的路由各自登记；Sina feed 是 `/api/news` 下游上游请求，不是另一个独立的 `/api/sina-news` 路由。独立代理文件不是 `wrangler-worker.toml.template` / Vite Worker 的入口；其代码存在不证明部署或可达。搜索摘要仍不能当成官方行情、交易所公告或政策原文，Worker 自动化 Sina feed 也与前端 `fetchFinancialNews` 是分开的调用路径（[my-cors-proxy.js](../src/my-cors-proxy.js:185), [my-cors-proxy.js](../src/my-cors-proxy.js:392), [my-cors-proxy.js](../src/my-cors-proxy.js:1958), [worker.js](../src/worker.js:781), [wrangler-worker.toml.template](../wrangler-worker.toml.template:3)）。

## 2. CPI、PMI 与人民银行数据

手工归档、LLM `fetchMacroSnapshot` 和独立 `handleGetMacroData` 工具各有调用路径，CPI/PMI 都请求 Eastmoney datacenter 最新月度行，使用 `RPT_ECONOMY_CPI` 或 `RPT_ECONOMY_PMI`、`columns=ALL`、`pageNumber=1`、`pageSize=1`、按 `REPORT_DATE` 倒序。CPI 单位按同比百分比解析，PMI 按指数点解析；路径/查询形状相同也不把三个消费者合成一个运行态（[archiveDataFetcher.js](../src/services/archiveDataFetcher.js:8), [market-snapshot.js](../src/utils/ai/market-snapshot.js:16), [market-snapshot.js](../src/utils/ai/market-snapshot.js:1196), [handlers.js](../src/utils/ai/tools/handlers.js:2394), [handlers.js](../src/utils/ai/tools/handlers.js:2415)）。

归档公开 PBOC 页面分别为统计调查司 M2/社融报告索引 `https://www.pbc.gov.cn/diaochatongjisi/116219/116225/index.html` 与货币政策司 LPR 索引 `https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125440/3876551/index.html`；my-cors 也有单独的 route-side fetch/parser 实现。它们是公开 URL，不是 private/config endpoint；registry 保留完整路径并分别记录 archive 与 standalone-proxy call paths。页面解析负责 M2、社会融资存量/增量和 LPR 1 年/5 年指标（[archiveDataFetcher.js](../src/services/archiveDataFetcher.js:13), [archiveDataFetcher.js](../src/services/archiveDataFetcher.js:14), [archiveDataFetcher.js](../src/services/archiveDataFetcher.js:862), [my-cors-proxy.js](../src/my-cors-proxy.js:18), [my-cors-proxy.js](../src/my-cors-proxy.js:19), [my-cors-proxy.js](../src/my-cors-proxy.js:79), [my-cors-proxy.js](../src/my-cors-proxy.js:123)）。央行公开页面通过索引和 HTML 标题/正文匹配目标报告，再取对应指标；这类 HTML/标题解析容易受版式或字段命名变化影响，失败会显式留空，而不是伪造最近值。

月度发布日期常只有日粒度。归档数据把 `fetchedAt` 与来源发布日期分开记录；没有页面时间戳时不会把下载时间冒充实际发布时间，`availabilityBasis` 说明首次观察只是一条可用时间下界。LLM snapshot 还会做 freshness 评估。2026-12-10 本地定向测试中，`marketSnapshotStatus.test.js` 的 2026-08 CPI/PMI fixture 仍期待 READY，但实际被 freshness 规则标为 STALE。此结果表明测试期望与当前日期/过期窗口冲突，不能据此认定采集器坏了或上游不新鲜；更不能把 fixture 当成实时宏观值。

研究脚本的 AKShare/Sina 外汇和连续期货接口属于历史研究层，不是当前归档或 LLM 运行时宏观数据。旧 `fetch_macro.py` 把失败后的“实时回退”注释与实现不一致：实现返回空列表，未形成实时 fallback（[fetch_macro.py](../scripts/backtest/data_ingest/fetch_macro.py:25)）。跨资产脚本曾用 Frankfurter 作为美元兑人民币研究主源，BOC 数据仅作补充；不要与当前 PBC 宏观指标混同（[fetch_cross_asset_v2.py](../scripts/backtest/data_ingest/fetch_cross_asset_v2.py:251)）。

## 3. 主力资金流与北向活动数据的边界

目前代码中 Eastmoney `f135`–`f140` 是主力/订单规模资金流字段族，而不是北向净流入字段。当前 LLM 合同声明 raw amount unit=`CNY`、derived unit=`CNY_YI`、`identityConfirmed=true`；观察日期按 f86 优先/f124 备用构造，有合法交易观察和完整字段时数据状态可以 READY，缺时点/字段则 missing/degraded（[main-fund-flow.js](../src/utils/ai/main-fund-flow.js:13), [main-fund-flow.js](../src/utils/ai/main-fund-flow.js:31), [main-fund-flow.js](../src/utils/ai/main-fund-flow.js:57), [main-fund-flow.js](../src/utils/ai/main-fund-flow.js:140)）。`licenseReview=PENDING`、`scoreUsable=false`、`actionUsable=false` 是彼此独立的授权/用途闸门，不应把许可待审说成原始单位合同不存在（同文件 214–255 行）。这些是当前代码声明；上游单位、字段含义及许可本轮没有实时认证。

独立的 Northbound 日成交活动 parser 读取上交所与深交所公开报告：沪市 `TOTAL_AMOUNT`（亿元）、`TOTAL_VOLUME`（万笔）；深市读取“当日交易总额（亿元人民币）”和“当日交易总笔数（万笔）”。必须是请求交易日且市场记录齐备。公开页没有可证明的观察时分，故 `observedAt=null`、最多 DEGRADED；`licenseReview=PENDING`、usage 仅 activity background，不能求净买卖方向或交易许可（[northbound-evidence.js](../src/utils/ai/northbound-evidence.js:73), [northbound-evidence.js](../src/utils/ai/northbound-evidence.js:87), [northbound-evidence.js](../src/utils/ai/northbound-evidence.js:108), [northbound-evidence.js](../src/utils/ai/northbound-evidence.js:182)）。本轮代码检索确认此 parser 没有接入当前 overnight quantitative snapshot；相关单测覆盖的是独立 parser/transport，不证明当前 LLM 正在消费北向数据。

`docs/ai/NORTHBOUND_FIELD_CONTRACT.md` 记录 2026-08 的历史一手页面验证，并明确早先把 `f136`–`f140` 当北向字段属于语义错误、当前产品已退休该 Northbound 方向、HKEX 买卖统计候选仍缺授权/文件样本/下载端点（该文档 5–7、17、27–29、147–174、190–214 行）。上述历史在线检查不是本次验证，也不证明端点现状。归档旧 helper 仍保留过时标签的静态代码/文档引用，应将其视为兼容/遗留风险，不可提升为现行字段合同。

## 4. 信用利差与利率

运行时债券利差工具经 Worker 请求 ChinaBond 页面，由 HTML 解析器识别两条 AAA 曲线（商业银行普通债、AAA 短融/中票）和国债曲线，匹配 1/3/5/10 年期并计算 `(信用收益率%-国债收益率%)*100` bp；方向只和同一曲线族、同期限、较早交易日比较。未来日期、重复记录、空值和异常绝对利差会被拒绝/审核；没有前值则不给方向（[bond-credit-spread.js](../src/utils/ai/bond-credit-spread.js:3), [bond-credit-spread.js](../src/utils/ai/bond-credit-spread.js:108), [bond-credit-spread.js](../src/utils/ai/bond-credit-spread.js:113), [bond-credit-spread.js](../src/utils/ai/bond-credit-spread.js:160)）。公开页计划发布时间 17:30+08 是业务日程，不是源页证实的发布时间；Worker publishedAt 为空、staleAfter 约 96h、许可审核标记待处理（[worker.js](../src/worker.js:38), [worker.js](../src/worker.js:93), [worker.js](../src/worker.js:158)）。前端工具验证 Worker 返回的来源、日期、曲线组合及方向合同，但本次没有 Worker 部署/真实页面验收（[handlers.js](../src/utils/ai/tools/handlers.js:2174), [handlers.js](../src/utils/ai/tools/handlers.js:2191), [handlers.js](../src/utils/ai/tools/handlers.js:2262)）。

回测 `fetch_credit_spread_v2.py` 通过 AKShare/ChinaBond `bond_china_yield` 分 330 天区间抓取历史曲线，保留原始帧、checksum 和 manifest；应用 T+1 保守可用假设，计算信用-国债利差（[fetch_credit_spread_v2.py](../scripts/backtest/data_ingest/fetch_credit_spread_v2.py:31), [fetch_credit_spread_v2.py](../scripts/backtest/data_ingest/fetch_credit_spread_v2.py:111)）。较早 `fetch_bond.py` 计算国债 10Y–2Y 期限利差或对比债券指数/ETF；那不是 AAA 信用利差，不能把 legacy 指标命名混用（[fetch_bond.py](../scripts/backtest/data_ingest/fetch_bond.py:24), [fetch_bond.py](../scripts/backtest/data_ingest/fetch_bond.py:50)）。

## 5. 新闻回测契约

历史事件研究保留事件链接、时区明确的 publish/first-seen/expiry、tier、cluster、taxonomy、因子、confidence 和影响理由；必要时间戳顺序必须成立。`PRIMARY` 可独立达到来源门槛；`PROFESSIONAL` 要两个不同域名同簇；`CONTEXT` 永不达标。该研究工具本身不自动把事件转入生产因子。README 还要求点时归档与 shadow validation 后才考虑影响因子（[README.md](../scripts/backtest/news_research/README.md), [event_contract.py](../scripts/backtest/news_research/event_contract.py:19), [event_contract.py](../scripts/backtest/news_research/event_contract.py:93), [test_event_contract.py](../scripts/backtest/news_research/test_event_contract.py:1)）。

## 6. 当前证据等级

本轮执行了本地 mocked Vitest 和 Python unittest。Python 五个研究合同/解析测试共 18 条全部通过。Vitest 13 个文件中 12 个通过，124 passed、1 skipped、1 failed；唯一失败是 CPI/PMI 日期精度测试在 2026-12-10 将 2026-08 历史 fixture 判为 STALE，而测试仍期待 READY。无端点实时请求、许可验证、代理/Worker 可达性验证或对生产数据的结论。具体命令和失败截断保存在 `audit/data_receipt.json`。
