// 数据归档专用抓取器：获取、预计算并返回可审计的市场历史快照，不参与 LLM 注入
import { loadArchiveDays, loadArchiveRecords } from './dataArchive';
import { ARCHIVE_MARKET_ASSETS } from './archiveMarketConfig';

const TONGHUASHUN_BREADTH_URL = 'https://eq.10jqka.com.cn/open/api/quote_review/rise_fall/v1/chart';
const EASTMONEY_BREADTH_URL = 'https://push2delay.eastmoney.com/api/qt/ulist.np/get?secids=1.000001,0.399001,0.899050&fields=f104,f105,f106,f107,f108';
const EASTMONEY_STOCK_COUNT_CHANGES_URL = 'https://push2ex.eastmoney.com/getStockCountChanges?type=4,8,16,32,64,128,8193,8194,8201,8202,8203,8204,8207,8208,8209,8210,8211,8212,8213,8214,8215,8216&ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wzchanges';
const EASTMONEY_CPI_URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_CPI&columns=ALL&pageNumber=1&pageSize=1&sortColumns=REPORT_DATE&sortTypes=-1';
const EASTMONEY_PMI_URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_PMI&columns=ALL&pageNumber=1&pageSize=1&sortColumns=REPORT_DATE&sortTypes=-1';
const MAIN_FUND_FLOW_FIELDS = Object.freeze(['f135', 'f136', 'f137', 'f138', 'f139', 'f140']);
const MAIN_FUND_FLOW_URL = 'https://push2delay.eastmoney.com/api/qt/stock/get?secid=1.000001&fields=f135,f136,f137,f138,f139,f140,f86,f124';
const SECTOR_FLOW_URL = 'https://push2delay.eastmoney.com/api/qt/clist/get?pn={page}&pz={pageSize}&po=1&np=1&ut=b2884a393a59ad64002292a3e90d46a5&fltt=2&invt=2&fid=f62&fs=m%3A90%2Bt%3A2&stat=1&fields=f12%2Cf14%2Cf2%2Cf3%2Cf62%2Cf184%2Cf204%2Cf205%2Cf206%2Cf124';
const PBC_DATA_INDEX_URL = 'https://www.pbc.gov.cn/diaochatongjisi/116219/116225/index.html';
const PBC_LPR_INDEX_URL = 'https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125440/3876551/index.html';

const ARCHIVE_STATUSES = new Set(['READY', 'MISSING', 'DEGRADED', 'STALE', 'ERROR', 'DISABLED']);

export const buildArchiveMarketQuoteQuery = (assets = ARCHIVE_MARKET_ASSETS) => {
  const selected = Array.isArray(assets) && assets.length > 0 ? assets : ARCHIVE_MARKET_ASSETS;
  return selected.map(asset => typeof asset === 'string' ? asset : asset?.code).filter(Boolean).join(',');
};

const finiteNumber = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const round = (value, digits = 4) => {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const getShanghaiDay = (value) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(value));

const deriveDefaultCapturePhase = (value) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const hour = Number(parts.find(part => part.type === 'hour')?.value);
  return hour >= 15 ? 'POST_CLOSE_OFFICIAL' : 'INTRADAY';
};

const TONGHUASHUN_BREADTH_FIELDS = Object.freeze([
  'date', 'deuce', 'limit_up_count', 'limit_down_count',
  'down_lv1', 'down_lv2', 'down_lv3', 'down_lv4',
  'up_lv1', 'up_lv2', 'up_lv3', 'up_lv4',
]);

const buildTonghuashunBreadthUrl = (dayKey) => (
  `${TONGHUASHUN_BREADTH_URL}?level=11&date=${String(dayKey || '').replace(/-/g, '')}`
);

const buildEastmoneyStockCountChangesUrl = () => (
  `${EASTMONEY_STOCK_COUNT_CHANGES_URL}&_=${Date.now()}`
);

const buildSectorFlowUrl = (page = 1, pageSize = 100) => SECTOR_FLOW_URL
  .replace('{page}', String(page))
  .replace('{pageSize}', String(pageSize));

const parseEastmoneyLimitEventCounts = (payload) => {
  const rows = payload?.data?.ydlist || payload?.data?.data?.ydlist || [];
  const byType = new Map(rows.map(row => [Number(row?.t), finiteNumber(row?.ct)]));
  const limitUpCount = byType.get(4);
  const limitDownCount = byType.get(8);
  if (limitUpCount === undefined && limitDownCount === undefined) {
    throw new Error('东方财富盘中异动未返回封涨停或封跌停家数');
  }
  return {
    limitUpCount: limitUpCount ?? null,
    limitDownCount: limitDownCount ?? null,
  };
};

const parseTonghuashunObservedAt = (value) => {
  const observed = String(value || '');
  if (!/^\d{12}$/.test(observed)) throw new Error('同花顺涨跌分布返回无效时间');
  const month = Number(observed.slice(4, 6));
  const day = Number(observed.slice(6, 8));
  const hour = Number(observed.slice(8, 10));
  const minute = Number(observed.slice(10, 12));
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    throw new Error('同花顺涨跌分布返回无效时间');
  }
  return `${observed.slice(0, 4)}-${observed.slice(4, 6)}-${observed.slice(6, 8)}T${observed.slice(8, 10)}:${observed.slice(10, 12)}:00+08:00`;
};

const createDataset = (status, fields = {}) => ({
  status: ARCHIVE_STATUSES.has(status) ? status : 'MISSING',
  source: fields.source || null,
  sourceUrl: fields.sourceUrl || null,
  sourceUrls: fields.sourceUrls || [],
  asOf: fields.asOf || null,
  observedAt: fields.observedAt || null,
  effectiveAvailableAt: fields.effectiveAvailableAt || null,
  fetchedAt: fields.fetchedAt || null,
  tradingDate: fields.tradingDate || null,
  amountUnit: fields.amountUnit || null,
  rawAmountUnit: fields.rawAmountUnit || null,
  derivedAmountUnit: fields.derivedAmountUnit || null,
  ...(fields.valueState ? { valueState: fields.valueState } : {}),
  ...(fields.actionUsable === undefined ? {} : { actionUsable: fields.actionUsable }),
  ...(fields.scoreUsable === undefined ? {} : { scoreUsable: fields.scoreUsable }),
  ...(fields.amountContextUsable === undefined ? {} : { amountContextUsable: fields.amountContextUsable }),
  ...(fields.fieldProvenance === undefined ? {} : { fieldProvenance: fields.fieldProvenance }),
  qualityFlags: fields.qualityFlags || [],
  capturePhase: fields.capturePhase || null,
  reason: fields.reason || null,
  values: fields.values || {},
});

