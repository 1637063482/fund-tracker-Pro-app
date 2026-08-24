// 数据归档 V2 质量编排：把六个数据域的实际字段校验汇总为发布门禁
import { isCriticalMarketAsset, summarizeArchiveQuality } from './domain';
import { ARCHIVE_MARKET_ASSETS } from '../archiveMarketConfig';
import {
  validateBreadthSnapshot,
  validateIntradaySeries,
  validateMacroSnapshot,
  validateSectorFlowSnapshot,
  validateTurnoverHistory,
} from './validators';

const domainFromKind = kind => ({
  'archive-market': 'market',
  'archive-breadth': 'breadth',
  'archive-turnover': 'turnover',
  'archive-northbound': 'northbound',
  'archive-main-fund-flow': 'mainFundFlow',
  'archive-sectorflow': 'sectorFlow',
  'archive-macro': 'macro',
}[kind]);

const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const field = (domainId, fieldId, critical, status, extra = {}) => ({ domainId, fieldId, critical, status, ...extra });
const INTRADAY_ISSUE_LABELS = {
  WRONG_TRADING_DAY: '包含其他交易日的数据点',
  INVALID_TIMESTAMP: '存在无效时间',
  INVALID_PRICE: '存在无效价格',
  DUPLICATE_TIMESTAMP: '存在重复时间点',
  NON_MONOTONIC_TIMESTAMP: '时间顺序不连续',
  INSUFFICIENT_COVERAGE: '一分钟点位覆盖不足 98%',
  MISSING_MORNING_SESSION: '缺少上午交易时段',
  MISSING_AFTERNOON_SESSION: '缺少下午交易时段',
  MISSING_CLOSE_WINDOW: '缺少收盘前数据点',
  CLOSE_MISMATCH: '分时末值与收盘价不吻合',
};

const validateMarket = (record, dayKey) => {
  const data = record?.data || {};
  const assets = Array.isArray(data.assets) ? data.assets : [];
  const intraday = Array.isArray(data.intraday) ? data.intraday : [];
  const daily = Array.isArray(data.klines?.day) ? data.klines.day : [];
  const fields = [];
  const intradayStatuses = [];

  ARCHIVE_MARKET_ASSETS.forEach((configuredAsset) => {
    const code = configuredAsset.code;
    const asset = assets.find(item => (item.marketCode || item.code) === code) || { marketCode: code, name: configuredAsset.name, status: 'MISSING', reason: '本轮响应未包含该资产' };
    const critical = isCriticalMarketAsset(code);
    const quoteReady = String(asset.status || '').toUpperCase() === 'READY' && finite(asset.price ?? asset.cur);
    fields.push(field('market', `quote:${code}`, critical, quoteReady ? 'AVAILABLE' : 'MISSING', { reason: asset.reason || null }));
    const series = intraday.find(item => item.code === code);
    const result = validateIntradaySeries({ dayKey, points: series?.points || [], closeQuote: asset.price ?? asset.cur });
    const status = result.status === 'AVAILABLE' && String(series?.status || '').toUpperCase() === 'READY' ? 'AVAILABLE' : result.status;
    fields.push(field('market', `intraday:${code}`, critical, status, { reason: series?.reason || result.issues.map(issue => INTRADAY_ISSUE_LABELS[issue.code] || '分时数据校验未通过').join('、') || null, metrics: result.metrics }));
    if (critical) intradayStatuses.push(status);
    const daySeries = daily.find(item => item.code === code);
    const hasDailyFact = String(daySeries?.status || '').toUpperCase() === 'READY' && Array.isArray(daySeries.rows) && daySeries.rows.length > 0;
    fields.push(field('market', `daily:${code}`, critical, hasDailyFact ? 'AVAILABLE' : 'MISSING', { reason: daySeries?.reason || null }));
  });

  return { fields, intradayStatus: intradayStatuses.length > 0 && intradayStatuses.every(status => status === 'AVAILABLE') ? 'READY' : intradayStatuses.some(status => status === 'AVAILABLE') ? 'DEGRADED' : 'FAILED' };
};

const validateBreadth = record => {
  const data = record?.data || {};
  const result = validateBreadthSnapshot({ ...data, scope: data.breadthScope, isFallback: data.sourceStatus === 'degraded_fallback' });
  return result.issues.length > 0
    ? result.issues.map(issue => field('breadth', issue.fieldId, true, issue.status, { reason: issue.reason || record?.missingReason || null, domainFailed: result.domainStatus === 'FAILED' }))
    : [field('breadth', 'snapshot', true, 'AVAILABLE')];
};

const validateTurnover = record => {
  const data = record?.data || {};
  const result = validateTurnoverHistory(data.todayTurnoverYi, data.prior20TurnoverYi || data.prior5TurnoverYi || []);
  return Object.entries(result.fields).map(([fieldId, value]) => field('turnover', fieldId, true, value.status, { value: value.value, reason: record?.missingReason || null }));
};

const validateNorthbound = record => ['totalCumulativeYi', 'shNetFlowYi', 'shCumulativeYi', 'szNetFlowYi', 'szCumulativeYi']
  .map(fieldId => field('northbound', fieldId, true, finite(record?.data?.[fieldId]) ? 'AVAILABLE' : 'MISSING', { reason: record?.missingReason || null }));

const validateMainFundFlow = record => ['mainNetDirection', 'superLargeNetDirection']
  .map(fieldId => field('mainFundFlow', fieldId, false, ['INFLOW', 'OUTFLOW', 'FLAT'].includes(record?.data?.[fieldId]) ? 'AVAILABLE' : 'MISSING', { reason: record?.missingReason || null }));

const validateSector = record => {
  const data = record?.data || {};
  const result = validateSectorFlowSnapshot({ expectedCount: data.totalSectors, sectors: data.sectors || [], failedPages: data.sectorSnapshotComplete === false ? ['unknown'] : [] });
  return result.issues.length > 0
    ? result.issues.map(issue => field('sectorFlow', issue.fieldId, true, issue.status, { expectedCount: issue.expectedCount, actualCount: issue.actualCount, reason: record?.missingReason || null, domainFailed: result.domainStatus === 'FAILED' }))
    : [field('sectorFlow', 'completeSnapshot', true, 'AVAILABLE')];
};

const validateMacro = record => {
  const result = validateMacroSnapshot(record?.data?.macroIndicators || [], record?.capturedAt);
  const fields = result.fields.map(item => field('macro', item.id, true, item.status, { value: item.value, period: item.period, publishedAt: item.publishedAt, effectiveAvailableAt: item.effectiveAvailableAt }));
  return fields.length > 0 ? fields : [field('macro', 'indicators', true, 'MISSING', { reason: record?.missingReason || '宏观指标为空' })];
};

export const evaluateArchiveRecords = ({ dayKey, records = [] } = {}) => {
  const byDomain = new Map(records.map(record => [domainFromKind(record.kind), record]));
  const market = validateMarket(byDomain.get('market'), dayKey);
  const fields = [
    ...market.fields,
    ...validateBreadth(byDomain.get('breadth')),
    ...validateTurnover(byDomain.get('turnover')),
    ...validateNorthbound(byDomain.get('northbound')),
    ...validateMainFundFlow(byDomain.get('mainFundFlow')),
    ...validateSector(byDomain.get('sectorFlow')),
    ...validateMacro(byDomain.get('macro')),
  ];
  const summary = summarizeArchiveQuality(fields);
  return {
    ...summary,
    profileStatuses: { ...summary.domainStatuses, intraday: market.intradayStatus },
    validationVersion: 'archive-quality.v2',
  };
};
