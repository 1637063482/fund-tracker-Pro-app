// 市场数据详情模型：把归档记录整理成中文数据表和图表所需的结构
import { ARCHIVE_MARKET_ASSETS } from '../../services/archiveMarketConfig';

const ASSET_NAMES = Object.freeze(Object.fromEntries(
  ARCHIVE_MARKET_ASSETS.map(asset => [asset.code, asset.name]),
));

const SECTION_TITLES = Object.freeze([
  '大盘指数',
  '分时走势',
  '日K线',
  '周K线',
  '月K线',
  '成交额与VR',
  '上证指数主力资金流（东方财富口径）',
  '行业资金流',
  '宏观数据',
  '涨跌家数与市场宽度',
]);

const toNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const normalizeCode = (value) => {
  const code = String(value || '').trim().toLowerCase();
  if (!code) return '';
  if (/^(sh|sz|bj)\d{6}$/.test(code)) return code;
  if (code === '899050') return 'bj899050';
  if (/^\d{6}$/.test(code)) return code === '000001' || code.startsWith('5') ? `sh${code}` : `sz${code}`;
  return code;
};

const formatTime = (value) => {
  const raw = String(value || '').trim();
  if (/^\d{4}$/.test(raw)) return `${raw.slice(0, 2)}:${raw.slice(2)}`;
  if (/^\d{2}:\d{2}/.test(raw)) return raw.slice(0, 5);
  return raw;
};

export const normalizeIntradayPoints = (data = {}) => {
  const source = Array.isArray(data.points) && data.points.length > 0
    ? data.points
    : Array.isArray(data.minutePoints) ? data.minutePoints : data.keyPoints;
  if (!Array.isArray(source)) return [];
  return source.map((item) => {
    if (item && typeof item === 'object') {
      return { time: formatTime(item.time), price: toNumber(item.price) };
    }
    const [time, price] = String(item || '').trim().split(/\s+/);
    return { time: formatTime(time), price: toNumber(price) };
  }).filter(point => point.time && point.price !== null);
};

export const normalizeKlineRows = (data = {}) => {
  if (!Array.isArray(data.rows)) return [];
  return data.rows.map((row) => {
    if (Array.isArray(row)) {
      return {
        date: String(row[0] || ''),
        open: toNumber(row[1]),
        close: toNumber(row[2]),
        high: toNumber(row[3]),
        low: toNumber(row[4]),
        volume: toNumber(row[5]),
      };
    }
    return {
      date: String(row?.date || ''),
      open: toNumber(row?.open),
      close: toNumber(row?.close),
      high: toNumber(row?.high),
      low: toNumber(row?.low),
      volume: toNumber(row?.volume),
    };
  }).filter(row => row.date && [row.open, row.close, row.high, row.low].every(value => value !== null));
};

const getAssetName = (asset = {}) => {
  const code = normalizeCode(asset.marketCode || asset.code || asset.id);
  return String(asset.name || ASSET_NAMES[code] || code || '未知指数');
};

const normalizeAsset = (asset = {}) => {
  const code = normalizeCode(asset.marketCode || asset.code || asset.id);
  const previousClose = toNumber(asset.previousClose ?? asset.prevClose);
  const price = toNumber(asset.price ?? asset.cur ?? asset.close);
  // 行情服务的 percent 使用小数，量化快照的 pct 使用百分数；归档详情统一保存为小数。
  const percent = asset.percent !== undefined
    ? toNumber(asset.percent)
    : asset.pct !== undefined
      ? toNumber(asset.pct) / 100
      : asset.changePercent !== undefined
        ? toNumber(asset.changePercent) / 100
        : null;
  return {
    code,
    name: getAssetName(asset),
    price,
    change: toNumber(asset.change ?? asset.chg) ?? (price !== null && previousClose !== null ? price - previousClose : null),
    percent,
    previousClose,
    open: toNumber(asset.open),
    high: toNumber(asset.high),
    low: toNumber(asset.low),
    amountWan: toNumber(asset.amountWan ?? asset.turnover),
  };
};

const isMarketRecord = (record = {}) => [
  'market', 'market-index', 'quant-market', 'archive-market', 'worker-market-quote',
].includes(record.kind);

const MARKET_QUOTE_KINDS = new Set(['market', 'market-index', 'quant-market', 'archive-market', 'worker-market-quote']);
const EMPTY_KLINES = () => ({ day: [], week: [], month: [] });
const recordTimestamp = (record) => new Date(record?.capturedAt || record?.asOf || 0).getTime() || 0;