const buildProxyUrl = (settings = {}, targetUrl) => {
  if (settings.proxyMode !== 'custom' || !settings.customProxyUrl) return targetUrl;
  return settings.customProxyUrl.includes('{{url}}')
    ? settings.customProxyUrl.replace('{{url}}', encodeURIComponent(targetUrl))
    : settings.customProxyUrl + targetUrl;
};

const buildAllOriginsUrl = targetUrl => `https://api.allorigins.win/get?url=${encodeURIComponent(targetUrl)}`;

const unwrapJson = (raw) => {
  if (raw && typeof raw === 'object') {
    if (raw.contents !== undefined) return unwrapJson(raw.contents);
    return raw;
  }
  const parsed = JSON.parse(raw);
  return parsed?.contents !== undefined ? unwrapJson(parsed.contents) : parsed;
};

const unwrapText = (raw) => {
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed?.contents === 'string' ? parsed.contents : typeof parsed === 'string' ? parsed : raw;
  } catch {
    return raw;
  }
};

const getCandidates = (settings = {}, targetUrl) => {
  const candidates = [];
  if (settings.proxyMode === 'custom' && settings.customProxyUrl) {
    candidates.push({ source: 'custom-proxy', url: buildProxyUrl(settings, targetUrl) });
  }
  candidates.push({ source: 'direct', url: targetUrl });
  candidates.push({ source: 'allorigins', url: buildAllOriginsUrl(targetUrl) });
  return candidates;
};

