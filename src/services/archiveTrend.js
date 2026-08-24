// 历史趋势数据服务：读取归档快照并整理为可视化趋势序列
import { ARCHIVE_MARKET_ASSETS } from './archiveMarketConfig';
import { loadArchiveDays, loadArchiveRecords } from './dataArchive';

export const TREND_DATASET_OPTIONS = Object.freeze([
  { key: 'kline', label: '指数K线' },
  { key: 'intraday', label: '历史分时' },
  { key: 'turnover', label: '成交额与VR' },
  { key: 'mainFundFlow', label: '上证指数主力资金流' },
  { key: 'breadth', label: '涨跌家数与市场宽度' },
  { key: 'sectorFlow', label: '行业资金流' },
  { key: 'macro', label: '宏观数据' },
]);

const MARKET_RECORD_KINDS = new Set(['market', 'market-index', 'quant-market', 'archive-market', 'worker-market-quote']);
const TURNOVER_RECORD_KINDS = new Set(['quant-turnover', 'archive-turnover', 'worker-turnover']);
const NORTHBOUND_RECORD_KINDS = new Set();
const MAIN_FUND_FLOW_RECORD_KINDS = new Set(['quant-main-fund-flow', 'archive-main-fund-flow', 'worker-main-fund-flow']);
const BREADTH_RECORD_KINDS = new Set(['quant-breadth', 'archive-breadth']);
const SECTOR_RECORD_KINDS = new Set(['quant-sectorflow', 'archive-sectorflow', 'quant-sector-flow', 'worker-sector-flow']);
const MACRO_RECORD_KINDS = new Set(['quant-macro', 'archive-macro', 'worker-macro']);
const MARKET_SERIES_KINDS = new Set(['worker-intraday', 'worker-kline-day', 'worker-kline-week', 'worker-kline-month']);

const toNumber = value => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const toTime = value => {
  const time = new Date(value || 0).getTime();
  return Number.isFinite(time) ? time : 0;
};

const normalizeCode = value => {
  const code = String(value || '').trim().toLowerCase();
  if (!code) return '';
  if (/^(sh|sz|bj)\d{6}$/.test(code)) return code;
  if (/^\d{6}$/.test(code)) {
    if (code === '899050') return `bj${code}`;
    return code === '000001' || code.startsWith('5') ? `sh${code}` : `sz${code}`;
  }
  return code;
};

const getRecordData = record => (record?.data && typeof record.data === 'object' ? record.data : {});
const getFieldQuality = (record, fieldId) => record?.quality?.fields?.find(field => field.fieldId === fieldId)?.status;
const isInvalidQuality = status => ['INVALID', 'CONFLICT'].includes(String(status || '').toUpperCase());
const recordHasInvalidQuality = record => (record?.quality?.fields || []).some(field => isInvalidQuality(field.status));

const getLatestRecord = (records, kinds) => [...records]
  .filter(record => kinds.has(record?.kind))
  .sort((left, right) => toTime(right.capturedAt || right.asOf) - toTime(left.capturedAt || left.asOf))[0] || null;

const getAssetNameMap = records => {
  const names = new Map(ARCHIVE_MARKET_ASSETS.map(asset => [normalizeCode(asset.code), asset.name]));
  records.forEach(record => {
    getRecordData(record).assets?.forEach(asset => {
      const code = normalizeCode(asset.marketCode || asset.code || asset.id);
      if (code && asset.name) names.set(code, asset.name);
    });
  });
  return names;
};

const normalizeKlineRow = (row) => {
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
};

const appendKlineRows = (maps, period, series, dayKey, capturedAt, names) => {
  const code = normalizeCode(series?.code || series?.id);
  if (!code || !Array.isArray(series?.rows)) return;
  series.rows.forEach((rawRow) => {
    const row = normalizeKlineRow(rawRow);
    if (!row.date || [row.open, row.close, row.high, row.low].some(value => value === null)) return;
    const key = `${code}:${row.date}`;
    const candidate = {
      ...row,
      code,
      name: series.name || names.get(code) || code,
      period,
      dayKey,
      capturedAt,
    };
    const current = maps[period].get(key);
    if (!current || toTime(candidate.capturedAt) >= toTime(current.capturedAt)) maps[period].set(key, candidate);
  });
};

