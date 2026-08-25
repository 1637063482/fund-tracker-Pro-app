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

const MAIN_FUND_FLOW_LABEL = '上证指数主力资金流（东方财富口径）';
const MAIN_FUND_FLOW_AMOUNT_FIELDS = [
  ['mainOutflow', '主力流出金额'],
  ['mainNetInflow', '主力净流入金额'],
  ['superLargeInflow', '超大单流入金额'],
  ['superLargeOutflow', '超大单流出金额'],
  ['superLargeNetInflow', '超大单净流入金额'],
];
const MAIN_FUND_FLOW_DIRECTION_FIELDS = ['mainNetDirection', 'superLargeNetDirection'];
const MAIN_FUND_FLOW_DIRECTIONS = new Set(['INFLOW', 'OUTFLOW', 'FLAT']);

const mainFundFlowFailureStatus = record => {
  const status = String(record?.status || 'MISSING').toUpperCase();
  if (!record || status === 'MISSING') return 'MISSING';
  if (status === 'ERROR') return 'UNAVAILABLE_DEPENDENCY';
  if (status !== 'READY') return 'MISSING';
  return null;
};

const validateMainFundFlow = (record) => {
  const data = record?.data || {};
  const failureStatus = mainFundFlowFailureStatus(record);
  const reason = record?.missingReason || `${MAIN_FUND_FLOW_LABEL}证据缺失或未通过完整性校验`;
  const amountFields = MAIN_FUND_FLOW_AMOUNT_FIELDS.map(([fieldId]) => field(
    'mainFundFlow',
    fieldId,
    true,
    failureStatus || (finite(data[fieldId]) ? 'AVAILABLE' : 'MISSING'),
    { reason: failureStatus || !finite(data[fieldId]) ? reason : null },
  ));
  const directionFields = MAIN_FUND_FLOW_DIRECTION_FIELDS.map(fieldId => field(
    'mainFundFlow',
    fieldId,
    true,
    failureStatus || (MAIN_FUND_FLOW_DIRECTIONS.has(data[fieldId]) ? 'AVAILABLE' : 'MISSING'),
    { reason: failureStatus || !MAIN_FUND_FLOW_DIRECTIONS.has(data[fieldId]) ? reason : null },
  ));
  // Eastmoney f136-f140 does not provide mainInflow. Keep that known gap visible,
  // but do not turn the intentionally unavailable sixth amount into a blocker.
  const optionalMainInflow = field('mainFundFlow', 'mainInflow', false, finite(data.mainInflow) ? 'AVAILABLE' : 'MISSING', {
    reason: finite(data.mainInflow) ? null : `${MAIN_FUND_FLOW_LABEL}合同不提供主力流入金额；详情显示 MISSING`,
  });
  return [...amountFields, ...directionFields, optionalMainInflow];
};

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
