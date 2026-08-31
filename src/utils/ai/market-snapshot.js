// 量化交易数据快照：统一状态、来源、时间和预计算特征，供 LLM 只读判断
import { doc, setDoc } from 'firebase/firestore';
import { fetchJsonWithProxyFallback, fetchTextWithProxyFallback } from './proxy';
import {
  buildMarketQuoteQuery,
  fetchAdvancedMarketSnapshot,
  parseEastmoneyEpochSeconds,
  parseTencentQuoteTimestamp,
} from './market-data';
import { RESULT_PROVENANCE, formatResultProvenance } from './result-provenance';
import { createStructuredEvidence } from './evidence/tool-result';
import { MAIN_FUND_FLOW_URL, createMainFundFlowDataset } from './main-fund-flow';
import { readArchiveMarketHistory, ARCHIVE_HISTORY_METHOD_VERSION } from '../../services/dataArchive';
import { getPreviousTradingDayKeys, isTradingDayKey } from '../holidayCalendar';

const EASTMONEY_CPI_URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_CPI&columns=ALL&pageNumber=1&pageSize=1&sortColumns=REPORT_DATE&sortTypes=-1';
const EASTMONEY_PMI_URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_PMI&columns=ALL&pageNumber=1&pageSize=1&sortColumns=REPORT_DATE&sortTypes=-1';
const EASTMONEY_TURNOVER_KLINE_URL = 'https://push2delay.eastmoney.com/api/qt/stock/kline/get?fields1=f1&fields2=f51,f52,f53,f54,f55,f56,f57,f58&klt=101&fqt=0&beg=BEG_DATE&end=20500000';
const TURNOVER_INSTRUMENTS = Object.freeze([
  { key: 'sh', secid: '1.000001', code: '000001' },
  { key: 'sz', secid: '0.399001', code: '399001' },
]);
const MAIN_FUND_FLOW_ENDPOINT = MAIN_FUND_FLOW_URL;
export const SECTOR_FLOW_URL = 'https://push2delay.eastmoney.com/api/qt/clist/get?pn=1&pz=100&po=1&np=1&ut=b2884a393a59ad64002292a3e90d46a5&fltt=2&invt=2&fid=f62&fs=m%3A90%2Bt%3A2&stat=1&fields=f12%2Cf14%2Cf2%2Cf3%2Cf62%2Cf184%2Cf204%2Cf205%2Cf206%2Cf124';
const PBC_DATA_INDEX_URL = 'https://www.pbc.gov.cn/diaochatongjisi/116219/116225/index.html';
const PBC_LPR_INDEX_URL = 'https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125440/3876551/index.html';

const STATUS_VALUES = new Set(['READY', 'MISSING', 'STALE', 'DEGRADED', 'DEGRADED_CONTEXT_ONLY', 'DISABLED']);

// 独立数据域并行预算；成交额依赖行情交易日，因此在行情完成后单独读取。
const DEFAULT_QUANTITATIVE_TIMEOUTS = Object.freeze({
  marketMs: 30_000,
  turnoverMs: 20_000,
  mainFundFlowMs: 10_000,
  macroMs: 15_000,
  sectorFlowMs: 20_000,
});

const createAbortError = reason => {
  if (reason?.name === 'AbortError') return reason;
  const error = new Error('请求已取消');
  error.name = 'AbortError';
  if (reason !== undefined) error.cause = reason;
  return error;
};

const throwIfAborted = signal => {
  if (signal?.aborted) throw createAbortError(signal.reason);
};

const createQuantitativeDomainTimeoutError = (domain, timeoutMs) => {
  const error = new Error(`量化数据域 ${domain} 超时（${timeoutMs}ms）`);
  error.name = 'QuantitativeDomainTimeoutError';
  error.code = 'QUANTITATIVE_DOMAIN_TIMEOUT';
  error.domain = domain;
  error.timeoutMs = timeoutMs;
  return error;
};

const normalizeQuantitativeDomainKey = domain => String(domain)
  .replace(/[A-Z]/g, character => `_${character}`)
  .toUpperCase();

const getQuantitativeDomainTimeout = (domain, quantitativeTimeouts = {}) => {
  const key = `${domain}Ms`;
  const configured = quantitativeTimeouts?.[key];
  return Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_QUANTITATIVE_TIMEOUTS[key];
};

const runBoundedQuantitativeDomain = async (domain, operation, { signal, timeoutMs } = {}) => {
  throwIfAborted(signal);
  const effectiveTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : getQuantitativeDomainTimeout(domain);
  const domainController = new AbortController();
  const timeoutError = createQuantitativeDomainTimeoutError(domain, effectiveTimeoutMs);
  let callerAbortHandler;
  let domainAbortHandler;
  let timer;
  let timedOut = false;

  if (signal) {
    callerAbortHandler = () => domainController.abort(signal.reason);
    signal.addEventListener('abort', callerAbortHandler, { once: true });
    if (signal.aborted) callerAbortHandler();
  }

  const operationPromise = Promise.resolve().then(() => {
    throwIfAborted(domainController.signal);
    return operation(domainController.signal);
  });
  const domainAbortPromise = new Promise((_, reject) => {
    domainAbortHandler = () => reject(timedOut
      ? timeoutError
      : createAbortError(signal?.reason || domainController.signal.reason));
    domainController.signal.addEventListener('abort', domainAbortHandler, { once: true });
  });
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      domainController.abort(timeoutError);
      reject(timeoutError);
    }, effectiveTimeoutMs);
  });

  try {
    const result = await Promise.race([operationPromise, timeoutPromise, domainAbortPromise]);
    throwIfAborted(signal);
    return result;
  } catch (error) {
    if (signal?.aborted || error?.code === 'AI_REQUEST_CANCELLED') {
      throw createAbortError(signal?.reason || error);
    }
    if (timedOut) throw timeoutError;
    if (error?.name === 'AbortError') throw createAbortError(error);
    throw error;
  } finally {
    clearTimeout(timer);
    if (callerAbortHandler) signal.removeEventListener('abort', callerAbortHandler);
    domainController.signal.removeEventListener('abort', domainAbortHandler);
  }
};

const runRecoverableQuantitativeDomain = async (
  domain,
  operation,
  { signal, timeoutMs, fallback } = {},
) => {
  try {
    return { value: await runBoundedQuantitativeDomain(domain, operation, { signal, timeoutMs }) };
  } catch (error) {
    if (signal?.aborted || error?.code === 'AI_REQUEST_CANCELLED') {
      throw createAbortError(signal?.reason || error);
    }
    const suffix = error?.code === 'QUANTITATIVE_DOMAIN_TIMEOUT' ? 'TIMEOUT' : 'ERROR';
    const reason = `QUANTITATIVE_${normalizeQuantitativeDomainKey(domain)}_${suffix}`;
    return { value: fallback?.(reason, error) ?? null, reason };
  }
};

const withAbort = (promise, signal) => {
  if (!signal) return promise;
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(createAbortError(signal.reason));
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      value => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      error => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
};

export const createDatasetStatus = (status, fields = {}) => ({
  status: STATUS_VALUES.has(status) ? status : 'MISSING',
  source: fields.source || null,
  sourceUrl: fields.sourceUrl || null,
  sourceUrls: fields.sourceUrls || [],
  asOf: fields.asOf || null,
  fetchedAt: fields.fetchedAt || null,
  tradingDate: fields.tradingDate || null,
  observedAt: fields.observedAt || fields.asOf || null,
  fetchStartedAt: fields.fetchStartedAt || fields.fetchedAt || null,
  requestCompletedAt: fields.requestCompletedAt || null,
  publishedAt: fields.publishedAt || null,
  effectiveAvailableAt: fields.effectiveAvailableAt || null,
  staleAfter: fields.staleAfter || null,
  expiresAt: fields.expiresAt || null,
  ...(fields.valueState ? { valueState: fields.valueState } : {}),
  reason: fields.reason || null,
  provenance: fields.provenance || RESULT_PROVENANCE.PROGRAM_PRECOMPUTED,
  values: fields.values || {},
});

const finiteNumber = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const shanghaiDate = (value) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
}).format(new Date(value));