const collectMarketSeries = (entries, selectedCode, names) => {
  const klineMaps = { day: new Map(), week: new Map(), month: new Map() };
  const intraday = [];
  entries.forEach((entry) => {
    const marketRecord = getLatestRecord(entry.records, MARKET_RECORD_KINDS);
    if (marketRecord) {
      const data = getRecordData(marketRecord);
      ['day', 'week', 'month'].forEach(period => {
        (Array.isArray(data.klines?.[period]) ? data.klines[period] : [])
          .filter(series => normalizeCode(series?.code || series?.id) === selectedCode && !isInvalidQuality(getFieldQuality(marketRecord, `daily:${selectedCode}`)))
          .forEach(series => appendKlineRows(klineMaps, period, series, entry.dayKey, marketRecord.capturedAt, names));
      });
      const series = (Array.isArray(data.intraday) ? data.intraday : [])
        .find(item => normalizeCode(item?.code || item?.id) === selectedCode);
      if (series && !isInvalidQuality(getFieldQuality(marketRecord, `intraday:${selectedCode}`))) {
        intraday.push({
          dayKey: entry.dayKey,
          code: selectedCode,
          name: series.name || names.get(selectedCode) || selectedCode,
          capturedAt: marketRecord.capturedAt,
          status: series.status || marketRecord.status || 'MISSING',
          points: Array.isArray(series.points) ? series.points.map(point => ({ ...point, value: toNumber(point.value ?? point.price) })) : [],
        });
      }
    }

    entry.records.filter(record => MARKET_SERIES_KINDS.has(record?.kind)).forEach(record => {
      const data = getRecordData(record);
      const code = normalizeCode(data.code);
      if (code !== selectedCode) return;
      if (record.kind === 'worker-intraday') {
        intraday.push({
          dayKey: entry.dayKey,
          code,
          name: data.name || names.get(code) || code,
          capturedAt: record.capturedAt,
          status: record.status || 'MISSING',
          points: Array.isArray(data.points) ? data.points.map(point => ({ ...point, value: toNumber(point.value ?? point.price) })) : [],
        });
      } else {
        const period = String(record.kind).replace('worker-kline-', '');
        appendKlineRows(klineMaps, period, data, entry.dayKey, record.capturedAt, names);
      }
    });
  });

  return {
    kline: Object.fromEntries(Object.entries(klineMaps).map(([period, rows]) => [
      period,
      [...rows.values()].sort((left, right) => String(left.date).localeCompare(String(right.date))),
    ])),
    intraday: intraday.sort((left, right) => String(left.dayKey).localeCompare(String(right.dayKey))),
  };
};

const collectAvailableIndices = entries => {
  const names = new Map();
  entries.forEach(entry => entry.records.forEach(record => {
    const data = getRecordData(record);
    (Array.isArray(data.assets) ? data.assets : []).forEach(asset => {
      const code = normalizeCode(asset.marketCode || asset.code || asset.id);
      if (code) names.set(code, asset.name || code);
    });
    if (MARKET_SERIES_KINDS.has(record?.kind) && data.code) {
      const code = normalizeCode(data.code);
      if (code) names.set(code, data.name || code);
    }
  }));
  return ARCHIVE_MARKET_ASSETS
    .map(asset => ({ code: normalizeCode(asset.code), name: names.get(normalizeCode(asset.code)) || asset.name }))
    .filter(asset => names.has(asset.code));
};

const collectDailyDataset = (entries, kindSet) => entries.map((entry) => {
  const record = getLatestRecord(entry.records, kindSet);
  return {
    dayKey: entry.dayKey,
    capturedAt: record?.capturedAt || entry.updatedAt || null,
    status: record?.status || 'MISSING',
    missingReason: record?.missingReason || null,
    data: recordHasInvalidQuality(record) ? {} : getRecordData(record),
  };
});

const collectBreadthDataset = (entries) => entries.map((entry) => {
  const explicit = getLatestRecord(entry.records, BREADTH_RECORD_KINDS);
  if (explicit) {
    return {
      dayKey: entry.dayKey,
      capturedAt: explicit.capturedAt || entry.updatedAt || null,
      status: explicit.status || 'MISSING',
      missingReason: explicit.missingReason || null,
      ...getRecordData(explicit),
    };
  }

  const market = getLatestRecord(entry.records, MARKET_RECORD_KINDS);
  const marketData = getRecordData(market);
  const breadthKeys = [
    'upCount', 'downCount', 'flatCount', 'totalCount', 'limitUpCount', 'limitDownCount',
    'upRatio', 'downRatio', 'breadthRatio', 'breadthStatus', 'observedAt', 'breadthScope', 'sourceStatus',
  ];
  const embedded = Object.fromEntries(breadthKeys
    .filter(key => marketData[key] !== undefined)
    .map(key => [key, marketData[key]]));
  return {
    dayKey: entry.dayKey,
    capturedAt: market?.capturedAt || entry.updatedAt || null,
    status: Object.keys(embedded).length > 0 ? market?.status || 'DEGRADED' : 'MISSING',
    missingReason: Object.keys(embedded).length > 0 ? null : '该归档日未保存涨跌家数数据',
    ...embedded,
  };
});

const getSectorFlowValue = row => toNumber(row?.mainNetInflowYi ?? row?.netInflowYi ?? row?.mainNetInflow);

