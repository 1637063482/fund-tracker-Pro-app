// 工具处理器 — 每个 handler 返回 { output, pendingActions }，无副作用
import {
  buildCorsProxyCandidates,
  fetchJsonWithProxyFallback,
  fetchTextWithProxyFallback,
} from '../proxy';
import { fetchSerperSearch, fetchTavilySearch, fetchExaSearch } from '../search-engines';
import { formatCashFlows, parseTencentQuoteTimestamp, selectKlineSeries } from '../market-data';
import { fetchFinancialNews } from '../financial-news';
import { calculateMarketReviewOutcomes } from '../market-review-outcomes';
import { buildMarketReviewDigest, selectLatestMarketReviews } from '../market-policy';
import { RESULT_PROVENANCE, formatResultProvenance, labelResult } from '../result-provenance';
import { resolveFundBenchmark } from '../benchmark-contract';
import { calculateBenchmarkRiskMetrics, calculatePearsonCorrelation } from '../metrics/risk';
import { buildAlignedReturnSeries, priceLevelsToReturns } from '../metrics/series';
import { calculateBollingerWindow, calculateMACD } from '../metrics/technical';
import { createStructuredEvidence } from '../evidence/tool-result';
import { isTradingDayKey } from '../../holidayCalendar';
import { readArchiveMarketHistory } from '../../../services/dataArchive';
import {
  CHINABOND_PUBLIC_CURVE_URL,
  CREDIT_SPREAD_MATURITIES,
} from '../bond-credit-spread';
import { parseMacroPublication } from '../market-snapshot';
import { collection, query, orderBy, limit, getDocs } from 'firebase/firestore';
import { themeColors, getThemeColor } from './colors';

// ============================================================================
// 相对时间词正则
// ============================================================================
const RELATIVE_TIME_RE = /(?:[今明后昨](?:天|日|晚|早|晨|儿)|(?:本|上|下|下下)(?:个)?(?:周|礼拜|星期)[一二三四五六日天]?|(?:本|上|下|下下)(?:个)?(?:月|季度|半年|年)|(?:过)[几两三](?:天|周|个月)|(?:年|月|季|周)(?:初|末|底)|[一二三四五六七八九十两叁\d]+\s*(?:天|周|个月|年|小时)后|近期|短期内)/;

const MARKET_INDEX_NAME_RE = /(?:上证(?:指数|综合指数|综指)|深证成指|创业板(?:指|指数)|科创\s*50|沪深\s*300|中证\s*(?:500|1000|红利|全指)|上证\s*50)/i;

const isMarketIndexTodoTarget = plan => {
  if (!plan || typeof plan !== 'object') return false;
  const name = String(plan.fundName || '').trim();
  const code = String(plan.fundCode || '').trim().toLowerCase();
  // 000001 is also a valid mutual-fund code; only use it as the index when
  // the name is explicit (or omitted), while the exchange-qualified code is
  // unambiguous.
  if (/(基金|ETF|增强|联接|混合|股票|债券)/i.test(name)) return false;
  if (MARKET_INDEX_NAME_RE.test(name)) return true;
  if (code === 'sh000001') return true;
  return code === '000001' && !name;
};

const evidenceNow = () => new Date().toISOString();
const throwIfCancelled = (ctx, error) => {
  if (ctx?.signal?.aborted || error?.name === 'AbortError') throw error;
};

const readBoundedProxyJson = async (candidate, signal) => {
  const response = await fetch(candidate.url, { cache: 'no-store', signal });
  if (response.ok === false) throw new Error(`HTTP ${response.status || 'ERROR'}`);
  let payload = typeof response.json === 'function'
    ? await response.json()
    : JSON.parse(await response.text());
  if (candidate.wrapper === 'allorigins') {
    payload = payload?.contents;
  }
  if (typeof payload === 'string') payload = JSON.parse(payload);
  if (payload == null) throw new Error('EMPTY_PROXY_PAYLOAD');
  return { data: payload, source: candidate.source };
};

const fetchJsonWithHandlerRecovery = async (ctx, targetUrl, contract) => {
  if (typeof ctx?.recover !== 'function') {
    return {
      ...(await fetchJsonWithProxyFallback(ctx.settings, targetUrl, { signal: ctx.signal })),
      recovery: null,
    };
  }
  const candidates = buildCorsProxyCandidates(ctx.settings, targetUrl);
  const primaryCandidate = candidates[0];
  const fallbackCandidate = candidates[1];
  const makeSource = candidate => ({
    name: candidate.source,
    contract,
    run: ({ signal }) => readBoundedProxyJson(candidate, signal),
  });
  const recovery = await ctx.recover({
    primary: makeSource(primaryCandidate),
    fallback: makeSource(fallbackCandidate),
  });
  return {
    ...(recovery.value || {}),
    data: recovery.value?.data || null,
    recovery,
  };
};
const parseConfirmedNavDate = value => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year
    || calendarCheck.getUTCMonth() !== month - 1
    || calendarCheck.getUTCDate() !== day
  ) return null;
  const observedAt = new Date(`${value}T15:00:00+08:00`);
  return Number.isNaN(observedAt.getTime()) ? null : observedAt.toISOString();
};
const buildConfirmedNavTiming = (navDate, fetchedAt) => {
  const observedAt = parseConfirmedNavDate(navDate);
  const staleAfter = observedAt ? new Date(new Date(observedAt).getTime() + (4 * 24 * 60 * 60 * 1000)).toISOString() : null;
  return {
    observedAt,
    effectiveAvailableAt: fetchedAt,
    staleAfter,
    isStale: Boolean(staleAfter && fetchedAt >= staleAfter),
  };
};
const parseFiniteOrNull = value => {
  const raw = String(value ?? '').replace(/,/g, '').trim();
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
};
const formatConfirmedPercent = value => {
  const parsed = parseFiniteOrNull(String(value ?? '').replace(/%$/, ''));
  return parsed == null ? 'MISSING' : `${parsed}%`;
};

const normalizeHistoricalNavRows = rows => {
  const seenDates = new Set();
  let invalidCount = 0;
  const normalizedRows = (Array.isArray(rows) ? rows : []).map(item => {
    const date = String(item?.FSRQ || '').trim();
    const value = parseFiniteOrNull(item?.DWJZ);
    const validDate = Boolean(parseConfirmedNavDate(date));
    const duplicateDate = validDate && seenDates.has(date);
    if (!validDate || value == null || duplicateDate) invalidCount += 1;
    if (validDate) seenDates.add(date);
    return { date, value, valid: validDate && value != null && !duplicateDate };
  });
  return {
    rows: normalizedRows,
    invalidCount,
    validRows: normalizedRows.filter(row => row.valid),
  };
};

const missingFieldFlag = field => `MISSING_${String(field).replace(/[A-Z]/g, letter => `_${letter}`).toUpperCase()}`;

const addMilliseconds = (value, milliseconds) => {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : new Date(parsed.getTime() + milliseconds).toISOString();
};

const buildAshareQuoteStaleAfter = observedAt => {
  if (!observedAt) return null;
  const observed = new Date(observedAt);
  if (Number.isNaN(observed.getTime())) return null;
  const shanghai = new Date(observed.getTime() + 8 * 60 * 60 * 1000);
  const localTime = shanghai.getUTCHours() * 100 + shanghai.getUTCMinutes();
  if (localTime < 1500) return addMilliseconds(observedAt, 15 * 60 * 1000);

  const nextSessionDate = new Date(Date.UTC(
    shanghai.getUTCFullYear(),
    shanghai.getUTCMonth(),
    shanghai.getUTCDate() + 1,
  ));
  while ([0, 6].includes(nextSessionDate.getUTCDay())) {
    nextSessionDate.setUTCDate(nextSessionDate.getUTCDate() + 1);
  }
  return new Date(Date.UTC(
    nextSessionDate.getUTCFullYear(),
    nextSessionDate.getUTCMonth(),
    nextSessionDate.getUTCDate(),
    1,
    45,
  )).toISOString();
};

const buildCrossAssetQuoteStaleAfter = (observedAt, fetchedAt, tradingCalendar) => {
  const defaultStaleAfter = addMilliseconds(observedAt, 15 * 60 * 1000);
  if (!defaultStaleAfter || !['FX_24X5', 'SGE', 'SHFE_OR_INE'].includes(tradingCalendar)) return defaultStaleAfter;

  const sessionOpen = tradingCalendar === 'FX_24X5' ? 945 : 900;

  const observed = new Date(observedAt);
  const fetched = new Date(fetchedAt);
  if (Number.isNaN(observed.getTime()) || Number.isNaN(fetched.getTime())) return defaultStaleAfter;

  const observedShanghai = new Date(observed.getTime() + 8 * 60 * 60 * 1000);
  const fetchedShanghai = new Date(fetched.getTime() + 8 * 60 * 60 * 1000);
  const observedDay = observedShanghai.getUTCDay();
  const fetchedDay = fetchedShanghai.getUTCDay();
  const fetchedLocalTime = fetchedShanghai.getUTCHours() * 100 + fetchedShanghai.getUTCMinutes();
  const isWeekendOrMondayBeforeNextSession = [0, 6].includes(fetchedDay)
    || (fetchedDay === 1 && fetchedLocalTime < 945);
  const defaultStaleTime = new Date(defaultStaleAfter).getTime();
  if (observedDay !== 5 || !isWeekendOrMondayBeforeNextSession || fetched.getTime() < defaultStaleTime) {
    return defaultStaleAfter;
  }

  const nextSessionCursor = new Date(Date.UTC(
    observedShanghai.getUTCFullYear(),
    observedShanghai.getUTCMonth(),
    observedShanghai.getUTCDate(),
    12,
  ));
  let nextSessionKey = null;
  for (let offset = 1; offset <= 366; offset += 1) {
    nextSessionCursor.setUTCDate(nextSessionCursor.getUTCDate() + 1);
    const candidate = `${nextSessionCursor.getUTCFullYear()}-${String(nextSessionCursor.getUTCMonth() + 1).padStart(2, '0')}-${String(nextSessionCursor.getUTCDate()).padStart(2, '0')}`;
    if (isTradingDayKey(candidate)) {
      nextSessionKey = candidate;
      break;
    }
  }
  if (!nextSessionKey) return defaultStaleAfter;
  const sessionOpenHourUtc = 1;
  const sessionOpenMinuteUtc = sessionOpen === 945 ? 45 : 0;
  return new Date(Date.UTC(
    Number(nextSessionKey.slice(0, 4)),
    Number(nextSessionKey.slice(5, 7)) - 1,
    Number(nextSessionKey.slice(8, 10)),
    sessionOpenHourUtc,
    sessionOpenMinuteUtc,
  )).toISOString();
};

const buildMarketKlineStaleAfter = (observedAt, fetchedAt, period) => {
  const ttlMs = period === 'day'
    ? 36 * 60 * 60 * 1000
    : (period === 'week' ? 8 * 24 * 60 * 60 * 1000 : 32 * 24 * 60 * 60 * 1000);
  const defaultStaleAfter = addMilliseconds(observedAt, ttlMs);
  if (!defaultStaleAfter || !['day', 'week'].includes(period)) return defaultStaleAfter;

  const observed = new Date(observedAt);
  const fetched = new Date(fetchedAt);
  if (Number.isNaN(observed.getTime()) || Number.isNaN(fetched.getTime())) return defaultStaleAfter;

  const observedShanghai = new Date(observed.getTime() + 8 * 60 * 60 * 1000);
  const defaultStaleTime = new Date(defaultStaleAfter).getTime();
  if (!Number.isFinite(defaultStaleTime)) {
    return defaultStaleAfter;
  }

  const nextSessionCursor = new Date(Date.UTC(
    observedShanghai.getUTCFullYear(),
    observedShanghai.getUTCMonth(),
    observedShanghai.getUTCDate(),
    12,
  ));
  let nextSessionKey = null;
  for (let offset = 1; offset <= 366; offset += 1) {
    nextSessionCursor.setUTCDate(nextSessionCursor.getUTCDate() + 1);
    const candidate = `${nextSessionCursor.getUTCFullYear()}-${String(nextSessionCursor.getUTCMonth() + 1).padStart(2, '0')}-${String(nextSessionCursor.getUTCDate()).padStart(2, '0')}`;
    if (isTradingDayKey(candidate)) {
      nextSessionKey = candidate;
      break;
    }
  }
  if (!nextSessionKey) return defaultStaleAfter;

  const nextSessionOpen = new Date(`${nextSessionKey}T09:45:00+08:00`);
  const nextSessionOpenTime = nextSessionOpen.getTime();
  if (!Number.isFinite(nextSessionOpenTime) || nextSessionOpenTime <= defaultStaleTime || fetched.getTime() >= nextSessionOpenTime) {
    return defaultStaleAfter;
  }
  return nextSessionOpen.toISOString();
};

const parseObservationDate = value => {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
};

const parseMarketBarObservedAt = value => {
  const raw = String(value || '').trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year
    || calendarCheck.getUTCMonth() !== month - 1
    || calendarCheck.getUTCDate() !== day
  ) return null;
  const parsed = new Date(`${raw}T15:00:00+08:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
};

const parseSinaFuturesObservedAt = (dateValue, timeValue) => {
  const date = String(dateValue || '').trim();
  const time = String(timeValue || '').trim().replace(/:/g, '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{6}$/.test(time)) return null;
  return parseTencentQuoteTimestamp(`${date.replace(/-/g, '')}${time}`)?.observedAt || null;
};

const parseStrictMarketNumber = value => {
  const raw = String(value ?? '').trim();
  if (!raw || !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) return null;
  const number = Number(raw);
  return Number.isFinite(number) ? number : null;
};

const parseEpochMilliseconds = value => {
  const raw = String(value ?? '').trim();
  if (!/^\d{13,}$/.test(raw)) return null;
  const milliseconds = Number(raw);
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 1e12) return null;
  const parsed = new Date(milliseconds);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
};

const parseValuationObservedAt = valuation => {
  const epochFields = [
    'ts', 'timestamp_ms', 'timestampMs', 'valuation_ts', 'valuationTs',
    'observed_at_ms', 'observedAtMs',
  ];
  for (const field of epochFields) {
    const timestamp = parseEpochMilliseconds(valuation?.[field]);
    if (timestamp) return timestamp;
  }
  const sourceFields = [
    'as_of', 'asOf', 'valuation_date', 'valuationDate', 'data_date', 'dataDate',
    'trade_date', 'tradeDate', 'report_date', 'reportDate', 'updated_at', 'updatedAt',
    'publish_date', 'publishDate', 'PUBLISH_DATE', 'publication_time', 'publicationTime',
    'published_at', 'publishedAt',
  ];
  for (const field of sourceFields) {
    const raw = valuation?.[field];
    if (raw == null || String(raw).trim() === '') continue;
    const timestamp = parseTencentQuoteTimestamp(raw)?.observedAt;
    if (timestamp) return timestamp;
    const dateTime = String(raw).trim().match(/^(\d{4})[-/](\d{2})[-/](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (dateTime) {
      const [, year, month, day, hour, minute, second = '00'] = dateTime;
      const parsedTimestamp = parseTencentQuoteTimestamp(`${year}${month}${day}${hour}${minute}${second}`)?.observedAt;
      if (parsedTimestamp) return parsedTimestamp;
    }
    const date = String(raw).trim().match(/^(\d{4})[-/](\d{2})[-/](\d{2})$/);
    if (date) {
      const normalizedDate = `${date[1]}-${date[2]}-${date[3]}`;
      const parsed = parseConfirmedNavDate(normalizedDate);
      if (parsed) return parsed;
    }
    const iso = new Date(String(raw).trim());
    if (!Number.isNaN(iso.getTime()) && /T|Z|[+-]\d{2}:?\d{2}$/.test(String(raw).trim())) {
      return iso.toISOString();
    }
  }
  return null;
};

const createToolSourceError = ({ source, reason = 'SOURCE_FETCH_ERROR', output = '数据源获取失败；异常细节仅保留在本地日志。' }) => ({
  output,
  pendingActions: [],
  evidence: [createStructuredEvidence({
    status: 'ERROR', source, provenance: 'TOOL_HANDLER_ERROR', fetchedAt: evidenceNow(),
    rawOrDerived: 'RAW', reason, data: null, evidenceType: 'TEXT',
    observedAt: null, staleAfter: null, unit: 'NOT_APPLICABLE', grain: 'tool_source_error',
    entityRefs: [], fieldRefs: [], requiredFor: [], qualityFlags: [reason],
  })],
});

const createActionAcknowledgementEvidence = (actionType, data = {}) => {
  const fetchedAt = evidenceNow();
  return createStructuredEvidence({
    status: 'READY', source: 'tool action validator', provenance: 'ACTION_REQUEST_VALIDATED',
    fetchedAt, effectiveAvailableAt: fetchedAt, observedAt: null, staleAfter: null,
    rawOrDerived: 'RAW', reason: null, data: { actionType, ...data },
    evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'action_request',
    entityRefs: Array.isArray(data.entityRefs) ? data.entityRefs : [],
    fieldRefs: Object.keys(data), requiredFor: [],
    qualityFlags: ['PENDING_USER_CONFIRMATION'],
  });
};

// ============================================================================
// 工具 1: 单基最新确认净值
// ============================================================================
const handleGetRealtimeFundData = async (ctx) => {
  const fetchedAt = evidenceNow();
  const requestedFundCode = String(ctx.args.fundCode || '').trim();
  const targetUrl = `https://danjuanfunds.com/djapi/fund/${requestedFundCode}`;
  try {
    const { data: actualData } = await fetchJsonWithProxyFallback(ctx.settings, targetUrl, { signal: ctx.signal });
    if (actualData?.data) {
      const fd = actualData.data;
      const returnedFundCode = String(fd.fd_code || '').trim();
      const identityMismatch = Boolean(returnedFundCode && returnedFundCode !== requestedFundCode);
      const der = fd.fund_derived || {};
      // 基金元数据（零额外 HTTP 成本，API 已返回）
      const typeDesc = fd.type_desc || '';
      const riskLevel = fd.risk_level || '';
      const totShare = fd.totshare || '';
      const manager = fd.manager_name || '';
      // 最大回撤（从 sec_header_base_data 提取）
      const secData = fd.sec_header_base_data || [];
      const maxDrawdown = secData.find(d => d.data_name?.includes('回撤'))?.data_value_str || '';
      const fundSize = secData.find(d => d.data_name?.includes('规模'))?.data_value_str || totShare;
      // 费率
      const rates = fd.fund_rates || {};
      const subFeeRaw = rates.subscribe_rate;
      const subDiscountRaw = rates.subscribe_discount != null ? rates.subscribe_discount : rates.discount;
      const subFee = subFeeRaw != null ? parseFiniteOrNull(subFeeRaw) : null;
      const subDiscount = subDiscountRaw != null ? parseFiniteOrNull(subDiscountRaw) : 1;
      const invalidRateFields = (subFeeRaw != null && subFee == null) || (subDiscountRaw != null && subDiscount == null);
      const effectiveFee = !invalidRateFields && subFee != null && subDiscount != null
        ? (subFee * subDiscount).toFixed(2) + '%' : '';

      let meta = [];
      if (typeDesc) meta.push(typeDesc);
      if (riskLevel) meta.push('风险' + riskLevel + '/5');
      if (fundSize) meta.push(fundSize.includes('亿') ? fundSize : fundSize + '亿' + (fundSize.includes('亿') ? '' : ''));
      if (manager) meta.push('经理:' + manager);
      if (maxDrawdown) meta.push('最大回撤:' + maxDrawdown);
      if (effectiveFee) meta.push('申购费:' + effectiveFee);
      const metaStr = meta.join(' | ');
      const nav = parseFiniteOrNull(der.unit_nav);
      const navDate = parseConfirmedNavDate(der.end_date) ? der.end_date : null;
      const timing = buildConfirmedNavTiming(navDate, fetchedAt);

      const output = `【基金名称】${fd.fd_name} (${returnedFundCode || requestedFundCode})${identityMismatch ? `（请求代码 ${requestedFundCode} 不匹配）` : ''}
${metaStr ? '【基金概况】' + metaStr + '\n' : ''}【最新确认净值】${nav == null ? 'MISSING' : nav} (确认日: ${navDate || 'MISSING'}；不是盘中实时估值)
【NAV证据时点】navDate=${navDate || 'MISSING'} | observedAt=${timing.observedAt || 'MISSING'} | effectiveAvailableAt=${timing.effectiveAvailableAt || 'MISSING'} | staleAfter=${timing.staleAfter || 'MISSING'}
【近1月】${formatConfirmedPercent(der.nav_grl1m)} | 【近3月】${formatConfirmedPercent(der.nav_grl3m)} | 【近6月】${formatConfirmedPercent(der.nav_grl6m)}
【近1年】${formatConfirmedPercent(der.nav_grl1y)} (同类排名: ${der.srank_l1y || '未知'}) | 【近3年】${formatConfirmedPercent(der.nav_grl3y)} (同类排名: ${der.srank_l3y || '未知'})
【成立以来】${formatConfirmedPercent(der.nav_grbase)}`;
      const missingFields = [!returnedFundCode && 'fundCode', nav == null && 'unitNav', !navDate && 'navDate', !timing.observedAt && 'navObservedAt'].filter(Boolean);
      const status = identityMismatch
        ? 'MISSING'
        : (missingFields.length > 0 || invalidRateFields ? 'DEGRADED' : (timing.isStale ? 'STALE' : 'READY'));
      return {
        output, pendingActions: [], evidence: [createStructuredEvidence({
          status,
          source: 'Danjuan fund profile', sourceKind: 'EXTERNAL', sourceUrl: targetUrl,
          provenance: 'EXTERNAL_API_RESPONSE', fetchedAt, observedAt: timing.observedAt,
          effectiveAvailableAt: timing.effectiveAvailableAt, staleAfter: timing.staleAfter,
          rawOrDerived: 'RAW',
          reason: identityMismatch
            ? 'FUND_CODE_MISMATCH'
            : (invalidRateFields ? 'INVALID_FUND_RATE_FIELDS' : (missingFields.length > 0 ? 'PARTIAL_FUND_SNAPSHOT_FIELDS' : (timing.isStale ? 'CONFIRMED_NAV_STALE' : null))),
          data: {
            fundCode: returnedFundCode || requestedFundCode, requestedFundCode,
            fundName: fd.fd_name || null,
            unitNav: nav, navDate, type: typeDesc || null, riskLevel: riskLevel || null,
            fundSize: fundSize || null, manager: manager || null, subscribeFee: effectiveFee || null,
          },
          evidenceType: timing.observedAt ? 'MARKET_OBSERVATION' : 'NUMERIC', unit: 'NAV_CNY_PER_SHARE', grain: 'fund_confirmed_daily_nav',
          entityRefs: [...new Set([requestedFundCode, returnedFundCode].filter(Boolean))],
          fieldRefs: [
            ...(returnedFundCode ? ['fundCode'] : []),
            ...(nav != null ? ['unitNav'] : []),
            ...(navDate ? ['navDate'] : []),
            ...(timing.observedAt ? ['navObservedAt'] : []),
          ],
          requiredFor: ['PRECISION_TRADE'],
          qualityFlags: [
            ...missingFields.map(missingFieldFlag),
            ...(identityMismatch ? ['FUND_CODE_MISMATCH'] : []),
            ...(invalidRateFields ? ['INVALID_FUND_RATE_FIELDS'] : []),
            ...(timing.isStale ? ['CONFIRMED_NAV_STALE'] : []),
            'NOT_INTRADAY_ESTIMATE',
          ],
        })],
      };
    }
    return createToolSourceError({
      source: 'Danjuan fund profile', reason: 'MISSING_FUND_PROFILE',
      output: '未查询到该基金数据，可能是代码错误或退市。',
    });
  } catch (e) {
    if (ctx.signal?.aborted || e?.name === 'AbortError') throw e;
    console.error('金融API调用失败', e);
    return createToolSourceError({
      source: 'Danjuan fund profile', output: '接口报错；不得用网页搜索结果替代基金净值事实。',
    });
  }
};

// ============================================================================
// 工具 2: 批量基金数据
// ============================================================================
const buildEastmoneyFundProfileUrl = code => (
  `https://fundmobapi.eastmoney.com/FundMNewApi/FundMNNBasicInformation?FCODE=${encodeURIComponent(code)}`
  + '&deviceid=3EA024C2-7F22-408B-95E4-383D38160FB3&plat=Iphone&product=EFund&version=6.3.8'
);

