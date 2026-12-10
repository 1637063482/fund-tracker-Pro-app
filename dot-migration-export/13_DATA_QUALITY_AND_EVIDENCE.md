# 数据质量、时点和证据边界

## 1. 归档质量闸门

### 采集和人工保存

归档是显式手动流程：预览 `fetchArchiveSnapshot` 返回的各域结果后，用户调用保存 handler；行情轮询、净值更新或持仓状态不会自动形成 official archive。缺失的重试不会覆盖先前 READY 数据；用户可重试单一域而保留此前成功数据（[App.jsx](../src/App.jsx:720), [captureSession.js](../src/services/dataArchiveV2/captureSession.js:1)）。归档请求函数由 `archiveDataFetcher` 自己处理配置代理→直连→AllOrigins 顺序，失败保留 missing/degraded，而非静默补零（[archiveDataFetcher.js](../src/services/archiveDataFetcher.js:116), [archiveDataFetcher.js](../src/services/archiveDataFetcher.js:153)）。

Quality v2 按 domain 分别检查行情、分钟线、宽度、换手率、资金流、行业流和宏观字段（[quality.js](../src/services/dataArchiveV2/quality.js:1), [quality.js](../src/services/dataArchiveV2/quality.js:44), [quality.js](../src/services/dataArchiveV2/quality.js:77), [quality.js](../src/services/dataArchiveV2/quality.js:126)）。分钟线要求完整 240 个盘中点（上午 120、下午 120）、覆盖两个时段及最后 5 分钟、点顺序无错，并要求收盘价与报价偏差不超过 0.3%（[validators.js](../src/services/dataArchiveV2/validators.js:16)）。宽度需要有效整数计数、合理总量和涨跌停数；同花顺缺失的标的范围/备用数据会降级（同文件 71–88 行）。行业列表需满足预期页数；换手率 5 日/20 日基准不足时不升为 READY（同文件 90–116 行）。宏观域检查字段值、period、publishedAt/effectiveAvailableAt 与采集时点关系（同文件 118–132 行）。

### as-of 选择和写入原子性

归档历史读取限定为认证用户与 app scope，按版本文档选取当时已发布、complete、post-close 且在 `asOf` 前可用的记录；voided、superseded、degraded、legacy、未来版本均被排除（[dataArchive.js](../src/services/dataArchive.js:575), [dataArchive.js](../src/services/dataArchive.js:619), [dataArchive.js](../src/services/dataArchive.js:664)）。写入采用 manifest + staging/chunks；冲突或不满足 official gate 时不写入/不升活动版本，完成后检查哈希与记录数再切换活动版本，失败保留 `SAVE_FAILED` 证据；旧版本不物理删除，可被 supersede 或 void 并保留原因（[repository.js](../src/services/dataArchiveV2/repository.js:15), [repository.js](../src/services/dataArchiveV2/repository.js:33), [repository.js](../src/services/dataArchiveV2/repository.js:150)）。

项目中的 completeness policy 会区分交易日范围、non-trading day、official/degraded/missing，而不是用空表当作零行情（[completeness.js](../src/services/dataArchiveV2/completeness.js:1)）。CERTIFIED 逻辑是纯 helper：关键源需 10 个合格日及一次失败演练，非关键源需 5 日及失败演练；认证后 2 次异常暂停，版本变更重置。但静态引用检索只看到定义与单测，没有当前运行时采集/持久化推进调用。因此这些是规则实现，不是已完成生产认证（[certification.js](../src/services/dataArchiveV2/certification.js:2)）。Promotion contract 只产出 `LLM_ACQUISITION_PROMOTION_CANDIDATE`，状态 `NOT_IMPLEMENTED`，不会自行改动 LLM 代码（[promotionContract.js](../src/services/dataArchiveV2/promotionContract.js:2)）。

## 2. 归档与 LLM 分离原则及实际接缝

ADR 0001 定义可版本化、可哈希、失败可见的官方归档；ADR 0002 规定归档与 LLM 获取隔离，批准/认证只产生候选合同，不能改 LLM 源码或自动注入归档数据（[0001-versioned-official-archive.md](../docs/adr/0001-versioned-official-archive.md:1), [0002-separate-archive-and-llm-acquisition.md](../docs/adr/0002-separate-archive-and-llm-acquisition.md:1)）。主要行情、宽度、主力流、宏观和行业流的 LLM 路径确实独立请求上游，归档预览和保存也不调用 LLM。

