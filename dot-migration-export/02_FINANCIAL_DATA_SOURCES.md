# 金融数据来源与采集路径审计

审计范围：前端净值和行情、手工官方数据归档、LLM 行情/宏观/新闻采集、只读归档历史工具，以及 `scripts/backtest` 下的数据导入与研究脚本。此文只记录本地静态实现和本地测试；本轮没有调用外部端点、Firebase、Cloudflare Worker，也没有打开回测输出或私有备份。因此所有 URL 的当前可达性、字段现状和授权状态均未在本轮实时确认。

## 1. 数据面概览

| 数据面 | 主要来源 | 当前用途 | 静态/测试状态 |
|---|---|---|---|
| 基金净值 | 天天基金估值 JSONP、Sina、蛋卷；Eastmoney 历史净值作确认/回退 | 持仓自动净值；允许按配置切换来源 | transport mock 有覆盖；未做实时请求 |
| UI 市场行情 | 腾讯、Sina、雪球 | 指数/债券 ETF 行情轮询 | 解析静态可见；代理节点来自配置，本次不读取配置值 |
| 手工归档 | 腾讯行情、腾讯分钟/K线、同花顺涨跌分布、Eastmoney 宽度/涨跌停/主力流向/行业流、Eastmoney CPI/PMI、央行报告 | 用户显式预览并保存 `archive_snapshot.v1` / V2 版本 | 源码与 mock 测试覆盖；现场网络和 Firebase 未验证 |
| LLM 行情与宏观 | 腾讯行情/分钟/K线、Eastmoney 宽度/涨跌停/主力流向、宏观与行业流 | 单独构造定量快照给模型；失败会降级或缺失 | parser/状态测试覆盖；非实时验收 |
| LLM 新闻 | Sina 聚合资讯 + Tavily、Exa、Serper 搜索摘要 | 新闻线索与来源聚类 | 新闻契约/传输 mock 测试；搜索结果不是原始官方文件 |
| 归档回测与研究 | AKShare 接口、同花顺历史宽度、通达信日线压缩档、公开 ChinaBond 数据 | 离线回测/数据准备；不等于生产运行时数据源 | 仅本地解析和契约测试；网络采集脚本没有运行 |

## 2. 基金净值与市场行情

### 基金净值

`fetchFundNavService` 在 [navFetcher.js](../src/services/navFetcher.js:67) 根据设置选择来源，并对基金代码去重。天天基金使用 JSONP 字段 `dwjz`、`jzrq`；Sina 使用 GBK 响应字段；蛋卷使用 `data.fund_derived.unit_nav`、`end_date`、`fd_name`；Eastmoney `f10/lsjz` 提供最近一期确认净值，作为 `tiantian_lsjz` 的主动来源以及其他来源异常时的回退（[navFetcher.js](../src/services/navFetcher.js:52), [navFetcher.js](../src/services/navFetcher.js:95), [navFetcher.js](../src/services/navFetcher.js:132), [navFetcher.js](../src/services/navFetcher.js:152), [navFetcher.js](../src/services/navFetcher.js:168)）。

净值日期不是源提供的精确观察时刻。`parseConfirmedNavDate` 把日期统一映射到 `Asia/Shanghai` 当日 15:00，并记录 convention 质量标记；这是应用约定，不是源端发布时间证明。净值值要求为正且有限数（[navFetcher.js](../src/services/navFetcher.js:4), [navFetcher.js](../src/services/navFetcher.js:25), [navFetcher.js](../src/services/navFetcher.js:45)）。

### UI 市场行情

`fetchMarketData` 支持腾讯 `qt.gtimg.cn`、Sina `hq.sinajs.cn` 与雪球实时报价端点（[marketFetcher.js](../src/services/marketFetcher.js:12)）。腾讯解析当前价、涨跌和百分比；Sina 由现价与昨收计算差值及涨跌幅；雪球读取 JSON 的 `current/chg/percent`。腾讯/新浪的中文响应按 GBK 解码。默认来源经过配置的 `PROXY_NODES`，雪球额外走 AllOrigins；用户自定义 proxy 是单路径请求，失败不会自动换 provider（[marketFetcher.js](../src/services/marketFetcher.js:23), [marketFetcher.js](../src/services/marketFetcher.js:36), [marketFetcher.js](../src/services/marketFetcher.js:86)）。配置文件包含 Firebase 标识和可能的内部代理地址，故本次未读取，导出统一用 `<configured PROXY_NODES>` 占位。

`useMarketPolling` 默认 5 秒轮询；定时轮询回调按交易时间过滤，但 effect 初次进入仍会调用一次 `manualFetch()`，所以“非交易时段不自动轮询”不等于“任何情况下都不发请求”（[useMarketPolling.js](../src/hooks/useMarketPolling.js:21), [useMarketPolling.js](../src/hooks/useMarketPolling.js:45), [useMarketPolling.js](../src/hooks/useMarketPolling.js:48)）。定时请求失败时，非自定义代理才递增代理节点（同文件 33–39 行）。

### AI 基金资料与历史

AI 基金资料工具至少分成三种接口路径，不能只记作“Eastmoney/蛋卷源”：`FundMNNBasicInformation` 提供基金基础资料及可用的费率字段，Danjuan `/djapi/fund/{fundCode}` 被实时资料、批量资料和比较工具复用；Eastmoney `/f10/lsjz` 的 `pageSize=30` 供基金历史工具，`pageSize=160` 供风险指标计算。这两种历史请求的窗口和调用用途不同（[handlers.js](../src/utils/ai/tools/handlers.js:386), [handlers.js](../src/utils/ai/tools/handlers.js:489), [handlers.js](../src/utils/ai/tools/handlers.js:533), [handlers.js](../src/utils/ai/tools/handlers.js:648), [handlers.js](../src/utils/ai/tools/handlers.js:2799)）。

指数估值使用 Danjuan `/djapi/index_eva/dj?page={page}&size={size}`，代码传 `page/size`；供应商可回看上限本地未认证（[handlers.js](../src/utils/ai/tools/handlers.js:1870), [handlers.js](../src/utils/ai/tools/handlers.js:1879)）。当前源码检索没有发现 `FundMNRateDetail` 调用，也没有发现 `pageSize=100` 的基金净值历史请求；基础信息响应中的费率字段不能证明存在独立费率详情端点。注册表单独记录 30/160 两种请求，并把未发现项保留为缺口，不从无关 100 根行情 K 线推测基金历史接口。

## 3. 手工归档采集

归档采集入口是 `fetchArchiveSnapshot`；15:00（上海时间）后才将阶段标记为 `POST_CLOSE_OFFICIAL`，并并行拉取行情、市场宽度、主力资金流、行业资金流和宏观数据，再读取已归档历史中的换手率（[archiveDataFetcher.js](../src/services/archiveDataFetcher.js:1029)）。`App.jsx` 明确该流程为手动捕获：行情轮询、净值刷新和持仓状态不会触发归档；用户先预览再显式保存，保存 degraded 数据需要理由（[App.jsx](../src/App.jsx:720), [App.jsx](../src/App.jsx:769), [App.jsx](../src/App.jsx:815)）。

主要来源和计算如下：

- **指数/债券 ETF**：腾讯报价字段含现价、昨收、开高低、涨跌幅和成交额；成交额源单位为万元，按 `amountWan / 10000` 汇总为亿元。分钟数据取腾讯分钟响应；日、周、月 K 线请求最多 120 根，行情清单固定在 `archiveMarketConfig.js`。([archiveDataFetcher.js](../src/services/archiveDataFetcher.js:210), [archiveDataFetcher.js](../src/services/archiveDataFetcher.js:283), [archiveDataFetcher.js](../src/services/archiveDataFetcher.js:324), [archiveDataFetcher.js](../src/services/archiveDataFetcher.js:336), [archiveMarketConfig.js](../src/services/archiveMarketConfig.js:1))
- **市场宽度**：同花顺 `rise_fall` 是首选，要求状态码有效且各字段长度一致；涨跌数从等级计数求和并包含涨停/跌停数，范围标为沪深京 A 股（含 ST）。失败时 Eastmoney `ulist` 与涨跌停事件端点仅生成降级记录，范围和采样语义不同，且不猜测未验证的字段。([archiveDataFetcher.js](../src/services/archiveDataFetcher.js:405), [archiveDataFetcher.js](../src/services/archiveDataFetcher.js:474))
- **主力资金流**：LLM 专用解析合同明确 `rawAmountUnit=CNY`、展示派生单位 `CNY_YI`，并将代码内的字段关系标为 `identityConfirmed=true`（[main-fund-flow.js](../src/utils/ai/main-fund-flow.js:13)）。满足有效交易日观察时间（优先 f86、其次 f124）且六个原始字段齐全时，状态分支可以为 READY；缺时点/字段或非交易观察会缺失/降级（同文件 31–38、57–105、140–161 行）。`licenseReview=PENDING` 与数据状态是不同维度；即使数据 READY，`scoreUsable`/`actionUsable` 仍始终为 false（同文件 214–255 行）。这表示本地解析器宣告的单位合同，不代表本轮已在线核验上游字段定义、单位真实度、算法或许可。归档 `archiveDataFetcher.js` 中较早 helper 仍可标 `EASTMONEY_RAW_UNVERIFIED`，不可把该 legacy 标记移植到当前 LLM 合同（[archiveDataFetcher.js](../src/services/archiveDataFetcher.js:614), [archiveDataFetcher.js](../src/services/archiveDataFetcher.js:651)）。
- **行业资金流**：Eastmoney 分页抓取行业列表，记录页面数量与 `f124` 时间一致性；金额按 `1e8` 转为亿元。缺页或时间不一致会降级/缺失，不假装全量完成（[archiveDataFetcher.js](../src/services/archiveDataFetcher.js:782)）。
- **宏观**：CPI/PMI 取 Eastmoney 最新月度记录；M2、社融及 LPR 由央行公开报告/页面解析。采集时 `fetchedAt` 是本地抓取时刻；页面实际发布时间缺失时不推断，`effectiveAvailableAt` 采用首次观测时间下界并带 `availabilityBasis` 说明（[archiveDataFetcher.js](../src/services/archiveDataFetcher.js:862)）。

归档网络请求由 `archiveDataFetcher` 自己控制：配置自定义 proxy → 上游直连 → AllOrigins；每次请求 12 秒超时、`no-store`，重试耗尽返回 MISSING/DEGRADED（[archiveDataFetcher.js](../src/services/archiveDataFetcher.js:116), [archiveDataFetcher.js](../src/services/archiveDataFetcher.js:153)）。这与 LLM 的代理 helper 并非同一容错策略。

## 4. LLM 定量行情、宏观和信号

`fetchAdvancedMarketSnapshot` 对 LLM 单独访问腾讯报价、腾讯分钟/K 线、Eastmoney 宽度与涨跌停，不读取归档行情代码；宽度 JSONP 直连失败后改走统一代理，涨跌停端点单独经代理轮换（[market-data.js](../src/utils/ai/market-data.js:424), [market-data.js](../src/utils/ai/market-data.js:457), [market-data.js](../src/utils/ai/market-data.js:517), [market-data.js](../src/utils/ai/market-data.js:565)）。腾讯原始行情要求至少 40 个 `~` 分隔字段，并检查时间戳；分时每 15 分钟抽样，同时保留最新点；K 线严格解析 OHLCV，ETF 优先前复权序列、缺少时回落原始序列并标注复权口径（[market-data.js](../src/utils/ai/market-data.js:211), [market-data.js](../src/utils/ai/market-data.js:236), [market-data.js](../src/utils/ai/market-data.js:289), [market-data.js](../src/utils/ai/market-data.js:311), [market-data.js](../src/utils/ai/market-data.js:393)）。

`fetchQuantitativeSnapshot` 并行取行情、宏观、行业流和主力流（[market-snapshot.js](../src/utils/ai/market-snapshot.js:1864), [market-snapshot.js](../src/utils/ai/market-snapshot.js:1882), [market-snapshot.js](../src/utils/ai/market-snapshot.js:1902), [market-snapshot.js](../src/utils/ai/market-snapshot.js:1932), [market-snapshot.js](../src/utils/ai/market-snapshot.js:1957)）。主力流把 `f135`–`f140` 作为 `MAIN_FUND_FLOW`，当前代码声明 raw unit `CNY`、derived `CNY_YI`、`identityConfirmed=true`；合法交易观察时间和全字段齐备时 source status 可为 READY。许可仍 PENDING 是单独维度；不论 source status，`scoreUsable:false`、`actionUsable:false`（[main-fund-flow.js](../src/utils/ai/main-fund-flow.js:13), [main-fund-flow.js](../src/utils/ai/main-fund-flow.js:57), [main-fund-flow.js](../src/utils/ai/main-fund-flow.js:140), [main-fund-flow.js](../src/utils/ai/main-fund-flow.js:214)）。当前代码合同不代表外部上游单位/字段含义/许可已独立认证。

宏观输入包括 CPI/PMI、央行 M2/社融/LPR 与行业流。端点可以成功返回当前最新一条，但 `market-snapshot` 同时会按 observation date 和 freshness 重新分配 READY/STALE；`marketSnapshotStatus.test.js` 当前有一例旧日期夹具仍断言 READY，按 2026-12-10 执行则实际为 STALE，详见验证记录。

## 5. 新闻与研究型获取

实时新闻先并发取新浪聚合 feed 和结构化搜索。Sina 通过 4 个主题 feed 编号组合宏观/市场/债券/基金资讯；发布时间以 feed 的秒级 `ctime` 解析，若 24 小时内不足 3 条才扩至 72 小时。Tavily、Exa、Serper 只在对应用户配置的凭据和自定义代理存在时请求；无代理或错误时返回空结果，避免绕过应用代理边界（[financial-news.js](../src/utils/ai/financial-news.js:7), [financial-news.js](../src/utils/ai/financial-news.js:34), [financial-news.js](../src/utils/ai/financial-news.js:43), [search-engines.js](../src/utils/ai/search-engines.js:4)）。

搜索结果统一标记 `SEARCH_SUMMARY`，本地契约明确不是原始公告/原文。可行动新闻簇要求及时的一手来源，或至少两个不同专业媒体域名；搜索摘要本身不具备证据资格（[news-evidence.js](../src/utils/ai/news-evidence.js:43), [news-evidence.js](../src/utils/ai/news-evidence.js:69), [news-evidence.js](../src/utils/ai/news-evidence.js:93)）。新闻工具在输出中携带 URL、发布时间、首次观察、过期时间和 source tier；检索到了摘要不等于查证了行情数值或官方结论（[handlers.js](../src/utils/ai/tools/handlers.js:892), [handlers.js](../src/utils/ai/tools/handlers.js:909), [handlers.js](../src/utils/ai/tools/handlers.js:958)）。

回测 `news_research` 另有 point-in-time 事件契约：保留来源 URL、时区、发布/首次出现/过期时刻、来源层级、事件类型、影响方向、理由及置信度；专业媒体至少两个独立域名，同域重复不算独立；评论类只作背景，不进入因子评分（[README.md](../scripts/backtest/news_research/README.md), [event_contract.py](../scripts/backtest/news_research/event_contract.py:19), [event_contract.py](../scripts/backtest/news_research/event_contract.py:93)）。

## 6. 历史研究源与生产边界

`scripts/backtest/data_ingest` README 将历史数据层声明为研究用途、与生产 handler 隔离；跑采集任务需联网，本轮未运行（[README.md](../scripts/backtest/data_ingest/README.md)）。本地脚本覆盖同花顺分钟宽度、通达信日线档、AKShare/Sina 连续期货、上金所现货、ChinaBond 收益率、B 端汇率、行情指数/ETF、估值、SHIBOR 和部分 Northbound历史。各自数据质量和覆盖限制记录在 [03_DATA_SOURCE_REGISTRY.json](./03_DATA_SOURCE_REGISTRY.json) 与 [13_DATA_QUALITY_AND_EVIDENCE.md](./13_DATA_QUALITY_AND_EVIDENCE.md)。

AKShare 不是一个单一源条目：注册表分别记录 `stock_zh_a_spot_em`、`stock_zh_index_daily`（A 股指数与债券指数用途）、`bond_zh_us_rate`、`fund_etf_hist_em`、`bond_china_yield`、`stock_hsgt_hist_em`、`stock_index_pe_lg`、`rate_interbank`、`futures_main_sina`、`futures_zh_daily_sina`、`currency_boc_sina` 和 `spot_hist_sge`；精确 HTTP URL 由 AKShare 管理且未固定于仓库。`index_zh_a_hist_min_em`、BaoStock `query_history_k_data_plus`、mootdx `StdQuotes.index` 是独立的未获取分钟线候选。`fetch_cross_asset_v2.py` 中 Frankfurter 仅有研究声明，未确认可执行 HTTP 调用，不能计为已采集源；`fetch_macro.py` 文档提到的 `fx_spot_quote` / `index_series_cri` 本轮代码路径未确认实际调用（具体定义和状态见注册表/覆盖核对）。

脚本名中的 `fetch_*` 不证明数据已下载齐全。注册表标记 `researchOnly`，通达信解析脚本只解析用户提供的 zip，不在代码中下载；5 分钟指数历史仍未获取；历史北向脚本注释对免费 API 截止日互相矛盾；微观结构函数名写 basis，但当前代码只取期货收盘价，没有对齐现货并计算基差（见 `source_registry_v2.json` 和对应脚本 refs）。

## 7. 请求代理与验证边界

