# DEC-02 Northbound Field Contract

Decision status: PENDING_OWNER_DECISION

External evidence status: EXTERNAL_EVIDENCE_PENDING

Runtime state: MISSING_UNVERIFIED_FIELD_SEMANTICS

Research date: 2026-08-20

## 2026-08-20 verified public daily-turnover candidate

The original `f136`-`f140` decision remains unchanged: no public source verified here provides a licensed, timestamped Northbound buy/sell/net-flow contract. A separate activity-only product is now technically reproducible from official exchange endpoints and must not be mapped to those fields.

### SSE (Shanghai Northbound daily report)

- Official page: <https://www.sse.com.cn/services/hkexsc/hgtscsj/hgtcjgk/>
- Official page script: <https://www.sse.com.cn/xhtml/home/2021public/querySearch/search_southboundStock_2021.js>
- Request: the official page script uses JSONP `POST` to `https://query.sse.com.cn/ggt/getQuatationInfo.do?jsonCallBack=?` with form body `tradeDate=YYYYMMDD` (compact `YYYYMMDD`, for example `tradeDate=20260819`). The direct check also accepted `GET` with `&tradeDate=20260819`; the app uses that GET form only as the existing proxy fallback because the generic proxy helper is GET-only.
- Live direct verification from this workspace at `2026-08-21 00:25:34 +08:00` (Node fetch, not a third-party proxy) used the page `Referer`, `Origin=https://www.sse.com.cn`, a browser `User-Agent`, `X-Requested-With=XMLHttpRequest`, and `Content-Type=application/x-www-form-urlencoded`; the page returned HTTP 200 and issued no cookie. Both POST and GET returned HTTP 200 with `quatationInfo=success` for `20260819` (`TRADE_DATE=2026-08-19`, `TOTAL_AMOUNT=683.68` CNY 亿元, `TOTAL_VOLUME=135.78` 万笔) and `20260820` (`TRADE_DATE=2026-08-20`, `TOTAL_AMOUNT=725.52` CNY 亿元, `TOTAL_VOLUME=142.11` 万笔). For the current date `20260821`, both methods returned `result:[null]`, so no completed daily record is emitted. The payload also contains BUY/SELL fields, but this product intentionally discards them and emits activity only.
- This live check did not reproduce the `ExceptionInterceptor/系统繁忙` response reported from another environment; that remains an environment-dependent reachability risk, not evidence of production availability. Historical values in tests are fixtures mirroring the verified response, not an assertion that the test performs a live request.
- The source has no licensed Northbound net-flow contract. The endpoint returned HTTP 200 but no `Access-Control-Allow-Origin` header in the direct check; the app must use the configured project proxy/Worker or the existing proxy rotation. Runtime proxy/Worker reachability remains pending and failures stay `MISSING`/degraded.

### SZSE (Shenzhen Northbound daily report)

- Official page: <https://www.szse.cn/szhk/szhktradeinfo/szdaily/>
- Request: `GET` to `https://www.szse.cn/api/report/ShowReport/data` with `SHOWTYPE=JSON`, `CATALOGID=SGT_SGTJYRB`, `TABKEY=tab1`, and `txtDate=YYYY-MM-DD`.
- Verified responses: `2026-08-19` returned `当日交易总额（亿元人民币）=1,733.02`, `当日交易总笔数（万笔）=785.61`, and ETF total `26.99`; `2026-08-20` was also returned by the public endpoint. The response is JSON and returned `Access-Control-Allow-Origin: *` in the direct check, but the app still routes through its proxy fallback for a uniform runtime contract.
- The Northbound report exposes total turnover/trade count and ETF total, not Northbound buy/sell amounts. Therefore it cannot produce a net-flow direction or permission signal.

### Separate structured evidence contract

`NORTHBOUND_DAILY_TURNOVER` is an independent structured evidence envelope:

| Field | Contract |
|---|---|
| `sourceUrl` / `sourceUrls` | The official SSE/SZSE endpoint templates above; proxy URL is not the source identity |
| `data.observationDate` | Exchange trading date returned by the source; SH and SZ records must agree |
| `data.markets` | `SH`/`SZ` records containing `turnoverYi` and `tradeCountWan` only |
| `observedAt` | `null`; the public pages do not prove a publication/observation clock time |
| `effectiveAvailableAt` | Application fetch completion time, only an availability lower bound |
| `fetchedAt` / `staleAfter` | Proxy fetch time and a bounded 36-hour freshness window |
| `unit` / `grain` | `CNY_YI_AND_WAN_TRADES` / `northbound_daily_turnover` |
| `status` | At most `DEGRADED` while `observedAt` is unproven; `MISSING` for empty, malformed, future, mismatched, or proxy-failed data |
| `licenseReview` / usage | `PENDING` / activity background only; never a trading permission |

The parser rejects invalid JSON/JSONP, invalid or future dates, non-finite/negative numbers, duplicate required labels, and partial required-field payloads. Missing SH or SZ data remains degraded/missing; no numeric placeholder is emitted. This candidate does not relax the `f136`-`f140` `MISSING_UNVERIFIED_FIELD_SEMANTICS` gate, and production provider/browser/Worker acceptance and license review remain pending.

结论：本次核查没有找到同时满足“公开稳定机器端点、可通过项目代理/Worker 访问、字段与时间语义完整、允许本产品衍生使用”的免费北向净流入替代。因此不解除 `f136`–`f140` 的禁用；仅接入独立的 `NORTHBOUND_DAILY_TURNOVER` 活动度背景，运行时不将其映射为净流入、不用于方向判断或交易许可。

## 官方证据

### 1. 沪深港交易信息披露规则