const round = (value, digits = 4) => {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export const ARCHIVE_VR_METHOD_VERSION = 'archive-v2-strict-vr.v1';
export const EXTERNAL_TURNOVER_METHOD_VERSION = 'external-eastmoney-daily-kline.v1';

const ISO_DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T/;
const SAFE_ERROR_META_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;

const toSafeErrorMeta = error => ({
  code: typeof error?.code === 'string' && SAFE_ERROR_META_PATTERN.test(error.code)
    ? error.code
    : 'UNKNOWN_ERROR',
  name: typeof error?.name === 'string' && SAFE_ERROR_META_PATTERN.test(error.name)
    ? error.name
    : 'Error',
});

const firstDefined = (...values) => values.find(value => value !== undefined && value !== null && value !== '');

const archiveRecordInputRef = record => `archive:${record.dayKey}:${record.recordId || record.id}`;

const archiveRecordValue = record => {
  const data = record?.data ?? record?.values ?? record;
  return finiteNumber(firstDefined(
    data?.todayTurnoverYi,
    data?.turnoverYi,
    data?.amountYi,
    data?.value,
  ));
};

const archiveRecordSource = record => ({
  dayKey: record?.dayKey || null,
  inputRef: archiveRecordInputRef(record),
  observedAt: record?.observedAt || record?.asOf || null,
  fetchedAt: record?.fetchedAt || record?.provenance?.fetchedAt || null,
  publishedAt: record?.publishedAt || record?.provenance?.publishedAt || null,
  effectiveAvailableAt: record?.effectiveAvailableAt || record?.provenance?.effectiveAvailableAt || null,
});

const validateArchiveTurnoverRecord = (record, { asOf, userId } = {}) => {
  const reasons = [];
  const lifecycleStatus = String(firstDefined(record?.lifecycleStatus, record?.publicationStatus, '')).toUpperCase();
  const publicationStatus = String(firstDefined(record?.publicationStatus, record?.lifecycleStatus, '')).toUpperCase();
  const legacyStatus = String(firstDefined(
    record?.certificationStatus,
    record?.evidenceStatus,
    record?.legacyStatus,
    record?.provenance?.certificationStatus,
  ) || '').toUpperCase();
  const schemaVersion = String(firstDefined(record?.schemaVersion, record?.provenance?.schemaVersion, '') || '').toLowerCase();
  const capturePhase = String(record?.capturePhase || '').toUpperCase();
  const completeness = String(record?.completeness || '').toUpperCase();
  const asOfMs = asOf ? new Date(asOf).getTime() : null;
  const publishedAtMs = record?.publishedAt ? new Date(record.publishedAt).getTime() : Number.NaN;
  const effectiveAvailableAtMs = record?.effectiveAvailableAt ? new Date(record.effectiveAvailableAt).getTime() : Number.NaN;

  if (!record || !ISO_DAY_KEY_PATTERN.test(String(record.dayKey || '')) || !record.recordId) reasons.push('INVALID_RECORD_IDENTITY');
  if (userId && record?.ownerId && String(record.ownerId) !== String(userId)) reasons.push('OWNER_MISMATCH');
  if (legacyStatus.startsWith('LEGACY')) reasons.push(legacyStatus);
  if (schemaVersion !== 'data_archive.v2') reasons.push('LEGACY_UNKNOWN');
  if (['DEGRADED', 'OFFICIAL_DEGRADED'].includes(lifecycleStatus) || ['DEGRADED', 'OFFICIAL_DEGRADED'].includes(publicationStatus)) reasons.push('OFFICIAL_DEGRADED');
  if (['VOIDED', 'SUPERSEDED'].includes(lifecycleStatus) || ['VOIDED', 'SUPERSEDED'].includes(publicationStatus)) reasons.push(lifecycleStatus || publicationStatus);
  if (publicationStatus !== 'OFFICIAL_READY') reasons.push('RECORD_NOT_OFFICIAL_READY');
  if (capturePhase !== 'POST_CLOSE') reasons.push('CAPTURE_PHASE_NOT_POST_CLOSE');
  if (completeness !== 'COMPLETE') reasons.push('COMPLETENESS_NOT_COMPLETE');
  if (!ISO_TIMESTAMP_PATTERN.test(String(record?.publishedAt || '')) || !Number.isFinite(publishedAtMs)) reasons.push('MISSING_PUBLISHED_AT');
  if (!ISO_TIMESTAMP_PATTERN.test(String(record?.effectiveAvailableAt || '')) || !Number.isFinite(effectiveAvailableAtMs)) reasons.push('MISSING_EFFECTIVE_AVAILABLE_AT');
  if (Number.isFinite(asOfMs) && Number.isFinite(publishedAtMs) && publishedAtMs > asOfMs) reasons.push('PUBLISHED_AFTER_AS_OF');
  if (Number.isFinite(asOfMs) && Number.isFinite(effectiveAvailableAtMs) && effectiveAvailableAtMs > asOfMs) reasons.push('EFFECTIVE_AFTER_AS_OF');
  const value = archiveRecordValue(record);
  if (value === null || value < 0) reasons.push('INVALID_TURNOVER_VALUE');
  return { value, reasons: Array.from(new Set(reasons)) };
};

const createArchiveTurnoverMissingResult = ({
  reasonCode,
  reason,
  todayDayKey = null,
  asOf = null,
  historyResult = null,
} = {}) => ({
  status: 'MISSING',
  todayTurnoverYi: null,
  prior5TurnoverYi: [],
  prior20TurnoverYi: [],
  average5TurnoverYi: null,
  fiveDayAverageTurnoverYi: null,
  average20TurnoverYi: null,
  average20Status: 'WARMING',
  average20AvailableCount: 0,
  turnoverSeries: [],
  vr: null,
  volumeRatio: null,
  todayDayKey,
  asOf,
  methodVersion: ARCHIVE_VR_METHOD_VERSION,
  readerMethodVersion: historyResult?.methodVersion || ARCHIVE_HISTORY_METHOD_VERSION,
  todayInputRef: null,
  prior5InputRefs: [],
  inputRefs: [],
  historyContractStatus: 'ARCHIVE_V2_HISTORY_INCOMPLETE',
  reasonCode,
  reason: reason || reasonCode,
});

/**
 * Strict VR seam: only the already owner-scoped/as-of-filtered Archive V2
 * reader result is accepted. This pure boundary rechecks the lifecycle fields
 * so a caller cannot accidentally feed degraded, legacy, or future records.
 */
export const buildTurnoverFeaturesFromArchiveHistory = ({
  todayDayKey,
  historyResult,
  asOf = historyResult?.asOf || null,
  userId = null,
  tradingDayResolver = isTradingDayKey,
} = {}) => {
  if (!historyResult || !Array.isArray(historyResult.eligibleRecords)) {
    return createTurnoverFeaturesWithHistoryContract(null);
  }
  if (!ISO_DAY_KEY_PATTERN.test(String(todayDayKey || ''))) {
    return createArchiveTurnoverMissingResult({ reasonCode: 'TODAY_TRADING_DAY_UNAVAILABLE', reason: '目标交易日不可用，无法读取 Archive V2 成交额。', asOf, historyResult });
  }
  if (!ISO_TIMESTAMP_PATTERN.test(String(asOf || '')) || Number.isNaN(new Date(asOf).getTime())) {
    return createArchiveTurnoverMissingResult({ reasonCode: 'INVALID_ARCHIVE_AS_OF', reason: 'Archive V2 查询时点无效，拒绝计算 VR。', todayDayKey, historyResult });
  }
  if (tradingDayResolver(todayDayKey) !== true) {
    return createArchiveTurnoverMissingResult({ reasonCode: 'TODAY_NOT_TRADING_DAY', reason: '目标日期不是项目交易日，拒绝把自然日当作成交日。', todayDayKey, asOf, historyResult });
  }
  if (!String(historyResult.methodVersion || '').startsWith('archive-v2-history-reader.')) {
    return createArchiveTurnoverMissingResult({ reasonCode: 'HISTORY_READER_CONTRACT_UNVERIFIED', reason: '历史输入不是统一 Archive V2 reader 合同，拒绝计算 VR。', todayDayKey, asOf, historyResult });
  }

  const normalizedByDay = new Map();
  const records = historyResult.eligibleRecords;
  records.forEach((record) => {
    const normalized = {
      record,
      ...validateArchiveTurnoverRecord(record, { asOf, userId }),
      source: archiveRecordSource(record),
    };
    if (!normalizedByDay.has(record?.dayKey)) normalizedByDay.set(record?.dayKey, []);
    normalizedByDay.get(record?.dayKey).push(normalized);
  });

  const targetRecords = normalizedByDay.get(todayDayKey) || [];
  if (targetRecords.length === 0) {
    return createArchiveTurnoverMissingResult({ reasonCode: 'TODAY_RECORD_UNAVAILABLE_AT_ASOF', reason: '目标交易日没有在查询时点可用的完整正式成交额记录。', todayDayKey, asOf, historyResult });
  }
  if (targetRecords.length !== 1 || targetRecords[0].reasons.length > 0) {
    const reasonCode = targetRecords.length !== 1 ? 'TODAY_RECORD_DUPLICATE' : (targetRecords[0].reasons.includes('PUBLISHED_AFTER_AS_OF') || targetRecords[0].reasons.includes('EFFECTIVE_AFTER_AS_OF') ? 'RECORD_NOT_AVAILABLE_AT_ASOF' : 'TODAY_RECORD_INVALID');
    return createArchiveTurnoverMissingResult({ reasonCode, reason: `目标交易日正式成交额记录不满足严格合同：${targetRecords[0].reasons.join(',') || reasonCode}。`, todayDayKey, asOf, historyResult });
  }

  const priorDayKeys = getPreviousTradingDayKeys(todayDayKey, 20, tradingDayResolver);
  if (priorDayKeys.length < 5) {
    return createArchiveTurnoverMissingResult({
      reasonCode: 'PRIOR_TRADING_DAY_SCAN_INCOMPLETE',
      reason: '无法在有界扫描内确定至少 5 个项目交易日，拒绝猜测 VR。',
      todayDayKey,
      asOf,
      historyResult,
    });
  }
  const expectedPrior = priorDayKeys.map(dayKey => ({ dayKey, records: normalizedByDay.get(dayKey) || [] }));
  const prior5Expected = expectedPrior.slice(0, 5);
  const firstInvalidPrior = prior5Expected.find(({ records: candidates }) => candidates.length !== 1 || candidates[0].reasons.length > 0);
  if (firstInvalidPrior) {
    const candidates = firstInvalidPrior.records;
    const invalidReasons = candidates[0]?.reasons || [];
    const reasonCode = candidates.length === 0
      ? 'PRIOR_TRADING_DAY_UNAVAILABLE'
      : (invalidReasons.includes('PUBLISHED_AFTER_AS_OF') || invalidReasons.includes('EFFECTIVE_AFTER_AS_OF')
        ? 'RECORD_NOT_AVAILABLE_AT_ASOF'
        : 'PRIOR_TRADING_DAY_INVALID');
    return createArchiveTurnoverMissingResult({
      reasonCode,
      reason: `前序交易日 ${firstInvalidPrior.dayKey} 的成交额记录不满足严格合同：${invalidReasons.join(',') || reasonCode}。`,
      todayDayKey,
      asOf,
      historyResult,
    });
  }

  const readerStatus = String(historyResult.status || '').toUpperCase();
  if (['MISSING', 'ERROR'].includes(readerStatus)) {
    return createArchiveTurnoverMissingResult({ reasonCode: 'ARCHIVE_READER_DEGRADED', reason: 'Archive V2 reader 没有返回可证明的正式历史输入。', todayDayKey, asOf, historyResult });
  }

  const today = targetRecords[0];
  const prior20 = [];
  for (const item of expectedPrior) {
    if (item.records.length !== 1 || item.records[0].reasons.length > 0) break;
    prior20.push(item.records[0]);
  }
  const prior5 = prior20.slice(0, 5);
  const average5 = prior5.reduce((sum, item) => sum + item.value, 0) / prior5.length;
  if (!(average5 > 0)) {
    return createArchiveTurnoverMissingResult({ reasonCode: 'ZERO_PRIOR5_AVERAGE', reason: '前 5 个完整交易日成交额均值为零，禁止计算 VR。', todayDayKey, asOf, historyResult });
  }

  const average20 = prior20.length === 20 ? prior20.reduce((sum, item) => sum + item.value, 0) / 20 : null;
  const todayInputRef = today.source.inputRef;
  const prior5InputRefs = prior5.map(item => item.source.inputRef);
  const inputRefs = [...new Set([
    todayInputRef,
    ...prior20.map(item => item.source.inputRef),
  ].filter(Boolean))];
  return {
    status: 'READY',
    todayTurnoverYi: round(today.value, 2),
    prior5TurnoverYi: prior5.map(item => round(item.value, 2)),
    prior20TurnoverYi: prior20.map(item => round(item.value, 2)),
    average5TurnoverYi: round(average5, 2),
    fiveDayAverageTurnoverYi: round(average5, 2),
    average20TurnoverYi: average20 === null ? null : round(average20, 2),
    average20Status: average20 === null ? 'WARMING' : 'READY',
    average20AvailableCount: prior20.length,
    turnoverSeries: [
      ...prior20.slice().reverse().map(item => ({ date: item.source.dayKey, value: round(item.value, 2) })),
      { date: today.source.dayKey, value: round(today.value, 2) },
    ],
    vr: round(today.value / average5, 4),
    volumeRatio: round(today.value / average5, 4),
    todayDayKey,
    asOf,
    methodVersion: ARCHIVE_VR_METHOD_VERSION,
    readerMethodVersion: historyResult.methodVersion,
    readerStatus,
    todayInputRef,
    prior5InputRefs,
    inputRefs,
    todaySource: today.source,
    prior5Sources: prior5.map(item => item.source),
    history20Sources: prior20.map(item => item.source),
    historyContractStatus: 'ARCHIVE_V2_OFFICIAL_READY',
    reason: readerStatus === 'DEGRADED'
      ? `Archive V2 reader 存在被排除的历史证据；当前 VR 与 20 日统计仅基于连续合格输入。${average20 === null ? `近 20 个有效交易日仅有 ${prior20.length}/20 条，20 日均值 warming。` : ''}`
      : (average20 === null ? `近 20 个有效交易日仅有 ${prior20.length}/20 条，20 日均值 warming。` : null),
  };
};

export const calculateTurnoverFeaturesFromArchiveHistory = buildTurnoverFeaturesFromArchiveHistory;

export const calculateBreadthFeatures = (
  upCount,
  downCount,
  totalCount = null,
  limitUpCount = null,
  limitDownCount = null,
) => {
  const up = finiteNumber(upCount);
  const down = finiteNumber(downCount);
  const explicitTotal = finiteNumber(totalCount);
  const limitUp = finiteNumber(limitUpCount);
  const limitDown = finiteNumber(limitDownCount);
  const limitCountsStatus = limitUp != null && limitDown != null
    ? 'READY'
    : (limitUp != null || limitDown != null ? 'DEGRADED' : 'MISSING');
  const total = explicitTotal != null ? explicitTotal : (up != null && down != null ? up + down : null);
  if (up == null || down == null || total == null || total <= 0) {
    return {
      upCount: up,
      downCount: down,
      totalCount: total,
      upRatio: null,
      downRatio: null,
      breadthRatio: null,
      breadthStatus: null,
      limitUpCount: limitUp,
      limitDownCount: limitDown,
      limitCountsStatus,
    };
  }
  const breadthRatio = (up - down) / total;
  return {
    upCount: up,
    downCount: down,
    totalCount: total,
    upRatio: round(up / total, 4),
    downRatio: round(down / total, 4),
    breadthRatio: round(breadthRatio, 4),
    breadthStatus: breadthRatio > 0.2 ? '上涨占优' : breadthRatio < -0.2 ? '下跌占优' : '多空平衡',
    limitUpCount: limitUp,
    limitDownCount: limitDown,
    limitCountsStatus,
  };
};

export const calculateTurnoverFeatures = (todayTurnoverYi, priorTurnoverYi = []) => {
  const today = finiteNumber(todayTurnoverYi);
  const prior = priorTurnoverYi.map(finiteNumber).filter(value => value != null).slice(0, 20);
  const prior5 = prior.slice(0, 5);
  const average5 = prior5.length === 5 ? prior5.reduce((sum, value) => sum + value, 0) / prior5.length : null;
  const average20 = prior.length === 20 ? prior.reduce((sum, value) => sum + value, 0) / prior.length : null;
  const turnoverSeries = [
    ...prior.slice().reverse().map((value, index) => ({ date: `前${prior.length - index}日`, value: round(value, 2) })),
    ...(today == null ? [] : [{ date: '当日', value: round(today, 2) }]),
  ];

  if (today == null) {
    return {
      status: 'MISSING',
      todayTurnoverYi: null,
      prior5TurnoverYi: prior5,
      prior20TurnoverYi: prior,
      average5TurnoverYi: null,
      fiveDayAverageTurnoverYi: null,
      average20TurnoverYi: null,
      turnoverSeries,
      vr: null,
      volumeRatio: null,
      reason: '今日全市场成交额不可用，无法预计算 VR。',
    };
  }

  if (prior5.length < 5) {
    return {
      status: 'MISSING',
      todayTurnoverYi: round(today, 2),
      prior5TurnoverYi: prior5.map(value => round(value, 2)),
      prior20TurnoverYi: prior.map(value => round(value, 2)),
      average5TurnoverYi: null,
      fiveDayAverageTurnoverYi: null,
      average20TurnoverYi: average20 != null && average20 > 0 ? round(average20, 2) : null,
      turnoverSeries,
      vr: null,
      volumeRatio: null,
      reason: `前5个完整交易日成交额仅有 ${prior5.length}/5 条，禁止猜测 VR。`,
    };
  }

  const average = average5;
  return {
    status: average > 0 ? (average20 != null ? 'READY' : 'DEGRADED') : 'MISSING',
    todayTurnoverYi: round(today, 2),
    prior5TurnoverYi: prior5.map(value => round(value, 2)),
    prior20TurnoverYi: prior.map(value => round(value, 2)),
    average5TurnoverYi: average > 0 ? round(average, 2) : null,
    fiveDayAverageTurnoverYi: average > 0 ? round(average, 2) : null,
    average20TurnoverYi: average20 != null && average20 > 0 ? round(average20, 2) : null,
    turnoverSeries,
    vr: average > 0 ? round(today / average, 4) : null,
    volumeRatio: average > 0 ? round(today / average, 4) : null,
    reason: average > 0
      ? (average20 != null ? null : `近20日完整成交额仅有 ${prior.length}/20 条，近20日均额暂不可用。`)
      : '前5日成交额均值为零，禁止计算 VR。',
  };
};

export const createTurnoverFeaturesWithHistoryContract = todayTurnoverYi => ({
  ...calculateTurnoverFeatures(todayTurnoverYi, []),
  status: 'MISSING',
  vr: null,
  volumeRatio: null,
  average5TurnoverYi: null,
  fiveDayAverageTurnoverYi: null,
  average20TurnoverYi: null,
  historyContractStatus: 'MISSING_HISTORY_CONTRACT',
  reason: 'MISSING_HISTORY_CONTRACT：旧快照没有 capturePhase/completeness/status 生命周期字段，禁止计算或引用 VR。',
});

export const deriveQuantitativeSnapshotStatus = datasets => {
  const statuses = Object.values(datasets || {}).map(dataset => dataset?.status || 'MISSING');
  if (statuses.length === 0 || statuses.every(status => status === 'MISSING')) return 'MISSING';
  if (statuses.every(status => status === 'DISABLED')) return 'DISABLED';
  if (statuses.some(status => ['MISSING', 'STALE', 'DEGRADED', 'DEGRADED_CONTEXT_ONLY', 'DISABLED'].includes(status))) return 'DEGRADED';
  return 'READY';
};

export const createMacroIndicatorRecord = ({
  value,
  unit,
  frequency = 'MONTHLY',
  source,
  sourceField = null,
  sourceUrl = null,
  observationPeriod = null,
  sourceDate = null,
  publishedAt = null,
  publicationTimeGranularity = null,
  fetchedAt,
  reason = null,
}) => {
  const hasValue = value != null;
  const hasPublicationTime = Boolean(publishedAt);
  const status = !hasValue ? 'MISSING' : (hasPublicationTime ? 'READY' : 'DEGRADED');
  return {
    status,
    reason: !hasValue
      ? (reason || 'SOURCE_FIELD_MISSING')
      : (hasPublicationTime ? null : 'MISSING_SOURCE_PUBLICATION_TIME'),
    value,
    unit,
    frequency,
    source,
    sourceField,
    sourceUrl,
    observationPeriod,
    sourceDate: sourceDate || null,
    publishedAt: hasPublicationTime ? publishedAt : null,
    publicationTimeGranularity: hasPublicationTime ? (publicationTimeGranularity || 'TIMESTAMP') : null,
    observedAt: null,
    fetchedAt: fetchedAt || null,
    effectiveAvailableAt: fetchedAt,
    staleAfter: null,
    qualityFlags: !hasValue
      ? ['SOURCE_FIELD_MISSING', 'MISSING_OBSERVED_AT']
      : (hasPublicationTime
        ? (publicationTimeGranularity === 'DATE' ? ['SOURCE_PUBLICATION_DATE_ONLY'] : [])
        : ['MISSING_SOURCE_PUBLICATION_TIME', 'MISSING_OBSERVED_AT']),
  };
};

const stripHtml = (html) => String(html || '')
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;|&#160;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&quot;/gi, '"')
  .replace(/&#39;|&apos;/gi, "'")
  .replace(/\s+/g, ' ')
  .trim();

const findLatestPbcArticle = (html, baseUrl, titlePredicate) => {
  const links = [];
  const pattern = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = pattern.exec(html || '')) !== null) {
    const title = stripHtml(match[2]);
    if (/20\d{2}年/.test(title) && titlePredicate(title)) {
      const trailing = String(html || '').slice(pattern.lastIndex, pattern.lastIndex + 240);
      const sourceDate = trailing.match(/^(?:\s*<\/font>)?\s*<span[^>]*>\s*(\d{4}-\d{2}-\d{2})\s*<\/span>/i)?.[1] || null;
      links.push({ title, sourceDate, url: new URL(match[1], baseUrl).href });
    }
  }
  return links[0] || null;
};