const normalizeEastmoneyFundProfile = (payload, code) => {
  const info = payload?.Datas || payload?.data?.Datas || payload?.data?.baseInfo?.[0] || payload?.baseInfo?.[0];
  if (!info || typeof info !== 'object') return null;
  const sourceCode = String(info.FCODE || info.fundCode || info.CODE || '').trim();
  if (!sourceCode || sourceCode !== code) return null;
  const fundCode = sourceCode;
  const unitNav = info.DWJZ ?? info.unitNav ?? null;
  const navDate = info.FSRQ ?? info.navDate ?? null;
  const parsedNav = parseFiniteOrNull(unitNav);
  if (parsedNav == null || parsedNav <= 0 || parseConfirmedNavDate(navDate) == null) return null;
  const subscribeRate = info.SOURCERATE ?? info.RATE ?? null;
  return {
    fd_code: fundCode,
    fd_name: info.SHORTNAME || info.NAME || null,
    type_desc: info.FTYPE || info.FundType || '',
    risk_level: info.RISKLEVEL || info.RiskLevel || '',
    totshare: info.ENDNAV || info.TOTSHARE || '',
    fund_derived: {
      unit_nav: unitNav,
      end_date: navDate,
      nav_grl1m: info.SYL_Z ?? null,
      nav_grl1y: info.SYL_Y ?? null,
    },
    fund_rates: {
      subscribe_rate: subscribeRate == null ? null : String(subscribeRate).replace(/%$/, ''),
    },
  };
};

const hasCompleteFundSnapshot = (actualData, expectedFundCode = '') => {
  const derived = actualData?.data?.fund_derived;
  const returnedFundCode = String(actualData?.data?.fd_code || '').trim();
  const expectedCode = String(expectedFundCode || '').trim();
  if (!returnedFundCode || !expectedCode || returnedFundCode !== expectedCode) return false;
  const nav = parseFiniteOrNull(derived?.unit_nav);
  return nav != null && nav > 0
    && parseConfirmedNavDate(derived?.end_date) != null;
};

const fetchBatchFundProfile = async (ctx, code) => {
  const normalizedCode = String(code || '').trim();
  if (!/^\d{6}$/.test(normalizedCode)) {
    return { code: normalizedCode, success: false, failureReason: 'INVALID_FUND_CODE' };
  }
  const fundCode = normalizedCode;
  const danjuanUrl = `https://danjuanfunds.com/djapi/fund/${fundCode}`;
  try {
    const { data: actualData } = await fetchJsonWithProxyFallback(ctx.settings, danjuanUrl, { signal: ctx.signal });
    if (hasCompleteFundSnapshot(actualData, fundCode)) return { code: fundCode, actualData, success: true, source: 'Danjuan fund profile', sourceUrl: danjuanUrl };
  } catch (error) {
    throwIfCancelled(ctx, error);
  }

  const eastmoneyUrl = buildEastmoneyFundProfileUrl(fundCode);
  try {
    const { data: payload } = await fetchJsonWithProxyFallback(ctx.settings, eastmoneyUrl, { signal: ctx.signal });
    const normalized = normalizeEastmoneyFundProfile(payload, fundCode);
    if (normalized) return {
      code: fundCode, actualData: { data: normalized }, success: true,
      source: 'Eastmoney fund profile', sourceUrl: eastmoneyUrl,
    };
    return { code: fundCode, success: false, failureReason: 'SOURCE_NO_COVERAGE' };
  } catch (error) {
    throwIfCancelled(ctx, error);
    return { code: fundCode, success: false, failureReason: 'SOURCE_FETCH_ERROR' };
  }
};

const handleGetBatchFundData = async (ctx) => {
  const fetchedAt = evidenceNow();
  try {
    const promises = (ctx.args.fundCodes || []).map(code => fetchBatchFundProfile(ctx, code));
    const results = await Promise.all(promises);
    let output = `【批量基金最新确认净值】\n来源：蛋卷基金公开接口；单只失败时切换东方财富 FundMNNBasicInformation；抓取时间：${fetchedAt}\n`;
    const evidence = [];
    results.forEach(item => {
      if (item.success && item.actualData?.data) {
        const fd = item.actualData.data;
        const der = fd.fund_derived || {};
        const typeDesc = fd.type_desc || '';
        const riskLevel = fd.risk_level || '';
        const totShare = fd.totshare || '';
        const secData = fd.sec_header_base_data || [];
        const maxDrawdown = secData.find(d => d.data_name?.includes('回撤'))?.data_value_str || '';
        const rates = fd.fund_rates || {};
        const subFeeRaw = rates.subscribe_rate;
        const subDiscountRaw = rates.subscribe_discount != null ? rates.subscribe_discount : rates.discount;
        const subFee = subFeeRaw != null ? parseFiniteOrNull(subFeeRaw) : null;
        const subDiscount = subDiscountRaw != null ? parseFiniteOrNull(subDiscountRaw) : 1;
        const invalidRateFields = (subFeeRaw != null && subFee == null) || (subDiscountRaw != null && subDiscount == null);
        const effectiveFee = !invalidRateFields && subFee != null && subDiscount != null
          ? (subFee * subDiscount).toFixed(2) + '%' : '';
        const meta = [typeDesc, riskLevel ? 'R' + riskLevel : '', totShare, maxDrawdown, effectiveFee ? `申购费${effectiveFee}` : ''].filter(Boolean).join(' | ');
        const nav = parseFiniteOrNull(der.unit_nav);
        const navDate = parseConfirmedNavDate(der.end_date) ? der.end_date : null;
        const timing = buildConfirmedNavTiming(navDate, fetchedAt);
        const entityRefs = [...new Set([fd.fd_code, item.code]
          .map(value => String(value || '').trim())
          .filter(Boolean))];
        const fieldRefs = [
          ...(fd.fd_name ? ['fundName'] : []),
          ...(nav != null ? ['unitNav'] : []),
          ...(navDate ? ['navDate'] : []),
          ...(timing.observedAt ? ['navObservedAt'] : []),
          ...(effectiveFee ? ['subscribeFee'] : []),
        ];
        output += `- ${fd.fd_name}(${fd.fd_code}) | ${meta} | 最新确认净值 ${nav == null ? 'MISSING' : nav} (确认日: ${navDate || 'MISSING'}；非盘中实时估值${timing.isStale ? '；数据已过期' : ''}) | 近1月 ${formatConfirmedPercent(der.nav_grl1m)} | 近1年 ${formatConfirmedPercent(der.nav_grl1y)}\n`;
        const sourceUrl = item.sourceUrl || `https://danjuanfunds.com/djapi/fund/${item.code}`;
        const missingFields = [nav == null && 'unitNav', !navDate && 'navDate', !timing.observedAt && 'navObservedAt'].filter(Boolean);
        const status = missingFields.length > 0 || invalidRateFields ? 'DEGRADED' : (timing.isStale ? 'STALE' : 'READY');
        evidence.push(createStructuredEvidence({
          status,
          source: item.source || 'Danjuan fund profile', sourceKind: 'EXTERNAL', sourceUrl,
          provenance: 'EXTERNAL_API_RESPONSE', fetchedAt, observedAt: timing.observedAt,
          effectiveAvailableAt: timing.effectiveAvailableAt, staleAfter: timing.staleAfter,
          rawOrDerived: 'RAW',
          reason: invalidRateFields ? 'INVALID_FUND_RATE_FIELDS' : (missingFields.length > 0 ? 'PARTIAL_FUND_SNAPSHOT_FIELDS' : (timing.isStale ? 'CONFIRMED_NAV_STALE' : null)),
          data: { fundCode: fd.fd_code || item.code, fundName: fd.fd_name || null, unitNav: nav, navDate, subscribeFee: effectiveFee || null },
          entityRefs, fieldRefs,
          evidenceType: timing.observedAt ? 'MARKET_OBSERVATION' : 'NUMERIC',
          unit: 'NAV_CNY_PER_SHARE', grain: 'fund_confirmed_daily_nav',
          requiredFor: ['PRECISION_TRADE'],
          qualityFlags: [
            ...missingFields.map(missingFieldFlag),
            ...(invalidRateFields ? ['INVALID_FUND_RATE_FIELDS'] : []),
            ...(timing.isStale ? ['CONFIRMED_NAV_STALE'] : []),
            'NOT_INTRADAY_ESTIMATE',
          ],
        }));
      } else {
        output += `- 代码 ${item.code}: 数据抓取失败、代码错误或已退市。\n`;
        evidence.push(createStructuredEvidence({
          status: 'MISSING', source: 'Danjuan + Eastmoney fund profile', sourceKind: 'EXTERNAL',
          sourceUrl: `https://fundmobapi.eastmoney.com/FundMNewApi/FundMNNBasicInformation?FCODE=${encodeURIComponent(item.code)}`,
          provenance: 'EXTERNAL_API_RESPONSE', fetchedAt, rawOrDerived: 'RAW',
          reason: item.failureReason || 'SOURCE_NO_COVERAGE', data: { fundCode: item.code },
          entityRefs: [String(item.code || '').trim()].filter(Boolean),
          evidenceType: 'NUMERIC', unit: 'declared_per_field', grain: 'fund_daily_snapshot',
          requiredFor: ['PRECISION_TRADE'],
          qualityFlags: [item.failureReason || 'SOURCE_NO_COVERAGE'],
        }));
      }
    });
    return { output, pendingActions: [], evidence };
  } catch (e) {
    if (ctx.signal?.aborted || e?.name === 'AbortError') throw e;
    console.warn('[批量基金数据] 数据源处理失败:', e);
    return createToolSourceError({ source: 'Danjuan fund profiles', output: '批量查询异常；不得用模型记忆补齐基金净值。' });
  }
};

// ============================================================================
// 工具 3: 历史净值序列
// ============================================================================
const handleGetFundHistoryData = async (ctx) => {
  const fetchedAt = evidenceNow();
  const targetUrl = `https://api.fund.eastmoney.com/f10/lsjz?fundCode=${ctx.args.fundCode}&pageIndex=1&pageSize=30`;
  try {
    const { data: actualData } = await fetchJsonWithProxyFallback(ctx.settings, targetUrl, { signal: ctx.signal });
    if (Array.isArray(actualData?.Data?.LSJZList)) {
      const list = [...actualData.Data.LSJZList].reverse();
      const normalized = normalizeHistoricalNavRows(list);
      const fullDates = normalized.rows.map(item => item.date);
      const dates = fullDates.map(date => date.substring(5));
      const navs = normalized.rows.map(item => item.valid ? item.value : null);
      const latestNavDate = normalized.validRows.at(-1)?.date || null;
      const timing = buildConfirmedNavTiming(latestNavDate, fetchedAt);
      const noValidRows = normalized.validRows.length === 0;
      const hasInvalidFields = !latestNavDate || !timing.observedAt || normalized.invalidCount > 0;
      const status = noValidRows ? 'MISSING' : (hasInvalidFields ? 'DEGRADED' : (timing.isStale ? 'STALE' : 'READY'));
      return {
        output: `【近30个交易日的确认净值序列】\n来源：东方财富基金净值接口；抓取时间：${fetchedAt}；最新确认日：${latestNavDate || '未知'}${timing.isStale ? '；数据已过期' : ''}\n日期序列: [${dates.join(',')}]\n净值序列: [${navs.join(',')}]\n注：为已确认日净值，不是盘中实时估值。`,
        pendingActions: [],
        evidence: [createStructuredEvidence({
          status,
          source: 'Eastmoney fund NAV history', sourceKind: 'EXTERNAL', sourceUrl: targetUrl,
          provenance: 'EXTERNAL_API_RESPONSE', fetchedAt, observedAt: timing.observedAt,
          effectiveAvailableAt: timing.effectiveAvailableAt, staleAfter: timing.staleAfter,
          rawOrDerived: 'RAW',
          reason: noValidRows ? 'MISSING_NAV_HISTORY' : (hasInvalidFields ? 'INVALID_NAV_HISTORY_FIELDS' : (timing.isStale ? 'CONFIRMED_NAV_STALE' : null)),
          data: { fundCode: ctx.args.fundCode, dates: fullDates, navs: navs.map(value => Number.isFinite(value) ? value : null) },
          evidenceType: timing.observedAt ? 'MARKET_OBSERVATION' : 'NUMERIC',
          unit: 'NAV_CNY_PER_SHARE', grain: 'fund_confirmed_daily_nav_series',
          entityRefs: [String(ctx.args.fundCode || '').trim()].filter(Boolean),
          fieldRefs: ['fundCode', 'dates', 'navs', ...(timing.observedAt ? ['observedAt'] : [])],
          requiredFor: ['PRECISION_TRADE'],
          qualityFlags: [
            ...(noValidRows ? ['MISSING_NAV_HISTORY'] : []),
            ...(!noValidRows && hasInvalidFields ? ['INVALID_NAV_HISTORY_FIELDS'] : []),
            ...(timing.isStale ? ['CONFIRMED_NAV_STALE'] : []),
            'NOT_INTRADAY_ESTIMATE',
          ],
        })],
      };
    }
    return createToolSourceError({ source: 'Eastmoney fund NAV history', reason: 'MISSING_NAV_HISTORY', output: '获取历史净值失败，请告知用户无法画图。' });
  } catch (e) {
    if (ctx.signal?.aborted || e?.name === 'AbortError') throw e;
    console.warn('[基金历史净值] 数据源处理失败:', e);
    return createToolSourceError({ source: 'Eastmoney fund NAV history', output: '时序接口报错，停止尝试画图。' });
  }
};

// ============================================================================
// 工具 4: 多基金横向对比
// ============================================================================
const handleGetFundComparison = async (ctx) => {
  const fetchedAt = evidenceNow();
  const fundCodes = (ctx.args.fundCodes || []).slice(0, 5);
  if (fundCodes.length < 2) return createToolSourceError({
    source: 'fund comparison input', reason: 'INSUFFICIENT_FUND_CODES', output: '至少需要2只基金代码才能对比。',
  });
  try {
    const fundDataList = await Promise.all(fundCodes.map(async (code) => {
      const targetUrl = `https://danjuanfunds.com/djapi/fund/${code}`;
      try {
        const { data: actualData } = await fetchJsonWithProxyFallback(ctx.settings, targetUrl, { signal: ctx.signal });
        if (!actualData?.data) return null;
        const d = actualData.data;
        const returnedFundCode = String(d.fd_code || '').trim();
        if (!returnedFundCode || returnedFundCode !== String(code || '').trim()) return null;
        const der = d.fund_derived || {};
        const rates = d.fund_rates || {};
        const shareStr = d.totshare == null ? '' : String(d.totshare);
        const shareYi = parseFiniteOrNull(shareStr.replace(/[^0-9.]/g, ''));
        const nav = parseFiniteOrNull(der.unit_nav);
        const subRateRaw = rates.subscribe_rate;
        const discountRaw = rates.subscribe_discount != null ? rates.subscribe_discount : rates.discount;
        const subRate = subRateRaw != null ? parseFiniteOrNull(subRateRaw) : null;
        const discount = discountRaw != null ? parseFiniteOrNull(discountRaw) : 1;
        const invalidRateFields = (subRateRaw != null && subRate == null) || (discountRaw != null && discount == null);
        const typeDesc = d.type_desc || '';
        let mgmtFee = '~1.50%';
        if (typeDesc.includes('货币')) mgmtFee = '~0.25%';
        else if (typeDesc.includes('债') || typeDesc.includes('固收')) mgmtFee = '~0.60%';
        else if (typeDesc.includes('指数') || typeDesc.includes('ETF') || typeDesc.includes('联接')) mgmtFee = '~0.50%';
        else if (typeDesc.includes('混合') && !typeDesc.includes('偏股')) mgmtFee = '~1.20%';
        return {
          code, name: d.fd_name || null, type: typeDesc || null,
          navDate: parseConfirmedNavDate(der.end_date) ? der.end_date : null,
          nav,
          returns: {
            m1: parseFiniteOrNull(der.nav_grl1m), m3: parseFiniteOrNull(der.nav_grl3m),
            m6: parseFiniteOrNull(der.nav_grl6m), y1: parseFiniteOrNull(der.nav_grl1y),
            y3: parseFiniteOrNull(der.nav_grl3y), base: parseFiniteOrNull(der.nav_grbase),
          },
          rank: { y1: der.srank_l1y || 'N/A', y3: der.srank_l3y || 'N/A' },
          manager: d.manager_name || 'N/A', company: d.trup_name || 'N/A',
          foundDate: d.found_date || 'N/A', riskLevel: d.risk_level || 'N/A',
          subscribeFee: !invalidRateFields && subRate != null && discount != null ? (subRate * discount).toFixed(2)+'%' : 'N/A',
          invalidRateFields,
          mgmtFee,
          size: nav != null && shareYi != null ? ((shareYi * nav).toFixed(2) + '亿') : 'N/A',
          fundSize: actualData?.data?.sec_header_base_data?.find(d => d.data_name?.includes('规模'))?.data_value_str || '',
        };
      } catch (error) {
        throwIfCancelled(ctx, error);
        return null;
      }
    }));
    const validFunds = fundDataList.filter(Boolean);
    if (validFunds.length < 2) return createToolSourceError({
      source: 'fund comparison sources', reason: 'INSUFFICIENT_VALID_FUND_PROFILES', output: '至少需要2只有效基金数据才能对比。',
    });
    const formatValue = value => value == null ? '--' : String(value);
    const formatPct = value => value == null ? '--' : `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
    let output = `${formatResultProvenance(RESULT_PROVENANCE.PROGRAM_PRECOMPUTED)}\n【多基金横向对比报告】\n\n`;
    const cols = validFunds.map(f => (f.name||'').length > 10 ? f.name.substring(0,9)+'..' : f.name).join(' | ');
    output += `指标 | ${cols}\n---|---|---\n代码 | ${validFunds.map(f=>f.code).join(' | ')}\n`;
    output += `类型 | ${validFunds.map(f=>f.type).join(' | ')}\n基金经理 | ${validFunds.map(f=>f.manager).join(' | ')}\n`;
    output += `最新净值 | ${validFunds.map(f=>formatValue(f.nav)).join(' | ')}\n`;
    output += `净值日期 | ${validFunds.map(f=>formatValue(f.navDate)).join(' | ')}\n`;
    output += `近1月 | ${validFunds.map(f=>formatPct(f.returns.m1)).join(' | ')}\n`;
    output += `近3月 | ${validFunds.map(f=>formatPct(f.returns.m3)).join(' | ')}\n`;
    output += `近6月 | ${validFunds.map(f=>formatPct(f.returns.m6)).join(' | ')}\n`;
    output += `近1年 | ${validFunds.map(f=>formatPct(f.returns.y1)).join(' | ')}\n`;
    output += `近3年 | ${validFunds.map(f=>formatPct(f.returns.y3)).join(' | ')}\n`;
    output += `申购费率 | ${validFunds.map(f=>f.subscribeFee).join(' | ')}\n`;

    const histories = new Map(await Promise.all(validFunds.map(async fund => {
      try {
        const targetUrl = `https://api.fund.eastmoney.com/f10/lsjz?fundCode=${fund.code}&pageIndex=1&pageSize=30`;
        const { data: actualData } = await fetchJsonWithProxyFallback(ctx.settings, targetUrl, { signal: ctx.signal });
        const normalized = normalizeHistoricalNavRows(actualData?.Data?.LSJZList || []);
        return [fund.code, {
          rows: normalized.validRows.map(item => ({ date: item.date, value: item.value })),
          invalidCount: normalized.invalidCount,
        }];
      } catch (error) {
        throwIfCancelled(ctx, error);
        return [fund.code, { rows: [], invalidCount: 0 }];
      }
    })));
    const correlationCache = new Map();
    const correlationRecords = [];
    const getCorrelation = (leftCode, rightCode) => {
      const key = [leftCode, rightCode].sort().join(':');
      if (!correlationCache.has(key)) {
        const leftHistory = histories.get(leftCode) || { rows: [], invalidCount: 0 };
        const rightHistory = histories.get(rightCode) || { rows: [], invalidCount: 0 };
        const aligned = buildAlignedReturnSeries(leftHistory.rows, rightHistory.rows, { minSamples: 20 });
        const correlation = calculatePearsonCorrelation(aligned, { minSamples: 20 });
        const hasInvalidHistoryFields = leftHistory.invalidCount > 0 || rightHistory.invalidCount > 0;
        correlationCache.set(key, {
          ...correlation,
          status: hasInvalidHistoryFields && correlation.status === 'READY' ? 'DEGRADED' : correlation.status,
          reason: hasInvalidHistoryFields && correlation.value != null
            ? 'INVALID_NAV_HISTORY_FIELDS'
            : correlation.reason,
          qualityFlags: [
            ...(correlation.qualityFlags || []),
            ...(hasInvalidHistoryFields ? ['INVALID_NAV_HISTORY_FIELDS'] : []),
          ],
        });
      }
      return correlationCache.get(key);
    };
    output += '\n【日期对齐收益率相关性矩阵】\n';
    output += `代码 | ${validFunds.map(fund => fund.code).join(' | ')}\n`;
    output += `---|${validFunds.map(() => '---').join('|')}\n`;
    for (const rowFund of validFunds) {
      const cells = validFunds.map(columnFund => {
        if (rowFund.code === columnFund.code) {
          const history = histories.get(rowFund.code) || { rows: [], invalidCount: 0 };
          const sampleSize = priceLevelsToReturns(history.rows, { minSamples: 1 }).sampleSize;
          return sampleSize >= 20
            ? `1.000 (样本=${sampleSize})`
            : `MISSING(INSUFFICIENT_SAMPLES,样本=${sampleSize})`;
        }
        const correlation = getCorrelation(rowFund.code, columnFund.code);
        correlationRecords.push({ leftCode: rowFund.code, rightCode: columnFund.code, ...correlation });
        return correlation.value == null
          ? `MISSING(${correlation.reason},样本=${correlation.sampleSize})`
          : `${correlation.value.toFixed(3)} (样本=${correlation.sampleSize},截至=${correlation.asOf})`;
      });
      output += `${rowFund.code} | ${cells.join(' | ')}\n`;
    }
    output += '\n【其他未经验证基金风险派生判断：DISABLED】\n原因：尚未完成兼容基准合同和经测试的回撤逻辑。\n仍可读取：基金基础资料、最新净值、阶段表现、费率和达到样本门槛的日期对齐收益率相关性。\n恢复条件：只有完成兼容基准和风险算法验证后才能恢复。\n';
    const historyUrl = 'https://api.fund.eastmoney.com/f10/lsjz?fundCode={fundCode}';
    const profileEvidence = validFunds.map(fund => {
      const timing = buildConfirmedNavTiming(fund.navDate, fetchedAt);
      const missingProfileFields = [fund.nav == null && 'UNIT_NAV', !fund.navDate && 'NAV_DATE', !timing.observedAt && 'NAV_OBSERVED_AT'].filter(Boolean);
      const status = missingProfileFields.length > 0 || fund.invalidRateFields ? 'DEGRADED' : (timing.isStale ? 'STALE' : 'READY');
      return createStructuredEvidence({
        status,
        source: 'Danjuan fund profile', sourceKind: 'EXTERNAL',
        sourceUrl: `https://danjuanfunds.com/djapi/fund/${fund.code}`,
        provenance: 'EXTERNAL_API_RESPONSE', fetchedAt, observedAt: timing.observedAt,
        effectiveAvailableAt: timing.effectiveAvailableAt, staleAfter: timing.staleAfter, rawOrDerived: 'RAW',
        data: fund, evidenceType: timing.observedAt ? 'MARKET_OBSERVATION' : 'NUMERIC', unit: 'mixed_fund_profile_units', grain: 'fund_snapshot',
        entityRefs: [fund.code], fieldRefs: ['fundCode', 'nav', 'navDate', 'returns'], requiredFor: [],
        reason: fund.invalidRateFields ? 'INVALID_FUND_RATE_FIELDS' : (missingProfileFields.length > 0 ? 'PARTIAL_FUND_PROFILE_FIELDS' : (timing.isStale ? 'CONFIRMED_NAV_STALE' : null)),
        qualityFlags: ['MIXED_UNITS_DECLARED', ...missingProfileFields.map(field => `MISSING_${field}`), ...(fund.invalidRateFields ? ['INVALID_FUND_RATE_FIELDS'] : []), ...(timing.isStale ? ['CONFIRMED_NAV_STALE'] : [])],
      });
    });
    const validCorrelations = correlationRecords.filter(item => item.value != null);
    const hasInvalidHistoryFields = [...histories.values()].some(history => history.invalidCount > 0);
    const correlationAsOf = [...new Set(validCorrelations.map(item => item.asOf).filter(Boolean))].sort().at(-1) || null;
    const correlationTiming = buildConfirmedNavTiming(correlationAsOf, fetchedAt);
    const correlationStatus = validCorrelations.length === 0
      ? 'MISSING'
      : (!correlationTiming.observedAt
        ? 'DEGRADED'
        : (correlationTiming.isStale ? 'STALE' : (hasInvalidHistoryFields ? 'DEGRADED' : 'READY')));
    const correlationEvidence = createStructuredEvidence({
      status: correlationStatus,
      source: 'Eastmoney fund NAV histories', sourceKind: 'EXTERNAL', sourceUrl: historyUrl,
      provenance: 'PROGRAM_PRECOMPUTED', fetchedAt, observedAt: correlationTiming.observedAt,
      effectiveAvailableAt: correlationTiming.effectiveAvailableAt, staleAfter: correlationTiming.staleAfter,
      rawOrDerived: 'DERIVED',
      reason: !correlationTiming.observedAt
        ? 'MISSING_CORRELATION_OBSERVED_AT'
        : (correlationTiming.isStale
          ? 'CORRELATION_STALE'
          : (hasInvalidHistoryFields
            ? 'INVALID_NAV_HISTORY_FIELDS'
            : (validCorrelations.length > 0 ? null : 'INSUFFICIENT_ALIGNED_RETURN_SAMPLES'))),
      data: correlationRecords, evidenceType: 'NUMERIC', unit: 'pearson_coefficient', grain: 'daily_return_pair',
      methodVersion: 'pearson-aligned-returns.v1', inputRefs: validFunds.map(fund => `${historyUrl}:${fund.code}`),
      entityRefs: validFunds.map(fund => fund.code), fieldRefs: ['leftCode', 'rightCode', 'value', 'sampleSize', 'asOf'], requiredFor: [],
      qualityFlags: [
        ...(validCorrelations.length > 0 ? [] : ['INSUFFICIENT_SAMPLES']),
        ...(hasInvalidHistoryFields ? ['INVALID_NAV_HISTORY_FIELDS'] : []),
        ...(correlationTiming.isStale ? ['CORRELATION_STALE'] : []),
        ...(!correlationTiming.observedAt ? ['MISSING_CORRELATION_OBSERVED_AT'] : []),
      ],
    });
    return { output, pendingActions: [], evidence: [...profileEvidence, correlationEvidence] };
  } catch (e) {
    if (ctx.signal?.aborted || e?.name === 'AbortError') throw e;
    console.warn('[基金对比] 数据源处理失败:', e);
    return createToolSourceError({ source: 'fund comparison sources' });
  }
};