但“完全无交叉”不符合实际代码：`fetchQuantitativeSnapshot` 在有 Firestore scope 时会从归档历史读 TURNOVER 域，计算 5/20 日趋势特征，再与当天 LLM 现行情合并进入定量 snapshot；若无可用归档历史则走独立 Eastmoney K 线 fallback（[market-snapshot.js](../src/utils/ai/market-snapshot.js:904), [market-snapshot.js](../src/utils/ai/market-snapshot.js:932), [market-snapshot.js](../src/utils/ai/market-snapshot.js:1977), [market-snapshot.js](../src/utils/ai/market-snapshot.js:1998)）。此 reader 只读、限 TURNOVER、要求 Archive V2 `OFFICIAL_READY`、post-close、complete、published/effective time 不晚于 as-of，并排除 legacy/degraded/voided/superseded 记录（同文件 238–270 行）。这是严格受限的数据桥，不是让归档采集结果作为泛化实时行情；但它仍处在定量 snapshot 内，和 ADR 0002 的“独立系统”文字边界存在实质偏差，应视作已实现的限定例外或待 ADR 明确的接缝。

另有独立 `get_archive_market_history` 工具需要认证用户上下文，调用 `readArchiveMarketHistory` 并返回 eligible records/excluded summary/as-of/method/input refs；没有认证上下文会立即 MISSING，不读取路径（[handlers.js](../src/utils/ai/tools/handlers.js:3102), [handlers.js](../src/utils/ai/tools/handlers.js:3122), [handlers.js](../src/utils/ai/tools/handlers.js:3151)）。这是明确的只读历史工具，但还要和 TURNOVER 定量自动桥一起看，不能只引用工具隔离而忽略 snapshot 中的归档读取。

## 3. 关键字段的时点、单位和语义问题

| 数据族 | 已实现的保护 | 剩余不确定性 |
|---|---|---|
| 基金净值 | 正有限值校验；source date 与 value 分开；历史净值回退 | 日期被赋值为 15:00 上海时间的 convention，不等于真实 observation timestamp；来源的单位值依 provider 契约 |
| Tencent / Sina 行情 | 严格字段解析；quote timestamp 检查；缺失资产保留 MISSING | 字段位置和供应商语义依赖；endpoint 当前字段/可达性未实测 |
| Eastmoney main flow（当前 LLM 合同） | 代码声明 `rawAmountUnit=CNY`、`derived=CNY_YI`、`identityConfirmed=true`；f86 优先、f124 备用；合法交易观察 + 六个字段齐全可 READY；时间戳有效的 all-zero 才可解释为 flat | 当前代码声明尚无本轮上游在线真实性认证；许可待审是另一维度；score/action 恒关闭。归档旧 helper 的 `EASTMONEY_RAW_UNVERIFIED` 仅适用于 legacy path |
| 北向成交额与笔数 | SH/SZ 日期一致性、字段必需、拒绝未来/重复/非有限值 | 没有 observation clock、买/卖净额或授权确认；当前只能 activity background |
| CPI/PMI | 月度 observation period、发布日期粒度、freshness 检查 | 日期粒度不表示日内发布时间；最新一行从 Eastmoney 获取，未做修订历史快照 |
| 央行报告 | 官方页面匹配并保留发布时间可能值 | HTML/标题正则易受页面改版影响；抓取完成时间不等于发布时间 |
| 中国债券信用利差 | 同期限同曲线、有效日期、前值、异常值限制；Worker freshness | 页面日程不是实测发布时刻；许可审核待处理、Worker 部署未验收 |
| 行业资金流 | 分页/总数/时间戳一致性；来源字段可追溯 | 原始单位/供应商算法仍依赖 Eastmoney 字段合同；接口缺页会降级 |
| 搜索新闻 | source tier、URL、日期、expiry、domain cluster | 摘要不等于原文或报价；缺 URL/date 时无法提升证据资格 |

## 4. 静态发现的矛盾与缺口