const asYi = (value) => {
  const number = finiteNumber(value);
  return number == null ? null : round(number / 1e8, 4);
};

export const createUnverifiedNorthboundDataset = (payload, source, fetchedAt) => {
  const data = payload?.data || payload;
  const fields = ['f136', 'f137', 'f138', 'f139', 'f140'];
  if (!data || fields.some(field => finiteNumber(data[field]) == null)) {
    throw new Error('北向接口缺少 f136-f140 完整字段');
  }

  return {
    ...createDatasetStatus('MISSING', {
    source: `Eastmoney push2delay (${source})`,
    sourceUrl: MAIN_FUND_FLOW_ENDPOINT,
      fetchedAt,
      values: {},
      reason: 'NORTHBOUND_SEMANTIC_MISMATCH',
    }),
    fieldContractStatus: 'NORTHBOUND_SEMANTIC_MISMATCH',
    qualityFlags: ['NORTHBOUND_SEMANTIC_MISMATCH'],
  };
};

const isValidIsoDate = value => {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.getUTCFullYear() === Number(match[1])
    && date.getUTCMonth() === Number(match[2]) - 1
    && date.getUTCDate() === Number(match[3]);
};

const dateAtShanghaiClose = date => isValidIsoDate(date)
  ? new Date(`${date}T15:00:00+08:00`).toISOString()
  : null;

export const parseEastmoneyTurnoverKline = row => {
  const cells = Array.isArray(row) ? row : String(row || '').split(',');
  if (cells.length < 7 || !isValidIsoDate(cells[0])) return null;
  const amount = finiteNumber(cells[6]);
  if (amount == null || amount < 0) return null;
  return {
    date: cells[0],
    amountYi: round(amount / 1e8, 4),
  };
};

export const mergeEastmoneyTurnoverKlines = seriesByInstrument => {
  const maps = Object.values(seriesByInstrument || {}).map(rows => new Map(
    (Array.isArray(rows) ? rows : [])
      .map(parseEastmoneyTurnoverKline)
      .filter(Boolean)
      .map(row => [row.date, row]),
  ));
  if (maps.length < TURNOVER_INSTRUMENTS.length || maps.some(map => map.size === 0)) {
    return { status: 'MISSING', rows: [], reason: 'TURNOVER_HISTORY_SOURCE_FIELDS_MISSING' };
  }
  const [first, ...rest] = maps;
  const dates = [...first.keys()]
    .filter(date => rest.every(map => map.has(date)))
    .sort((a, b) => b.localeCompare(a));
  const rows = dates.map(date => ({
    date,
    observedAt: dateAtShanghaiClose(date),
    turnoverYi: round(maps.reduce((sum, map) => sum + map.get(date).amountYi, 0), 4),
  }));
  return {
    status: rows.length >= 21 ? 'READY' : (rows.length > 0 ? 'DEGRADED' : 'MISSING'),
    rows,
    reason: rows.length >= 21 ? null : (rows.length > 0 ? 'TURNOVER_HISTORY_INCOMPLETE' : 'TURNOVER_HISTORY_DATE_ALIGNMENT_MISSING'),
  };
};

export const buildTurnoverFeaturesFromExternalHistory = (rows, currentDate) => {
  const validRows = (Array.isArray(rows) ? rows : [])
    .filter(row => isValidIsoDate(row?.date) && finiteNumber(row?.turnoverYi) != null && row.turnoverYi >= 0)
    .sort((a, b) => b.date.localeCompare(a.date));
  const current = validRows.find(row => row.date === currentDate);
  const prior = validRows.filter(row => row.date < currentDate).slice(0, 20);
  if (!current) {
    return {
      status: 'MISSING',
      todayTurnoverYi: null,
      prior5TurnoverYi: [],
      prior20TurnoverYi: prior.map(row => row.turnoverYi),
      average5TurnoverYi: null,
      fiveDayAverageTurnoverYi: null,
      average20TurnoverYi: null,
      turnoverSeries: [],
      vr: null,
      volumeRatio: null,
      currentDate,
      methodVersion: EXTERNAL_TURNOVER_METHOD_VERSION,
      historyContractStatus: 'EXTERNAL_EASTMONEY_DAILY_KLINE',
      reason: 'CURRENT_TURNOVER_HISTORY_NOT_ALIGNED',
    };
  }
  return {
    ...calculateTurnoverFeatures(current.turnoverYi, prior.map(row => row.turnoverYi)),
    currentDate,
    methodVersion: EXTERNAL_TURNOVER_METHOD_VERSION,
    observedAt: current.observedAt || dateAtShanghaiClose(current.date),
    historyContractStatus: 'EXTERNAL_EASTMONEY_DAILY_KLINE',
  };
};

export const fetchEastmoneyTurnoverHistory = async (settings = {}, { signal, fetchedAt, tradingDate } = {}) => {
  const anchor = new Date(`${tradingDate || shanghaiDate(fetchedAt || new Date().toISOString())}T00:00:00+08:00`);
  anchor.setDate(anchor.getDate() - 90);
  const begDate = anchor.toISOString().slice(0, 10);
  const sourceUrls = TURNOVER_INSTRUMENTS.map(item => EASTMONEY_TURNOVER_KLINE_URL.replace('BEG_DATE', begDate) + `&secid=${item.secid}`);
  try {
    const responses = await Promise.all(TURNOVER_INSTRUMENTS.map(async item => {
      const url = EASTMONEY_TURNOVER_KLINE_URL.replace('BEG_DATE', begDate) + `&secid=${item.secid}`;
      const result = await fetchJsonWithProxyFallback(settings, url, { signal });
      return { key: item.key, rows: result.data?.data?.klines || [], source: result.source };
    }));
    const merged = mergeEastmoneyTurnoverKlines(Object.fromEntries(responses.map(item => [item.key, item.rows])));
    const observedAt = merged.rows[0]?.observedAt || null;
    return createDatasetStatus(merged.status, {
      source: `Eastmoney historical daily turnover (${responses.map(item => item.source).join(',')})`,
      provenance: 'EXTERNAL_API_RESPONSE',
      sourceUrl: sourceUrls[0],
      sourceUrls,
      asOf: merged.rows[0]?.date || null,
      tradingDate: merged.rows[0]?.date || null,
      observedAt,
      fetchedAt,
      effectiveAvailableAt: fetchedAt,
      staleAfter: observedAt ? new Date(new Date(observedAt).getTime() + 36 * 60 * 60 * 1000).toISOString() : null,
      reason: merged.reason,
      values: { rows: merged.rows, instruments: TURNOVER_INSTRUMENTS.map(item => item.code), historyContractStatus: 'EXTERNAL_EASTMONEY_DAILY_KLINE' },
    });
  } catch (error) {
    if (signal?.aborted) throw createAbortError(signal.reason);
    // Keep source failures local; this legacy envelope may also be rendered into
    // quantitative context, so never serialize an upstream exception message.
    console.warn('[Eastmoney turnover history] internal source error', toSafeErrorMeta(error));
    return createDatasetStatus('MISSING', {
      source: 'Eastmoney historical daily turnover + proxy rotation',
      provenance: 'EXTERNAL_API_RESPONSE',
      sourceUrls,
      fetchedAt,
      effectiveAvailableAt: fetchedAt,
      reason: 'TURNOVER_HISTORY_SOURCE_ERROR',
      values: { rows: [], historyContractStatus: 'EXTERNAL_EASTMONEY_DAILY_KLINE' },
    });
  }
};