const fetchWithTimeout = async (fetchImpl, url, options = {}, timeoutMs = 12000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

const mapWithConcurrency = async (items, concurrency, mapper) => {
  const output = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      output[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return output;
};

const ARCHIVE_KLINE_PERIODS = ['day', 'week', 'month'];
const ARCHIVE_KLINE_COUNT = 120;

const fetchJson = async (settings, targetUrl, fetchImpl) => {
  const errors = [];
  for (const candidate of getCandidates(settings, targetUrl)) {
    try {
      const response = await fetchWithTimeout(fetchImpl, candidate.url, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return { data: unwrapJson(await response.text()), source: candidate.source };
    } catch (error) {
      errors.push(`${candidate.source}: ${error.message}`);
    }
  }
  throw new Error(errors.join(' | '));
};

const fetchText = async (settings, targetUrl, fetchImpl) => {
  const errors = [];
  for (const candidate of getCandidates(settings, targetUrl)) {
    try {
      const response = await fetchWithTimeout(fetchImpl, candidate.url, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return { text: unwrapText(await response.text()), source: candidate.source };
    } catch (error) {
      errors.push(`${candidate.source}: ${error.message}`);
    }
  }
  throw new Error(errors.join(' | '));
};

const getNumericCode = (value) => String(value || '').replace(/^(sh|sz|bj)/i, '').toLowerCase();

const decodeTencentText = async (response) => {
  if (typeof response.arrayBuffer !== 'function') return response.text();
  const buffer = await response.arrayBuffer();
  try {
    return new TextDecoder('gbk').decode(buffer);
  } catch {
    return new TextDecoder().decode(buffer);
  }
};

const parseTencentQuotes = (rawText, assets) => {
  const byNumericCode = new Map(assets.map(asset => [getNumericCode(asset.code), asset]));
  const parsed = [];
  String(rawText || '').split(';').forEach((line) => {
    const match = line.match(/="([\s\S]*)"/);
    if (!match) return;
    const fields = match[1].split('~');
    if (fields.length < 38) return;
    const numericCode = String(fields[2] || '').toLowerCase();
    const configured = byNumericCode.get(numericCode);
    if (!configured) return;
    const price = finiteNumber(fields[3]);
    const previousClose = finiteNumber(fields[4]);
    const amountWan = finiteNumber(fields[37]);
    parsed.push({
      name: configured.name || fields[1] || configured.code,
      code: numericCode,
      marketCode: configured.code,
      price,
      cur: price,
      previousClose,
      prevClose: previousClose,
      open: finiteNumber(fields[5]),
      high: finiteNumber(fields[33]),
      low: finiteNumber(fields[34]),
      change: price !== null && previousClose !== null ? round(price - previousClose, 4) : null,
      pct: finiteNumber(fields[32]),
      percent: finiteNumber(fields[32]) !== null ? round(finiteNumber(fields[32]) / 100, 6) : null,
      amountWan,
      status: price === null ? 'MISSING' : 'READY',
    });
  });
  const parsedCodes = new Set(parsed.map(asset => asset.marketCode));
  assets.forEach((asset) => {
    if (parsedCodes.has(asset.code)) return;
    parsed.push({
      name: asset.name || asset.code,
      code: getNumericCode(asset.code),
      marketCode: asset.code,
      price: null,
      cur: null,
      previousClose: null,
      prevClose: null,
      open: null,
      high: null,
      low: null,
      change: null,
      pct: null,
      percent: null,
      amountWan: null,
      status: 'MISSING',
      reason: '行情报价接口未返回该指数',
    });
  });
  return parsed;
};

const parseTencentQuoteResponse = async (response) => {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return decodeTencentText(response);
};

const fetchTencentQuotes = async (settings, assets, fetchImpl) => {
  const targetUrl = `https://qt.gtimg.cn/q=${buildArchiveMarketQuoteQuery(assets)}`;
  const errors = [];
  for (const candidate of getCandidates(settings, targetUrl)) {
    try {
      const response = await fetchWithTimeout(fetchImpl, candidate.url, { cache: 'no-store' });
      const parsedAssets = parseTencentQuotes(await parseTencentQuoteResponse(response), assets);
      if (!parsedAssets.some(asset => asset.status === 'READY')) throw new Error('行情报价接口没有返回可用指数');
      return { assets: parsedAssets, source: candidate.source, sourceUrl: targetUrl };
    } catch (error) {
      errors.push(`${candidate.source}: ${error.message}`);
    }
  }
  throw new Error(errors.join(' | '));
};

const parseMinutePoints = (payload, code) => {
  const rows = payload?.data?.[code]?.data?.data;
  if (!Array.isArray(rows)) return [];
  return rows.map((item) => {
    const [time, price] = String(item || '').trim().split(/\s+/);
    const numericPrice = finiteNumber(price);
    return /^\d{4}$/.test(time) && numericPrice !== null
      ? { time: `${time.slice(0, 2)}:${time.slice(2)}`, price: numericPrice }
      : null;
  }).filter(Boolean);
};

const parseKlineRows = (payload, code, period) => {
  const rows = payload?.data?.[code]?.[period] || payload?.data?.[code]?.[`qfq${period}`];
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => ({
    date: String(row?.[0] || ''),
    open: finiteNumber(row?.[1]),
    close: finiteNumber(row?.[2]),
    high: finiteNumber(row?.[3]),
    low: finiteNumber(row?.[4]),
    volume: finiteNumber(row?.[5]),
  })).filter(row => row.date && [row.open, row.close, row.high, row.low].every(value => value !== null));
};

const fetchIntraday = async (settings, code, fetchImpl) => {
  const sourceUrl = `https://ifzq.gtimg.cn/appstock/app/minute/query?code=${code}`;
  try {
    const result = await fetchJson(settings, sourceUrl, fetchImpl);
    const points = parseMinutePoints(result.data, code);
    if (points.length === 0) throw new Error('分时接口返回空数据');
    return { code, granularity: 'minute', sample: 'M1', points, status: 'READY', sourceUrl };
  } catch (error) {
    return { code, granularity: 'minute', sample: 'M1', points: [], status: 'MISSING', reason: error.message, sourceUrl };
  }
};

const fetchKline = async (settings, code, period, count, fetchImpl) => {
  const sourceUrl = `https://ifzq.gtimg.cn/appstock/app/kline/kline?param=${code},${period},,,${count},`;
  try {
    const result = await fetchJson(settings, sourceUrl, fetchImpl);
    const rows = parseKlineRows(result.data, code, period);
    if (rows.length === 0) throw new Error(`${period} K线接口返回空数据`);
    return { code, period, count, rows, status: 'READY', sourceUrl };
  } catch (error) {
    return { code, period, count, rows: [], status: 'MISSING', reason: error.message, sourceUrl };
  }
};

const fetchMarket = async (settings, assets, fetchedAt, fetchImpl) => {
  const quoteUrl = `https://qt.gtimg.cn/q=${buildArchiveMarketQuoteQuery(assets)}`;
  try {
    const quote = await fetchTencentQuotes(settings, assets, fetchImpl);
    const validAssets = quote.assets.filter(asset => asset.status === 'READY');
    const intraday = [];
    const klines = Object.fromEntries(ARCHIVE_KLINE_PERIODS.map(period => [period, []]));
    const seriesResults = await mapWithConcurrency(validAssets, 2, async (asset) => {
      const code = asset.marketCode;
      const [minuteSeries, ...klineSeries] = await Promise.all([
        fetchIntraday(settings, code, fetchImpl),
        ...ARCHIVE_KLINE_PERIODS.map(period => fetchKline(settings, code, period, ARCHIVE_KLINE_COUNT, fetchImpl)),
      ]);
      return { minuteSeries, klineSeries };
    });
    seriesResults.forEach(({ minuteSeries, klineSeries }) => {
      intraday.push(minuteSeries);
      klineSeries.forEach(series => klines[series.period].push(series));
    });
    const todayTurnoverYi = quote.assets
      .filter(asset => ['sh000001', 'sz399001'].includes(asset.marketCode))
      .map(asset => asset.amountWan)
      .filter(value => value !== null)
      .reduce((sum, value) => sum + value / 10000, 0);
    const missing = quote.assets.filter(asset => asset.status === 'MISSING').map(asset => asset.name);
    const status = missing.length === 0 && validAssets.length > 0 ? 'READY' : validAssets.length > 0 ? 'DEGRADED' : 'MISSING';
    return createDataset(status, {
      source: `Tencent 行情报价 (${quote.source}) + 分时/K线`,
      sourceUrl: quoteUrl,
      sourceUrls: [quoteUrl, 'https://ifzq.gtimg.cn/appstock/app/minute/query', 'https://ifzq.gtimg.cn/appstock/app/kline/kline'],
      asOf: fetchedAt,
      fetchedAt,
      reason: missing.length > 0 ? `以下指数报价缺失：${missing.join('、')}` : null,
      values: {
        todayTurnoverYi: round(todayTurnoverYi, 2),
        assets: quote.assets,
        intraday,
        klines,
      },
    });
  } catch (error) {
    return createDataset('MISSING', {
      source: 'Tencent 行情报价 + 分时/K线',
      sourceUrl: quoteUrl,
      sourceUrls: [quoteUrl, 'https://ifzq.gtimg.cn/appstock/app/minute/query', 'https://ifzq.gtimg.cn/appstock/app/kline/kline'],
      asOf: fetchedAt,
      fetchedAt,
      reason: `大盘行情获取失败：${error.message}`,
      values: {
        todayTurnoverYi: null,
        assets: assets.map(asset => ({ name: asset.name, code: getNumericCode(asset.code), marketCode: asset.code, status: 'MISSING', reason: error.message })),
        intraday: assets.map(asset => ({ code: asset.code, points: [], status: 'MISSING', reason: error.message })),
        klines: { day: assets.map(asset => ({ code: asset.code, period: 'day', rows: [], status: 'MISSING', reason: error.message })) },
      },
    });
  }
};

export const calculateBreadth = (upCount, downCount, flatCount, limitUpCount, limitDownCount) => {
  const up = finiteNumber(upCount);
  const down = finiteNumber(downCount);
  const flat = finiteNumber(flatCount);
  const total = up !== null && down !== null ? up + down + (flat || 0) : null;
  return {
    upCount: up,
    downCount: down,
    flatCount: flat,
    totalCount: total,
    limitUpCount: finiteNumber(limitUpCount),
    limitDownCount: finiteNumber(limitDownCount),
    upRatio: total ? round(up / total, 4) : null,
    downRatio: total ? round(down / total, 4) : null,
    breadthRatio: total ? round((up - down) / total, 4) : null,
    breadthStatus: total ? (up > down ? '上涨占优' : up < down ? '下跌占优' : '多空平衡') : null,
  };
};

export const parseTonghuashunBreadth = (payload, requestedDate) => {
  if (payload?.status_code !== undefined && Number(payload.status_code) !== 0) {
    throw new Error(`同花顺涨跌分布返回错误状态 ${payload.status_code}`);
  }
  const data = payload?.data || {};
  const keys = (data.point_key_list || []).map(item => typeof item === 'string' ? item : item?.key).filter(Boolean);
  const points = Array.isArray(data.point_list) ? data.point_list : [];
  if (!points.length) throw new Error('同花顺涨跌分布 point_list 为空');
  if (!keys.length || points.some(point => !Array.isArray(point) || point.length !== keys.length)) {
    throw new Error('同花顺涨跌分布字段与数据长度不匹配');
  }

  const rows = points.map(point => Object.fromEntries(keys.map((key, index) => [key, point[index]])));
  const closeRow = [...rows].reverse().find(row => String(row.date || '').endsWith('1500')) || rows[rows.length - 1];
  const missing = TONGHUASHUN_BREADTH_FIELDS.filter(field => closeRow[field] === undefined || closeRow[field] === null || closeRow[field] === '');
  if (missing.length > 0) throw new Error(`同花顺涨跌分布缺少字段：${missing.join('、')}`);

  const distribution = Object.fromEntries(TONGHUASHUN_BREADTH_FIELDS
    .filter(field => field !== 'date')
    .map(field => {
      const number = finiteNumber(closeRow[field]);
      if (number === null || number < 0) throw new Error(`同花顺涨跌分布字段 ${field} 不是有效数量`);
      return [field, Math.round(number)];
    }));
  const observedAt = parseTonghuashunObservedAt(closeRow.date);
  const upCount = distribution.up_lv1
    + distribution.up_lv2
    + distribution.up_lv3
    + distribution.up_lv4
    + distribution.limit_up_count;
  const downCount = distribution.down_lv1
    + distribution.down_lv2
    + distribution.down_lv3
    + distribution.down_lv4
    + distribution.limit_down_count;

  return {
    date: requestedDate,
    observedAt,
    upCount,
    downCount,
    flatCount: distribution.deuce,
    limitUpCount: distribution.limit_up_count,
    limitDownCount: distribution.limit_down_count,
    distribution,
    sourceStatus: 'intraday_latest_point',
    breadthScope: '沪深京A股（含ST）',
  };
};

const fetchBreadthEastmoneyFallback = async (settings, fetchedAt, fetchImpl) => {
  try {
    const result = await fetchJson(settings, EASTMONEY_BREADTH_URL, fetchImpl);
    const rows = result.data?.data?.diff || [];
    const up = rows.reduce((sum, row) => sum + (finiteNumber(row.f104) || 0), 0);
    const down = rows.reduce((sum, row) => sum + (finiteNumber(row.f105) || 0), 0);
    const flat = rows.reduce((sum, row) => sum + (finiteNumber(row.f106) || 0), 0);
    if (up + down <= 0) throw new Error('涨跌家数返回空数据');

    const limitEventUrl = buildEastmoneyStockCountChangesUrl();
    let limitCounts = { limitUpCount: null, limitDownCount: null };
    let limitEventError = null;
    try {
      const limitEvent = await fetchJson(settings, limitEventUrl, fetchImpl);
      limitCounts = parseEastmoneyLimitEventCounts(limitEvent.data);
    } catch (error) {
      limitEventError = error;
    }

    return createDataset('READY', {
      source: `东方财富涨跌家数 (${result.source})`,
      sourceUrl: EASTMONEY_BREADTH_URL,
      sourceUrls: [EASTMONEY_BREADTH_URL, limitEventUrl],
      fetchedAt,
      reason: limitEventError ? `涨跌停家数获取失败：${limitEventError.message}` : null,
      values: {
        ...calculateBreadth(up, down, flat, limitCounts.limitUpCount, limitCounts.limitDownCount),
        eastmoneyIndexLimitFields: rows.map(row => ({ f107: row.f107 ?? null, f108: row.f108 ?? null })),
        limitSourceStatus: limitEventError ? 'missing' : 'intraday_event_count',
      },
    });
  } catch (error) {
    return createDataset('MISSING', { source: '东方财富涨跌家数', sourceUrl: EASTMONEY_BREADTH_URL, fetchedAt, reason: `涨跌家数获取失败：${error.message}`, values: calculateBreadth(null, null) });
  }
};

const fetchBreadth = async (settings, fetchedAt, fetchImpl) => {
  const requestedDate = getShanghaiDay(fetchedAt);
  const tonghuashunUrl = buildTonghuashunBreadthUrl(requestedDate);
  let primaryError = null;

  try {
    const result = await fetchJson(settings, tonghuashunUrl, fetchImpl);
    const parsed = parseTonghuashunBreadth(result.data, requestedDate);
    const breadth = calculateBreadth(
      parsed.upCount,
      parsed.downCount,
      parsed.flatCount,
      parsed.limitUpCount,
      parsed.limitDownCount,
    );
    return createDataset('READY', {
      source: `同花顺涨跌分布（${result.source}）`,
      sourceUrl: tonghuashunUrl,
      sourceUrls: [tonghuashunUrl],
      fetchedAt,
      asOf: parsed.observedAt,
      values: {
        ...breadth,
        observedAt: parsed.observedAt,
        requestedDate,
        breadthScope: parsed.breadthScope,
        sourceStatus: parsed.sourceStatus,
        distribution: parsed.distribution,
      },
    });
  } catch (error) {
    primaryError = error;
  }

  const fallback = await fetchBreadthEastmoneyFallback(settings, fetchedAt, fetchImpl);
  if (fallback.status === 'READY') {
    const hasLimitCounts = fallback.values?.limitUpCount !== null
      && fallback.values?.limitDownCount !== null;
    const limitNote = hasLimitCounts
      ? '涨跌停家数来自东方财富盘中异动计数'
      : '涨跌停家数仍缺失，未采用 f107/f108 猜测';
    return {
      ...fallback,
      status: 'DEGRADED',
      sourceUrls: [tonghuashunUrl, ...(fallback.sourceUrls || [])],
      reason: `同花顺主来源不可用：${primaryError?.message || '未知错误'}；当前使用东方财富指数汇总兜底，口径可能与全市场软件存在差异；${limitNote}${fallback.reason ? `；${fallback.reason}` : ''}`,
      values: {
        ...fallback.values,
        requestedDate,
        breadthScope: '沪深京指数汇总（东方财富兜底，可能与全市场口径不同）',
        sourceStatus: 'degraded_fallback',
      },
    };
  }

  return {
    ...fallback,
    sourceUrl: tonghuashunUrl,
    sourceUrls: [tonghuashunUrl, ...(fallback.sourceUrls || [EASTMONEY_BREADTH_URL])],
    reason: `同花顺主来源失败：${primaryError?.message || '未知错误'}；东方财富兜底失败：${fallback.reason || '未知错误'}`,
  };
};

const asYi = value => finiteNumber(value) === null ? null : round(Number(value) / 1e8, 4);
const asYiExact = value => finiteNumber(value) === null ? null : Number(value) / 1e8;
const parseEastmoneyEpochSeconds = value => {
  const number = finiteNumber(value);
  if (number === null || !Number.isSafeInteger(number) || number <= 0 || !/^\d{10}$/.test(String(number))) return null;
  const observedAt = new Date(number * 1000);
  return Number.isNaN(observedAt.getTime()) ? null : observedAt.toISOString();
};
const toShanghaiDay = value => {
  if (!value) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(value));
};
const isTradingWeekday = dayKey => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dayKey || ''))) return false;
  const date = new Date(`${dayKey}T12:00:00+08:00`);
  return !Number.isNaN(date.getTime()) && date.getUTCDay() !== 0 && date.getUTCDay() !== 6;
};
const directionFromSignedValue = value => {
  const number = finiteNumber(value);
  if (number === null) return 'MISSING';
  if (number > 0) return 'INFLOW';
  if (number < 0) return 'OUTFLOW';
  return 'FLAT';
};