// ============================================================================
// 工具 5: 财经快讯
// ============================================================================
const handleGetFinancialNews = async (ctx) => {
  try {
    const topic = ctx.args.topic || 'market';
    const { source, fetchedAt: newsFetchedAt, items, actionableClusters = [] } = await fetchFinancialNews(ctx.settings, topic, 12, ctx.signal);
    if (items.length === 0) return {
      output: '新浪财经快讯API暂不可用。请改用搜索工具获取资讯。',
      pendingActions: [],
      evidence: [createStructuredEvidence({
        status: 'MISSING', source: source || 'financial news sources',
        provenance: 'TOOL_HANDLER_EMPTY_RESULT', fetchedAt: newsFetchedAt || evidenceNow(),
        observedAt: null, effectiveAvailableAt: newsFetchedAt || evidenceNow(), staleAfter: null,
        rawOrDerived: 'RAW', reason: 'NO_NEWS_RESULTS', data: { topic, itemCount: 0 },
        evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'news_item',
        entityRefs: [], fieldRefs: ['topic', 'itemCount'], requiredFor: [], inputRefs: ['financial-news'],
        qualityFlags: ['NO_NEWS_RESULTS'],
      })],
    };
    const formatted = items.map(n => {
      const provenance = '  来源=' + (n.source || '未知') + ' | 等级=' + (n.sourceTier || 'context')
        + ' | 证据形态=' + (n.evidenceForm || 'SYNDICATED_OR_UNKNOWN')
        + ' | URL=' + (n.url || '缺失') + ' | 发布=' + (n.publishedAt || '未知')
        + ' | 首次观测=' + (n.firstSeenAt || '未知') + ' | 有效至=' + (n.expiresAt || '未知');
      const searchBoundary = n.evidenceForm === 'SEARCH_SUMMARY'
        ? '  边界=搜索摘要，不是原始公告/官方文档'
        : '';
      const eligibility = '  事件证据=' + (n.evidenceEligible ? '可用于风险许可（仍需说明影响链路）' : '仅背景，不可单独改变许可');
      return '【' + (n.time || '未知时间') + '】' + n.title + '\n'
        + (n.content ? '  > ' + n.content.substring(0, 200) + '\n' : '') + provenance + '\n' + searchBoundary + '\n' + eligibility;
    }).join('\n\n');
    const clusterText = actionableClusters.length > 0
      ? '\n可复核事件簇：' + actionableClusters.join(', ')
      : '\n无满足来源门槛的事件簇；以上仅作背景。';
    const output = '[系统物理防伪探针] 现在的真实时间是 ' + ctx.fullDateTimeStr + '。以上为' + source + '结构化资讯；新闻不得替代价格、估值或广度数据。\n\n' + formatted + clusterText;
    const evidence = items.map(item => createStructuredEvidence({
      status: item.evidenceEligible && item.evidenceForm !== 'SEARCH_SUMMARY' ? 'READY' : 'DEGRADED',
      source: item.domain || item.source || 'UNKNOWN',
      ...(item.url ? { sourceKind: 'EXTERNAL', sourceUrl: item.url } : {}),
      provenance: item.evidenceForm || 'SYNDICATED_OR_UNKNOWN',
      fetchedAt: newsFetchedAt || item.firstSeenAt || evidenceNow(),
      observedAt: item.publishedAt || null, publishedAt: item.publishedAt || null,
      effectiveAvailableAt: item.firstSeenAt || newsFetchedAt || evidenceNow(),
      staleAfter: item.expiresAt || null, expiresAt: item.expiresAt || null,
      rawOrDerived: 'RAW', reason: item.evidenceEligible ? null : 'NEWS_CONTEXT_ONLY',
      data: {
        title: item.title, content: item.content, publisherDomain: item.domain,
        retrievalProvider: item.source, retrievalMode: item.evidenceForm,
        originalDocumentVerified: item.evidenceForm === 'DIRECT_SOURCE_DOCUMENT',
        eventCluster: item.eventCluster, firstSeenAt: item.firstSeenAt, publishedAt: item.publishedAt,
        url: item.url, expiresAt: item.expiresAt,
      },
      evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'news_item',
      entityRefs: [item.eventCluster, item.domain].filter(Boolean),
      fieldRefs: ['title', 'content', 'publishedAt', 'url', 'sourceTier', 'evidenceForm', 'firstSeenAt', 'expiresAt'],
      requiredFor: [], inputRefs: [item.url || `news:${item.eventCluster}`], qualityFlags: item.qualityFlags || [],
    }));
    return { output, pendingActions: [], evidence };
  } catch (e) {
    if (ctx.signal?.aborted || e?.name === 'AbortError') throw e;
    console.warn('[财经快讯] 数据源处理失败:', e);
    return createToolSourceError({ source: 'financial news sources', output: '财经快讯接口异常；请改用搜索工具获取资讯。' });
  }
};

// ============================================================================
// 工具 6: 搜索工具 (google_macro_search / tavily_news_search / exa_research)
// ============================================================================
const handleSearchTools = async (ctx) => {
  const fetchedAt = evidenceNow();
  const providerContracts = {
    Serper: { source: 'Google Search via Serper', sourceUrl: 'https://google.serper.dev/search' },
    Tavily: { source: 'Tavily search', sourceUrl: 'https://api.tavily.com/search' },
    Exa: { source: 'Exa search', sourceUrl: 'https://api.exa.ai/search' },
  };
  try {
    const toolName = ctx.toolName;
    let rawQuery = (ctx.args.query || '').trim();
    let finalQuery = rawQuery.replace(/202\d年/g,'').replace(/\d{1,2}月\d{1,2}日/g,'').replace(/今天|今日|昨天|最新|近期/g,'').trim();
    const primaryProvider = {
      google_macro_search: 'Serper',
      tavily_news_search: 'Tavily',
      exa_research: 'Exa',
    }[toolName];
    const primaryKey = {
      google_macro_search: ctx.settings.serperApiKey,
      tavily_news_search: ctx.settings.tavilyApiKey,
      exa_research: ctx.settings.exaApiKey,
    }[toolName];
    const providerName = primaryKey ? primaryProvider : (ctx.settings.serperApiKey ? 'Serper' : primaryProvider);
    const providerContract = providerContracts[providerName] || providerContracts.Serper;
    if (!primaryKey && !ctx.settings.serperApiKey) {
      return {
        output: '未配置搜索服务密钥；请先配置对应 Provider 后再检索。',
        pendingActions: [],
        evidence: [createStructuredEvidence({
          status: 'MISSING', source: providerContract.source, sourceKind: 'EXTERNAL', sourceUrl: providerContract.sourceUrl,
          provenance: 'SEARCH_PROVIDER_CONFIG', fetchedAt, effectiveAvailableAt: fetchedAt,
          observedAt: null, staleAfter: null,
          rawOrDerived: 'RAW', reason: 'MISSING_SEARCH_PROVIDER_KEY',
          data: { provider: providerName, query: finalQuery, summary: null, originalDocumentVerified: false },
          evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'search_summary', entityRefs: [],
          fieldRefs: ['provider', 'query', 'summary', 'originalDocumentVerified'], requiredFor: [],
          inputRefs: [providerContract.sourceUrl], qualityFlags: ['MISSING_SEARCH_PROVIDER_KEY'],
        })],
      };
    }
    let searchRes = '';
    if (toolName === 'google_macro_search') {
      const tr = ctx.args.timeRange || 'qdr:w';
      searchRes = await fetchSerperSearch(ctx.settings.serperApiKey, finalQuery + ' (site:cls.cn OR site:wallstreetcn.com OR site:jin10.com OR site:yicai.com)', tr, ctx.settings.searchResultCount, ctx.settings, ctx.signal);
    } else if (toolName === 'tavily_news_search') {
      const recency = ctx.args.recency || 'd1';
      if (!/快讯|突发|政策|新闻|异动/.test(finalQuery)) finalQuery += ' 最新消息';
      searchRes = await fetchTavilySearch(ctx.settings.tavilyApiKey, finalQuery, 'news', ctx.settings, recency, ctx.settings.searchResultCount, ctx.signal);
    } else if (toolName === 'exa_research') {
      if (!/研报|分析|解读|展望|策略|报告/.test(finalQuery)) finalQuery += ' 研报 分析 展望';
      searchRes = await fetchExaSearch(ctx.settings.exaApiKey, finalQuery, ctx.settings, 2, ctx.signal);
    }
    if (!searchRes && ctx.settings.serperApiKey && toolName !== 'google_macro_search') {
      searchRes = await fetchSerperSearch(ctx.settings.serperApiKey, finalQuery + ' (site:cls.cn OR site:wallstreetcn.com OR site:stcn.com)', 'qdr:w', ctx.settings.searchResultCount, ctx.settings, ctx.signal);
    }
    const resolvedProvider = searchRes && !primaryKey && ctx.settings.serperApiKey ? 'Serper' : providerName;
    const resolvedContract = providerContracts[resolvedProvider] || providerContract;
    const timeWarning = '[系统物理防伪探针] 现在的真实时间是 ' + ctx.fullDateTimeStr + '。请严格核对以下搜索结果中的【发布时间】！\n\n';
    const output = searchRes ? (timeWarning + searchRes) : '未检索到精确数据。请使用专用API工具获取数据。';
    return {
      output, pendingActions: [], evidence: [createStructuredEvidence({
        status: searchRes ? 'DEGRADED' : 'MISSING',
        source: resolvedContract.source, sourceKind: 'EXTERNAL', sourceUrl: resolvedContract.sourceUrl,
        provenance: 'SEARCH_SUMMARY', fetchedAt, effectiveAvailableAt: fetchedAt,
        observedAt: null, staleAfter: null,
        rawOrDerived: 'RAW', reason: searchRes ? 'UNSTRUCTURED_SEARCH_SUMMARY_NOT_ORIGINAL_DOCUMENT' : 'MISSING_SEARCH_RESULTS',
        data: { provider: resolvedProvider, query: finalQuery, summary: searchRes || null, originalDocumentVerified: false },
        evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'search_summary', entityRefs: [],
        fieldRefs: ['provider', 'query', 'summary', 'originalDocumentVerified'], requiredFor: [],
        inputRefs: [resolvedContract.sourceUrl], qualityFlags: [searchRes ? 'SEARCH_SUMMARY_NOT_ORIGINAL_DOCUMENT' : 'MISSING_SEARCH_RESULTS'],
      })],
    };
  } catch (e) {
    if (ctx.signal?.aborted || e?.name === 'AbortError') throw e;
    console.warn('[搜索工具] 数据源处理失败:', e);
    return createToolSourceError({ source: 'search provider', output: '搜索接口异常，请尝试用专用API工具替代搜索。' });
  }
};

// ============================================================================
// ============================================================================
// 指标计算器 — 当前仅保留已验证的 MA / ATR / RSI
// ============================================================================
function calcEMA(values, period) {
  if (values.length < period) return values.length > 0 ? values.reduce((a,b)=>a+b,0)/values.length : 0;
  const k = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) ema = values[i] * k + ema * (1 - k);
  return ema;
}

function calcSMA(klineData, period) {
  if (klineData.length < period) return null;
  const closes = klineData.slice(-period).map(item => item.close);
  return closes.reduce((sum, value) => sum + value, 0) / period;
}

function calcATR(klineData, period = 14) {
  if (klineData.length < period + 1) return 0;
  const trs = [];
  for (let i = 1; i < klineData.length; i++) {
    const h = klineData[i].high, l = klineData[i].low, prevC = klineData[i - 1].close;
    trs.push(Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC)));
  }
  const atr = calcEMA(trs, period);
  const lastClose = klineData[klineData.length - 1].close;
  return { atr, atrPct: lastClose > 0 ? (atr / lastClose * 100) : 0 };
}

function calcRSI(klineData, period = 14) {
  if (klineData.length < period + 1) return { rsi: 50 };
  const changes = [];
  for (let i = 1; i < klineData.length; i++) changes.push(klineData[i].close - klineData[i - 1].close);
  let avgGain = 0, avgLoss = 0;
  for (let i = 0; i < period; i++) {
    if (changes[i] > 0) avgGain += changes[i]; else avgLoss += Math.abs(changes[i]);
  }
  avgGain /= period; avgLoss /= period;
  const toRsi = () => {
    if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
    return 100 - 100 / (1 + avgGain / avgLoss);
  };
  const rsiSeq = [{ rsi: toRsi(), date: klineData[period].date }];
  for (let i = period; i < changes.length; i++) {
    if (changes[i] > 0) { avgGain = (avgGain * (period - 1) + changes[i]) / period; avgLoss = (avgLoss * (period - 1)) / period; }
    else { avgGain = (avgGain * (period - 1)) / period; avgLoss = (avgLoss * (period - 1) + Math.abs(changes[i])) / period; }
    rsiSeq.push({ rsi: toRsi(), date: klineData[i + 1].date });
  }
  const last = rsiSeq.length > 0 ? rsiSeq[rsiSeq.length - 1].rsi : 50;
  const recentRSI = rsiSeq.slice(-5).map(r => r.rsi);
  return { rsi: Math.round(last * 10) / 10, recentRSI };
}

// ============================================================================
// 工具 7: 历史K线 (多周期OHLC + 量化指标)
// ============================================================================
const handleGetMarketHistoricalIntraday = async (ctx) => {
  const fetchedAt = evidenceNow();
  try {
    const requestedCode = String(ctx.args.code || '').trim();
    let code = requestedCode.toLowerCase();
    if (/^\d{6}$/.test(code)) code = (code === '000001' || code.startsWith('5')) ? 'sh'+code : 'sz'+code;
    const entityRefs = [...new Set([
      requestedCode,
      code,
      code.replace(/^(sh|sz)/, ''),
    ].filter(Boolean))];
    const period = (ctx.args.period || 'day').toLowerCase();
    const requestedCount = Math.min(ctx.args.count ?? (period === 'day' ? 20 : period === 'week' ? 20 : 12), 250);
    const calculationCount = (period === 'day' || period === 'week')
      ? Math.max(requestedCount, period === 'day' ? 60 : 34)
      : requestedCount;
    const targetUrl = `https://ifzq.gtimg.cn/appstock/app/kline/kline?param=${code},${period},,,${calculationCount},`;
    const klineFetch = await fetchJsonWithHandlerRecovery(ctx, targetUrl, {
      entity: `market-kline:${code}:${period}`,
      fields: ['open', 'close', 'high', 'low', 'volume', 'observedAt'],
      unit: 'price_and_volume_native_units',
      observedAt: 'bar-date-time',
      usage: ['MARKET_PERMISSION', 'PRECISION_TRADE'],
    });
    const { data: resData } = klineFetch;
    const { rows: klineData, adjustment, isEtf } = selectKlineSeries(resData, code, period);
    const periodLabel = { day: '日K', week: '周K', month: '月K' }[period] || `${period}K`;
    const adjustmentLabel = adjustment === 'QFQ' ? 'QFQ前复权' : (adjustment === 'RAW_UNADJUSTED' ? 'RAW未复权(ETF证据降级)' : 'RAW原始');
    let output = `${formatResultProvenance(RESULT_PROVENANCE.PROGRAM_PRECOMPUTED)}\n【${ctx.args.code} ${periodLabel}，共 ${requestedCount} 根】\n调整口径: ${adjustmentLabel}\n`;
    let evidence = [];
    if (klineData && Array.isArray(klineData)) {
      // 解析 K 线
      const parsedBars = [];
      let invalidSourceFields = 0;
      let duplicateDates = 0;
      let unsortedSourceRows = false;
      const seenDates = new Set();
      let previousObservedAt = null;
      for (const day of klineData) {
        const open = parseStrictMarketNumber(day[1]);
        const close = parseStrictMarketNumber(day[2]);
        const high = parseStrictMarketNumber(day[3]);
        const low = parseStrictMarketNumber(day[4]);
        const observedAt = parseMarketBarObservedAt(day[0]);
        const volume = parseStrictMarketNumber(day[5]);
        if ([open, close, high, low, volume, observedAt].some(value => value == null)
          || [open, close, high, low].some(value => value <= 0)
          || volume < 0) {
          invalidSourceFields += 1;
          continue;
        }
        const dateKey = observedAt.slice(0, 10);
        if (seenDates.has(dateKey)) {
          duplicateDates += 1;
          continue;
        }
        if (previousObservedAt && observedAt < previousObservedAt) unsortedSourceRows = true;
        seenDates.add(dateKey);
        previousObservedAt = observedAt;
        parsedBars.push({ date: day[0], open, close, high, low, volume, observedAt });
      }
      parsedBars.sort((left, right) => left.observedAt.localeCompare(right.observedAt));
      const sourceQualityFlags = [
        ...(invalidSourceFields > 0 ? ['INVALID_SOURCE_FIELDS'] : []),
        ...(duplicateDates > 0 ? ['DUPLICATE_DATE'] : []),
        ...(unsortedSourceRows ? ['UNSORTED_SOURCE_ROWS'] : []),
      ];
      const calculationBars = parsedBars.slice(-calculationCount);
      const displayBars = calculationBars.slice(-requestedCount);
      const calculationSampleSize = calculationBars.length;
      const displaySampleSize = displayBars.length;
      if (calculationSampleSize === 0) {
        output += '暂无历史K线数据。\n';
        evidence = [createStructuredEvidence({
          status: 'MISSING', source: 'Tencent K-line', sourceKind: 'EXTERNAL', sourceUrl: targetUrl,
          provenance: 'EXTERNAL_API_RESPONSE', fetchedAt, rawOrDerived: 'RAW', reason: invalidSourceFields > 0 ? 'INVALID_SOURCE_FIELDS' : 'MISSING_KLINE_ROWS',
          data: { code, period, bars: [] }, evidenceType: 'NUMERIC', unit: 'price_and_volume_native_units',
          grain: period, entityRefs, fieldRefs: ['ohlcv', 'bars', 'open', 'close', 'high', 'low', 'volume'],
          requiredFor: ['MARKET_PERMISSION', 'PRECISION_TRADE'],
          qualityFlags: [invalidSourceFields > 0 ? 'INVALID_SOURCE_FIELDS' : 'MISSING_SOURCE_DATA'],
        })];
        return { output, pendingActions: [], evidence, recovery: klineFetch.recovery };
      }

      let maxHigh = -Infinity, minLow = Infinity, upBars = 0, downBars = 0, totalBody = 0, totalShadow = 0;
      for (const b of displayBars) {
        if (b.high > maxHigh) maxHigh = b.high;
        if (b.low < minLow) minLow = b.low;
        if (b.close >= b.open) upBars++; else downBars++;
        totalBody += Math.abs((b.close - b.open) / b.open);
        totalShadow += (b.high - Math.max(b.open, b.close)) / b.open + (Math.min(b.open, b.close) - b.low) / b.open;
      }
      const hasVol = displayBars.some(b => b.volume > 0);
      output += `📊 统计: 区间[${minLow.toFixed(2)}~${maxHigh.toFixed(2)}] | 振幅${((maxHigh-minLow)/minLow*100).toFixed(1)}% | 阳${upBars}/${displaySampleSize} 阴${downBars}/${displaySampleSize} | 均实体${(totalBody/displaySampleSize*100).toFixed(1)}% 均影线${(totalShadow/displaySampleSize*100).toFixed(1)}%`;
      if (hasVol) {
        const avgVol = displayBars.reduce((s, b) => s + b.volume, 0) / displayBars.filter(b => b.volume > 0).length;
        output += ` | 均量${(avgVol/10000).toFixed(0)}万手`;
      }
      output += '\n';

      // ── 已验证指标（日线+周线均计算）──
      if (period === 'day' || period === 'week') {
        const label = period === 'week' ? '周线' : '';
        const maEntries = [5, 20, 60]
          .map(window => [window, calcSMA(calculationBars, window)])
          .filter(([, value]) => value != null);
        if (maEntries.length > 0) {
          output += `\n【${label}已验证指标】\n`;
          output += `MA: ${maEntries.map(([window, value]) => `MA${window}=${value.toFixed(3)}`).join(' | ')}\n`;
        }
        if (calculationSampleSize >= 15) {
          const atrInfo = calcATR(calculationBars);
          const rsiInfo = calcRSI(calculationBars);
          output += `ATR(14): ${atrInfo.atr.toFixed(3)} (${atrInfo.atrPct.toFixed(2)}%) | 1.5×ATR=${(atrInfo.atr * 1.5).toFixed(3)}\n`;
          output += `RSI(14): ${rsiInfo.rsi} | 近5根: [${rsiInfo.recentRSI.join(', ')}]\n`;
        }
        const closes = calculationBars.map(bar => bar.close);
        const macd = calculateMACD(closes);
        const bollinger = calculateBollingerWindow(closes, { window: 20, multiplier: 2 });
        if (macd.status === 'READY') {
          output += `MACD(12,26,9): READY | DIF=${macd.latest.dif.toFixed(4)} | DEA=${macd.latest.dea.toFixed(4)} | 柱=${macd.latest.histogram.toFixed(4)} | 样本=${macd.sampleSize} | 暖机=${macd.warmupSamples} | asOf=${calculationBars.at(-1).date}\n`;
        } else {
          output += `MACD(12,26,9): ${macd.status}(${macd.reason}) | 样本=${macd.sampleSize} | 暖机=${macd.warmupSamples}\n`;
        }
        if (bollinger.status === 'READY') {
          output += `布林带(20,2): READY | 中=${bollinger.middle.toFixed(4)} | 上=${bollinger.upper.toFixed(4)} | 下=${bollinger.lower.toFixed(4)} | 窗口=${bollinger.window} | asOf=${calculationBars.at(-1).date}\n`;
        } else {
          output += `布林带(20,2): ${bollinger.status}(${bollinger.reason}) | 样本=${bollinger.sampleSize} | 窗口=${bollinger.window}\n`;
        }
      }

      const technicalDerivativesAvailable = (period === 'day' || period === 'week') && calculationSampleSize >= 15;
      if (!technicalDerivativesAvailable) {
        output += '\n【技术派生：DISABLED】\n原因：技术指标仅支持日线/周线且至少需要15根有效K线；当前仅保留原始OHLCV。\n恢复条件：提供日线或周线且达到最低样本后重新计算。\n';
      }
      output += '\n【POC/VA：DISABLED】\n原因：日线 OHLCV 不能解释为真实 volume-at-price。\n恢复条件：只有接入或验证逐笔/价位成交量数据后才能恢复；不得把按收盘价归集的成交量近似称为市场 POC/VA。\n';

      // 逐根 OHLC（只展示最近 30 根，控制输出长度）
      const showBars = displayBars.slice(-30);
      output += `\n逐根OHLC(最近${showBars.length}根):\n`;
      for (const b of showBars) {
        const ampPct = (b.high-b.low)/b.open*100, bodyPct = (b.close-b.open)/b.open*100;
        const upperPct = (b.high-Math.max(b.open,b.close))/b.open*100, lowerPct = (Math.min(b.open,b.close)-b.low)/b.open*100;
        const barType = b.close >= b.open ? '阳' : '阴';
        const volStr = b.volume > 0 ? ` 量${(b.volume/10000).toFixed(0)}万` : '';
        output += `- [${b.date}] 开:${b.open} 高:${b.high} 低:${b.low} 收:${b.close} | ${barType} 幅${ampPct.toFixed(1)}% 体${bodyPct>0?'+'+bodyPct.toFixed(1):bodyPct.toFixed(1)}% 影${upperPct.toFixed(1)}/${lowerPct.toFixed(1)}%${volStr}\n`;
      }
      const closes = calculationBars.map(bar => bar.close);
      const observedAt = [...calculationBars].reverse().map(bar => bar.observedAt).find(Boolean) || null;
      const staleAfter = observedAt ? buildMarketKlineStaleAfter(observedAt, fetchedAt, period) : null;
      const unadjustedEtf = isEtf && adjustment !== 'QFQ';
      const isStale = Boolean(staleAfter && fetchedAt >= staleAfter);
      const marketStatus = sourceQualityFlags.length > 0 || unadjustedEtf
        ? 'DEGRADED'
        : (isStale ? 'STALE' : (observedAt ? 'READY' : 'DEGRADED'));
      const sourceReason = sourceQualityFlags.length > 0
        ? sourceQualityFlags[0]
        : (unadjustedEtf
          ? 'ETF_UNADJUSTED_SERIES'
          : (isStale ? 'MARKET_OBSERVATION_STALE' : (observedAt ? null : 'MISSING_SOURCE_OBSERVED_AT')));
      const ma = Object.fromEntries([5, 20, 60].map(window => [`ma${window}`, calcSMA(calculationBars, window)]));
      const atr = calculationSampleSize >= 15 ? calcATR(calculationBars) : null;
      const rsi = calculationSampleSize >= 15 ? calcRSI(calculationBars) : null;
      const macd = calculateMACD(closes);
      const bollinger = calculateBollingerWindow(closes, { window: 20, multiplier: 2 });
      const availableMaFields = [5, 20, 60]
        .filter(window => ma[`ma${window}`] != null)
        .map(window => `ma${window}`);
      evidence = [
        createStructuredEvidence({
          status: marketStatus, source: 'Tencent K-line', sourceKind: 'EXTERNAL', sourceUrl: targetUrl,
          provenance: 'EXTERNAL_API_RESPONSE', fetchedAt, observedAt, effectiveAvailableAt: fetchedAt, staleAfter,
          rawOrDerived: 'RAW', reason: sourceReason,
          data: {
            code, period, adjustment, bars: displayBars, sampleSize: displaySampleSize,
            requestedSampleSize: requestedCount, fetchCount: calculationCount, fetchedSampleSize: parsedBars.length,
            calculationSampleSize, displaySampleSize,
          }, evidenceType: observedAt ? 'MARKET_OBSERVATION' : 'NUMERIC', unit: 'price_and_volume_native_units',
          grain: period, entityRefs,
          fieldRefs: ['ohlcv', 'bars', 'open', 'close', 'high', 'low', 'volume', 'observedAt'],
          requiredFor: ['MARKET_PERMISSION', 'PRECISION_TRADE'], qualityFlags: [
            ...sourceQualityFlags,
            ...(unadjustedEtf ? ['RAW_UNADJUSTED_ETF_SERIES'] : []),
            ...(isStale ? ['MARKET_OBSERVATION_STALE'] : []),
            ...(!observedAt ? ['MISSING_OBSERVED_AT'] : []),
          ],
        }),
        createStructuredEvidence({
          status: !technicalDerivativesAvailable
            ? 'DISABLED'
            : (isStale
              ? 'STALE'
              : (sourceQualityFlags.length > 0 || unadjustedEtf || !observedAt || [macd.status, bollinger.status].includes('MISSING') ? 'DEGRADED' : 'READY')),
          source: 'Tencent K-line', sourceKind: 'EXTERNAL', sourceUrl: targetUrl,
          provenance: 'PROGRAM_PRECOMPUTED', fetchedAt, observedAt, effectiveAvailableAt: fetchedAt, staleAfter, rawOrDerived: 'DERIVED',
          reason: !technicalDerivativesAvailable
            ? 'TECHNICAL_INDICATORS_REQUIRE_DAY_OR_WEEK_AND_MINIMUM_SAMPLES'
            : (sourceQualityFlags.length > 0
              ? sourceQualityFlags[0]
              : (unadjustedEtf
                ? 'ETF_UNADJUSTED_SERIES'
              : (!observedAt || isStale || [macd.status, bollinger.status].includes('MISSING')
                ? (isStale ? 'MARKET_OBSERVATION_STALE' : (observedAt ? 'PARTIAL_INDICATOR_WINDOWS' : 'MISSING_SOURCE_OBSERVED_AT'))
                : null))),
          data: {
            code, period, adjustment, sampleSize: calculationSampleSize, requestedSampleSize: requestedCount,
            fetchCount: calculationCount, fetchedSampleSize: parsedBars.length, calculationSampleSize, displaySampleSize,
            asOf: calculationBars.at(-1).date, ma, atr, rsi, macd, bollinger,
          },
          evidenceType: observedAt ? 'MARKET_OBSERVATION' : 'NUMERIC', unit: 'mixed_technical_indicator_units', grain: period,
          entityRefs,
          fieldRefs: [
            'trend',
            ...(availableMaFields.length > 0 ? ['ma'] : []),
            ...availableMaFields,
            ...(atr ? ['atr', 'atr14'] : []),
            ...(rsi ? ['rsi', 'rsi14'] : []),
            ...(macd.status === 'READY' ? ['macd'] : []),
            ...(bollinger.status === 'READY' ? ['bollinger'] : []),
          ],
          requiredFor: ['MARKET_PERMISSION', 'PRECISION_TRADE'],
          methodVersion: 'technical-indicators.v2', inputRefs: [`Tencent:${code}:${period}:${calculationBars[0].date}:${calculationBars.at(-1).date}`],
          qualityFlags: !technicalDerivativesAvailable
            ? ['DISABLED']
            : [
              ...sourceQualityFlags,
              ...(unadjustedEtf ? ['RAW_UNADJUSTED_ETF_SERIES'] : []),
              ...(isStale ? ['MARKET_OBSERVATION_STALE'] : []),
              ...(!observedAt ? ['MISSING_OBSERVED_AT'] : []),
              ...([macd.status, bollinger.status].includes('MISSING') ? ['PARTIAL_INDICATOR_WINDOWS'] : []),
            ],
        }),
        createStructuredEvidence({
          status: 'DISABLED', source: 'POC/VA unavailable', provenance: 'SAFETY_CONTRACT', fetchedAt,
          rawOrDerived: 'DERIVED', reason: 'DAILY_OHLCV_CANNOT_RECONSTRUCT_VOLUME_AT_PRICE', data: null,
          evidenceType: 'NUMERIC', unit: 'not_applicable', grain: 'not_applicable', entityRefs,
          fieldRefs: ['poc', 'va', 'pocVa', 'volumeAtPrice', 'valueArea'],
          methodVersion: 'disabled', inputRefs: [`Tencent:${code}:${period}`], qualityFlags: ['DISABLED'],
        }),
      ];
    } else {
      evidence = [createStructuredEvidence({
        status: 'MISSING', source: 'Tencent K-line', sourceKind: 'EXTERNAL',
        sourceUrl: targetUrl, provenance: 'EXTERNAL_API_RESPONSE',
        fetchedAt, rawOrDerived: 'RAW', reason: 'MISSING_KLINE_SERIES', data: null,
        evidenceType: 'NUMERIC', unit: 'price_and_volume_native_units', grain: period,
        entityRefs, fieldRefs: ['date', 'open', 'close', 'high', 'low', 'volume'],
        requiredFor: ['MARKET_PERMISSION', 'PRECISION_TRADE'],
        inputRefs: [`Tencent:${code}:${period}`], qualityFlags: ['MISSING_KLINE_SERIES'],
      })];
      output += '暂无历史K线数据。\n';
    }
    return { output, pendingActions: [], evidence, recovery: klineFetch.recovery };
  } catch (error) {
    if (ctx.signal?.aborted || error?.name === 'AbortError') throw error;
    return createToolSourceError({
      source: 'Tencent K-line',
      reason: 'SOURCE_FETCH_ERROR',
      output: 'K线数据源调用异常，无法取得可验证的历史K线。',
    });
  }
};

