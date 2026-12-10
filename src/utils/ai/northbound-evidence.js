// 北向官方收市后成交额与成交笔数证据解析及代理拉取
import { buildProxyUrl, fetchJsonWithProxyFallback, fetchTextWithProxyFallback } from './proxy';
import { parseStrictMarketNumber } from './market-data';
import { createStructuredEvidence } from './evidence/tool-result';

export const SSE_NORTHBOUND_DAILY_URL = 'https://query.sse.com.cn/ggt/getQuatationInfo.do?jsonCallBack=?';
export const SZSE_NORTHBOUND_DAILY_URL = 'https://www.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON&CATALOGID=SGT_SGTJYRB&TABKEY=tab1&txtDate=TRADE_DATE';
export const SSE_NORTHBOUND_PAGE_URL = 'https://www.sse.com.cn/services/hkexsc/hgtscsj/hgtcjgk/';
export const SZSE_NORTHBOUND_PAGE_URL = 'https://www.szse.cn/szhk/szhktradeinfo/szdaily/';

const NORTHBOUND_TTL_MS = 36 * 60 * 60 * 1000;
const SZSE_CATALOG_ID = 'SGT_SGTJYRB';
const SZSE_TAB_KEY = 'tab1';
const SZSE_TURNOVER_LABEL = '当日交易总额（亿元人民币）';
const SZSE_TRADE_COUNT_LABEL = '当日交易总笔数（万笔）';

const toIsoOrNull = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const formatShanghaiDate = value => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const part = type => parts.find(item => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
};

const parseNorthboundDate = value => {
  const text = String(value ?? '').trim();
  const normalized = /^\d{8}$/.test(text)
    ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`
    : text;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return null;
  const date = new Date(`${normalized}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== normalized) return null;
  return normalized;
};

const hasExpectedDate = (date, expectedDate, now) => {
  const normalizedExpectedDate = expectedDate == null ? null : parseNorthboundDate(expectedDate);
  const latestAllowedDate = formatShanghaiDate(now);
  return Boolean(date)
    && (!expectedDate || normalizedExpectedDate === date)
    && (!latestAllowedDate || date <= latestAllowedDate);
};

const parseOfficialNumber = value => {
  const text = String(value ?? '').trim();
  if (!/^\d+(?:\.\d+)?$/.test(text) && !/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(text)) return null;
  const parsed = parseStrictMarketNumber(text.replace(/,/g, ''));
  return parsed == null || parsed < 0 ? null : parsed;
};

const parseJsonOrJsonp = payload => {
  if (payload && typeof payload === 'object') return payload;
  const text = String(payload ?? '').trim().replace(/^\uFEFF/, '');
  if (!text) return null;
  try {
    if (text.startsWith('{') || text.startsWith('[')) return JSON.parse(text);
    const match = text.match(/^(?:[A-Za-z_$][\w$]*|\?)\s*\(([\s\S]*)\)\s*;?$/);
    return match ? JSON.parse(match[1]) : null;
  } catch {
    return null;
  }
};

const withSource = (record, sourceUrl) => (record ? { ...record, sourceUrl } : null);

export const parseSseNorthboundDailyTurnover = (payload, { expectedDate, sourceUrl = SSE_NORTHBOUND_DAILY_URL, now = new Date() } = {}) => {
  const data = parseJsonOrJsonp(payload);
  const rows = Array.isArray(data?.result) ? data.result : [];
  if (rows.length !== 1) return null;
  const row = rows[0];
  const observationDate = parseNorthboundDate(row?.TRADE_DATE);
  const turnoverYi = parseOfficialNumber(row?.TOTAL_AMOUNT);
  const tradeCountWan = parseOfficialNumber(row?.TOTAL_VOLUME);
  if (!hasExpectedDate(observationDate, expectedDate, now) || turnoverYi == null || tradeCountWan == null) return null;
  return withSource({
    market: 'SH', observationDate, turnoverYi, tradeCountWan,
  }, sourceUrl);
};

