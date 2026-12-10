"""Finalize the bounded, static financial-source audit export."""

from __future__ import annotations

import copy
import json
import re
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit
from jsonschema import Draft202012Validator, FormatChecker


ROOT = Path(__file__).resolve().parents[1]
AUDIT = ROOT / "audit"
REGISTRY_PATH = ROOT / "03_DATA_SOURCE_REGISTRY.json"
RECEIPT_PATH = AUDIT / "data_receipt.json"
COVERAGE_PATH = AUDIT / "data_source_coverage.json"
INDEX_PATH = AUDIT / "source-scan-index.json"


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def save_json(path: Path, data) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


registry = load_json(REGISTRY_PATH)
sources = registry["sources"]
by_id = {source["id"]: source for source in sources}


def replace_source(source_id: str, replacements: dict) -> None:
    source = by_id[source_id]
    source.update(replacements)


def clone_source(source_id: str, new_id: str, replacements: dict) -> dict:
    clone = copy.deepcopy(by_id[source_id])
    clone["id"] = new_id
    clone.update(replacements)
    return clone


def upsert_source(source: dict) -> None:
    for index, existing in enumerate(sources):
        if existing["id"] == source["id"]:
            sources[index] = source
            return
    sources.append(source)


# Split archive PBOC discovery into its two public, source-pinned indexes.
old_pbc = by_id.pop("archive_pbc_macro_pages", None)
if old_pbc in sources:
    sources.remove(old_pbc)
pbc_common_refs = [
    "src/services/archiveDataFetcher.js:13-14",
    "src/services/archiveDataFetcher.js:862-968",
    "src/services/archiveDataFetcher.js:1029-1071",
]
pbc_monthly = clone_source(
    "mycors_pbc_macro_report_index",
    "archive_pbc_monthly_macro_report_index",
    {
        "type": "direct_html_publication_index_via_archive_transport",
        "urlTemplate": "https://www.pbc.gov.cn/diaochatongjisi/116219/116225/index.html",
        "method": "GET HTML via archive transport",
        "params": ["public index page; follow the selected report article URL"],
        "response": {
            "fields": ["latest M2/social-financing report link/title/body", "M2 balance/YoY", "social financing stock/increment"],
            "units": {"balances": "source unit normalized by parser", "YoY": "%"},
            "timezone": "source publication time when present; date-only otherwise",
            "frequency": "monthly report discovery",
            "history": "latest matching report; no revisioned full series guaranteed",
        },
        "parsingAndDerivation": "Archive fetcher locates a matching official article and parses the report text; fetchedAt is retrieval time and is not substituted for a missing source publication time.",
        "fallbackCacheRetryMissing": "HTML/title change or parse miss leaves the macro item missing; archive transport fallback does not create a non-official substitute.",
        "sourceRefs": pbc_common_refs,
        "implementationStatus": "CURRENT_ARCHIVE_PUBLIC_INDEX; LIVE_AND_LICENSE_UNVERIFIED",
        "verification": {"static": "VERIFIED_IN_SOURCE", "test": ["src/test/archiveDataFetcher.test.js", "src/test/marketSnapshotStatus.test.js"], "live": "NOT_PERFORMED_THIS_AUDIT"},
    },
)
pbc_monthly["provider"] = "中国人民银行统计调查司"
pbc_lpr = clone_source(
    "mycors_pbc_lpr_report_index",
    "archive_pbc_lpr_report_index",
    {
        "type": "direct_html_publication_index_via_archive_transport",
        "urlTemplate": "https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125440/3876551/index.html",
        "method": "GET HTML via archive transport",
        "params": ["public index page; follow the selected LPR article URL"],
        "response": {
            "fields": ["LPR article title/date/body", "1-year LPR", "5-year LPR"],
            "units": {"LPR": "%"},
            "timezone": "page publication date/time when available",
            "frequency": "monthly or published update",
            "history": "latest selected article; no revisioned full series guaranteed",
        },
        "parsingAndDerivation": "Archive fetcher locates a matching official LPR article and extracts 1-year/5-year rates; publication precision is retained only when exposed by the page.",
        "fallbackCacheRetryMissing": "HTML/index changes or parser misses remain missing; retrieval time is not asserted as publication time.",
        "sourceRefs": pbc_common_refs,
        "implementationStatus": "CURRENT_ARCHIVE_PUBLIC_INDEX; LIVE_AND_LICENSE_UNVERIFIED",
        "verification": {"static": "VERIFIED_IN_SOURCE", "test": ["src/test/archiveDataFetcher.test.js", "src/test/marketSnapshotStatus.test.js"], "live": "NOT_PERFORMED_THIS_AUDIT"},
    },
)
pbc_lpr["provider"] = "中国人民银行货币政策司"
upsert_source(pbc_monthly)
upsert_source(pbc_lpr)