// ============================================================================
// 工具 8: 生成趋势图表
// ============================================================================
const handleGenerateTrendChart = async (ctx) => {
  const fetchedAt = evidenceNow();
  try {
    const cleanTitle = (ctx.args.title || '').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>');
    let rawLabels = ctx.args.labels || [];
    if (typeof rawLabels === 'string') { try { rawLabels = JSON.parse(rawLabels.replace(/'/g,'"')); } catch { rawLabels = rawLabels.replaceAll('[', '').replaceAll(']', '').split(','); } }
    const safeLabels = (Array.isArray(rawLabels) ? rawLabels : []).map(l => String(l).trim().substring(0,16));
    const globalChartType = ctx.args.chartType || 'line';
    const enableDualAxis = ctx.args.enableDualAxis === true;
    let rawDatasets = ctx.args.datasets || [];
    if (typeof rawDatasets === 'string') { try { rawDatasets = JSON.parse(rawDatasets.replace(/'/g,'"')); } catch { rawDatasets = []; } }
    const safeDatasets = [];
    if (Array.isArray(rawDatasets) && rawDatasets.length > 0) {
      rawDatasets.forEach((ds, index) => {
        let rData = ds.data || [];
        if (typeof rData === 'string') { try { rData = JSON.parse(rData); } catch { rData = rData.replaceAll('[', '').replaceAll(']', '').split(','); } }
        const sData = (Array.isArray(rData) ? rData : []).map(d => {
          if (d === null || d === 'null' || d === '' || String(d).trim() === '-' || String(d).trim() === '—') return null;
          const num = parseFloat(String(d).replace(/[^\d.-]/g,''));
          return isNaN(num) ? null : num;
        });
        if (sData.length === 0) return;
        const autoTheme = themeColors[index % themeColors.length];
        let theme = autoTheme;
        if (ds.color) { try { theme = getThemeColor(ds.color) || autoTheme; } catch { /* use the automatic theme */ } }
        const dsChartType = ds.chartType || globalChartType;
        const isScatter = dsChartType === 'scatter';
        const showPoints = ds.showPoints !== undefined ? ds.showPoints : (safeLabels.length <= 30);
        const enableFill = ds.fill === true;
        const yAxisIndex = enableDualAxis ? (ds.yAxisIndex || 0) : 0;
        safeDatasets.push({
          label: (ds.label||'').length > 20 ? ds.label.substring(0,19)+'...' : (ds.label||`资产 ${index+1}`),
          data: isScatter ? sData.map((v,i) => ({ x: safeLabels[i]||i, y: v })) : sData,
          type: dsChartType === 'area' ? 'line' : dsChartType,
          ...(dsChartType === 'area' || enableFill ? { fill: true, backgroundColor: enableFill ? theme.bg : 'transparent' } : { fill: false }),
          borderColor: theme.solid, backgroundColor: dsChartType === 'bar' || dsChartType === 'scatter' ? theme.solid : (enableFill ? theme.bg : theme.solid),
          lineTension: isScatter ? 0 : 0.2, borderWidth: dsChartType === 'bar' ? 0 : 2,
          pointBackgroundColor: '#ffffff', pointBorderColor: theme.solid, pointBorderWidth: isScatter ? 2 : 1.5,
          pointRadius: isScatter ? 5 : (showPoints ? 3 : 0), pointHoverRadius: isScatter ? 7 : 5,
          yAxisID: enableDualAxis ? `y-axis-${yAxisIndex}` : 'y-axis-0', spanGaps: false,
        });
      });
    }
    if (safeDatasets.length === 0) throw new Error('解析后无有效绘图数据');
    const calcYRange = (datasets, axisId) => {
      let min = Infinity, max = -Infinity;
      datasets.forEach(ds => {
        if (ds.yAxisID !== axisId) return;
        const vals = (ds.type === 'scatter' ? ds.data.map(d => d.y) : ds.data).filter(v => v !== null && !isNaN(v));
        if (vals.length === 0) return;
        const dsMin = Math.min(...vals), dsMax = Math.max(...vals);
        if (dsMin < min) min = dsMin;
        if (dsMax > max) max = dsMax;
      });
      if (min === Infinity) return { yMin: 0, yMax: 1 };
      const range = max - min, pad = range === 0 ? 0.5 : range * 0.15;
      return { yMin: parseFloat((min - pad).toFixed(4)), yMax: parseFloat((max + pad).toFixed(4)) };
    };
    const leftRange = calcYRange(safeDatasets, 'y-axis-0');
    const rightRange = enableDualAxis ? calcYRange(safeDatasets, 'y-axis-1') : null;
    let annotations = [], annotationLegend = [], colorIdx = 0;
    let safeBands = ctx.args.horizontalBands, safeLines = ctx.args.horizontalLines;
    if (typeof safeBands === 'string') { try { safeBands = JSON.parse(safeBands.replace(/'/g,'"')); } catch { safeBands = []; } }
    if (typeof safeLines === 'string') { try { safeLines = JSON.parse(safeLines.replace(/'/g,'"')); } catch { safeLines = []; } }
    if (Array.isArray(safeBands)) {
      safeBands.forEach(band => {
        const bandMin = parseFloat(band.yMin), bandMax = parseFloat(band.yMax);
        if (!isNaN(bandMin) && !isNaN(bandMax)) {
          const theme = (band.color && getThemeColor(band.color)) || themeColors[colorIdx % themeColors.length];
          annotations.push({ type:'box', xScaleID:'x-axis-0', yScaleID:'y-axis-0', yMin:bandMin, yMax:bandMax, backgroundColor:theme.bg, borderColor:theme.solid, borderWidth:1, drawTime:'beforeDatasetsDraw' });
          if (band.label) {
            annotations.push({ type:'line', mode:'horizontal', scaleID:'y-axis-0', value:(bandMin+bandMax)/2, borderColor:'transparent', borderWidth:0, label:{ enabled:true, content:band.label, position:'right', backgroundColor:theme.solid, fontColor:'#ffffff', fontSize:11, xPadding:6, yPadding:4, cornerRadius:4 } });
            annotationLegend.push({ label:band.label, color:theme.solid, bg:theme.bg, isBand:true });
          }
          if (bandMin < leftRange.yMin) leftRange.yMin = bandMin;
          if (bandMax > leftRange.yMax) leftRange.yMax = bandMax;
          colorIdx++;
        }
      });
    }
    if (Array.isArray(safeLines)) {
      safeLines.forEach(line => {
        const lineVal = parseFloat(line.value);
        if (!isNaN(lineVal)) {
          const theme = themeColors[colorIdx % themeColors.length];
          annotations.push({ type:'line', mode:'horizontal', scaleID:'y-axis-0', value:lineVal, borderColor:theme.solid, borderWidth:2, borderDash:[6,4] });
          annotationLegend.push({ label:line.label||String(lineVal), color:theme.solid, bg:'transparent', isBand:false });
          if (lineVal < leftRange.yMin) leftRange.yMin = lineVal;
          if (lineVal > leftRange.yMax) leftRange.yMax = lineVal;
          colorIdx++;
        }
      });
    }
    // 竖直线
    let safeVLines = ctx.args.verticalLines;
    if (typeof safeVLines === 'string') { try { safeVLines = JSON.parse(safeVLines.replace(/'/g,'"')); } catch { safeVLines = []; } }
    if (Array.isArray(safeVLines)) {
      safeVLines.forEach(vLine => {
        const theme = (vLine.color && getThemeColor(vLine.color)) || themeColors[colorIdx % themeColors.length];
        annotations.push({ type:'line', mode:'vertical', scaleID:'x-axis-0', value:String(vLine.value).trim(), borderColor:theme.solid, borderWidth:2, borderDash:vLine.dashed!==false?[6,4]:[], label:vLine.label?{ enabled:true, content:vLine.label, position:'top', backgroundColor:theme.solid, fontColor:'#ffffff', fontSize:10, xPadding:6, yPadding:4, cornerRadius:4 }:undefined });
        if (vLine.label) annotationLegend.push({ label:vLine.label, color:theme.solid, bg:'transparent', isBand:false });
        colorIdx++;
      });
    }
    const chartConfig = {
      type: globalChartType === 'scatter' ? 'line' : (globalChartType === 'area' ? 'line' : globalChartType),
      data: { labels: safeLabels, datasets: safeDatasets },
      options: {
        layout: { padding: { top: 10, right: 65, bottom: 20, left: 10 } },
        title: { display: true, text: cleanTitle, fontSize: 16, fontColor: '#374151', padding: 20 },
        tooltips: { mode: 'index', intersect: false },
        legend: { display: safeDatasets.length > 1 || annotationLegend.length > 0, position: 'bottom', labels: { boxWidth: 14, padding: 20, fontColor: '#4b5563', fontSize: 12 } },
        scales: {
          xAxes: [{ id:'x-axis-0', type: globalChartType === 'scatter' ? 'linear' : 'category', ticks: { autoSkip: true, maxRotation: 45, minRotation: 0, fontColor: '#6b7280' } }],
          yAxes: [{ id:'y-axis-0', position:'left', ticks: { suggestedMin: leftRange.yMin, suggestedMax: leftRange.yMax, fontColor: '#6b7280', padding: 10 } }].concat(enableDualAxis && rightRange ? [{ id:'y-axis-1', position:'right', gridLines: { display: false, drawBorder: false }, ticks: { suggestedMin: rightRange.yMin, suggestedMax: rightRange.yMax, fontColor: '#9ca3af', padding: 10 } }] : [])
        },
        annotation: annotations.length > 0 ? { annotations } : undefined,
      },
    };
    const chartHeight = safeDatasets.length > 5 ? 520 : 420;
    const configStr = JSON.stringify(chartConfig);
    const finalChartUrl = `https://quickchart.io/chart?c=${encodeURIComponent(configStr)}&bkg=white&w=800&h=${chartHeight}&f=webp&devicePixelRatio=1`;
    let output = `图表配置已生成。请在最终回复中直接使用这行 Markdown 展示图表（图表服务由客户端按 URL 加载，不参与行情判断）：\n![${cleanTitle}](${finalChartUrl})`;
    if (finalChartUrl.length > 3500) {
      output += '\n\n提示：图表 URL 较长，若客户端无法加载，请改用上方数据表格或缩短数据集后重试。';
    }
    if (annotationLegend.length > 0) {
      output += '\n\n📐 图表中的标注元素：\n' + annotationLegend.map(a => `- ${a.isBand ? '🟦 色带' : '📏 辅助线'} "${a.label}" (色码: ${a.color})`).join('\n');
    }
    const entityRefs = [...new Set([
      ...safeLabels,
      ...safeDatasets.map(dataset => dataset.label).filter(Boolean),
    ])];
    return {
      output,
      pendingActions: [],
      evidence: [createStructuredEvidence({
        status: 'READY', source: 'QuickChart configuration builder', sourceKind: 'INTERNAL',
        provenance: 'PROGRAM_PRECOMPUTED', fetchedAt, observedAt: null, effectiveAvailableAt: fetchedAt, staleAfter: null,
        rawOrDerived: 'DERIVED', reason: null,
        data: { chartType: globalChartType, labelCount: safeLabels.length, datasetCount: safeDatasets.length },
        evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'chart_config', methodVersion: 'quickchart-config.v1', inputRefs: ['tool:generate_trend_chart'],
        entityRefs, fieldRefs: ['chartType', 'labels', 'datasets', 'datasetCount'], requiredFor: [],
        qualityFlags: ['PRESENTATION_ONLY', 'NOT_FACT_EVIDENCE'],
      })],
    };
  } catch {
    return {
      output: '图表生成失败，请用文字表格代替说明。',
      pendingActions: [],
      evidence: [createStructuredEvidence({
        status: 'ERROR', source: 'QuickChart configuration builder', sourceKind: 'INTERNAL',
        provenance: 'TOOL_HANDLER_ERROR', fetchedAt, observedAt: null, effectiveAvailableAt: fetchedAt, staleAfter: null, rawOrDerived: 'DERIVED',
        reason: 'CHART_GENERATION_ERROR', data: null, evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'chart_config',
        methodVersion: 'quickchart-config.v1', inputRefs: ['tool:generate_trend_chart'],
        entityRefs: [], fieldRefs: ['chartType', 'labels', 'datasets'], requiredFor: [],
        qualityFlags: ['CHART_GENERATION_ERROR'],
      })],
    };
  }
};

// ============================================================================
// 工具 9: JS 沙箱执行
// ============================================================================
const handleExecuteJavascript = async (ctx) => {
  const fetchedAt = evidenceNow();
  const code = String(ctx.args.code || '');
  const reasoning = String(ctx.args.reasoning || '').trim();
  const prohibitedMarketReconstruction = /\b(?:poc|va|vpvr|volume\s*[- ]?at\s*[- ]?price|value\s*area|point\s*of\s*control)\b|价位成交量|价值区域|控制点/i.test(code);
  if (prohibitedMarketReconstruction) {
    return {
      output: labelResult(RESULT_PROVENANCE.LLM_CALCULATION, '已阻止 POC/VA 等价位成交量重建；日线数据不能恢复真实成交量分布。'),
      pendingActions: [],
      evidence: [createStructuredEvidence({
        status: 'DISABLED', source: 'JavaScript calculation sandbox', sourceKind: 'INTERNAL',
        provenance: 'SAFETY_CONTRACT', fetchedAt, observedAt: null, effectiveAvailableAt: fetchedAt, staleAfter: null, rawOrDerived: 'DERIVED',
        reason: 'DISABLED_FINANCIAL_RECONSTRUCTION', data: null, evidenceType: 'TEXT',
        unit: 'NOT_APPLICABLE', grain: 'calculation_result', methodVersion: 'worker-javascript.v1', inputRefs: ['tool:execute_javascript'],
        entityRefs: [], fieldRefs: ['poc', 'va', 'vpvr', 'volumeAtPrice', 'valueArea'], requiredFor: [],
        qualityFlags: ['DISABLED_FINANCIAL_RECONSTRUCTION'],
      })],
    };
  }
  try {
    const workerCode = `self.onmessage = function(e) {
      try { const result = (function() { ${code} })(); self.postMessage({ success: true, result: result }); }
      catch (err) { self.postMessage({ success: false, error: err.message }); }
    };`;
    const blob = new Blob([workerCode], { type: 'application/javascript' });
    const workerUrl = URL.createObjectURL(blob);
    const worker = new Worker(workerUrl);
    const finalResult = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        worker.terminate();
        URL.revokeObjectURL(workerUrl);
        reject(new Error('超时(5s)'));
      }, 5000);
      worker.onmessage = (event) => {
        clearTimeout(timeout);
        worker.terminate();
        URL.revokeObjectURL(workerUrl);
        event.data.success ? resolve(event.data.result) : reject(new Error(event.data.error));
      };
      worker.onerror = (error) => {
        clearTimeout(timeout);
        worker.terminate();
        URL.revokeObjectURL(workerUrl);
        reject(new Error(error.message));
      };
      worker.postMessage({});
    });
    const output = typeof finalResult === 'object' && finalResult !== null
      ? JSON.stringify(finalResult, null, 2)
      : String(finalResult);
    return {
      output: labelResult(RESULT_PROVENANCE.LLM_CALCULATION, `代码执行成功，沙盒返回结果：\n${output}`),
      pendingActions: [],
      evidence: [createStructuredEvidence({
        status: 'READY', source: 'JavaScript calculation sandbox', sourceKind: 'INTERNAL',
        provenance: 'LLM_CALCULATION', fetchedAt, observedAt: null, effectiveAvailableAt: fetchedAt, staleAfter: null,
        rawOrDerived: 'DERIVED', reason: null,
        data: { result: finalResult, reasoning: reasoning || null }, evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'calculation_result',
        methodVersion: 'worker-javascript.v1', inputRefs: ['tool:execute_javascript'],
        entityRefs: [], fieldRefs: ['result', 'reasoning'], requiredFor: [],
        qualityFlags: ['LLM_CALCULATION_ONLY', 'NOT_MARKET_EVIDENCE'],
      })],
    };
  } catch {
    return {
      output: labelResult(RESULT_PROVENANCE.LLM_CALCULATION, '代码执行报错；异常细节仅保留在本地日志。请检查代码后重新调用。'),
      pendingActions: [],
      evidence: [createStructuredEvidence({
        status: 'ERROR', source: 'JavaScript calculation sandbox', sourceKind: 'INTERNAL',
        provenance: 'TOOL_HANDLER_ERROR', fetchedAt, observedAt: null, effectiveAvailableAt: fetchedAt, staleAfter: null, rawOrDerived: 'DERIVED',
        reason: 'JAVASCRIPT_EXECUTION_ERROR', data: null, evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'calculation_result',
        methodVersion: 'worker-javascript.v1', inputRefs: ['tool:execute_javascript'],
        entityRefs: [], fieldRefs: ['result', 'reasoning'], requiredFor: [],
        qualityFlags: ['JAVASCRIPT_EXECUTION_ERROR'],
      })],
    };
  }
};

// ============================================================================
// 工具 6.1: 基金候选检索（仅提供代码线索，后续必须由基金数据工具核验）
// ============================================================================
const handleSearchFundProducts = async (ctx) => {
  const fetchedAt = evidenceNow();
  const searchSource = ctx.settings.serperApiKey
    ? { source: 'Google Search via Serper', sourceUrl: 'https://google.serper.dev/search' }
    : (ctx.settings.exaApiKey
      ? { source: 'Exa search', sourceUrl: 'https://api.exa.ai/search' }
      : { source: 'search provider', sourceUrl: null });
  const searchEvidenceResult = ({ output, searchRes = null, candidateCodes = [], reason }) => ({
    output,
    pendingActions: [],
    evidence: [createStructuredEvidence({
      status: reason === 'MISSING_SEARCH_PROVIDER_KEY' ? 'MISSING' : 'DEGRADED',
      source: searchSource.source,
      ...(searchSource.sourceUrl ? { sourceKind: 'EXTERNAL', sourceUrl: searchSource.sourceUrl } : {}),
      provenance: 'SEARCH_SUMMARY', fetchedAt, effectiveAvailableAt: fetchedAt, rawOrDerived: 'RAW',
      observedAt: null, staleAfter: null,
      reason, data: { provider: searchSource.source, query: (ctx.args.query || '').trim(), summary: searchRes, candidateCodes, originalDocumentVerified: false },
      evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'fund_search_summary', entityRefs: candidateCodes,
      fieldRefs: ['provider', 'query', 'summary', 'candidateCodes', 'originalDocumentVerified'], requiredFor: [],
      inputRefs: [searchSource.sourceUrl || 'search-provider-config'],
      qualityFlags: [reason === 'MISSING_SEARCH_PROVIDER_KEY' ? 'MISSING_SEARCH_PROVIDER_KEY' : 'SEARCH_SUMMARY_NOT_PRODUCT_FACT'],
    })],
  });
  const queryText = (ctx.args.query || '').trim();
  if (!queryText) return searchEvidenceResult({
    output: 'DATA_GAP：缺少基金策略或类型，无法检索候选基金。', reason: 'MISSING_SEARCH_QUERY',
  });
  if (!ctx.settings.serperApiKey && !ctx.settings.exaApiKey) return searchEvidenceResult({
    output: 'DATA_GAP：未配置基金候选搜索服务密钥；不得凭模型记忆推荐新基金。', reason: 'MISSING_SEARCH_PROVIDER_KEY',
  });

  try {
    const productQuery = `${queryText} 公募基金 基金代码`;
    let searchRes = '';
    if (ctx.settings.serperApiKey) {
      searchRes = await fetchSerperSearch(ctx.settings.serperApiKey, productQuery, 'all', 5, ctx.settings, ctx.signal);
    } else if (ctx.settings.exaApiKey) {
      searchRes = await fetchExaSearch(ctx.settings.exaApiKey, productQuery, ctx.settings, 2, ctx.signal);
    }
    if (!searchRes) return searchEvidenceResult({
      output: 'DATA_GAP：基金候选检索不可用或没有结果；不得凭模型记忆推荐新基金。',
      reason: 'MISSING_SEARCH_RESULTS',
    });

    // 排除来源 URL 中的文章编号，避免把 URL 数字误报为基金代码。
    const candidateText = searchRes.replace(/【信息源】[^\n]*/g, '');
    const candidateCodes = [...new Set(candidateText.match(/(?<!\d)\d{6}(?!\d)/g) || [])].slice(0, 5);
    if (candidateCodes.length === 0) {
      return searchEvidenceResult({
        output: `DATA_GAP：检索到策略资料，但未提取到可核验的6位基金代码。\n来源结果：\n${searchRes}`,
        searchRes, reason: 'NO_VERIFIABLE_FUND_CODES',
      });
    }
    return searchEvidenceResult({
      output: `【基金候选线索：尚未核验】策略=${queryText}\n候选代码=${candidateCodes.join('、')}\n来源结果：\n${searchRes}\n\n强制下一步：仅可对上述候选调用一次 get_batch_fund_data；再对最多3只有效候选调用历史/风险工具和一次横向对比。代码、名称或类型无法核验时，标记 DATA_GAP，不得推荐、建仓或记账。`,
      searchRes, candidateCodes, reason: 'UNVERIFIED_FUND_CANDIDATES',
    });
    } catch (e) {
      throwIfCancelled(ctx, e);
      console.warn('[基金候选检索] 数据源处理失败:', e);
    return createToolSourceError({ source: searchSource.source, output: 'DATA_GAP：基金候选检索异常。不得凭模型记忆推荐新基金。' });
  }
};

// ============================================================================
// 工具 10: 记账
// ============================================================================
const handleUpdateLedger = async (ctx) => {
  const actionsList = Array.isArray(ctx.args.actions)
    ? ctx.args.actions
    : (ctx.args.fundCode ? [ctx.args] : []);
  if (actionsList.length === 0) {
    return createToolSourceError({
      source: 'ledger action validator', reason: 'EMPTY_LEDGER_ACTIONS',
      output: '【系统拦截】记账指令不能为空；未生成任何记账卡片。',
    });
  }
  for (const action of actionsList) {
    const fundCode = String(action?.fundCode || '').trim();
    const amount = Number(action?.amount);
    const actionType = action?.actionType;
    const transactionId = typeof action?.transactionId === 'string' ? action.transactionId.trim() : '';
    const evidenceRefs = Array.isArray(action?.evidenceRefs)
      ? action.evidenceRefs.filter(ref => typeof ref === 'string' && ref.trim())
      : [];
    if (!/^\d{6}$/.test(fundCode) || !Number.isFinite(amount) || amount <= 0
      || !['buy', 'sell', 'delete'].includes(actionType)) {
      return createToolSourceError({
        source: 'ledger action validator', reason: 'INVALID_LEDGER_ACTION_ARGS',
        output: '【系统拦截】记账指令缺少有效的6位基金代码、正金额或买卖/删除类型；未生成记账卡片。',
      });
    }
    if (actionType === 'delete' && !transactionId) {
      return createToolSourceError({
        source: 'ledger action validator', reason: 'MISSING_LEDGER_TRANSACTION_ID',
        output: '【系统拦截】撤销交易必须提供原账本记录的 transactionId；不得仅按金额猜测目标记录。',
      });
    }
    if (!['READY_BACKED', 'DATA_GAP'].includes(action?.evidenceMode) || evidenceRefs.length === 0) {
      return createToolSourceError({
        source: 'ledger action validator', reason: 'INVALID_LEDGER_EVIDENCE_ARGS',
        output: '【系统拦截】真实记账必须声明本轮读取证据引用；缺少有效 evidenceMode/evidenceRefs，未生成记账卡片。',
      });
    }
  }
  return {
    output: `【系统提示】已生成 ${actionsList.length} 条待用户确认的记账卡片；确认前不会写入真实账本。`,
    pendingActions: actionsList.map(act => ({
      ...act,
      toolType: 'ledger',
      requiresConfirmation: true,
      actionReceipt: ctx.toolCallId || null,
    })),
    evidence: [createActionAcknowledgementEvidence('ledger', {
      actionCount: actionsList.length,
      callId: ctx.toolCallId || null,
    })],
  };
};

// ============================================================================
// 工具 11: 待办管理
// ============================================================================
const handleManagePlanTodo = async (ctx) => {
  const plansList = ctx.args.plans || [];
  for (const plan of plansList) {
    if (plan.manageType !== 'delete' && isMarketIndexTodoTarget(plan)) {
      return createToolSourceError({
        source: 'todo action validator', reason: 'INDEX_TARGET_NOT_TRADEABLE',
        output: '【系统拦截】指数只能作为市场复核或备忘录中的观察与触发条件，不得创建交易计划单；请改用 store_scoring_snapshot 或 update_decision_memo。',
      });
    }
    if (plan.marketOpportunity === true && plan.tradeDirection !== 'observe') {
      return createToolSourceError({
        source: 'todo action validator', reason: 'INVALID_MARKET_OPPORTUNITY_DIRECTION_ARGS',
        output: '【系统拦截】市场机会只能创建观察计划（tradeDirection=observe），不得直接生成买入、卖出或记账动作。',
      });
    }
    if (plan.marketOpportunity === true && (!plan.fundCode || !plan.fundName)) {
      return createToolSourceError({
        source: 'todo action validator', reason: 'INVALID_MARKET_OPPORTUNITY_FUND_ARGS',
        output: '【系统拦截】市场机会缺少可核验的基金代码或名称，必须标记 DATA_GAP，不得创建观察计划。',
      });
    }
    if (plan.condition && RELATIVE_TIME_RE.test(plan.condition)) {
      return createToolSourceError({
        source: 'todo action validator', reason: 'INVALID_TODO_CONDITION_ARGS',
        output: `【系统拦截】写入失败："${plan.fundName||'未命名'}" 的 condition 字段中检测到相对时间词。请转换为绝对物理日期（如"5/28"）后重新调用。违规内容："${plan.condition}"`,
      });
    }
  }
  return {
    output: `【系统提示】成功捕获 ${plansList.length} 条待办指令(增/删/改)。请立刻继续输出你的建议，并在末尾提醒用户点击卡片确认授权。`,
    pendingActions: plansList.map(plan => ({ ...plan, toolType: 'todo' })),
    evidence: [createActionAcknowledgementEvidence('todo', { actionCount: plansList.length })],
  };
};

// ============================================================================
// 工具 12: 备忘录写入
// ============================================================================
const handleUpdateDecisionMemo = async (ctx) => {
  const args = ctx.args || {};
  const decisionTypes = new Set(['BUY_STRATEGY', 'HOLD_STRATEGY', 'BLACK_LIST', 'WATCH_GRID', 'GLOBAL_MACRO']);
  const target = String(args.target || '').trim();
  const targetName = String(args.targetName || '').trim();
  const coreLogic = args.coreLogic;
  const evidenceRefs = Array.isArray(args.evidenceRefs)
    ? args.evidenceRefs.filter(ref => typeof ref === 'string' && ref.trim())
    : [];
  if (!target || !targetName || !decisionTypes.has(args.decisionType)
    || typeof coreLogic !== 'string' || !coreLogic.trim()
    || !['GLOBAL_CONSTITUTION', 'GLOBAL_MARKET'].includes(target) && !/^\d{6}$/.test(target)
    || !['READY_BACKED', 'DATA_GAP'].includes(args.evidenceMode) || evidenceRefs.length === 0) {
    return createToolSourceError({
      source: 'memo action validator', reason: typeof coreLogic !== 'string' || !coreLogic.trim()
        ? 'INVALID_MEMO_CORE_LOGIC_ARGS' : 'INVALID_MEMO_CONTRACT_ARGS',
      output: '【系统拦截】备忘录候选缺少符合 Schema 的目标、决策类型、核心逻辑或证据引用，未生成卡片。',
    });
  }
  if (RELATIVE_TIME_RE.test(coreLogic)) {
    return createToolSourceError({
      source: 'memo action validator', reason: 'INVALID_MEMO_CORE_LOGIC_ARGS',
      output: `【系统拦截】写入失败："${targetName}" 的 coreLogic 字段中检测到相对时间词。请转换为绝对物理日期后重新调用。违规内容："${coreLogic}"`,
    });
  }
  return {
    output: '【系统提示】已生成待用户确认的战略备忘录候选；确认前不会写入正式备忘录。',
    pendingActions: [{ ...args, toolType: 'memo', requiresConfirmation: true }],
    evidence: [createActionAcknowledgementEvidence('memo', {
      target, targetName, decisionType: args.decisionType, callId: ctx.toolCallId || null,
    })],
  };
};

// ============================================================================
// 工具 15: 交易流水查询
// ============================================================================
const handleGetFundTransactionHistory = async (ctx) => {
  const fetchedAt = evidenceNow();
  try {
    const fundCode = (ctx.args.fundCode || '').trim();
    const fund = (ctx.portfolioStats?.computedFundsWithMetrics || []).find(f => (f.fundCode || '').trim() === fundCode);
    if (!fund) return {
      output: `未找到代码为 ${fundCode} 的基金持仓记录。`, pendingActions: [],
      evidence: [createStructuredEvidence({
        status: 'MISSING', source: 'portfolio transaction ledger', provenance: 'USER_LEDGER', fetchedAt,
        effectiveAvailableAt: fetchedAt, observedAt: null, staleAfter: null,
        rawOrDerived: 'RAW', reason: 'MISSING_FUND_LEDGER', data: { fundCode },
        evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'fund_transaction_ledger',
        entityRefs: [fundCode].filter(Boolean), fieldRefs: ['fundCode', 'transactions'], requiredFor: ['TRANSACTION_HISTORY'],
        qualityFlags: ['MISSING_FUND_LEDGER'],
      })],
    };
    if (!Array.isArray(fund.transactions)) {
      return createToolSourceError({
        source: 'portfolio transaction ledger', reason: 'TRANSACTION_HISTORY_READ_FAILED',
        output: '查询交易流水失败；流水字段格式异常，异常细节仅保留在本地日志。',
      });
    }
    if (fund.transactions.length === 0) {
      return {
        output: `【${fund.name} (${fund.fundCode})】流水为空；当前持仓摘要不能证明完整历史交易。`,
        pendingActions: [], evidence: [createStructuredEvidence({
          status: 'MISSING', source: 'portfolio transaction ledger', provenance: 'USER_LEDGER', fetchedAt,
          effectiveAvailableAt: fetchedAt, observedAt: null, staleAfter: null,
          rawOrDerived: 'RAW', reason: 'EMPTY_TRANSACTION_HISTORY',
          data: {
            fundCode: fund.fundCode, fundName: fund.name, transactions: [], historyComplete: false,
            currentValue: fund.currentValue, profit: fund.profit, netInvested: fund.netInvested,
          },
          evidenceType: 'NUMERIC', unit: 'CNY', grain: 'fund_transaction_ledger',
          entityRefs: [fund.fundCode].filter(Boolean),
          fieldRefs: ['fundCode', 'fundName', 'transactions', 'currentValue', 'profit', 'netInvested', 'historyComplete'],
          requiredFor: ['TRANSACTION_HISTORY'], qualityFlags: ['EMPTY_TRANSACTION_HISTORY'],
        })],
      };
    }
    const cashFlowStr = formatCashFlows(fund.transactions);
    return {
      output: `【${fund.name} (${fund.fundCode}) 完整历史交易流水】\n${cashFlowStr}\n\n当前持仓市值: ${fund.currentValue} 元 | 累计盈亏: ${fund.profit} 元 | 净本金: ${fund.netInvested} 元`,
      pendingActions: [], evidence: [createStructuredEvidence({
        status: 'READY', source: 'portfolio transaction ledger', provenance: 'USER_LEDGER', fetchedAt,
        effectiveAvailableAt: fetchedAt, observedAt: null, staleAfter: null,
        rawOrDerived: 'RAW', reason: null,
        data: { fundCode: fund.fundCode, fundName: fund.name, transactions: fund.transactions, historyComplete: true, currentValue: fund.currentValue, profit: fund.profit, netInvested: fund.netInvested },
        evidenceType: 'NUMERIC', unit: 'CNY', grain: 'fund_transaction_ledger',
        entityRefs: [fund.fundCode].filter(Boolean),
        fieldRefs: ['fundCode', 'fundName', 'transactions', 'currentValue', 'profit', 'netInvested', 'historyComplete'],
        requiredFor: ['TRANSACTION_HISTORY'], qualityFlags: [],
      })],
    };
  } catch (e) {
    console.warn('[交易流水] 查询失败:', e);
    return createToolSourceError({
      source: 'portfolio transaction ledger', reason: 'TRANSACTION_HISTORY_READ_FAILED',
      output: '查询交易流水失败；异常细节仅保留在本地日志。',
    });
  }
};

// ============================================================================
// 工具 16: 指数估值
// ============================================================================
const handleGetIndexValuation = async (ctx) => {
  const fetchedAt = evidenceNow();
  try {
    const codes = (ctx.args.codes || '000300').split(',').map(c => c.trim()).filter(Boolean);
    if (codes.length === 0 || codes.length > 8) return createToolSourceError({
      source: 'index valuation input', reason: 'INVALID_INDEX_VALUATION_ARGS',
      output: codes.length === 0 ? '请指定指数代码。' : '单次最多查询8个指数。',
    });
    const nameMap = { '000300':'沪深300','000016':'上证50','000905':'中证500','399006':'创业板指','000922':'中证红利','000001':'上证指数','399001':'深证成指','000688':'科创50','399673':'创业板50','000852':'中证1000','000903':'中证100','931009':'全指消费' };
    const evaUrl = `https://danjuanfunds.com/djapi/index_eva/dj?page=1&size=200`;
    let evaItems = [];
    try {
      const { data } = await fetchJsonWithProxyFallback(ctx.settings, evaUrl, { signal: ctx.signal });
      evaItems = data?.data?.items || [];
    } catch (error) {
      throwIfCancelled(ctx, error);
      /* valuation source is optional */
    }
    const findByCode = (code) => evaItems.find(item => { const ic = (item.index_code||'').toUpperCase(); const c=code.toUpperCase(); return ic===c || ic==='SH'+c || ic==='SZ'+c || ic==='CSI'+c; });
    const toQtCode = (code) => (code==='000001'||code.startsWith('000')||code.startsWith('5')||code.startsWith('6')||code.startsWith('9'))?'sh'+code:'sz'+code;
    const qtCodes = codes.map(c=>toQtCode(c)).join(',');
    const priceUrl = `https://qt.gtimg.cn/q=${qtCodes}`;
    const priceMap = {};
    try {
      const { text } = await fetchTextWithProxyFallback(ctx.settings, priceUrl, { signal: ctx.signal, encoding: 'gbk' });
      (text||'').split(';').filter(l=>l.includes('v_')).forEach(line => {
        const dataArr = line.substring(line.indexOf('="')+2, line.length-1).split('~');
        if (dataArr.length < 5) return;
        const rawCode = dataArr[2];
        const price = parseStrictMarketNumber(dataArr[3]);
        const prevClose = parseStrictMarketNumber(dataArr[4]);
        const pct = price != null && prevClose > 0 ? (price - prevClose) / prevClose * 100 : null;
        const timing = parseTencentQuoteTimestamp(dataArr[30]);
        if (rawCode && price != null) priceMap[rawCode] = { price, pct, observedAt: timing?.observedAt || null };
      });
    } catch (error) {
      throwIfCancelled(ctx, error);
    }
    const resultRecords = codes.map(code => {
      const name = nameMap[code] || code;
      const eva = findByCode(code);
      const qt = priceMap[code];
      const parts = [`${name}(${code})`];
      const record = {
        code, name, price: qt?.price ?? null, changePct: qt?.pct ?? null,
        observedAt: qt?.observedAt ?? null,
        peTtm: null, pePercentilePct: null, pb: null, pbPercentilePct: null,
        roePct: null, dividendYieldPct: null, valuationBand: null,
        valuationObservedAt: null,
      };
      if (qt && !isNaN(qt.price)) parts.push(`现价: ${qt.price.toFixed(2)}`, (qt.pct ? `涨跌: ${qt.pct>0?'+':''}${qt.pct.toFixed(2)}%` : ''));
      if (eva) {
        record.valuationObservedAt = parseValuationObservedAt(eva);
        const pe = eva.pe != null && eva.pe !== 0 ? parseStrictMarketNumber(eva.pe) : null;
        const pb = eva.pb != null ? parseStrictMarketNumber(eva.pb) : null;
        const pePctRaw = eva.pe_percentile != null ? parseStrictMarketNumber(eva.pe_percentile) : null;
        const pbPctRaw = eva.pb_percentile != null ? parseStrictMarketNumber(eva.pb_percentile) : null;
        const pePct = pePctRaw == null ? null : pePctRaw * 100;
        const pbPct = pbPctRaw == null ? null : pbPctRaw * 100;
        const divYield = eva.yeild != null ? parseStrictMarketNumber(eva.yeild) : null;
        const roe = eva.roe != null && eva.roe !== 0 ? parseStrictMarketNumber(eva.roe) : null;
        const evaType = eva.eva_type || '';
        if (pe && pe > 0) { record.peTtm = pe; parts.push(`PE(TTM): ${pe.toFixed(2)}`); }
        if (pePct !== null) { record.pePercentilePct = pePct; parts.push(`PE分位: ${pePct.toFixed(1)}%`); }
        if (pb && pb > 0) { record.pb = pb; parts.push(`PB: ${pb.toFixed(2)}`); }
        if (pbPct !== null) { record.pbPercentilePct = pbPct; parts.push(`PB分位: ${pbPct.toFixed(1)}%`); }
        if (roe && roe > 0) { record.roePct = roe * 100; parts.push(`ROE: ${(roe*100).toFixed(2)}%`); }
        if (divYield && divYield > 0) { record.dividendYieldPct = divYield * 100; parts.push(`股息率: ${(divYield*100).toFixed(2)}%`); }
        if (evaType === 'low') { record.valuationBand = 'LOW'; parts.push('【蛋卷评估: 低估】'); }
        else if (evaType === 'mid') { record.valuationBand = 'MID'; parts.push('【蛋卷评估: 正常估值】'); }
        else if (evaType === 'high') { record.valuationBand = 'HIGH'; parts.push('【蛋卷评估: 高估】'); }
      } else {
        parts.push('【估值数据未找到】');
      }
      return { record, text: parts.join(' | ') };
    });
    const results = resultRecords.map(item => item.text);
    const evidence = resultRecords.flatMap(({ record }) => {
      const entityRefs = [...new Set([
        record.code,
        record.code?.replace(/^(sh|sz)/i, ''),
        record.name,
      ].filter(Boolean))];
      const quoteStaleAfter = buildAshareQuoteStaleAfter(record.observedAt);
      const quoteStale = Boolean(quoteStaleAfter && fetchedAt >= quoteStaleAfter);
      const quoteStatus = record.price == null
        ? 'MISSING'
        : (!record.observedAt ? 'DEGRADED' : (quoteStale ? 'STALE' : 'READY'));
      const quoteReason = record.price == null
        ? 'MISSING_QUOTE_DATA'
        : (!record.observedAt ? 'MISSING_QUOTE_OBSERVED_AT' : (quoteStale ? 'QUOTE_STALE' : null));
      const quoteEvidence = createStructuredEvidence({
        status: quoteStatus,
        source: 'Tencent index quote', sourceKind: 'EXTERNAL', sourceUrl: priceUrl,
        provenance: 'EXTERNAL_API_RESPONSE', fetchedAt,
        observedAt: record.observedAt, effectiveAvailableAt: fetchedAt,
        staleAfter: quoteStaleAfter, rawOrDerived: 'RAW', reason: quoteReason,
        data: { code: record.code, name: record.name, price: record.price, changePct: record.changePct },
        evidenceType: record.observedAt ? 'MARKET_OBSERVATION' : 'NUMERIC',
        unit: 'INDEX_POINT', grain: 'index_quote', entityRefs,
        fieldRefs: [
          ...(record.price != null ? ['quote', 'price'] : []),
          ...(record.changePct != null ? ['changePct'] : []),
          ...(record.observedAt ? ['observedAt'] : []),
        ],
        inputRefs: [priceUrl],
        requiredFor: ['MARKET_PERMISSION', 'PRECISION_TRADE'],
        qualityFlags: [
          ...(record.price == null ? ['MISSING_QUOTE_DATA'] : []),
          ...(!record.observedAt ? ['MISSING_QUOTE_OBSERVED_AT'] : []),
          ...(quoteStale ? ['QUOTE_STALE'] : []),
        ],
      });
      const valuationValues = {
        peTtm: record.peTtm, pePercentilePct: record.pePercentilePct, pb: record.pb,
        pbPercentilePct: record.pbPercentilePct, roePct: record.roePct,
        dividendYieldPct: record.dividendYieldPct, valuationBand: record.valuationBand,
      };
      const hasValuation = Object.values(valuationValues).some(value => value != null);
      const valuationStaleAfter = addMilliseconds(record.valuationObservedAt, 30 * 24 * 60 * 60 * 1000);
      const valuationStale = Boolean(valuationStaleAfter && fetchedAt >= valuationStaleAfter);
      const valuationStatus = !hasValuation
        ? 'MISSING'
        : (!record.valuationObservedAt ? 'DEGRADED' : (valuationStale ? 'STALE' : 'READY'));
      const valuationReason = !hasValuation
        ? 'MISSING_VALUATION_DATA'
        : (!record.valuationObservedAt ? 'MISSING_VALUATION_OBSERVED_AT' : (valuationStale ? 'VALUATION_STALE' : null));
      const valuationFieldRefs = Object.entries(valuationValues)
        .filter(([, value]) => value != null)
        .map(([field]) => field);
      const valuationEvidence = createStructuredEvidence({
        status: valuationStatus,
        source: 'Danjuan index valuation', sourceKind: 'EXTERNAL', sourceUrl: evaUrl,
        provenance: 'EXTERNAL_API_RESPONSE', fetchedAt,
        observedAt: record.valuationObservedAt, effectiveAvailableAt: fetchedAt,
        staleAfter: valuationStaleAfter, rawOrDerived: 'RAW', reason: valuationReason,
        data: { code: record.code, name: record.name, ...valuationValues, valuationObservedAt: record.valuationObservedAt },
        evidenceType: record.valuationObservedAt ? 'MARKET_OBSERVATION' : 'NUMERIC',
        unit: 'declared_per_field', grain: 'index_valuation', entityRefs,
        fieldRefs: [
          ...(hasValuation ? ['valuation'] : []),
          ...valuationFieldRefs,
          ...(record.valuationObservedAt ? ['valuationObservedAt'] : []),
        ],
        inputRefs: [evaUrl],
        qualityFlags: [
          ...(hasValuation ? [] : ['MISSING_VALUATION_DATA']),
          ...(!record.valuationObservedAt && hasValuation ? ['MISSING_VALUATION_OBSERVED_AT'] : []),
          ...(valuationStale ? ['VALUATION_STALE'] : []),
        ],
      });
      return [quoteEvidence, valuationEvidence];
    });
    return {
      output: `【指数估值快照】\n\n${results.join('\n')}`, pendingActions: [],
      evidence,
    };
  } catch (e) {
    console.warn('[指数估值] 数据源处理失败:', e);
    return createToolSourceError({ source: 'index valuation sources', output: '指数估值数据获取失败；异常细节仅保留在本地日志。' });
  }
};

// ============================================================================
// 工具 17: 跨资产数据
// ============================================================================
const handleGetCrossAssetData = async (ctx) => {
  const fetchedAt = evidenceNow();
  const effectiveAvailableAt = parseObservationDate(fetchedAt);
  try {
    const fxUrl = `https://qt.gtimg.cn/q=fxUSDCNY,fxEURCNY,spAU9999`;
    const { text } = await fetchTextWithProxyFallback(ctx.settings, fxUrl, { signal: ctx.signal, encoding: 'gbk' });
    const parts = [];
    const observations = [];
    const tencentContract = {
      fxUSDCNY: { instrument: 'USD/CNY', assetClass: 'FX', unit: 'CNY_PER_USD', currency: 'USD', quoteCurrency: 'CNY', tradingCalendar: 'FX_24X5', timeZone: 'Asia/Shanghai' },
      fxEURCNY: { instrument: 'EUR/CNY', assetClass: 'FX', unit: 'CNY_PER_EUR', currency: 'EUR', quoteCurrency: 'CNY', tradingCalendar: 'FX_24X5', timeZone: 'Asia/Shanghai' },
      spAU9999: { instrument: 'AU9999', assetClass: 'COMMODITY', unit: 'CNY_PER_GRAM', currency: 'CNY', quoteCurrency: 'CNY', tradingCalendar: 'SGE', timeZone: 'Asia/Shanghai' },
    };
    (text||'').split(';').filter(l=>l.includes('v_')).forEach(line => {
      const variableCode = line.match(/v_([^=]+)/)?.[1] || '';
      const dataArr = line.substring(line.indexOf('="')+2,line.length-1).split('~');
      if (dataArr.length<5) return;
      const name = dataArr[1];
      const price = parseStrictMarketNumber(dataArr[3]);
      const isFx = variableCode.toLowerCase().startsWith('fx');
      const sourceChangeAmount = isFx ? parseStrictMarketNumber(dataArr[11]) : null;
      const sourceChangePct = isFx ? parseStrictMarketNumber(dataArr[12]) : null;
      const legacyPrevClose = parseStrictMarketNumber(dataArr[4]);
      const derivedPrevClose = price != null && sourceChangeAmount != null
        ? price - sourceChangeAmount
        : null;
      const prevClose = isFx
        ? (derivedPrevClose != null && derivedPrevClose > 0
          ? derivedPrevClose
          : (sourceChangePct == null && legacyPrevClose != null && legacyPrevClose > 0 ? legacyPrevClose : null))
        : legacyPrevClose;
      const pct = isFx && sourceChangePct != null
        ? sourceChangePct
        : (price != null && prevClose > 0 ? (price - prevClose) / prevClose * 100 : null);
      if (name && price != null) {
        const changeText = pct == null ? 'MISSING' : `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`;
        parts.push(`${name}: ${(name.includes('黄金') ? price.toFixed(2) : price.toFixed(4))} (${changeText})`);
        const timestamp = parseTencentQuoteTimestamp(isFx ? dataArr[5] : dataArr[30])
          || (isFx ? parseTencentQuoteTimestamp(dataArr[30]) : null);
        observations.push({
          ...(tencentContract[variableCode] || {
            instrument: variableCode || name, assetClass: 'UNKNOWN', unit: 'SOURCE_NATIVE_UNIT',
            currency: null, quoteCurrency: null, tradingCalendar: 'UNKNOWN', timeZone: 'Asia/Shanghai',
          }),
          name, value: price, previousClose: prevClose, changePct: pct,
          qualityFlags: prevClose == null ? ['MISSING_PREVIOUS_CLOSE'] : [],
          observedAt: timestamp?.observedAt || null, fetchedAt,
          source: 'Tencent quote', sourceUrl: fxUrl,
        });
      }
    });
    // 期货
    try {
      const futUrl = `https://hq.sinajs.cn/list=nf_CU0,nf_SC0`;
      const { text: futText } = await fetchTextWithProxyFallback(ctx.settings, futUrl, { signal: ctx.signal, encoding: 'gbk' });
      (futText||'').split(';').filter(l=>l.includes('hq_str_nf_')).forEach(line => {
        const contractCode = line.match(/hq_str_nf_([^=]+)/)?.[1] || '';
        const arr = line.substring(line.indexOf('="')+2,line.length-1).split(',');
        if (arr.length<7) return;
        const name = (arr[0]||'').replace('连续','主力');
        let price = parseStrictMarketNumber(arr[8]);
        if (price == null) price = parseStrictMarketNumber(arr[5]);
        if (price == null) price = parseStrictMarketNumber(arr[2]);
        if (price == null) price = parseStrictMarketNumber(arr[6]);
        const prevClose = parseStrictMarketNumber(arr[10]);
        const pct = price != null && prevClose > 0 ? (price - prevClose) / prevClose * 100 : null;
        if (name && price != null && price > 0) {
          const changeText = pct == null ? 'MISSING' : `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`;
          parts.push(`${name}: ${price.toFixed(2)} (${changeText})`);
          const isCopper = contractCode.toUpperCase().includes('CU');
          const observedAt = parseSinaFuturesObservedAt(arr[17], arr[1]);
          observations.push({
            instrument: contractCode || name, name, assetClass: 'COMMODITY_FUTURE',
            value: price, previousClose: prevClose, changePct: pct,
            unit: isCopper ? 'CNY_PER_TONNE' : 'CNY_PER_BARREL',
            currency: 'CNY', quoteCurrency: 'CNY', tradingCalendar: 'SHFE_OR_INE',
            timeZone: 'Asia/Shanghai', observedAt, fetchedAt,
            qualityFlags: prevClose == null ? ['MISSING_PREVIOUS_CLOSE'] : [],
            source: 'Sina futures', sourceUrl: futUrl,
          });
        }
      });
    } catch (error) {
      throwIfCancelled(ctx, error);
      parts.push('期货数据暂时获取失败');
    }
    const evidence = observations.map(item => {
      const staleAfter = buildCrossAssetQuoteStaleAfter(item.observedAt, fetchedAt, item.tradingCalendar);
      const stale = Boolean(staleAfter && fetchedAt >= staleAfter);
      const missingEffectiveAvailableAt = !effectiveAvailableAt;
      return createStructuredEvidence({
        status: !item.observedAt || missingEffectiveAvailableAt
          ? 'DEGRADED'
          : (stale ? 'STALE' : (item.qualityFlags?.length ? 'DEGRADED' : 'READY')),
        source: item.source, sourceKind: 'EXTERNAL', sourceUrl: item.sourceUrl,
        provenance: 'EXTERNAL_API_RESPONSE', fetchedAt, observedAt: item.observedAt, effectiveAvailableAt, staleAfter,
        rawOrDerived: 'RAW', reason: !item.observedAt
          ? 'MISSING_SOURCE_OBSERVED_AT'
          : (missingEffectiveAvailableAt
            ? 'MISSING_EFFECTIVE_AVAILABLE_AT'
            : (stale ? 'QUOTE_STALE' : (item.qualityFlags?.[0] || null))),
        data: item, evidenceType: 'NUMERIC', unit: item.unit, grain: 'cross_asset_quote',
        entityRefs: [item.instrument].filter(Boolean),
        fieldRefs: ['instrument', 'name', 'value', 'previousClose', 'changePct', 'observedAt', 'tradingCalendar', 'unit'],
        requiredFor: ['OPTIONAL_CONTEXT'],
        qualityFlags: [
          ...(!item.observedAt ? ['MISSING_OBSERVED_AT'] : []),
          ...(missingEffectiveAvailableAt ? ['MISSING_EFFECTIVE_AVAILABLE_AT'] : []),
          ...(stale ? ['QUOTE_STALE'] : []),
          ...(item.qualityFlags || []),
        ],
      });
    });
    if (evidence.length === 0) {
      evidence.push(createStructuredEvidence({
        status: 'MISSING', source: 'Tencent FX/Gold + Sina futures', sourceKind: 'EXTERNAL',
        sourceUrl: fxUrl, provenance: 'EXTERNAL_API_RESPONSE', fetchedAt, rawOrDerived: 'RAW',
        observedAt: null, effectiveAvailableAt, staleAfter: null,
        reason: 'MISSING_CROSS_ASSET_QUOTES', data: { observations: [] }, evidenceType: 'NUMERIC',
        unit: 'declared_per_asset', grain: 'cross_asset_quote',
        entityRefs: [], fieldRefs: ['observations'], requiredFor: ['OPTIONAL_CONTEXT'], inputRefs: [fxUrl],
        qualityFlags: ['MISSING_CROSS_ASSET_QUOTES'],
      }));
    }
    return {
      output: `【国内跨资产宏观快照】\n${parts.join('\n')}\n\n📌 USD/CNY↑=人民币贬值 | 铜↑=复苏 | 原油↑=通胀 | 黄金↑=避险\n👉 隔夜外盘仅以当前上下文实际附带的 EvidenceEnvelope 为准；本工具不提供 VIX；跨资产报价不替代主力资金流证据或市场核心证据。`,
      pendingActions: [], evidence,
    };
  } catch (e) {
    throwIfCancelled(ctx, e);
    console.warn('[跨资产数据] 数据源处理失败:', e);
    return createToolSourceError({ source: 'cross-asset sources' });
  }
};

// ============================================================================
// 工具 18: 债市数据
// ============================================================================
const fetchBondCreditSpreadWorker = async (settings = {}, signal) => {
  const configuredUrl = String(settings.cfWorkerUrl || '').trim().replace(/\/+$/, '');
  const secret = String(settings.cfWorkerSecret || '').trim();
  if (!configuredUrl || !secret) {
    const error = new Error('BOND_CREDIT_SPREAD_WORKER_NOT_CONFIGURED');
    error.code = 'BOND_CREDIT_SPREAD_WORKER_NOT_CONFIGURED';
    throw error;
  }
  const endpoint = configuredUrl.endsWith('/api/bond-credit-spreads')
    ? configuredUrl
    : `${configuredUrl}/api/bond-credit-spreads`;
  const response = await fetch(endpoint, {
    method: 'GET',
    cache: 'no-store',
    signal,
    headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
  });
  let payload = null;
  try { payload = await response.json(); } catch { /* 由下方统一转换为来源错误 */ }
  if (!payload || payload.schemaVersion !== 'bond-credit-spread.v1') {
    const error = new Error(payload?.reason || `BOND_CREDIT_SPREAD_WORKER_HTTP_${response.status}`);
    error.code = payload?.reason || `BOND_CREDIT_SPREAD_WORKER_HTTP_${response.status}`;
    throw error;
  }
  if (payload.status === 'ERROR') {
    const error = new Error(payload.reason || 'CHINABOND_CURVE_SOURCE_UNAVAILABLE');
    error.code = payload.reason || 'CHINABOND_CURVE_SOURCE_UNAVAILABLE';
    throw error;
  }
  const validStatuses = new Set(['READY', 'DEGRADED', 'STALE', 'MISSING']);
  const validSource = payload.sourceUrl === CHINABOND_PUBLIC_CURVE_URL;
  const validSpreads = Array.isArray(payload.spreads) && payload.spreads.every(item => (
    item
    && typeof item.spreadKey === 'string'
    && ['AAA_CP_NOTE_MINUS_GOVERNMENT', 'AAA_COMMERCIAL_BANK_MINUS_GOVERNMENT'].includes(item.spreadKey)
    && CREDIT_SPREAD_MATURITIES.includes(item.maturityYears)
    && item.rating === 'AAA'
    && Number.isFinite(item.maturityYears)
    && Number.isFinite(item.governmentYieldPct)
    && Number.isFinite(item.creditYieldPct)
    && Number.isFinite(item.spreadBps)
    && item.unit === 'BASIS_POINTS'
  ));
  const requiresCompleteDirection = payload.status === 'READY' && payload.directionAvailable === true;
  const validDirections = Array.isArray(payload.spreads) && payload.spreads.every(item => {
    const hasDirection = item.direction !== undefined || item.previousAsOf !== undefined
      || item.previousSpreadBps !== undefined || item.deltaBps !== undefined;
    if (!hasDirection && !requiresCompleteDirection) return true;
    const validDirection = ['TIGHTENING', 'WIDENING', 'FLAT'].includes(item.direction);
    const previousDate = parseMarketBarObservedAt(item.previousAsOf);
    return validDirection
      && previousDate
      && item.previousAsOf < item.asOf
      && Number.isFinite(item.previousSpreadBps)
      && Number.isFinite(item.deltaBps)
      && Math.abs(item.deltaBps - (item.spreadBps - item.previousSpreadBps)) < 0.0001
      && (!payload.previousAsOf || item.previousAsOf === payload.previousAsOf);
  });
  const identityKeys = payload.spreads.map(item => `${item.spreadKey}:${item.maturityYears}`);
  const hasDuplicateIdentity = new Set(identityKeys).size !== identityKeys.length;
  const validObservationTimes = payload.status !== 'READY'
    || (parseObservationDate(payload.observedAt)
      && parseObservationDate(payload.effectiveAvailableAt)
      && parseObservationDate(payload.fetchedAt)
      && parseObservationDate(payload.staleAfter));
  const validObservationDates = payload.status !== 'READY' && payload.spreads.length === 0
    ? true
    : parseMarketBarObservedAt(payload.asOf)
      && validSpreads
      && payload.spreads.every(item => parseMarketBarObservedAt(item.asOf) && item.asOf === payload.asOf);
  const readyFamiliesComplete = payload.status !== 'READY' || ['AAA_CP_NOTE_MINUS_GOVERNMENT', 'AAA_COMMERCIAL_BANK_MINUS_GOVERNMENT']
    .every(spreadKey => CREDIT_SPREAD_MATURITIES.every(maturity => identityKeys.includes(`${spreadKey}:${maturity}`)));
  const validPreviousAsOf = payload.directionAvailable
    ? Boolean(payload.previousAsOf)
      && parseMarketBarObservedAt(payload.previousAsOf)
      && payload.previousAsOf < payload.asOf
    : !payload.previousAsOf || (
      parseMarketBarObservedAt(payload.previousAsOf)
      && payload.previousAsOf < payload.asOf
    );
  if (!validStatuses.has(payload.status) || !validSource || !validSpreads || !validDirections || !validPreviousAsOf || !validObservationTimes || !validObservationDates || hasDuplicateIdentity || !readyFamiliesComplete) {
    const error = new Error('BOND_CREDIT_SPREAD_WORKER_SCHEMA_INVALID');
    error.code = 'BOND_CREDIT_SPREAD_WORKER_SCHEMA_INVALID';
    throw error;
  }
  return payload;
};

const handleGetBondMarketData = async (ctx) => {
  const fetchedAt = evidenceNow();
  try {
    const payload = await fetchBondCreditSpreadWorker(ctx.settings, ctx.signal);
    const sourceUrl = payload.sourceUrl || CHINABOND_PUBLIC_CURVE_URL;
    const observedAt = payload.observedAt || null;
    const staleAfter = payload.staleAfter || addMilliseconds(observedAt, 96 * 60 * 60 * 1000);
    const stale = Boolean(staleAfter && fetchedAt >= staleAfter);
    const overallStatus = payload.status === 'MISSING'
      ? 'MISSING'
      : (stale ? 'STALE' : payload.status);
    const overallReason = overallStatus === 'STALE' ? 'CHINABOND_CURVE_STALE' : payload.reason;
    const observations = Array.isArray(payload.spreads) ? payload.spreads : [];
    const lines = observations.map(item => (
      `${item.label} | ${item.maturityYears}Y | 评级=${item.rating} | 国债=${item.governmentYieldPct.toFixed(4)}% | 信用曲线=${item.creditYieldPct.toFixed(4)}% | 利差=${item.spreadBps.toFixed(2)} bp | 观测日=${item.asOf}`
      + (item.direction
        ? ` | 前日利差=${item.previousSpreadBps.toFixed(2)} bp | 变动=${item.deltaBps.toFixed(2)} bp | 方向=${({ TIGHTENING: '收窄', WIDENING: '走阔', FLAT: '持平' })[item.direction]}`
        : '')
    ));
    const output = [
      '【中债同日同期限信用利差】',
      `来源：中央国债登记结算有限责任公司公开曲线 | 数据日：${payload.asOf || 'MISSING'} | 观测时点：${observedAt || 'MISSING'}`,
      '定义：同日同期限 AAA 信用曲线到期收益率 - 国债到期收益率；单位 bp。负值保留原值，不代表解析错误。',
      payload.directionAvailable && payload.previousAsOf
        ? `方向基准：前一有效交易日 ${payload.previousAsOf}；仅使用每条记录明确返回的 deltaBps/方向。`
        : '方向缺口：未取得前一有效交易日同期限曲线；不得推断收窄或走阔。',
      ...lines,
      ...(overallStatus === 'READY' ? [] : [`数据状态：${overallStatus} | 原因：${overallReason || 'MISSING'}`]),
      '使用限制：公开页面数据用于个人分析的许可边界仍需产品所有者确认；未确认前不得包装为官方投资基准或对外衍生产品。',
    ].join('\n');
    const familyKeys = ['AAA_CP_NOTE_MINUS_GOVERNMENT', 'AAA_COMMERCIAL_BANK_MINUS_GOVERNMENT'];
    const evidence = familyKeys.map(spreadKey => {
      const familyObservations = observations.filter(item => item.spreadKey === spreadKey);
      const familyComplete = familyObservations.length === 4;
      const familyStatus = overallStatus === 'STALE'
        ? 'STALE'
        : (overallStatus !== 'READY'
          ? (familyObservations.length ? overallStatus : 'MISSING')
          : (familyComplete && observedAt ? 'READY' : (familyObservations.length ? 'DEGRADED' : 'MISSING')));
      const familyReason = familyStatus === 'STALE'
        ? 'CHINABOND_CURVE_STALE'
        : (familyStatus === 'MISSING'
          ? 'CHINABOND_CURVE_FAMILY_MISSING'
          : (familyStatus !== 'READY'
            ? (payload.reason || (familyComplete ? 'CHINABOND_CURVE_SOURCE_DEGRADED' : 'CHINABOND_CURVE_FAMILY_PARTIAL'))
            : (familyComplete ? null : 'CHINABOND_CURVE_FAMILY_PARTIAL')));
      return createStructuredEvidence({
        status: familyStatus,
        source: 'ChinaBond CCDC public yield curves',
        sourceKind: 'EXTERNAL',
        sourceUrl,
        provenance: 'EXTERNAL_API_RESPONSE',
        fetchedAt,
        observedAt,
        publishedAt: null,
        effectiveAvailableAt: payload.effectiveAvailableAt || fetchedAt,
        staleAfter,
        rawOrDerived: 'DERIVED',
        methodVersion: 'ccdc.same-date-same-maturity.v1',
        reason: familyReason,
        data: {
          spreadKey,
          asOf: payload.asOf || null,
          previousAsOf: payload.previousAsOf || null,
          directionAvailable: Boolean(payload.directionAvailable),
          observations: familyObservations,
          scheduledPublicationAt: payload.scheduledPublicationAt || null,
          publicationSchedule: '17:30 Asia/Shanghai on trading days',
          usageRestriction: 'PUBLIC_PAGE_LICENSE_REVIEW_REQUIRED',
        },
        evidenceType: observedAt ? 'MARKET_OBSERVATION' : 'NUMERIC',
        unit: 'BASIS_POINTS',
        grain: `ccdc_${spreadKey.toLowerCase()}_by_maturity`,
        inputRefs: [sourceUrl, `CCDC:${spreadKey}`],
        entityRefs: [...new Set([
          spreadKey,
          ...familyObservations.map(item => `${item.maturityYears}Y`),
        ])],
        fieldRefs: ['spreadKey', 'label', 'maturityYears', 'rating', 'governmentYieldPct', 'creditYieldPct', 'spreadBps', 'unit', 'asOf'],
        requiredFor: [],
        qualityFlags: [
          'CCDC_PUBLIC_PAGE',
          'PUBLIC_PAGE_LICENSE_REVIEW_REQUIRED',
          ...(!payload.directionAvailable ? ['DIRECTION_UNAVAILABLE_WITHOUT_PRIOR_CURVE'] : []),
          ...(familyStatus !== 'READY' ? [familyReason] : []),
          ...observations.filter(item => item.spreadKey === spreadKey).flatMap(item => item.qualityFlags || []),
        ].filter(Boolean),
      });
    });
    return {
      output,
      pendingActions: [],
      evidence,
    };
  } catch (error) {
    if (ctx.signal?.aborted || error?.name === 'AbortError') throw error;
    return createToolSourceError({
      source: 'ChinaBond CCDC public yield curves',
      reason: error?.code || 'CHINABOND_CURVE_SOURCE_UNAVAILABLE',
      output: '中债公开收益率曲线暂时不可用；未使用债券指数涨跌幅替代信用利差。',
    });
  }
};

// 工具 19: 宏观指标
// ============================================================================
const handleGetMacroData = async (ctx) => {
  const fetchStartedAt = new Date().toISOString();
  try {
    const indicators = [];
    const fieldRecords = [];
    const recordField = ({ indicator, label, value, unit, source, sourceUrl, sourceField = null, observationPeriod = null, publishedAt = null, publicationTimeGranularity = null, reason = null }) => {
      const missing = value == null;
      const fieldReason = missing
        ? (reason || 'SOURCE_FIELD_MISSING_OR_FETCH_FAILED')
        : (publishedAt ? null : 'MISSING_SOURCE_PUBLICATION_TIME');
      const record = {
        indicator, label, value, unit, frequency: 'MONTHLY', source, sourceUrl,
        sourceField, observationPeriod, publishedAt, publicationTimeGranularity,
        status: missing ? 'MISSING' : (publishedAt ? 'READY' : 'DEGRADED'),
        reason: fieldReason,
      };
      fieldRecords.push(record);
      indicators.push(
        `${label}: ${value ?? 'MISSING'} | 单位=${unit} | 频率=MONTHLY | 来源=${source} | 观测期=${observationPeriod || 'MISSING'} | 来源发布时间=${publishedAt || 'MISSING'}`
        + (indicator === 'PMI' && value != null
          ? ` | 状态=${value > 50 ? '扩张' : value < 50 ? '收缩' : '荣枯线'}`
          : ''),
      );
      return record;
    };

    const cpiUrl = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_CPI&columns=ALL&pageNumber=1&pageSize=1&sortColumns=REPORT_DATE&sortTypes=-1`;
    try {
      const { data: d } = await fetchJsonWithProxyFallback(ctx.settings, cpiUrl, { signal: ctx.signal });
      const item = d?.result?.data?.[0];
      const observationPeriod = item?.REPORT_DATE || null;
      const publication = parseMacroPublication(item);
      const sourceField = ['NATIONAL_SAME', 'CPI_GR', 'CPI_SAME'].find(field => parseStrictMarketNumber(item?.[field]) != null) || null;
      recordField({
        indicator: 'CPI', label: 'CPI同比', value: parseStrictMarketNumber(item?.[sourceField]), unit: '%',
        source: 'Eastmoney RPT_ECONOMY_CPI', sourceUrl: cpiUrl, sourceField, observationPeriod,
        publishedAt: publication?.publishedAt || null,
        publicationTimeGranularity: publication?.publicationTimeGranularity || null,
      });
    } catch (error) {
      throwIfCancelled(ctx, error);
      recordField({
        indicator: 'CPI', label: 'CPI同比', value: null, unit: '%',
        source: 'Eastmoney RPT_ECONOMY_CPI', sourceUrl: cpiUrl,
      });
    }

    const pmiUrl = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_PMI&columns=ALL&pageNumber=1&pageSize=1&sortColumns=REPORT_DATE&sortTypes=-1`;
    try {
      const { data: d } = await fetchJsonWithProxyFallback(ctx.settings, pmiUrl, { signal: ctx.signal });
      const item = d?.result?.data?.[0];
      const observationPeriod = item?.REPORT_DATE || null;
      const publication = parseMacroPublication(item);
      const sourceField = ['PMI_GR', 'PMI', 'MAKE_INDEX', 'MANUFACTURING_PMI'].find(field => parseStrictMarketNumber(item?.[field]) != null) || null;
      recordField({
        indicator: 'PMI', label: '制造业PMI', value: parseStrictMarketNumber(item?.[sourceField]), unit: 'INDEX_POINT',
        source: 'Eastmoney RPT_ECONOMY_PMI', sourceUrl: pmiUrl, sourceField, observationPeriod,
        publishedAt: publication?.publishedAt || null,
        publicationTimeGranularity: publication?.publicationTimeGranularity || null,
      });
    } catch (error) {
      throwIfCancelled(ctx, error);
      recordField({
        indicator: 'PMI', label: '制造业PMI', value: null, unit: 'INDEX_POINT',
        source: 'Eastmoney RPT_ECONOMY_PMI', sourceUrl: pmiUrl,
      });
    }
    indicators.push('M2/社融/LPR：请读取本轮【预计算量化数据快照】；若状态为 MISSING/DEGRADED，必须原样报告 DATA_GAP，不得用搜索结果或心算补齐。');
    const requestCompletedAt = new Date().toISOString();
    const fieldEvidence = fieldRecords.map(record => {
      const observedAt = record.publishedAt || null;
      const staleAfter = addMilliseconds(observedAt, 45 * 24 * 60 * 60 * 1000);
      const isStale = Boolean(staleAfter && requestCompletedAt >= staleAfter);
      const status = record.status === 'MISSING' ? 'MISSING' : (isStale ? 'STALE' : record.status);
      const reason = status === 'STALE' ? 'MACRO_VALUE_STALE' : record.reason;
      return createStructuredEvidence({
      status,
      source: record.source,
      sourceKind: 'EXTERNAL',
      sourceUrl: record.sourceUrl,
      provenance: 'EXTERNAL_API_RESPONSE',
      fetchedAt: requestCompletedAt,
      effectiveAvailableAt: requestCompletedAt,
      observedAt,
      publishedAt: record.publishedAt,
      staleAfter,
      rawOrDerived: 'RAW',
      reason,
      data: record,
      evidenceType: observedAt ? 'MARKET_OBSERVATION' : 'NUMERIC',
      unit: record.unit,
      grain: 'macro_indicator',
      entityRefs: [record.indicator],
      fieldRefs: ['indicator', 'value', 'unit', 'observationPeriod', 'publishedAt', 'publicationTimeGranularity', 'sourceField'],
      requiredFor: [], inputRefs: [record.sourceUrl],
      qualityFlags: record.status === 'MISSING'
        ? ['SOURCE_FIELD_MISSING_OR_FETCH_FAILED', 'MISSING_OBSERVED_AT']
        : [
          ...(record.publishedAt
            ? (record.publicationTimeGranularity === 'DATE' ? ['SOURCE_PUBLICATION_DATE_ONLY'] : [])
            : ['MISSING_SOURCE_PUBLICATION_TIME', 'MISSING_OBSERVED_AT']),
          ...(isStale ? ['MACRO_VALUE_STALE'] : []),
        ],
      });
    });
    return {
      output: `【宏观经济指标快照】\n抓取开始=${fetchStartedAt} | 请求完成=${requestCompletedAt}\n\n${indicators.join('\n\n')}\n\n📌 CPI<2%=低通胀 | PMI>50=经济扩张`,
      pendingActions: [],
      evidence: fieldEvidence,
    };
  } catch (e) {
    console.warn('[宏观数据] 数据源处理失败:', e);
    return createToolSourceError({ source: 'macro sources' });
  }
};

// ============================================================================
// 工具 20-21: 市场复核快照相关
// ============================================================================
export const fetchShanghaiCompositeDailyCloses = async (settings, signal) => {
  const code = 'sh000001';
  const targetUrl = `https://ifzq.gtimg.cn/appstock/app/kline/kline?param=${code},day,,,250,`;
  const { data: payload } = await fetchJsonWithProxyFallback(settings, targetUrl, { signal });
  const rows = payload?.data?.[code]?.day || payload?.data?.[code]?.qfqday || [];
  return rows.map(row => ({ date: row[0], close: parseStrictMarketNumber(row[2]) }))
    .filter(row => parseMarketBarObservedAt(row.date) && Number.isFinite(row.close) && row.close > 0);
};

const handleGetRecentScores = async (ctx) => {
  const days = ctx.args.days || 5;
  const fetchedAt = evidenceNow();
  const asIso = value => {
    const resolved = value?.toDate ? value.toDate() : new Date(value);
    return Number.isNaN(resolved.getTime()) ? null : resolved.toISOString();
  };
  const missingHistoryResult = (reason, output) => ({
    output, pendingActions: [], evidence: [createStructuredEvidence({
      status: 'MISSING', source: 'Firestore market_assessments', provenance: RESULT_PROVENANCE.HUMAN_REVIEW,
      fetchedAt, effectiveAvailableAt: fetchedAt, observedAt: null, staleAfter: null,
      rawOrDerived: 'RAW', reason, data: null, evidenceType: 'TEXT', unit: 'NOT_APPLICABLE',
      grain: 'market_review_history', entityRefs: [],
      fieldRefs: ['reviews', 'previousPermission', 'querySucceeded'], requiredFor: ['MARKET_PERMISSION'],
      qualityFlags: [reason],
    })],
  });
  if (!ctx.firestoreContext?.db || !ctx.firestoreContext?.userId || !ctx.firestoreContext?.appId) {
    return missingHistoryResult('MISSING_FIRESTORE_CONTEXT', '【系统提示】市场复核快照存储未就绪；本轮不得假定存在历史许可。');
  }
  try {
    const { db, userId, appId } = ctx.firestoreContext;
    const snapshotsRef = collection(db, 'artifacts', appId, 'users', userId, 'market_assessments');
    const q = query(snapshotsRef, orderBy('createdAt', 'desc'), limit(20));
    const snapshot = await getDocs(q);
    const officialReviews = selectLatestMarketReviews(snapshot.docs
      .filter(item => item.data().reviewType === 'CLOSE_OFFICIAL')
      .map(item => ({ id: item.id, ref: item.ref, ...item.data() })))
      .slice(0, Math.min(days, 30));
    if (officialReviews.length === 0) {
      return {
        output: `近 ${days} 条内无收盘正式市场复核记录。这是已确认的首次复核空状态；首条 CLOSE_OFFICIAL 必须使用 previousPermission=NONE、permissionChanged=false。`,
        pendingActions: [],
        evidence: [createStructuredEvidence({
          status: 'READY', source: 'Firestore market_assessments', provenance: RESULT_PROVENANCE.HUMAN_REVIEW,
          fetchedAt, effectiveAvailableAt: fetchedAt, usage: 'CURRENT_DECISION', rawOrDerived: 'RAW',
          reason: null, data: { reviews: [], previousPermission: 'NONE', querySucceeded: true },
          evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'market_review_history',
          entityRefs: [], fieldRefs: ['reviews', 'previousPermission', 'querySucceeded'], requiredFor: ['MARKET_PERMISSION'],
          qualityFlags: ['CONFIRMED_EMPTY_STATE'],
        })],
      };
    }
    let outcomeBars = [];
    try {
      outcomeBars = await fetchShanghaiCompositeDailyCloses(ctx.settings, ctx.signal);
    } catch (error) {
      throwIfCancelled(ctx, error);
      outcomeBars = [];
    }
    const computedOutcomesById = new Map();
    for (const review of officialReviews) {
      const outcomes = calculateMarketReviewOutcomes(review, outcomeBars);
      const hasReadyOutcome = outcomes.t7.status === 'READY' || outcomes.t20.status === 'READY';
      const outcomeComputedAt = review.outcomeComputedAt || evidenceNow();
      if (hasReadyOutcome) computedOutcomesById.set(review.id, { outcomes, outcomeComputedAt });
    }
    let output = `${formatResultProvenance(RESULT_PROVENANCE.HUMAN_REVIEW)}\n【收盘正式市场复核历史 — 最近 ${officialReviews.length} 条】\n`;
    output += '旧双核评分已归档，不在此处读取或参与判断。\n';
    output += '每条仅保留决策摘要：许可、7/20日情景、入场计划、变化原因、关键反证与缺口。\n';
    officialReviews.forEach(review => {
      const computedOutcomeRecord = computedOutcomesById.get(review.id);
      const evidencedOutcomes = computedOutcomeRecord?.outcomes
        || (review.outcomeComputedAt ? review.outcomes : undefined);
      const s = {
        ...(buildMarketReviewDigest(review) || review),
        outcomes: evidencedOutcomes,
      };
      const timeStr = s.createdAt ? new Date(s.createdAt).toLocaleString('zh-CN', {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}) : '';
      let line = `\n${s.date}${timeStr ? ' '+timeStr : ''} | `;
      if (s.permission) {
        const assessment = s;
        line += `上次=${s.previousPermission || 'NONE'}→许可=${assessment.permission || '?'} 上限=${assessment.equityCeilingPct ?? '?'}% 新增风险=${assessment.allowNewRisk ? '允许' : '暂停'}`;
        if (assessment.currentEquityPct != null) line += ` 当前=${assessment.currentEquityPct}%`;
        if (assessment.dataAsOf) line += ` 数据截至=${assessment.dataAsOf}`;
        if (assessment.outlook7d) line += ` | 7日=${assessment.outlook7d.scenario || '?'}(${assessment.outlook7d.confidence || '?'})`;
        if (assessment.outlook20d) line += ` | 20日=${assessment.outlook20d.scenario || '?'}(${assessment.outlook20d.confidence || '?'})`;
        if (assessment.entryPlaybook) {
          const playbook = assessment.entryPlaybook;
          line += ` | 入场剧本=${playbook.posture || '?'} 不追高=${playbook.noChaseRule || '未记录'} 下次复核=${playbook.nextReviewTrigger || '未记录'}`;
          if (Array.isArray(playbook.plans) && playbook.plans.length > 0) {
            line += ` | 计划=${playbook.plans.map(plan => `${plan.target || '?'}:${plan.action || '?'};窗口=${plan.entryWindow || '?'};触发=${plan.trigger || '?'};金额=${plan.amountPlan || '?'};失效=${plan.invalidation || '?'}`).join('；')}`;
          }
        }
        if (Array.isArray(assessment.evidenceSources) && assessment.evidenceSources.length > 0) {
          line += ` | 来源=${assessment.evidenceSources.map(item => `${item.source || '?'}@${item.asOf || '?'}`).join(', ')}`;
        }
        if (s.changeReason) line += ` | 原因:${s.changeReason}`;
        if (assessment.dataGaps) line += ` | 缺口:${assessment.dataGaps}`;
      }
      if (s.outcomes?.t7?.status === 'READY') {
        line += ` | ${formatResultProvenance(RESULT_PROVENANCE.PROGRAM_PRECOMPUTED)}T+7实际=${s.outcomes.t7.returnPct >= 0 ? '+' : ''}${s.outcomes.t7.returnPct}% MDD=${s.outcomes.t7.maxDrawdownPct}%`;
      }
      if (s.outcomes?.t20?.status === 'READY') {
        line += ` | ${formatResultProvenance(RESULT_PROVENANCE.PROGRAM_PRECOMPUTED)}T+20实际=${s.outcomes.t20.returnPct >= 0 ? '+' : ''}${s.outcomes.t20.returnPct}% MDD=${s.outcomes.t20.maxDrawdownPct}%`;
      }
      output += line + '\n';
    });
    const evidence = [];
    for (const review of officialReviews) {
      const effectiveAvailableAt = asIso(review.createdAt);
      if (!effectiveAvailableAt) {
        evidence.push(createStructuredEvidence({
          status: 'MISSING', source: 'Firestore market_assessments', provenance: RESULT_PROVENANCE.HUMAN_REVIEW,
          fetchedAt, rawOrDerived: 'RAW', reason: 'MISSING_REVIEW_CREATED_AT', data: { id: review.id },
          evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'market_review_history',
          entityRefs: [review.id].filter(Boolean), fieldRefs: ['id', 'createdAt'], requiredFor: ['MARKET_PERMISSION'],
          qualityFlags: ['MISSING_EFFECTIVE_AVAILABLE_AT'],
        }));
        continue;
      }
      const { outcomes: _outcomes, outcomeComputedAt: _outcomeComputedAt, ref: _ref, ...reviewWithoutFutureOutcome } = review;
      evidence.push(createStructuredEvidence({
        status: 'READY', source: 'Firestore market_assessments', provenance: RESULT_PROVENANCE.HUMAN_REVIEW,
        fetchedAt, effectiveAvailableAt, usage: 'HISTORICAL_REPLAY', rawOrDerived: 'RAW', reason: null,
        data: reviewWithoutFutureOutcome, evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'market_review_history',
        entityRefs: [review.id, review.date].filter(Boolean),
        fieldRefs: ['date', 'reviewType', 'previousPermission', 'permissionChanged', 'changeReason', 'decisionSummary', 'marketAssessment'],
        requiredFor: ['MARKET_PERMISSION'], qualityFlags: [],
      }));
      const computed = computedOutcomesById.get(review.id);
      const evidencedOutcomeRecord = computed || (
        review.outcomes && review.outcomeComputedAt
          ? { outcomes: review.outcomes, outcomeComputedAt: review.outcomeComputedAt }
          : null
      );
      const outcomeAvailableAt = asIso(evidencedOutcomeRecord?.outcomeComputedAt);
      if (evidencedOutcomeRecord?.outcomes && outcomeAvailableAt) {
        evidence.push(createStructuredEvidence({
          status: 'READY', source: 'Tencent Shanghai Composite K-line',
          sourceKind: 'EXTERNAL', sourceUrl: 'https://ifzq.gtimg.cn/appstock/app/kline/kline',
          provenance: RESULT_PROVENANCE.PROGRAM_PRECOMPUTED, fetchedAt,
          effectiveAvailableAt: outcomeAvailableAt, usage: 'HISTORICAL_REPLAY', rawOrDerived: 'DERIVED',
          reason: null, data: { reviewId: review.id, outcomes: evidencedOutcomeRecord.outcomes }, evidenceType: 'NUMERIC',
          unit: 'percent', grain: 'T+7_and_T+20_trading_days', methodVersion: 'market-review-outcomes.v1',
          inputRefs: [`review:${review.id}`, 'Tencent:sh000001:day'],
          entityRefs: [review.id, 'sh000001'].filter(Boolean), fieldRefs: ['reviewId', 'outcomes'], requiredFor: [], qualityFlags: [],
        }));
      }
    }
    return { output, pendingActions: [], evidence };
  } catch (e) {
    throwIfCancelled(ctx, e);
    console.warn('[市场复核历史] 查询失败:', e);
    return missingHistoryResult('HISTORY_QUERY_ERROR', '市场复核历史查询异常。本轮不得使用历史许可作修正。');
  }
};

const handleStoreScoringSnapshot = async (ctx) => {
  return {
    output: '【系统提示】市场复核快照已生成待持久化记录，等待前端落库；本次调用不代表已经保存到云端。',
    pendingActions: [{
      ...ctx.args, toolType: 'score_record', createdAt: new Date().toISOString(),
      actionReceipt: ctx.toolCallId || null,
    }],
    evidence: [createActionAcknowledgementEvidence('score_record', {
      reviewType: ctx.args.reviewType || null, callId: ctx.toolCallId || null,
    })],
  };
};

const MARKET_OPPORTUNITY_STATUSES = new Set(['WATCHING', 'ARMED', 'ENTERABLE', 'INVALIDATED', 'DISMISSED']);

const getOpportunityStore = (firestoreContext) => {
  if (!firestoreContext?.db || !firestoreContext?.userId || !firestoreContext?.appId) return null;
  return collection(
    firestoreContext.db,
    'artifacts', firestoreContext.appId, 'users', firestoreContext.userId, 'market_opportunities',
  );
};

const handleGetMarketOpportunities = async (ctx) => {
  const fetchedAt = evidenceNow();
  const opportunityFieldRefs = [
    'opportunityKey', 'title', 'targetType', 'fundCode', 'fundName', 'status',
    'entryTrigger', 'invalidation', 'dataAsOf', 'permissionAtDecision',
  ];
  const opportunitiesRef = getOpportunityStore(ctx.firestoreContext);
  if (!opportunitiesRef) {
    return {
      output: '【系统提示】市场机会池存储未就绪；本轮不得假定存在历史机会，但仍必须基于当日行情完成“今日新机会扫描”。若发现机会，只能在最终回复列为“未保存候选”，不得伪称已保存。',
      pendingActions: [], evidence: [createStructuredEvidence({
        status: 'MISSING', source: 'Firestore market_opportunities', provenance: 'USER_REVIEW_RECORD', fetchedAt,
        effectiveAvailableAt: fetchedAt, observedAt: null, staleAfter: null,
        rawOrDerived: 'RAW', reason: 'MISSING_FIRESTORE_CONTEXT', data: null,
        evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'market_opportunity_history',
        entityRefs: [], fieldRefs: opportunityFieldRefs, requiredFor: ['MARKET_REVIEW'],
        qualityFlags: ['MISSING_FIRESTORE_CONTEXT'],
      })],
    };
  }

  try {
    const snapshot = await getDocs(opportunitiesRef);
    const active = snapshot.docs
      .map(item => ({ id: item.id, ...item.data() }))
      .filter(item => ['WATCHING', 'ARMED', 'ENTERABLE'].includes(item.status))
      .sort((left, right) => String(right.updatedAt || '').localeCompare(String(left.updatedAt || '')));

    if (active.length === 0) {
      return {
        output: '【独立市场机会池】查询已成功确认当前没有活跃机会。可基于本次市场数据发现并写入新的主题或基金机会。',
        pendingActions: [], evidence: [createStructuredEvidence({
          status: 'READY', source: 'Firestore market_opportunities', provenance: 'USER_REVIEW_RECORD', fetchedAt,
          effectiveAvailableAt: fetchedAt, observedAt: null, staleAfter: null,
          rawOrDerived: 'RAW', reason: null,
          data: { opportunities: [], querySucceeded: true, historyComplete: true },
          evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'market_opportunity_history',
          entityRefs: [], fieldRefs: [...opportunityFieldRefs, 'querySucceeded', 'historyComplete'], requiredFor: ['MARKET_REVIEW'],
          qualityFlags: ['CONFIRMED_EMPTY_STATE'],
        })],
      };
    }

    const lines = active.map(item => [
      `[${item.opportunityKey || item.id}] ${item.title || '未命名机会'}`,
      `状态=${item.status}`,
      item.fundCode ? `基金=${item.fundName || '?'}(${item.fundCode})` : `方向=${item.strategy || item.targetType || 'THEME'}`,
      `上次触发=${item.entryTrigger || '未记录'}`,
      `失效=${item.invalidation || '未记录'}`,
      `数据截至=${item.dataAsOf || '未记录'}`,
    ].join(' | '));
    return {
      output: `【独立市场机会池：${active.length} 条活跃记录】\n${lines.join('\n')}`, pendingActions: [],
      evidence: [createStructuredEvidence({
        status: 'READY', source: 'Firestore market_opportunities', provenance: 'USER_REVIEW_RECORD', fetchedAt,
        effectiveAvailableAt: fetchedAt, observedAt: null, staleAfter: null,
        rawOrDerived: 'RAW', reason: null, data: { opportunities: active, querySucceeded: true, historyComplete: true },
        evidenceType: 'TEXT', unit: 'NOT_APPLICABLE', grain: 'market_opportunity_history',
        entityRefs: active.map(item => item.opportunityKey || item.id).filter(Boolean),
        fieldRefs: opportunityFieldRefs, requiredFor: ['MARKET_REVIEW'], qualityFlags: [],
      })],
    };
  } catch (error) {
    throwIfCancelled(ctx, error);
    console.warn('[市场机会池] 读取失败:', error);
    return createToolSourceError({
      source: 'Firestore market_opportunities', reason: 'HISTORY_QUERY_ERROR',
      output: '市场机会池读取失败。本轮请报告 DATA_GAP，不得假定历史状态；但仍必须基于当日行情完成“今日新机会扫描”，将发现的方向标为“未保存候选”，不得伪称已保存。',
    });
  }
};

const handleUpsertMarketOpportunities = async (ctx) => {
  const opportunities = Array.isArray(ctx.args.opportunities) ? ctx.args.opportunities : [];
  if (opportunities.length === 0) {
    return createToolSourceError({
      source: 'market opportunity validator', reason: 'EMPTY_MARKET_OPPORTUNITIES',
      output: '【系统拦截】机会写入不能为空；没有需要更新的机会时无需调用此工具。',
    });
  }

  for (const opportunity of opportunities) {
    if (!MARKET_OPPORTUNITY_STATUSES.has(opportunity.status)) {
      return createToolSourceError({
        source: 'market opportunity validator', reason: 'INVALID_MARKET_OPPORTUNITY_STATUS',
        output: '【系统拦截】市场机会状态不合法。',
      });
    }
    if (!/^[A-Za-z0-9_-]{3,100}$/.test(opportunity.opportunityKey || '')) {
      return createToolSourceError({
        source: 'market opportunity validator', reason: 'INVALID_MARKET_OPPORTUNITY_KEY',
        output: '【系统拦截】opportunityKey 必须是稳定的字母、数字、下划线或连字符。',
      });
    }
    if (opportunity.targetType === 'FUND' && (!opportunity.fundCode || !opportunity.fundName)) {
      return createToolSourceError({
        source: 'market opportunity validator', reason: 'MISSING_MARKET_OPPORTUNITY_FUND_IDENTITY',
        output: '【系统拦截】基金机会必须包含已核验的基金代码和名称；否则只能作为 THEME 观察。',
      });
    }
    if (opportunity.status === 'ENTERABLE') {
      if (['BLOCK', 'DEFENSIVE'].includes(opportunity.permissionAtDecision)) {
        return createToolSourceError({
          source: 'market opportunity validator', reason: 'MARKET_OPPORTUNITY_PERMISSION_BLOCKED',
          output: '【系统拦截】BLOCK 或 DEFENSIVE 下不得把机会标为 ENTERABLE，只能持续观察或等待确认。',
        });
      }
      if (opportunity.targetType !== 'FUND' || !opportunity.fundCode || !opportunity.fundName) {
        return createToolSourceError({
          source: 'market opportunity validator', reason: 'MARKET_OPPORTUNITY_TARGET_NOT_FUND',
          output: '【系统拦截】ENTERABLE 必须指向已核验的具体基金，不得只用主题判断。',
        });
      }
    }
  }

  return {
    output: `【系统提示】已生成 ${opportunities.length} 条独立市场机会待持久化记录；不会创建待办、记账或下单。`,
    pendingActions: [{
      opportunities, toolType: 'market_opportunity_record', createdAt: new Date().toISOString(),
      actionReceipt: ctx.toolCallId || null,
    }],
    evidence: [createActionAcknowledgementEvidence('market_opportunity_record', {
      actionCount: opportunities.length, callId: ctx.toolCallId || null,
    })],
  };
};

// ============================================================================
// ============================================================================
// 工具 22: 基金风险指标 — Sharpe / MDD / IR / 跟踪误差
// ============================================================================
const handleGetFundRiskMetrics = async (ctx) => {
  const fundCode = String(ctx.args.fundCode || '').trim();
  const formatMetric = (value, digits = 4) => Number.isFinite(value) ? value.toFixed(digits) : 'MISSING';
  const missingRiskResult = (reason, output) => ({
    output, pendingActions: [],
    evidence: [createStructuredEvidence({
      status: 'MISSING', source: 'fund risk metric prerequisites', provenance: 'PROGRAM_PRECOMPUTED',
      fetchedAt: evidenceNow(), rawOrDerived: 'DERIVED', reason, data: { fundCode },
      evidenceType: 'NUMERIC', unit: 'mixed_risk_metric_units', grain: 'daily_aligned_returns',
      methodVersion: 'benchmark-risk.v1', inputRefs: [`fund:${fundCode}`],
      entityRefs: [fundCode].filter(Boolean), fieldRefs: ['fundCode'], requiredFor: [], qualityFlags: [reason],
    })],
  });
  const portfolioFund = (ctx.portfolioStats?.computedFundsWithMetrics || [])
    .find(fund => String(fund.fundCode || '').trim() === fundCode);
  const benchmarkContract = resolveFundBenchmark({
    fundMetadata: portfolioFund?.riskBenchmarkMetadata,
    benchmark: ctx.args.benchmark,
  });
  if (benchmarkContract.status !== 'READY') {
    return missingRiskResult(
      benchmarkContract.reason,
      `【基金风险派生指标：MISSING】\n原因：${benchmarkContract.reason}。当前不会为 QDII、商品、债券、混合或元数据不足的基金默认套用 A 股宽基。\n恢复条件：${benchmarkContract.recovery}`,
    );
  }
  const benchmark = benchmarkContract.benchmark;
  if (benchmark.market !== 'CN' || !['PRICE_INDEX', 'ETF_PRICE'].includes(benchmark.priceType)) {
    return missingRiskResult('MISSING_BENCHMARK_SOURCE', '【基金风险派生指标：MISSING】\n原因：MISSING_BENCHMARK_SOURCE。当前实现仅支持可由腾讯 K 线核验的 CN 价格指数或 ETF 价格基准；不会把价格指数冒充全收益指数，也不会跨市场猜测代理。');
  }

  try {
    const fundUrl = `https://api.fund.eastmoney.com/f10/lsjz?fundCode=${fundCode}&pageIndex=1&pageSize=160`;
    const benchmarkUrl = `https://ifzq.gtimg.cn/appstock/app/kline/kline?param=${benchmark.code},day,,,160,`;
    const [fundResult, benchmarkResult] = await Promise.all([
      fetchJsonWithProxyFallback(ctx.settings, fundUrl, { signal: ctx.signal }),
      fetchJsonWithProxyFallback(ctx.settings, benchmarkUrl, { signal: ctx.signal }),
    ]);
    const fundPayload = fundResult.data;
    const benchmarkPayload = benchmarkResult.data;
    const fundPrices = (fundPayload?.Data?.LSJZList || []).map(item => ({
      date: item.FSRQ,
      value: Number(item.DWJZ),
    }));
    const benchmarkNode = benchmarkPayload?.data?.[benchmark.code] || {};
    const benchmarkRows = benchmark.priceType === 'ETF_PRICE'
      ? (benchmarkNode.qfqday || [])
      : (benchmarkNode.day || benchmarkNode.qfqday || []);
    if (benchmark.priceType === 'ETF_PRICE' && benchmarkRows.length === 0) {
      return missingRiskResult('MISSING_ADJUSTED_BENCHMARK_DATA', '【基金风险派生指标：MISSING】\n原因：MISSING_ADJUSTED_BENCHMARK_DATA。ETF_PRICE 基准必须提供 qfqday 前复权序列，禁止用未复权 day 制造分红/拆分伪收益。');
    }
    const benchmarkPrices = benchmarkRows.map(row => ({ date: row[0], value: Number(row[2]) }));
    if (fundPrices.length === 0 || benchmarkPrices.length === 0) {
      return missingRiskResult('MISSING_SOURCE_DATA', `【基金风险派生指标：MISSING】\n原因：MISSING_SOURCE_DATA。基金净值样本=${fundPrices.length}，基准样本=${benchmarkPrices.length}；不得输出伪精确数值。`);
    }

    const metrics = calculateBenchmarkRiskMetrics(fundPrices, benchmarkPrices, {
      minSamples: 20,
      periodsPerYear: 252,
      annualRiskFreeRate: 0.02,
    });
    if (metrics.status !== 'READY') {
      const invalidSource = (metrics.qualityFlags || []).some(flag => [
        'INVALID_DATE', 'NON_NUMERIC_VALUE', 'NON_POSITIVE_PRICE', 'DUPLICATE_DATE',
      ].includes(flag));
      const metricReason = invalidSource ? 'INVALID_SOURCE_FIELDS' : metrics.reason;
      return missingRiskResult(metricReason, `【基金风险派生指标：MISSING】\n原因：${metricReason}。同日收益率样本=${metrics.sampleSize}，最低要求=20；不得按数组位置对齐或补零。`);
    }

    const drawdown = metrics.drawdown;
    const metricsObservedAt = parseMarketBarObservedAt(metrics.asOf);
    if (!metricsObservedAt) {
      return missingRiskResult('MISSING_SOURCE_OBSERVED_AT', '【基金风险派生指标：MISSING】\n原因：MISSING_SOURCE_OBSERVED_AT。风险序列没有可验证的最新观测日，不输出伪精确指标。');
    }
    const riskFetchedAt = evidenceNow();
    const riskEffectiveAvailableAt = parseObservationDate(riskFetchedAt);
    const riskStaleAfter = addMilliseconds(metricsObservedAt, 4 * 24 * 60 * 60 * 1000);
    if (!riskEffectiveAvailableAt || !riskStaleAfter) {
      return missingRiskResult(
        'MISSING_RISK_FRESHNESS',
        '【基金风险派生指标：MISSING】\n原因：MISSING_RISK_FRESHNESS。缺少可验证的有效时点或陈旧边界，不输出 READY 指标。',
      );
    }
    const riskIsStale = new Date(riskFetchedAt).getTime() >= new Date(riskStaleAfter).getTime();
    const riskStatus = riskIsStale ? 'STALE' : 'READY';
    const riskReason = riskIsStale ? 'RISK_METRICS_STALE' : null;
    const riskFreshnessFlags = riskIsStale ? ['RISK_METRICS_STALE'] : [];
    const recovery = drawdown.recoveryDate
      ? `${drawdown.recoveryDate}（谷值后${drawdown.recoveryTradingDays}个交易日）`
      : '未恢复';
    const output = `${formatResultProvenance(RESULT_PROVENANCE.PROGRAM_PRECOMPUTED)}
【基金 ${fundCode} 风险指标】
状态：${riskStatus}${riskReason ? ` | 原因=${riskReason}` : ''}
基准：${benchmark.code} | 市场=${benchmark.market} | 币种=${benchmark.currency} | 价格类型=${benchmark.priceType}
方法：同日价格内连接→区间收益率 | 样本数: ${metrics.sampleSize} | 截至: ${metrics.asOf} | 日频252年化 | 年化无风险利率2%
Beta: ${formatMetric(metrics.beta)} | Alpha(年化): ${formatMetric(Number.isFinite(metrics.alphaAnnualized) ? metrics.alphaAnnualized * 100 : null, 2)}%
下行风险(年化): ${formatMetric(Number.isFinite(metrics.downsideRiskAnnualized) ? metrics.downsideRiskAnnualized * 100 : null, 2)}% | 跟踪误差(年化): ${formatMetric(Number.isFinite(metrics.trackingErrorAnnualized) ? metrics.trackingErrorAnnualized * 100 : null, 2)}%
Sharpe(日频,252年化,样本标准差): ${formatMetric(metrics.sharpe?.value)}
最大回撤: ${Number.isFinite(drawdown.maxDrawdown) ? `-${(drawdown.maxDrawdown * 100).toFixed(2)}%` : 'MISSING'} | 峰值=${drawdown.peakDate || 'MISSING'} | 谷值=${drawdown.troughDate || 'MISSING'} | 恢复=${recovery}`;
    const fundNavEvidence = createStructuredEvidence({
      status: riskStatus, source: 'Eastmoney fund NAV', sourceKind: 'EXTERNAL', sourceUrl: fundUrl,
      provenance: 'EXTERNAL_API_RESPONSE', fetchedAt: riskFetchedAt, observedAt: metricsObservedAt,
      effectiveAvailableAt: riskEffectiveAvailableAt, staleAfter: riskStaleAfter, rawOrDerived: 'RAW', reason: riskReason,
      data: { fundCode, prices: fundPrices }, evidenceType: 'NUMERIC', unit: 'NAV_CNY_PER_SHARE',
      grain: 'fund_daily_nav', entityRefs: [fundCode], fieldRefs: ['fundCode', 'prices'], requiredFor: [], qualityFlags: riskFreshnessFlags,
    });
    const benchmarkEvidence = createStructuredEvidence({
      status: riskStatus, source: 'Tencent benchmark K-line', sourceKind: 'EXTERNAL', sourceUrl: benchmarkUrl,
      provenance: 'EXTERNAL_API_RESPONSE', fetchedAt: riskFetchedAt, observedAt: metricsObservedAt,
      effectiveAvailableAt: riskEffectiveAvailableAt, staleAfter: riskStaleAfter, rawOrDerived: 'RAW', reason: riskReason,
      data: { benchmark, prices: benchmarkPrices }, evidenceType: 'NUMERIC', unit: 'benchmark_index_or_adjusted_price',
      grain: 'benchmark_daily_price', entityRefs: [benchmark.code], fieldRefs: ['benchmark', 'prices'], requiredFor: [], qualityFlags: [
        ...(benchmark.priceType === 'ETF_PRICE' ? ['QFQ_ADJUSTED'] : ['PRICE_INDEX_NOT_TOTAL_RETURN']),
        ...riskFreshnessFlags,
      ],
    });
    const riskEvidence = createStructuredEvidence({
      status: riskStatus, source: 'Eastmoney fund NAV + Tencent benchmark K-line',
      sourceKind: 'EXTERNAL', sourceUrl: fundUrl, provenance: 'PROGRAM_PRECOMPUTED', fetchedAt: riskFetchedAt,
      observedAt: metricsObservedAt, effectiveAvailableAt: riskEffectiveAvailableAt, staleAfter: riskStaleAfter,
      rawOrDerived: 'DERIVED', reason: riskReason,
      data: {
        fundCode, benchmark, sampleSize: metrics.sampleSize, asOf: metrics.asOf,
        beta: metrics.beta, alphaAnnualized: metrics.alphaAnnualized,
        downsideRiskAnnualized: metrics.downsideRiskAnnualized,
        trackingErrorAnnualized: metrics.trackingErrorAnnualized, sharpe: metrics.sharpe, drawdown,
      },
      evidenceType: 'NUMERIC', unit: 'mixed_risk_metric_units', grain: 'daily_aligned_returns',
      methodVersion: 'benchmark-risk.v1', inputRefs: [fundUrl, benchmarkUrl],
      entityRefs: [fundCode, benchmark.code].filter(Boolean), fieldRefs: [
        'fundCode', 'benchmark', 'sampleSize', 'asOf', 'beta', 'alphaAnnualized',
        'downsideRiskAnnualized', 'trackingErrorAnnualized', 'sharpe', 'drawdown',
      ], requiredFor: [],
      qualityFlags: riskFreshnessFlags,
    });
    return { output, pendingActions: [], evidence: [fundNavEvidence, benchmarkEvidence, riskEvidence] };
  } catch (error) {
    throwIfCancelled(ctx, error);
    console.warn('[基金风险指标] 来源获取失败:', error);
    return missingRiskResult('MISSING_SOURCE_DATA', '【基金风险派生指标：MISSING】\n原因：MISSING_SOURCE_DATA。代理响应无法解包或来源为空；不得输出伪精确数值。');
  }

};

// HANDLER_MAP — 策略模式映射表
// ============================================================================

// I. 深度微观结构探测器 — 调Worker做数据降维，返回定性信号
const parseMicrostructurePercent = value => {
  const match = String(value ?? '').trim().match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))%$/);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? `${parsed.toFixed(2)}%` : null;
};

const normalizeMicrostructureTimestamp = value => parseObservationDate(value);

const normalizeMicrostructurePayload = payload => {
  const liquidity = payload?.liquidity || {};
  const normalizedLiquidity = {};
  const addLiquidity = (rateKey, changeKey, levelKey) => {
    const rate = parseStrictMarketNumber(liquidity[rateKey]);
    const change = parseStrictMarketNumber(liquidity[changeKey]);
    const level = typeof liquidity[levelKey] === 'string' && !/[\r\n]/.test(liquidity[levelKey])
      ? liquidity[levelKey].trim()
      : '';
    if (rate == null || change == null || !level) return;
    normalizedLiquidity[rateKey] = rate;
    normalizedLiquidity[changeKey] = change;
    normalizedLiquidity[levelKey] = level;
  };
  addLiquidity('ON_rate', 'ON_change_bp', 'ON_level');
  addLiquidity('DR007_proxy_rate', 'DR007_change_bp', 'DR007_proxy_level');

  const repoRates = Object.fromEntries(Object.entries(payload?.repo_rates || {}).flatMap(([key, value]) => {
    const fields = {
      current: parseStrictMarketNumber(value?.current),
      prevClose: parseStrictMarketNumber(value?.prevClose),
      high: parseStrictMarketNumber(value?.high),
      low: parseStrictMarketNumber(value?.low),
      change: parseStrictMarketNumber(value?.change),
      open: parseStrictMarketNumber(value?.open),
    };
    return Object.values(fields).every(Number.isFinite)
      ? [[key, { name: typeof value?.name === 'string' ? value.name : key, ...fields }]]
      : [];
  }));

  const derivatives = Object.fromEntries(Object.entries(payload?.derivatives || {}).flatMap(([key, value]) => {
    const settlement = parseStrictMarketNumber(value?.settlement);
    const spotClose = parseStrictMarketNumber(value?.spotClose);
    const volume = parseStrictMarketNumber(value?.volume);
    const openInterest = parseStrictMarketNumber(value?.openInterest);
    const basisPct = parseMicrostructurePercent(value?.basisPct);
    return [settlement, spotClose, volume, openInterest, basisPct].every(value => value != null)
      ? [[key, {
        name: typeof value?.name === 'string' ? value.name : key,
        settlement, spotClose, basisPct, volume, openInterest,
      }]]
      : [];
  }));

  const observedAt = normalizeMicrostructureTimestamp(payload?.observedAt || payload?.sourceObservedAt || payload?.timestamp);
  const effectiveAvailableAt = normalizeMicrostructureTimestamp(payload?.effectiveAvailableAt);
  const fetchedAt = normalizeMicrostructureTimestamp(payload?.fetchedAt);
  const staleAfter = normalizeMicrostructureTimestamp(payload?.staleAfter);
  const hasFreshnessContract = Boolean(observedAt && effectiveAvailableAt && staleAfter);
  const signal = typeof payload?.overall_signal === 'string' && !/[\r\n]/.test(payload.overall_signal)
    ? payload.overall_signal.trim()
    : '';
  const signalDetail = typeof payload?.signal_detail === 'string' && !/[\r\n]/.test(payload.signal_detail)
    ? payload.signal_detail.trim()
    : '';

  return {
    liquidity: normalizedLiquidity,
    repo_rates: repoRates,
    derivatives,
    overall_signal: hasFreshnessContract && signal ? signal : 'DATA_GAP',
    signal_detail: hasFreshnessContract && signalDetail ? signalDetail : 'MISSING_SOURCE_OBSERVED_AT_AND_REPLAY_CONTRACT',
    observedAt,
    effectiveAvailableAt,
    fetchedAt,
    staleAfter,
  };
};

const handleGetMarketMicrostructure = async (ctx) => {
  const { settings } = ctx;
  const cfUrl = (settings?.cfWorkerUrl || '').trim();
  const workerSecret = (settings?.cfWorkerSecret || '').trim();
  if (!cfUrl || !workerSecret) {
    return createToolSourceError({
      source: 'market microstructure worker', reason: 'MISSING_WORKER_URL',
      output: '❌ 未配置固定 Worker URL 或鉴权密钥，无法查询微观结构数据。',
    });
  }
  try {
    const base = cfUrl.split('?')[0].replace(/\/+$/, '');
    const res = await fetch(base + '/api/market-microstructure', {
      signal: ctx.signal,
      headers: { Authorization: `Bearer ${workerSecret}`, Accept: 'application/json' },
    });
    if (!res.ok) throw new Error('Worker returned ' + res.status);
    const rawData = await res.json();
    const data = normalizeMicrostructurePayload(rawData);

    // 压缩为精炼文本注入 AI — 只提供原始数据，不做定性判断
    let output = `${formatResultProvenance(RESULT_PROVENANCE.PROGRAM_PRECOMPUTED)}；人工复核必需\n【深度微观结构探测】\n`;
    // 交易所回购代理；不得等同于银行间 DR 利率。
    if (data.liquidity?.ON_level != null) {
      output += `├ 交易所隔夜回购代理(GC001): ${data.liquidity.ON_rate?.toFixed(3)}% | 水位: ${data.liquidity.ON_level} (日变${data.liquidity.ON_change_bp ?? '?'}bp)\n`;
    }
    if (data.liquidity?.DR007_proxy_level != null) {
      output += `├ 交易所7日回购代理(GC007，非银行间DR007): ${data.liquidity.DR007_proxy_rate?.toFixed(3)}% | 水位: ${data.liquidity.DR007_proxy_level} (日变${data.liquidity.DR007_change_bp ?? '?'}bp)\n`;
    }
    // 期指基差 — 只给原始数据
    for (const [key, fut] of Object.entries(data.derivatives || {})) {
      if (fut.settlement != null) {
        output += `├ 期指${key}: 结算${fut.settlement?.toFixed(1)} vs 现货${fut.spotClose?.toFixed(1)} | 基差${fut.basisPct ?? 'N/A'} | 成交${(fut.volume/10000).toFixed(0)}万手 持仓${(fut.openInterest/10000).toFixed(0)}万手\n`;
      }
    }
    output += `└ 旗标: ${data.overall_signal || 'N/A'}`;
    output += `\n\n📌 使用限制：GC001/GC007 是交易所回购代理，不是银行间 DR 利率。以上只是原始线索；没有可回放历史、合约口径或时间序列时，必须列为数据缺口，不能单独改变市场风险许可、触发熔断或强制减仓。`;

    const fetchedAt = evidenceNow();
    const sourceUrl = `${base}/api/market-microstructure`;
    const hasFreshnessContract = Boolean(data.observedAt && data.effectiveAvailableAt && data.staleAfter);
    const stale = Boolean(data.staleAfter && fetchedAt >= data.staleAfter);
    const status = !hasFreshnessContract ? 'DEGRADED' : (stale ? 'STALE' : 'READY');
    const reason = !hasFreshnessContract
      ? 'MISSING_SOURCE_OBSERVED_AT_AND_REPLAY_CONTRACT'
      : (stale ? 'MICROSTRUCTURE_STALE' : null);
    return {
      output, pendingActions: [], evidence: [createStructuredEvidence({
        status, source: 'market microstructure worker', sourceKind: 'EXTERNAL', sourceUrl,
        provenance: 'EXTERNAL_API_RESPONSE', fetchedAt, observedAt: data.observedAt,
        effectiveAvailableAt: data.effectiveAvailableAt, staleAfter: data.staleAfter,
        rawOrDerived: 'RAW', reason, data,
        evidenceType: hasFreshnessContract ? 'MARKET_OBSERVATION' : 'NUMERIC',
        unit: 'declared_per_field', grain: 'intraday_microstructure_snapshot',
        inputRefs: [sourceUrl],
        entityRefs: ['microstructure', ...Object.keys(data.derivatives || {}), ...Object.keys(data.repo_rates || {})],
        fieldRefs: ['liquidity', 'repo_rates', 'derivatives', 'overall_signal', 'signal_detail', 'observedAt', 'effectiveAvailableAt', 'fetchedAt', 'staleAfter'],
        requiredFor: [],
        qualityFlags: [
          ...(!data.observedAt ? ['MISSING_OBSERVED_AT'] : []),
          ...(!data.effectiveAvailableAt ? ['MISSING_EFFECTIVE_AVAILABLE_AT'] : []),
          ...(!data.staleAfter ? ['MISSING_STALE_AFTER'] : []),
          ...(stale ? ['MICROSTRUCTURE_STALE'] : []),
          'MISSING_REPLAY_CONTRACT',
        ],
      })],
    };
  } catch (e) {
    throwIfCancelled(ctx, e);
    console.warn('[微观结构] 数据源处理失败:', e);
    return createToolSourceError({
      source: 'market microstructure worker',
      output: '⚠️ 微观结构数据获取失败。继续按其他可追溯证据做市场复核，并将微观结构列为数据缺口。',
    });
  }
};

const handleGetArchiveMarketHistory = async (ctx) => {
  const runtime = ctx?.firestoreContext || {};
  const runtimeUserId = String(runtime.userId || '').trim();
  if (!runtimeUserId) {
    return createToolSourceError({
      source: 'Archive V2 read-only history',
      reason: 'AUTH_CONTEXT_REQUIRED',
      output: '归档历史查询需要已认证用户上下文；未读取任何归档路径。',
    });
  }

  const args = ctx?.args || {};
  const request = {
    domain: args.domain,
    startDay: args.startDay,
    endDay: args.endDay,
    asOf: args.asOf,
    limit: args.limit,
  };
  try {
    const result = await readArchiveMarketHistory({
      db: runtime.db,
      store: runtime.archiveStore,
      appId: runtime.appId,
      userId: runtimeUserId,
      ...request,
    });
    const fetchedAt = evidenceNow();
    const safeOutput = JSON.stringify({
      eligibleRecords: result.eligibleRecords,
      excludedSummary: result.excludedSummary,
      asOf: result.asOf,
      methodVersion: result.methodVersion,
      inputRefs: result.inputRefs,
      compatibilityFlags: result.compatibilityFlags,
      status: result.status,
    });
    const qualityFlags = result.excludedSummary.map(item => `ARCHIVE_EXCLUDED_${item.reasonCode}`);
    const entityRefs = [...new Set([
      String(request.domain || '').trim().toUpperCase(),
      ...result.eligibleRecords.flatMap(record => [
        record.domainId,
        record.recordId,
        record.data?.code,
        ...(Array.isArray(record.data?.assets)
          ? record.data.assets.map(asset => asset.marketCode || asset.code || asset.id)
          : []),
      ]),
    ].map(value => String(value || '').trim()).filter(Boolean))];
    const evidence = createStructuredEvidence({
      status: result.status,
      source: 'Archive V2 read-only history',
      sourceKind: 'INTERNAL',
      provenance: 'ARCHIVE_V2_READ_ONLY',
      fetchedAt,
      rawOrDerived: 'RAW',
      reason: result.status === 'READY' ? null : `ARCHIVE_HISTORY_${result.status}`,
      data: result,
      evidenceType: 'TEXT',
      inputRefs: result.inputRefs,
      entityRefs,
      fieldRefs: ['eligibleRecords', 'excludedSummary', 'asOf', 'methodVersion'],
      requiredFor: [],
      qualityFlags,
    });
    return {
      ...result,
      output: safeOutput,
      pendingActions: [],
      evidence: [evidence],
    };
  } catch (error) {
    throwIfCancelled(ctx, error);
    const code = String(error?.code || '');
    const reason = /^(INVALID_|AUTH_CONTEXT_REQUIRED|ARCHIVE_STORE_REQUIRED)/.test(code)
      ? code
      : 'ARCHIVE_READ_ERROR';
    return createToolSourceError({
      source: 'Archive V2 read-only history',
      reason,
      output: reason.startsWith('INVALID_')
        ? '归档历史查询参数无效；请修正日期、asOf 或 limit。'
        : reason === 'AUTH_CONTEXT_REQUIRED'
          ? '归档历史查询需要已认证用户上下文。'
          : '归档历史读取失败；后端异常细节仅保留在本地日志。',
    });
  }
};

export const HANDLER_MAP = new Map([
  ['get_realtime_fund_data', handleGetRealtimeFundData],
  ['get_batch_fund_data', handleGetBatchFundData],
  ['get_fund_history_data', handleGetFundHistoryData],
  ['get_fund_comparison', handleGetFundComparison],
  ['get_financial_news', handleGetFinancialNews],
  ['search_fund_products', handleSearchFundProducts],
  ['get_market_opportunities', handleGetMarketOpportunities],
  ['upsert_market_opportunities', handleUpsertMarketOpportunities],
  ['google_macro_search', handleSearchTools],
  ['tavily_news_search', handleSearchTools],
  ['exa_research', handleSearchTools],
  ['get_market_historical_intraday', handleGetMarketHistoricalIntraday],
  ['generate_trend_chart', handleGenerateTrendChart],
  ['execute_javascript', handleExecuteJavascript],
  ['update_ledger', handleUpdateLedger],
  ['manage_plan_todo', handleManagePlanTodo],
  ['update_decision_memo', handleUpdateDecisionMemo],
  ['get_fund_transaction_history', handleGetFundTransactionHistory],
  ['get_index_valuation', handleGetIndexValuation],
  ['get_cross_asset_data', handleGetCrossAssetData],
  ['get_bond_market_data', handleGetBondMarketData],
  ['get_macro_data', handleGetMacroData],
  ['get_recent_scores', handleGetRecentScores],
  ['store_scoring_snapshot', handleStoreScoringSnapshot],
  ['get_fund_risk_metrics', handleGetFundRiskMetrics],
  ['get_market_microstructure', handleGetMarketMicrostructure],
  ['get_archive_market_history', handleGetArchiveMarketHistory],
]);