export const parseSzseNorthboundDailyTurnover = (payload, { expectedDate, sourceUrl = SZSE_NORTHBOUND_DAILY_URL, now = new Date() } = {}) => {
  const data = parseJsonOrJsonp(payload);
  if (!Array.isArray(data)) return null;
  const reports = data.filter(report => (
    String(report?.metadata?.catalogid || '').toUpperCase() === SZSE_CATALOG_ID
    && String(report?.metadata?.tabkey || '').toLowerCase() === SZSE_TAB_KEY
  ));
  if (reports.length !== 1) return null;
  const report = reports[0];
  const observationDate = parseNorthboundDate(report.metadata.subname);
  const rows = Array.isArray(report.data) ? report.data : [];
  const turnoverRows = rows.filter(row => String(row?.label || '').trim() === SZSE_TURNOVER_LABEL);
  const tradeCountRows = rows.filter(row => String(row?.label || '').trim() === SZSE_TRADE_COUNT_LABEL);
  const turnoverYi = turnoverRows.length === 1 ? parseOfficialNumber(turnoverRows[0].total) : null;
  const tradeCountWan = tradeCountRows.length === 1 ? parseOfficialNumber(tradeCountRows[0].total) : null;
  if (!hasExpectedDate(observationDate, expectedDate, now) || turnoverYi == null || tradeCountWan == null) return null;
  return withSource({
    market: 'SZ', observationDate, turnoverYi, tradeCountWan,
  }, sourceUrl);
};

const buildNorthboundLine = (record, evidence) => {
  const markets = record.map(item => `${item.market} turnover=${item.turnoverYi}亿元; trades=${item.tradeCountWan}万笔`).join(' | ');
  return `NORTHBOUND_DAILY_TURNOVER: ${markets}; observationDate=${evidence.data.observationDate}; status=${evidence.status}; observedAt=MISSING; effectiveAvailableAt=${evidence.effectiveAvailableAt}; fetchedAt=${evidence.fetchedAt}; staleAfter=${evidence.staleAfter || 'MISSING'}; 活动度背景；买卖方向=缺失；不得推导方向性或交易许可；licenseReview=PENDING`;
};

const buildEvidence = ({ fetchedAt, sourceRecords, sourceErrors }) => {
  const safeFetchedAt = toIsoOrNull(fetchedAt) || new Date().toISOString();
  const validRecords = (sourceRecords || []).filter(record => (
    record?.market && record?.observationDate && Number.isFinite(record.turnoverYi)
    && record.turnoverYi >= 0 && Number.isFinite(record.tradeCountWan) && record.tradeCountWan >= 0
  ));
  const observationDates = new Set(validRecords.map(record => record.observationDate));
  const hasDateMismatch = observationDates.size > 1;
  const records = hasDateMismatch ? [] : validRecords;
  const observationDate = records[0]?.observationDate || null;
  const staleAfter = records.length > 0
    ? new Date(new Date(safeFetchedAt).getTime() + NORTHBOUND_TTL_MS).toISOString()
    : null;
  const qualityFlags = [
    'NORTHBOUND_ACTIVITY_ONLY',
    'MISSING_SOURCE_OBSERVATION_TIME',
    'LICENSE_REVIEW_PENDING',
    ...(records.length > 0 && records.length < 2 ? ['NORTHBOUND_PARTIAL_MARKET_DATA'] : []),
    ...(hasDateMismatch ? ['NORTHBOUND_OBSERVATION_DATE_MISMATCH'] : []),
    ...((sourceErrors || []).map(error => `SOURCE_ERROR:${error}`)),
  ];
  const status = records.length > 0 ? 'DEGRADED' : 'MISSING';
  const reason = records.length > 0
    ? 'MISSING_SOURCE_OBSERVATION_TIME'
    : (hasDateMismatch ? 'NORTHBOUND_OBSERVATION_DATE_MISMATCH' : 'NORTHBOUND_SOURCE_DATA_MISSING');
  const sourceUrls = [
    SSE_NORTHBOUND_DAILY_URL, SZSE_NORTHBOUND_DAILY_URL,
    ...records.map(record => record.sourceUrl),
  ].filter(Boolean).filter((url, index, all) => all.indexOf(url) === index);
  const evidence = createStructuredEvidence({
    status,
    source: 'SSE/SZSE official Northbound daily turnover report',
    sourceKind: 'EXTERNAL',
    sourceUrl: records[0]?.sourceUrl || SSE_NORTHBOUND_DAILY_URL,
    sourceUrls,
    provenance: 'EXTERNAL_API_RESPONSE',
    fetchedAt: safeFetchedAt,
    observedAt: null,
    effectiveAvailableAt: records.length > 0 ? safeFetchedAt : null,
    staleAfter,
    rawOrDerived: 'RAW',
    reason,
    data: {
      metric: 'NORTHBOUND_DAILY_TURNOVER',
      observationDate,
      markets: records.map(record => ({
        market: record.market, turnoverYi: record.turnoverYi, tradeCountWan: record.tradeCountWan,
      })),
      buyAmount: null,
      sellAmount: null,
      netFlow: null,
      licenseReview: 'PENDING',
      usage: 'ACTIVITY_BACKGROUND_ONLY',
    },
    evidenceType: 'NUMERIC',
    unit: 'CNY_YI_AND_WAN_TRADES',
    grain: 'northbound_daily_turnover',
    qualityFlags,
  });
  return {
    lines: records.length > 0 ? [buildNorthboundLine(records, evidence)] : [],
    evidence: [evidence],
  };
};