统一 LLM proxy helper 顺序尝试用户自定义 URL、AllOrigins JSON、corsproxy raw、codetabs raw；禁用浏览器缓存、读取可用文本后解包 AllOrigins，不额外重试端点本身（[proxy.js](../src/utils/ai/proxy.js:2), [proxy.js](../src/utils/ai/proxy.js:12), [proxy.js](../src/utils/ai/proxy.js:44), [proxy.js](../src/utils/ai/proxy.js:87)）。归档请求器的 direct fallback 是独立实现。市场行情轮询依赖配置节点。本次没有读取 private endpoint/token/Firebase identifier，导出只保留公开端点路径和凭据字段名。

`src/my-cors-proxy.js` 的独立 fetch handler 声明 17 个 API 路径，另含通用 CORS 转发 helper；它不等于 Cloudflare 主 Worker。仓库配置的 Worker 入口均指向 `src/worker.js`，其源码分派 `/api/sync` POST、`/api/bond-credit-spreads` GET、`/api/market-microstructure` GET、`/api/test_cron` GET。前三条检查 Authorization/配置 secret；静态检查 `test_cron` 对应 handler 未见 route-level auth。路径代码和构建入口是静态证据，不证明独立代理或 Worker 已部署、可达（[vite.worker.config.js](../vite.worker.config.js:7), [wrangler-worker.toml.template](../wrangler-worker.toml.template:3), [worker.js](../src/worker.js:143), [my-cors-proxy.js](../src/my-cors-proxy.js:185)）。

注册表有 93 条独立接口/路由/研究函数记录，其中 53 条为源码中有明确公共 HTTPS 模板的上游调用路径（34 个去重 host/path），16 条是精确到函数名但底层 HTTP 由 AKShare/BaoStock/mootdx 管理的接口；另分开列出 17 个 standalone my-cors 路由和 4 个主 Worker 路由。记录数量不是实时端点数或认证数据源数。URL 候选索引的 2,133 条字符串里有测试/文档/输出清单等词法候选；候选索引不等于已执行请求，未解开的 host/path 留在覆盖核对缺口中。

本地测试证明 mock 传输、解析、时间状态和归档验证按 fixtures 工作，不证明当前第三方接口仍在线、配额/字段未变、浏览器/Worker 可达、生产 Firebase 保存成功或数据许可已获批。注册表 `verification.live` 均为 `NOT_PERFORMED_THIS_AUDIT`；文档里较早的 Northbound 在线观察（2026-08）仅作历史背景，不能当成本轮或当前状态确认。

## 接口逐项手册（由最终注册表生成）

本附录逐项保留03注册表的全部字段；没有另行推断接口行为。未固定的库管理HTTP、未验证限制、私有配置占位符仍按原状态保留。来源和测试引用均相对仓库根目录；本轮未做在线认证。

### 1. fund_nav_tiantian_estimate

**提供平台**

天天基金

**来源/传输类型**

direct_jsonp

**完整URL或库管理模板**

https://fundgz.1234567.com.cn/js/{fundCode}.js?rt={cacheBuster}

**请求方法/传输**

GET script/JSONP

**请求参数**

```json
[
  "fundCode",
  "rt"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "dwjz",
    "jzrq",
    "name"
  ],
  "units": {
    "dwjz": "CNY per fund unit"
  },
  "timezone": "Asia/Shanghai calendar date; observation time inferred by app convention",
  "frequency": "最新已确认日净值；此运行路径读取dwjz/jzrq，不消费盘中gsz",
  "history": "仅最近一条已确认日净值；endpoint/id名称不代表应用使用盘中估值"
}
```

**解析与转换**

JSONP jsonpgz，核对fundcode并仅解析dwjz与jzrq；不读取gsz。日期按应用约定映射上海15:00，并非源时分证明。来源src/services/navFetcher.js:112-116。

**主备/重试/缓存/缺失处理**

8 second timeout; on failure other configured fallback Eastmoney confirmed NAV; no source-level cache described.

**源码路径与行号**

```json
[
  "src/services/navFetcher.js:67-125"
]
```

**实现状态**

CURRENT_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/navFetcherTransport.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 2. fund_nav_sina

**提供平台**

Sina Finance

**来源/传输类型**

direct_text_via_configured_proxy

**完整URL或库管理模板**

https://hq.sinajs.cn/list=f_{fundCode}

**请求方法/传输**

GET text via configured proxy

**请求参数**

```json
[
  "fundCode"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "configured proxy, if required by runtime route"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "quoted payload field[1] NAV",
    "quoted payload field[4] date"
  ],
  "units": {
    "NAV": "CNY per fund unit"
  },
  "timezone": "Asia/Shanghai date; 15:00 convention for date-only observation",
  "frequency": "latest quote",
  "history": "none"
}
```

**解析与转换**

GBK text parser; strict finite positive NAV; confirmed date convention applied.

**主备/重试/缓存/缺失处理**

On failure use Eastmoney latest confirmed NAV endpoint.

**源码路径与行号**

```json
[
  "src/services/navFetcher.js:132-151"
]
```

**实现状态**

CURRENT_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/navFetcherTransport.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 3. fund_nav_danjuan

**提供平台**

蛋卷基金

**来源/传输类型**

direct_json

**完整URL或库管理模板**

https://danjuanfunds.com/djapi/fund/{fundCode}

**请求方法/传输**

GET through nav fetch transport

**请求参数**

```json
[
  "fundCode"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "data.fund_derived.unit_nav",
    "data.fund_derived.end_date",
    "fd_name"
  ],
  "units": {
    "unit_nav": "CNY per fund unit"
  },
  "timezone": "date-only; app maps to 15:00 Asia/Shanghai",
  "frequency": "latest",
  "history": "none"
}
```

**解析与转换**

Strict finite positive NAV; end_date is observation date input.

**主备/重试/缓存/缺失处理**

On source error use Eastmoney latest confirmed NAV.

**源码路径与行号**

```json
[
  "src/services/navFetcher.js:152-179"
]
```

**实现状态**

CURRENT_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/navFetcherTransport.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 4. fund_nav_eastmoney_history

**提供平台**

Eastmoney / 天天基金历史净值

**来源/传输类型**

direct_json_via_nav_transport

**完整URL或库管理模板**

https://api.fund.eastmoney.com/f10/lsjz?fundCode={fundCode}&pageIndex=1&pageSize=1

**请求方法/传输**

GET

**请求参数**

```json
[
  "fundCode",
  "pageIndex=1",
  "pageSize=1"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "Data.LSJZList[0].DWJZ",
    "Data.LSJZList[0].FSRQ"
  ],
  "units": {
    "DWJZ": "CNY per fund unit"
  },
  "timezone": "date-only; app maps to 15:00 Asia/Shanghai",
  "frequency": "latest confirmed NAV",
  "history": "one row requested"
}
```

**解析与转换**

Strict positive finite NAV, date parsed separately from the value.

**主备/重试/缓存/缺失处理**

Used as explicit tiantian_lsjz mode and fallback for other configured NAV providers.

**源码路径与行号**

```json
[
  "src/services/navFetcher.js:52-64",
  "src/services/navFetcher.js:148-179"
]
```

**实现状态**

CURRENT_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/navFetcherTransport.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 5. ui_market_tencent_quote

**提供平台**

Tencent Quotes

**来源/传输类型**

direct_text_via_configured_proxy_nodes

**完整URL或库管理模板**

https://qt.gtimg.cn/q={marketCodeList}

**请求方法/传输**

GET text

**请求参数**

```json
[
  "q: comma-separated market codes"
]
```

**必要请求头**

```json
[
  "GBK decoding"
]
```

**非敏感认证要求**

```json
[
  "<configured PROXY_NODES> or configured custom proxy"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "index-based quote fields"
  ],
  "units": {
    "price": "index/asset quote units",
    "amount": "source field amount in 10000 CNY"
  },
  "timezone": "source timestamp parsed by provider text parser",
  "frequency": "polling interval default 5 seconds",
  "history": "none"
}
```

**解析与转换**

Price/change/pct parsed by provider-specific field positions; Tencent amount converts to 100 million CNY by dividing 10000.

**主备/重试/缓存/缺失处理**

Sina/Xueqiu are other configured providers; custom proxy request has no automatic provider fallback. Proxy nodes rotate on failed non-custom polling.

**源码路径与行号**

```json
[
  "src/services/marketFetcher.js:12-15",
  "src/services/marketFetcher.js:36-50",
  "src/services/marketFetcher.js:86-107",
  "src/hooks/useMarketPolling.js:33-57"
]
```

**实现状态**

CURRENT_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketData.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 6. ui_market_sina_quote

**提供平台**

Sina Finance

**来源/传输类型**

direct_text_via_configured_proxy_nodes

**完整URL或库管理模板**

https://hq.sinajs.cn/list={marketCodeList}

**请求方法/传输**

GET text

**请求参数**

```json
[
  "list: comma-separated market codes"
]
```

**必要请求头**

```json
[
  "GBK decoding"
]
```

**非敏感认证要求**

```json
[
  "<configured PROXY_NODES> or configured custom proxy"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "quoted payload current price",
    "previous close",
    "quote date/time"
  ],
  "units": {
    "price": "index/asset quote units",
    "change": "current minus previous close",
    "percent": "derived percentage"
  },
  "timezone": "provider local quote time",
  "frequency": "polling interval default 5 seconds",
  "history": "none"
}
```

**解析与转换**

Change and percentage are derived from current and previous close.

**主备/重试/缓存/缺失处理**

Other configured providers may be tried by service selection; custom proxy failure does not automatically fall through.

**源码路径与行号**

```json
[
  "src/services/marketFetcher.js:16-17",
  "src/services/marketFetcher.js:51-63"
]
```

**实现状态**

CURRENT_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketData.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 7. ui_market_xueqiu_quote

**提供平台**

Xueqiu

**来源/传输类型**

direct_json_via_aggregator_proxy

**完整URL或库管理模板**

https://stock.xueqiu.com/v5/stock/realtime/quotec.json?symbol={symbol}

**请求方法/传输**

GET JSON via AllOrigins proxy

**请求参数**

```json
[
  "symbol"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "Xueqiu access/session behavior not independently verified"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "current",
    "chg",
    "percent"
  ],
  "units": {
    "current": "quote units",
    "percent": "source percent divided by 100 where represented as basis-scaled numeric"
  },
  "timezone": "provider quote timestamp if returned",
  "frequency": "polling interval default 5 seconds",
  "history": "none"
}
```

**解析与转换**

Read JSON quote fields.

**主备/重试/缓存/缺失处理**

Fetch errors surface through service status; custom proxy route may not rotate.

**源码路径与行号**

```json
[
  "src/services/marketFetcher.js:18-34",
  "src/services/marketFetcher.js:98-107"
]
```

**实现状态**

CURRENT_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketData.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 8. llm_market_tencent_quote

**提供平台**

Tencent Quotes

**来源/传输类型**

direct_text_via_proxy_aggregators

**完整URL或库管理模板**

https://qt.gtimg.cn/q={marketCodeList}

**请求方法/传输**

GET text via proxy fallback

**请求参数**

```json
[
  "q: market-code list"
]
```

**必要请求头**

```json
[
  "GBK decoding"
]
```

**非敏感认证要求**

```json
[
  "custom proxy optional; generic public proxy candidates"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "name[1]",
    "code[2]",
    "price[3]",
    "prevClose[4]",
    "open[5]",
    "time[30]",
    "pct[32]",
    "high[33]",
    "low[34]",
    "amountWan[37]"
  ],
  "units": {
    "amountWan": "CNY ten-thousands",
    "derivedTurnover": "CNY hundred-millions"
  },
  "timezone": "source clock interpreted as Asia/Shanghai and serialized UTC",
  "frequency": "on demand per snapshot",
  "history": "none"
}
```

**解析与转换**

Requires at least 40 tilde-delimited fields; strict numeric values; two broad-index amounts divided by 10000 for CNY Yi.

**主备/重试/缓存/缺失处理**

Proxy helper tries custom, AllOrigins, corsproxy, codetabs; missing assets remain explicit MISSING.

**源码路径与行号**

```json
[
  "src/utils/ai/market-data.js:178-192",
  "src/utils/ai/market-data.js:582-632",
  "src/utils/ai/proxy.js:12-28"
]
```

**实现状态**

CURRENT_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketData.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 9. llm_market_tencent_intraday

**提供平台**

Tencent Quotes / IFZQ

**来源/传输类型**

direct_json_via_proxy_aggregators

**完整URL或库管理模板**

https://ifzq.gtimg.cn/appstock/app/minute/query?code={marketCode}

**请求方法/传输**

GET JSON via proxy fallback

**请求参数**

```json
[
  "code"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "custom proxy optional; generic public proxy candidates"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "data.{code}.data.data[]: HHMM price"
  ],
  "units": {
    "price": "index/asset points or quote units"
  },
  "timezone": "provider market-local HHMM; date passed from caller",
  "frequency": "on demand; parser samples 15 minute boundaries plus last point",
  "history": "same-day intraday trace"
}
```

**解析与转换**

Strict numeric price, valid HHMM; emits 15-minute sample and latest point; invalid rows counted.

**主备/重试/缓存/缺失处理**

Proxy candidates tried serially; empty/malformed data returns failure or structured MISSING.

**源码路径与行号**

```json
[
  "src/utils/ai/market-data.js:211-220",
  "src/utils/ai/market-data.js:226-281"
]
```

**实现状态**

CURRENT_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketData.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 10. llm_market_tencent_kline

**提供平台**

Tencent Quotes / IFZQ

**来源/传输类型**

direct_json_via_proxy_aggregators

**完整URL或库管理模板**

https://ifzq.gtimg.cn/appstock/app/kline/kline?param={marketCode},{period},,,{count},

**请求方法/传输**

GET JSON via proxy fallback

**请求参数**

```json
[
  "marketCode",
  "period=day|week|month",
  "count"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "custom proxy optional; generic public proxy candidates"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "data.{code}.{period}[] OHLCV rows",
    "qfq{period} adjusted rows when supplied"
  ],
  "units": {
    "OHLC": "asset quote units",
    "volume": "source volume units"
  },
  "timezone": "bar calendar date mapped to 15:00 Asia/Shanghai convention",
  "frequency": "on demand",
  "history": "requested bar count; archive route caps at 120"
}
```

**解析与转换**

Strict finite OHLCV; ETF prefers qfq, else raw and labels the adjustment; moving averages computed from close values.

**主备/重试/缓存/缺失处理**

Empty rows/error yields empty text or structured missing; no alternate provider in this path.

**源码路径与行号**

```json
[
  "src/utils/ai/market-data.js:98-112",
  "src/utils/ai/market-data.js:289-410"
]
```

**实现状态**

CURRENT_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketData.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 11. llm_eastmoney_breadth

**提供平台**

Eastmoney delayed market breadth

**来源/传输类型**

direct_jsonp_then_proxy_aggregators

**完整URL或库管理模板**

https://push2delay.eastmoney.com/api/qt/ulist.np/get?fields={fieldList}&secids={marketIds}

**请求方法/传输**

JSONP direct first, GET JSON proxy fallback

**请求参数**

```json
[
  "fields",
  "secids",
  "callback/cache buster"
]
```

**必要请求头**

```json
[
  "browser script Referer behavior for JSONP"
]
```

**非敏感认证要求**

```json
[
  "custom proxy optional; generic public proxy candidates for fallback"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "data.diff[].f104",
    "data.diff[].f105",
    "data.diff[].f124"
  ],
  "units": {
    "f104/f105": "issue counts",
    "f124": "10-digit Unix epoch seconds"
  },
  "timezone": "f124 converted UTC timestamp; trading clock is China market",
  "frequency": "on-demand snapshot",
  "history": "none"
}
```

**解析与转换**

Sums up/down fields across returned market rows; mismatched/missing timestamps degrade evidence; does not infer missing fields.

**主备/重试/缓存/缺失处理**

JSONP 8 second timeout then proxy rotation; malformed/missing diff remains MISSING or degraded.

**源码路径与行号**

```json
[
  "src/utils/ai/market-data.js:157-175",
  "src/utils/ai/market-data.js:457-563"
]
```

**实现状态**

CURRENT_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketData.test.js",
    "src/test/marketSnapshotStatus.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 12. llm_eastmoney_limit_events

**提供平台**

Eastmoney

**来源/传输类型**

direct_json_via_proxy_aggregators

**完整URL或库管理模板**

https://push2ex.eastmoney.com/getStockCountChanges?type={eventTypes}&fields={fieldList}&ut=<redacted>

**请求方法/传输**

GET JSON via proxy fallback

**请求参数**

```json
[
  "event types 4 and 8",
  "field list",
  "cache buster"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "custom proxy optional; generic public proxy candidates"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "data.ydlist[].t",
    "data.ydlist[].ct"
  ],
  "units": {
    "ct": "count"
  },
  "timezone": "market day; payload timestamp not required by parser",
  "frequency": "on demand",
  "history": "latest event counts"
}
```

**解析与转换**

t=4 maps limit-up count; t=8 maps limit-down count; only nonnegative finite values accepted.

**主备/重试/缓存/缺失处理**

Proxy candidates serially; no valid count -> MISSING; partial count -> DEGRADED.

**源码路径与行号**

```json
[
  "src/utils/ai/market-data.js:14",
  "src/utils/ai/market-data.js:157-175",
  "src/utils/ai/market-data.js:565-580"
]
```

**实现状态**

CURRENT_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketData.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 13. archive_ths_intraday_breadth

**提供平台**

同花顺 / slingshot endpoint

**来源/传输类型**

direct_json_via_archive_proxy_strategy

**完整URL或库管理模板**

