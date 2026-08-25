// 数据归档 V2 领域模型：统一数据域、资产分级、质量状态和保存门禁
import { ARCHIVE_MARKET_ASSETS } from '../archiveMarketConfig';

export const ARCHIVE_SCHEMA_VERSION_V2 = 'data_archive.v2';
export const ARCHIVE_POLICY_STARTED_AT = '2026-08-03';

export const ARCHIVE_DOMAINS = Object.freeze([
  { id: 'market', label: '市场行情', critical: true },
  { id: 'breadth', label: '市场宽度', critical: true },
  { id: 'turnover', label: '成交额与 VR', critical: true },
  // 领域元数据仍用于下游补充分析，但 quality.js 将收盘后证据字段纳入正式发布门禁。
  { id: 'mainFundFlow', label: '上证指数主力资金流（东方财富口径）', critical: false },
  { id: 'sectorFlow', label: '行业资金流', critical: true },
  { id: 'macro', label: '宏观数据', critical: true },
]);

export const CRITICAL_MARKET_ASSET_CODES = Object.freeze([
  'sh000001', 'sz399001', 'sz399006', 'sh000688', 'sh000300', 'sh000905', 'sh000852',
]);

export const SUPPLEMENTAL_MARKET_ASSET_CODES = Object.freeze([
  'sh000016', 'sz399330', 'bj899050', 'sh000985', 'sh511260', 'sh511090',
]);

const configuredCodes = ARCHIVE_MARKET_ASSETS.map(asset => asset.code);
if (new Set([...CRITICAL_MARKET_ASSET_CODES, ...SUPPLEMENTAL_MARKET_ASSET_CODES]).size !== configuredCodes.length) {
  throw new Error('数据归档 V2 的关键与补充资产必须完整覆盖归档市场资产');
}

export const ARCHIVE_RETRIEVAL_STATUS = Object.freeze(['FETCHED', 'PARTIAL', 'FAILED']);
export const ARCHIVE_FIELD_QUALITY = Object.freeze([
  'AVAILABLE',
  'MISSING',
  'STALE',
  'INVALID',
  'CONFLICT',
  'UNAVAILABLE_DEPENDENCY',
  'NOT_YET_ELIGIBLE',
]);
export const ARCHIVE_DOMAIN_STATUS = Object.freeze(['READY', 'DEGRADED', 'FAILED']);
export const ARCHIVE_CERTIFICATION_STATUS = Object.freeze(['CANDIDATE', 'OBSERVING', 'CERTIFIED', 'SUSPENDED']);
export const ARCHIVE_LIFECYCLE = Object.freeze([
  'PREVIEW',
  'LOCAL_DRAFT',
  'STAGING',
  'OFFICIAL_READY',
  'OFFICIAL_DEGRADED',
  'SAVE_FAILED',
  'SUPERSEDED',
  'VOIDED',
  'MISSING_DAY',
]);

const ISSUE_STATUSES = new Set(['MISSING', 'STALE', 'INVALID', 'CONFLICT', 'UNAVAILABLE_DEPENDENCY']);

export const summarizeArchiveQuality = (fields = []) => {
  const normalizedFields = fields.map(field => ({
    ...field,
    domainId: String(field.domainId || 'unknown'),
    status: ARCHIVE_FIELD_QUALITY.includes(field.status) ? field.status : 'INVALID',
    critical: Boolean(field.critical),
  }));
  const domainStatuses = Object.fromEntries(ARCHIVE_DOMAINS.map(domain => [domain.id, 'READY']));

  normalizedFields.forEach((field) => {
    if (field.status === 'NOT_YET_ELIGIBLE' || field.status === 'AVAILABLE') return;
    const current = domainStatuses[field.domainId] || 'READY';
    const next = field.status === 'INVALID' && field.domainFailed ? 'FAILED' : 'DEGRADED';
    domainStatuses[field.domainId] = current === 'FAILED' ? current : next;
  });

  const issues = normalizedFields.filter(field => ISSUE_STATUSES.has(field.status));
  const unresolvedConflicts = issues.filter(field => field.status === 'CONFLICT' && !field.resolution);
  const blockingIssues = issues.filter(field => field.critical && field.status !== 'CONFLICT');
  const hasConflict = unresolvedConflicts.length > 0;

  return {
    fields: normalizedFields,
    domainStatuses,
    issues,
    blockingIssues,
    unresolvedConflicts,
    canSaveOfficial: !hasConflict && blockingIssues.length === 0,
    canSaveDegraded: !hasConflict && blockingIssues.length > 0,
    requiresDegradedReason: !hasConflict && blockingIssues.length > 0,
  };
};

export const isCriticalMarketAsset = code => CRITICAL_MARKET_ASSET_CODES.includes(code);

const legacyKindDomain = kind => ({
  'archive-market': 'market',
  'archive-breadth': 'breadth',
  'archive-turnover': 'turnover',
  'archive-sectorflow': 'sectorFlow',
  'archive-macro': 'macro',
}[kind] || String(kind || 'unknown').replace(/^archive-/, ''));

const isLegacyNorthboundRecord = record => ['archive-northbound', 'quant-northbound', 'worker-northbound', 'northbound'].includes(String(record?.kind || '').toLowerCase())
  || String(record?.domainId || '').toLowerCase() === 'northbound';

export const summarizeLegacyArchiveRecords = (records = []) => {
  const fields = [];
  records.forEach((record) => {
    const domainId = legacyKindDomain(record.kind);
    if (isLegacyNorthboundRecord(record)) return;
    if (record.kind === 'archive-turnover' && record.data?.todayTurnoverYi !== null && record.data?.todayTurnoverYi !== undefined) {
      fields.push({ domainId, fieldId: 'todayTurnoverYi', critical: true, status: 'AVAILABLE' });
      ['average5TurnoverYi', 'average20TurnoverYi', 'vr'].forEach(fieldId => fields.push({
        domainId,
        fieldId,
        critical: true,
        status: record.data?.[fieldId] === null || record.data?.[fieldId] === undefined ? 'NOT_YET_ELIGIBLE' : 'AVAILABLE',
      }));
      return;
    }
    const status = String(record.status || 'MISSING').toUpperCase();
    fields.push({
      domainId,
      fieldId: record.recordId || record.kind,
      critical: true,
      status: status === 'READY' ? 'AVAILABLE' : status === 'STALE' ? 'STALE' : status === 'DEGRADED' ? 'MISSING' : status === 'ERROR' ? 'UNAVAILABLE_DEPENDENCY' : 'MISSING',
      reason: record.missingReason || record.reason || null,
    });
  });
  return summarizeArchiveQuality(fields);
};