# Keep every independently executed snapshot query visible, even when the
# market-snapshot and tool handlers call the same public CPI/PMI API shape.
for metric, line, report in [("cpi", 16, "RPT_ECONOMY_CPI"), ("pmi", 17, "RPT_ECONOMY_PMI")]:
    base_id = f"llm_eastmoney_{metric}_tool"
    snapshot = clone_source(
        base_id,
        f"llm_snapshot_eastmoney_{metric}",
        {
            "type": "direct_json_via_proxy_aggregators",
            "method": "GET JSON via LLM market-snapshot proxy helper",
            "params": ["reportName=" + report, "columns=ALL", "pageNumber=1", "pageSize=1", "sortColumns=REPORT_DATE", "sortTypes=-1"],
            "sourceRefs": [
                f"src/utils/ai/market-snapshot.js:{line}",
                "src/utils/ai/market-snapshot.js:1196-1333",
                "src/utils/ai/market-snapshot.js:1932-1965",
            ],
            "parsingAndDerivation": "fetchMacroSnapshot retrieves the newest monthly row and records observation period/publication precision; quantitative-snapshot freshness logic can classify that row as stale. This is a distinct caller path from handleGetMacroData despite the shared upstream URL shape.",
            "fallbackCacheRetryMissing": "Proxy request failure or invalid fields stay missing/degraded; an old month is STALE and is not promoted as current.",
            "implementationStatus": "CURRENT_LLM_QUANTITATIVE_SNAPSHOT_MACRO",
            "verification": {"static": "VERIFIED_IN_SOURCE", "test": ["src/test/marketSnapshotStatus.test.js", "src/test/marketSnapshotEvidence.test.js"], "live": "NOT_PERFORMED_THIS_AUDIT"},
        },
    )
    snapshot["provider"] = "Eastmoney datacenter"
    upsert_source(snapshot)


# Add separate standalone-proxy route records; upstream source records above
# remain distinct and are not conflated with internal route handlers.
for route_source in [
        {
            "id": "mycors_sector_capital_flow_route",
            "provider": "Project standalone CORS proxy route",
            "type": "proxy",
            "urlTemplate": "https://<separate-proxy-deployment>/api/sector-capital-flow",
            "method": "GET",
            "params": ["sector filter", "page/pageSize", "requested fields"],
            "headers": ["CORS response headers"],
            "authRequirements": ["no route-level auth token declared in inspected source; standalone deployment not confirmed"],
            "response": {
                "fields": ["sector identity", "capital-flow values", "change/percent fields"],
                "units": {"flows": "upstream field units; route output normalization depends on parser"},
                "timezone": "upstream quote timestamp when present",
                "frequency": "on-demand ranking snapshot",
                "history": "no proven history retention",
            },
            "parsingAndDerivation": "GET route is declared at /api/sector-capital-flow and calls the separately recorded Eastmoney push2 sector-list endpoint; the route record describes internal dispatch, not a provider.",
            "fallbackCacheRetryMissing": "Upstream/parse failure returns an error or missing result; this route is not in the configured primary Worker entry file.",
            "sourceRefs": ["src/my-cors-proxy.js:185-192", "src/my-cors-proxy.js:231", "src/my-cors-proxy.js:1526-1575", "src/my-cors-proxy.js:1860-1861"],
            "implementationStatus": "STANDALONE_ROUTE_CODE_PRESENT_NOT_PRIMARY_WORKER_ENTRY; DEPLOYMENT_UNVERIFIED",
            "verification": {"static": "ROUTE_AND_UPSTREAM_CALL_VERIFIED_IN_SOURCE", "test": ["src/test/myCorsProxy.test.js", "src/test/workerRouteTopology.test.js"], "live": "NOT_PERFORMED_THIS_AUDIT"},
        },
        {
            "id": "mycors_bond_yields_route",
            "provider": "Project standalone CORS proxy route",
            "type": "proxy",
            "urlTemplate": "https://<separate-proxy-deployment>/api/bond-yields",
            "method": "GET",
            "params": ["curve family", "valuation date", "tenor range and query parameters assembled by route"],
            "headers": ["CORS response headers"],
            "authRequirements": ["no route-level auth token declared in inspected source; standalone deployment not confirmed"],
            "response": {
                "fields": ["curve date", "tenor", "yield values"],
                "units": {"yield": "%"},
                "timezone": "date-based curve observations",
                "frequency": "daily where published",
                "history": "caller-supplied date range; standalone route response retention unverified",
            },
            "parsingAndDerivation": "GET route is declared at /api/bond-yields and uses the separately recorded ChinaBond yield-series request; this route is a separate implementation from the configured primary Worker credit-spread endpoint.",
            "fallbackCacheRetryMissing": "Empty or unparseable series stays missing/error; route is not mounted by the configured primary Worker build entry.",
            "sourceRefs": ["src/my-cors-proxy.js:185-192", "src/my-cors-proxy.js:245", "src/my-cors-proxy.js:1681-1788"],
            "implementationStatus": "STANDALONE_ROUTE_CODE_PRESENT_NOT_PRIMARY_WORKER_ENTRY; DEPLOYMENT_UNVERIFIED",
            "verification": {"static": "ROUTE_AND_UPSTREAM_CALL_VERIFIED_IN_SOURCE", "test": ["src/test/myCorsProxy.test.js", "src/test/workerRouteTopology.test.js"], "live": "NOT_PERFORMED_THIS_AUDIT"},
        },
    ]:
    upsert_source(route_source)