1. **北向语义与合同版本残留**：当前 `main-fund-flow.js` 合同定义 `CNY` 原值、`CNY_YI` 展示派生、`identityConfirmed=true`，并有合法交易观察+全字段时 READY 的分支；score/action 恒关闭、license PENDING 单列。`docs/ai/NORTHBOUND_FIELD_CONTRACT.md` 的早期运行状态段仍描述 `DEGRADED_CONTEXT_ONLY` 和 amount unit 未确认，和当前函数合同状态表达不一致，应标记为旧快照。该文档还指出 `archiveDataFetcher.js` 有 legacy 转换把字段除以 `1e8` 并贴旧北向别名；当前手动 capture 调用关系不能仅从旧 helper 推断。对应证据：`main-fund-flow.js:13-21,140-161,214-255`、`NORTHBOUND_FIELD_CONTRACT.md:5-12,19-29,53-69`、`archiveDataFetcher.js:551-571,614-780`、`App.jsx:726-766`。
2. **北向历史覆盖声明冲突**：`fetch_northbound.py` 注释说免费接口停在 2024-08-16；`fetch_northbound_enhanced.py` 注释宣称另有 2706 条至 2026-07-10。两者使用同一 AKShare `stock_hsgt_hist_em` 体系，增强脚本覆盖主张还依赖本机历史日线/节假日名单。本次没有读取输出 JSONL，也未执行网络采集，不能解决覆盖争议（`fetch_northbound.py:5-10`；`fetch_northbound_enhanced.py:85-102`）。
3. **历史日线缺口处理风险**：`fetch_northbound.py` 将 SH/SZ 数据 outer merge 后 `fillna(0)` 形成合计值；若缺行是暂停/接口缺数而非实际零流，聚合可能混淆 missing 与 flat，需结合 gap note 验证（同文件 31–87 行）。
4. **微观结构字段名与算法不符**：`fetch_microstructure.py` 的 `fetch_index_futures_basis` 只抓 IF/IH/IC/IM 连续期货 close，没有并行现货指数数据，也没有计算 basis；SHIBOR overnight 也明确不是 GC001/GC007。不可把函数名、registry 标签当成已完成基差（`fetch_microstructure.py:36-66,68-115`）。
5. **旧跨资产脚本的派生声明不一致**：较早 `fetch_cross_asset_v2.py` 使用位置列映射 ChinaBond dataframe，写出原始收益率，但 metadata/注释提及的信用利差代理没有在该路径实际计算；`fetch_credit_spread_v2.py` 是较新的显式日期/期限匹配实现（`fetch_cross_asset_v2.py:139-178,237-242`; `fetch_credit_spread_v2.py:31-85`）。
6. **宽度替代源口径不一致**：同花顺与 Eastmoney 行情接口覆盖的标的范围/发布时间/字段并不相同，fallback 被标记 degraded；即使字段个数看似齐全，也不能横向当同一条连续无断点序列（`archiveDataFetcher.js:405-571`）。
7. **宏观 freshness 测试与当前时钟失配**：2026-12-10 执行 `marketSnapshotStatus.test.js`，唯一期望失败是 CPI/PMI 老 fixture 仍断言 READY，实际为 STALE。是旧预期/夹具问题候选，不证明生产采集错误；本次未修改测试或实现。
8. **认证不是运行态**：Archive V2 certification 和 promotion helpers 有静态逻辑与单测，未找到在线采集向其提交观察并持久化证书的调用。`CERTIFIED` 和 `LLM_ACQUISITION_PROMOTION_CANDIDATE` 不能当成现行生产来源都已认证。
9. **接口和授权状态未实时核验**：本轮未访问任何上游/API/Worker/数据库；README、registry 或 2026-08 文档中的历史验证只说明当时的记录，不确认当前服务、条款、可复用权利或生产网络路径。
10. **主力流的当前单位合同与归档旧标签是不同路径**：当前 `main-fund-flow.js` 明确声明 `rawAmountUnit=CNY`、`derivedAmountUnit=CNY_YI`、`identityConfirmed=true`，完整合法交易观察可进入 READY；`licenseReview=PENDING` 独立于数据状态，而 `scoreUsable/actionUsable` 永远关闭。`archiveDataFetcher.js` 的 `EASTMONEY_RAW_UNVERIFIED` 是旧归档 helper 局部标签，不能据此称当前 LLM contract 没有显式单位；相反，代码声明也不构成本轮外部字段含义/单位真值的在线认证（`main-fund-flow.js:13-21,140-161,214-255`; `archiveDataFetcher.js:614-780`）。
11. **注册表数量不等于已认证源数**：`03_DATA_SOURCE_REGISTRY.json` 共 93 条分开的接口/路由/函数记录，其中 53 条有明确公共 HTTPS 模板且源码调用已定位，对应 34 个去重 host/path；另有 16 条 AKShare/BaoStock/mootdx 函数级接口、17 条 standalone my-cors route 与 4 条 primary Worker route。研究候选、内部路径、函数库接口与公共上游端点的类别不同，均没有被算成实时可用或授权已通过。
12. **Worker 与独立代理的部署边界**：`wrangler-worker.toml.template:3` 和 `vite.worker.config.js:7` 均指向 `src/worker.js`；其中源代码包含 `/api/sync` POST、`/api/bond-credit-spreads` GET、`/api/market-microstructure` GET 和 `/api/test_cron` GET。前三条的路由代码检查 Authorization/配置 secret；`test_cron` 在检查的 handler block 中未见路由级认证。`src/my-cors-proxy.js` 则是另一个 handler，声明 17 个 API route paths，只有 `/api/market-microstructure` 在主 Worker 里有独立实现。源码入口不证明云端部署、外部绑定或可达性（`worker.js:143-299`; `my-cors-proxy.js:185-499`; `vite.worker.config.js:7`; `wrangler-worker.toml.template:3`）。
13. **索引复核仍有边界**：URL 候选索引合计 2,133 条，其中 236 条来自测试、40 条来自文档，财务范围词法候选为 172 条、涉及 25 个文件；source-scan 索引 462 个文件。候选字符串、代理 allowlist、测试 fixture、source registry 元数据及输出清单不自动升级为可执行端点。`FundMNRateDetail` 与 pageSize=100 基金 NAV 都没有源码匹配；Frankfurter 只找到研究声明、无确认的请求调用；`fetch_macro.py` 文档提到的 `fx_spot_quote`/`index_series_cri` 也未在实际调用中确认。
14. **剩余未分类候选与审批边界**：URL 索引还列出 `OvernightUSMarkets.jsx`、`FundProfileModal.jsx`、`ProxySettingsModal.jsx`、`constants.js` 等 URL 候选，本 follow-up 未将其提升为当前模块的确认来源；宽泛提取配置相关 UI 中的 host 被 auto-review 拒绝，因为可能暴露用户私有代理 host。对 `scripts/backtest/news_research` 的广泛 HTTP 搜索同样被拒绝，因为可能打印私有 endpoint/凭据；本次保留其事件点时契约审计，但不宣称已逐个确认其 acquisition endpoint。具体阻断原因与未返回源内容记录在 receipt/coverage 文件中。

