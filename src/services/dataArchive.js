// 数据归档服务：规范化来源、保存每日数据记录，并提供 Markdown/扁平化导出
import { collection, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, setDoc } from 'firebase/firestore';
import { ARCHIVE_MARKET_ASSETS } from './archiveMarketConfig';

export const ARCHIVE_SCHEMA_VERSION = 'data_archive.v1';
export const ARCHIVE_COLLECTION = 'data_archive_days';
export const ARCHIVE_CHUNK_SIZE = 200000;
export const ARCHIVE_CACHE_FRESH_TTL = 5 * 60 * 1000;
export const ARCHIVE_CACHE_STALE_TTL = 30 * 60 * 1000;

export const getArchiveCacheMode = (fetchedAt, now = Date.now()) => {
  if (!fetchedAt) return 'empty';
  const age = now - Number(fetchedAt);
  if (!Number.isFinite(age) || age < ARCHIVE_CACHE_FRESH_TTL) return 'fresh';
  if (age < ARCHIVE_CACHE_STALE_TTL) return 'stale';
  return 'expired';
};

const ARCHIVE_STATUSES = ['READY', 'DEGRADED', 'MISSING', 'DISABLED', 'STALE', 'ERROR'];

export const ARCHIVE_KIND_LABELS = Object.freeze({
  market: { zh: '行情报价' },
  'market-index': { zh: '指数数据' },
  'portfolio-state': { zh: '组合状态' },
  'portfolio-ledger': { zh: '组合账本' },
  'quant-market': { zh: '核心市场行情' },
  'quant-breadth': { zh: '涨跌家数与市场宽度' },
  'quant-turnover': { zh: '成交额与VR' },
  'worker-turnover': { zh: '成交额与VR' },
  'quant-northbound': { zh: '历史误标北向记录' },
  'quant-main-fund-flow': { zh: '主力资金流（上下文）' },
  'quant-macro': { zh: '宏观数据' },
  'quant-sector-flow': { zh: '行业资金流' },
  'quant-sectorflow': { zh: '行业资金流' },
  northbound: { zh: '历史误标北向记录' },
  macro: { zh: '宏观数据' },
  turnover: { zh: '成交额与VR' },
  'sector-flow': { zh: '行业资金流' },
  'quantitative-summary': { zh: '量化快照汇总' },
  'worker-market-quote': { zh: '行情报价' },
  'worker-northbound': { zh: '历史误标北向记录' },
  'worker-main-fund-flow': { zh: '主力资金流（上下文）' },
  'worker-sector-flow': { zh: '行业资金流' },
  'worker-macro': { zh: '宏观数据' },
  'worker-intraday': { zh: '分时数据' },
  'worker-kline-day': { zh: '日K线' },
  'worker-kline-week': { zh: '周K线' },
  'worker-kline-month': { zh: '月K线' },
  'worker-news': { zh: '财经新闻' },
  'worker-search-news': { zh: '搜索新闻' },
});

export const getArchiveKindLabel = (kind) => {
  const normalizedKind = String(kind || 'unknown').trim() || 'unknown';
  const archiveLabels = {
    'archive-market': '大盘指数',
    'archive-turnover': '成交额与VR',
    'archive-northbound': '历史误标北向记录',
    'archive-main-fund-flow': '主力资金流（上下文）',
    'archive-sectorflow': '行业资金流',
    'archive-breadth': '涨跌家数与市场宽度',
    'archive-macro': '宏观数据',
  };
  return ARCHIVE_KIND_LABELS[normalizedKind] || (archiveLabels[normalizedKind] ? { zh: archiveLabels[normalizedKind] } : { zh: normalizedKind });
};

const ARCHIVE_ASSET_LABELS = Object.freeze(Object.fromEntries(
  ARCHIVE_MARKET_ASSETS.map(asset => [asset.code, { zh: asset.name }]),
));

const normalizeArchiveAssetCode = (asset = {}) => {
  const rawCode = String(asset.marketCode || asset.id || asset.code || '').trim().toLowerCase();
  if (!rawCode || /^(sh|sz|bj)\d{6}$/.test(rawCode)) return rawCode;
  if (/^\d{6}$/.test(rawCode)) {
    if (rawCode === '899050') return `bj${rawCode}`;
    return rawCode === '000001' || rawCode.startsWith('5') ? `sh${rawCode}` : `sz${rawCode}`;
  }
  return rawCode;
};

const getArchiveAssetLabel = (asset = {}) => {
  const rawCode = normalizeArchiveAssetCode(asset);
  const known = ARCHIVE_ASSET_LABELS[rawCode];
  if (known) return known;
  const zh = String(asset.name || rawCode || '未知资产').trim();
  return { zh };
};

const isLegacyNorthboundRecord = record => ['archive-northbound', 'quant-northbound', 'worker-northbound', 'northbound'].includes(String(record?.kind || '').toLowerCase())
  || String(record?.domainId || '').toLowerCase() === 'northbound';

export const getArchiveRecordSubject = (record = {}) => {
  const assets = Array.isArray(record.data?.assets) ? record.data.assets : [];
  if (assets.length > 0) {
    const labels = assets.slice(0, 20).map(getArchiveAssetLabel);
    return labels.map(label => label.zh).join('、');
  }

  const code = record.data?.code || record.meta?.code;
  if (code) {
    const label = getArchiveAssetLabel({ code });
    return label.zh;
  }

  if (record.kind === 'portfolio-ledger' || record.kind === 'portfolio-state') {
    const fundCount = Number(record.meta?.fundCount || Object.keys(record.data?.funds || {}).length);
    return fundCount > 0 ? `${fundCount}项资产` : '组合汇总';
  }
  if (record.kind === 'quant-turnover' || record.kind === 'worker-turnover') return '沪深两市成交额、近5日、近20日与VR';
  if (record.kind === 'quant-breadth') return '涨跌家数与市场宽度';
  if (isLegacyNorthboundRecord(record)) return '历史误标北向记录（仅审计）';
  if (record.kind === 'quant-main-fund-flow' || record.kind === 'worker-main-fund-flow') return '上证指数主力资金流方向';
  if (record.kind === 'quant-macro' || record.kind === 'worker-macro') return 'CPI、PMI、M2、社融与LPR';
  if (record.kind === 'quant-sectorflow' || record.kind === 'quant-sector-flow' || record.kind === 'worker-sector-flow') return '行业主力净流入与净流出';
  return '';
};

const CORE_INDEX_ORDER = Object.freeze({
  sh000001: 0,
  sz399001: 1,
  sz399006: 2,
  sh000688: 3,
  bj899050: 4,
  sh000016: 5,
  sz399330: 6,
  sh000300: 7,
  sh000905: 8,
  sh000852: 9,
  sh000985: 10,
});

const BOND_ETF_ORDER = Object.freeze({
  sh511260: 0,
  sh511090: 1,
});

const ARCHIVE_STATUS_ORDER = Object.freeze({
  MISSING: 0,
  ERROR: 1,
  DEGRADED: 2,
  STALE: 3,
  READY: 4,
  DISABLED: 5,
});

const getRecordAssetCode = (record = {}) => normalizeArchiveAssetCode(
  Array.isArray(record.data?.assets) ? record.data.assets[0] : {
    code: record.data?.code || record.meta?.code,
  },
);