const mapMainFundFlowAmounts = (data, mainInflowOverride = undefined) => {
  const amounts = {
    mainInflow: mainInflowOverride === undefined ? finiteNumber(data.f135) : mainInflowOverride,
    mainOutflow: finiteNumber(data.f136),
    mainNetInflow: finiteNumber(data.f137),
    superLargeInflow: finiteNumber(data.f138),
    superLargeOutflow: finiteNumber(data.f139),
    superLargeNetInflow: finiteNumber(data.f140),
  };
  return {
    ...amounts,
    ...Object.fromEntries(Object.entries(amounts).map(([key, value]) => [`${key}Cny`, value])),
    ...Object.fromEntries(Object.entries(amounts).map(([key, value]) => [`${key}Yi`, asYiExact(value)])),
  };
};

const fetchMainFundFlowLegacy = async (settings, fetchedAt, fetchImpl, capturePhase = 'INTRADAY') => {
  if (capturePhase !== 'POST_CLOSE_OFFICIAL') {
    return createDataset('MISSING', {
      source: '东方财富主力资金流（仅收盘后正式快照）',
      sourceUrl: MAIN_FUND_FLOW_URL,
      fetchedAt,
      capturePhase,
      reason: 'MAIN_FUND_FLOW_POST_CLOSE_REQUIRED',
      values: { mainNetDirection: 'MISSING', superLargeNetDirection: 'MISSING', rawFieldRefs: ['f135', 'f136', 'f137', 'f138', 'f139', 'f140'] },
    });
  }
  try {
    const result = await fetchJson(settings, MAIN_FUND_FLOW_URL, fetchImpl);
    const data = result.data?.data || result.data;
    const fields = ['f135', 'f136', 'f137', 'f138', 'f139', 'f140'];
    if (!data || fields.some(field => finiteNumber(data[field]) === null)) throw new Error('主力资金流接口缺少 f135-f140 完整字段');
    return createDataset('READY', {
      source: `东方财富主力资金流 (${result.source})`,
      sourceUrl: MAIN_FUND_FLOW_URL,
      fetchedAt,
      effectiveAvailableAt: fetchedAt,
      capturePhase,
      values: {
        provider: 'EASTMONEY', methodLabel: '东方财富口径', entityId: '1.000001', entityName: '上证指数',
        rawFieldRefs: MAIN_FUND_FLOW_FIELDS,
        mainNetDirection: directionFromSignedValue(data.f137),
        superLargeNetDirection: directionFromSignedValue(data.f140),
        amountUnit: 'EASTMONEY_RAW_UNVERIFIED',
        ...mapMainFundFlowAmounts(data),
        raw: { f135: data.f135, f136: data.f136, f137: data.f137, f138: data.f138, f139: data.f139, f140: data.f140 },
      },
    });
  } catch (error) {
    return createDataset('MISSING', { source: '东方财富主力资金流', sourceUrl: MAIN_FUND_FLOW_URL, fetchedAt, capturePhase, reason: `主力资金流获取失败：${error.message}` });
  }
};