- [HKEX、SSE、SZSE 联合公告](https://www.hkex.com.hk/News/Market-Communications/2024/2404122news?sc_lang=en) 明确：北向实时买入、卖出和总成交额不再提供；盘后保留每日/月度总成交额、成交笔数、ETF 成交额和前十大活跃证券等统计。
- [SZSE 官方答记者问](https://www.szse.cn/aboutus/trends/news/t20240412_606836.html) 对北向盘后字段作同样区分：每日收市后披露成交总额/总笔数、ETF 成交总额和前十大活跃证券成交总额；买入/卖出成交金额及笔数属于港股通披露，不是北向字段。
- [SSE 沪港通市场数据页面](https://www.sse.com.cn/services/hkexsc/) 与[沪股通活跃证券页面](https://www.sse.com.cn/services/hkexsc/ggtscsj/ggtcjhyzq/) 是官方展示页面，但页面动态渲染，未提供可据以承诺的稳定公开 API、字段字典或衍生使用授权。活跃证券表的成交金额单位为人民币亿元，不能反推出全市场净流入。

### 2. Daily Quota Balance 不是净流入

- [HKEX Stock Connect Explained](https://www.hkex.com.hk/Mutual-Market/Connect-Hub/Stock-Connect?sc_lang=en) 定义北向额度余额：`Daily Quota Balance = Daily Quota - Buy Orders + Sell Trades + Adjustments`；HKEX 网站约每分钟更新，Stock Connect Market Feed 约每 5 秒播发。该量是含买单、卖单和调整项的额度剩余，不是买入成交额减卖出成交额。
- [HKEX OMD-C 接口规格](https://www.hkex.com.hk/-/media/HKEX-Market/Services/Market-Data-Services/Infrastructure/HKEX-Orion-Market-Data-Platform-Securities-Market-OMD-C/HKEX_OMDC_Binary_Interface_Specifications_v1%2C-d-%2C45.pdf) 给出可机读 DQB 合同：`StockConnectMarket=SH|SZ`、`TradingDirection=NB`、`DailyQuotaBalance` 单位 RMB、`DailyQuotaBalanceTime` 为 Unix UTC 纳秒时间戳且当前精度到秒；当余额不少于每日额度 30% 时字段为 NULL，低于 30% 才给具体余额，用尽为 0。
- 因此即使取得 DQB，也只能设计为独立的 `NORTHBOUND_QUOTA_BALANCE`（额度余额/可用性）产品；不能命名为净流入，也不能把 DQB 代入 `f136`–`f140`。

### 3. 买卖成交统计的可用路径与许可

- [HKEX 上海日统计产品](https://www.hkex.com.hk/eng/ods/historicalDataProfile.aspx?ProductID=c74pPhRLYl04Sbo2NO0lp0lKS%2BmpPbpQB%2BZh6GtVl0I%3D&SchemeID=SfuO1%2FAc2Za7Gwz7%2Fyyx6zvnn4uzzHGD%2B7D9oKwQ7Vo%3D) 和[深圳日统计产品](https://www.hkex.com.hk/eng/ods/historicalDataProfile.aspx?ProductID=n7mtfZPeGs3APNgyB6qHtyZoweuGIZeoMz5%2FBVi83yA%3D&SchemeID=uY%2BSAYiPrkyUq6O4t6yUCqyxNQy%2BXQtaBNkpQigdVHk%3D) 都描述为交易日收市后的 Northbound/Southbound 买卖成交统计及前十大证券；文件通常约 18:00 提供，按日发布、在线下载，页面列示每个产品 HK$800/月，并要求转至 [HKEX Data Marketplace](https://data.hkex.com.hk/catalog?category=0001) 订阅。
- [HKEX Stock Connect Market Data 表单/协议说明](https://www.hkex.com.hk/Services/Rules-and-Forms-and-Fees/Fees/Securities-%28Stock-Connect%29/Market-Data?sc_lang=en) 显示 OMD-CC 访问面向 CCEP/ASP，需签署相应 Terms and Conditions/Agreement；不能把公开网页可见性当作本项目已有免费衍生使用许可。
- 该付费日文件是目前最接近 `NORTHBOUND_BUY_SELL_TURNOVER` 的官方候选，但公开产品页尚未提供本项目可验证的下载端点、完整文件字段样本、授权范围或净额衍生条款。取得授权和样本前，不能 READY，也不能用代理绕过订阅。

## 当前字段决定

| 候选产品 | 可证实字段/单位/时点 | 可否替换 `f136`–`f140` | 当前状态 |
|---|---|---|---|
| `NORTHBOUND_QUOTA_BALANCE` | SH/SZ、NB、余额 RMB；DQB timestamp 为 UTC Unix 时间；≥30% 时可能仅 NULL/Available | 不可；额度余额不是净流入 | `EXTERNAL_EVIDENCE_PENDING` |
| `NORTHBOUND_BUY_SELL_TURNOVER` | HKEX 订阅日文件声称有收市后买/卖统计，但具体字段、样本和授权仍待取得 | 暂不可；只有买卖成交合同明确后才能派生 `netBuyRmb = buy - sell` | `PENDING_OWNER_DECISION` |
| Eastmoney `f136`–`f140` | 只有第三方字段名和数值，没有已批准官方字典/单位/时点对应关系 | 不可映射 | `MISSING_UNVERIFIED_FIELD_SEMANTICS` |

若未来取得授权并确认字段，最小 EvidenceEnvelope 必须至少包含：`sourceUrl`、明确 `market=SH|SZ`、`tradingDate/observationDate`、`observedAt`、`effectiveAvailableAt`、`staleAfter`、单位、字段字典版本、`licenseReview` 和原始/派生关系。`fetchedAt` 只能表示抓取时间，不能冒充观察时间；DQB 缺具体数值、只返回 Available/null，或许可/字段合同缺失时最多 `DEGRADED`/`MISSING`。

解除阻塞所需证据：

- owner 决定采用独立 DQB 背景，还是申请 HKEX SH/SZ 日统计产品；
- HKEX Data Marketplace/OMD-CC 授权、Terms and Conditions、允许的内部/衍生使用范围和费用凭证；
- SH/SZ 各至少 5 个交易日的原始样本，包含字段名、单位、交易日、发布时间/收市语义和缺失/停更样本；
- 若要派生净流入，必须同时取得官方买入成交额、卖出成交额及其同一观察时点，不能用额度余额替代；
- 负值、缺失值、`Available/null`、停更、节假日和代理失败的状态规则。