const getArchiveRecordSortKey = (record = {}) => {
  const kind = String(record.kind || '');
  const code = getRecordAssetCode(record);
  if (kind === 'archive-market') return [1, 0];
  if (kind === 'archive-turnover') return [2, 0];
  if (kind === 'archive-northbound') return [98, 0];
  if (kind === 'archive-main-fund-flow') return [3, 1];
  if (kind === 'archive-sectorflow') return [4, 0];
  if (kind === 'archive-breadth') return [5, 0];
  if (kind === 'archive-macro') return [6, 0];
  if (['market', 'market-index', 'quant-market', 'worker-market-quote'].includes(kind)) {
    if (CORE_INDEX_ORDER[code] !== undefined) return [1, CORE_INDEX_ORDER[code]];
    if (BOND_ETF_ORDER[code] !== undefined) return [7, BOND_ETF_ORDER[code]];
    return [1, 99];
  }
  if (['quant-turnover', 'worker-turnover'].includes(kind)) return [2, 0];
  if (['quant-northbound', 'worker-northbound'].includes(kind)) return [98, 0];
  if (['quant-main-fund-flow', 'worker-main-fund-flow'].includes(kind)) return [3, 1];
  if (['quant-sectorflow', 'quant-sector-flow', 'worker-sector-flow'].includes(kind)) return [4, 0];
  if (kind === 'quant-breadth') return [5, 0];
  if (['quant-macro', 'worker-macro'].includes(kind)) return [6, 0];
  return [99, 0];
};

export const sortArchiveRecords = (records = []) => records
  .map((record, index) => ({ record, index }))
  .sort((left, right) => {
    const [leftGroup, leftItem] = getArchiveRecordSortKey(left.record);
    const [rightGroup, rightItem] = getArchiveRecordSortKey(right.record);
    if (leftGroup !== rightGroup) return leftGroup - rightGroup;
    if (leftItem !== rightItem) return leftItem - rightItem;
    const leftStatus = ARCHIVE_STATUS_ORDER[String(left.record.status || '').toUpperCase()] ?? 99;
    const rightStatus = ARCHIVE_STATUS_ORDER[String(right.record.status || '').toUpperCase()] ?? 99;
    if (leftStatus !== rightStatus) return leftStatus - rightStatus;
    return left.index - right.index;
  })
  .map(({ record }) => record);

export const getFocusedArchiveRecords = (records = []) => {
  const repeatableKinds = new Set([
    'market', 'market-index', 'quant-market', 'worker-intraday',
    'worker-kline-day', 'worker-kline-week', 'worker-kline-month',
    'quant-turnover', 'worker-turnover',
    'quant-macro', 'worker-macro', 'quant-sectorflow', 'quant-sector-flow', 'worker-sector-flow', 'quant-breadth',
    'archive-market', 'archive-turnover', 'archive-main-fund-flow', 'archive-sectorflow', 'archive-breadth', 'archive-macro',
  ]);
  const getRepeatableKey = (record) => {
    if (record.kind.startsWith('archive-')) return record.kind;
    if (record.kind === 'market' || record.kind === 'quant-market' || record.kind === 'market-index') return `指数:${getArchiveRecordSubject(record)}`;
    if (record.kind === 'worker-intraday') return `分时:${getArchiveRecordSubject(record)}`;
    if (record.kind === 'worker-kline-day') return `日K线:${getArchiveRecordSubject(record)}`;
    if (record.kind === 'worker-kline-week') return `周K线:${getArchiveRecordSubject(record)}`;
    if (record.kind === 'worker-kline-month') return `月K线:${getArchiveRecordSubject(record)}`;
    if (record.kind === 'quant-turnover' || record.kind === 'worker-turnover') return '成交额与VR';
    if (record.kind === 'quant-main-fund-flow' || record.kind === 'worker-main-fund-flow') return '主力资金流（上下文）';
    if (record.kind === 'quant-macro' || record.kind === 'worker-macro') return '宏观数据';
    if (record.kind === 'quant-sectorflow' || record.kind === 'quant-sector-flow' || record.kind === 'worker-sector-flow') return '行业资金流';
    if (record.kind === 'quant-breadth') return '涨跌家数与市场宽度';
    return record.kind;
  };
  const latestByKey = new Map();
  records.forEach((record) => {
    if (!repeatableKinds.has(record.kind)) return;
    const key = getRepeatableKey(record);
    const current = latestByKey.get(key);
    if (!current || new Date(record.capturedAt || 0).getTime() > new Date(current.capturedAt || 0).getTime()) {
      latestByKey.set(key, record);
    }
  });
  return records.filter((record) => {
    if (isLegacyNorthboundRecord(record)) return false;
    if (!repeatableKinds.has(record.kind)) return true;
    const key = getRepeatableKey(record);
    return latestByKey.get(key)?.recordId === record.recordId;
  });
};

const ARCHIVE_MARKET_QUOTE_KINDS = new Set([
  'market', 'market-index', 'quant-market', 'archive-market', 'worker-market-quote',
]);

const ARCHIVE_MARKET_SERIES_KINDS = new Set([
  'worker-intraday', 'worker-kline-day', 'worker-kline-week', 'worker-kline-month',
]);

const ARCHIVE_BREADTH_KEYS = Object.freeze([
  'upCount', 'downCount', 'flatCount', 'totalCount', 'limitUpCount', 'limitDownCount',
]);

export const getArchiveDisplayRecordCount = (records = []) => {
  const indexKeys = new Set();
  let otherRecordCount = 0;
  let embeddedBreadthCount = 0;

  getFocusedArchiveRecords(records).forEach((record, recordIndex) => {
    const data = record?.data || {};
    const assets = Array.isArray(data.assets) ? data.assets : [];

    if (ARCHIVE_MARKET_QUOTE_KINDS.has(record?.kind) && assets.length > 0) {
      assets.forEach((asset, assetIndex) => {
        const code = normalizeArchiveAssetCode(asset);
        indexKeys.add(code || `asset:${record.recordId || recordIndex}:${assetIndex}`);
      });
      if (ARCHIVE_BREADTH_KEYS.some(key => data[key] !== undefined)) embeddedBreadthCount = 1;
      return;
    }

    if (ARCHIVE_MARKET_SERIES_KINDS.has(record?.kind)) {
      const code = normalizeArchiveAssetCode({ code: data.code });
      if (code) indexKeys.add(code);
      else otherRecordCount += 1;
      return;
    }

    otherRecordCount += 1;
  });

  return indexKeys.size + otherRecordCount + embeddedBreadthCount;
};

const safeJsonStringify = (value) => {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return JSON.stringify({ serializationError: true });
  }
};

const hashText = (value) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

const slugify = (value, fallback = 'unknown') => {
  const slug = String(value || fallback)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug || fallback;
};

const toIsoString = (value) => {
  if (!value) return new Date().toISOString();
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
};

const toCaptureMinuteKey = (value) => toIsoString(value)
  .replace(/\D/g, '')
  .slice(0, 12);

export const getArchiveDayKey = (value = new Date()) => {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Invalid archive capture date');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date).reduce((result, part) => {
    if (part.type !== 'literal') result[part.type] = part.value;
    return result;
  }, {});
  return `${parts.year}-${parts.month}-${parts.day}`;
};