const fetchMainFundFlow = async (settings, fetchedAt, fetchImpl, capturePhase = 'INTRADAY') => {
  if (capturePhase !== 'POST_CLOSE_OFFICIAL') {
    return fetchMainFundFlowLegacy(settings, fetchedAt, fetchImpl, capturePhase);
  }
  try {
    const result = await fetchJson(settings, MAIN_FUND_FLOW_URL, fetchImpl);
    const response = result.data || {};
    if (response.rc !== undefined && Number(response.rc) !== 0) {
      const error = new Error('MAIN_FUND_FLOW_SOURCE_RESPONSE_ERROR');
      error.code = 'MAIN_FUND_FLOW_SOURCE_RESPONSE_ERROR';
      throw error;
    }
    const data = response.data || response;
    const raw = Object.fromEntries(MAIN_FUND_FLOW_FIELDS.map(field => [field, finiteNumber(data?.[field])]));
    const allRawFieldsFinite = MAIN_FUND_FLOW_FIELDS.every(field => raw[field] !== null);
    const canDeriveMainInflow = raw.f135 === null
      && raw.f136 !== null
      && raw.f137 !== null
      && Number.isFinite(raw.f136 + raw.f137);
    const observedAt = parseEastmoneyEpochSeconds(data.f86) || parseEastmoneyEpochSeconds(data.f124);
    const tradingDate = toShanghaiDay(observedAt);
    const amounts = mapMainFundFlowAmounts(data || {}, canDeriveMainInflow ? raw.f136 + raw.f137 : undefined);
    const allRawFieldsZero = allRawFieldsFinite && MAIN_FUND_FLOW_FIELDS.every(field => raw[field] === 0);
    const tradingDayValid = Boolean(observedAt && isTradingWeekday(tradingDate));
    const invalidTradingObservation = Boolean(observedAt && !tradingDayValid);
    const invalidFlatObservation = allRawFieldsZero && !tradingDayValid;
    const allAmountsAvailable = MAIN_FUND_FLOW_FIELDS
      .map(field => field === 'f135' ? amounts.mainInflow : raw[field])
      .every(value => value !== null);
    const status = invalidTradingObservation
      ? 'MISSING'
      : invalidFlatObservation
        ? 'MISSING'
        : allRawFieldsZero
          ? 'READY'
          : observedAt
            ? (tradingDayValid ? (allRawFieldsFinite ? 'READY' : (allAmountsAvailable ? 'DEGRADED' : 'MISSING')) : 'MISSING')
            : (allAmountsAvailable ? 'DEGRADED' : 'MISSING');
    const valueState = allRawFieldsZero && tradingDayValid ? 'CONFIRMED_FLAT' : null;
    const mainNetDirection = invalidTradingObservation || invalidFlatObservation
      ? 'MISSING'
      : directionFromSignedValue(raw.f137);
    const superLargeNetDirection = invalidTradingObservation || invalidFlatObservation
      ? 'MISSING'
      : directionFromSignedValue(raw.f140);
    const observedAtField = parseEastmoneyEpochSeconds(data?.f86)
      ? 'f86'
      : (parseEastmoneyEpochSeconds(data?.f124) ? 'f124' : null);
    const fieldNameBySourceField = {
      f135: 'mainInflow', f136: 'mainOutflow', f137: 'mainNetInflow',
      f138: 'superLargeInflow', f139: 'superLargeOutflow', f140: 'superLargeNetInflow',
    };
    const fieldProvenance = Object.fromEntries(MAIN_FUND_FLOW_FIELDS.map(field => {
      const fieldName = fieldNameBySourceField[field];
      if (field === 'f135' && canDeriveMainInflow) {
        return [fieldName, {
          sourceField: field,
          rawOrDerived: 'DERIVED',
          inputFields: ['f136', 'f137'],
          methodVersion: 'main-fund-flow.inflow-identity.v1',
        }];
      }
      return [fieldName, { sourceField: field, rawOrDerived: raw[field] === null ? 'MISSING' : 'RAW' }];
    }));
    const qualityFlags = [
      ...MAIN_FUND_FLOW_FIELDS.filter(field => raw[field] === null).map(field => `MISSING_RAW_${field.toUpperCase()}`),
      ...(canDeriveMainInflow ? ['DERIVED_MAIN_INFLOW', 'MAIN_FUND_FLOW_IDENTITY_CONFIRMED'] : []),
      ...(observedAt ? [] : ['MISSING_OBSERVED_AT']),
      ...(invalidTradingObservation ? ['NON_TRADING_DAY_OBSERVATION'] : []),
      ...(allRawFieldsZero && tradingDayValid ? ['CONFIRMED_FLAT'] : []),
    ];
    const reason = invalidTradingObservation
      ? 'MAIN_FUND_FLOW_NON_TRADING_DAY'
      : invalidFlatObservation
        ? 'MAIN_FUND_FLOW_OBSERVED_AT_MISSING'
        : !allAmountsAvailable
          ? 'MAIN_FUND_FLOW_FIELDS_MISSING'
          : !observedAt
            ? 'MAIN_FUND_FLOW_OBSERVED_AT_MISSING'
            : (!allRawFieldsFinite ? 'MAIN_FUND_FLOW_FIELDS_MISSING' : null);
    return createDataset(status, {
      source: `东方财富主力资金流 (${result.source})`,
      sourceUrl: MAIN_FUND_FLOW_URL,
      fetchedAt,
      observedAt,
      effectiveAvailableAt: fetchedAt,
      tradingDate,
      capturePhase,
      amountUnit: 'EASTMONEY_RAW_UNVERIFIED',
      rawAmountUnit: 'CNY',
      derivedAmountUnit: 'CNY_YI',
      amountContextUsable: allAmountsAvailable,
      actionUsable: false,
      scoreUsable: false,
      valueState,
      reason,
      qualityFlags,
      fieldProvenance,
      values: {
        provider: 'EASTMONEY', methodLabel: '东方财富口径', entityId: '1.000001', entityName: '上证指数',
        rawFieldRefs: MAIN_FUND_FLOW_FIELDS,
        mainNetDirection,
        superLargeNetDirection,
        valueState,
        amountUnit: 'EASTMONEY_RAW_UNVERIFIED',
        rawAmountUnit: 'CNY',
        derivedAmountUnit: 'CNY_YI',
        amountContextUsable: allAmountsAvailable,
        fieldProvenance,
        ...amounts,
        raw,
        sourceProvenance: {
          provider: 'EASTMONEY', source: result.source, sourceUrl: MAIN_FUND_FLOW_URL,
          observedAtField, rawFieldRefs: MAIN_FUND_FLOW_FIELDS,
          rawAmountUnit: 'CNY', derivedAmountUnit: 'CNY_YI',
          identityConfirmed: true,
          identityMethodVersion: 'main-fund-flow.inflow-identity.v1',
        },
      },
    });
  } catch (error) {
    return createDataset('MISSING', {
      source: '东方财富主力资金流',
      sourceUrl: MAIN_FUND_FLOW_URL,
      fetchedAt,
      capturePhase,
      reason: error?.code || error?.message || 'MAIN_FUND_FLOW_SOURCE_FETCH_ERROR',
    });
  }
};