https://eq.10jqka.com.cn/open/api/quote_review/rise_fall/v1/chart?level={level}&date={YYYYMMDD}

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "level",
  "date"
]
```

**必要请求头**

```json
[
  "browser-compatible User-Agent and Referer configured in collector; values omitted"
]
```

**非敏感认证要求**

```json
[
  "archive fetch transport may use configured proxy"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "status_code",
    "up_lv1..up_lv4",
    "down_lv1..down_lv4",
    "limit_up_count",
    "limit_down_count",
    "time labels"
  ],
  "units": {
    "counts": "A-share issue count"
  },
  "timezone": "Asia/Shanghai; capture point prefers 15:00 otherwise last returned point",
  "frequency": "intraday distribution snapshot",
  "history": "single requested date; research collector can backfill calendar dates"
}
```

**解析与转换**

Sum upward/downward level counts plus limit counts; current manual archive primary source; scope marked 沪深京A股（含ST）.

**主备/重试/缓存/缺失处理**

Archive falls back to Eastmoney breadth; status/coverage is degraded when fallback semantics differ.

**源码路径与行号**

```json
[
  "src/services/archiveDataFetcher.js:405-472",
  "scripts/backtest/data_ingest/fetch_breadth_intraday.py:11",
  "scripts/backtest/data_ingest/fetch_breadth_intraday.py:94-153"
]
```

**实现状态**

CURRENT_ARCHIVE_AND_RESEARCH

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/archiveDataFetcher.test.js",
    "scripts/backtest/data_ingest/test_fetch_breadth_intraday.py"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 14. archive_eastmoney_breadth

**提供平台**

Eastmoney

**来源/传输类型**

direct_json_via_archive_proxy_strategy

**完整URL或库管理模板**

https://push2delay.eastmoney.com/api/qt/ulist.np/get?fields={f104,f105,f106,f107,f108}&secids={marketIds}

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "fields",
  "secids",
  "cache buster"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "archive transport configured proxy or direct route"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "f104",
    "f105",
    "f106",
    "f124"
  ],
  "units": {
    "f104/f105": "issue counts",
    "f106": "amount/source count field as coded",
    "f124": "Unix epoch seconds"
  },
  "timezone": "f124 epoch",
  "frequency": "latest snapshot",
  "history": "none"
}
```

**解析与转换**

Fallback breadth only; app combines separately captured limit counts and marks degraded scope.

**主备/重试/缓存/缺失处理**

Secondary to Tonghuashun; missing fields/timestamp produces missing/degraded.

**源码路径与行号**

```json
[
  "src/services/archiveDataFetcher.js:474-571"
]
```

**实现状态**

CURRENT_ARCHIVE_FALLBACK

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/archiveDataFetcher.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 15. archive_eastmoney_main_flow

**提供平台**

Eastmoney delayed quote API

**来源/传输类型**

direct_json_via_archive_proxy_strategy

**完整URL或库管理模板**

https://push2delay.eastmoney.com/api/qt/stock/get?secid={indexSecId}&fields=f135,f136,f137,f138,f139,f140,f86,f124&ut=<redacted>

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "secid",
  "fields",
  "cache buster"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "archive transport configured proxy or direct route"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "data.f135..f140",
    "data.f86",
    "data.f124"
  ],
  "units": {
    "archive helper raw amount tag": "EASTMONEY_RAW_UNVERIFIED for this legacy archive path only",
    "f86/f124": "epoch seconds when present"
  },
  "timezone": "source epoch when present; capture-day check is not external field certification",
  "frequency": "latest snapshot; post-close archive gate",
  "history": "none"
}
```

**解析与转换**

Legacy archive helper preserves its EASTMONEY_RAW_UNVERIFIED amount tag; that tag describes this archive helper only. Current LLM main-fund-flow unit/identity declarations are recorded separately in llm_eastmoney_main_flow_contract.

**主备/重试/缓存/缺失处理**

Requires post-close; missing timestamp or partial values do not become flat zero; failures remain missing/degraded.

**源码路径与行号**

```json
[
  "src/services/archiveDataFetcher.js:614-780"
]
```

**实现状态**

CURRENT_ARCHIVE_HELPER_WITH_LEGACY_RAW_TAG; NOT_THE_CURRENT_LLM_UNIT_CONTRACT

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/archiveDataFetcher.test.js",
    "src/test/marketSnapshotEvidence.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 16. archive_eastmoney_sector_flow

**提供平台**

Eastmoney delayed market list API

**来源/传输类型**

direct_json_via_archive_proxy_strategy

**完整URL或库管理模板**

https://push2delay.eastmoney.com/api/qt/clist/get?pn={page}&pz=100&fields={flowFields}&fs={sectorFilter}&ut=<redacted>

**请求方法/传输**

GET JSON, paginated

**请求参数**

```json
[
  "page",
  "page size=100",
  "fields",
  "sector filter"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "archive transport configured proxy or direct route"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "total",
    "data.diff[].f3",
    "f62",
    "f184",
    "f204",
    "f205",
    "f124"
  ],
  "units": {
    "f62": "raw CNY converted to CNY hundred-millions",
    "f3/f184": "percent",
    "f124": "epoch seconds"
  },
  "timezone": "source epoch",
  "frequency": "latest snapshot",
  "history": "none"
}
```

**解析与转换**

Requests pages; calculates page count from total; compares timestamps and emits sorted inflow/outflow leaders; divides f62 by 1e8.

**主备/重试/缓存/缺失处理**

Incomplete page set or inconsistent timestamp degrades or removes dataset.

**源码路径与行号**

```json
[
  "src/services/archiveDataFetcher.js:782-860"
]
```

**实现状态**

CURRENT_ARCHIVE

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/archiveDataFetcher.test.js",
    "src/test/marketSnapshotEvidence.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 17. archive_eastmoney_cpi

**提供平台**

Eastmoney datacenter

**来源/传输类型**

direct_json_via_archive_proxy_strategy

**完整URL或库管理模板**

https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_CPI&columns=ALL&pageNumber=1&pageSize=1&sortColumns=REPORT_DATE&sortTypes=-1

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "reportName",
  "latest REPORT_DATE",
  "page size 1"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "archive transport configured proxy or direct route"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "REPORT_DATE",
    "NATIONAL_SAME or equivalent CPI field"
  ],
  "units": {
    "CPI year-over-year": "%"
  },
  "timezone": "publication date only unless source exposes timestamp",
  "frequency": "monthly",
  "history": "latest row; historical backtest must separately request/archive periods"
}
```

**解析与转换**

Candidate field mapping in parser; latest row; no intraday observation inference.

**主备/重试/缓存/缺失处理**

Invalid/missing fields surface as missing; archive completeness validator checks observation period and availability bounds.

**源码路径与行号**

```json
[
  "src/services/archiveDataFetcher.js:8",
  "src/services/archiveDataFetcher.js:862-968",
  "src/services/dataArchiveV2/validators.js:118-132"
]
```

**实现状态**

CURRENT_ARCHIVE_AND_LLM_MACRO

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketSnapshotStatus.test.js",
    "src/test/dataArchiveV2Quality.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 18. archive_eastmoney_pmi

**提供平台**

Eastmoney datacenter

**来源/传输类型**

direct_json_via_archive_proxy_strategy

**完整URL或库管理模板**

https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_PMI&columns=ALL&pageNumber=1&pageSize=1&sortColumns=REPORT_DATE&sortTypes=-1

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "reportName",
  "latest REPORT_DATE",
  "page size 1"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "archive transport configured proxy or direct route"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "REPORT_DATE",
    "PMI field candidates"
  ],
  "units": {
    "PMI": "index points"
  },
  "timezone": "publication date only unless source exposes timestamp",
  "frequency": "monthly",
  "history": "latest row"
}
```

**解析与转换**

Selects known candidate field and normalizes month; source publication time is not inferred.

**主备/重试/缓存/缺失处理**

Invalid/missing fields surface as missing; freshness derives from publication period and audit-time rules.

**源码路径与行号**

```json
[
  "src/services/archiveDataFetcher.js:9",
  "src/services/archiveDataFetcher.js:862-968",
  "src/services/dataArchiveV2/validators.js:118-132"
]
```

**实现状态**

CURRENT_ARCHIVE_AND_LLM_MACRO

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketSnapshotStatus.test.js",
    "src/test/dataArchiveV2Quality.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 19. news_sina_syndicated_feeds

**提供平台**

新浪财经聚合 Feed

**来源/传输类型**

aggregator

**完整URL或库管理模板**

https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid={topicFeedId}&num={limit}&page=1&r={cacheBuster}

**请求方法/传输**

GET JSON via proxy helper

**请求参数**

```json
[
  "lid by topic",
  "num",
  "page",
  "cache buster"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "configured proxy helper"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "result.data[].title",
    "intro",
    "ctime",
    "url"
  ],
  "units": {
    "ctime": "Unix seconds"
  },
  "timezone": "ctime interpreted as source epoch",
  "frequency": "on-demand topic feeds",
  "history": "recent news; 24h preferred then 72h if fewer than 3 results"
}
```

**解析与转换**

Topic-specific feed IDs; merge/sort and dedupe by title; source tier is professional/context unless URL domain classifies primary.

**主备/重试/缓存/缺失处理**

If Sina fails, structured search may provide summaries; failures return no articles rather than ungrounded facts.

**源码路径与行号**

```json
[
  "src/utils/ai/financial-news.js:7-75",
  "src/utils/ai/news-evidence.js:3-14"
]
```

**实现状态**

CURRENT_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/newsEvidence.test.js",
    "src/test/newsTransportContract.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 20. search_tavily

**提供平台**

Tavily Search

**来源/传输类型**

search

**完整URL或库管理模板**

https://api.tavily.com/search

**请求方法/传输**

POST JSON

**请求参数**

```json
[
  "query",
  "search_depth",
  "max_results",
  "topic",
  "days",
  "include/exclude domains"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "settings.tavilyApiKey; request body field api_key",
  "custom proxy required"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "results[].title",
    "content",
    "url",
    "published_date"
  ],
  "units": {},
  "timezone": "published_date provider value",
  "frequency": "on-demand query",
  "history": "search window/depth, not complete news archive"
}
```

**解析与转换**

Returned content is SEARCH_SUMMARY; not original announcement or official quote.

**主备/重试/缓存/缺失处理**

No direct-network fallback; failures return empty; other configured search providers may contribute.

**源码路径与行号**

```json
[
  "src/utils/ai/search-engines.js:22-50",
  "src/utils/ai/financial-news.js:148-171"
]
```

**实现状态**

CURRENT_OPTIONAL_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/newsTransportContract.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 21. search_exa

**提供平台**

Exa Search

**来源/传输类型**

search

**完整URL或库管理模板**

https://api.exa.ai/search

**请求方法/传输**

POST JSON

**请求参数**

```json
[
  "query",
  "numResults",
  "autoprompt",
  "startPublishedDate",
  "highlights"
]
```

**必要请求头**

```json
[
  "provider-specific API key header; credential value omitted"
]
```

**非敏感认证要求**

```json
[
  "settings.exaApiKey",
  "request header x-api-key",
  "custom proxy required"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "results[].title",
    "highlights",
    "text",
    "url",
    "publishedDate"
  ],
  "units": {},
  "timezone": "publishedDate provider value",
  "frequency": "on-demand query",
  "history": "query results only"
}
```

**解析与转换**

Returned content is SEARCH_SUMMARY; source domain/date are retained when supplied.

**主备/重试/缓存/缺失处理**

No direct-network fallback; error returns empty and caller may use another provider.

**源码路径与行号**

```json
[
  "src/utils/ai/search-engines.js:61-87"
]
```

**实现状态**

CURRENT_OPTIONAL_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/newsTransportContract.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 22. search_serper

**提供平台**

Serper / Google Search API

**来源/传输类型**

search

**完整URL或库管理模板**

https://google.serper.dev/search

**请求方法/传输**

POST JSON

**请求参数**

```json
[
  "q",
  "num",
  "tbs"
]
```

**必要请求头**

```json
[
  "provider API key header; credential value omitted"
]
```

**非敏感认证要求**

```json
[
  "settings.serperApiKey",
  "request header X-API-KEY",
  "custom proxy required"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "organic[].title",
    "snippet",
    "link",
    "date"
  ],
  "units": {},
  "timezone": "provider date if supplied",
  "frequency": "on-demand query",
  "history": "query results only"
}
```

**解析与转换**

Returned organic snippets are SEARCH_SUMMARY and not source documents.

**主备/重试/缓存/缺失处理**

Optional supplement after Tavily/Exa; failures return empty.

**源码路径与行号**

```json
[
  "src/utils/ai/search-engines.js:98-117",
  "src/utils/ai/financial-news.js:148-171"
]
```

**实现状态**

CURRENT_OPTIONAL_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/newsTransportContract.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 23. northbound_sse_daily_activity

**提供平台**

上海证券交易所

**来源/传输类型**

official_exchange_endpoint_via_proxy

**完整URL或库管理模板**

https://query.sse.com.cn/ggt/getQuatationInfo.do?jsonCallBack=?

**请求方法/传输**

POST JSON/JSONP-compatible body; GET proxy fallback where configured

**请求参数**

```json
[
  "tradeDate"
]
```

**必要请求头**

```json
[
  "Content-Type for body request",
  "configured custom proxy may be required"
]
```

**非敏感认证要求**

```json
[
  "no API key in source"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "tradeDate",
    "TOTAL_AMOUNT",
    "TOTAL_VOLUME"
  ],
  "units": {
    "TOTAL_AMOUNT": "CNY hundred-millions",
    "TOTAL_VOLUME": "ten-thousands of trades"
  },
  "timezone": "exchange trading date; no source clock timestamp",
  "frequency": "daily",
  "history": "one requested day per endpoint"
}
```

**解析与转换**

Requires one valid row, date equal to requested day and not in future; activity totals only, no buy/sell/net direction.

**主备/重试/缓存/缺失处理**

Parallel with SZSE; incomplete/mismatched records become DEGRADED or MISSING; 36-hour app TTL.

**源码路径与行号**

```json
[
  "src/utils/ai/northbound-evidence.js:6",
  "src/utils/ai/northbound-evidence.js:73-85",
  "src/utils/ai/northbound-evidence.js:182-250"
]
```

**实现状态**

PARSER_PRESENT_NOT_CURRENT_SNAPSHOT_INPUT

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/northboundDailyTurnover.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 24. northbound_szse_daily_activity

**提供平台**

深圳证券交易所

**来源/传输类型**

official_exchange_endpoint_via_proxy

**完整URL或库管理模板**

https://www.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON&CATALOGID=SGT_SGTJYRB&TABKEY=tab1&txtDate={tradeDate}

**请求方法/传输**

GET JSON via proxy helper

**请求参数**

```json
[
  "txtDate"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "no API key in source"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "report metadata date",
    "当日交易总额（亿元人民币）",
    "当日交易总笔数（万笔）"
  ],
  "units": {
    "turnover": "CNY hundred-millions",
    "trade count": "ten-thousands"
  },
  "timezone": "exchange trading date; no source clock timestamp",
  "frequency": "daily",
  "history": "one requested day per endpoint"
}
```

**解析与转换**

Requires a single report/date and required labels; totals are activity only.

**主备/重试/缓存/缺失处理**

Parallel with SSE; missing/mismatched market record degrades or fails; 36-hour app TTL.

**源码路径与行号**

```json
[
  "src/utils/ai/northbound-evidence.js:7",
  "src/utils/ai/northbound-evidence.js:87-106",
  "src/utils/ai/northbound-evidence.js:182-250"
]
```

**实现状态**

PARSER_PRESENT_NOT_CURRENT_SNAPSHOT_INPUT

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/northboundDailyTurnover.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 25. chinabond_credit_yield_page

**提供平台**

中央国债登记结算有限责任公司 / ChinaBond

**来源/传输类型**

official_public_page_via_worker

**完整URL或库管理模板**

https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/showCbrc?locale=zh_CN

**请求方法/传输**

GET HTML

**请求参数**

```json
[
  "curve tables rendered in public page"
]
```

**必要请求头**

```json
[
  "Accept: text/html",
  "Worker Authorization header for project endpoint only; secret value omitted"
]
```

**非敏感认证要求**

```json
[
  "configured Worker secret names BOND_CREDIT_SPREAD_SECRET or SYNC_SECRET; values excluded"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "curve family",
    "as-of date",
    "tenor",
    "yield"
  ],
  "units": {
    "yield": "%",
    "spread": "basis points"
  },
  "timezone": "date-based; planned publication 17:30 +08:00 is a schedule, not page-stamped time",
  "frequency": "daily page when published",
  "history": "current and previous curve queried separately"
}
```

**解析与转换**

Credit spread=(credit yield percent-government yield percent)*100 bp; compare same family/tenor and strictly prior date for direction; 1/3/5/10Y only; reject invalid/future/duplicate and withhold abs spread >2000 bp.

**主备/重试/缓存/缺失处理**

Worker scans at most 10 previous calendar days for prior curve; staleAfter +96h; no direction when prior absent; HTML parse failures become unavailable.

**源码路径与行号**

```json
[
  "src/utils/ai/bond-credit-spread.js:3-22",
  "src/utils/ai/bond-credit-spread.js:108-247",
  "src/worker.js:38-82",
  "src/worker.js:158-185",
  "src/utils/ai/tools/handlers.js:2174-2364"
]
```

**实现状态**

CURRENT_SOURCE_AND_WORKER_ROUTE; DEPLOYMENT_UNVERIFIED

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/bondCreditSpread.test.js",
    "src/test/bondCreditSpreadWorker.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 26. llm_proxy_candidates

**提供平台**

AllOrigins / corsproxy.io / CodeTabs

**来源/传输类型**

proxy_aggregator

**完整URL或库管理模板**

https://api.allorigins.win/get?url={encodedUrl}; https://corsproxy.io/?{encodedUrl}; https://api.codetabs.com/v1/proxy?quest={encodedUrl}

**请求方法/传输**

GET proxy request

**请求参数**

```json
[
  "encoded target URL"
]
```

**必要请求头**

```json
[
  "proxy-specific response headers"
]
```

**非敏感认证要求**

```json
[
  "optional configured custom proxy first"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "text body or AllOrigins contents"
  ],
  "units": {},
  "timezone": "inherited from target only",
  "frequency": "each source request",
  "history": "none"
}
```

**解析与转换**

Unwrap AllOrigins JSON contents, otherwise consume raw body; cache no-store.

**主备/重试/缓存/缺失处理**

Serial candidate rotation, stop at first valid body; no endpoint-level retry after candidates exhausted.

**源码路径与行号**

```json
[
  "src/utils/ai/proxy.js:2-28",
  "src/utils/ai/proxy.js:44-68",
  "src/utils/ai/proxy.js:87-122"
]
```

**实现状态**

CURRENT_RUNTIME_HELPER

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketData.test.js",
    "src/test/newsTransportContract.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 27. archive_proxy_nodes

**提供平台**

User-configured proxy nodes

**来源/传输类型**

proxy

**完整URL或库管理模板**

<configured PROXY_NODES; host/path intentionally omitted>

**请求方法/传输**

GET source-specific fetcher

**请求参数**

```json
[
  "target URL or proxy-specific target field"
]
```

**必要请求头**

```json
[
  "configuration-specific"
]
```

**非敏感认证要求**

```json
[
  "may require user configuration; values and hosts not reviewed/exported"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "source response body"
  ],
  "units": {},
  "timezone": "inherited from target",
  "frequency": "market polling and service requests",
  "history": "none"
}
```

**解析与转换**

Proxy routing only; not an authoritative market data source.

**主备/重试/缓存/缺失处理**

Market polling can rotate activeProxyIndex; custom proxy paths may stop on first failure.

**源码路径与行号**

```json
[
  "src/services/marketFetcher.js:86-107",
  "src/hooks/useMarketPolling.js:33-39",
  "src/config/constants.js not read by design"
]
```

**实现状态**

CURRENT_CONFIGURED_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "CALL_SITE_VERIFIED_WITHOUT_CONFIG_VALUES",
  "test": [
    "src/test/marketData.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 28. backtest_tdx_daily_archive

**提供平台**

通达信历史日线压缩档

**来源/传输类型**

official_archive_file_parser

**完整URL或库管理模板**

https://data.tdx.com.cn/vipdoc/hsjday.zip (documented source); parser itself accepts local --zip and does not download

**请求方法/传输**

local ZIP/32-byte .day record parser

**请求参数**

```json
[
  "local archive path",
  "output directory"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "none in parser; availability/terms not independently checked"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "security code",
    "date",
    "OHLC",
    "volume",
    "amount",
    "previousClose"
  ],
  "units": {
    "OHLC": "CNY",
    "volume": "shares/lots per raw format",
    "amount": "raw format currency"
  },
  "timezone": "trade date Asia/Shanghai",
  "frequency": "daily",
  "history": "archive coverage depends on supplied ZIP"
}
```

**解析与转换**

Reads 32-byte records, checks ZIP CRC, normalizes OHLC/100, derives return from previous valid close; skips non-A-share instruments.

**主备/重试/缓存/缺失处理**

No downloader or fallback; refuses to overwrite existing run dir; manifest hashes local source and outputs.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/parse_tdx_full_a_v2.py:20-161",
  "scripts/backtest/data_ingest/parse_tdx_full_a_v2.py:238-313"
]
```