export const mergeArchiveDaysState = (previousState = {}, days = [], todayDayKey = getArchiveDayKey()) => {
  const currentDayKey = previousState.selectedDayKey || todayDayKey;
  const hasActivePreview = previousState.archiveViewMode === 'preview'
    && Array.isArray(previousState.previewRecords)
    && previousState.previewRecords.length > 0;
  const selectedDayKey = hasActivePreview
    ? currentDayKey
    : days.some(day => (day.id || day.dayKey) === currentDayKey)
      ? currentDayKey
      : (days[0]?.id || days[0]?.dayKey || currentDayKey);
  const manifest = days.find(day => (day.id || day.dayKey) === selectedDayKey) || (hasActivePreview ? previousState.manifest : null);
  const shouldClearRecords = !hasActivePreview && (days.length === 0 || selectedDayKey !== currentDayKey);

  return {
    ...previousState,
    dayKey: todayDayKey,
    selectedDayKey,
    days,
    manifest,
    records: shouldClearRecords ? [] : previousState.records,
    previewRecords: shouldClearRecords ? [] : previousState.previewRecords,
    previewManifest: shouldClearRecords ? null : previousState.previewManifest,
    archiveViewMode: shouldClearRecords ? 'history' : previousState.archiveViewMode,
    loading: false,
    refreshing: false,
    error: '',
  };
};

export const normalizeArchiveStatus = (value) => {
  const status = String(value || 'DEGRADED').toUpperCase();
  return ARCHIVE_STATUSES.includes(status) ? status : 'DEGRADED';
};

export const buildArchivePath = (appId, userId, dayKey, recordId = null) => {
  const basePath = ['artifacts', appId, 'users', userId, ARCHIVE_COLLECTION, dayKey];
  return recordId ? [...basePath, 'records', recordId] : basePath;
};

export const buildArchiveCollectionPath = (appId, userId) => [
  'artifacts', appId, 'users', userId, ARCHIVE_COLLECTION,
];

// 鏁版嵁褰掓。V2 鍘嗗彶璇诲彇锛氬彧杩斿洖鎵€鏈夋潈銆佸叧闂悗銆佸畬鏁村彲鐢ㄧ殑瀹樻柟鐗堟湰
export const ARCHIVE_HISTORY_DOMAINS = Object.freeze([
  'TURNOVER',
  'INDEX_DAILY',
  'MARKET_BREADTH',
  'MAIN_FUND_FLOW',
]);

export const ARCHIVE_HISTORY_METHOD_VERSION = 'archive-v2-history-reader.v2';

const ARCHIVE_HISTORY_COMPATIBILITY_FLAGS = Object.freeze({
  INFERRED_SUPERSEDED_AT: 'SUPERSEDED_AT_INFERRED_FROM_UPDATED_AT',
});

const ARCHIVE_HISTORY_DOMAIN_ALIASES = Object.freeze({
  TURNOVER: 'TURNOVER',
  'MARKET_TURNOVER': 'TURNOVER',
  'QUANT_TURNOVER': 'TURNOVER',
  'WORKER_TURNOVER': 'TURNOVER',
  INDEX_DAILY: 'INDEX_DAILY',
  INDEXDAILY: 'INDEX_DAILY',
  DAILY_INDEX: 'INDEX_DAILY',
  INDEX: 'INDEX_DAILY',
  MARKET: 'INDEX_DAILY',
  MARKET_INDEX: 'INDEX_DAILY',
  MARKET_BREADTH: 'MARKET_BREADTH',
  BREADTH: 'MARKET_BREADTH',
  QUANT_BREADTH: 'MARKET_BREADTH',
  MAIN_FUND_FLOW: 'MAIN_FUND_FLOW',
  MAINFUNDFLOW: 'MAIN_FUND_FLOW',
  QUANT_MAIN_FUND_FLOW: 'MAIN_FUND_FLOW',
  WORKER_MAIN_FUND_FLOW: 'MAIN_FUND_FLOW',
});

const ARCHIVE_HISTORY_REASON_CODES = Object.freeze({
  INVALID_DOMAIN: 'INVALID_DOMAIN',
  INVALID_START_DAY: 'INVALID_START_DAY',
  INVALID_END_DAY: 'INVALID_END_DAY',
  INVALID_DATE_RANGE: 'INVALID_DATE_RANGE',
  INVALID_AS_OF: 'INVALID_AS_OF',
  INVALID_LIMIT: 'INVALID_LIMIT',
  AUTH_CONTEXT_REQUIRED: 'AUTH_CONTEXT_REQUIRED',
  ARCHIVE_STORE_REQUIRED: 'ARCHIVE_STORE_REQUIRED',
});

const createArchiveHistoryInputError = (code, message) => {
  const error = new Error(message || code);
  error.code = code;
  return error;
};

const isIsoDayKey = value => {
  const text = String(value || '');
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const [, yearText, monthText, dayText] = match;
  const date = new Date(Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText)));
  return date.getUTCFullYear() === Number(yearText)
    && date.getUTCMonth() === Number(monthText) - 1
    && date.getUTCDate() === Number(dayText);
};

const isIsoTimestamp = value => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}T/.test(value)
  && !Number.isNaN(Date.parse(value));

const normalizeArchiveHistoryRequest = (input = {}) => {
  const domain = ARCHIVE_HISTORY_DOMAIN_ALIASES[String(input.domain || '').trim().toUpperCase()];
  if (!domain) throw createArchiveHistoryInputError(ARCHIVE_HISTORY_REASON_CODES.INVALID_DOMAIN, 'domain must be a supported archive history domain');

  const startDay = String(input.startDay || '').trim();
  if (!isIsoDayKey(startDay)) throw createArchiveHistoryInputError(ARCHIVE_HISTORY_REASON_CODES.INVALID_START_DAY, 'startDay must be YYYY-MM-DD');

  const endDay = String(input.endDay || '').trim();
  if (!isIsoDayKey(endDay)) throw createArchiveHistoryInputError(ARCHIVE_HISTORY_REASON_CODES.INVALID_END_DAY, 'endDay must be YYYY-MM-DD');
  if (startDay > endDay) throw createArchiveHistoryInputError(ARCHIVE_HISTORY_REASON_CODES.INVALID_DATE_RANGE, 'startDay must not be after endDay');

  const asOf = String(input.asOf || '').trim();
  if (!isIsoTimestamp(asOf)) throw createArchiveHistoryInputError(ARCHIVE_HISTORY_REASON_CODES.INVALID_AS_OF, 'asOf must be an ISO timestamp');

  const limit = Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 60) throw createArchiveHistoryInputError(ARCHIVE_HISTORY_REASON_CODES.INVALID_LIMIT, 'limit must be an integer from 1 to 60');

  return { domain, startDay, endDay, asOf: new Date(asOf).toISOString(), limit };
};

export const validateArchiveHistoryRequest = normalizeArchiveHistoryRequest;

const createArchiveHistoryBackend = ({ db, store } = {}) => {
  if (store && typeof store.list === 'function') return store;
  if (!db) throw createArchiveHistoryInputError(ARCHIVE_HISTORY_REASON_CODES.ARCHIVE_STORE_REQUIRED, 'archive read context is unavailable');
  return {
    async list(path) {
      const snapshot = await getDocs(collection(db, ...path));
      return snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
    },
    async get(path) {
      const snapshot = await getDoc(doc(db, ...path));
      return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
    },
  };
};

const normalizeHistoryDomain = record => {
  const raw = String(record?.domainId || record?.domain || record?.meta?.domain || record?.kind || '').trim().toUpperCase();
  const normalized = raw.replace(/[^A-Z0-9]+/g, '_');
  return ARCHIVE_HISTORY_DOMAIN_ALIASES[normalized] || null;
};

const firstDefined = (...values) => values.find(value => value !== undefined && value !== null && value !== '');