const fetchSectorFlow = async (settings, fetchedAt, fetchImpl) => {
  try {
    const pageSize = 100;
    const firstUrl = buildSectorFlowUrl(1, pageSize);
    const firstResult = await fetchJson(settings, firstUrl, fetchImpl);
    const firstResponse = firstResult.data || {};
    if (firstResponse.rc !== undefined && Number(firstResponse.rc) !== 0) {
      const error = new Error('SECTOR_FLOW_SOURCE_RESPONSE_ERROR');
      error.code = 'SECTOR_FLOW_SOURCE_RESPONSE_ERROR';
      throw error;
    }
    const firstData = firstResponse.data || {};
    const totalSectors = Number(firstData.total) || (Array.isArray(firstData.diff) ? firstData.diff.length : 0);
    const pageCount = Math.max(1, Math.ceil(totalSectors / pageSize));
    const pageResults = await Promise.all(Array.from({ length: pageCount - 1 }, async (_, index) => {
      const page = index + 2;
      const url = buildSectorFlowUrl(page, pageSize);
      try {
        return { result: await fetchJson(settings, url, fetchImpl), url };
      } catch (error) {
        return { error, url };
      }
    }));
    const pageErrors = pageResults.filter(page => page.error);
    const rows = [
      ...(Array.isArray(firstData.diff) ? firstData.diff : []),
      ...pageResults.flatMap(page => Array.isArray(page.result?.data?.data?.diff) ? page.result.data.data.diff : []),
    ];
    const sectors = [...new Map(rows.map(row => [row.f12 || row.f14, row])).values()].map(row => ({
      code: row.f12 || null,
      name: row.f14 || null,
      changePct: finiteNumber(row.f3),
      mainNetInflowYi: asYi(row.f62),
      mainNetInflowPct: finiteNumber(row.f184),
      leaderName: row.f204 || null,
      leaderCode: row.f205 || null,
    })).filter(row => row.name && row.mainNetInflowYi !== null);
    if (sectors.length === 0) {
      const error = new Error('SECTOR_FLOW_EMPTY_ROWS');
      error.code = 'SECTOR_FLOW_EMPTY_ROWS';
      throw error;
    }
    const observedAts = rows.map(row => parseEastmoneyEpochSeconds(row.f124));
    const observedAt = observedAts.length > 0
      && observedAts.every(timestamp => timestamp && timestamp === observedAts[0])
      ? observedAts[0]
      : null;
    const complete = pageErrors.length === 0 && sectors.length >= totalSectors;
    const datasetStatus = complete && observedAt ? 'READY' : 'DEGRADED';
    const sourceUrls = [firstUrl, ...pageResults.map(page => page.url)];
    return createDataset(datasetStatus, {
      source: `东方财富行业资金流 (${firstResult.source})`,
      sourceUrl: firstUrl,
      sourceUrls,
      fetchedAt,
      observedAt,
      reason: !complete
        ? `SECTOR_FLOW_PARTIAL_ROWS_${sectors.length}_OF_${totalSectors}`
        : (!observedAt ? 'SECTOR_FLOW_OBSERVED_AT_MISSING' : null),
      values: {
        indicator: '今日',
        totalSectors,
        sectorSnapshotCount: sectors.length,
        sectorSnapshotComplete: complete,
        observedAtField: 'f124',
        sectors,
        topInflow: [...sectors].sort((a, b) => b.mainNetInflowYi - a.mainNetInflowYi).slice(0, 10),
        topOutflow: [...sectors].sort((a, b) => a.mainNetInflowYi - b.mainNetInflowYi).slice(0, 10),
      },
    });
  } catch (error) {
    return createDataset('MISSING', {
      source: '东方财富行业资金流',
      sourceUrl: SECTOR_FLOW_URL,
      fetchedAt,
      reason: error?.code || 'SECTOR_FLOW_SOURCE_FETCH_ERROR',
    });
  }
};