**实现状态**

RESEARCH_ONLY_PARSER; ARCHIVE_NOT_READ_THIS_AUDIT

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "scripts/backtest/data_ingest/test_parse_tdx_full_a_v2.py"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 29. backtest_ths_breadth_history

**提供平台**

同花顺 rise_fall / Zhu-Aemon slingshot

**来源/传输类型**

direct_json_research_collector

**完整URL或库管理模板**

https://eq.10jqka.com.cn/open/api/quote_review/rise_fall/v1/chart?level={level}&date={YYYYMMDD}

**请求方法/传输**

GET JSON with requests.Session

**请求参数**

```json
[
  "level=11",
  "date"
]
```

**必要请求头**

```json
[
  "User-Agent",
  "Referer; configured values not exported"
]
```

**非敏感认证要求**

```json
[
  "no key in visible collector code"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "status_code",
    "breadth level counts",
    "limit counts",
    "time points"
  ],
  "units": {
    "counts": "issue count"
  },
  "timezone": "Asia/Shanghai",
  "frequency": "per requested backfill date",
  "history": "research collector range from local calendar list"
}
```

**解析与转换**

Prefers 15:00 point, otherwise last point; sums up/down bands and limit counts.

**主备/重试/缓存/缺失处理**

Appends error JSONL; skips dates already written; sleeps 0.35s by default; no network run in audit.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_breadth_intraday.py:11-64",
  "scripts/backtest/data_ingest/fetch_breadth_intraday.py:67-153"
]
```

**实现状态**

RESEARCH_ONLY_COLLECTOR

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "scripts/backtest/data_ingest/test_fetch_breadth_intraday.py"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 30. backtest_akshare_sina_futures

**提供平台**

AKShare wrapper / Sina futures data

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<AKShare-managed endpoint; exact HTTP endpoint not pinned in repository>

**请求方法/传输**

AKShare futures_main_sina(symbol=<continuous contract>[, start_date, end_date])

**请求参数**

```json
[
  "symbol",
  "start_date when supported by caller",
  "end_date when supported by caller"
]
```

**必要请求头**

```json
[
  "AKShare-managed"
]
```

**非敏感认证要求**

```json
[
  "endpoint auth handled by upstream library/service; not source-pinned"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "date",
    "OHLC",
    "volume",
    "open interest",
    "settlement when present"
  ],
  "units": {
    "OHLC": "contract quote units",
    "volume": "contract volume",
    "open interest": "contracts"
  },
  "timezone": "trading date; night-session boundary requires review",
  "frequency": "daily continuous contract",
  "history": "research registry claims from 2015+ subject to source"
}
```

**解析与转换**

Exact library function is futures_main_sina; separate from futures_zh_daily_sina. Research scripts normalize OHLC, returns and rolling statistics; the continuous-contract roll method is not disclosed.

**主备/重试/缓存/缺失处理**

Collector scripts retry selected failures; continuous contract roll and availability must be point-in-time validated.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_cross_asset_history_v2.py:207-223",
  "scripts/backtest/data_ingest/fetch_macro.py:49-73",
  "scripts/backtest/data_ingest/fetch_microstructure.py:36-55"
]
```

**实现状态**

RESEARCH_ONLY; PROVIDER TRANSPORT NOT PINNED

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "scripts/backtest/data_ingest/test_fetch_cross_asset_history_v2.py"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 31. backtest_akshare_sge_spot

**提供平台**

AKShare wrapper / 上海黄金交易所

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<AKShare-managed endpoint; exact HTTP endpoint not pinned in repository>

**请求方法/传输**

AKShare function spot_hist_sge(symbol=Au99.99)

**请求参数**

```json
[
  "symbol",
  "date range handled by source/API"
]
```

**必要请求头**

```json
[
  "AKShare-managed"
]
```

**非敏感认证要求**

```json
[
  "not source-pinned"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "date",
    "OHLC"
  ],
  "units": {
    "price": "CNY/g as represented by product"
  },
  "timezone": "trade date",
  "frequency": "daily",
  "history": "source availability from supplied query"
}
```

**解析与转换**

Validates OHLC; no volume/open interest/settlement; Au99.99 is distinct from Au0 futures.

**主备/重试/缓存/缺失处理**

No equivalent spot fallback; collector writes normalized raw/checksum.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_cross_asset_history_v2.py:205-241"
]
```

**实现状态**

RESEARCH_ONLY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "scripts/backtest/data_ingest/test_fetch_cross_asset_history_v2.py"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 32. backtest_akshare_chinabond_yield

**提供平台**

AKShare wrapper / ChinaBond

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<AKShare-managed ChinaBond endpoint; exact HTTP endpoint not pinned in repository>

**请求方法/传输**

AKShare bond_china_yield(start_date,end_date)

**请求参数**

```json
[
  "date range; chunks up to 330 days in v2 collector"
]
```

**必要请求头**

```json
[
  "AKShare-managed"
]
```

**非敏感认证要求**

```json
[
  "provider access/terms not embedded in source"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "curve type",
    "date",
    "maturity",
    "yield"
  ],
  "units": {
    "yield": "%",
    "spread": "bp"
  },
  "timezone": "curve date; source availability assumed T+1 conservatively in research normalizer",
  "frequency": "daily",
  "history": "2015-present claimed by registry/collector, not verified this run"
}
```

**解析与转换**

v2 normalizer aligns ChinaBond AAA MTN and government yields; credit spread=(credit-government)*100; 3Y directional difference threshold +/-1bp.

**主备/重试/缓存/缺失处理**

Retries three times with small linear sleep; saves raw/checksums; no licensed intraday assumption.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_credit_spread_v2.py:31-85",
  "scripts/backtest/data_ingest/fetch_credit_spread_v2.py:111-177",
  "scripts/backtest/data_ingest/fetch_cross_asset_v2.py:139-178"
]
```

**实现状态**

RESEARCH_ONLY; PROVIDER TRANSPORT NOT PINNED

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "scripts/backtest/data_ingest/test_fetch_credit_spread_v2.py"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 33. backtest_akshare_northbound_history

**提供平台**

AKShare / Eastmoney historical Northbound wrapper

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<AKShare-managed endpoint; exact HTTP endpoint not pinned>

**请求方法/传输**

AKShare stock_hsgt_hist_em(symbol=沪股通|深股通)

**请求参数**

```json
[
  "market symbol"
]
```

**必要请求头**

```json
[
  "AKShare-managed"
]
```

**非敏感认证要求**

```json
[
  "not source-pinned"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "日期",
    "当日成交净买额",
    "历史累计净买额"
  ],
  "units": {
    "net buy": "source-provided unit; script does not independently prove",
    "cumulative": "source-provided unit"
  },
  "timezone": "trading date",
  "frequency": "daily",
  "history": "script versions contradict on cutoff; one says 2024-08-16, another claims through 2026-07-10"
}
```

**解析与转换**

Merge Shanghai and Shenzhen series; total flow uses fillna(0), which can conflate absence with flatness unless reviewed against gap notes.

**主备/重试/缓存/缺失处理**

Separate snapshot experiment exists; no verified substitute for missing post-2024 daily historical coverage.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_northbound.py:5-87",
  "scripts/backtest/data_ingest/fetch_northbound_enhanced.py:85-102",
  "scripts/backtest/data_ingest/fetch_northbound_all.py:4-53"
]
```

**实现状态**

RESEARCH_ONLY; COVERAGE CLAIMS CONTRADICTORY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 34. backtest_akshare_valuation

**提供平台**

AKShare wrapper / Legulegu index valuation

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<AKShare-managed endpoint; exact HTTP endpoint not pinned>

**请求方法/传输**

AKShare stock_index_pe_lg(index)

**请求参数**

```json
[
  "index name"
]
```

**必要请求头**

```json
[
  "AKShare-managed"
]
```

**非敏感认证要求**

```json
[
  "not source-pinned"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "date",
    "PE TTM or static PE"
  ],
  "units": {
    "PE": "ratio"
  },
  "timezone": "observation date",
  "frequency": "daily/history as returned",
  "history": "series depends on provider"
}
```

**解析与转换**

Rolling percentile expands through current record and requires at least 20 observations; code substitutes Shanghai Index to SSE 50 and ChiNext to ChiNext 50, not equivalent indices; STAR50 absent.

**主备/重试/缓存/缺失处理**

Static PE is fallback where TTM missing; substitution is a research limitation, not exact coverage.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_valuation.py:26-80"
]
```

**实现状态**

RESEARCH_ONLY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 35. backtest_akshare_shibor

**提供平台**

AKShare wrapper / SHIBOR

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<AKShare-managed endpoint; exact HTTP endpoint not pinned>

**请求方法/传输**

AKShare rate_interbank(market=SHIBOR, indicator=隔夜)

**请求参数**

```json
[
  "market",
  "symbol",
  "indicator"
]
```

**必要请求头**

```json
[
  "AKShare-managed"
]
```

**非敏感认证要求**

```json
[
  "not source-pinned"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "date",
    "overnight rate"
  ],
  "units": {
    "rate": "%"
  },
  "timezone": "business date",
  "frequency": "daily",
  "history": "source history"
}
```

**解析与转换**

Overnight SHIBOR is explicitly not GC001/GC007 repo rate.

**主备/重试/缓存/缺失处理**

No fallback stated.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_microstructure.py:68-115"
]
```

**实现状态**

RESEARCH_ONLY_CONTEXT

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 36. llm_eastmoney_main_flow_contract

**提供平台**

Eastmoney delayed quote API

**来源/传输类型**

direct_json_via_proxy_aggregators

**完整URL或库管理模板**

https://push2delay.eastmoney.com/api/qt/stock/get?secid=1.000001&fields=f135,f136,f137,f138,f139,f140,f86,f124&ut=<redacted>

**请求方法/传输**

GET JSON via LLM proxy helper

**请求参数**

```json
[
  "secid",
  "f135..f140",
  "f86",
  "f124",
  "ut redacted"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "custom proxy optional; otherwise public proxy candidates"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "data.f135..f140",
    "data.f86",
    "data.f124"
  ],
  "units": {
    "rawAmountUnit": "CNY per current source contract",
    "derivedAmountUnit": "CNY_YI",
    "f86/f124": "epoch seconds when present"
  },
  "timezone": "epoch normalized to UTC; observation date checked against China trading date",
  "frequency": "current delayed quote snapshot",
  "history": "no historical series"
}
```

**解析与转换**

Current code declares identityConfirmed=true; direction derives from signed fields; raw CNY values are preserved and divided by 1e8 for CNY_YI display. READY requires valid trading observation time and all required fields; dated all-zero can represent flat only with valid observation.

**主备/重试/缓存/缺失处理**

f86 preferred, f124 fallback; missing timestamp/partial fields cannot be treated as flat; proxy candidates serially; license review remains PENDING. Score and action remain disabled regardless of READY.

**源码路径与行号**

```json
[
  "src/utils/ai/market-snapshot.js:1902-1931",
  "src/utils/ai/main-fund-flow.js:11-21",
  "src/utils/ai/main-fund-flow.js:31-38",
  "src/utils/ai/main-fund-flow.js:140-161",
  "src/utils/ai/main-fund-flow.js:214-255"
]
```

**实现状态**

CURRENT_CONDITIONAL_READY; LICENSE_PENDING; SCORE_ACTION_DISABLED

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/archiveDataFetcher.test.js",
    "src/test/marketSnapshotEvidence.test.js",
    "src/test/mainFundFlowEvidence.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 37. llm_eastmoney_turnover_daily_kline

**提供平台**

Eastmoney delayed index K-line API

**来源/传输类型**

direct_json_via_proxy_aggregators

**完整URL或库管理模板**

https://push2delay.eastmoney.com/api/qt/stock/kline/get?secid={indexSecId}&fields1={fieldList}&fields2={fieldList}&klt=101&fqt=0&lmt=90&end={date}&ut=<redacted>

**请求方法/传输**

GET JSON via LLM proxy helper

**请求参数**

```json
[
  "secid",
  "fields1",
  "fields2",
  "klt=101 daily",
  "fqt=0 raw",
  "lmt=90",
  "end date",
  "ut redacted"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "custom proxy optional; otherwise public proxy candidates"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "data.klines[] date, open, close, high, low, volume, amount, pct"
  ],
  "units": {
    "index amount": "source CNY amount, normalized to CNY_YI"
  },
  "timezone": "trading date; application uses date-only effective availability",
  "frequency": "daily",
  "history": "up to 90 daily bars per index"
}
```

**解析与转换**

Parses daily bars for two broad indices, sums their market amounts into external turnover history, then calculates turnover features. This is external proxy history, not Archive V2 provenance.

**主备/重试/缓存/缺失处理**

Used when eligible archive TURNOVER history is absent/invalid; source parser rejects malformed series; no live freshness validation this audit.

**源码路径与行号**

```json
[
  "src/utils/ai/market-snapshot.js:18",
  "src/utils/ai/market-snapshot.js:747-789",
  "src/utils/ai/market-snapshot.js:811-879"
]
```

**实现状态**

CURRENT_LLM_FALLBACK

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/turnoverHistory.test.js",
    "src/test/marketSnapshotStatus.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 38. llm_eastmoney_sector_capital_flow

**提供平台**

Eastmoney delayed sector flow list

**来源/传输类型**

direct_json_via_proxy_aggregators

**完整URL或库管理模板**

https://push2delay.eastmoney.com/api/qt/clist/get?pn={page}&pz={pageSize}&fields={flowFields}&fs={sectorFilter}&ut=<redacted>

**请求方法/传输**

GET JSON via LLM proxy helper

**请求参数**

```json
[
  "pn",
  "pz",
  "fields",
  "fs",
  "ut redacted"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "custom proxy optional; otherwise public proxy candidates"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "data.total",
    "data.diff sector identities, net flow and timestamp fields"
  ],
  "units": {
    "capital flow": "CNY source unit normalized to CNY_YI where parser confirms",
    "percent": "%"
  },
  "timezone": "source timestamp where returned",
  "frequency": "on demand snapshot",
  "history": "current sector list; no revisioned history"
}
```

**解析与转换**

Separate LLM fetch path from the manual archive sector collector; data is quality-tagged before injection.

**主备/重试/缓存/缺失处理**

Incomplete or stale response is degraded/missing; proxy fallback only; no archive candidate is implicitly substituted.

**源码路径与行号**

```json
[
  "src/utils/ai/market-snapshot.js:24",
  "src/utils/ai/market-snapshot.js:1789-1860",
  "src/utils/ai/market-snapshot.js:1932-1961"
]
```

**实现状态**

CURRENT_LLM_RUNTIME

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketSnapshotEvidence.test.js",
    "src/test/marketSnapshotStatus.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 39. llm_eastmoney_fund_basic_information

**提供平台**

Eastmoney Fund Mobile API

**来源/传输类型**

direct_json_via_handler_proxy

**完整URL或库管理模板**

https://fundmobapi.eastmoney.com/FundMNewApi/FundMNNBasicInformation?FCODE={fundCode}&deviceid={deviceId}&version={version}&plat={platform}

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "FCODE",
  "deviceid",
  "version",
  "plat and request options as set by caller"
]
```