const inheritedArchiveField = (record, version, field) => Object.prototype.hasOwnProperty.call(record || {}, field)
  ? record[field]
  : version?.[field];

const upperValue = value => String(value || '').trim().toUpperCase();

const ownerMismatch = (value, userId) => {
  const declaredOwner = firstDefined(value?.ownerId, value?.uid, value?.userId, value?.ownerUid);
  return declaredOwner !== undefined && String(declaredOwner) !== String(userId);
};

const isLegacyArchiveRecord = (record, version) => {
  const explicitStatus = upperValue(firstDefined(
    record?.certificationStatus,
    record?.evidenceStatus,
    record?.legacyStatus,
    record?.quality?.status === 'LEGACY_UNKNOWN' ? record.quality.status : null,
    version?.certificationStatus,
    version?.evidenceStatus,
    version?.legacyStatus,
    version?.quality?.status === 'LEGACY_UNKNOWN' ? version.quality.status : null,
  ));
  if (explicitStatus === 'LEGACY_SEMANTICALLY_INVALID') return explicitStatus;
  if (explicitStatus === 'LEGACY_UNKNOWN') return explicitStatus;
  const legacyDomain = upperValue(record?.domainId || record?.kind).replace(/[^A-Z0-9]+/g, '_');
  if (['NORTHBOUND', 'QUANT_NORTHBOUND', 'WORKER_NORTHBOUND', 'ARCHIVE_NORTHBOUND'].includes(legacyDomain)) return 'LEGACY_SEMANTICALLY_INVALID';
  const schemaVersion = String(firstDefined(record?.schemaVersion, version?.schemaVersion, '')).toLowerCase();
  if (!schemaVersion) return 'LEGACY_UNKNOWN';
  if (schemaVersion && schemaVersion !== 'data_archive.v2') return 'LEGACY_UNKNOWN';
  return null;
};

const isRawArchiveKey = key => /^(raw$|raw[_-]|rawpayload|rawdata|source[_-]?payload|payload|chunks?|chunkrefs?)/i.test(String(key || ''));
const isDecisionOnlyKey = key => /(^|_)(score|vr|signal|action|recommendation|position|confidence|probability)($|_)/i.test(String(key || ''));

const sanitizeArchiveValue = (value, { stripDecisionFields = false } = {}, seen = new WeakSet()) => {
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (seen.has(value)) return null;
  seen.add(value);
  if (Array.isArray(value)) return value.map(item => sanitizeArchiveValue(item, { stripDecisionFields }, seen));
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !isRawArchiveKey(key) && !(stripDecisionFields && isDecisionOnlyKey(key)))
    .map(([key, item]) => [key, sanitizeArchiveValue(item, { stripDecisionFields }, seen)]));
};

const buildArchiveProvenance = ({ record, version, dayKey, versionId }) => {
  const source = String(firstDefined(record?.source, version?.source, record?.provenance?.source, version?.provenance?.source, 'archive-v2')).trim();
  const sourceUrls = Array.from(new Set([
    ...(Array.isArray(record?.sourceUrls) ? record.sourceUrls : []),
    ...(record?.sourceUrl ? [record.sourceUrl] : []),
    ...(Array.isArray(record?.provenance?.sourceUrls) ? record.provenance.sourceUrls : []),
    ...(Array.isArray(version?.sourceUrls) ? version.sourceUrls : []),
  ].filter(Boolean).map(String)));
  return {
    source,
    sourceUrls,
    schemaVersion: firstDefined(record?.schemaVersion, version?.schemaVersion, 'data_archive.v2'),
    adapterVersion: firstDefined(record?.provenance?.adapterVersion, version?.provenance?.adapterVersion, null),
    profileVersion: firstDefined(record?.provenance?.profileVersion, version?.provenance?.profileVersion, null),
    runtimeRoute: firstDefined(record?.provenance?.runtimeRoute, version?.provenance?.runtimeRoute, null),
    archiveDayKey: dayKey,
    versionId,
  };
};

const projectArchiveRecord = ({ record, version, dayKey, versionId, domain }) => {
  const publishedAt = inheritedArchiveField(record, version, 'publishedAt');
  const effectiveAvailableAt = inheritedArchiveField(record, version, 'effectiveAvailableAt');
  const provenance = buildArchiveProvenance({ record, version, dayKey, versionId });
  return {
    recordId: String(firstDefined(record?.recordId, record?.id, `${domain.toLowerCase()}-${dayKey}`)),
    dayKey,
    domain,
    schemaVersion: firstDefined(record?.schemaVersion, version?.schemaVersion, 'data_archive.v2'),
    data: sanitizeArchiveValue(record?.data ?? record?.values ?? null, { stripDecisionFields: domain === 'MAIN_FUND_FLOW' }),
    observedAt: firstDefined(record?.observedAt, record?.asOf, record?.capturedAt, version?.observedAt, null),
    fetchedAt: firstDefined(record?.fetchedAt, version?.fetchedAt, null),
    publishedAt,
    effectiveAvailableAt,
    capturePhase: firstDefined(record?.capturePhase, version?.capturePhase),
    completeness: firstDefined(record?.completeness, version?.completeness),
    lifecycleStatus: 'OFFICIAL_READY',
    publicationStatus: 'OFFICIAL_READY',
    source: provenance.source,
    sourceUrls: provenance.sourceUrls,
    provenance,
  };
};

const addReason = (reasons, reasonCode) => {
  if (!reasonCode) return;
  reasons[reasonCode] = (reasons[reasonCode] || 0) + 1;
};

const collectRecordExclusionReasons = ({ record, version, day, userId, domain, asOf }) => {
  const reasons = [];
  if (ownerMismatch(day, userId) || ownerMismatch(version, userId) || ownerMismatch(record, userId)) reasons.push('OWNER_MISMATCH');
  const legacyCode = isLegacyArchiveRecord(record, version);
  if (legacyCode) reasons.push(legacyCode);

  const lifecycleStatus = upperValue(firstDefined(record?.lifecycleStatus, record?.publicationStatus, version?.lifecycleStatus, version?.publicationStatus));
  if (lifecycleStatus === 'SUPERSEDED') reasons.push('SUPERSEDED');
  if (lifecycleStatus === 'VOIDED') reasons.push('VOIDED');
  if (lifecycleStatus === 'OFFICIAL_DEGRADED' || upperValue(record?.quality?.status) === 'DEGRADED' || ['DEGRADED', 'OFFICIAL_DEGRADED'].includes(upperValue(record?.status))) reasons.push('OFFICIAL_DEGRADED');
  if (lifecycleStatus && lifecycleStatus !== 'OFFICIAL_READY' && !['SUPERSEDED', 'VOIDED', 'OFFICIAL_DEGRADED'].includes(lifecycleStatus)) reasons.push('RECORD_NOT_OFFICIAL_READY');

  const capturePhase = upperValue(inheritedArchiveField(record, version, 'capturePhase'));
  if (capturePhase !== 'POST_CLOSE') reasons.push('CAPTURE_PHASE_NOT_POST_CLOSE');
  const completeness = upperValue(inheritedArchiveField(record, version, 'completeness'));
  if (completeness !== 'COMPLETE') reasons.push('COMPLETENESS_NOT_COMPLETE');

  const publishedAt = inheritedArchiveField(record, version, 'publishedAt');
  if (!isIsoTimestamp(publishedAt)) reasons.push('MISSING_PUBLISHED_AT');
  else if (new Date(publishedAt).getTime() > new Date(asOf).getTime()) reasons.push('PUBLISHED_AFTER_AS_OF');
  const effectiveAvailableAt = inheritedArchiveField(record, version, 'effectiveAvailableAt');
  if (!isIsoTimestamp(effectiveAvailableAt)) reasons.push('MISSING_EFFECTIVE_AVAILABLE_AT');
  else if (new Date(effectiveAvailableAt).getTime() > new Date(asOf).getTime()) reasons.push('EFFECTIVE_AFTER_AS_OF');

  if (normalizeHistoryDomain(record) !== domain) return [];
  return reasons;
};