const stripHtml = html => String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/\s+/g, ' ').trim();

const parseEastmoneyMacro = (payload, candidates) => {
  const item = payload?.result?.data?.[0];
  if (!item) return null;
  const key = candidates.find(candidate => finiteNumber(item[candidate]) !== null);
  return key ? { value: finiteNumber(item[key]), field: key, reportDate: item.REPORT_DATE || item.DATE || item.STAT_DATE || null } : null;
};

const findLatestArticle = (html, baseUrl, predicate) => {
  const links = [];
  const pattern = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = pattern.exec(html || '')) !== null) {
    const title = stripHtml(match[2]);
    if (/20\d{2}年/.test(title) && predicate(title)) links.push({ title, url: new URL(match[1], baseUrl).href });
  }
  return links[0] || null;
};

const parsePbcMacro = (html, title) => {
  const text = stripHtml(html);
  const number = '([0-9]+(?:\\.[0-9]+)?)';
  const values = {};
  const m2 = text.match(new RegExp(`广义货币.{0,20}M2.{0,20}余额[^0-9]*${number}万亿元[^0-9%]{0,20}同比增长[^0-9%]*${number}%`));
  const stock = text.match(new RegExp(`社会融资规模存量[^0-9]*${number}万亿元[^0-9%]{0,20}同比增长[^0-9%]*${number}%`));
  const increment = text.match(new RegExp(`社会融资规模增量[^0-9]*${number}(万亿元|亿元)`));
  if (m2) { values.m2BalanceWanYi = Number(m2[1]); values.m2YoY = Number(m2[2]); }
  if (stock) { values.socialFinancingStockWanYi = Number(stock[1]); values.socialFinancingStockYoY = Number(stock[2]); }
  if (increment) values.socialFinancingIncrementWanYi = increment[2] === '亿元' ? Number(increment[1]) / 10000 : Number(increment[1]);
  return { values, reportTitle: title, reportDate: (title.match(/20\d{2}年[^ ]{0,12}/) || [])[0] || null };
};

const parseLpr = (html, title) => {
  const text = stripHtml(html);
  const oneYear = text.match(/1年期LPR[^0-9]*([0-9]+(?:\.[0-9]+)?)%/);
  const fiveYear = text.match(/5年期以上LPR[^0-9]*([0-9]+(?:\.[0-9]+)?)%/);
  if (!oneYear || !fiveYear) return null;
  return { values: { lpr1Y: Number(oneYear[1]), lpr5Y: Number(fiveYear[1]) }, reportTitle: title, reportDate: (title.match(/20\d{2}年[^ ]{0,12}/) || [])[0] || null };
};

const fetchMacro = async (settings, fetchedAt, fetchImpl) => {
  const values = {};
  const errors = [];
  try {
    const result = await fetchJson(settings, EASTMONEY_CPI_URL, fetchImpl);
    const report = parseEastmoneyMacro(result.data, ['NATIONAL_SAME', 'CPI_GR', 'CPI_SAME']);
    if (report) { values.cpiYoY = report.value; values.cpiYoYReportDate = report.reportDate; }
    else errors.push('CPI 返回记录缺少数值字段');
  } catch (error) { errors.push(`CPI：${error.message}`); }
  try {
    const result = await fetchJson(settings, EASTMONEY_PMI_URL, fetchImpl);
    const report = parseEastmoneyMacro(result.data, ['PMI_GR', 'PMI', 'MAKE_INDEX', 'MANUFACTURING_PMI']);
    if (report) { values.pmi = report.value; values.pmiReportDate = report.reportDate; }
    else errors.push('PMI 返回记录缺少数值字段');
  } catch (error) { errors.push(`PMI：${error.message}`); }

  try {
    const index = await fetchText(settings, PBC_DATA_INDEX_URL, fetchImpl);
    const article = findLatestArticle(index.text, PBC_DATA_INDEX_URL, title => title.includes('金融统计数据报告'));
    if (!article) throw new Error('央行金融统计数据报告列表未找到最新文章');
    const report = await fetchText(settings, article.url, fetchImpl);
    Object.assign(values, parsePbcMacro(report.text, article.title).values);
    values.pbcReportDate = article.title;
  } catch (error) { errors.push(`央行 M2/社融：${error.message}`); }

  try {
    const index = await fetchText(settings, PBC_LPR_INDEX_URL, fetchImpl);
    const article = findLatestArticle(index.text, PBC_LPR_INDEX_URL, title => title.includes('贷款市场报价利率'));
    if (!article) throw new Error('央行 LPR 列表未找到最新文章');
    const report = await fetchText(settings, article.url, fetchImpl);
    const parsed = parseLpr(report.text, article.title);
    if (!parsed) throw new Error('央行 LPR 公告缺少 1 年期或 5 年期以上数值');
    Object.assign(values, parsed.values);
    values.lprReportDate = article.title;
  } catch (error) { errors.push(`央行 LPR：${error.message}`); }

  const indicatorDefinitions = [
    ['cpiYoY', 'cpiYoYReportDate'],
    ['pmi', 'pmiReportDate'],
    ['m2BalanceWanYi', 'pbcReportDate'],
    ['m2YoY', 'pbcReportDate'],
    ['socialFinancingStockWanYi', 'pbcReportDate'],
    ['socialFinancingStockYoY', 'pbcReportDate'],
    ['socialFinancingIncrementWanYi', 'pbcReportDate'],
    ['lpr1Y', 'lprReportDate'],
    ['lpr5Y', 'lprReportDate'],
  ];
  const availableValueCount = indicatorDefinitions.filter(([id]) => values[id] !== undefined && values[id] !== null).length;
  values.macroIndicators = indicatorDefinitions.map(([id, reportDateKey]) => ({
    id,
    value: values[id] ?? null,
    period: values[reportDateKey] || null,
    publishedAt: values[id] === undefined ? null : fetchedAt,
    effectiveAvailableAt: values[id] === undefined ? null : fetchedAt,
    availabilityBasis: '归档采集首次观测到可用；不推断来源实际发布时间',
  }));
  const required = indicatorDefinitions.map(([id]) => id);
  const missing = required.filter(key => values[key] === undefined || values[key] === null);
  return createDataset(missing.length === 0 ? 'READY' : availableValueCount > 0 ? 'DEGRADED' : 'MISSING', {
    source: '东方财富 CPI/PMI + 中国人民银行公开报告',
    sourceUrls: [EASTMONEY_CPI_URL, EASTMONEY_PMI_URL, PBC_DATA_INDEX_URL, PBC_LPR_INDEX_URL],
    fetchedAt,
    reason: [...errors, missing.length > 0 ? `缺失字段：${missing.join('、')}` : null].filter(Boolean).join('；') || null,
    values,
  });
};

