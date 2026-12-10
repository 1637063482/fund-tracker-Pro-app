# DEC-02 Northbound Field Contract

Decision status: DECIDED — retire Northbound data from the product and adopt the Shanghai Composite `f135`–`f140` feed only as `MAIN_FUND_FLOW`; Part 2 implementation is complete, with external acceptance still pending

External evidence status: `MAIN_FUND_FLOW` labels VERIFIED; Northbound mapping CONTRADICTED

Runtime state (current code): `MAIN_FUND_FLOW=DEGRADED_CONTEXT_ONLY` with six raw amounts (`f135`–`f140`) and signed directions available for context only; no `northbound` or `northboundDailyTurnover` dataset is constructed by the current LLM snapshot/overnight path. Legacy Northbound records remain isolated and certified as `LEGACY_SEMANTICALLY_INVALID`.

Retired legacy Northbound slot is `MISSING` with `NORTHBOUND_SEMANTIC_MISMATCH` only as an archive/test compatibility label; it is not a current runtime dataset and must not be populated from the new main-flow values.

Desired contract state: separate `MAIN_FUND_FLOW` raw-amount-plus-direction contract with `amountUnit=EASTMONEY_RAW_UNVERIFIED`; score/action/permission use remains disabled pending observedAt, unit, method, revision and licence gates

Research date: 2026-08-20

## 2026-08-24 current-code and first-party verification

Verification windows: 2026-08-24 13:29–13:30 and 14:11 +08:00. Direct upstream requests were made from this workspace. This is a source/code audit only; no browser, project proxy/Worker, Firebase, or production acceptance is claimed. The verification window predates the Part 2 implementation recorded below.

### 1. What the project actually requests and does with `f136`–`f140`

| Runtime path | Actual request and parser | Current behavior | Boundary |
|---|---|---|---|
| LLM quantitative radar | `src/utils/ai/market-snapshot.js`: the same `push2delay` endpoint is fetched through `fetchJsonWithProxyFallback` (`src/utils/ai/proxy.js:17-26,77-103`) and parsed by `src/utils/ai/main-fund-flow.js` | The runtime exposes `mainFundFlow` as `MAIN_FUND_FLOW` with `DEGRADED_CONTEXT_ONLY`, direct `f135`–`f140` raw mappings, signed directions from `f137`/`f140`, and `amountUnit=EASTMONEY_RAW_UNVERIFIED`. All six values are injected for bounded context when finite; score/action/permission use remains disabled. No Northbound dataset is constructed in the current snapshot or overnight path. | `src/utils/ai/orchestrator.js` filters radar readiness to `market*` evidence, so main-flow context cannot upgrade the market gate. |
| Manual archive capture | `src/services/archiveDataFetcher.js:10,551-571` requests the same URL. Its local candidate order is custom proxy, direct upstream, then AllOrigins (`archiveDataFetcher.js:92-177`). | It checks only finiteness and marks the dataset `READY`; it divides by `1e8` and application-labels `f136` as `totalCumulativeYi`, `f137`/`f140` as `shNetFlowYi`/`szNetFlowYi`, and `f138`/`f139` as cumulative values. | `src/App.jsx:743-752` invokes this only for manual archive capture. `src/services/archiveDataFetcher.js:1` states the archive fetcher does not participate in LLM injection, but the archive UI and quality layer still expose the labels: `src/services/dataArchiveV2/quality.js:77-78`, `src/components/DataArchive/ArchiveTrendModal.jsx:384`. |
| Retained legacy/test isolation | `src/utils/ai/northbound-evidence.js:6-7,73-105,184-243` still parses official SSE/SZSE daily reports when directly exercised by its focused tests. | It is not imported by the current overnight orchestrator and does not populate a current snapshot dataset. It remains available only to preserve historical parser coverage and semantic isolation. | Direct parser output retains `NORTHBOUND_DAILY_TURNOVER` with `observedAt=null`; this is not a current LLM evidence path. |