**必要请求头**

```json
[
  "handler transport headers; no API key field observed"
]
```

**非敏感认证要求**

```json
[
  "No API key declared; deviceId is a request parameter and its value is not exported"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "fund identity/name/code",
    "type/risk labels",
    "fund size/share",
    "manager",
    "sector/asset allocation summary",
    "fee fields when present",
    "NAV metadata"
  ],
  "units": {
    "size": "provider-reported fund size; display unit normalized by handler",
    "fees": "%"
  },
  "timezone": "provider NAV date; observation time handled by freshness contract",
  "frequency": "on-demand profile lookup",
  "history": "current profile; not a historical series"
}
```

**解析与转换**

normalizeEastmoneyFundProfile validates code identity, normalizes profile facts and fee fields; handleGetRealtimeFundData builds source evidence and missing-field flags.

**主备/重试/缓存/缺失处理**

A code mismatch or missing required data is not accepted as the requested fund; proxy recovery path may try configured transport candidates; no data is fabricated.

**源码路径与行号**

```json
[
  "src/utils/ai/tools/handlers.js:386-435",
  "src/utils/ai/tools/handlers.js:489-526",
  "src/utils/ai/tools/handlers.js:562-627",
  "src/my-cors-proxy.js:534"
]
```

**实现状态**

CURRENT_LLM_TOOL_AND_BATCH_PROFILE

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketToolProxyFreshness.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 40. llm_danjuan_fund_profile

**提供平台**

蛋卷基金

**来源/传输类型**

direct_json_via_handler_proxy

**完整URL或库管理模板**

https://danjuanfunds.com/djapi/fund/{fundCode}

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "fundCode"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "No API key declared in source"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "data.fund_derived",
    "fund name/code",
    "NAV and date",
    "profile/holdings fields consumed by callers"
  ],
  "units": {
    "NAV": "CNY per fund unit"
  },
  "timezone": "date-only source fields are processed by caller freshness rules",
  "frequency": "on-demand single or batch fund lookup",
  "history": "profile or latest data; callers may separately request history"
}
```

**解析与转换**

Shared endpoint used by real-time fund data, batch profile and fund-comparison paths; functions keep code identity and source evidence.

**主备/重试/缓存/缺失处理**

Handler recovery can try a configured transport fallback; failed/empty response remains missing.

**源码路径与行号**

```json
[
  "src/utils/ai/tools/handlers.js:386-435",
  "src/utils/ai/tools/handlers.js:533-627",
  "src/utils/ai/tools/handlers.js:700-840",
  "src/services/navFetcher.js:152-179"
]
```

**实现状态**

CURRENT_LLM_PROFILE_AND_NAV_PROVIDER

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketToolProxyFreshness.test.js",
    "src/test/fundMetricSafety.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 41. llm_fund_nav_history_30

**提供平台**

Eastmoney fund NAV history

**来源/传输类型**

direct_json_via_handler_proxy

**完整URL或库管理模板**

https://api.fund.eastmoney.com/f10/lsjz?fundCode={fundCode}&pageIndex=1&pageSize=30

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "fundCode",
  "pageIndex=1",
  "pageSize=30"
]
```

**必要请求头**

```json
[
  "handler recovery headers; no API key declared"
]
```

**非敏感认证要求**

```json
[
  "No API key declared in source"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "Data.LSJZList[].FSRQ",
    "DWJZ",
    "LJJZ",
    "JZZZL"
  ],
  "units": {
    "DWJZ/LJJZ": "CNY per fund unit",
    "JZZZL": "%"
  },
  "timezone": "date-only trading-day values",
  "frequency": "one row per NAV date",
  "history": "up to 30 recent records"
}
```

**解析与转换**

normalizeHistoricalNavRows validates date/value and deduplicates dates; handleGetFundHistoryData exposes a bounded NAV history.

**主备/重试/缓存/缺失处理**

Handler transport recovery; malformed rows omitted and missing history is reported; no alternate history API inferred.

**源码路径与行号**

```json
[
  "src/utils/ai/tools/handlers.js:129-150",
  "src/utils/ai/tools/handlers.js:648-699",
  "src/utils/ai/tools/handlers.js:650"
]
```

**实现状态**

CURRENT_LLM_TOOL_HISTORY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketToolProxyFreshness.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 42. llm_fund_risk_nav_history_160

**提供平台**

Eastmoney fund NAV history

**来源/传输类型**

direct_json_via_handler_proxy

**完整URL或库管理模板**

https://api.fund.eastmoney.com/f10/lsjz?fundCode={fundCode}&pageIndex=1&pageSize=160

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "fundCode",
  "pageIndex=1",
  "pageSize=160"
]
```

**必要请求头**

```json
[
  "handler recovery headers; no API key declared"
]
```

**非敏感认证要求**

```json
[
  "No API key declared in source"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "Data.LSJZList[].FSRQ",
    "DWJZ",
    "LJJZ",
    "JZZZL"
  ],
  "units": {
    "DWJZ/LJJZ": "CNY per fund unit",
    "JZZZL": "%"
  },
  "timezone": "date-only trading-day values",
  "frequency": "one row per NAV date",
  "history": "up to 160 records for risk window"
}
```

**解析与转换**

handleGetFundRiskMetrics normalizes fund NAV history, aligns to benchmark daily K-lines and computes risk metrics; the 160-row request is distinct from 30-row fund history tool.

**主备/重试/缓存/缺失处理**

Benchmark or fund series missing/invalid makes the risk result unavailable/degraded; source does not fill missing dates as returns.

**源码路径与行号**

```json
[
  "src/utils/ai/tools/handlers.js:2799-2896",
  "src/utils/ai/tools/handlers.js:2830",
  "src/utils/ai/tools/handlers.js:129-150"
]
```

**实现状态**

CURRENT_LLM_FUND_RISK_TOOL

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/fundRiskMetrics.test.js",
    "src/test/marketToolProxyFreshness.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 43. llm_danjuan_index_valuation

**提供平台**

蛋卷指数估值

**来源/传输类型**

direct_json_via_handler_proxy

**完整URL或库管理模板**

https://danjuanfunds.com/djapi/index_eva/dj?page={page}&size={size}

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "page",
  "size"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "No API key declared in source"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "index valuation observations and valuation percentile fields consumed by handler"
  ],
  "units": {
    "valuation": "provider-defined ratio",
    "percentile": "%"
  },
  "timezone": "observation date; caller normalizes source date/time",
  "frequency": "on-demand",
  "history": "caller-selected page/size window; provider retention and maximum depth are not source-certified"
}
```

**解析与转换**

handleGetIndexValuation parses date/value observations and attaches freshness/evidence status; code passes page/size query parameters. This is not a live quote endpoint.

**主备/重试/缓存/缺失处理**

Transport recovery and freshness gate; malformed or stale history is not promoted to READY.

**源码路径与行号**

```json
[
  "src/utils/ai/tools/handlers.js:1870-1908",
  "src/utils/ai/tools/handlers.js:1879",
  "src/utils/ai/tools/handlers.js:3191"
]
```

**实现状态**

CURRENT_LLM_TOOL; PROVIDER CONTRACT UNVERIFIED

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/llmToolEvidenceUnitB.test.js",
    "src/test/marketToolProxyFreshness.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 44. llm_tencent_cross_asset_quote

**提供平台**

Tencent Quotes

**来源/传输类型**

direct_text_via_proxy_aggregators

**完整URL或库管理模板**

https://qt.gtimg.cn/q=fxUSDCNY,fxEURCNY,spAU9999

**请求方法/传输**

GET GBK/text via handler proxy recovery

**请求参数**

```json
[
  "q symbols for USD/CNY, EUR/CNY and Au99.99 spot"
]
```

**必要请求头**

```json
[
  "GBK decoding where applicable"
]
```

**非敏感认证要求**

```json
[
  "configured proxy candidates; no API key declared"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "currency quote fields",
    "Au99.99 spot quote"
  ],
  "units": {
    "FX": "CNY per foreign currency",
    "gold": "provider quote units (not normalized unless caller confirms)"
  },
  "timezone": "provider quote timestamp parsed by handler",
  "frequency": "on-demand cross-asset snapshot",
  "history": "none"
}
```

**解析与转换**

handleGetCrossAssetData parses current quotes and timestamp; source values are not substituted with macro series.

**主备/重试/缓存/缺失处理**

Source errors/missing freshness contract degrade evidence; no alternative provider contract inferred.

**源码路径与行号**

```json
[
  "src/utils/ai/tools/handlers.js:2036-2102",
  "src/utils/ai/tools/handlers.js:2040"
]
```

**实现状态**

CURRENT_LLM_TOOL

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/llmToolEvidenceUnitC.test.js",
    "src/test/marketToolProxyFreshness.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 45. llm_eastmoney_cpi_tool

**提供平台**

Eastmoney datacenter

**来源/传输类型**

direct_json_via_handler_proxy

**完整URL或库管理模板**

https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_CPI&columns=ALL&pageNumber=1&pageSize=1&sortColumns=REPORT_DATE&sortTypes=-1

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "reportName",
  "REPORT_DATE descending",
  "pageSize=1"
]
```

**必要请求头**

```json
[
  "handler transport headers; no API key declared"
]
```

**非敏感认证要求**

```json
[
  "No API key declared in source"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "latest CPI observation month",
    "NATIONAL_SAME or parser candidate YoY field"
  ],
  "units": {
    "CPI YoY": "%"
  },
  "timezone": "date-only publication granularity; handler must not infer intraday publication clock",
  "frequency": "monthly",
  "history": "latest row only"
}
```

**解析与转换**

handleGetMacroData constructs explicit evidence, observationPeriod and publication granularity; stale data is classified stale.

**主备/重试/缓存/缺失处理**

Missing fields remain missing; stale dates degrade status; no search snippet is a macro value substitute.

**源码路径与行号**

```json
[
  "src/utils/ai/tools/handlers.js:2368-2444",
  "src/utils/ai/tools/handlers.js:2394"
]
```

**实现状态**

CURRENT_LLM_MACRO_TOOL

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketSnapshotStatus.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 46. llm_eastmoney_pmi_tool

**提供平台**

Eastmoney datacenter

**来源/传输类型**

direct_json_via_handler_proxy

**完整URL或库管理模板**

https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_PMI&columns=ALL&pageNumber=1&pageSize=1&sortColumns=REPORT_DATE&sortTypes=-1

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "reportName",
  "REPORT_DATE descending",
  "pageSize=1"
]
```

**必要请求头**

```json
[
  "handler transport headers; no API key declared"
]
```

**非敏感认证要求**

```json
[
  "No API key declared in source"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "latest PMI observation month",
    "PMI field candidates"
  ],
  "units": {
    "PMI": "index points"
  },
  "timezone": "date-only publication granularity",
  "frequency": "monthly",
  "history": "latest row only"
}
```

**解析与转换**

handleGetMacroData reads latest row and labels publication date granularity; it independently tags observedAt/effectiveAvailableAt and freshness.

**主备/重试/缓存/缺失处理**

Invalid/missing fields remain missing; stale period is not accepted as current.

**源码路径与行号**

```json
[
  "src/utils/ai/tools/handlers.js:2368-2444",
  "src/utils/ai/tools/handlers.js:2415"
]
```

**实现状态**

CURRENT_LLM_MACRO_TOOL

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketSnapshotStatus.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 47. mycors_pbc_macro_report_index

**提供平台**

中国人民银行统计调查司

**来源/传输类型**

direct_html_via_standalone_proxy

**完整URL或库管理模板**

https://www.pbc.gov.cn/diaochatongjisi/116219/116225/index.html

**请求方法/传输**

GET HTML from helper fetchText

**请求参数**

```json
[
  "index page; helper follows the selected report URL"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "No API key declared"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "latest M2/social-financing report link/title/body",
    "M2 balance/YoY",
    "social financing stock/increment"
  ],
  "units": {
    "balances": "source unit normalized by parser",
    "YoY": "%"
  },
  "timezone": "source publication time when present; date-only otherwise",
  "frequency": "monthly report discovery",
  "history": "latest matching report; not a revisioned full series"
}
```

**解析与转换**

findLatestPbcArticle and parsePbcMacroReport strip HTML and parse textual fields; source path and publication fields are retained when parsed.

**主备/重试/缓存/缺失处理**

HTML/title changes or no matching article yields missing fields; no fabricated fallback.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:18",
  "src/my-cors-proxy.js:79-156",
  "src/my-cors-proxy.js:252"
]
```

**实现状态**

SOURCE_PRESENT_STANDALONE_PROXY_NOT_SELECTED_WORKER_ENTRY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 48. mycors_pbc_lpr_report_index

**提供平台**

中国人民银行货币政策司

**来源/传输类型**

direct_html_via_standalone_proxy

**完整URL或库管理模板**

https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125440/3876551/index.html

**请求方法/传输**

GET HTML from helper fetchText

**请求参数**

```json
[
  "index page; selected LPR article link"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "No API key declared"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "article title/date/body",
    "1-year LPR",
    "5-year LPR"
  ],
  "units": {
    "LPR": "%"
  },
  "timezone": "page publication date/time when available",
  "frequency": "monthly or published update",
  "history": "latest selected article"
}
```

**解析与转换**

findLatestPbcArticle and parseLprReport parse current article and preserve source publication precision.

**主备/重试/缓存/缺失处理**

No matching article or parser miss remains missing; HTML structure is not fixed API contract.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:19",
  "src/my-cors-proxy.js:123-166",
  "src/my-cors-proxy.js:252"
]
```

**实现状态**

SOURCE_PRESENT_STANDALONE_PROXY_NOT_SELECTED_WORKER_ENTRY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 49. mycors_eastmoney_cpi

**提供平台**

Eastmoney datacenter

**来源/传输类型**

direct_json_via_standalone_proxy

**完整URL或库管理模板**

https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_CPI&columns=ALL&pageNumber=1&pageSize={pageSize}&sortColumns=REPORT_DATE&sortTypes=-1

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "reportName=RPT_ECONOMY_CPI",
  "columns",
  "pageNumber",
  "pageSize",
  "sortColumns",
  "sortTypes"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "No API key declared"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "REPORT_DATE",
    "CPI latest row and parser candidate YoY field"
  ],
  "units": {
    "CPI YoY": "%"
  },
  "timezone": "monthly report date; no source clock from this request",
  "frequency": "monthly latest row",
  "history": "page-size bounded"
}
```

**解析与转换**

Standalone proxy route's CPI field-specific parser; separate from current Worker route.

**主备/重试/缓存/缺失处理**

Invalid fields remain missing; route output is not proof that the primary Worker mounts it.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:20",
  "src/my-cors-proxy.js:252"
]
```

**实现状态**

SOURCE_PRESENT_STANDALONE_PROXY_NOT_SELECTED_WORKER_ENTRY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 50. mycors_eastmoney_pmi

**提供平台**

Eastmoney datacenter

**来源/传输类型**

direct_json_via_standalone_proxy

**完整URL或库管理模板**

https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_PMI&columns=ALL&pageNumber=1&pageSize={pageSize}&sortColumns=REPORT_DATE&sortTypes=-1

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "reportName=RPT_ECONOMY_PMI",
  "columns",
  "pageNumber",
  "pageSize",
  "sortColumns",
  "sortTypes"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "No API key declared"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "REPORT_DATE",
    "PMI latest row"
  ],
  "units": {
    "PMI": "index points"
  },
  "timezone": "monthly report date; no source clock from this request",
  "frequency": "monthly latest row",
  "history": "page-size bounded"
}
```

**解析与转换**

Standalone proxy route's PMI field-specific parser; separate from current Worker route.

**主备/重试/缓存/缺失处理**

Invalid fields remain missing; route output is not proof that the primary Worker mounts it.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:21",
  "src/my-cors-proxy.js:252"
]
```

**实现状态**

SOURCE_PRESENT_STANDALONE_PROXY_NOT_SELECTED_WORKER_ENTRY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 51. mycors_chinabond_yield_series

**提供平台**

ChinaBond yield curve query

**来源/传输类型**

direct_html_or_query_via_standalone_proxy

**完整URL或库管理模板**

https://yield.chinabond.com.cn/cbweb-mn/yc/searchYc?{curveQueryParameters}

**请求方法/传输**

GET request from standalone bond-yields route

**请求参数**

```json
[
  "curve family",
  "valuation date",
  "tenor range and query parameters assembled by route"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "No API key identified in source"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "yield curve date",
    "tenor",
    "yield values"
  ],
  "units": {
    "yield": "%"
  },
  "timezone": "date-based curve observations",
  "frequency": "daily where published",
  "history": "date range/query supplied by caller"
}
```