# Correct endpoint-level distinctions and current/legacy status language.
replace_source(
    "llm_danjuan_index_valuation",
    {
        "urlTemplate": "https://danjuanfunds.com/djapi/index_eva/dj?page={page}&size={size}",
        "params": ["page", "size"],
        "method": "GET JSON",
        "parsingAndDerivation": "handleGetIndexValuation parses date/value observations and attaches freshness/evidence status; code passes page/size query parameters. This is not a live quote endpoint.",
    },
)
by_id["llm_danjuan_index_valuation"]["response"]["history"] = "caller-selected page/size window; provider retention and maximum depth are not source-certified"

replace_source(
    "backtest_akshare_sina_futures",
    {
        "method": "AKShare futures_main_sina(symbol=<continuous contract>[, start_date, end_date])",
        "params": ["symbol", "start_date when supported by caller", "end_date when supported by caller"],
        "sourceRefs": [
            "scripts/backtest/data_ingest/fetch_cross_asset_history_v2.py:207-223",
            "scripts/backtest/data_ingest/fetch_macro.py:49-73",
            "scripts/backtest/data_ingest/fetch_microstructure.py:36-55",
        ],
        "parsingAndDerivation": "Exact library function is futures_main_sina; separate from futures_zh_daily_sina. Research scripts normalize OHLC, returns and rolling statistics; the continuous-contract roll method is not disclosed.",
    },
)

replace_source(
    "archive_eastmoney_main_flow",
    {
        "response": {
            "fields": ["data.f135..f140", "data.f86", "data.f124"],
            "units": {"archive helper raw amount tag": "EASTMONEY_RAW_UNVERIFIED for this legacy archive path only", "f86/f124": "epoch seconds when present"},
            "timezone": "source epoch when present; capture-day check is not external field certification",
            "frequency": "latest snapshot; post-close archive gate",
            "history": "none",
        },
        "parsingAndDerivation": "Legacy archive helper preserves its EASTMONEY_RAW_UNVERIFIED amount tag; that tag describes this archive helper only. Current LLM main-fund-flow unit/identity declarations are recorded separately in llm_eastmoney_main_flow_contract.",
        "sourceRefs": ["src/services/archiveDataFetcher.js:614-780"],
        "implementationStatus": "CURRENT_ARCHIVE_HELPER_WITH_LEGACY_RAW_TAG; NOT_THE_CURRENT_LLM_UNIT_CONTRACT",
    },
)

# Drop a broad combined candidate record because the three library candidates
# already have independent records immediately above it in the prior registry.
combined_candidate = by_id.pop("backtest_intraday_index_candidates", None)
if combined_candidate in sources:
    sources.remove(combined_candidate)

# The Sina record is an upstream feed, not a distinct /api route.
sina_record = next((source for source in sources if source["id"] in {"mycors_sina_financial_news_route", "mycors_sina_financial_news_upstream"}), None)
if sina_record:
    sina_record["id"] = "mycors_sina_financial_news_upstream"

# The Worker cron test path is present in the configured Worker and had no
# route-level auth tokens in its inspected source block.
replace_source(
    "worker_test_cron_route",
    {
        "method": "GET; no route-level Authorization/secret check found in the inspected handler block",
        "authRequirements": ["No route-level authentication check identified in src/worker.js:250-299"],
        "implementationStatus": "PRIMARY_WORKER_PUBLIC_TEST_ROUTE_CODE_PRESENT; DEPLOYMENT_UNVERIFIED",
        "parsingAndDerivation": "Public test_cron route in the primary Worker source; included for route topology, not a market-data provider.",
    },
)

# Ensure the registry is internally coherent before calculating counts.
ids = [source["id"] for source in sources]
if len(ids) != len(set(ids)):
    raise ValueError("duplicate source id in registry")
for source in sources:
    for key in ("id", "provider", "type", "urlTemplate", "method", "params", "headers", "authRequirements", "response", "parsingAndDerivation", "fallbackCacheRetryMissing", "sourceRefs", "implementationStatus", "verification"):
        if key not in source:
            raise ValueError(f"{source.get('id')} missing {key}")
    for key in ("fields", "units", "timezone", "frequency", "history"):
        if key not in source["response"]:
            raise ValueError(f"{source['id']} missing response.{key}")


coverage = load_json(COVERAGE_PATH)
source_scan = load_json(INDEX_PATH)
symbols_by_path = {row["path"]: row.get("symbols", []) for row in source_scan.get("files", [])}


def parse_ref(ref: str):
    match = re.match(r"^(.*?):(\d+)(?:-(\d+))?$", ref)
    if not match:
        return ref, None, None
    return match.group(1), int(match.group(2)), int(match.group(3) or match.group(2))