const ensureIndexBundle = (bundles, code, record, asset = null) => {
  const normalizedCode = normalizeCode(code);
  if (!normalizedCode) return null;
  let bundle = bundles.get(normalizedCode);
  if (!bundle) {
    bundle = {
      ...record,
      kind: 'market-index',
      recordId: `market-index-${normalizedCode}-${record.dayKey || 'current'}`,
      data: { assets: [], intraday: [], klines: EMPTY_KLINES() },
      meta: { ...record.meta, sourceKind: record.kind, code: normalizedCode },
    };
    bundles.set(normalizedCode, bundle);
  }
  if (asset && (bundle.data.assets.length === 0 || recordTimestamp(record) >= recordTimestamp(bundle))) {
    bundle.data.assets = [asset];
    bundle.capturedAt = record.capturedAt || bundle.capturedAt;
    bundle.asOf = record.asOf || bundle.asOf;
    bundle.status = asset.status || record.status || bundle.status;
    bundle.source = record.source || bundle.source;
    bundle.sourceUrl = record.sourceUrl || bundle.sourceUrl;
  }
  return bundle;
};

const appendIntradayToBundle = (bundle, series) => {
  const code = normalizeCode(series?.code || series?.id || bundle.meta?.code);
  if (!code) return;
  const normalized = { ...series, code, granularity: 'minute', sample: 'M1', points: series.points || series.minutePoints || [] };
  bundle.data.intraday = bundle.data.intraday.filter(item => normalizeCode(item.code || item.id) !== code);
  bundle.data.intraday.push(normalized);
};

const appendKlineToBundle = (bundle, period, series) => {
  if (!bundle.data.klines[period]) bundle.data.klines[period] = [];
  const code = normalizeCode(series?.code || series?.id || bundle.meta?.code);
  if (!code) return;
  const normalized = { ...series, code, period, rows: series.rows || [] };
  bundle.data.klines[period] = bundle.data.klines[period].filter(item => normalizeCode(item.code || item.id) !== code);
  bundle.data.klines[period].push(normalized);
};

export const expandMarketArchiveRecords = (records = []) => {
  const filteredRecords = records.filter(record => record?.kind !== 'market-ui-state');
  const bundles = new Map();
  const otherRecords = [];
  let latestBreadth = null;

  [...filteredRecords].sort((left, right) => recordTimestamp(left) - recordTimestamp(right)).forEach((record) => {
    const data = record.data || {};
    const assets = Array.isArray(data.assets) ? data.assets : [];
    const isQuoteRecord = MARKET_QUOTE_KINDS.has(record.kind) && assets.length > 0;

    if (isQuoteRecord) {
      assets.forEach((asset) => {
        const code = normalizeCode(asset.marketCode || asset.code || asset.id);
        const bundle = ensureIndexBundle(bundles, code, record, asset);
        if (!bundle) return;
        (Array.isArray(data.intraday) ? data.intraday : [])
          .filter(series => normalizeCode(series.code || series.id) === code)
          .forEach(series => appendIntradayToBundle(bundle, series));
        ['day', 'week', 'month'].forEach(period => {
          (Array.isArray(data.klines?.[period]) ? data.klines[period] : [])
            .filter(series => normalizeCode(series.code || series.id) === code)
            .forEach(series => appendKlineToBundle(bundle, period, series));
        });
      });

      const breadthKeys = ['upCount', 'downCount', 'flatCount', 'totalCount', 'limitUpCount', 'limitDownCount', 'upRatio', 'downRatio', 'breadthRatio', 'breadthStatus', 'observedAt', 'breadthScope', 'sourceStatus'];
      const breadthData = Object.fromEntries(breadthKeys
        .filter(key => data[key] !== undefined)
        .map(key => [key, data[key]]));
      if (Object.keys(breadthData).length > 0) {
        latestBreadth = {
          ...record,
          kind: 'quant-breadth',
          recordId: `${record.recordId || record.kind}-breadth`,
          data: breadthData,
          meta: { ...record.meta, sourceKind: record.kind },
        };
      }
      return;
    }

    if (record.kind === 'worker-intraday') {
      const bundle = ensureIndexBundle(bundles, data.code, record);
      if (bundle) appendIntradayToBundle(bundle, data);
      return;
    }

    if (String(record.kind || '').startsWith('worker-kline-')) {
      const period = data.period || String(record.kind).replace('worker-kline-', '');
      const bundle = ensureIndexBundle(bundles, data.code, record);
      if (bundle) appendKlineToBundle(bundle, period, data);
      return;
    }

    otherRecords.push(record);
  });

  return [...otherRecords, ...Array.from(bundles.values()), ...(latestBreadth ? [latestBreadth] : [])];
};

const getCaptureTime = (records) => records
  .map(record => record.capturedAt || record.fetchedAt || record.asOf)
  .filter(Boolean)
  .sort((left, right) => new Date(right).getTime() - new Date(left).getTime())[0] || null;

const getAsOfTime = (records) => records
  .map(record => record.asOf || record.capturedAt || record.fetchedAt)
  .filter(Boolean)
  .sort((left, right) => new Date(right).getTime() - new Date(left).getTime())[0] || null;