**解析与转换**

Standalone route parses curve rows into JSON; do not conflate with the separate deployed Worker ChinaBond credit-spread page parser.

**主备/重试/缓存/缺失处理**

Route parser failure/empty response produces missing/error; standalone deployment not established.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:1681-1788",
  "src/my-cors-proxy.js:245"
]
```

**实现状态**

SOURCE_PRESENT_STANDALONE_PROXY_NOT_SELECTED_WORKER_ENTRY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 52. mycors_eastmoney_sector_capital_flow

**提供平台**

Eastmoney push2 sector list API

**来源/传输类型**

direct_json_via_standalone_proxy

**完整URL或库管理模板**

https://push2.eastmoney.com/api/qt/clist/get?pn={page}&pz={pageSize}&fs={sectorFilter}&fields={fieldList}&ut=<redacted>

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "pn",
  "pz",
  "fs",
  "fields",
  "ut redacted"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "No API key; standalone proxy route required if used by client"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "sector identity",
    "capital flow fields",
    "change/percent fields"
  ],
  "units": {
    "flows": "source numeric unit; exact normalization in route output must be checked per field"
  },
  "timezone": "source quote timestamp when present",
  "frequency": "current sector ranking",
  "history": "no historical series"
}
```

**解析与转换**

This push2 host and route is distinct from current app/archive push2delay host; source scan finds it in the standalone proxy sector/concentration paths.

**主备/重试/缓存/缺失处理**

Route may report upstream errors/missing pages; this route is not selected by the configured primary Worker bundle.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:1526-1575",
  "src/my-cors-proxy.js:1860-1861",
  "src/my-cors-proxy.js:231",
  "src/my-cors-proxy.js:282"
]
```

**实现状态**

SOURCE_PRESENT_STANDALONE_PROXY_NOT_SELECTED_WORKER_ENTRY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 53. mycors_market_microstructure_route

**提供平台**

Project standalone CORS proxy route

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/market-microstructure

**请求方法/传输**

GET

**请求参数**

```json
[
  "route-specific query options"
]
```

**必要请求头**

```json
[
  "CORS headers; route-specific request headers"
]
```

**非敏感认证要求**

```json
[
  "standalone proxy deployment/auth not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "liquidity",
    "rate",
    "derivative settlement/spot/basis fields",
    "observedAt/effectiveAvailableAt when source provides them"
  ],
  "units": {
    "rate": "%",
    "basisPct": "%",
    "volume/open interest": "provider units"
  },
  "timezone": "source timestamp normalized by route",
  "frequency": "on-demand snapshot",
  "history": "current microstructure values"
}
```

**解析与转换**

Standalone route implementation has fetchMicrostructure; current primary Worker independently exposes same path and handler. Do not assume the standalone file is deployed.

**主备/重试/缓存/缺失处理**

Per-source failure yields unavailable fields/flags; route response and upstream definitions require independent deployment acceptance.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:185-216",
  "src/my-cors-proxy.js:1890-1899",
  "src/worker.js:189",
  "src/utils/ai/tools/handlers.js:3025-3070"
]
```

**实现状态**

DUPLICATE_ROUTE_CODE; PRIMARY_WORKER_ROUTE_EXISTS; STANDALONE_DEPLOYMENT_UNVERIFIED

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js",
    "src/test/workerRouteTopology.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 54. mycors_market_concentration_route

**提供平台**

Project standalone CORS proxy and Eastmoney board data

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/market-concentration

**请求方法/传输**

GET

**请求参数**

```json
[
  "market/concentration query options"
]
```

**必要请求头**

```json
[
  "CORS headers"
]
```

**非敏感认证要求**

```json
[
  "standalone deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "concentration/ranking output assembled by route"
  ],
  "units": {
    "source values": "provider fields; route-level transformation required"
  },
  "timezone": "quote timestamp if returned",
  "frequency": "snapshot",
  "history": "no proven historical retention"
}
```

**解析与转换**

Route exists in my-cors-proxy; route's Eastmoney board calls are separate from official archive and LLM sector data paths.

**主备/重试/缓存/缺失处理**

No application fallback claim without a verified route response; standalone proxy is not the configured Worker entry.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:187-192",
  "src/my-cors-proxy.js:282-295",
  "src/my-cors-proxy.js:1530"
]
```

**实现状态**

SOURCE_PRESENT_STANDALONE_PROXY_NOT_SELECTED_WORKER_ENTRY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 55. mycors_us_treasury_route

**提供平台**

Project standalone proxy / U.S. Treasury source

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/us-treasury

**请求方法/传输**

GET

**请求参数**

```json
[
  "route query options"
]
```

**必要请求头**

```json
[
  "CORS headers"
]
```

**非敏感认证要求**

```json
[
  "standalone deployment not confirmed; upstream credential requirements not resolved from source-scan index"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "Treasury yield values returned by route"
  ],
  "units": {
    "yield": "%"
  },
  "timezone": "observation date from upstream when available",
  "frequency": "upstream snapshot/series as requested",
  "history": "not confirmed from reviewed source map"
}
```

**解析与转换**

Route declaration is present; this audit did not resolve an exact upstream URL safely from the redacted URL index, so no source-level liveness or series completeness claim is made.

**主备/重试/缓存/缺失处理**

Unresolved upstream mapping remains an explicit gap.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:187-188",
  "src/my-cors-proxy.js:296-309"
]
```

**实现状态**

ROUTE_PRESENT_UPSTREAM_NOT_RESOLVED_OR_DEPLOYED

**源码/测试/实时验证状态**

```json
{
  "static": "ROUTE_VERIFIED_UPSTREAM_UNRESOLVED",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 56. mycors_macro_data_route

**提供平台**

Project standalone CORS proxy / PBOC and Eastmoney macro sources

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/macro-data

**请求方法/传输**

GET

**请求参数**

```json
[
  "macro type/date query options"
]
```

**必要请求头**

```json
[
  "CORS headers"
]
```

**非敏感认证要求**

```json
[
  "standalone proxy deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "CPI/PMI latest rows",
    "M2/social financing reports",
    "LPR"
  ],
  "units": {
    "CPI": "%",
    "PMI": "index points",
    "LPR": "%",
    "balances": "parser normalized units"
  },
  "timezone": "source date or article time; no inferred clock where absent",
  "frequency": "monthly/LPR schedule",
  "history": "latest selected values"
}
```

**解析与转换**

Route combines PBC report parser and Eastmoney CPI/PMI endpoints already listed individually; internal route is not a new data provider.

**主备/重试/缓存/缺失处理**

Missing article/field is missing; standalone deployment not established.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:187-192",
  "src/my-cors-proxy.js:146-166",
  "src/my-cors-proxy.js:252"
]
```

**实现状态**

SOURCE_PRESENT_STANDALONE_PROXY_NOT_SELECTED_WORKER_ENTRY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 57. mycors_sina_financial_news_upstream

**提供平台**

Sina Finance syndicated feeds

**来源/传输类型**

aggregator_via_standalone_proxy

**完整URL或库管理模板**

https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid={feedId}&num={limit}&page=1&r={cacheBuster}

**请求方法/传输**

GET JSON from standalone route

**请求参数**

```json
[
  "pageid",
  "lid",
  "num",
  "page",
  "r"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "standalone proxy deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "title",
    "intro",
    "ctime",
    "url"
  ],
  "units": {
    "ctime": "Unix seconds"
  },
  "timezone": "source epoch",
  "frequency": "recent feed",
  "history": "feed pages"
}
```

**解析与转换**

Route proxySina fetches feed and returns structured news; news itself remains syndicated, not official original text.

**主备/重试/缓存/缺失处理**

Invalid/empty response remains unavailable; this my-cors route is not selected by primary Worker entry.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:187-189",
  "src/my-cors-proxy.js:1958-1976",
  "src/my-cors-proxy.js:1960"
]
```

**实现状态**

SOURCE_PRESENT_STANDALONE_PROXY_NOT_SELECTED_WORKER_ENTRY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 58. mycors_rsshub_route

**提供平台**

RSSHub-compatible aggregator

**来源/传输类型**

aggregator_via_proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/proxy/rsshub

**请求方法/传输**

POST JSON

**请求参数**

```json
[
  "feed route/options in request body"
]
```

**必要请求头**

```json
[
  "Content-Type: application/json"
]
```

**非敏感认证要求**

```json
[
  "standalone proxy deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "RSS items/title/link/date/text"
  ],
  "units": {},
  "timezone": "source-specific publication time",
  "frequency": "on-demand feed request",
  "history": "feed-window only"
}
```

**解析与转换**

proxyRSSHub forwards the requested feed and parses/returns RSS data; not equivalent to first-party documents.

**主备/重试/缓存/缺失处理**

Upstream errors/empty feed remain missing; primary Worker has no route by this name.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:188",
  "src/my-cors-proxy.js:1896-1911",
  "src/test/workerRouteTopology.test.js:8"
]
```

**实现状态**

SOURCE_PRESENT_NOT_IN_PRIMARY_WORKER_ROUTE_TABLE

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js",
    "src/test/workerRouteTopology.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 59. mycors_tavily_proxy_route

**提供平台**

Tavily Search

**来源/传输类型**

search_via_proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/proxy/tavily -> https://api.tavily.com/search

**请求方法/传输**

POST JSON

**请求参数**

```json
[
  "query/depth/topic/window/domain filters",
  "provider auth body field api_key at upstream"
]
```

**必要请求头**

```json
[
  "Content-Type: application/json"
]
```

**非敏感认证要求**

```json
[
  "user Tavily key value not exported; standalone proxy deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "results title/content/url/published_date"
  ],
  "units": {},
  "timezone": "provider publication date",
  "frequency": "on-demand",
  "history": "search response only"
}
```

**解析与转换**

Search text is SEARCH_SUMMARY, never an official market quote or source document.

**主备/重试/缓存/缺失处理**

Provider errors return missing; route not in primary Worker entrypoint.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:188",
  "src/my-cors-proxy.js:1912-1935",
  "src/utils/ai/search-engines.js:22-50"
]
```

**实现状态**

SOURCE_PRESENT_NOT_IN_PRIMARY_WORKER_ROUTE_TABLE

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 60. mycors_exa_proxy_route

**提供平台**

Exa Search

**来源/传输类型**

search_via_proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/proxy/exa -> https://api.exa.ai/search

**请求方法/传输**

POST JSON

**请求参数**

```json
[
  "query, numResults, published-date boundary, highlights"
]
```

**必要请求头**

```json
[
  "Content-Type: application/json",
  "upstream x-api-key name"
]
```

**非敏感认证要求**

```json
[
  "user Exa key value not exported; standalone proxy deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "results title/highlights/text/url/publishedDate"
  ],
  "units": {},
  "timezone": "provider publication date",
  "frequency": "on-demand",
  "history": "search response only"
}
```

**解析与转换**

Result is SEARCH_SUMMARY, not primary document.

**主备/重试/缓存/缺失处理**

Provider errors return missing; route not in primary Worker entrypoint.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:188",
  "src/my-cors-proxy.js:1936-1957",
  "src/utils/ai/search-engines.js:61-87"
]
```

**实现状态**

SOURCE_PRESENT_NOT_IN_PRIMARY_WORKER_ROUTE_TABLE

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 61. mycors_serper_proxy_route

**提供平台**

Serper Search

**来源/传输类型**

search_via_proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/proxy/serper -> https://google.serper.dev/search

**请求方法/传输**

POST JSON

**请求参数**

```json
[
  "q",
  "num",
  "tbs"
]
```

**必要请求头**

```json
[
  "Content-Type: application/json",
  "upstream X-API-KEY name"
]
```

**非敏感认证要求**

```json
[
  "user Serper key value not exported; standalone proxy deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "organic title/snippet/link/date"
  ],
  "units": {},
  "timezone": "provider date if returned",
  "frequency": "on-demand",
  "history": "search response only"
}
```

**解析与转换**

Search snippets remain SEARCH_SUMMARY.

**主备/重试/缓存/缺失处理**

Provider errors return missing; route not in primary Worker entrypoint.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:188",
  "src/my-cors-proxy.js:1977-1992",
  "src/utils/ai/search-engines.js:98-117"
]
```

**实现状态**

SOURCE_PRESENT_NOT_IN_PRIMARY_WORKER_ROUTE_TABLE

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 62. mycors_worker_search_route

**提供平台**

Project worker search proxy

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/worker/search

**请求方法/传输**

POST JSON

**请求参数**

```json
[
  "search request body"
]
```

**必要请求头**

```json
[
  "Content-Type: application/json"
]
```

**非敏感认证要求**

```json
[
  "Upstream/search credentials and deployment mapping were not resolved from candidate index"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "search summaries/URLs if returned"
  ],
  "units": {},
  "timezone": "source date if returned",
  "frequency": "on-demand",
  "history": "search only"
}
```

**解析与转换**

Separate proxy route; primary worker entrypoint does not expose `/api/worker/search`.

**主备/重试/缓存/缺失处理**

Unresolved upstream mapping remains an explicit gap; do not treat the route label as proof of an active search source.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:187-192",
  "src/my-cors-proxy.js:483-498",
  "src/test/workerRouteTopology.test.js:8"
]
```

**实现状态**

SOURCE_PRESENT_UPSTREAM_UNRESOLVED_NOT_IN_PRIMARY_WORKER_ROUTE_TABLE

**源码/测试/实时验证状态**

```json
{
  "static": "ROUTE_VERIFIED_UPSTREAM_UNRESOLVED",
  "test": [
    "src/test/myCorsProxy.test.js",
    "src/test/workerRouteTopology.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 63. mycors_quant_covariance_route

**提供平台**

Project local computation route

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/quant/covariance

**请求方法/传输**

POST JSON

**请求参数**

```json
[
  "portfolio return vectors/weights"
]
```

**必要请求头**

```json
[
  "Content-Type: application/json"
]
```

**非敏感认证要求**

```json
[
  "standalone proxy deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "covariance matrix"
  ],
  "units": {
    "covariance": "squared return units"
  },
  "timezone": "inherits caller observation windows",
  "frequency": "on-demand computation",
  "history": "caller-supplied inputs only"
}
```

**解析与转换**

Local math route, not an external data acquisition endpoint.

**主备/重试/缓存/缺失处理**

Invalid/missing request data fails route; no quote fallback.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:185-186",
  "src/my-cors-proxy.js:310-325"
]
```

**实现状态**

SOURCE_PRESENT_LOCAL_COMPUTATION_NOT_IN_PRIMARY_WORKER

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 64. mycors_quant_black_litterman_route

**提供平台**

Project local computation route

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/quant/black-litterman

**请求方法/传输**

POST JSON

**请求参数**

```json
[
  "prior returns/covariance/views and confidence"
]
```

**必要请求头**

```json
[
  "Content-Type: application/json"
]
```

**非敏感认证要求**

```json
[
  "standalone proxy deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "posterior expected returns and weights where returned"
  ],
  "units": {
    "returns": "decimal return units"
  },
  "timezone": "inherits caller data window",
  "frequency": "on-demand computation",
  "history": "caller-supplied inputs only"
}
```

**解析与转换**

Local computation route; it does not fetch official market data itself.

**主备/重试/缓存/缺失处理**

Validation errors returned by route; no external quote fallback.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:185-186",
  "src/my-cors-proxy.js:326-341"
]
```

**实现状态**

SOURCE_PRESENT_LOCAL_COMPUTATION_NOT_IN_PRIMARY_WORKER

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 65. mycors_quant_ou_half_life_route

**提供平台**

Project local computation route

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/quant/ou-half-life

**请求方法/传输**

POST JSON

**请求参数**

```json
[
  "time series and regression options"
]
```

**必要请求头**

```json
[
  "Content-Type: application/json"
]
```

**非敏感认证要求**

```json
[
  "standalone proxy deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "OU regression and half-life estimate"
  ],
  "units": {
    "halfLife": "input observations"
  },
  "timezone": "inherits caller series",
  "frequency": "on-demand computation",
  "history": "caller-supplied inputs only"
}
```

**解析与转换**

Local computation only; does not acquire data.

**主备/重试/缓存/缺失处理**

Insufficient series returns calculation error/missing.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:185-186",
  "src/my-cors-proxy.js:342-357"
]
```

**实现状态**

SOURCE_PRESENT_LOCAL_COMPUTATION_NOT_IN_PRIMARY_WORKER

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 66. mycors_quant_markov_regime_route

**提供平台**

Project local computation route

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/quant/markov-regime

**请求方法/传输**

POST JSON

**请求参数**

```json
[
  "return series and regime options"
]
```

**必要请求头**

```json
[
  "Content-Type: application/json"
]
```

**非敏感认证要求**

```json
[
  "standalone proxy deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "regime probabilities/state"
  ],
  "units": {
    "probability": "fraction or percent as returned"
  },
  "timezone": "inherits caller series",
  "frequency": "on-demand computation",
  "history": "caller-supplied inputs only"
}
```

**解析与转换**

Local regime calculation; not a vendor data endpoint.

**主备/重试/缓存/缺失处理**