The former archive mapping was an application assertion, not an Eastmoney field contract. The live payload below also does not contain a trading date, market identifier, unit, sign definition, publication time, or license metadata. `fetchedAt` therefore cannot be used as `observedAt` or `effectiveAvailableAt` for a Northbound flow observation.

Existing tests and decision documents align with the LLM fail-closed path but do not prove live source semantics: `src/test/pendingEvidenceDecisions.test.js:13-24` requires `MISSING`, empty values, and `FIELD_SEMANTICS_UNVERIFIED`; `src/test/marketSnapshotEvidence.test.js:18-41,71-95` keeps the flow envelope `MISSING`; `src/test/northboundDailyTurnover.test.js` covers fixture parsing and proxy rotation for the separate official activity dataset; and `docs/ai/LLM_DATA_REMEDIATION_MATRIX.md:16,39` plus `docs/ai/LLM_RUNTIME_ACCEPTANCE.md:91` retain DEC-02 as externally pending. None of these automated tests is a live proof of the official WAP asset, the Northbound semantic mismatch, or the manual archive adapter's `READY` mapping; the first-party WAP mapping is documented separately below.

### 2. Reproducible first-party Eastmoney response

Request (direct upstream, no project proxy):

`https://push2delay.eastmoney.com/api/qt/stock/get?secid=1.000001&fields=f136,f137,f138,f139,f140`

The response returned HTTP/application success (`rc=0`) and finite values during the verification window:

```json
{"rc":0,"rt":4,"svr":177622161,"lt":1,"full":1,"dlmkts":"8,10,128","dsc":"0","data":{"f136":285795979264.0,"f137":-29403418624.0,"f138":87894978560.0,"f139":102703108096.0,"f140":-14808129536.0}}
```

If the archive adapter's unverified conversion is applied, the values become approximately `f136=2857.9598`, `f137=-294.0342`, `f138=878.9498`, `f139=1027.0311`, and `f140=-148.0813` CNY `yi` by application convention. That conversion is not evidence of the source unit. The apparent aggregates also do not self-validate (`f136` is not `f138+f139`; `f137+f140` is a different quantity), so the payload cannot be used to confirm the adapter's names by arithmetic.

Eastmoney's first-party [沪深港通资金流向 page](https://data.eastmoney.com/hsgt/hsgtV2.html) describes Northbound as the sum of Shanghai Connect and Shenzhen Connect and distinguishes “当日成交净买额”, “买入成交额”, “卖出成交额”, “历史累计净买额”, “当日余额”, and “当日资金流入”. It explicitly defines the latter as `当日限额 - 当日余额` and says it includes executed net buys plus unexecuted buy orders. The page is a conceptual/UI description, not a dictionary mapping `f136`–`f140` to those names. Its first-party [page script](https://data.eastmoney.com/newstatic/js/hsgt/defaultV2.js) uses semantic report fields such as `NF_DEAL_AMT`, `SSC_DEAL_AMT`, `ST_DEAL_AMT`, and `NF_QUOTA_BALANCE` through `RPT_MUTUAL_DEALAMT`; it does not document `f136`–`f140`.

For reproducibility, the same first-party report endpoint used by that page returned, for 2026-08-21, `NF_DEAL_AMT=268087.54`, `SSC_DEAL_AMT=125846.52`, `ST_DEAL_AMT=142241.02`, and `NF_QUOTA_BALANCE="额度充足"`:

`https://datacenter-web.eastmoney.com/web/api/data/v1/get?reportName=RPT_MUTUAL_DEALAMT&columns=TRADE_DATE,NF_DEAL_AMT,NF_QUOTA_BALANCE,SSC_DEAL_AMT,SSC_QUOTA_BALANCE,ST_DEAL_AMT,ST_QUOTA_BALANCE&filter=(TRADE_DATE%3E%3D'2026-08-20')&quoteColumns=&pageNumber=1&pageSize=600&sortTypes=-1&sortColumns=TRADE_DATE&source=WEB&client=WEB`

This confirms that Eastmoney publishes related Northbound data with semantic field names, but it does not establish any correspondence to the six abbreviated stock-quote fields. It is not valid to infer the correspondence from similar magnitude or from the URL's use of `secid=1.000001`.