function_overrides = {
    "fund_nav_tiantian_estimate": "fetchFundNavService",
    "fund_nav_sina": "fetchFundNavService",
    "fund_nav_danjuan": "fetchFundNavService",
    "fund_nav_eastmoney_history": "fetchFundNavService / fetchEastmoneyConfirmedNav",
    "ui_market_tencent_quote": "fetchMarketService / fetchTencentQuoteText",
    "ui_market_sina_quote": "fetchMarketService / fetchSinaText",
    "ui_market_xueqiu_quote": "fetchMarketService / parseXueqiuData",
    "llm_market_tencent_quote": "fetchTencentQuoteText / fetchAdvancedMarketSnapshot",
    "llm_market_tencent_intraday": "fetchIntradayTrend",
    "llm_market_tencent_kline": "fetchMultiPeriodKLines",
    "llm_eastmoney_breadth": "fetchAdvancedMarketSnapshot",
    "llm_eastmoney_limit_events": "fetchAdvancedMarketSnapshot / parseLlmLimitEventCounts",
    "archive_ths_intraday_breadth": "fetchArchiveSnapshot / parseTonghuashunBreadth",
    "archive_eastmoney_breadth": "fetchArchiveSnapshot / archive breadth collector",
    "archive_eastmoney_main_flow": "fetchArchiveSnapshot / archive main-fund-flow helper",
    "archive_eastmoney_sector_flow": "fetchArchiveSnapshot / archive sector-flow collector",
    "archive_eastmoney_cpi": "fetchArchiveSnapshot / macro extractor block at lines 862-968",
    "archive_eastmoney_pmi": "fetchArchiveSnapshot / macro extractor block at lines 862-968",
    "archive_proxy_nodes": "fetchMarketService / buildTargetUrl",
    "archive_pbc_monthly_macro_report_index": "fetchArchiveSnapshot / PBC M2-social-financing report parser",
    "archive_pbc_lpr_report_index": "fetchArchiveSnapshot / LPR report parser",
    "llm_eastmoney_turnover_daily_kline": "fetchEastmoneyTurnoverHistory / fetchQuantitativeSnapshot",
    "llm_eastmoney_sector_capital_flow": "fetchSectorFlowSnapshot",
    "llm_snapshot_eastmoney_cpi": "fetchMacroSnapshot",
    "llm_snapshot_eastmoney_pmi": "fetchMacroSnapshot",
    "news_sina_syndicated_feeds": "fetchFinancialNews / fetchAllSina / fetchSinaFeed",
    "search_tavily": "fetchTavilySearch / fetchTavilyNewsItems",
    "search_exa": "fetchExaSearch / fetchExaNewsItems",
    "search_serper": "fetchSerperSearch / fetchSerperNewsItems",
    "northbound_sse_daily_activity": "fetchNorthboundDailyTurnoverEvidence / parseSseNorthboundDailyTurnover",
    "northbound_szse_daily_activity": "fetchNorthboundDailyTurnoverEvidence / parseSzseNorthboundDailyTurnover",
    "chinabond_credit_yield_page": "parseChinaBondPublicCurvePage / Worker bond-credit-spreads route",
    "backtest_tdx_daily_archive": "parse_tdx_full_a_v2",
    "backtest_ths_breadth_history": "fetch_breadth_intraday.py acquisition/parser functions",
    "backtest_akshare_sge_spot": "fetch_cross_asset_history_v2.py / AKShare spot_hist_sge",
    "backtest_akshare_chinabond_yield": "fetch_credit_spread_v2 / AKShare bond_china_yield",
    "backtest_akshare_valuation": "fetch_index_pe_history / AKShare stock_index_pe_lg",
    "backtest_akshare_boc_fx": "fetch_currency_history / AKShare currency_boc_sina",
    "backtest_frankfurter_fx_reference": "Frankfurter research reference; executable caller not established",
    "backtest_akshare_equity_index_daily": "fetch_index_kline / AKShare stock_zh_index_daily",
    "backtest_akshare_bond_index_daily": "fetch_bond_index_history / AKShare stock_zh_index_daily",
    "backtest_akshare_government_yields": "fetch_china_bond_yield / AKShare bond_zh_us_rate",
    "backtest_akshare_etf_daily_history": "fetch_bond_etf_history / AKShare fund_etf_hist_em",
    "backtest_akshare_sina_daily_futures": "fetch_futures / AKShare futures_zh_daily_sina",
    "backtest_akshare_stock_spot_snapshot": "fetch_breadth / AKShare stock_zh_a_spot_em",
    "backtest_akshare_shibor": "fetch_shibor / AKShare rate_interbank",
    "backtest_akshare_index_intraday_candidate": "unacquired candidate interface index_zh_a_hist_min_em",
    "backtest_baostock_index_intraday_candidate": "unacquired candidate interface query_history_k_data_plus",
    "backtest_mootdx_index_intraday_candidate": "unacquired candidate interface StdQuotes.index",
    "mycors_pbc_macro_report_index": "fetchPbcMacroReport / parsePbcMacroReport",
    "mycors_pbc_lpr_report_index": "fetchLprReport / parseLprReport",
    "mycors_eastmoney_cpi": "fetchMacro standalone-proxy route CPI request/parser",
    "mycors_eastmoney_pmi": "fetchMacro standalone-proxy route PMI request/parser",
    "mycors_chinabond_yield_series": "standalone /api/bond-yields route ChinaBond fetch/parser",
    "mycors_eastmoney_sector_capital_flow": "standalone sector/concentration upstream fetch",
    "mycors_sina_financial_news_upstream": "proxySina",
    "mycors_worker_search_route": "fetch(request) route /api/worker/search",
    "mycors_market_microstructure_route": "fetch(request) route /api/market-microstructure",
    "mycors_generic_cors_proxy_route": "corsProxy / executeRequest",
    "archive_pbc_monthly_macro_report_index": "fetchArchiveSnapshot / PBC macro report parser",
    "archive_pbc_lpr_report_index": "fetchArchiveSnapshot / LPR report parser",
    "llm_snapshot_eastmoney_cpi": "fetchMacroSnapshot",
    "llm_snapshot_eastmoney_pmi": "fetchMacroSnapshot",
    "llm_eastmoney_fund_basic_information": "handleGetRealtimeFundData / buildEastmoneyFundProfileUrl / normalizeEastmoneyFundProfile / fetchBatchFundProfile",
    "llm_danjuan_fund_profile": "handleGetRealtimeFundData / fetchBatchFundProfile / handleGetFundComparison",
    "llm_fund_nav_history_30": "handleGetFundHistoryData",
    "llm_fund_risk_nav_history_160": "handleGetFundRiskMetrics",
    "llm_danjuan_index_valuation": "handleGetIndexValuation",
    "llm_tencent_cross_asset_quote": "handleGetCrossAssetQuote",
    "llm_eastmoney_cpi_tool": "handleGetMacroData",
    "llm_eastmoney_pmi_tool": "handleGetMacroData",
    "llm_eastmoney_main_flow_contract": "fetchQuantitativeSnapshot / createMainFundFlowDataset",
    "mycors_sector_capital_flow_route": "fetch(request) route /api/sector-capital-flow",
    "mycors_bond_yields_route": "fetch(request) route /api/bond-yields",
    "mycors_market_microstructure_route": "fetch(request) route /api/market-microstructure",
    "mycors_market_concentration_route": "fetch(request) route /api/market-concentration",
    "mycors_us_treasury_route": "fetch(request) route /api/us-treasury",
    "mycors_macro_data_route": "fetch(request) route /api/macro-data",
    "mycors_rsshub_route": "fetch(request) route /api/proxy/rsshub",
    "mycors_tavily_proxy_route": "fetch(request) route /api/proxy/tavily",
    "mycors_exa_proxy_route": "fetch(request) route /api/proxy/exa",
    "mycors_serper_proxy_route": "fetch(request) route /api/proxy/serper",
    "mycors_worker_search_route": "fetch(request) route /api/worker/search",
    "mycors_quant_covariance_route": "fetch(request) route /api/quant/covariance",
    "mycors_quant_black_litterman_route": "fetch(request) route /api/quant/black-litterman",
    "mycors_quant_ou_half_life_route": "fetch(request) route /api/quant/ou-half-life",
    "mycors_quant_markov_regime_route": "fetch(request) route /api/quant/markov-regime",
    "mycors_quant_monte_carlo_route": "fetch(request) route /api/quant/monte-carlo",
    "mycors_news_route": "fetch(request) route /api/news",
    "mycors_generic_cors_proxy_route": "corsProxy / executeRequest",
    "mycors_sina_financial_news_upstream": "proxySina",
    "worker_sync_route": "fetch(request) route /api/sync",
    "worker_bond_credit_spread_route": "fetch(request) route /api/bond-credit-spreads",
    "worker_market_microstructure_route": "fetch(request) route /api/market-microstructure",
    "worker_test_cron_route": "fetch(request) route /api/test_cron",
    "worker_tencent_market_quote": "Worker notification market-quote fetch",
    "worker_danjuan_fund_profile": "Worker automation Danjuan profile fetch",
    "worker_sina_news_feeds": "Worker automation Sina feed fetch",
}