Insufficient input yields failure/missing.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:185-186",
  "src/my-cors-proxy.js:358-373"
]
```

**实现状态**

SOURCE_PRESENT_LOCAL_COMPUTATION_NOT_IN_PRIMARY_WORKER

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 67. mycors_quant_monte_carlo_route

**提供平台**

Project local computation route

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/quant/monte-carlo

**请求方法/传输**

POST JSON

**请求参数**

```json
[
  "portfolio/return distribution/simulation options"
]
```

**必要请求头**

```json
[
  "Content-Type: application/json"
]
```

**非敏感认证要求**

```json
[
  "standalone proxy deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "simulation outcomes/quantiles"
  ],
  "units": {
    "returns": "input return units"
  },
  "timezone": "inherits caller inputs",
  "frequency": "on-demand computation",
  "history": "caller-supplied inputs only"
}
```

**解析与转换**

Local simulation only; does not acquire market prices.

**主备/重试/缓存/缺失处理**

Invalid inputs fail rather than substituting market data.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:185-186",
  "src/my-cors-proxy.js:374-391"
]
```

**实现状态**

SOURCE_PRESENT_LOCAL_COMPUTATION_NOT_IN_PRIMARY_WORKER

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 68. mycors_news_route

**提供平台**

Project standalone news/search aggregator route

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/news

**请求方法/传输**

POST JSON

**请求参数**

```json
[
  "news query/topic/options"
]
```

**必要请求头**

```json
[
  "Content-Type: application/json"
]
```

**非敏感认证要求**

```json
[
  "standalone proxy deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "headline/summary/link/time when source returns them"
  ],
  "units": {},
  "timezone": "source timestamp where present",
  "frequency": "on-demand",
  "history": "search/feed window only"
}
```

**解析与转换**

News summaries from proxy remain aggregator/search output and require source-tier treatment.

**主备/重试/缓存/缺失处理**

No result remains missing; primary Worker route table does not include this path.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:187-188",
  "src/my-cors-proxy.js:392-433"
]
```

**实现状态**

SOURCE_PRESENT_NOT_IN_PRIMARY_WORKER_ROUTE_TABLE

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js",
    "src/test/workerRouteTopology.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 69. mycors_generic_cors_proxy_route

**提供平台**

Project generic CORS proxy

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/?url={encodedTargetUrl}

**请求方法/传输**

GET proxy request; OPTIONS preflight

**请求参数**

```json
[
  "target URL, constrained by ALLOWED_PROXY_DOMAINS"
]
```

**必要请求头**

```json
[
  "CORS response headers"
]
```

**非敏感认证要求**

```json
[
  "proxy deployment/configuration dependent; allowed-domain check in source"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "forwarded upstream body/status"
  ],
  "units": {},
  "timezone": "inherited from target",
  "frequency": "per request",
  "history": "none"
}
```

**解析与转换**

isAllowedProxyTarget enforces allowed domains; executeRequest performs generic forwarding. Allowed domains are not themselves evidence of an acquisition endpoint.

**主备/重试/缓存/缺失处理**

Target rejection/forward failure returns error; deployment base not located in selected Worker config.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:4-16",
  "src/my-cors-proxy.js:168-184",
  "src/my-cors-proxy.js:610-660",
  "vite.worker.config.js:7",
  "wrangler-worker.toml.template:3"
]
```

**实现状态**

STANDALONE_PROXY_CODE_PRESENT_NOT_PRIMARY_WORKER_ENTRY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE_AND_BUILD_ENTRYPOINT",
  "test": [
    "src/test/myCorsProxy.test.js",
    "src/test/workerRouteTopology.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 70. worker_market_microstructure_route

**提供平台**

Project Cloudflare Worker

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<configured-Worker-base>/api/market-microstructure

**请求方法/传输**

GET

**请求参数**

```json
[
  "route-specific query parameters"
]
```

**必要请求头**

```json
[
  "Authorization header; values omitted"
]
```

**非敏感认证要求**

```json
[
  "configured cfWorkerSecret/Worker secret field; actual value not exported"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "liquidity/rates/derivatives and freshness envelope"
  ],
  "units": {
    "rates/basis": "%",
    "volume/openInterest": "provider units"
  },
  "timezone": "normalized observation timestamps where returned",
  "frequency": "on-demand current snapshot",
  "history": "source-specific short observation history if supported"
}
```

**解析与转换**

Primary Worker source has GET route and source fetches; tool caller separately validates source timestamp/freshness. Same path also exists in my-cors-proxy.js as distinct implementation.

**主备/重试/缓存/缺失处理**

Auth/worker fetch errors become missing evidence; deployment/reachability not checked.

**源码路径与行号**

```json
[
  "src/worker.js:189-221",
  "src/utils/ai/tools/handlers.js:3025-3070",
  "src/test/workerRouteTopology.test.js:49-51"
]
```

**实现状态**

PRIMARY_WORKER_ROUTE_CODE_PRESENT_DEPLOYMENT_UNVERIFIED

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/workerRouteTopology.test.js",
    "src/test/bondCreditSpreadWorker.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 71. worker_sync_route

**提供平台**

Project Cloudflare Worker / user sync endpoint

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<configured-Worker-base>/api/sync

**请求方法/传输**

POST

**请求参数**

```json
[
  "sync payload"
]
```

**必要请求头**

```json
[
  "Authorization header"
]
```

**非敏感认证要求**

```json
[
  "SYNC_SECRET config name; secret value omitted"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "sync status/result"
  ],
  "units": {},
  "timezone": "request/fetch timestamp",
  "frequency": "on demand or scheduled sync",
  "history": "not a market-series endpoint"
}
```

**解析与转换**

Authenticated Worker sync route; included for route topology, not counted as an external financial data source.

**主备/重试/缓存/缺失处理**

Auth/sync error returned; no production call was made in this audit.

**源码路径与行号**

```json
[
  "src/worker.js:143-158",
  "src/worker.js:222-249",
  "src/test/workerRouteTopology.test.js:54-58"
]
```

**实现状态**

PRIMARY_WORKER_ROUTE_CODE_PRESENT_DEPLOYMENT_UNVERIFIED

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/workerRouteTopology.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 72. worker_bond_credit_spread_route

**提供平台**

Project Cloudflare Worker / ChinaBond

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<configured-Worker-base>/api/bond-credit-spreads

**请求方法/传输**

GET

**请求参数**

```json
[
  "none; Worker retrieves and parses current/prior ChinaBond pages"
]
```

**必要请求头**

```json
[
  "Authorization header",
  "Accept: text/html on upstream"
]
```

**非敏感认证要求**

```json
[
  "BOND_CREDIT_SPREAD_SECRET or SYNC_SECRET config names; values omitted"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "curve family/tenor/asOf/yield/spread bp/direction/status"
  ],
  "units": {
    "yield": "%",
    "spread": "basis points"
  },
  "timezone": "source date with planned publication schedule, not page-stamped clock",
  "frequency": "daily when published",
  "history": "current and prior curve required for direction"
}
```

**解析与转换**

Primary Worker route at worker.js:159-188 reads ChinaBond current and prior curve pages, computes same-curve/same-tenor spread and status.

**主备/重试/缓存/缺失处理**

Scans at most 10 previous calendar days; stale after 96 hours; no prior means no direction.

**源码路径与行号**

```json
[
  "src/worker.js:38-120",
  "src/worker.js:159-188",
  "src/utils/ai/tools/handlers.js:2174-2364"
]
```

**实现状态**

PRIMARY_WORKER_ROUTE_CODE_PRESENT_DEPLOYMENT_UNVERIFIED

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/bondCreditSpread.test.js",
    "src/test/bondCreditSpreadWorker.test.js",
    "src/test/workerRouteTopology.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 73. worker_test_cron_route

**提供平台**

Project Cloudflare Worker internal test route

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<configured-Worker-base>/api/test_cron

**请求方法/传输**

GET; no route-level Authorization/secret check found in the inspected handler block

**请求参数**

```json
[
  "test trigger options"
]
```

**必要请求头**

```json
[
  "route-specific authorization check to be verified in deployment"
]
```

**非敏感认证要求**

```json
[
  "No route-level authentication check identified in src/worker.js:250-299"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "cron/test status"
  ],
  "units": {},
  "timezone": "Worker runtime",
  "frequency": "manual test only",
  "history": "none"
}
```

**解析与转换**

Public test_cron route in the primary Worker source; included for route topology, not a market-data provider.

**主备/重试/缓存/缺失处理**

Not invoked.

**源码路径与行号**

```json
[
  "src/worker.js:250-299",
  "src/test/workerRouteTopology.test.js:121-123"
]
```

**实现状态**

PRIMARY_WORKER_PUBLIC_TEST_ROUTE_CODE_PRESENT; DEPLOYMENT_UNVERIFIED

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/workerRouteTopology.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 74. worker_tencent_market_quote

**提供平台**

Tencent Quotes via Cloudflare Worker notification path

**来源/传输类型**

direct_text

**完整URL或库管理模板**

https://qt.gtimg.cn/q={workerMarketCodeList}&rt={cacheBuster}

**请求方法/传输**

GET text, GBK where decoded

**请求参数**

```json
[
  "q market codes",
  "rt cache buster"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "no quote API key; called server-side by Worker"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "quote text records for configured indices/funds"
  ],
  "units": {
    "quote fields": "provider-native",
    "amount": "source amount field"
  },
  "timezone": "provider quote timestamp if parsed",
  "frequency": "Worker schedule/notification run",
  "history": "none"
}
```

**解析与转换**

Worker market snapshot obtains quotes separately from browser marketFetcher and LLM fetches.

**主备/重试/缓存/缺失处理**

Worker event failure is logged/handled by automation path; no live Worker execution performed.

**源码路径与行号**

```json
[
  "src/worker.js:356",
  "src/worker.js:300-385"
]
```

**实现状态**

CURRENT_WORKER_AUTOMATION_PATH

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/workerBuildContract.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 75. worker_danjuan_fund_profile

**提供平台**

蛋卷基金 via Worker automation path

**来源/传输类型**

direct_json

**完整URL或库管理模板**

https://danjuanfunds.com/djapi/fund/{fundCode}

**请求方法/传输**

GET JSON

**请求参数**

```json
[
  "fundCode"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "no API key declared in source"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "fund profile/NAV data consumed by Worker automation"
  ],
  "units": {
    "NAV": "CNY per fund unit"
  },
  "timezone": "source date-only or provider timestamp",
  "frequency": "Worker scheduled run",
  "history": "latest profile payload"
}
```

**解析与转换**

Worker path is distinct from browser fund service; not independently deployed/live checked.

**主备/重试/缓存/缺失处理**

Worker-specific fetch error handling; no external fallback verified.

**源码路径与行号**

```json
[
  "src/worker.js:492-503"
]
```

**实现状态**

CURRENT_WORKER_AUTOMATION_PATH

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/workerBuildContract.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 76. worker_sina_news_feeds

**提供平台**

Sina Finance feeds in Worker automation

**来源/传输类型**

aggregator

**完整URL或库管理模板**

https://finance.sina.com.cn/{worker-news-path-assembled-in-code}

**请求方法/传输**

GET

**请求参数**

```json
[
  "Worker-selected news channel identifiers"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "no API key identified for feed request"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "headline/summary/link/date per Worker parser"
  ],
  "units": {},
  "timezone": "provider timestamp",
  "frequency": "Worker schedule",
  "history": "recent channel feed only"
}
```

**解析与转换**

Three Sina finance calls appear in Worker route/automation source; public path is assembled and not fully pinned in the redacted index.

**主备/重试/缓存/缺失处理**

Do not treat this as the current frontend financial-news route; it is a separate Worker path.

**源码路径与行号**

```json
[
  "src/worker.js:781-788"
]
```

**实现状态**

SOURCE_PRESENT_WORKER_AUTOMATION; PATH_DETAIL_PARTIAL

**源码/测试/实时验证状态**

```json
{
  "static": "HOST_CANDIDATES_VERIFIED_PATH_PARTIAL",
  "test": [
    "src/test/workerBuildContract.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 77. backtest_akshare_stock_spot_snapshot

**提供平台**

AKShare wrapper / Eastmoney A-share spot list

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<AKShare-managed endpoint for stock_zh_a_spot_em; raw HTTP endpoint is not pinned in the script>

**请求方法/传输**

AKShare stock_zh_a_spot_em()

**请求参数**

```json
[
  "no symbol/date parameter in current call; retrieves current spot universe"
]
```

**必要请求头**

```json
[
  "AKShare-managed"
]
```

**非敏感认证要求**

```json
[
  "not source-pinned"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "code/name/current/percent/amount and spot universe fields"
  ],
  "units": {
    "price": "CNY/share",
    "percent": "%",
    "amount": "provider amount normalized to CNY Yi by script"
  },
  "timezone": "current trading snapshot; exact provider observation clock not certified",
  "frequency": "current spot only",
  "history": "no historical daily point-in-time archive"
}
```

**解析与转换**

fetch_breadth counts up/down from current spot data only; not a historical daily breadth series.

**主备/重试/缓存/缺失处理**

No historical substitute; output is research snapshot with scope limits.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_breadth.py:24-53"
]
```

**实现状态**

RESEARCH_ONLY_CURRENT_SNAPSHOT

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 78. backtest_akshare_equity_index_daily

**提供平台**

AKShare wrapper / China index daily history

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<AKShare-managed endpoint for stock_zh_index_daily; raw HTTP endpoint is not pinned>

**请求方法/传输**

AKShare stock_zh_index_daily(symbol=...)

**请求参数**

```json
[
  "index symbol",
  "script date range/start date"
]
```

**必要请求头**

```json
[
  "AKShare-managed"
]
```

**非敏感认证要求**

```json
[
  "not source-pinned"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "date/open/high/low/close/volume/amount when provided"
  ],
  "units": {
    "price": "index points",
    "volume/amount": "provider units"
  },
  "timezone": "daily market date",
  "frequency": "daily",
  "history": "script starts from 2015 for configured indices"
}
```

**解析与转换**

fetch_kline requests configured indices and aggregates weekly/monthly using pandas resample labels; period labels may not equal last trading date.

**主备/重试/缓存/缺失处理**

No complete point-in-time revision handling; STAR50 prelaunch history is marked backfilled.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_kline.py:36-98",
  "scripts/backtest/data_ingest/fetch_kline.py:135-152",
  "scripts/backtest/data_ingest/fetch_breadth.py:55-79"
]
```

**实现状态**

RESEARCH_ONLY_DAILY_SERIES

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 79. backtest_akshare_bond_index_daily

**提供平台**

AKShare wrapper / Eastmoney index daily history

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<AKShare-managed endpoint for stock_zh_index_daily; raw HTTP endpoint is not pinned>

**请求方法/传输**

AKShare stock_zh_index_daily(symbol=sh000012|sh000013)

**请求参数**

```json
[
  "index symbol",
  "date range"
]
```

**必要请求头**

```json
[
  "AKShare-managed"
]
```

**非敏感认证要求**

```json
[
  "not source-pinned"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "bond index date/close and OHLC/volume if available"
  ],
  "units": {
    "index": "index points"
  },
  "timezone": "daily observation date",
  "frequency": "daily",
  "history": "provider series range"
}
```

**解析与转换**

Legacy fetch_bond compares government and corporate bond index prices; it does not compute a yield spread.

**主备/重试/缓存/缺失处理**

No equivalent yield-spread fallback; do not label index-price difference as credit spread.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_bond.py:50-68"
]
```

**实现状态**

RESEARCH_ONLY_LEGACY_PRICE_PROXY

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 80. backtest_akshare_government_yields

**提供平台**

AKShare wrapper / China and U.S. government yield history

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<AKShare-managed endpoint for bond_zh_us_rate; raw HTTP endpoint is not pinned>

**请求方法/传输**

AKShare bond_zh_us_rate()

**请求参数**

```json
[
  "no argument in current legacy call; returns source history"
]
```

**必要请求头**

```json
[
  "AKShare-managed"
]
```

**非敏感认证要求**

```json
[
  "not source-pinned"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "government curve dates and tenor yields including 2Y/5Y/10Y/30Y series consumed by script"
  ],
  "units": {
    "yield": "%",
    "term spread": "percentage points in source; downstream normalized as bp only if explicit"
  },
  "timezone": "observation date",
  "frequency": "daily or provider cadence",
  "history": "provider historical series"
}
```

**解析与转换**

Legacy fetch_bond computes 10Y minus 2Y term spread; this is sovereign curve slope, not corporate credit spread.

**主备/重试/缓存/缺失处理**

No substitute if AKShare call fails; source/field revision not tested.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_bond.py:24-48",
  "scripts/backtest/data_ingest/fetch_bond.py:104"
]
```

**实现状态**

RESEARCH_ONLY_LEGACY_GOVERNMENT_CURVE

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 81. backtest_akshare_etf_daily_history

**提供平台**

AKShare wrapper / Eastmoney ETF history

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<AKShare-managed endpoint for fund_etf_hist_em; raw HTTP endpoint is not pinned>

**请求方法/传输**

AKShare fund_etf_hist_em(symbol, period, start_date, end_date, adjust=qfq)

**请求参数**

```json
[
  "ETF symbol",
  "period",
  "date range",
  "adjustment"
]
```

**必要请求头**

```json
[
  "AKShare-managed"
]
```

**非敏感认证要求**

```json
[
  "not source-pinned"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "date/OHLC/volume/amount/adjusted prices"
  ],
  "units": {
    "price": "CNY/share",
    "volume/amount": "provider units"
  },
  "timezone": "daily market date",
  "frequency": "daily",
  "history": "symbol inception onward; 30Y ETF has short history since around 2023 per script note"
}
```

**解析与转换**

Legacy bond script downloads government-bond ETFs with qfq adjustment; ETF history is a price proxy, not a bond yield curve.

**主备/重试/缓存/缺失处理**

No substitute for missing pre-inception history; missing periods cannot be filled from a bond index without provenance change.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_bond.py:70-95"
]
```

**实现状态**

RESEARCH_ONLY_LEGACY_ETF_SERIES

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 82. backtest_akshare_sina_daily_futures

**提供平台**