const createExternalTurnoverMissingResult = ({
  todayDayKey,
  asOf,
  fetchedAt,
  externalResult = null,
  reasonCode = 'TURNOVER_HISTORY_EXTERNAL_UNAVAILABLE',
  reason = reasonCode,
} = {}) => ({
  ...createArchiveTurnoverMissingResult({ reasonCode, reason, todayDayKey, asOf }),
  methodVersion: EXTERNAL_TURNOVER_METHOD_VERSION,
  readerMethodVersion: null,
  historyContractStatus: 'EXTERNAL_EASTMONEY_DAILY_KLINE_UNAVAILABLE',
  source: externalResult?.source || 'Eastmoney historical daily turnover + proxy rotation',
  sourceUrl: externalResult?.sourceUrl || null,
  sourceUrls: Array.isArray(externalResult?.sourceUrls) ? externalResult.sourceUrls : [],
  fetchedAt: externalResult?.fetchedAt || fetchedAt || null,
  effectiveAvailableAt: externalResult?.effectiveAvailableAt || externalResult?.fetchedAt || fetchedAt || null,
  provenance: 'EXTERNAL_API_RESPONSE',
});

const fetchExternalTurnoverFallback = async ({
  externalHistoryFetcher,
  externalSettings,
  todayDayKey,
  asOf,
  fetchedAt,
  signal,
} = {}) => {
  if (typeof externalHistoryFetcher !== 'function') return null;
  try {
    const externalResult = await externalHistoryFetcher(externalSettings, {
      signal,
      fetchedAt,
      tradingDate: todayDayKey,
    });
    throwIfAborted(signal);
    const externalFeatures = buildTurnoverFeaturesFromExternalHistory(
      externalResult?.values?.rows || externalResult?.rows || [],
      todayDayKey,
    );
    if (externalFeatures.status === 'MISSING') {
      return createExternalTurnoverMissingResult({
        todayDayKey,
        asOf,
        fetchedAt,
        externalResult,
        reasonCode: 'TURNOVER_HISTORY_EXTERNAL_INCOMPLETE',
        reason: externalFeatures.reason || '东方财富成交额历史不足，无法计算 VR。',
      });
    }
    const sourceUrls = Array.isArray(externalResult?.sourceUrls)
      ? externalResult.sourceUrls
      : (externalResult?.sourceUrl ? [externalResult.sourceUrl] : []);
    const effectiveAvailableAt = externalResult?.effectiveAvailableAt
      || externalResult?.fetchedAt
      || fetchedAt
      || null;
    const observedAt = externalFeatures.observedAt || null;
    return {
      ...externalFeatures,
      asOf: observedAt || asOf || null,
      source: externalResult?.source || 'Eastmoney historical daily turnover',
      sourceUrl: externalResult?.sourceUrl || sourceUrls[0] || null,
      sourceUrls,
      fetchedAt: externalResult?.fetchedAt || fetchedAt || null,
      effectiveAvailableAt,
      provenance: 'EXTERNAL_API_RESPONSE',
      inputRefs: sourceUrls,
      externalSourceStatus: externalResult?.status || null,
      todaySource: {
        dayKey: todayDayKey,
        inputRef: sourceUrls[0] || `external:${todayDayKey}`,
        observedAt,
        fetchedAt: externalResult?.fetchedAt || fetchedAt || null,
        publishedAt: externalResult?.publishedAt || null,
        effectiveAvailableAt,
      },
    };
  } catch (error) {
    if (signal?.aborted) throw createAbortError(signal.reason);
    console.warn('[Turnover external fallback] internal source error', toSafeErrorMeta(error));
    return createExternalTurnoverMissingResult({
      todayDayKey,
      asOf,
      fetchedAt,
      reasonCode: 'TURNOVER_HISTORY_EXTERNAL_SOURCE_ERROR',
    });
  }
};

export const readArchiveTurnoverFeatures = async ({
  firestoreContext,
  todayDayKey,
  asOf,
  todayTurnoverYi,
  signal,
  archiveHistoryReader = readArchiveMarketHistory,
  externalHistoryFetcher = null,
  externalSettings = {},
  fetchedAt = null,
} = {}) => {
  const externalFallback = () => fetchExternalTurnoverFallback({
    externalHistoryFetcher,
    externalSettings,
    todayDayKey,
    asOf,
    fetchedAt,
    signal,
  });
  if (!todayDayKey) {
    // Without a trading-day key the external series cannot be aligned safely.
    return createTurnoverFeaturesWithHistoryContract(todayTurnoverYi);
  }
  const hasArchiveContext = firestoreContext?.userId
    && firestoreContext?.appId
    && (firestoreContext.db || firestoreContext.archiveStore || archiveHistoryReader !== readArchiveMarketHistory);
  if (!hasArchiveContext) {
    return (await externalFallback()) || createTurnoverFeaturesWithHistoryContract(todayTurnoverYi);
  }
  const priorDayKeys = getPreviousTradingDayKeys(todayDayKey, 20, isTradingDayKey);
  const startDay = priorDayKeys.at(-1) || todayDayKey;
  try {
    throwIfAborted(signal);
    const historyResult = await archiveHistoryReader({
      db: firestoreContext.db,
      store: firestoreContext.archiveStore,
      appId: firestoreContext.appId,
      userId: firestoreContext.userId,
      domain: 'TURNOVER',
      startDay,
      endDay: todayDayKey,
      asOf,
      limit: 60,
    });
    throwIfAborted(signal);
    const archiveFeatures = buildTurnoverFeaturesFromArchiveHistory({
      todayDayKey,
      historyResult,
      asOf,
      userId: firestoreContext.userId,
    });
    if (archiveFeatures.status === 'READY') return archiveFeatures;
    return (await externalFallback()) || archiveFeatures;
  } catch (error) {
    if (signal?.aborted) throw createAbortError(signal.reason);
    // Keep the raw exception in the local diagnostic channel only. The returned
    // result is serialized into the quantitative snapshot and provider prompt.
    console.warn('[Archive V2 turnover reader] internal error', toSafeErrorMeta(error));
    const archiveFailure = createArchiveTurnoverMissingResult({
      reasonCode: 'ARCHIVE_READER_ERROR',
      reason: 'Archive V2 成交额 reader 失败，已按安全策略隐藏内部错误细节。',
      todayDayKey,
      asOf,
      historyResult: { methodVersion: ARCHIVE_HISTORY_METHOD_VERSION },
    });
    return (await externalFallback()) || archiveFailure;
  }
};

const toIsoOrNull = value => {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
};

export const deriveDatasetStaleAfter = ({
  observedAt = null,
  asOf = null,
  fetchedAt = null,
  staleAfter = null,
  ttlMs = null,
} = {}) => {
  const explicit = toIsoOrNull(staleAfter);
  if (explicit) return explicit;
  if (!Number.isFinite(ttlMs) || ttlMs < 0) return null;
  const anchor = toIsoOrNull(observedAt || asOf || fetchedAt);
  return anchor
    ? new Date(new Date(anchor).getTime() + ttlMs).toISOString()
    : null;
};

export const finalizeDatasetFreshness = (dataset, {
  ttlMs = null,
  now = new Date().toISOString(),
} = {}) => {
  const observedAt = dataset?.observedAt || dataset?.asOf || null;
  const staleAfter = deriveDatasetStaleAfter({
    observedAt,
    fetchedAt: dataset?.fetchedAt,
    staleAfter: dataset?.staleAfter,
    ttlMs,
  });
  const nowIso = toIsoOrNull(now);
  const isStale = dataset?.status === 'READY'
    && staleAfter
    && nowIso
    && nowIso >= staleAfter;
  const missingObservation = dataset?.status === 'READY' && !observedAt;
  const status = isStale ? 'STALE' : (missingObservation ? 'DEGRADED' : dataset?.status);
  const reason = isStale
    ? 'DATASET_STALE_BY_SOURCE_OBSERVATION_TIME'
    : (missingObservation
      ? [dataset?.reason, 'MISSING_OBSERVED_AT'].filter(Boolean).join(' | ')
      : dataset?.reason);
  return {
    ...dataset,
    status,
    observedAt,
    staleAfter,
    reason,
  };
};

export const parseMacroPublication = item => {
  const fields = [
    'PUBLISH_DATE', 'PUBLISH_TIME', 'PUBLICATION_TIME', 'PUBLISHED_AT',
    'PUBLICATION_DATE', 'PUB_DATE', 'PUB_TIME',
    'publish_date', 'publishDate', 'publish_time', 'publication_time', 'publicationTime',
    'published_at', 'publishedAt', 'publication_date', 'publicationDate',
  ];
  let dateOnlyPublication = null;
  for (const field of fields) {
    const raw = String(item?.[field] ?? '').trim();
    if (!raw) continue;
    const timestamp = parseTencentQuoteTimestamp(raw)?.observedAt;
    if (timestamp) return { publishedAt: timestamp, publicationTimeGranularity: 'TIMESTAMP' };
    const localDateTime = raw.match(/^(\d{4})[-/](\d{2})[-/](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (localDateTime) {
      const [, year, month, day, hour, minute, second = '00'] = localDateTime;
      const normalized = `${year}${month}${day}${hour}${minute}${second}`;
      const localTimestamp = parseTencentQuoteTimestamp(normalized)?.observedAt;
      if (localTimestamp) return { publishedAt: localTimestamp, publicationTimeGranularity: 'TIMESTAMP' };
    }
    const dateOnly = raw.match(/^(\d{4})[-/](\d{2})[-/](\d{2})$/);
    if (dateOnly) {
      const calendarCheck = new Date(Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])));
      if (
        calendarCheck.getUTCFullYear() !== Number(dateOnly[1])
        || calendarCheck.getUTCMonth() !== Number(dateOnly[2]) - 1
        || calendarCheck.getUTCDate() !== Number(dateOnly[3])
      ) continue;
      const normalized = `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`;
      const date = new Date(`${normalized}T15:00:00+08:00`);
      if (!Number.isNaN(date.getTime())) {
        dateOnlyPublication ||= { publishedAt: date.toISOString(), publicationTimeGranularity: 'DATE' };
      }
      continue;
    }
    const iso = new Date(raw);
    if (!Number.isNaN(iso.getTime()) && /T|Z|[+-]\d{2}:?\d{2}$/.test(raw)) {
      return { publishedAt: iso.toISOString(), publicationTimeGranularity: 'TIMESTAMP' };
    }
  }
  return dateOnlyPublication;
};

export const parseMacroPublicationTime = item => parseMacroPublication(item)?.publishedAt || null;

const parseMacroSourceDate = sourceDate => {
  const raw = String(sourceDate || '').trim();
  if (!raw) return { sourceDate: null, publishedAt: null, publicationTimeGranularity: null };

  const dateMatch = raw.match(/^(?:(\d{4})-(\d{2})-(\d{2})|(\d{4})年(\d{1,2})月(\d{1,2})日)$/);
  if (dateMatch) {
    const year = Number(dateMatch[1] || dateMatch[4]);
    const month = Number(dateMatch[2] || dateMatch[5]);
    const day = Number(dateMatch[3] || dateMatch[6]);
    const calendarCheck = new Date(Date.UTC(year, month - 1, day));
    if (
      calendarCheck.getUTCFullYear() === year
      && calendarCheck.getUTCMonth() === month - 1
      && calendarCheck.getUTCDate() === day
    ) {
      const normalized = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const publishedAt = new Date(`${normalized}T15:00:00+08:00`);
      if (!Number.isNaN(publishedAt.getTime())) {
        return {
          sourceDate: raw,
          publishedAt: publishedAt.toISOString(),
          publicationTimeGranularity: 'DATE',
        };
      }
    }
    return { sourceDate: raw, publishedAt: null, publicationTimeGranularity: null };
  }

  const publication = parseMacroPublication({ PUBLISH_DATE: raw });
  return {
    sourceDate: raw,
    publishedAt: publication?.publishedAt || null,
    publicationTimeGranularity: publication?.publicationTimeGranularity || null,
  };
};

const extractMacroSourceDate = title => String(title || '').match(/(?:20\d{2}-\d{2}-\d{2}|20\d{2}年\d{1,2}月\d{1,2}日)/)?.[0] || null;