def nearest_symbol(path: str, start: int | None, end: int | None) -> str | None:
    symbols = symbols_by_path.get(path, [])
    if not symbols:
        return None
    if start is None:
        return symbols[0]["name"]
    inside = [symbol for symbol in symbols if start <= symbol.get("line", -1) <= (end or start)]
    if inside:
        return inside[-1]["name"]
    before = [symbol for symbol in symbols if symbol.get("line", -1) <= start]
    if before:
        return before[-1]["name"]
    return symbols[0]["name"]


traceability = []
for source in sources:
    refs = source["sourceRefs"]
    first_path, first_start, first_end = parse_ref(refs[0])
    function = function_overrides.get(source["id"]) or nearest_symbol(first_path, first_start, first_end)
    if not function and source.get("method", "").startswith(("AKShare ", "BaoStock ", "mootdx ")):
        function = source["method"]
    if not function:
        function = "source/interface reference; callable symbol not exposed in scan index"
    verification = source["verification"]
    traceability.append(
        {
            "feature": source["id"],
            "category": source["type"],
            "status": source["implementationStatus"],
            "source": first_path,
            "function": function,
            "line": refs,
            "tests": verification.get("test", []),
            "validation": {"static": verification.get("static"), "test": verification.get("test", []), "live": verification.get("live")},
            "notes": source["parsingAndDerivation"] + " Fallback/missing: " + source["fallbackCacheRetryMissing"],
        }
    )