const appendMarketData = (result, record) => {
  const data = record.data || {};
  (Array.isArray(data.assets) ? data.assets : []).forEach((asset) => {
    const normalized = normalizeAsset(asset);
    if (!normalized.code) return;
    const current = result.assetMap.get(normalized.code);
    result.assetMap.set(normalized.code, current ? { ...current, ...normalized } : normalized);
  });
  if (data.todayTurnoverYi !== undefined) result.turnover.todayTurnoverYi = data.todayTurnoverYi;
  if (data.upCount !== undefined) result.breadth.upCount = data.upCount;
  if (data.downCount !== undefined) result.breadth.downCount = data.downCount;
  if (data.flatCount !== undefined) result.breadth.flatCount = data.flatCount;
  if (data.totalCount !== undefined) result.breadth.totalCount = data.totalCount;
  if (data.limitUpCount !== undefined) result.breadth.limitUpCount = data.limitUpCount;
  if (data.limitDownCount !== undefined) result.breadth.limitDownCount = data.limitDownCount;
  ['upRatio', 'downRatio', 'breadthRatio', 'breadthStatus', 'observedAt', 'breadthScope', 'sourceStatus'].forEach((key) => {
    if (data[key] !== undefined) result.breadth[key] = data[key];
  });
};

const appendIntradaySeries = (result, seriesList = []) => {
  seriesList.forEach((series) => {
    const code = normalizeCode(series.code || series.id);
    result.intraday = result.intraday.filter(item => item.code !== code);
    result.intraday.push({ code, name: ASSET_NAMES[code] || code || '未知指数', points: normalizeIntradayPoints(series) });
  });
};

const appendKlineSeries = (result, period, seriesList = []) => {
  if (!result.kline[period]) result.kline[period] = [];
  seriesList.forEach((series) => {
    const code = normalizeCode(series.code || series.id);
    result.kline[period] = result.kline[period].filter(row => row.code !== code);
    normalizeKlineRows(series).forEach(row => result.kline[period].push({
      ...row,
      code,
      name: ASSET_NAMES[code] || code || '未知指数',
    }));
  });
};

export const buildMarketDetailData = (records = []) => {
  const safeRecords = Array.isArray(records) ? records.filter(Boolean) : [];
  const result = {
    capturedAt: getCaptureTime(safeRecords),
    asOf: getAsOfTime(safeRecords),
    assetMap: new Map(),
    intraday: [],
    kline: { day: [], week: [], month: [] },
    turnover: {},
    mainFundFlow: { fields: {} },
    sectorFlow: { topInflow: [], topOutflow: [] },
    macro: {},
    breadth: {},
    sectionTitles: [...SECTION_TITLES],
  };

  safeRecords.forEach((record) => {
    const data = record.data || {};
    if (isMarketRecord(record)) appendMarketData(result, record);
    if (record.kind === 'quant-breadth' || record.kind === 'archive-breadth') Object.assign(result.breadth, data);

    if (isMarketRecord(record)) {
      appendIntradaySeries(result, data.intraday || []);
      ['day', 'week', 'month'].forEach(period => appendKlineSeries(result, period, data.klines?.[period] || []));
    }

    if (record.kind === 'worker-intraday') {
      appendIntradaySeries(result, [data]);
    }

    if (String(record.kind || '').startsWith('worker-kline-')) {
      const period = data.period || String(record.kind).replace('worker-kline-', '');
      appendKlineSeries(result, period, [data]);
    }

    if (record.kind === 'quant-turnover' || record.kind === 'worker-turnover' || record.kind === 'archive-turnover') Object.assign(result.turnover, data);
    if (record.kind === 'quant-main-fund-flow' || record.kind === 'worker-main-fund-flow' || record.kind === 'archive-main-fund-flow') Object.assign(result.mainFundFlow.fields, data);
    if (record.kind === 'quant-macro' || record.kind === 'worker-macro' || record.kind === 'archive-macro') Object.assign(result.macro, data);
    if (record.kind === 'quant-sectorflow' || record.kind === 'quant-sector-flow' || record.kind === 'archive-sectorflow') {
      result.sectorFlow.topInflow = data.topInflow || [];
      result.sectorFlow.topOutflow = data.topOutflow || [];
    }
    if (record.kind === 'worker-sector-flow') {
      const sectors = Array.isArray(data.sectors) ? data.sectors : [];
      result.sectorFlow.topInflow = sectors.filter(row => toNumber(row.mainNetInflowYi) >= 0).sort((a, b) => Number(b.mainNetInflowYi) - Number(a.mainNetInflowYi)).slice(0, 10);
      result.sectorFlow.topOutflow = sectors.filter(row => toNumber(row.mainNetInflowYi) < 0).sort((a, b) => Number(a.mainNetInflowYi) - Number(b.mainNetInflowYi)).slice(0, 10);
    }
  });

  result.indices = Array.from(result.assetMap.values());
  delete result.assetMap;
  return result;
};