const extractPbcPublicationTiming = html => {
  const explicitValues = [];
  const timeElement = String(html || '').match(/<[^>]+\bid=["']shijian["'][^>]*>\s*([^<]+?)\s*<\/[^>]+>/i)?.[1];
  if (timeElement) explicitValues.push(timeElement);
  const metaTags = String(html || '').match(/<meta\b[^>]*>/gi) || [];
  metaTags.forEach((tag) => {
    const name = tag.match(/\bname=["']([^"']+)["']/i)?.[1];
    if (!['createdate', 'publishtime', 'publicationtime', 'publishedat'].includes(String(name || '').toLowerCase())) return;
    const content = tag.match(/\bcontent=["']([^"']+)["']/i)?.[1];
    if (content) explicitValues.push(content);
  });
  for (const value of explicitValues) {
    const publication = parseMacroPublication({ PUBLISH_DATE: value });
    if (publication?.publicationTimeGranularity === 'TIMESTAMP') return publication;
  }
  return null;
};

const parseMacroReport = (payload, source, fieldCandidates, valueLabel) => {
  const item = payload?.result?.data?.[0];
  if (!item) throw new Error(`${valueLabel} 返回空记录`);
  const key = fieldCandidates.find(candidate => finiteNumber(item[candidate]) != null);
  if (!key) throw new Error(`${valueLabel} 缺少数值字段`);
  const publication = parseMacroPublication(item);
  return {
    value: finiteNumber(item[key]),
    label: valueLabel,
    reportDate: item.REPORT_DATE || item.DATE || item.STAT_DATE || null,
    publishedAt: publication?.publishedAt || null,
    publicationTimeGranularity: publication?.publicationTimeGranularity || null,
    field: key,
    source,
  };
};

export const parsePbcMacroReport = (html, source, title, sourceDate = null) => {
  const text = stripHtml(html);
  const number = '([0-9]+(?:\\.[0-9]+)?)';
  const percent = '[%％]';
  const values = {};
  const m2Match = text.match(new RegExp(`广义货币\\s*[（(]\\s*M2\\s*[）)]\\s*余额\\s*${number}\\s*万亿元\\s*[,，]?\\s*同比增长\\s*${number}${percent}`));
  const stockMatch = text.match(new RegExp(`社会融资规模存量(?:为|是)?\\s*${number}\\s*万亿元\\s*[,，]?\\s*同比增长\\s*${number}${percent}`));
  const incrementMatch = text.match(new RegExp(`社会融资规模增量(?:累计)?(?:为|是)\\s*${number}\\s*(万亿元|亿元)`));

  if (m2Match) {
    values.m2BalanceWanYi = Number(m2Match[1]);
    values.m2YoY = Number(m2Match[2]);
  }
  if (stockMatch) {
    values.socialFinancingStockWanYi = Number(stockMatch[1]);
    values.socialFinancingStockYoY = Number(stockMatch[2]);
  }
  if (incrementMatch) {
    values.socialFinancingIncrementWanYi = incrementMatch[2] === '亿元'
      ? Number(incrementMatch[1]) / 10000
      : Number(incrementMatch[1]);
  }

  const timing = parseMacroSourceDate(sourceDate || extractMacroSourceDate(title));
  const articlePublication = extractPbcPublicationTiming(html);
  return {
    source,
    reportTitle: title,
    reportDate: (title.match(/20\d{2}年[^ ]{0,12}/) || [])[0] || null,
    ...timing,
    ...(articlePublication || {}),
    values,
  };
};

const fetchPbcMacroReport = async (settings, signal) => {
  const index = await fetchTextWithProxyFallback(settings, PBC_DATA_INDEX_URL, { signal });
  const article = findLatestPbcArticle(index.text, PBC_DATA_INDEX_URL, title => title.includes('金融统计数据报告'));
  if (!article) throw new Error('央行数据解读页未找到最新金融统计数据报告');
  const report = await fetchTextWithProxyFallback(settings, article.url, { signal });
  return {
    ...parsePbcMacroReport(report.text, `PBC official report (${report.source})`, article.title, article.sourceDate),
    reportUrl: article.url,
  };
};

export const parseLprReport = (html, source, title, sourceDate = null) => {
  const text = stripHtml(html);
  const oneYear = text.match(/1年期LPR为\s*([0-9]+(?:\.[0-9]+)?)[%％]/);
  const fiveYear = text.match(/5年期以上LPR为\s*([0-9]+(?:\.[0-9]+)?)[%％]/);
  if (!oneYear || !fiveYear) throw new Error('央行LPR公告缺少1年期或5年期以上数值');
  const timing = parseMacroSourceDate(sourceDate || extractMacroSourceDate(title));
  const articlePublication = extractPbcPublicationTiming(html);
  return {
    source,
    reportTitle: title,
    reportDate: (title.match(/20\d{2}年[^ ]{0,12}/) || [])[0] || null,
    ...timing,
    ...(articlePublication || {}),
    values: { lpr1Y: Number(oneYear[1]), lpr5Y: Number(fiveYear[1]) },
  };
};

const fetchPbcLprReport = async (settings, signal) => {
  const index = await fetchTextWithProxyFallback(settings, PBC_LPR_INDEX_URL, { signal });
  const article = findLatestPbcArticle(index.text, PBC_LPR_INDEX_URL, title => title.includes('贷款市场报价利率'));
  if (!article) throw new Error('央行LPR页面未找到最新公告');
  const report = await fetchTextWithProxyFallback(settings, article.url, { signal });
  return {
    ...parseLprReport(report.text, `PBC official LPR (${report.source})`, article.title, article.sourceDate),
    reportUrl: article.url,
  };
};

export const fetchMacroSnapshot = async (settings, fetchedAt, signal) => {
  throwIfAborted(signal);
  const values = {};
  const indicators = {};
  const errors = [];
  const requests = [
    ['cpiYoY', EASTMONEY_CPI_URL, ['NATIONAL_SAME', 'CPI_GR', 'CPI_SAME'], 'CPI同比'],
    ['pmi', EASTMONEY_PMI_URL, ['PMI_GR', 'PMI', 'MAKE_INDEX', 'MANUFACTURING_PMI'], '制造业PMI'],
  ];

  const eastmoneyResults = await Promise.all(requests.map(async ([key, url, candidates, label]) => {
    try {
      const result = await fetchJsonWithProxyFallback(settings, url, { signal });
      const report = parseMacroReport(result.data, `Eastmoney ${result.source}`, candidates, label);
      return { key, report };
    } catch (error) {
      return { label, error };
    }
  }));
  throwIfAborted(signal);
  for (const item of eastmoneyResults) {
    if (item.error) {
      errors.push(`${item.label}: FETCH_FAILED`);
      continue;
    }
    values[item.key] = item.report.value;
    values[`${item.key}ReportDate`] = item.report.reportDate;
    values[`${item.key}Field`] = item.report.field;
    indicators[item.key] = createMacroIndicatorRecord({
      value: item.report.value,
      unit: item.key === 'cpiYoY' ? '%' : 'INDEX_POINT',
      source: item.report.source,
      sourceField: item.report.field,
      observationPeriod: item.report.reportDate,
      sourceDate: item.report.sourceDate,
      publishedAt: item.report.publishedAt,
      publicationTimeGranularity: item.report.publicationTimeGranularity,
      fetchedAt,
    });
  }

  const [pbcResult, lprResult] = await Promise.allSettled([
    fetchPbcMacroReport(settings, signal),
    fetchPbcLprReport(settings, signal),
  ]);
  throwIfAborted(signal);
  if (pbcResult.status === 'fulfilled') {
    const pbc = pbcResult.value;
    Object.assign(values, pbc.values);
    values.pbcReportTitle = pbc.reportTitle;
    values.pbcReportDate = pbc.reportDate;
    values.pbcReportUrl = pbc.reportUrl;
    const pbcUnits = {
      m2BalanceWanYi: 'TRILLION_CNY',
      m2YoY: '%',
      socialFinancingStockWanYi: 'TRILLION_CNY',
      socialFinancingStockYoY: '%',
      socialFinancingIncrementWanYi: 'TRILLION_CNY',
    };
    for (const [key, value] of Object.entries(pbc.values)) {
      indicators[key] = createMacroIndicatorRecord({
        value,
        unit: pbcUnits[key] || 'UNKNOWN',
        source: pbc.source,
        sourceUrl: pbc.reportUrl,
        observationPeriod: pbc.reportDate,
        sourceDate: pbc.sourceDate,
        publishedAt: pbc.publishedAt,
        publicationTimeGranularity: pbc.publicationTimeGranularity,
        fetchedAt,
      });
    }
  } else {
    errors.push('央行M2/社融: FETCH_FAILED');
  }
  if (lprResult.status === 'fulfilled') {
    const lpr = lprResult.value;
    Object.assign(values, lpr.values);
    values.lprReportTitle = lpr.reportTitle;
    values.lprReportDate = lpr.reportDate;
    values.lprReportUrl = lpr.reportUrl;
    for (const [key, value] of Object.entries(lpr.values)) {
      indicators[key] = createMacroIndicatorRecord({
        value,
        unit: '%',
        source: lpr.source,
        sourceUrl: lpr.reportUrl,
        observationPeriod: lpr.reportDate,
        sourceDate: lpr.sourceDate,
        publishedAt: lpr.publishedAt,
        publicationTimeGranularity: lpr.publicationTimeGranularity,
        fetchedAt,
      });
    }
  } else {
    errors.push('央行LPR: FETCH_FAILED');
  }

  const required = [
    'cpiYoY',
    'pmi',
    'm2YoY',
    'socialFinancingStockYoY',
    'socialFinancingIncrementWanYi',
    'lpr1Y',
    'lpr5Y',
  ];
  const missing = required.filter(key => values[key] == null);
  const missingMetadata = {
    cpiYoY: { unit: '%', source: 'Eastmoney RPT_ECONOMY_CPI', sourceUrl: EASTMONEY_CPI_URL },
    pmi: { unit: 'INDEX_POINT', source: 'Eastmoney RPT_ECONOMY_PMI', sourceUrl: EASTMONEY_PMI_URL },
    m2YoY: { unit: '%', source: 'PBC official report', sourceUrl: PBC_DATA_INDEX_URL },
    socialFinancingStockYoY: { unit: '%', source: 'PBC official report', sourceUrl: PBC_DATA_INDEX_URL },
    socialFinancingIncrementWanYi: { unit: 'TRILLION_CNY', source: 'PBC official report', sourceUrl: PBC_DATA_INDEX_URL },
    lpr1Y: { unit: '%', source: 'PBC official LPR', sourceUrl: PBC_LPR_INDEX_URL },
    lpr5Y: { unit: '%', source: 'PBC official LPR', sourceUrl: PBC_LPR_INDEX_URL },
  };
  for (const key of missing) {
    const metadata = missingMetadata[key];
    indicators[key] = createMacroIndicatorRecord({
      value: null,
      unit: metadata.unit,
      source: metadata.source,
      sourceUrl: metadata.sourceUrl,
      fetchedAt,
      reason: 'SOURCE_FIELD_MISSING_OR_FETCH_FAILED',
    });
  }
  if (Object.keys(indicators).length > 0) values.indicators = indicators;
  const reason = [
    ...errors,
    missing.length > 0 ? `官方报告仍缺少：${missing.join('、')}。搜索结果不能作为数值替代。` : null,
  ].join('；');

  const hasAvailableValue = required.some(key => values[key] != null);
  return createDatasetStatus(missing.length === 0 ? 'READY' : (hasAvailableValue ? 'DEGRADED' : 'MISSING'), {
    source: 'Eastmoney CPI/PMI + PBC official reports',
    sourceUrls: [EASTMONEY_CPI_URL, EASTMONEY_PMI_URL, PBC_DATA_INDEX_URL, PBC_LPR_INDEX_URL],
    fetchedAt,
    reason,
    values,
  });
};

export const persistQuantitativeSnapshot = async (snapshot, firestoreContext, signal) => {
  throwIfAborted(signal);
  if (!snapshot || !firestoreContext?.db || !firestoreContext.userId || !firestoreContext.appId) {
    return { persisted: false, reason: 'missing_firestore_context' };
  }

  const date = shanghaiDate(snapshot.asOf || snapshot.fetchedAt || new Date().toISOString());
  const path = ['artifacts', firestoreContext.appId, 'users', firestoreContext.userId, 'market_quant_snapshots', date];
  const persistedSnapshot = { ...snapshot };
  delete persistedSnapshot.text;
  delete persistedSnapshot.marketText;
  await withAbort(setDoc(doc(firestoreContext.db, ...path), {
    ...persistedSnapshot,
    date,
    persistedAt: new Date().toISOString(),
  }, { merge: true }), signal);
  throwIfAborted(signal);
  return { persisted: true, date };
};

export const formatQuantitativeSnapshot = (snapshot) => {
  const lines = [
    `${formatResultProvenance(RESULT_PROVENANCE.PROGRAM_PRECOMPUTED)}【预计算量化数据快照】schema=${snapshot.schemaVersion || 'quantitative_snapshot.v1'}`,
    `总状态=${snapshot.status || deriveQuantitativeSnapshotStatus(snapshot.datasets)}`,
    `交易日期=${snapshot.tradingDate || '未知'} | 观测时间=${snapshot.observedAt || snapshot.asOf || '未知'} | 抓取开始=${snapshot.fetchStartedAt || snapshot.fetchedAt || '未知'} | 请求完成=${snapshot.requestCompletedAt || '未知'}`,
    '规则：以下数值已经由程序预计算；LLM可在此基础上进行探索性计算，但不得伪造缺失数据或覆盖原始/预计算结果。',
  ];

  if (snapshot.marketText) {
    const marketStatus = snapshot.datasets?.market?.status
      || deriveQuantitativeSnapshotStatus(snapshot.datasets);
    lines.push(
      `【MARKET_TEXT_SUMMARY】datasetStatus=${marketStatus}`,
      '以下仅作可读摘要；必须以对应结构化证据的 READY 和时效字段为准，非 READY 摘要不得支持确定性建议。',
      String(snapshot.marketText),
    );
  }

  for (const [name, dataset] of Object.entries(snapshot.datasets || {})) {
    const status = dataset?.status || 'MISSING';
    const provenance = dataset?.provenance || RESULT_PROVENANCE.PROGRAM_PRECOMPUTED;
    const provenanceLabel = formatResultProvenance(provenance);
    const source = dataset?.source ? ` | source=${dataset.source}` : '';
    const sourcePath = dataset?.sourceUrl
      ? ` | sourcePath=${dataset.sourceUrl}`
      : dataset?.sourceUrls?.length > 0 ? ` | sourcePaths=${dataset.sourceUrls.join(',')}` : '';
    const times = [
      ['observedAt', dataset?.observedAt || dataset?.asOf || 'MISSING'],
      ['fetchedAt', dataset?.fetchedAt || 'MISSING'],
      ['staleAfter', dataset?.staleAfter || 'MISSING'],
      ['expiresAt', dataset?.expiresAt || 'NOT_APPLICABLE'],
    ].map(([key, value]) => ` | ${key}=${value}`).join('');
    lines.push(`${provenanceLabel}${name}: ${status}${source}${sourcePath}${times}`);
    const values = dataset?.values || {};
    for (const [key, value] of Object.entries(values)) {
      if (value !== null && value !== undefined && value !== '') {
        const rendered = value && typeof value === 'object' ? JSON.stringify(value) : String(value);
        lines.push(`  ${provenanceLabel}${key}=${rendered}`);
      }
    }
    if (dataset?.reason) lines.push(`  ${provenanceLabel}DATA_GAP=${dataset.reason}`);
    if (name === 'mainFundFlow' && status !== 'DISABLED') {
      lines.push('  LLM_CONTEXT=MAIN_FUND_FLOW_CONTEXT_ONLY | actionUsable=false | 不可由单一主力资金数据决定评分、许可或精确交易金额。');
    } else if (['MISSING', 'STALE', 'DEGRADED', 'DEGRADED_CONTEXT_ONLY', 'DISABLED'].includes(status)) {
      lines.push(`  LLM_ACTION=${status === 'DISABLED' ? '不要读取该数据域' : '明确声明缺失或降级，不得猜测或补齐'}`);
    }
  }

  if (Array.isArray(snapshot.evidence)) {
    lines.push(`【STRUCTURED_EVIDENCE_ENVELOPES】${JSON.stringify(snapshot.evidence)}`);
  }

  return lines.join('\n');
};

export const buildQuantitativeEvidenceEnvelopes = snapshot => Object.entries(snapshot?.datasets || {}).flatMap(([name, dataset]) => {
  const sourceUrl = dataset.sourceUrl || dataset.sourceUrls?.find(url => /^https?:\/\//i.test(url));
  const fetchedAt = toIsoOrNull(dataset.fetchedAt || snapshot.fetchStartedAt || snapshot.fetchedAt);
  const observedAt = toIsoOrNull(dataset.observedAt || dataset.asOf);
  const effectiveAvailableAt = toIsoOrNull(dataset.effectiveAvailableAt);
  const staleAfter = toIsoOrNull(dataset.staleAfter);
  const expiresAt = toIsoOrNull(dataset.expiresAt);
  const rawOrDerived = name === 'turnover' ? 'DERIVED' : 'RAW';
  const immutableArchiveTurnover = name === 'turnover'
    && dataset.values?.historyContractStatus === 'ARCHIVE_V2_OFFICIAL_READY';
  const derivedMethodVersion = name === 'turnover'
    ? (dataset.values?.methodVersion || 'quantitative-snapshot.v2')
    : 'quantitative-snapshot.v2';
  const derivedInputRefs = name === 'turnover'
    ? (dataset.values?.inputRefs?.length > 0 ? dataset.values.inputRefs : dataset.sourceUrls?.length > 0 ? dataset.sourceUrls : [dataset.source || name])
    : (dataset.sourceUrls?.length > 0 ? dataset.sourceUrls : [dataset.source || name]);
  const isMarketObservation = name === 'market' && Boolean(observedAt && effectiveAvailableAt && staleAfter);
  const freshnessNow = toIsoOrNull(snapshot.requestCompletedAt || snapshot.fetchedAt || snapshot.fetchStartedAt)
    || new Date().toISOString();
  const freshnessTtlMs = observedAt && staleAfter
    ? new Date(staleAfter).getTime() - new Date(observedAt).getTime()
    : null;
  const deriveChildStaleAfter = (child, childObservedAt, fallbackTtlMs = freshnessTtlMs) => {
    const explicit = toIsoOrNull(child?.staleAfter);
    if (explicit) return explicit;
    if (childObservedAt && Number.isFinite(fallbackTtlMs) && fallbackTtlMs >= 0) {
      return new Date(new Date(childObservedAt).getTime() + fallbackTtlMs).toISOString();
    }
    return null;
  };
  const evidenceType = isMarketObservation ? 'MARKET_OBSERVATION' : 'NUMERIC';
  const unitByDataset = {
    market: 'declared_per_field', turnover: 'declared_per_field',
    mainFundFlow: 'EASTMONEY_RAW_UNVERIFIED',
    macro: 'declared_per_indicator', sectorFlow: 'CNY_YI_AND_PERCENT',
  };
  const grainByDataset = {
    market: 'multi_asset_quote_snapshot', turnover: 'market_daily_turnover',
    mainFundFlow: 'main_fund_flow_raw_amounts_and_direction',
    macro: 'monthly_macro_indicator', sectorFlow: 'intraday_sector_flow',
  };
  const missingObservedAt = !observedAt && dataset.status === 'READY';
  const missingFreshness = dataset.status === 'READY'
    && (!observedAt || !effectiveAvailableAt || (!staleAfter && !immutableArchiveTurnover));
  const missingFreshnessReason = missingObservedAt
    ? 'MISSING_OBSERVED_AT'
    : (name === 'market' ? 'MISSING_MARKET_FRESHNESS' : 'MISSING_DATASET_FRESHNESS');
  const baseEnvelope = {
    status: missingFreshness
      ? 'DEGRADED'
      : (dataset.status === 'DEGRADED_CONTEXT_ONLY' ? 'DEGRADED' : (dataset.status || 'MISSING')),
    source: dataset.source || `quantitative_snapshot:${name}`,
    ...(sourceUrl ? { sourceKind: 'EXTERNAL', sourceUrl } : {}),
    provenance: dataset.provenance || RESULT_PROVENANCE.PROGRAM_PRECOMPUTED,
    fetchedAt, observedAt, effectiveAvailableAt, staleAfter, expiresAt,
    rawOrDerived, reason: missingFreshness ? missingFreshnessReason : (dataset.reason || null),
    data: { dataset: name, values: dataset.values || {} }, evidenceType,
    unit: unitByDataset[name] || 'declared_per_field', grain: grainByDataset[name] || 'dataset_snapshot',
    ...((dataset.valueState || dataset.values?.valueState)
      ? { valueState: dataset.valueState || dataset.values.valueState }
      : {}),
    ...(name === 'mainFundFlow' ? {
      rawAmountUnit: dataset.rawAmountUnit || dataset.values?.rawAmountUnit || 'CNY',
      derivedAmountUnit: dataset.derivedAmountUnit || dataset.values?.derivedAmountUnit || 'CNY_YI',
    } : {}),
    ...(rawOrDerived === 'DERIVED' ? {
      methodVersion: derivedMethodVersion,
      inputRefs: derivedInputRefs,
    } : {}),
    qualityFlags: [
      ...(dataset.qualityFlags || []),
      ...(missingObservedAt ? ['MISSING_OBSERVED_AT'] : []),
      ...(missingFreshness && !missingObservedAt ? [missingFreshnessReason] : []),
    ],
  };
  if (name !== 'market') return [createStructuredEvidence(baseEnvelope)];

  const marketValues = dataset.values || {};
  const parentTerminalStatus = ['DISABLED', 'STALE'].includes(dataset.status)
    ? dataset.status
    : (missingFreshness ? 'DEGRADED' : null);
  const sourceUrls = dataset.sourceUrls?.length > 0
    ? dataset.sourceUrls
    : [sourceUrl || dataset.source || name];
  const sourceUrlFor = pattern => dataset.sourceUrls?.find(url => pattern.test(url)) || sourceUrl;
  const childStatus = (child, options = {}) => {
    const declared = STATUS_VALUES.has(child?.status) ? child.status : 'MISSING';
    if (['DISABLED', 'STALE'].includes(parentTerminalStatus)) return parentTerminalStatus;
    if (parentTerminalStatus === 'DEGRADED' && declared === 'READY') return 'DEGRADED';
    if (declared !== 'READY') return declared;
    if (options.hasPayload === false) return 'MISSING';
    if (options.requireObservedAt && !options.observedAt) return 'DEGRADED';
    if (options.requireFreshness && !options.hasFreshness) return 'DEGRADED';
    if (options.isExpired) return 'STALE';
    if (options.hasRequiredFields === false) return 'DEGRADED';
    return 'READY';
  };
  const childReason = (child, status, fallback) => {
    if (parentTerminalStatus) {
      const childFreshnessReason = ['MISSING_OBSERVED_AT', 'MISSING_MARKET_FRESHNESS'].includes(fallback)
        ? fallback
        : null;
      return child?.reason || childFreshnessReason || dataset.reason
        || (missingFreshness ? missingFreshnessReason : null) || fallback || null;
    }
    if (child?.reason) return child.reason;
    return status === 'READY' ? null : fallback;
  };
  const childQualityFlags = (child, flags = []) => [
    ...(dataset.qualityFlags || []),
    ...(missingFreshness ? [missingFreshnessReason] : []),
    ...(child?.qualityFlags || []),
    ...flags,
  ];
  const envelopes = [];

  for (const asset of Array.isArray(marketValues.assets) ? marketValues.assets : []) {
    const code = asset.marketCode || asset.code || null;
    const assetObservedAt = toIsoOrNull(asset.observedAt);
    const assetEffectiveAvailableAt = toIsoOrNull(asset.effectiveAvailableAt || effectiveAvailableAt);
    const assetStaleAfter = deriveChildStaleAfter(asset, assetObservedAt);
    const assetHasFreshness = Boolean(assetObservedAt && assetEffectiveAvailableAt && assetStaleAfter);
    const assetExpired = Boolean(assetHasFreshness && freshnessNow >= assetStaleAfter);
    const hasRequiredFields = [asset.cur, asset.prevClose, asset.open, asset.high, asset.low, asset.pct]
      .every(value => finiteNumber(value) != null);
    const status = childStatus(asset, {
      observedAt: assetObservedAt,
      requireObservedAt: true,
      hasFreshness: assetHasFreshness,
      requireFreshness: true,
      isExpired: assetExpired,
      hasRequiredFields,
    });
    const flags = [
      ...(!assetObservedAt && asset.status === 'READY' ? ['MISSING_OBSERVED_AT'] : []),
      ...(assetObservedAt && !assetHasFreshness && asset.status === 'READY' ? ['MISSING_MARKET_FRESHNESS'] : []),
      ...(assetExpired && asset.status === 'READY' ? ['MARKET_OBSERVATION_STALE'] : []),
      ...(!hasRequiredFields && asset.status === 'READY' ? ['INVALID_ASSET_FIELDS'] : []),
    ];
    envelopes.push(createStructuredEvidence({
      ...baseEnvelope,
      status,
      sourceUrl: sourceUrlFor(/qt\.gtimg\.cn/i),
      observedAt: assetObservedAt,
      effectiveAvailableAt: assetEffectiveAvailableAt,
      staleAfter: assetStaleAfter,
      reason: childReason(asset, status, !assetObservedAt
        ? 'MISSING_OBSERVED_AT'
        : (!assetHasFreshness ? 'MISSING_MARKET_FRESHNESS' : (assetExpired ? 'MARKET_OBSERVATION_STALE' : 'INVALID_ASSET_FIELDS'))),
      data: { dataset: 'marketQuote', values: { ...asset, code } },
      rawOrDerived: 'RAW',
      evidenceType: assetHasFreshness ? 'MARKET_OBSERVATION' : 'NUMERIC',
      unit: 'declared_per_field',
      grain: 'market_asset_quote',
      qualityFlags: childQualityFlags(asset, flags),
    }));
  }

  for (const item of Array.isArray(marketValues.intraday) ? marketValues.intraday : []) {
    const hasPayload = Array.isArray(item.points) && item.points.length > 0;
    const itemObservedAt = toIsoOrNull(item.observedAt);
    const itemEffectiveAvailableAt = toIsoOrNull(item.effectiveAvailableAt || effectiveAvailableAt);
    const itemStaleAfter = deriveChildStaleAfter(item, itemObservedAt);
    const itemHasFreshness = Boolean(itemObservedAt && itemEffectiveAvailableAt && itemStaleAfter);
    const itemExpired = Boolean(itemHasFreshness && freshnessNow >= itemStaleAfter);
    const status = childStatus(item, {
      hasPayload, observedAt: itemObservedAt, requireObservedAt: true,
      hasFreshness: itemHasFreshness, requireFreshness: true,
      isExpired: itemExpired,
    });
    envelopes.push(createStructuredEvidence({
      ...baseEnvelope,
      status,
      ...(item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
      observedAt: itemObservedAt,
      effectiveAvailableAt: itemEffectiveAvailableAt,
      staleAfter: itemStaleAfter,
      reason: childReason(item, status, !itemObservedAt ? 'MISSING_OBSERVED_AT' : '分时数据缺少有效采样点'),
      data: { dataset: 'marketIntraday', values: item },
      rawOrDerived: 'RAW', evidenceType: itemHasFreshness ? 'MARKET_OBSERVATION' : 'NUMERIC',
      unit: 'declared_per_field', grain: 'market_asset_intraday_path',
      qualityFlags: childQualityFlags(item, [
        ...(!hasPayload && item.status === 'READY' ? ['EMPTY_INTRADAY_POINTS'] : []),
        ...(!itemObservedAt && item.status === 'READY' ? ['MISSING_OBSERVED_AT'] : []),
        ...(itemObservedAt && !itemHasFreshness && item.status === 'READY' ? ['MISSING_MARKET_FRESHNESS'] : []),
        ...(itemExpired && item.status === 'READY' ? ['MARKET_OBSERVATION_STALE'] : []),
      ]),
    }));
  }

  for (const period of ['day', 'week', 'month']) {
    const rows = Array.isArray(marketValues.klines?.[period]) ? marketValues.klines[period] : [];
    for (const item of rows) {
      const hasPayload = Array.isArray(item.rows) && item.rows.length > 0;
      const itemObservedAt = toIsoOrNull(item.observedAt);
      const itemEffectiveAvailableAt = toIsoOrNull(item.effectiveAvailableAt || effectiveAvailableAt);
      const itemTtlMs = period === 'day'
        ? 36 * 60 * 60 * 1000
        : (period === 'week' ? 8 * 24 * 60 * 60 * 1000 : 32 * 24 * 60 * 60 * 1000);
      const itemStaleAfter = deriveChildStaleAfter(item, itemObservedAt, itemTtlMs);
      const itemHasFreshness = Boolean(itemObservedAt && itemEffectiveAvailableAt && itemStaleAfter);
      const itemExpired = Boolean(itemHasFreshness && freshnessNow >= itemStaleAfter);
      const status = childStatus(item, {
        hasPayload, observedAt: itemObservedAt, requireObservedAt: true,
        hasFreshness: itemHasFreshness, requireFreshness: true,
        isExpired: itemExpired,
      });
      envelopes.push(createStructuredEvidence({
        ...baseEnvelope,
        status,
        ...(item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
        observedAt: itemObservedAt,
        effectiveAvailableAt: itemEffectiveAvailableAt,
        staleAfter: itemStaleAfter,
        reason: childReason(item, status, !itemObservedAt ? 'MISSING_OBSERVED_AT' : `${period} K线数据缺少有效行`),
        data: { dataset: `marketKline.${period}`, values: item },
        rawOrDerived: 'RAW', evidenceType: itemHasFreshness ? 'MARKET_OBSERVATION' : 'NUMERIC',
        unit: 'declared_per_field', grain: `market_asset_kline_${period}`,
        qualityFlags: childQualityFlags(item, [
          ...(!hasPayload && item.status === 'READY' ? ['EMPTY_KLINE_ROWS'] : []),
          ...(!itemObservedAt && item.status === 'READY' ? ['MISSING_OBSERVED_AT'] : []),
          ...(itemObservedAt && !itemHasFreshness && item.status === 'READY' ? ['MISSING_MARKET_FRESHNESS'] : []),
          ...(itemExpired && item.status === 'READY' ? ['MARKET_OBSERVATION_STALE'] : []),
        ]),
      }));
    }
  }

  const breadthValues = {
    upCount: marketValues.upCount,
    downCount: marketValues.downCount,
    totalCount: marketValues.totalCount,
    upRatio: marketValues.upRatio,
    downRatio: marketValues.downRatio,
    breadthRatio: marketValues.breadthRatio,
    breadthStatus: marketValues.breadthStatus,
    breadthObservedAt: marketValues.breadthObservedAt,
  };
  const hasAnyBreadth = Object.values(breadthValues).some(value => value !== null && value !== undefined && value !== '');
  if (hasAnyBreadth) {
    const hasCompleteBreadth = [
      breadthValues.upCount,
      breadthValues.downCount,
      breadthValues.totalCount,
      breadthValues.upRatio,
      breadthValues.downRatio,
      breadthValues.breadthRatio,
    ].every(value => finiteNumber(value) != null) && Boolean(breadthValues.breadthStatus);
    const breadthObservedAt = toIsoOrNull(marketValues.breadthObservedAt);
    const breadthEffectiveAvailableAt = effectiveAvailableAt;
    const breadthStaleAfter = deriveChildStaleAfter(null, breadthObservedAt);
    const breadthHasFreshness = Boolean(
      breadthObservedAt && breadthEffectiveAvailableAt && breadthStaleAfter,
    );
    const breadthExpired = Boolean(breadthHasFreshness && freshnessNow >= breadthStaleAfter);
    const declaredStatus = hasCompleteBreadth ? 'READY' : 'DEGRADED';
    const status = parentTerminalStatus || childStatus({ status: declaredStatus }, {
      observedAt: breadthObservedAt,
      requireObservedAt: true,
      hasFreshness: breadthHasFreshness,
      requireFreshness: true,
      isExpired: breadthExpired,
    });
    const reason = parentTerminalStatus
      ? dataset.reason
      : (!hasCompleteBreadth
        ? 'INCOMPLETE_MARKET_BREADTH_FIELDS'
        : (!breadthObservedAt
          ? 'MISSING_OBSERVED_AT'
          : (!breadthHasFreshness
            ? 'MISSING_MARKET_FRESHNESS'
            : (breadthExpired ? 'MARKET_OBSERVATION_STALE' : null))));
    const qualityFlags = [
      ...(!hasCompleteBreadth ? ['INCOMPLETE_MARKET_BREADTH_FIELDS'] : []),
      ...(!breadthObservedAt ? ['MISSING_OBSERVED_AT'] : []),
      ...(breadthObservedAt && !breadthHasFreshness ? ['MISSING_MARKET_FRESHNESS'] : []),
      ...(breadthExpired ? ['MARKET_OBSERVATION_STALE'] : []),
    ];
    envelopes.push(createStructuredEvidence({
      ...baseEnvelope,
      status,
      sourceUrl: sourceUrlFor(/push2\.eastmoney\.com.*ulist/i),
      observedAt: breadthObservedAt,
      effectiveAvailableAt: breadthEffectiveAvailableAt,
      staleAfter: breadthStaleAfter,
      reason,
      data: { dataset: 'marketBreadth', values: breadthValues },
      rawOrDerived: 'DERIVED', evidenceType: breadthHasFreshness ? 'MARKET_OBSERVATION' : 'NUMERIC',
      unit: 'COUNT_AND_RATIO', grain: 'market_breadth_snapshot',
      methodVersion: 'market-breadth-features.v1', inputRefs: sourceUrls,
      qualityFlags: childQualityFlags(null, qualityFlags),
    }));
  }

  const hasLimitCounts = ['limitUpCount', 'limitDownCount', 'limitCountsStatus']
    .some(key => Object.prototype.hasOwnProperty.call(marketValues, key));
  if (hasLimitCounts) {
    const limitUpCount = finiteNumber(marketValues.limitUpCount);
    const limitDownCount = finiteNumber(marketValues.limitDownCount);
    const declaredStatus = STATUS_VALUES.has(marketValues.limitCountsStatus)
      ? marketValues.limitCountsStatus
      : (limitUpCount != null && limitDownCount != null ? 'READY' : 'MISSING');
    const status = parentTerminalStatus || (declaredStatus === 'READY' ? 'DEGRADED' : declaredStatus);
    envelopes.push(createStructuredEvidence({
      ...baseEnvelope,
      status,
      sourceUrl: sourceUrlFor(/getStockCountChanges/i),
      observedAt: null,
      reason: parentTerminalStatus
        ? dataset.reason
        : (status === 'READY' ? null : (marketValues.limitCountsReason || (declaredStatus === 'READY' ? 'MISSING_OBSERVED_AT' : '涨跌停家数不完整'))),
      data: { dataset: 'marketLimitCounts', values: { limitUpCount, limitDownCount } },
      rawOrDerived: 'RAW', evidenceType: 'NUMERIC',
      unit: 'COUNT', grain: 'market_limit_counts',
      qualityFlags: childQualityFlags(null, status === 'READY' ? [] : [declaredStatus === 'READY' ? 'MISSING_OBSERVED_AT' : 'INCOMPLETE_LIMIT_COUNTS']),
    }));
  }

  if (envelopes.length > 0) return envelopes;
  return [createStructuredEvidence({
    ...baseEnvelope,
    data: { dataset: 'marketAvailability', values: {} },
    evidenceType: 'TEXT', unit: null, grain: null,
  })];
});

export const createDisabledQuantitativeSnapshot = (reason = '本轮未开启大盘雷达') => {
  const now = new Date().toISOString();
  const datasets = Object.fromEntries(
    ['market', 'turnover', 'mainFundFlow', 'macro', 'sectorFlow'].map(name => [name, createDatasetStatus('DISABLED', {
      source: 'user-controlled radar switch',
      fetchedAt: now,
      reason,
    })]),
  );
  const snapshot = {
    schemaVersion: 'quantitative_snapshot.v2',
    status: 'DISABLED',
    tradingDate: shanghaiDate(now),
    observedAt: now,
    fetchStartedAt: now,
    requestCompletedAt: now,
    asOf: now,
    fetchedAt: now,
    datasets,
  };
  snapshot.evidence = buildQuantitativeEvidenceEnvelopes(snapshot);
  return { ...snapshot, text: formatQuantitativeSnapshot(snapshot) };
};

export const createMissingQuantitativeSnapshot = (reason = '大盘雷达量化快照阶段超时') => {
  const now = new Date().toISOString();
  const datasets = Object.fromEntries(
    ['market', 'turnover', 'mainFundFlow', 'macro', 'sectorFlow'].map(name => [name, createDatasetStatus('MISSING', {
      source: 'radar preparation boundary',
      fetchedAt: now,
      reason,
    })]),
  );
  const snapshot = {
    schemaVersion: 'quantitative_snapshot.v2',
    status: 'MISSING',
    tradingDate: null,
    observedAt: null,
    fetchStartedAt: now,
    requestCompletedAt: now,
    asOf: null,
    fetchedAt: now,
    datasets,
  };
  snapshot.evidence = buildQuantitativeEvidenceEnvelopes(snapshot);
  return { ...snapshot, text: formatQuantitativeSnapshot(snapshot) };
};

export const fetchSectorFlowSnapshot = async (settings, fetchedAt, signal) => {
  try {
    throwIfAborted(signal);
    const result = await fetchJsonWithProxyFallback(settings, SECTOR_FLOW_URL, { signal });
    const response = result.data || {};
    if (response.rc !== undefined && Number(response.rc) !== 0) {
      const error = new Error('SECTOR_FLOW_SOURCE_RESPONSE_ERROR');
      error.code = 'SECTOR_FLOW_SOURCE_RESPONSE_ERROR';
      throw error;
    }
    const rawRows = response.data?.diff;
    const rows = Array.isArray(rawRows)
      ? rawRows
      : (rawRows && typeof rawRows === 'object' ? Object.values(rawRows) : []);
    if (rows.length === 0) {
      return createDatasetStatus('MISSING', {
        source: `Eastmoney sector flow (${result.source})`,
        sourceUrl: SECTOR_FLOW_URL,
        fetchedAt,
        reason: 'SECTOR_FLOW_EMPTY_ROWS',
      });
    }
    const observedAts = rows.map(row => parseEastmoneyEpochSeconds(row.f124));
    const observedAt = observedAts.length > 0
      && observedAts.every(timestamp => timestamp && timestamp === observedAts[0])
      ? observedAts[0]
      : null;
    const parsed = rows.map(row => ({
      code: row.f12 || null,
      name: row.f14 || null,
      changePct: finiteNumber(row.f3),
      mainNetInflowYi: asYi(row.f62),
      mainNetInflowPct: finiteNumber(row.f184),
      leaderName: row.f204 || null,
      leaderCode: row.f205 || null,
    })).filter(row => row.name && row.mainNetInflowYi != null);
    if (parsed.length === 0) {
      return createDatasetStatus('MISSING', {
        source: `Eastmoney sector flow (${result.source})`,
        sourceUrl: SECTOR_FLOW_URL,
        fetchedAt,
        reason: 'SECTOR_FLOW_INVALID_ROWS',
      });
    }

    const descending = [...parsed].sort((a, b) => b.mainNetInflowYi - a.mainNetInflowYi);
    const ascending = [...parsed].sort((a, b) => a.mainNetInflowYi - b.mainNetInflowYi);
    const status = observedAt ? 'READY' : 'DEGRADED';
    return createDatasetStatus(status, {
      source: `Eastmoney push2 sector flow (${result.source})`,
      sourceUrl: SECTOR_FLOW_URL,
      fetchedAt,
      observedAt,
      effectiveAvailableAt: fetchedAt,
      reason: observedAt ? null : 'MISSING_OBSERVED_AT',
      values: {
        indicator: '今日',
        sectorType: '行业资金流',
        totalSectors: result.data?.data?.total || parsed.length,
        topInflow: descending.slice(0, 10),
        topOutflow: ascending.slice(0, 10),
        observedAtField: 'f124',
      },
    });
  } catch (error) {
    if (signal?.aborted) throw createAbortError(signal.reason);
    return createDatasetStatus('MISSING', {
      source: 'Eastmoney sector flow + proxy fallback',
      sourceUrl: SECTOR_FLOW_URL,
      fetchedAt,
      reason: error?.code || 'SECTOR_FLOW_SOURCE_FETCH_ERROR',
    });
  }
};

export const fetchQuantitativeSnapshot = async (settings = {}, options = {}) => {
  const { signal } = options;
  throwIfAborted(signal);
  const fetchStartedAt = new Date().toISOString();
  const fetchedAt = fetchStartedAt;
  const marketEnabled = options.marketEnabled !== false;
  const quantitativeTimeouts = options.quantitativeTimeouts || {};
  const marketQuoteUrl = `https://qt.gtimg.cn/q=${buildMarketQuoteQuery()}`;
  const emptyMarket = createDatasetStatus(marketEnabled ? 'MISSING' : 'DISABLED', {
    source: 'Tencent/Eastmoney market radar',
    sourceUrls: [
      marketQuoteUrl,
      'https://push2.eastmoney.com/api/qt/ulist.np/get?secids=1.000001,0.399001&fields=f104,f105,f106,f124',
    ],
    fetchedAt,
    reason: marketEnabled ? '行情快照尚未获取' : '用户关闭大盘雷达，本轮不抓取大盘数据',
  });

  const marketTask = runRecoverableQuantitativeDomain('market', async domainSignal => {
    if (!marketEnabled) return null;
    try {
      return await fetchAdvancedMarketSnapshot(settings, options.depth || 'full', {
        signal: signal || domainSignal,
        ...(signal ? { timeoutSignal: domainSignal } : {}),
      });
    } catch {
      if (domainSignal?.aborted) throw createAbortError(domainSignal.reason);
      emptyMarket.reason = '行情雷达失败：SOURCE_FETCH_ERROR';
      return null;
    }
  }, {
    signal,
    timeoutMs: getQuantitativeDomainTimeout('market', quantitativeTimeouts),
    fallback: reason => {
      emptyMarket.reason = reason;
      return null;
    },
  });
  const mainFundFlowTask = runRecoverableQuantitativeDomain('mainFundFlow', async domainSignal => {
    try {
      throwIfAborted(domainSignal);
      const result = await fetchJsonWithProxyFallback(settings, MAIN_FUND_FLOW_ENDPOINT, { signal: domainSignal });
      const response = result.data || {};
      if (response.rc !== undefined && Number(response.rc) !== 0) {
        const error = new Error('MAIN_FUND_FLOW_SOURCE_RESPONSE_ERROR');
        error.code = 'MAIN_FUND_FLOW_SOURCE_RESPONSE_ERROR';
        throw error;
      }
      return createMainFundFlowDataset(result.data, result.source, fetchedAt);
    } catch (error) {
      if (domainSignal?.aborted) throw createAbortError(domainSignal.reason);
      return {
        ...createMainFundFlowDataset({}, 'Eastmoney source unavailable', fetchedAt),
        source: 'Eastmoney push2delay + custom proxy + AllOrigins',
        sourceUrl: MAIN_FUND_FLOW_ENDPOINT,
        reason: error?.code || 'MAIN_FUND_FLOW_SOURCE_FETCH_ERROR',
      };
    }
  }, {
    signal,
    timeoutMs: getQuantitativeDomainTimeout('mainFundFlow', quantitativeTimeouts),
    fallback: reason => ({
      ...createMainFundFlowDataset({}, 'Eastmoney source unavailable', fetchedAt),
      source: 'Eastmoney push2delay + custom proxy + AllOrigins',
      sourceUrl: MAIN_FUND_FLOW_ENDPOINT,
      reason,
    }),
  });
  const macroTask = runRecoverableQuantitativeDomain('macro', domainSignal => (
    fetchMacroSnapshot(settings, fetchedAt, domainSignal)
  ), {
    signal,
    timeoutMs: getQuantitativeDomainTimeout('macro', quantitativeTimeouts),
    fallback: reason => createDatasetStatus('MISSING', {
      source: 'Eastmoney CPI/PMI + PBC official reports',
      sourceUrls: [EASTMONEY_CPI_URL, EASTMONEY_PMI_URL, PBC_DATA_INDEX_URL, PBC_LPR_INDEX_URL],
      fetchedAt,
      reason,
    }),
  });
  const sectorFlowTask = runRecoverableQuantitativeDomain('sectorFlow', domainSignal => (
    fetchSectorFlowSnapshot(settings, fetchedAt, domainSignal)
  ), {
    signal,
    timeoutMs: getQuantitativeDomainTimeout('sectorFlow', quantitativeTimeouts),
    fallback: reason => createDatasetStatus('MISSING', {
      source: 'Eastmoney push2 sector flow + custom proxy + AllOrigins',
      sourceUrl: SECTOR_FLOW_URL,
      fetchedAt,
      reason,
    }),
  });

  const [marketOutcome, mainFundFlowOutcome, macroOutcome, sectorFlowOutcome] = await Promise.all([
    marketTask,
    mainFundFlowTask,
    macroTask,
    sectorFlowTask,
  ]);
  const marketResult = marketOutcome.value;
  const mainFundFlow = mainFundFlowOutcome.value;
  const macro = macroOutcome.value;
  const sectorFlow = sectorFlowOutcome.value;
  const market = marketResult?.snapshot;
  const breadthFeatures = calculateBreadthFeatures(
    market?.upCount,
    market?.downCount,
    market?.totalCount,
    market?.limitUpCount,
    market?.limitDownCount,
  );
  const todayTurnover = market?.todayTurnoverYi ?? null;
  throwIfAborted(signal);
  const archiveAsOf = options.archiveAsOf || market?.requestCompletedAt || market?.observedAt || fetchedAt;
  const turnoverFeatures = !marketEnabled
    ? { ...createTurnoverFeaturesWithHistoryContract(null), status: 'DISABLED', historyContractStatus: 'USER_RADAR_DISABLED', reason: '用户关闭大盘雷达，本轮不抓取成交额历史' }
    : (await runRecoverableQuantitativeDomain('turnover', domainSignal => readArchiveTurnoverFeatures({
      firestoreContext: options.firestoreContext,
      todayDayKey: market?.tradingDate || null,
      asOf: archiveAsOf,
      todayTurnoverYi: todayTurnover,
      signal: domainSignal,
      archiveHistoryReader: options.archiveHistoryReader,
      externalHistoryFetcher: options.turnoverHistoryFetcher || fetchEastmoneyTurnoverHistory,
      externalSettings: settings,
      fetchedAt,
    }), {
      signal,
      timeoutMs: getQuantitativeDomainTimeout('turnover', quantitativeTimeouts),
      fallback: reason => ({
        ...createTurnoverFeaturesWithHistoryContract(todayTurnover),
        reason,
      }),
    })).value;
  const turnoverStatus = !marketEnabled
    ? 'DISABLED'
    : (['READY', 'DEGRADED'].includes(turnoverFeatures.status) ? turnoverFeatures.status : 'MISSING');
  const turnoverObservedAt = turnoverFeatures.observedAt
    || turnoverFeatures.todaySource?.observedAt
    || turnoverFeatures.todaySource?.publishedAt
    || turnoverFeatures.todaySource?.effectiveAvailableAt
    || null;
  const turnover = createDatasetStatus(turnoverStatus, {
    source: marketEnabled
      ? (turnoverFeatures.source || 'Archive V2 official turnover reader')
      : 'user-controlled radar switch',
    sourceUrl: turnoverFeatures.sourceUrl || null,
    sourceUrls: turnoverFeatures.sourceUrls || turnoverFeatures.inputRefs || [],
    asOf: turnoverFeatures.asOf || market?.asOf || null,
    tradingDate: turnoverFeatures.currentDate || market?.tradingDate || null,
    observedAt: turnoverObservedAt,
    fetchedAt: turnoverFeatures.fetchedAt || fetchedAt,
    publishedAt: turnoverFeatures.todaySource?.publishedAt || null,
    effectiveAvailableAt: turnoverFeatures.effectiveAvailableAt
      || turnoverFeatures.todaySource?.effectiveAvailableAt
      || null,
    reason: turnoverFeatures.reason,
    provenance: turnoverFeatures.provenance || RESULT_PROVENANCE.PROGRAM_PRECOMPUTED,
    values: { ...turnoverFeatures, sourceStatus: turnoverFeatures.status },
  });

  throwIfAborted(signal);

  const marketDataset = marketResult
    ? createDatasetStatus(market.status || 'READY', {
      source: market.source || 'Tencent + Eastmoney',
      sourceUrls: [
        market.sourceUrl || marketQuoteUrl,
        'https://push2.eastmoney.com/api/qt/ulist.np/get?secids=1.000001,0.399001&fields=f104,f105,f106,f124',
        ...(market.limitCountsSourceUrl ? [market.limitCountsSourceUrl] : []),
      ],
      asOf: market.asOf || null,
      fetchedAt: market.fetchedAt || fetchedAt,
      tradingDate: market.tradingDate || null,
      observedAt: market.observedAt || market.asOf || null,
      fetchStartedAt: market.fetchStartedAt || fetchStartedAt,
      requestCompletedAt: market.requestCompletedAt || null,
      effectiveAvailableAt: market.effectiveAvailableAt || market.requestCompletedAt || fetchedAt,
      staleAfter: market.staleAfter || null,
      reason: market.reason,
      values: {
        todayTurnoverYi: market.todayTurnoverYi,
        ...breadthFeatures,
        breadthObservedAt: market.breadthObservedAt || null,
        assets: market.assets,
        intraday: market.intraday,
        klines: market.klines,
      },
    })
    : emptyMarket;

  const requestCompletedAt = new Date().toISOString();
  const tradingDate = market?.tradingDate || null;
  const observedAt = market?.observedAt || market?.asOf || null;
  const rawDatasets = { market: marketDataset, turnover, mainFundFlow, macro, sectorFlow };
  const freshnessTtlByDataset = {
    market: 15 * 60 * 1000,
    turnover: 15 * 60 * 1000,
    mainFundFlow: 15 * 60 * 1000,
    macro: 36 * 60 * 60 * 1000,
    sectorFlow: 15 * 60 * 1000,
  };
  const datasets = Object.fromEntries(Object.entries(rawDatasets).map(([name, dataset]) => {
    const finalized = finalizeDatasetFreshness({
      ...dataset,
      tradingDate: dataset.tradingDate || tradingDate,
      fetchStartedAt: dataset.fetchStartedAt || fetchStartedAt,
      requestCompletedAt: dataset.requestCompletedAt || requestCompletedAt,
      publishedAt: dataset.publishedAt || null,
    }, {
      ttlMs: freshnessTtlByDataset[name],
      now: requestCompletedAt,
    });
    return [name, finalized];
  }));
  const snapshot = {
    schemaVersion: 'quantitative_snapshot.v2',
    status: deriveQuantitativeSnapshotStatus(datasets),
    tradingDate,
    observedAt,
    fetchStartedAt,
    requestCompletedAt,
    asOf: observedAt,
    fetchedAt: fetchStartedAt,
    datasets,
    marketText: marketResult?.text || '',
  };
  snapshot.evidence = buildQuantitativeEvidenceEnvelopes(snapshot);
  snapshot.text = formatQuantitativeSnapshot(snapshot);
  return snapshot;
};