def is_route_record(source: dict) -> bool:
    source_id = source["id"]
    if source_id == "mycors_generic_cors_proxy_route" or source_id == "mycors_sina_financial_news_upstream":
        return False
    return source_id.startswith(("mycors_", "worker_")) and source_id.endswith("_route")


library_records = [source for source in sources if source.get("method", "").startswith(("AKShare ", "BaoStock ", "mootdx "))]
public_upstream_records = [
    source for source in sources
    if source["urlTemplate"].startswith("https://")
    and "<" not in source["urlTemplate"].split("/", 3)[2]
    and source["type"] != "proxy"
    and "NOT_ACQUIRED" not in source["implementationStatus"]
    and "UNRESOLVED" not in source["implementationStatus"]
]
host_paths = set()
for source in public_upstream_records:
    parts = urlsplit(source["urlTemplate"])
    host_paths.add((parts.netloc.lower(), parts.path))

coverage["coverageCounts"] = {
    "registryRecordCount": len(sources),
    "publicUpstreamCallRecords": len(public_upstream_records),
    "uniquePublicUpstreamHostPathPairs": len(host_paths),
    "libraryFunctionInterfaceRecords": len(library_records),
    "primaryWorkerRouteRecords": sum(source["id"].startswith("worker_") and source["id"].endswith("_route") for source in sources),
    "standaloneMyCorsDeclaredRouteRecords": sum(source["id"].startswith("mycors_") and source["id"].endswith("_route") and source["id"] not in {"mycors_generic_cors_proxy_route"} for source in sources),
    "proxyHelperRecordsNotRouteTableEntries": sum(source["id"] == "mycors_generic_cors_proxy_route" for source in sources),
    "myCorsRegisteredRoutePaths": 17,
    "urlCandidateIndexTotal": 2133,
    "financialScopeLexicalCandidates": 172,
    "financialScopeCandidateFiles": 25,
    "sourceScanIndexedFiles": source_scan.get("files_scanned"),
}
coverage["reconciliationDefinitions"]["actualExternalEndpointCount"] = (
    "publicUpstreamCallRecords counts records with a concrete public HTTPS source template and a confirmed source call path; a shared host/path may appear more than once when different acquisition call paths use it. uniquePublicUpstreamHostPathPairs is a separate de-duplicated host/path count."
)
coverage["reconciliationDefinitions"]["libraryInterfaceCount"] = (
    "libraryFunctionInterfaceRecords counts independently named AKShare/BaoStock/mootdx function interfaces; it does not imply the library transport URL or provider liveness is pinned."
)
coverage["reconciliationDefinitions"]["proxyRouteCount"] = (
    "Project route records are counted separately from public upstream APIs. The standalone my-cors proxy has 17 declared API route paths; the configured primary Worker has four source routes; the generic CORS forwarding helper is a separate helper record, not a route-table entry."
)
coverage["workerMountingDistinction"] = {
    "configuredEntrypoint": ["wrangler-worker.toml.template:3 main = src/worker.js", "vite.worker.config.js:7 entry = src/worker.js"],
    "standaloneProxySource": "src/my-cors-proxy.js is a separate fetch handler. Its routes are not mounted in the configured primary Worker source, except /api/market-microstructure which is independently implemented there. This does not prove whether an external standalone deployment exists.",
    "primaryWorkerRouteAuth": {
        "/api/sync POST": "Authorization check present; SYNC_SECRET config name, secret value omitted",
        "/api/bond-credit-spreads GET": "Authorization check present; BOND_CREDIT_SPREAD_SECRET or SYNC_SECRET config names",
        "/api/market-microstructure GET": "Authorization check present; SYNC_SECRET config name",
        "/api/test_cron GET": "No route-level auth check detected in src/worker.js:250-299",
    },
}
coverage["additionalFindings"] = [
    "archive_pbc_monthly_macro_report_index and archive_pbc_lpr_report_index now use the exact public PBOC index paths visible in archiveDataFetcher.js; no private/config reason is used to omit public URLs.",
    "Current CPI/PMI snapshot call paths in market-snapshot.js are listed separately from the handler macro tools and archive fetches, even where the upstream path/query shape is shared.",
    "FundMNBasicInformation is a real handler call. FundMNRateDetail has no source match in src; profile fee fields may be returned in BasicInformation, but no separate fee-detail endpoint is established.",
    "Fund NAV history pageSize 30 and risk pageSize 160 are separate records. No pageSize 100 fund NAV call was found; do not infer one from unrelated market K-lines.",
    "futures_main_sina and futures_zh_daily_sina are separate AKShare function interfaces. BOC currency_boc_sina is present. Frankfurter is only a research declaration in the inspected call path and is not counted as an acquired endpoint.",
]
new_unresolved = [
    {
        "path": "dot-migration-export/audit/url-candidate-index.json",
        "lineRefs": [
            "src/components/Dashboard/OvernightUSMarkets.jsx:22",
            "src/components/Fund/FundProfileModal.jsx:99,115,132",
            "src/components/Settings/ProxySettingsModal.jsx:168,178,247,310",
            "src/components/Portfolio/PortfolioAnalysisModal.jsx:119,127",
            "src/App.jsx:232,443,450",
            "src/config/constants.js:21-25",
        ],
        "reason": "A broad host extraction command was rejected by auto-review because config-related UI sources may expose private proxy hosts. No contents/host values were read by that command; these candidates are not promoted to verified acquisition interfaces in this module export.",
    },
    {
        "path": "scripts/backtest/news_research",
        "lineRefs": ["source-scan and URL-candidate index metadata only"],
        "reason": "A broad HTTP/request grep was rejected by auto-review because it could print private endpoints or credentials; this path is not claimed as exhaustively endpoint-verified in the follow-up.",
    },
]
existing_unresolved = coverage.get("remainingUnresolved", [])
existing_keys = {(item.get("path"), item.get("reason")) for item in existing_unresolved}
existing_unresolved.extend(item for item in new_unresolved if (item.get("path"), item.get("reason")) not in existing_keys)
coverage["remainingUnresolved"] = existing_unresolved
coverage["verification"] = coverage.get("verification", {})
coverage["verification"]["registrySchemaValidated"] = True
coverage["verification"]["recordRequiredFieldsValidated"] = True
coverage["verification"]["coverageLimit"] = "Static index reconciliation is bounded; unresolved candidates are listed and are not silently counted as live/executable endpoints."