const versionTimestamp = (version, records, field) => {
  if (isIsoTimestamp(version?.[field])) return version[field];
  return (Array.isArray(records) ? records : []).map(record => record?.[field]).find(isIsoTimestamp) || null;
};

const resolveSupersededBoundary = version => {
  if (isIsoTimestamp(version?.supersededAt)) return { value: version.supersededAt, inferred: false };
  if (upperValue(firstDefined(version?.lifecycleStatus, version?.publicationStatus)) === 'SUPERSEDED'
    && isIsoTimestamp(version?.updatedAt)) {
    return { value: version.updatedAt, inferred: true };
  }
  return { value: null, inferred: false };
};

const versionLifecycle = version => upperValue(firstDefined(version?.lifecycleStatus, version?.publicationStatus));

const selectVersionForAsOf = ({ version, records, userId, asOf, compatibilityFlags }) => {
  const reasons = [];
  if (ownerMismatch(version, userId)) reasons.push('OWNER_MISMATCH');
  const legacyCode = isLegacyArchiveRecord({}, version);
  if (legacyCode) reasons.push(legacyCode);

  const lifecycle = versionLifecycle(version);
  const supersededBoundary = resolveSupersededBoundary(version);
  if (supersededBoundary.inferred) compatibilityFlags.add(ARCHIVE_HISTORY_COMPATIBILITY_FLAGS.INFERRED_SUPERSEDED_AT);
  const asOfMs = new Date(asOf).getTime();
  const boundaryMs = supersededBoundary.value ? new Date(supersededBoundary.value).getTime() : null;
  const isActiveSupersededVersion = lifecycle === 'SUPERSEDED'
    && Number.isFinite(boundaryMs)
    && asOfMs < boundaryMs;

  if (lifecycle === 'SUPERSEDED' && !isActiveSupersededVersion) reasons.push('SUPERSEDED');
  if (lifecycle === 'VOIDED') reasons.push('VOIDED');
  if (lifecycle === 'OFFICIAL_DEGRADED') reasons.push('OFFICIAL_DEGRADED');
  if (lifecycle && lifecycle !== 'OFFICIAL_READY' && lifecycle !== 'SUPERSEDED'
    && !['VOIDED', 'OFFICIAL_DEGRADED'].includes(lifecycle)) reasons.push('VERSION_NOT_OFFICIAL_READY');
  if (lifecycle === 'OFFICIAL_READY' && Number.isFinite(boundaryMs) && asOfMs >= boundaryMs) reasons.push('SUPERSEDED');

  const publishedAt = versionTimestamp(version, records, 'publishedAt');
  if (publishedAt && new Date(publishedAt).getTime() > asOfMs) reasons.push('PUBLISHED_AFTER_AS_OF');
  const effectiveAvailableAt = versionTimestamp(version, records, 'effectiveAvailableAt');
  if (effectiveAvailableAt && new Date(effectiveAvailableAt).getTime() > asOfMs) reasons.push('EFFECTIVE_AFTER_AS_OF');

  const activeVersion = isActiveSupersededVersion
    ? { ...version, lifecycleStatus: 'OFFICIAL_READY', publicationStatus: 'OFFICIAL_READY' }
    : version;
  return {
    reasons: Array.from(new Set(reasons)),
    activeVersion,
    publishedAt,
    effectiveAvailableAt,
    versionId: String(firstDefined(version?.versionId, version?.id, '')),
  };
};

const compareArchiveRecords = (left, right) => `${left.dayKey}|${left.publishedAt || ''}|${left.recordId}`
  .localeCompare(`${right.dayKey}|${right.publishedAt || ''}|${right.recordId}`);

const compareVersionCandidates = (left, right) => `${left.publishedAt || ''}|${left.effectiveAvailableAt || ''}|${left.versionId}`
  .localeCompare(`${right.publishedAt || ''}|${right.effectiveAvailableAt || ''}|${right.versionId}`);

export const readArchiveMarketHistory = async ({
  db,
  store,
  appId,
  userId,
  domain,
  startDay,
  endDay,
  asOf,
  limit: limitCount,
} = {}) => {
  const request = normalizeArchiveHistoryRequest({ domain, startDay, endDay, asOf, limit: limitCount });
  if (!String(userId || '').trim()) throw createArchiveHistoryInputError(ARCHIVE_HISTORY_REASON_CODES.AUTH_CONTEXT_REQUIRED, 'authenticated archive owner is required');
  if (!String(appId || '').trim()) throw createArchiveHistoryInputError(ARCHIVE_HISTORY_REASON_CODES.ARCHIVE_STORE_REQUIRED, 'archive application scope is required');
  const backend = createArchiveHistoryBackend({ db, store });
  const excludedCounts = {};
  const eligible = [];
  const compatibilityFlags = new Set();
  const dayDocs = await backend.list(buildArchiveCollectionPath(appId, userId));

  for (const dayDoc of Array.isArray(dayDocs) ? dayDocs : []) {
    const dayKey = String(firstDefined(dayDoc?.dayKey, dayDoc?.id, '')).trim();
    if (!isIsoDayKey(dayKey) || dayKey < request.startDay || dayKey > request.endDay) continue;
    if (ownerMismatch(dayDoc, userId)) {
      addReason(excludedCounts, 'OWNER_MISMATCH');
      continue;
    }
    const dayPath = buildArchivePath(appId, userId, dayKey);
    const versions = await backend.list([...dayPath, 'versions']);
    if (!Array.isArray(versions) || versions.length === 0) {
      addReason(excludedCounts, 'NO_VERSION_HISTORY');
      continue;
    }

    const candidates = [];
    for (const versionDoc of versions) {
      const versionId = String(firstDefined(versionDoc?.versionId, versionDoc?.id, '')).trim();
      if (!versionId) {
        addReason(excludedCounts, 'INVALID_VERSION_ID');
        continue;
      }
      const records = await backend.list([...dayPath, 'versions', versionId, 'records']);
      if (!Array.isArray(records) || records.length === 0) {
        addReason(excludedCounts, versionLifecycle(versionDoc) === 'OFFICIAL_DEGRADED' ? 'OFFICIAL_DEGRADED' : 'NO_RECORDS');
        continue;
      }
      const selection = selectVersionForAsOf({
        version: versionDoc,
        records,
        userId,
        asOf: request.asOf,
        compatibilityFlags,
      });
      if (selection.reasons.length > 0) {
        selection.reasons.forEach(reasonCode => addReason(excludedCounts, reasonCode));
        continue;
      }
      candidates.push({ ...selection, records });
    }

    const selected = candidates.sort(compareVersionCandidates).at(-1);
    if (!selected) continue;
    for (const record of selected.records) {
      if (normalizeHistoryDomain(record) !== request.domain) continue;
      const reasons = collectRecordExclusionReasons({ record, version: selected.activeVersion, day: dayDoc, userId, domain: request.domain, asOf: request.asOf });
      if (reasons.length > 0) {
        Array.from(new Set(reasons)).forEach(reasonCode => addReason(excludedCounts, reasonCode));
        continue;
      }
      eligible.push(projectArchiveRecord({ record, version: selected.activeVersion, dayKey, versionId: selected.versionId, domain: request.domain }));
    }
  }

  eligible.sort(compareArchiveRecords);
  // Historical windows keep the newest limit records while preserving chronological order for consumers.
  const returnedEligible = eligible.slice(-request.limit);
  const excludedSummary = Object.entries(excludedCounts)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([reasonCode, count]) => ({ reasonCode, count }));
  const inputRefs = returnedEligible.flatMap(record => [
    `archive:${record.dayKey}:${record.recordId}`,
    ...record.sourceUrls,
  ]).filter((value, index, values) => values.indexOf(value) === index);
  return {
    eligibleRecords: returnedEligible,
    excludedSummary,
    asOf: request.asOf,
    methodVersion: ARCHIVE_HISTORY_METHOD_VERSION,
    inputRefs,
    compatibilityFlags: Array.from(compatibilityFlags).sort(),
    status: eligible.length > 0 ? (excludedSummary.length > 0 ? 'DEGRADED' : 'READY') : (excludedSummary.length > 0 ? 'DEGRADED' : 'MISSING'),
  };
};