## 5. 回测源与防前视边界

`source_registry_v2.json` 将数据导入标记为 research-only，生产 V1 未改。TDX `.day` parser 不统计停牌日或限涨跌板；仅统计实际交易记录，退市股依文件覆盖纳入。除权日 `previousClose` 并非官方复权价格；来源 archive 不在本轮读取/哈希验证（[parse_tdx_full_a_v2.py](../scripts/backtest/data_ingest/parse_tdx_full_a_v2.py:49), [parse_tdx_full_a_v2.py](../scripts/backtest/data_ingest/parse_tdx_full_a_v2.py:92), [parse_tdx_full_a_v2.py](../scripts/backtest/data_ingest/parse_tdx_full_a_v2.py:305)）。

历史信用利差脚本保留 raw/checksum 并作 T+1 保守可用时点；连续期货有换月/夜盘边界，provider 的 roll method 不透明；估值脚本把两个指数替换为不同指数，不是等价历史；宽度/5 分钟指数历史存在明显缺口。上述研究数据不能仅因 `network_verified` 或 registry 描述就作为可交易无前视特征。`scripts/backtest/data_ingest/README.md` 要求联网运行统一入口，本轮未运行 collector，故没有下载、校验或审阅历史归档内容。

## 6. 验证范围

定向 Vitest：13 个文件、124 passed、1 skipped、1 failed。唯一失败为 CPI/PMI fixture 在当日时钟下变 stale，见 `marketSnapshotStatus.test.js:654` 的断言及工具输出；其余 12 个文件通过。Python `unittest`：5 个测试模块、18 个测试全部通过。定向 follow-up 没有重跑这些已完成的测试，也没有修改原测试或业务实现；仅对导出的 JSON/schema/条目结构做完整性验证。精确命令、失败摘要及每个测试的含义收录于 [data_receipt.json](./audit/data_receipt.json)。这些测试均以 fixtures 或 mocked fetch 验证 parser/合同，并非端点可用性证明。