AKShare wrapper / Sina commodity futures

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<AKShare-managed endpoint for futures_zh_daily_sina; raw HTTP endpoint is not pinned>

**请求方法/传输**

AKShare futures_zh_daily_sina(symbol=CU0|SC0|AU0)

**请求参数**

```json
[
  "continuous contract symbol"
]
```

**必要请求头**

```json
[
  "AKShare-managed"
]
```

**非敏感认证要求**

```json
[
  "not source-pinned"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "date/OHLC/volume/open interest/settlement when returned"
  ],
  "units": {
    "price": "contract quote units",
    "volume": "contracts"
  },
  "timezone": "trading date; night session boundary requires review",
  "frequency": "daily",
  "history": "continuous series; roll method not disclosed"
}
```

**解析与转换**

Legacy cross_asset_v2 computes returns and rolling statistics; record contract roll limitation.

**主备/重试/缓存/缺失处理**

Newer fetch_cross_asset_history_v2 uses futures_main_sina; series definitions differ and must not be merged as identical without validation.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_cross_asset_v2.py:63-137"
]
```

**实现状态**

RESEARCH_ONLY_LEGACY_CONTINUOUS_FUTURES

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 83. backtest_akshare_boc_fx

**提供平台**

AKShare wrapper / Bank of China FX reference rates

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<AKShare-managed endpoint for currency_boc_sina(symbol=美元); raw HTTP endpoint is not pinned>

**请求方法/传输**

AKShare currency_boc_sina(symbol=美元)

**请求参数**

```json
[
  "currency name"
]
```

**必要请求头**

```json
[
  "AKShare-managed"
]
```

**非敏感认证要求**

```json
[
  "not source-pinned"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "date",
    "central parity",
    "bank buy/sell rates"
  ],
  "units": {
    "FX": "CNY per USD"
  },
  "timezone": "provider rate date",
  "frequency": "daily/reference series as returned",
  "history": "cross_asset_v2 notes 2023+ coverage for supplementary data"
}
```

**解析与转换**

fetch_macro and cross_asset_v2 use BOC/Sina feed; failures in legacy fetch_macro return empty rather than performing its commented real-time fallback.

**主备/重试/缓存/缺失处理**

No robust fallback in the failed BOC branch; newer cross_asset_v2 uses it as supplementary source.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_macro.py:25-47",
  "scripts/backtest/data_ingest/fetch_cross_asset_v2.py:251-291"
]
```

**实现状态**

RESEARCH_ONLY_REFERENCE_FX

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 84. backtest_frankfurter_fx_reference

**提供平台**

Frankfurter FX reference (declared in research metadata/code comments)

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<Frankfurter raw endpoint was not found as a literal in the reviewed script/index; not reconstructed>

**请求方法/传输**

No concrete HTTP function call independently confirmed by this audit

**请求参数**

```json
[
  "FX pair and date range per research metadata; exact parameter names not pinned"
]
```

**必要请求头**

```json
[
  "not pinned"
]
```

**非敏感认证要求**

```json
[
  "not established"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "USD/CNY reference rate claimed by research metadata"
  ],
  "units": {
    "FX": "CNY per USD"
  },
  "timezone": "date-only if used",
  "frequency": "daily reference",
  "history": "extent not proven by executable path inspected"
}
```

**解析与转换**

Cross_asset_v2 labels Frankfurter as primary and BOC as supplemental, but this review did not find a direct callsite/URL template; do not count this as an acquired or certified source.

**主备/重试/缓存/缺失处理**

No request path was established; treat as unresolved/unimplemented until an executable caller is identified.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/fetch_cross_asset_v2.py:251-291"
]
```

**实现状态**

DECLARED_RESEARCH_SOURCE_CALL_PATH_NOT_ESTABLISHED

**源码/测试/实时验证状态**

```json
{
  "static": "METADATA_REFERENCE_ONLY",
  "test": [],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 85. backtest_akshare_index_intraday_candidate

**提供平台**

AKShare / Eastmoney index minute history candidate

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<AKShare-managed endpoint for index_zh_a_hist_min_em; raw HTTP endpoint not pinned>

**请求方法/传输**

AKShare index_zh_a_hist_min_em(...) candidate only

**请求参数**

```json
[
  "index",
  "minute period",
  "date range"
]
```

**必要请求头**

```json
[
  "AKShare-managed"
]
```

**非敏感认证要求**

```json
[
  "not source-pinned"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "index minute OHLCV bars if provider returns them"
  ],
  "units": {
    "price": "index points",
    "volume": "provider units"
  },
  "timezone": "not contract-verified",
  "frequency": "5-minute candidate",
  "history": "full-history acquisition not completed"
}
```

**解析与转换**

Registry marks Eastmoney attempt failed in the current research environment; no production feature is wired to it.

**主备/重试/缓存/缺失处理**

No acquired dataset; candidate remains unpromoted.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/source_registry_v2.json:76"
]
```

**实现状态**

NOT_ACQUIRED_CANDIDATE

**源码/测试/实时验证状态**

```json
{
  "static": "REGISTRY_CANDIDATE_ONLY",
  "test": [],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 86. backtest_baostock_index_intraday_candidate

**提供平台**

BaoStock index minute history candidate

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<BaoStock-managed endpoint for query_history_k_data_plus; raw HTTP endpoint not pinned>

**请求方法/传输**

BaoStock query_history_k_data_plus(...) candidate only

**请求参数**

```json
[
  "index code",
  "fields",
  "frequency",
  "start/end date"
]
```

**必要请求头**

```json
[
  "BaoStock-managed login/session contract"
]
```

**非敏感认证要求**

```json
[
  "library session/login behavior not reviewed here"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "index date/OHLCV bars if returned"
  ],
  "units": {
    "price": "index points",
    "volume": "provider units"
  },
  "timezone": "provider contract not established",
  "frequency": "minute candidate",
  "history": "registry states zero index minute rows in examined attempt"
}
```

**解析与转换**

Candidate failed to return index minute rows in source registry; no acquired time series.

**主备/重试/缓存/缺失处理**

No source promoted; missing remains explicit.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/source_registry_v2.json:43,76"
]
```

**实现状态**

NOT_ACQUIRED_CANDIDATE

**源码/测试/实时验证状态**

```json
{
  "static": "REGISTRY_CANDIDATE_ONLY",
  "test": [],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 87. backtest_mootdx_index_intraday_candidate

**提供平台**

mootdx index quote candidate

**来源/传输类型**

aggregator_library

**完整URL或库管理模板**

<mootdx-managed endpoint for StdQuotes.index; transport endpoint not pinned>

**请求方法/传输**

mootdx StdQuotes.index(...) candidate only

**请求参数**

```json
[
  "index market/code and period options"
]
```

**必要请求头**

```json
[
  "library-managed"
]
```

**非敏感认证要求**

```json
[
  "not source-pinned"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "index bars/quotes as returned"
  ],
  "units": {
    "price": "index points",
    "volume": "provider units"
  },
  "timezone": "not verified",
  "frequency": "minute candidate",
  "history": "intermittent/recent only per registry"
}
```

**解析与转换**

No full history acquired; candidate remains research-only.

**主备/重试/缓存/缺失处理**

No fallback dataset certified.

**源码路径与行号**

```json
[
  "scripts/backtest/data_ingest/source_registry_v2.json:76"
]
```

**实现状态**

NOT_ACQUIRED_CANDIDATE

**源码/测试/实时验证状态**

```json
{
  "static": "REGISTRY_CANDIDATE_ONLY",
  "test": [],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 88. archive_pbc_monthly_macro_report_index

**提供平台**

中国人民银行统计调查司

**来源/传输类型**

direct_html_publication_index_via_archive_transport

**完整URL或库管理模板**

https://www.pbc.gov.cn/diaochatongjisi/116219/116225/index.html

**请求方法/传输**

GET HTML via archive transport

**请求参数**

```json
[
  "public index page; follow the selected report article URL"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "No API key declared"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "latest M2/social-financing report link/title/body",
    "M2 balance/YoY",
    "social financing stock/increment"
  ],
  "units": {
    "balances": "source unit normalized by parser",
    "YoY": "%"
  },
  "timezone": "source publication time when present; date-only otherwise",
  "frequency": "monthly report discovery",
  "history": "latest matching report; no revisioned full series guaranteed"
}
```

**解析与转换**

Archive fetcher locates a matching official article and parses the report text; fetchedAt is retrieval time and is not substituted for a missing source publication time.

**主备/重试/缓存/缺失处理**

HTML/title change or parse miss leaves the macro item missing; archive transport fallback does not create a non-official substitute.

**源码路径与行号**

```json
[
  "src/services/archiveDataFetcher.js:13-14",
  "src/services/archiveDataFetcher.js:862-968",
  "src/services/archiveDataFetcher.js:1029-1071"
]
```

**实现状态**

CURRENT_ARCHIVE_PUBLIC_INDEX; LIVE_AND_LICENSE_UNVERIFIED

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/archiveDataFetcher.test.js",
    "src/test/marketSnapshotStatus.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 89. archive_pbc_lpr_report_index

**提供平台**

中国人民银行货币政策司

**来源/传输类型**

direct_html_publication_index_via_archive_transport

**完整URL或库管理模板**

https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125440/3876551/index.html

**请求方法/传输**

GET HTML via archive transport

**请求参数**

```json
[
  "public index page; follow the selected LPR article URL"
]
```

**必要请求头**

```json
[]
```

**非敏感认证要求**

```json
[
  "No API key declared"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "LPR article title/date/body",
    "1-year LPR",
    "5-year LPR"
  ],
  "units": {
    "LPR": "%"
  },
  "timezone": "page publication date/time when available",
  "frequency": "monthly or published update",
  "history": "latest selected article; no revisioned full series guaranteed"
}
```

**解析与转换**

Archive fetcher locates a matching official LPR article and extracts 1-year/5-year rates; publication precision is retained only when exposed by the page.

**主备/重试/缓存/缺失处理**

HTML/index changes or parser misses remain missing; retrieval time is not asserted as publication time.

**源码路径与行号**

```json
[
  "src/services/archiveDataFetcher.js:13-14",
  "src/services/archiveDataFetcher.js:862-968",
  "src/services/archiveDataFetcher.js:1029-1071"
]
```

**实现状态**

CURRENT_ARCHIVE_PUBLIC_INDEX; LIVE_AND_LICENSE_UNVERIFIED

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/archiveDataFetcher.test.js",
    "src/test/marketSnapshotStatus.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 90. llm_snapshot_eastmoney_cpi

**提供平台**

Eastmoney datacenter

**来源/传输类型**

direct_json_via_proxy_aggregators

**完整URL或库管理模板**

https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_CPI&columns=ALL&pageNumber=1&pageSize=1&sortColumns=REPORT_DATE&sortTypes=-1

**请求方法/传输**

GET JSON via LLM market-snapshot proxy helper

**请求参数**

```json
[
  "reportName=RPT_ECONOMY_CPI",
  "columns=ALL",
  "pageNumber=1",
  "pageSize=1",
  "sortColumns=REPORT_DATE",
  "sortTypes=-1"
]
```

**必要请求头**

```json
[
  "handler transport headers; no API key declared"
]
```

**非敏感认证要求**

```json
[
  "No API key declared in source"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "latest CPI observation month",
    "NATIONAL_SAME or parser candidate YoY field"
  ],
  "units": {
    "CPI YoY": "%"
  },
  "timezone": "date-only publication granularity; handler must not infer intraday publication clock",
  "frequency": "monthly",
  "history": "latest row only"
}
```

**解析与转换**

fetchMacroSnapshot retrieves the newest monthly row and records observation period/publication precision; quantitative-snapshot freshness logic can classify that row as stale. This is a distinct caller path from handleGetMacroData despite the shared upstream URL shape.

**主备/重试/缓存/缺失处理**

Proxy request failure or invalid fields stay missing/degraded; an old month is STALE and is not promoted as current.

**源码路径与行号**

```json
[
  "src/utils/ai/market-snapshot.js:16",
  "src/utils/ai/market-snapshot.js:1196-1333",
  "src/utils/ai/market-snapshot.js:1932-1965"
]
```

**实现状态**

CURRENT_LLM_QUANTITATIVE_SNAPSHOT_MACRO

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketSnapshotStatus.test.js",
    "src/test/marketSnapshotEvidence.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 91. llm_snapshot_eastmoney_pmi

**提供平台**

Eastmoney datacenter

**来源/传输类型**

direct_json_via_proxy_aggregators

**完整URL或库管理模板**

https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_PMI&columns=ALL&pageNumber=1&pageSize=1&sortColumns=REPORT_DATE&sortTypes=-1

**请求方法/传输**

GET JSON via LLM market-snapshot proxy helper

**请求参数**

```json
[
  "reportName=RPT_ECONOMY_PMI",
  "columns=ALL",
  "pageNumber=1",
  "pageSize=1",
  "sortColumns=REPORT_DATE",
  "sortTypes=-1"
]
```

**必要请求头**

```json
[
  "handler transport headers; no API key declared"
]
```

**非敏感认证要求**

```json
[
  "No API key declared in source"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "latest PMI observation month",
    "PMI field candidates"
  ],
  "units": {
    "PMI": "index points"
  },
  "timezone": "date-only publication granularity",
  "frequency": "monthly",
  "history": "latest row only"
}
```

**解析与转换**

fetchMacroSnapshot retrieves the newest monthly row and records observation period/publication precision; quantitative-snapshot freshness logic can classify that row as stale. This is a distinct caller path from handleGetMacroData despite the shared upstream URL shape.

**主备/重试/缓存/缺失处理**

Proxy request failure or invalid fields stay missing/degraded; an old month is STALE and is not promoted as current.

**源码路径与行号**

```json
[
  "src/utils/ai/market-snapshot.js:17",
  "src/utils/ai/market-snapshot.js:1196-1333",
  "src/utils/ai/market-snapshot.js:1932-1965"
]
```

**实现状态**

CURRENT_LLM_QUANTITATIVE_SNAPSHOT_MACRO

**源码/测试/实时验证状态**

```json
{
  "static": "VERIFIED_IN_SOURCE",
  "test": [
    "src/test/marketSnapshotStatus.test.js",
    "src/test/marketSnapshotEvidence.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 92. mycors_sector_capital_flow_route

**提供平台**

Project standalone CORS proxy route

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/sector-capital-flow

**请求方法/传输**

GET

**请求参数**

```json
[
  "sector filter",
  "page/pageSize",
  "requested fields"
]
```

**必要请求头**

```json
[
  "CORS response headers"
]
```

**非敏感认证要求**

```json
[
  "no route-level auth token declared in inspected source; standalone deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "sector identity",
    "capital-flow values",
    "change/percent fields"
  ],
  "units": {
    "flows": "upstream field units; route output normalization depends on parser"
  },
  "timezone": "upstream quote timestamp when present",
  "frequency": "on-demand ranking snapshot",
  "history": "no proven history retention"
}
```

**解析与转换**

GET route is declared at /api/sector-capital-flow and calls the separately recorded Eastmoney push2 sector-list endpoint; the route record describes internal dispatch, not a provider.

**主备/重试/缓存/缺失处理**

Upstream/parse failure returns an error or missing result; this route is not in the configured primary Worker entry file.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:185-192",
  "src/my-cors-proxy.js:231",
  "src/my-cors-proxy.js:1526-1575",
  "src/my-cors-proxy.js:1860-1861"
]
```

**实现状态**

STANDALONE_ROUTE_CODE_PRESENT_NOT_PRIMARY_WORKER_ENTRY; DEPLOYMENT_UNVERIFIED

**源码/测试/实时验证状态**

```json
{
  "static": "ROUTE_AND_UPSTREAM_CALL_VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js",
    "src/test/workerRouteTopology.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```

### 93. mycors_bond_yields_route

**提供平台**

Project standalone CORS proxy route

**来源/传输类型**

proxy

**完整URL或库管理模板**

https://<separate-proxy-deployment>/api/bond-yields

**请求方法/传输**

GET

**请求参数**

```json
[
  "curve family",
  "valuation date",
  "tenor range and query parameters assembled by route"
]
```

**必要请求头**

```json
[
  "CORS response headers"
]
```

**非敏感认证要求**

```json
[
  "no route-level auth token declared in inspected source; standalone deployment not confirmed"
]
```

**返回结构、字段、单位、时区、频率和历史范围**

```json
{
  "fields": [
    "curve date",
    "tenor",
    "yield values"
  ],
  "units": {
    "yield": "%"
  },
  "timezone": "date-based curve observations",
  "frequency": "daily where published",
  "history": "caller-supplied date range; standalone route response retention unverified"
}
```

**解析与转换**

GET route is declared at /api/bond-yields and uses the separately recorded ChinaBond yield-series request; this route is a separate implementation from the configured primary Worker credit-spread endpoint.

**主备/重试/缓存/缺失处理**

Empty or unparseable series stays missing/error; route is not mounted by the configured primary Worker build entry.

**源码路径与行号**

```json
[
  "src/my-cors-proxy.js:185-192",
  "src/my-cors-proxy.js:245",
  "src/my-cors-proxy.js:1681-1788"
]
```

**实现状态**

STANDALONE_ROUTE_CODE_PRESENT_NOT_PRIMARY_WORKER_ENTRY; DEPLOYMENT_UNVERIFIED

**源码/测试/实时验证状态**

```json
{
  "static": "ROUTE_AND_UPSTREAM_CALL_VERIFIED_IN_SOURCE",
  "test": [
    "src/test/myCorsProxy.test.js",
    "src/test/workerRouteTopology.test.js"
  ],
  "live": "NOT_PERFORMED_THIS_AUDIT"
}
```