export const buildArchiveChunksPath = (appId, userId, dayKey, recordId, chunkIndex) => [
  ...buildArchivePath(appId, userId, dayKey, recordId),
  'chunks',
  String(chunkIndex),
];

export const normalizeArchiveRecord = (input = {}) => {
  const capturedAt = toIsoString(input.capturedAt || input.fetchedAt || input.asOf);
  const dayKey = input.dayKey || getArchiveDayKey(input.asOf || capturedAt);
  const kind = slugify(input.kind, 'unknown');
  const source = String(input.source || 'unknown source').trim();
  const sourceUrls = Array.from(new Set([
    ...(Array.isArray(input.sourceUrls) ? input.sourceUrls : []),
    ...(input.sourceUrl ? [input.sourceUrl] : []),
  ].filter(Boolean).map(String)));
  const status = normalizeArchiveStatus(input.status);
  const sourceKey = slugify(source, `source-${hashText(source)}`);
  const minuteKey = toCaptureMinuteKey(capturedAt);
  const recordId = input.recordId || `${kind}-${sourceKey}-${minuteKey}`;
  const domainId = input.domainId || input.meta?.domain || ({
    'archive-market': 'market',
    'archive-breadth': 'breadth',
    'archive-turnover': 'turnover',
    'archive-northbound': 'northbound',
    'archive-main-fund-flow': 'mainFundFlow',
    'archive-sectorflow': 'sectorFlow',
    'archive-macro': 'macro',
  }[kind] || null);

  return {
    schemaVersion: ARCHIVE_SCHEMA_VERSION,
    recordId: slugify(recordId, `${kind}-${sourceKey}-${minuteKey}`),
    dayKey,
    domainId,
    kind,
    source,
    sourceUrl: sourceUrls[0] || null,
    sourceUrls,
    asOf: input.asOf ? toIsoString(input.asOf) : null,
    capturedAt,
    status,
    missingReason: input.missingReason || input.reason || null,
    data: input.data ?? null,
    derived: input.derived ?? null,
    quality: input.quality ?? null,
    meta: input.meta ?? null,
    provenance: input.provenance ?? null,
    ...(Object.prototype.hasOwnProperty.call(input, 'rawPayload') ? { rawPayload: input.rawPayload } : {}),
  };
};

const ARCHIVE_DATASET_DEFINITIONS = Object.freeze([
  { key: 'market', kind: 'archive-market', label: '大盘指数' },
  { key: 'breadth', kind: 'archive-breadth', label: '涨跌家数与市场宽度' },
  { key: 'turnover', kind: 'archive-turnover', label: '成交额与VR' },
  { key: 'mainFundFlow', kind: 'archive-main-fund-flow', label: '主力资金流（上下文）' },
  { key: 'sectorFlow', kind: 'archive-sectorflow', label: '行业资金流' },
  { key: 'macro', kind: 'archive-macro', label: '宏观数据' },
]);

export const mapArchiveSnapshotToRecords = ({ dayKey, capturedAt, snapshot = {} } = {}) => {
  const datasets = snapshot.datasets || {};
  return ARCHIVE_DATASET_DEFINITIONS.map(({ key, kind, label }) => {
    const dataset = datasets[key];
    const missing = !dataset;
    const reason = missing ? `本次抓取未返回${label}数据` : dataset.reason;
    return normalizeArchiveRecord({
      dayKey,
      kind,
      domainId: key,
      source: dataset?.source || '数据归档专用数据源',
      sourceUrl: dataset?.sourceUrl,
      sourceUrls: dataset?.sourceUrls,
      asOf: dataset?.asOf || snapshot.asOf,
      capturedAt: dataset?.fetchedAt || snapshot.fetchedAt || capturedAt,
      status: missing ? 'MISSING' : dataset.status,
      data: missing ? null : dataset.values,
      rawPayload: dataset || null,
      missingReason: reason,
      quality: { schemaVersion: snapshot.schemaVersion || 'archive_snapshot.v1', retrievalStatus: missing ? 'FAILED' : dataset.status === 'READY' ? 'FETCHED' : 'PARTIAL', reason: reason || null, pipeline: 'archive-only' },
      meta: { domain: key, pipeline: 'archive-only' },
      provenance: {
        source: dataset?.source || '数据归档专用数据源',
        sourceUrls: dataset?.sourceUrls || (dataset?.sourceUrl ? [dataset.sourceUrl] : []),
        adapterVersion: 'archive-adapter.v2',
        profileVersion: `${key}.v2`,
        schemaVersion: snapshot.schemaVersion || 'archive_snapshot.v1',
        runtimeRoute: 'browser-cors-proxy-rotation',
      },
    });
  });
};

export const chunkPayload = (payload, chunkSize = ARCHIVE_CHUNK_SIZE) => {
  const serialized = safeJsonStringify(payload);
  const safeChunkSize = Math.max(1, Number(chunkSize) || ARCHIVE_CHUNK_SIZE);
  const chunks = [];
  for (let offset = 0; offset < serialized.length; offset += safeChunkSize) {
    chunks.push({
      index: chunks.length,
      data: serialized.slice(offset, offset + safeChunkSize),
    });
  }
  return chunks.length > 0 ? chunks : [{ index: 0, data: 'null' }];
};

export const buildArchiveManifest = ({ dayKey, capturedAt, records = [] }) => {
  const statusCounts = Object.fromEntries(ARCHIVE_STATUSES.map(status => [status, 0]));
  records.forEach((record) => {
    const status = normalizeArchiveStatus(record.status);
    statusCounts[status] += 1;
  });
  const displayRecordCount = getArchiveDisplayRecordCount(records);
  return {
    schemaVersion: ARCHIVE_SCHEMA_VERSION,
    dayKey,
    capturedAt: toIsoString(capturedAt),
    updatedAt: new Date().toISOString(),
    recordCount: displayRecordCount,
    rawRecordCount: records.length,
    displayRecordCount,
    recordIds: records.map(record => record.recordId).filter(Boolean),
    kinds: Array.from(new Set(records.map(record => record.kind).filter(Boolean))),
    statusCounts,
    quality: {
      ready: statusCounts.READY,
      degraded: statusCounts.DEGRADED + statusCounts.STALE,
      missing: statusCounts.MISSING,
      disabled: statusCounts.DISABLED,
      errors: statusCounts.ERROR,
    },
  };
};