const sumSectorFlow = (rows, direction) => {
  const values = (Array.isArray(rows) ? rows : [])
    .map(getSectorFlowValue)
    .filter(value => value !== null && (direction === 'inflow' ? value >= 0 : value < 0));
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
};

const collectSectorFlowDataset = entries => collectDailyDataset(entries, SECTOR_RECORD_KINDS).map(row => ({
  dayKey: row.dayKey,
  capturedAt: row.capturedAt,
  status: row.status,
  ...row.data,
  topInflowTotalYi: sumSectorFlow(row.data.topInflow, 'inflow'),
  topOutflowTotalYi: sumSectorFlow(row.data.topOutflow, 'outflow'),
}));

const getSavedSectorRows = row => {
  const source = Array.isArray(row.sectors) && row.sectors.length > 0
    ? row.sectors
    : [...(Array.isArray(row.topInflow) ? row.topInflow : []), ...(Array.isArray(row.topOutflow) ? row.topOutflow : [])];
  return [...new Map(source
    .filter(item => item && (item.code || item.name))
    .map(item => [String(item.code || item.name), item])).values()];
};

const collectSectorSeries = rows => {
  const seriesMap = new Map();
  rows.forEach(row => {
    getSavedSectorRows(row).forEach(item => {
      const key = String(item.code || item.name);
      if (!seriesMap.has(key)) seriesMap.set(key, { code: item.code || null, name: item.name || item.code, pointsByDay: new Map() });
      seriesMap.get(key).pointsByDay.set(row.dayKey, {
        dayKey: row.dayKey,
        value: getSectorFlowValue(item),
        changePct: toNumber(item.changePct),
        mainNetInflowPct: toNumber(item.mainNetInflowPct),
        status: row.status,
        capturedAt: row.capturedAt,
      });
    });
  });

  return [...seriesMap.values()]
    .map(series => ({
      code: series.code,
      name: series.name,
      points: rows.map(row => series.pointsByDay.get(row.dayKey) || {
        dayKey: row.dayKey,
        value: null,
        changePct: null,
        mainNetInflowPct: null,
        status: 'MISSING',
        capturedAt: row.capturedAt,
        missingReason: row.sectorSnapshotComplete === true
          ? '该归档日未保存该行业数据'
          : '该归档日仅保存行业排名样本，未包含该行业',
      }),
    }));
};

export const buildArchiveTrendData = ({ entries = [], selectedCode = '' } = {}) => {
  const safeEntries = entries
    .filter(entry => entry?.dayKey)
    .map(entry => ({ ...entry, records: Array.isArray(entry.records) ? entry.records : [] }))
    .sort((left, right) => String(left.dayKey).localeCompare(String(right.dayKey)));
  const availableIndices = collectAvailableIndices(safeEntries);
  const requestedCode = normalizeCode(selectedCode);
  const effectiveCode = availableIndices.some(index => index.code === requestedCode)
    ? requestedCode
    : availableIndices[0]?.code || '';
  const names = getAssetNameMap(safeEntries.flatMap(entry => entry.records));
  const market = collectMarketSeries(safeEntries, effectiveCode, names);
  const sectorFlow = collectSectorFlowDataset(safeEntries);

  return {
    availableIndices,
    selectedCode: effectiveCode,
    kline: market.kline,
    intraday: market.intraday,
    turnover: collectDailyDataset(safeEntries, TURNOVER_RECORD_KINDS).map(row => ({ dayKey: row.dayKey, capturedAt: row.capturedAt, status: row.status, ...row.data })),
    northbound: [],
    mainFundFlow: collectDailyDataset(safeEntries, MAIN_FUND_FLOW_RECORD_KINDS).map(row => ({ dayKey: row.dayKey, capturedAt: row.capturedAt, status: row.status, ...row.data })),
    breadth: collectBreadthDataset(safeEntries),
    sectorFlow,
    sectorSeries: collectSectorSeries(sectorFlow),
    macro: collectDailyDataset(safeEntries, MACRO_RECORD_KINDS).map(row => ({ dayKey: row.dayKey, capturedAt: row.capturedAt, status: row.status, ...row.data })),
    dayKeys: safeEntries.map(entry => entry.dayKey),
  };
};

export const loadArchiveTrendEntries = async ({ db, appId, userId, limitCount = 60 } = {}) => {
  const days = await loadArchiveDays({ db, appId, userId, limitCount });
  const entries = await Promise.all(days.map(async (day) => {
    const dayKey = day.id || day.dayKey;
    try {
      return { dayKey, updatedAt: day.updatedAt || null, records: await loadArchiveRecords({ db, appId, userId, dayKey }) };
    } catch (error) {
      return { dayKey, updatedAt: day.updatedAt || null, records: [], error: error.message };
    }
  }));
  return { days, entries };
};