### 2A. Official WAP quote mapping: main/order-size flow, not Northbound

The exact six-field assertion is partly verifiable from a first-party Eastmoney client asset, but the verified product is a quote-level main-fund/order-size flow series rather than Stock Connect flow. The official [Eastmoney WAP quote page](https://wap.eastmoney.com/quote/stock/1.000001.html) loads [its `zs.js` client bundle](https://wap.eastmoney.com/newstatic/build/zs.js). In that bundle, the A-share quote store requests `f135` through `f149` with `getStockDetailDataSSE(window.quotedata.quotecode, ...)`, and the `single_quote` map binds the fields as follows:

```text
主力流入       -> e.f135
主力流出       -> e.f136
主力净流向     -> e.f137
超大单流入     -> e.f138
超大单流出     -> e.f139
净超大流入/流出 -> e.f140 (the sign chooses the direction)
```

The same bundle renders a table headed `主力流入 / 主力流出 / 主力净流入`, but dispatches the third cell to the enum `主力净流向` and `e.f137`. Therefore the user's `f137=主力净流入` is a verified UI alias only when it means a signed main-fund net field. The bundle has no literal `超大单净流入` label for `f140`; it defines the signed field as `净超大流入` when positive and `净超大流出` when negative. The literal assertion that `f140` is always a positive inflow amount is therefore not verified.

The source also exposes the presentation scale. It calls `formatUnitSpe(e.f136,1e4,"",true)`, `formatUnitSpe(e.f137,1e4,"",true)`, and `formatUnitSpe(e.f140,1e4,"",true)`; the formatter is `Math.round(parseFloat(e)/t)` when the final argument is true. `f138` and `f139` use `formatUnitPk(e)`, whose implementation is `Math.round(Number(e)/1e4)`. This verifies a UI divisor of `10,000`, but the raw response has no unit metadata; a raw-CNY contract, decimal policy, and license are still `NOT_VERIFIED`.

All six rows below refer to the same direct `push2delay` sample fetched at `2026-08-24T14:11:55.4996453+08:00`; the source supplied no `observedAt` or `effectiveAvailableAt` for any field, and `rt`/`svr` were not documented as timestamps.

| Field | First-party canonical label | Assertion verdict | Raw unit / UI scale | Sign and grain | Scope, time, method, licence |
|---|---|---|---|---|---|
| `f135` | `主力流入` | `VERIFIED` | Raw unit `NOT_VERIFIED`; WAP display scale is not separately documented in the inspected binding | Positive inflow amount in the UI; no negative-value rule documented; intraday quote update | Single A-share quote; source has no field observation timestamp; threshold/algorithm and licence `NOT_VERIFIED` |
| `f136` | `主力流出` | `VERIFIED` | Raw unit `NOT_VERIFIED`; WAP display divisor `/10,000` is `VERIFIED` | Positive outflow amount in the UI; no negative-value rule documented; intraday quote update | Single A-share quote; source has no field observation timestamp; threshold/algorithm and licence `NOT_VERIFIED` |
| `f137` | `主力净流向`, rendered by the table as `主力净流入` | `VERIFIED` with the canonical signed-name caveat | Raw unit `NOT_VERIFIED`; WAP display divisor `/10,000` is `VERIFIED` | Signed net field; the source colors/labels the direction from the signed value; not an investor-identity flow | Same scope; `fetchedAt=2026-08-24T14:11:55.4996453+08:00` is only the request time; no `observedAt`/`effectiveAvailableAt`; method/licence `NOT_VERIFIED` |
| `f138` | `超大单流入` | `VERIFIED` | Raw unit `NOT_VERIFIED`; `formatUnitPk` display divisor `/10,000` is `VERIFIED` | Positive inflow amount; no source rule that a negative value means outflow | Same scope and missing source clock; order-size method/threshold and licence `NOT_VERIFIED` |
| `f139` | `超大单流出` | `VERIFIED` | Raw unit `NOT_VERIFIED`; `formatUnitPk` display divisor `/10,000` is `VERIFIED` | Positive outflow amount; no generic negative-sign rule | Same scope and missing source clock; order-size method/threshold and licence `NOT_VERIFIED` |
| `f140` | Signed `净超大流入` / `净超大流出` | `VERIFIED` as a signed net field; literal one-sided `超大单净流入` is `NOT_VERIFIED` | Raw unit `NOT_VERIFIED`; WAP display divisor `/10,000` is `VERIFIED` | Positive means net super-large inflow and negative means net super-large outflow in the source UI; intraday quote update | Same scope and missing source clock; method/licence `NOT_VERIFIED` |

For the exact project URL, a direct upstream request (no project proxy) at the timestamp above was:

`https://push2delay.eastmoney.com/api/qt/stock/get?secid=1.000001&fields=f57,f58,f135,f136,f137,f138,f139,f140`

and returned `rc=0` with `f57="000001"`, `f58="上证指数"`, `f136=331796234240`, `f137=-35962134528`, `f138=100395614208`, `f139=119221121024`, and `f140=-18825506816`. The negative `f137`/`f140` sample is consistent with the signed labels above; the official bundle mapping, not arithmetic, is the semantic evidence. The official [desktop quote page](https://quote.eastmoney.com/zs000001.html) and the WAP URL identify this as the one `000001` Shanghai index quote (the source label is `上证指数`; `上证综指` is the common alias), not the whole Shanghai market and not a Northbound aggregate.

The WAP bundle's production request helper uses the quote family `api/qt/stock/sse` on `push2.eastmoney.com`/a numbered `push2` host, while this project uses the `push2delay.eastmoney.com/api/qt/stock/get` variant. The client mapping establishes the field family, but host/revision/latency equivalence and live project-proxy acceptance remain separate evidence. Also, the official [desktop funds-flow page](https://data.eastmoney.com/zjlx/) and [its script](https://data.eastmoney.com/newstatic/js/zjlx/default.js) use a different `ulist` field set (`f62`, `f66`, `f72`, `f78`, `f84`, etc.); Eastmoney field IDs are endpoint/context-specific and must not be copied across products without a source mapping.

This WAP asset is a UI field binding and formatter, not a methodology specification. It does not state order-size thresholds, whether “主力” is active-order inferred, investor identity, revision/stale rules, or a derivative-use licence. Accordingly, the six field-name verdicts above do not upgrade the Northbound contract.

### 3. Verification matrix

| Claim | Result | Evidence and interpretation |
|---|---|---|
| The configured Eastmoney endpoint can return all six numeric fields. | `VERIFIED` | Direct first-party response above; this proves transport and numeric presence only. |
| The official WAP quote bundle maps `f136`–`f140` to main/order-size flow. | `VERIFIED` for the source mapping, with `f137`/`f140` signed-name caveats | The first-party `zs.js` asset binds `f136` to `主力流出`, `f137` to canonical `主力净流向` (the table renders `主力净流入`), `f138`/`f139` to super-large inflow/outflow, and `f140` to signed `净超大流入`/`净超大流出`. This is not a Northbound identity mapping. |
| `secid=1.000001` is the whole Northbound market or all Shanghai stocks. | `CONTRADICTED` | The same first-party response returns `f57="000001"`, `f58="上证指数"`; the official quote pages identify one Shanghai index quote. The entity is not a Stock Connect aggregate. |
| `f136=totalCumulative`, `f137=SH net flow`, `f138=SH cumulative`, `f139=SZ cumulative`, `f140=SZ net flow`. | `CONTRADICTED` as a source mapping | Those Northbound names exist only in `archiveDataFetcher.js`. The first-party WAP mapping assigns the fields to main/order-size flow, so the archive labels are an evidence-integrity defect and must not be treated as Northbound. |
| The values are an observed, current-day **main-flow quote** signal. | `PARTIAL` | The WAP UI labels the fields as quote-level main/order-size inflow/outflow and gives signed semantics for `f137`/`f140`. The raw response still has no observation/trading date or publication time, so “current-day” is not an auditable timestamped contract. |
| The values are an observed, current-day **Northbound** net inflow/outflow signal. | `CONTRADICTED` as the official public real-time contract | The field mapping is to main/order-size flow, not Stock Connect. Separately, the official 2024 Stock Connect disclosure rule below says real-time Northbound buy, sell, and total turnover are not available; the remaining public daily disclosure is activity totals, not a documented real-time net-flow contract. |
| A negative number means net outflow for the signed fields. | `VERIFIED` only for `f137` and `f140` in the WAP UI; `NOT_VERIFIED` as a generic rule for all six fields | The source uses `f137` as signed main net flow and chooses `净超大流入` versus `净超大流出` from the sign of `f140`. `f136` and `f139` are positive outflow amount fields, not signed outflow values. |
| `fetchedAt` can stand in for `observedAt` or `effectiveAvailableAt`. | `CONTRADICTED` | It is the application request time. The source response has no observation/publication clock, and the archive adapter does not record a field-specific trading date. |
| The data can support LLM market-direction judgment or trading advice. | `CONTRADICTED / NOT_ALLOWED` | The current LLM radar path exposes six raw `f135`–`f140` values and two directions as `MAIN_FUND_FLOW=DEGRADED_CONTEXT_ONLY` bounded context; it cannot supply scores, action language, single-factor permission or exact trading amounts. The retired Northbound slot is a semantic mismatch, and the archive/UI path keeps raw provenance without making the data a Northbound contract. |

### 3A. Why main-fund flow cannot substitute for Northbound flow

Eastmoney's verified labels are quote analytics partitioned into `主力`, `超大单`, `大单`, `中单`, and `小单` buckets. That taxonomy is consistent with an order-size/active-trade classification, but the public WAP asset supplies no threshold, aggressor-side rule, calculation formula, identity attribution, revision policy, or methodology version. Calling it an order-size-based estimate is therefore a high-confidence product interpretation, not a verified algorithm contract.

Northbound flow is a different dimension: an investor/access route through Shanghai Connect and Shenzhen Connect, with official exchange and HKEX disclosure rules, daily quota, and public activity statistics. It is an investor-route/market-access identity concept, not a bucket inferred from the size or apparent direction of orders in an index quote. The official Eastmoney Northbound page and `RPT_MUTUAL_DEALAMT` fields cited above are semantically separate from the WAP quote fields.

`MAIN_FUND_FLOW` could be designed as an independent contextual reference only after a separate contract is approved: quote entity, field family/version, raw and display units, signed versus absolute fields, quote observation/publication timestamp, stale/revision behavior, method/algorithm documentation, and license/derivative-use review. It must never be named `NORTHBOUND`, merged into `NORTHBOUND_DAILY_TURNOVER`, or used to fill the Northbound evidence envelope. On the evidence available today it is not ready for LLM direction scoring, and it cannot authorize a trade. Even after a complete contract, it would be an independent reference/factor with explicit uncertainty, not a trading permission.

### 3B. Contracts that would need changing if the product adopts main-fund semantics

Part 2 now implements the separate `MAIN_FUND_FLOW` source/domain label and evidence schema in `src/utils/ai/market-snapshot.js` and its callers. It carries the canonical `主力净流向`/signed `净超大流入` direction semantics, raw-versus-display scale limitations, index scope, missing source observation time, stale/revision limitations, method status, and licence status. The prompts, tool labels, evidence envelope, fixtures, and decision gates say `MAIN_FUND_FLOW`; the existing `NORTHBOUND_DAILY_TURNOVER` official SH/SZ activity envelope remains independent. Adoption as an independent scoring factor or permission input is still a separate owner decision and is not enabled by Part 2.

The manual archive path now uses a separately named `mainFundFlow` / `archive-main-fund-flow` non-critical dataset: `src/services/archiveDataFetcher.js` preserves the raw `f136`–`f140` provenance and exposes only `f137`/`f140` direction fields to the UI, while `src/components/DataArchive/ArchiveTrendModal.jsx` renders direction context only. The retired `northbound` record is emitted as `MISSING/NORTHBOUND_SEMANTIC_MISMATCH`; legacy records are read-only and marked `LEGACY_SEMANTICALLY_INVALID`. The raw payload still lacks source timestamp/method/licence verification, so this separation does not make it a Northbound contract or a scoring/permission input.

### 4. First-party Stock Connect disclosure rules checked

- [HKEX/SSE/SZSE joint announcement (2024-04-12)](https://www.hkex.com.hk/News/Market-Communications/2024/2404122news?sc_lang=en): for Northbound, real-time available quota is shown only below 30% (otherwise “Available”); real-time buy, sell, and total turnover are not available; historical daily/monthly total turnover, number of trades, ETF turnover, and top-ten turnover are shown.
- [SSE official announcement](https://www.sse.com.cn/aboutus/mediacenter/hotandd/c/c_20240412_10753188.shtml) and [SZSE official Q&A](https://www.szse.cn/aboutus/trends/news/t20240412_606836.html): both describe the Northbound post-close disclosure as total turnover/trade count, ETF turnover, and active securities, while distinguishing the buy/sell fields that remain for Southbound disclosures.
- [SSE official Shanghai Northbound daily page](https://www.sse.com.cn/services/hkexsc/hgtscsj/hgtcjgk/) and [SZSE official Shenzhen Northbound daily page](https://www.szse.cn/szhk/szhktradeinfo/szdaily/) are the public activity sources used by the separate `NORTHBOUND_DAILY_TURNOVER` parser. Direct sample requests during this audit returned `TRADE_DATE=2026-08-21`, SSE `TOTAL_AMOUNT=647.70`/`TOTAL_VOLUME=125.97`, and SZSE `当日交易总额（亿元人民币）=1,422.41`/`当日交易总笔数（万笔）=718.19`; these are activity totals and do not validate the Eastmoney abbreviations. The raw SSE response also carried legacy `BUY_AMOUNT`/`SELL_AMOUNT` keys; the app intentionally discards them, and their presence does not supply an authorized, timestamped `f136`–`f140` mapping.
- [HKEX Stock Connect Explained](https://www.hkex.com.hk/Mutual-Market/Connect-Hub/Stock-Connect?sc_lang=en) defines `Daily Quota Balance = Daily Quota - Buy Orders + Sell Trades + Adjustments`. A quota balance is not executed net capital flow; treating a quota-related number as net flow is a semantic error.

### 5. Evidence still required before Northbound use or any scored main-flow direction use

1. A versioned, first-party Eastmoney dictionary for this exact endpoint and `secid`, covering each field's name, unit/scale, sign, market scope (SH/SZ/combined), grain (intraday/daily/cumulative), and revision behavior.
2. A source-provided trading/observation date and publication/availability timestamp, with explicit rules for intraday, post-close, holidays, stale values, and revisions. `rt`/`svr` in the sample response are not documented as such timestamps.
3. Reconciled multi-day samples against the official SH/SZ records with matching dates and definitions. Magnitude or correlation alone is insufficient; the comparison must identify executed net buy, total turnover, quota balance, and cumulative measures separately.
4. A license/terms review authorizing this product's storage, display, LLM injection, and any derived net-flow calculation. A public page or successful HTTP response is not a derivative-use license.
5. A live acceptance check of the exact configured project proxy/Worker and the browser bundle/cache path. Local direct upstream success does not prove the deployed proxy or app can retrieve the same payload.

The current LLM path has adopted the corrected separation: `MAIN_FUND_FLOW` is six raw-amount-plus-direction `DEGRADED_CONTEXT_ONLY` context, while the retired Northbound path is `MISSING` with `NORTHBOUND_SEMANTIC_MISMATCH`. Treat the manual archive's main-flow record as raw-provenance context rather than a Northbound record, keep legacy Northbound evidence isolated, and do not use the six fields for precise trade language, scoring, trading actions or permission.

## 2026-08-20 verified public daily-turnover candidate

The original **Northbound** decision for `f136`-`f140` remains unchanged: no public source verified here provides a licensed, timestamped Northbound buy/sell/net-flow contract. The current WAP evidence verifies a separate main/order-size quote meaning for the field family; it does not change that Northbound decision. A separate activity-only product is now technically reproducible from official exchange endpoints and must not be mapped to those fields.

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

The parser rejects invalid JSON/JSONP, invalid or future dates, non-finite/negative numbers, duplicate required labels, and partial required-field payloads. Missing SH or SZ data remains degraded/missing; no numeric placeholder is emitted. This activity-only path remains independent from the current runtime `MAIN_FUND_FLOW=DEGRADED_CONTEXT_ONLY` context and the retired Northbound semantic-mismatch slot; production provider/browser/Worker acceptance and license review remain pending.

结论：本次核查没有找到同时满足“公开稳定机器端点、可通过项目代理/Worker 访问、字段与时间语义完整、允许本产品衍生使用”的免费北向净流入替代；一手 WAP 证据反而将该字段族归入独立的主力/订单规模资金流。因此不解除 `f136`–`f140` 作为北向字段的禁用；仅接入独立的 `NORTHBOUND_DAILY_TURNOVER` 活动度背景，运行时不将其映射为北向净流入、不用于方向判断或交易许可。若采用主力资金语义，必须另立 `MAIN_FUND_FLOW` 决策和合同。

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
| `NORTHBOUND_BUY_SELL_TURNOVER` | HKEX 订阅日文件声称有收市后买/卖统计，但具体字段、样本和授权仍待取得 | 不采用；产品已放弃 Northbound 数据 | `RETIRED_BY_OWNER_DECISION` |
| Eastmoney `f136`–`f140` | 官方 WAP `zs.js` 已验证为主力/订单规模资金流标签；原始单位、源观察时点、算法方法和许可仍待确认 | 不能作为 Northbound；按 owner 决策作为独立 `MAIN_FUND_FLOW` 上下文项实施 | `MAIN_FUND_FLOW_ADOPTED_DEGRADED_CONTEXT_ONLY`; runtime Northbound slot is `MISSING/NORTHBOUND_SEMANTIC_MISMATCH` |

Owner decision is closed: Eastmoney `f136`–`f140` is **rejected for Northbound**, Northbound is retired from the product, and the same feed is adopted only as a separate `MAIN_FUND_FLOW` context with `DEGRADED_CONTEXT_ONLY` status. Part 2 closes the Northbound rejection and implements the separate runtime/archive/UI namespace; any future adoption of `MAIN_FUND_FLOW` for scoring or permission is a new owner decision, not a continuation of Northbound. Entity, signed/absolute semantics, raw/display units, observation time, method, revision/staleness, licence, scoring, and action-permission gates remain explicit contract gaps.

若未来取得 Northbound 授权并确认独立字段，最小 EvidenceEnvelope 必须至少包含：`sourceUrl`、明确 `market=SH|SZ`、`tradingDate/observationDate`、`observedAt`、`effectiveAvailableAt`、`staleAfter`、单位、字段字典版本、`licenseReview` 和原始/派生关系。`fetchedAt` 只能表示抓取时间，不能冒充观察时间；DQB 缺具体数值、只返回 Available/null，或许可/字段合同缺失时最多 `DEGRADED`/`MISSING`。这些 Northbound 证据要求不重新打开已被否定的 Eastmoney `f136`–`f140` 映射；若采用主力资金语义，须按新的 `MAIN_FUND_FLOW` 合同另行定义同等字段。

解除阻塞所需证据：

- owner 决定采用独立 DQB 背景，还是申请 HKEX SH/SZ 日统计产品；
- HKEX Data Marketplace/OMD-CC 授权、Terms and Conditions、允许的内部/衍生使用范围和费用凭证；
- SH/SZ 各至少 5 个交易日的原始样本，包含字段名、单位、交易日、发布时间/收市语义和缺失/停更样本；
- 若要派生净流入，必须同时取得官方买入成交额、卖出成交额及其同一观察时点，不能用额度余额替代；
- 负值、缺失值、`Available/null`、停更、节假日和代理失败的状态规则。