const flattenValue = (value, prefix, output) => {
  if (value === null || value === undefined) {
    output[prefix] = value ?? null;
    return;
  }
  if (Array.isArray(value)) {
    output[prefix] = JSON.stringify(value);
    return;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length === 0) output[prefix] = '{}';
    entries.forEach(([key, child]) => flattenValue(child, `${prefix}.${key}`, output));
    return;
  }
  output[prefix] = value;
};

export const archiveBundleToExportRows = ({ dayKey, records = [] }) => records.map((record) => {
  const kindLabel = getArchiveKindLabel(record.kind);
  const row = {
    dayKey: dayKey || record.dayKey || '',
    recordId: record.recordId || '',
    kind: record.kind || '',
    kindZh: kindLabel.zh,
    source: record.source || '',
    sourceUrl: record.sourceUrl || '',
    capturedAt: record.capturedAt || '',
    asOf: record.asOf || '',
    status: record.status || '',
    missingReason: record.missingReason || '',
  };
  ['data', 'derived', 'quality', 'meta'].forEach((section) => {
    if (record[section] !== null && record[section] !== undefined) {
      flattenValue(record[section], section, row);
    }
  });
  return row;
});

const markdownValue = (value) => {
  if (value === null || value === undefined) return '`null`';
  if (typeof value === 'string') return value.includes('\n') ? `\n\n${value}\n` : `\`${value.replaceAll('`', '\\`')}\``;
  if (typeof value === 'boolean' || typeof value === 'number') return `\`${String(value)}\``;
  return `\n\n\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\`\n`;
};

const markdownCell = (value) => {
  if (value === null || value === undefined || value === '') return '—';
  return markdownValue(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
};

const formatArchivePercent = (value, unit = 'ratio') => {
  if (value === null || value === undefined || value === '') return '—';
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value);
  const percent = unit === 'ratio' && Math.abs(numeric) <= 1 ? numeric * 100 : numeric;
  return `${percent >= 0 ? '+' : ''}${percent.toFixed(2)}%`;
};

const appendArchiveAssetTable = (lines, assets) => {
  if (!Array.isArray(assets) || assets.length === 0) return;
  lines.push('### 数据', '');
  lines.push('| 资产 | 代码 | 价格 | 涨跌 | 涨跌幅 |');
  lines.push('| --- | --- | --- | --- | --- |');
  assets.forEach((asset) => {
    const label = getArchiveAssetLabel(asset);
    const code = asset.marketCode || asset.code || asset.id || '—';
    const price = asset.price ?? asset.cur ?? asset.close;
    const change = asset.change ?? asset.chg ?? asset.changeValue;
    const percent = asset.percent !== undefined
      ? formatArchivePercent(asset.percent)
      : asset.changePercent !== undefined
        ? formatArchivePercent(asset.changePercent)
        : formatArchivePercent(asset.pct, 'percent');
    lines.push(`| ${label.zh} | ${code} | ${markdownCell(price)} | ${markdownCell(change)} | ${markdownCell(percent)} |`);
  });
  lines.push('');

  const detailRows = assets.filter(asset => [asset.prevClose, asset.previousClose, asset.open, asset.high, asset.low, asset.amountWan, asset.turnover].some(value => value !== undefined && value !== null));
  if (detailRows.length === 0) return;
  lines.push('#### 行情明细', '');
  lines.push('| 资产 | 昨收 | 开盘 | 最高 | 最低 | 成交额（万） |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  detailRows.forEach((asset) => {
    const label = getArchiveAssetLabel(asset);
    const previousClose = asset.prevClose ?? asset.previousClose;
    const turnover = asset.amountWan ?? asset.turnover;
    lines.push(`| ${label.zh} | ${markdownCell(previousClose)} | ${markdownCell(asset.open)} | ${markdownCell(asset.high)} | ${markdownCell(asset.low)} | ${markdownCell(turnover)} |`);
  });
  lines.push('');
};

const appendArchiveIntradayTable = (lines, data) => {
  const points = Array.isArray(data?.keyPoints) ? data.keyPoints : [];
  if (points.length === 0) return;
  lines.push('### 分时数据', '');
  const sampleLabel = data.sample === 'M1' ? '1分钟' : data.sample === 'M15' ? '15分钟' : (data.sample || '1分钟');
  lines.push(`- 采样粒度：${sampleLabel}`);
  lines.push('| 时间 | 价格 |');
  lines.push('| --- | --- |');
  points.forEach(point => lines.push(`| ${point.time || '—'} | ${markdownCell(point.price)} |`));
  lines.push('');
};

const appendArchiveKlineTable = (lines, data) => {
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  if (rows.length === 0) return;
  lines.push('### K线数据', '');
  lines.push(`- 周期：${data.period || '未知'} · 请求数量：${data.count || rows.length} · 实际返回：${rows.length}`);
  lines.push('| 日期 | 开盘 | 收盘 | 最高 | 最低 | 成交量 |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  rows.forEach(row => {
    const values = Array.isArray(row) ? row : [row.date, row.open, row.close, row.high, row.low, row.volume];
    lines.push(`| ${markdownCell(values[0])} | ${markdownCell(values[1])} | ${markdownCell(values[2])} | ${markdownCell(values[3])} | ${markdownCell(values[4])} | ${markdownCell(values[5])} |`);
  });
  lines.push('');
};

const collectMarkdownFields = (value, prefix, scalarEntries, complexEntries) => {
  if (value === null || value === undefined || typeof value !== 'object') {
    scalarEntries.push([prefix, value]);
    return;
  }
  if (Array.isArray(value)) {
    complexEntries.push([prefix || '(root)', value]);
    return;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) {
    scalarEntries.push([prefix, '{}']);
    return;
  }
  entries.forEach(([key, child]) => collectMarkdownFields(child, prefix ? `${prefix}.${key}` : key, scalarEntries, complexEntries));
};

const appendMarkdownSection = (lines, title, value) => {
  if (value === null || value === undefined) return;
  const scalarEntries = [];
  const complexEntries = [];
  collectMarkdownFields(value, '', scalarEntries, complexEntries);
  if (scalarEntries.length === 0 && complexEntries.length === 0) return;
  lines.push(`### ${title}`);
  lines.push('');
  lines.push('| 字段 | 值 |');
  lines.push('| --- | --- |');
  scalarEntries.forEach(([key, item]) => {
    const displayKey = key.replace(/^\./, '') || '(root)';
    lines.push(`| ${displayKey.replaceAll('|', '\\|')} | ${markdownCell(item)} |`);
  });
  lines.push('');
  complexEntries.forEach(([key, item]) => {
    lines.push(`#### ${key.replaceAll('|', '\\|')}`, '', '```json', JSON.stringify(item, null, 2), '```', '');
  });
};