export const buildNorthboundDailyTurnoverEvidence = ({ fetchedAt, sourceRecords = [], sourceErrors = [] } = {}) => (
  buildEvidence({ fetchedAt, sourceRecords, sourceErrors })
);

const replaceTradeDate = (url, date) => url.replace('TRADE_DATE', date);

export const fetchNorthboundDailyTurnoverEvidence = async (
  settings,
  signal,
  fetchImpl = fetch,
  now = new Date(),
) => {
  const fetchedAt = new Date().toISOString();
  const expectedDate = formatShanghaiDate(now);
  const expectedTradeDate = expectedDate?.replace(/-/g, '') || '';
  const sseGetUrl = `${SSE_NORTHBOUND_DAILY_URL}&tradeDate=${encodeURIComponent(expectedTradeDate)}`;
  const szseUrl = replaceTradeDate(SZSE_NORTHBOUND_DAILY_URL, expectedDate || '');
  const sourceErrors = [];
  const fetchSse = async () => {
    const parseRecord = text => parseSseNorthboundDailyTurnover(text, {
      expectedDate, sourceUrl: SSE_NORTHBOUND_DAILY_URL, now,
    });
    let postError = null;
    if (settings?.proxyMode === 'custom' && settings.customProxyUrl) {
      try {
        const response = await fetchImpl(buildProxyUrl(settings, SSE_NORTHBOUND_DAILY_URL), {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
          body: `tradeDate=${encodeURIComponent(expectedTradeDate)}`,
          cache: 'no-store',
          signal,
        });
        if (response.ok === false) throw new Error(`HTTP ${response.status || 'ERROR'}`);
        const record = parseRecord(await response.text());
        if (!record) throw new Error('INVALID_SOURCE_PAYLOAD');
        return record;
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') throw error;
        postError = error;
      }
    }
    try {
      const response = await fetchTextWithProxyFallback(settings, sseGetUrl, { signal, fetchImpl });
      const record = parseRecord(response.text);
      if (!record) throw new Error('INVALID_SOURCE_PAYLOAD');
      if (postError) sourceErrors.push('SH:POST_FALLBACK_TO_GET');
      return record;
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error;
      sourceErrors.push(`SH:${postError ? 'POST_AND_GET' : 'GET'}:${error.message}`);
      return null;
    }
  };
  const fetchSzse = async () => {
    try {
      const response = await fetchJsonWithProxyFallback(settings, szseUrl, { signal, fetchImpl });
      const record = parseSzseNorthboundDailyTurnover(response.data, {
        expectedDate, sourceUrl: SZSE_NORTHBOUND_DAILY_URL, now,
      });
      if (!record) sourceErrors.push('SZ:INVALID_SOURCE_PAYLOAD');
      return record;
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw error;
      sourceErrors.push(`SZ:${error.message}`);
      return null;
    }
  };
  const [sseRecord, szseRecord] = await Promise.all([fetchSse(), fetchSzse()]);
  return buildNorthboundDailyTurnoverEvidence({
    fetchedAt,
    sourceRecords: [sseRecord, szseRecord].filter(Boolean),
    sourceErrors,
  });
};