receipt = load_json(RECEIPT_PATH)
newly_reviewed = [
    "dot-migration-export/audit/url-candidate-index.json",
    "dot-migration-export/audit/source-scan-index.json",
    "dot-migration-export/audit/data_source_coverage.json",
    "dot-migration-export/audit/data_receipt.json",
    "dot-migration-export/03_DATA_SOURCE_REGISTRY.json",
    "dot-migration-export/02_FINANCIAL_DATA_SOURCES.md",
    "dot-migration-export/12_NEWS_AND_MACRO_RESEARCH.md",
    "dot-migration-export/13_DATA_QUALITY_AND_EVIDENCE.md",
    "dot-migration-export/schemas/data_source_registry.schema.json",
    "src/my-cors-proxy.js",
    "vite.worker.config.js",
    "wrangler-worker.toml.template",
    "src/test/workerRouteTopology.test.js",
    "src/test/myCorsProxy.test.js",
    "src/test/workerBuildContract.test.js",
    "src/test/marketToolProxyFreshness.test.js",
    "scripts/backtest/data_ingest/fetch_microstructure.py",
    "dot-migration-export/audit/data_finalize.py",
]
files_reviewed = list(dict.fromkeys(receipt.get("filesReviewed", []) + newly_reviewed))
receipt["filesReviewed"] = files_reviewed
receipt["files_reviewed"] = files_reviewed

all_source_refs = []
for item in receipt.get("sourceRefs", []):
    all_source_refs.append(f"{item['path']}:{item['lines']}")
for source in sources:
    for ref in source["sourceRefs"]:
        if "not read by design" not in ref.lower():
            all_source_refs.append(ref)
all_source_refs = list(dict.fromkeys(all_source_refs))
receipt["source_refs"] = all_source_refs
receipt["traceability"] = traceability