export const archiveBundleToMarkdown = ({ dayKey, records = [] }) => {
  const lines = [
    '# 市场数据归档',
    '',
    `- 归档日：${dayKey || '未知'}`,
    `- 记录数：${records.length}`,
    '',
    '> 说明：以下内容为实际抓取并预计算后保存的数据；缺失数据按原状态保留，不进行猜测。',
    '',
  ];

  records.forEach((record, index) => {
    const label = getArchiveKindLabel(record.kind);
    const subject = getArchiveRecordSubject(record);
    lines.push(`## ${index + 1}. ${label.zh}${subject ? ` · ${subject}` : ''}`);
    lines.push('');
    lines.push(`- 抓取时间：${record.capturedAt || '暂无'}`);
    lines.push(`- 数据截至：${record.asOf || record.capturedAt || '暂无'}`);
    lines.push('');
    if (Array.isArray(record.data?.assets)) {
      appendArchiveAssetTable(lines, record.data.assets);
      const dataSummary = { ...record.data };
      delete dataSummary.assets;
      if (Object.keys(dataSummary).length > 0) appendMarkdownSection(lines, '数据摘要', dataSummary);
    } else if (record.kind === 'worker-intraday') {
      appendArchiveIntradayTable(lines, record.data);
      const dataSummary = { ...(record.data || {}) };
      delete dataSummary.keyPoints;
      if (Object.keys(dataSummary).length > 0) appendMarkdownSection(lines, '数据摘要', dataSummary);
    } else if (String(record.kind || '').startsWith('worker-kline-')) {
      appendArchiveKlineTable(lines, record.data);
      const dataSummary = { ...(record.data || {}) };
      delete dataSummary.rows;
      if (Object.keys(dataSummary).length > 0) appendMarkdownSection(lines, '数据摘要', dataSummary);
    } else {
      appendMarkdownSection(lines, '数据', record.data);
    }
    lines.push('---', '');
  });

  return lines.join('\n');
};

const prepareRecordForStorage = (record) => {
  const normalized = normalizeArchiveRecord(record);
  if (!Object.prototype.hasOwnProperty.call(normalized, 'rawPayload')) {
    return { record: normalized, chunks: [] };
  }
  const serialized = safeJsonStringify(normalized.rawPayload);
  if (serialized.length <= ARCHIVE_CHUNK_SIZE) {
    return { record: normalized, chunks: [] };
  }
  const chunks = chunkPayload(normalized.rawPayload);
  const recordWithoutRawPayload = { ...normalized };
  delete recordWithoutRawPayload.rawPayload;
  return {
    record: {
      ...recordWithoutRawPayload,
      rawPayload: null,
      rawPayloadChunked: true,
      rawPayloadChunkCount: chunks.length,
    },
    chunks,
  };
};

export const saveArchiveBundle = async ({
  db,
  appId,
  userId,
  dayKey = getArchiveDayKey(),
  capturedAt = new Date().toISOString(),
  records = [],
}) => {
  if (!db || !appId || !userId) throw new Error('missing archive firestore context');
  const normalizedRecords = records.map(normalizeArchiveRecord);
  const manifest = buildArchiveManifest({ dayKey, capturedAt, records: normalizedRecords });
  await setDoc(doc(db, ...buildArchivePath(appId, userId, dayKey)), manifest, { merge: true });

  const results = [];
  for (const record of normalizedRecords) {
    try {
      const prepared = prepareRecordForStorage(record);
      await setDoc(doc(db, ...buildArchivePath(appId, userId, dayKey, record.recordId)), {
        ...prepared.record,
        updatedAt: new Date().toISOString(),
      }, { merge: true });
      for (const chunk of prepared.chunks) {
        await setDoc(doc(db, ...buildArchiveChunksPath(appId, userId, dayKey, record.recordId, chunk.index)), {
          schemaVersion: ARCHIVE_SCHEMA_VERSION,
          recordId: record.recordId,
          dayKey,
          index: chunk.index,
          data: chunk.data,
          updatedAt: new Date().toISOString(),
        }, { merge: true });
      }
      results.push({ recordId: record.recordId, status: 'READY', chunkCount: prepared.chunks.length });
    } catch (error) {
      results.push({ recordId: record.recordId, status: 'ERROR', error: error.message });
    }
  }
  return { dayKey, manifest, results };
};

export const loadArchiveDays = async ({ db, appId, userId, limitCount = 14 }) => {
  if (!db || !appId || !userId) return [];
  const archiveRef = collection(db, ...buildArchiveCollectionPath(appId, userId));
  const snapshot = await getDocs(query(archiveRef, orderBy('updatedAt', 'desc'), limit(limitCount)));
  return snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
};

export const loadArchiveRecords = async ({ db, appId, userId, dayKey }) => {
  if (!db || !appId || !userId || !dayKey) return [];
  const dayPath = buildArchivePath(appId, userId, dayKey);
  const daySnapshot = await getDoc(doc(db, ...dayPath));
  const activeVersionId = daySnapshot.exists() ? daySnapshot.data()?.activeOfficialVersionId : null;
  const recordsRef = activeVersionId
    ? collection(db, ...dayPath, 'versions', activeVersionId, 'records')
    : collection(db, ...dayPath, 'records');
  const snapshot = await getDocs(recordsRef);
  return snapshot.docs.map(item => ({ recordId: item.id, ...item.data() }));
};

export const listenArchiveDays = ({ db, appId, userId, limitCount = 14, onData, onError }) => {
  if (!db || !appId || !userId) return () => {};
  const archiveRef = collection(db, ...buildArchiveCollectionPath(appId, userId));
  const archiveQuery = query(archiveRef, orderBy('updatedAt', 'desc'), limit(limitCount));
  return onSnapshot(
    archiveQuery,
    snapshot => onData?.(snapshot.docs.map(item => ({ id: item.id, ...item.data() }))),
    error => onError?.(error),
  );
};

export const listenArchiveRecords = ({ db, appId, userId, dayKey, onData, onError }) => {
  if (!db || !appId || !userId || !dayKey) return () => {};
  const dayPath = buildArchivePath(appId, userId, dayKey);
  let stopRecords = () => {};
  const stopDay = onSnapshot(doc(db, ...dayPath), (daySnapshot) => {
    stopRecords();
    const activeVersionId = daySnapshot.exists() ? daySnapshot.data()?.activeOfficialVersionId : null;
    const recordsRef = activeVersionId
      ? collection(db, ...dayPath, 'versions', activeVersionId, 'records')
      : collection(db, ...dayPath, 'records');
    stopRecords = onSnapshot(
      recordsRef,
      (snapshot) => {
        const baseRecords = snapshot.docs.map(item => ({ recordId: item.id, ...item.data() }));
        if (!baseRecords.some(record => record.rawRef?.chunkCount)) {
          onData?.(baseRecords);
          return;
        }
        void Promise.all(baseRecords.map(async (record) => {
          if (!record.rawRef?.chunkCount) return record;
          const chunksSnapshot = await getDocs(collection(recordsRef, record.recordId, 'chunks'));
          const serialized = chunksSnapshot.docs
            .map(chunk => ({ id: chunk.id, ...chunk.data() }))
            .sort((left, right) => Number(left.index ?? left.id) - Number(right.index ?? right.id))
            .map(chunk => chunk.data)
            .join('');
          return { ...record, rawPayload: serialized ? JSON.parse(serialized) : null };
        })).then(records => onData?.(records)).catch(error => onError?.(error));
      },
      error => onError?.(error),
    );
  }, error => onError?.(error));
  return () => {
    stopRecords();
    stopDay();
  };
};

export const listenArchiveVersions = ({ db, appId, userId, dayKey, onData, onError }) => {
  if (!db || !appId || !userId || !dayKey) return () => {};
  const dayPath = buildArchivePath(appId, userId, dayKey);
  return onSnapshot(
    query(collection(db, ...dayPath, 'versions'), orderBy('updatedAt', 'desc')),
    snapshot => onData?.(snapshot.docs.map(item => ({ id: item.id, ...item.data() }))),
    error => onError?.(error),
  );
};