const calculateTurnover = (today, prior = []) => {
  const current = finiteNumber(today);
  const historyEntries = prior.map((entry) => {
    if (entry && typeof entry === 'object') {
      return {
        dayKey: entry.dayKey || entry.date || null,
        value: finiteNumber(entry.value ?? entry.todayTurnoverYi ?? entry.turnoverYi),
      };
    }
    return { dayKey: null, value: finiteNumber(entry) };
  }).filter(entry => entry.value !== null).slice(0, 20);
  const history = historyEntries.map(entry => entry.value);
  const prior5 = history.slice(0, 5);
  const prior20 = history.slice(0, 20);
  const average5 = prior5.length === 5 ? prior5.reduce((sum, value) => sum + value, 0) / 5 : null;
  const average20 = prior20.length === 20 ? prior20.reduce((sum, value) => sum + value, 0) / 20 : null;
  const ready = current !== null && average5 !== null && average5 > 0;
  const turnoverSeries = [
    ...historyEntries.slice().reverse().map((entry, index, chronological) => ({
      date: entry.dayKey || `前${chronological.length - index}日`,
      value: round(entry.value, 2),
    })),
    ...(current === null ? [] : [{ date: '当日', value: round(current, 2) }]),
  ];
  return {
    status: ready ? average20 === null ? 'DEGRADED' : 'READY' : 'MISSING',
    todayTurnoverYi: current === null ? null : round(current, 2),
    prior5TurnoverYi: prior5.map(value => round(value, 2)),
    prior20TurnoverYi: prior20.map(value => round(value, 2)),
    average5TurnoverYi: average5 === null ? null : round(average5, 2),
    average20TurnoverYi: average20 === null ? null : round(average20, 2),
    vr: ready ? round(current / average5, 4) : null,
    volumeRatio: ready ? round(current / average5, 4) : null,
    turnoverSeries,
    reason: current === null ? '当日成交额不可用，无法计算 VR' : average5 === null ? `前 5 个完整交易日成交额仅有 ${prior5.length}/5 条，禁止猜测 VR` : average20 === null ? `近 20 个完整交易日成交额仅有 ${prior20.length}/20 条` : null,
  };
};

const defaultLoadPriorTurnover = async ({ db, appId, userId, excludeDay }) => {
  if (!db || !appId || !userId) return [];
  try {
    const days = await loadArchiveDays({ db, appId, userId, limitCount: 30 });
    const rows = [];
    for (const day of days) {
      const dayKey = day.dayKey || day.id;
      if (!dayKey || dayKey === excludeDay) continue;
      const records = await loadArchiveRecords({ db, appId, userId, dayKey });
      records.forEach((record) => {
        if (!['archive-market', 'archive-turnover', 'quant-market', 'quant-turnover'].includes(record.kind)) return;
        const value = record.data?.todayTurnoverYi;
        if (finiteNumber(value) !== null) rows.push({ dayKey, value: finiteNumber(value) });
      });
    }
    return [...new Map(rows.map(row => [row.dayKey, row])).values()].sort((a, b) => String(b.dayKey).localeCompare(String(a.dayKey)));
  } catch {
    return [];
  }
};

export const fetchArchiveSnapshot = async (settings = {}, options = {}) => {
  const currentTime = options.currentTime ?? options.now ?? new Date();
  const fetchedAt = new Date(currentTime).toISOString();
  const capturePhase = options.capturePhase === undefined
    ? deriveDefaultCapturePhase(currentTime)
    : options.capturePhase;
  const assets = Array.isArray(options.assets) && options.assets.length > 0 ? options.assets : ARCHIVE_MARKET_ASSETS;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('当前环境没有可用的网络请求能力');

  const [market, breadth, mainFundFlow, sectorFlow, macro] = await Promise.all([
    fetchMarket(settings, assets, fetchedAt, fetchImpl),
    fetchBreadth(settings, fetchedAt, fetchImpl),
    fetchMainFundFlow(settings, fetchedAt, fetchImpl, capturePhase),
    fetchSectorFlow(settings, fetchedAt, fetchImpl),
    fetchMacro(settings, fetchedAt, fetchImpl),
  ]);
  const prior = options.loadPriorTurnover
    ? await options.loadPriorTurnover(getShanghaiDay(fetchedAt))
    : await defaultLoadPriorTurnover({ ...options, excludeDay: getShanghaiDay(fetchedAt) });
  const turnoverValues = calculateTurnover(market.values.todayTurnoverYi, prior);
  const turnover = createDataset(turnoverValues.status, {
    source: '归档历史成交额 + 本次大盘行情',
    sourceUrls: [market.sourceUrl, 'Firestore: data_archive_days/{dayKey}/records'],
    asOf: market.asOf || fetchedAt,
    fetchedAt,
    reason: turnoverValues.reason,
    values: turnoverValues,
  });

  return {
    schemaVersion: 'archive_snapshot.v1',
    asOf: market.asOf || fetchedAt,
    fetchedAt,
    datasets: {
      market,
      breadth,
      turnover,
      mainFundFlow,
      sectorFlow,
      macro,
    },
  };
};