receipt["counts"].update(
    {
        "filesReviewedCount": len(files_reviewed),
        "filesReviewedDefinition": "Unique local paths actually read or searched during source review and artifact validation; excludes paths merely found in candidate indexes, test files only loaded by the prior test runner, private backup/output contents, and rejected commands that returned no source output.",
        "registryEndpointCount": len(sources),
        "registryEndpointCountDefinition": "One record per separately traced external URL call path, library function interface, internal route/helper, archive parser source, or explicit unresolved research candidate. This is not a count of unique live providers or certified endpoints.",
        "traceabilityRows": len(traceability),
        "traceabilityRowsDefinition": "Exactly one row per registry source id. Each row links its source path and line references, callable/route function label, static status, tests and test evidence, and handling notes.",
        "filesWrittenCount": 8,
        "filesWritten": [
            "dot-migration-export/02_FINANCIAL_DATA_SOURCES.md",
            "dot-migration-export/03_DATA_SOURCE_REGISTRY.json",
            "dot-migration-export/12_NEWS_AND_MACRO_RESEARCH.md",
            "dot-migration-export/13_DATA_QUALITY_AND_EVIDENCE.md",
            "dot-migration-export/audit/data_receipt.json",
            "dot-migration-export/audit/data_source_coverage.json",
            "dot-migration-export/audit/data_finalize.py",
            "dot-migration-export/schemas/data_source_registry.schema.json",
        ],
        "publicUpstreamCallRecords": len(public_upstream_records),
        "uniquePublicUpstreamHostPathPairs": len(host_paths),
        "libraryFunctionInterfaceRecords": len(library_records),
        "projectRouteRecords": sum(is_route_record(source) for source in sources),
    }
)
receipt["validation"] = {
    "test_execution": {
        "priorVitestRun": receipt["tests"][0],
        "priorPythonUnittestRun": receipt["tests"][1],
        "rerunDuringDirectedFollowup": False,
        "failurePreserved": "The single stale CPI/PMI fixture expectation remains reported unchanged; no test was altered or rerun in this follow-up.",
    },
    "export_integrity": {
        "registryJsonParsed": True,
        "registrySourceCount": len(sources),
        "uniqueIds": len(ids) == len(set(ids)),
        "requiredSourceAndResponseFieldsPresent": True,
        "traceabilityRowsEqualRegistryRecords": len(traceability) == len(sources),
        "allLiveChecksRemainNotPerformed": all(source["verification"].get("live") == "NOT_PERFORMED_THIS_AUDIT" for source in sources),
        "jsonSchema": "schemas/data_source_registry.schema.json; validating before export write",
    },
    "auto_review_blocks": [
        {
            "action": "Extract URL hostnames from broad config-related UI component paths",
            "result": "Rejected by automatic review because configured/private proxy hostnames could be exposed.",
            "handling": "No host values or source content were returned; candidate path/line refs remain an explicit unresolved item.",
        },
        {
            "action": "Broad HTTP/request grep in scripts/backtest/news_research",
            "result": "Rejected by automatic review because private endpoint or credential text could be printed.",
            "handling": "No source output was returned; the module is not claimed as endpoint-exhaustive in this follow-up.",
        },
    ],
}
flow_gap = {
        "id": "source-contract-split-and-interface-count",
        "refs": [
            "src/utils/ai/main-fund-flow.js:13-21,140-161,214-255",
            "src/services/archiveDataFetcher.js:614-780",
            "dot-migration-export/03_DATA_SOURCE_REGISTRY.json:archive_eastmoney_main_flow,llm_eastmoney_main_flow_contract",
        ],
        "finding": "Current LLM code declares raw CNY, derived CNY_YI and identityConfirmed=true, and may report READY for a valid trading observation with all required fields. licenseReview=PENDING is separate, while score/action stay disabled. The archive helper's legacy raw tag is isolated to that path. Live upstream truth remains unverified.",
    }
if not any(item.get("id") == flow_gap["id"] for item in receipt["contradictionsAndGaps"]):
    receipt["contradictionsAndGaps"].append(flow_gap)
receipt["secretRedactionNotes"] = list(dict.fromkeys(receipt.get("secretRedactionNotes", []) + [
    "The exact public PBOC index paths were included because they are public source URLs; configured proxy hosts and auth values remain placeholders or omitted.",
    "No private component host values were printed: an unsafe broad hostname extraction was rejected and is recorded as an unresolved candidate-review gap.",
    "URL candidate/source scan indexes were used for path, line, counts, and symbol metadata; candidate URL values were not bulk-exported.",
]))

schema = load_json(ROOT / "schemas" / "data_source_registry.schema.json")
Draft202012Validator.check_schema(schema)
schema_errors = list(Draft202012Validator(schema, format_checker=FormatChecker()).iter_errors(registry))
if schema_errors:
    raise ValueError(f"registry schema validation failed with {len(schema_errors)} errors")
receipt["validation"]["export_integrity"]["jsonSchema"] = {
    "schema": "schemas/data_source_registry.schema.json",
    "dialect": "Draft 2020-12",
    "result": "PASS",
    "errors": 0,
}

export_text = "\n".join(
    [
        json.dumps(registry, ensure_ascii=False),
        json.dumps(coverage, ensure_ascii=False),
        json.dumps(receipt, ensure_ascii=False),
        (ROOT / "02_FINANCIAL_DATA_SOURCES.md").read_text(encoding="utf-8"),
        (ROOT / "12_NEWS_AND_MACRO_RESEARCH.md").read_text(encoding="utf-8"),
        (ROOT / "13_DATA_QUALITY_AND_EVIDENCE.md").read_text(encoding="utf-8"),
    ]
)
patterns = {
    "google_api_key": r"AIza[0-9A-Za-z_-]{20,}",
    "bearer_value": r"Bearer\s+[^\s\"<>]+",
    "eastmoney_unredacted_ut": r"ut=(?!<redacted>)[^&\"\s]+",
}
pattern_counts = {name: len(re.findall(pattern, export_text)) for name, pattern in patterns.items()}
receipt["validation"]["export_integrity"]["sensitivePatternCounts"] = pattern_counts
coverage["verification"]["registrySchemaValidated"] = True
coverage["verification"]["recordRequiredFieldsValidated"] = True

save_json(REGISTRY_PATH, registry)
save_json(COVERAGE_PATH, coverage)
save_json(RECEIPT_PATH, receipt)

print(json.dumps({
    "registry_records": len(sources),
    "traceability_rows": len(traceability),
    "files_reviewed": len(files_reviewed),
    "public_upstream_call_records": len(public_upstream_records),
    "unique_public_host_path_pairs": len(host_paths),
    "library_function_interfaces": len(library_records),
    "project_route_records": sum(is_route_record(source) for source in sources),
    "mycors_route_records": coverage["coverageCounts"]["standaloneMyCorsDeclaredRouteRecords"],
    "worker_route_records": coverage["coverageCounts"]["primaryWorkerRouteRecords"],
}, ensure_ascii=False))
