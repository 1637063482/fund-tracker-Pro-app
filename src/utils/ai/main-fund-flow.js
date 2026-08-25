// 东方财富主力资金流证据：保留六个原始金额与方向，金额仅用于带盲区的上下文分析。
export const MAIN_FUND_FLOW_FIELDS = Object.freeze([
  'f135', 'f136', 'f137', 'f138', 'f139', 'f140',
]);

export const MAIN_FUND_FLOW_URL = 'https://push2delay.eastmoney.com/api/qt/stock/get?secid=1.000001&fields=f135,f136,f137,f138,f139,f140';
export const MAIN_FUND_FLOW_AMOUNT_UNIT = 'EASTMONEY_RAW_UNVERIFIED';
export const MAIN_FUND_FLOW_RAW_FIELD_REFS = Object.freeze([...MAIN_FUND_FLOW_FIELDS]);

const toFiniteRawAmount = value => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const numeric = typeof value === 'string' ? Number(value.trim()) : value;
  return Number.isFinite(numeric) ? numeric : null;
};

const directionFromSignedValue = value => {
  if (value === null || value === undefined || value === '') return 'MISSING';
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 'MISSING';
  if (numeric > 0) return 'INFLOW';
  if (numeric < 0) return 'OUTFLOW';
  return 'FLAT';
};

export const createMainFundFlowDataset = (payload, source = 'unknown', fetchedAt = null) => {
  const data = payload?.data || payload || {};
  const raw = Object.fromEntries(
    MAIN_FUND_FLOW_FIELDS.map(field => [field, toFiniteRawAmount(data?.[field])]),
  );
  const allRawFieldsFinite = MAIN_FUND_FLOW_FIELDS.every(field => raw[field] !== null);
  const mainNetDirection = directionFromSignedValue(raw.f137);
  const superLargeNetDirection = directionFromSignedValue(raw.f140);
  const values = {
    domain: 'MAIN_FUND_FLOW',
    entityId: '1.000001',
    entityName: '上证指数',
    mainInflow: raw.f135,
    mainOutflow: raw.f136,
    mainNetInflow: raw.f137,
    superLargeInflow: raw.f138,
    superLargeOutflow: raw.f139,
    superLargeNetInflow: raw.f140,
    mainNetDirection,
    superLargeNetDirection,
    amountUnit: MAIN_FUND_FLOW_AMOUNT_UNIT,
    amountContextUsable: allRawFieldsFinite,
    scoreUsable: false,
    actionUsable: false,
    raw,
    rawFieldRefs: [...MAIN_FUND_FLOW_RAW_FIELD_REFS],
  };

  return {
    status: 'DEGRADED_CONTEXT_ONLY',
    domain: 'MAIN_FUND_FLOW',
    entityId: '1.000001',
    entityName: '上证指数',
    provider: 'EASTMONEY',
    methodLabel: '东方财富口径',
    source: `Eastmoney push2delay (${source})`,
    sourceUrl: MAIN_FUND_FLOW_URL,
    fetchedAt: fetchedAt || null,
    observedAt: null,
    effectiveAvailableAt: fetchedAt || null,
    amountUnit: MAIN_FUND_FLOW_AMOUNT_UNIT,
    amountContextUsable: allRawFieldsFinite,
    scoreUsable: false,
    actionUsable: false,
    raw,
    rawFieldRefs: [...MAIN_FUND_FLOW_RAW_FIELD_REFS],
    mainNetDirection,
    superLargeNetDirection,
    licenseReview: 'PENDING',
    reason: 'MAIN_FUND_FLOW_LIMITED_CONTEXT_ONLY',
    values,
    qualityFlags: [
      ...(allRawFieldsFinite ? [] : ['NON_FINITE_RAW_AMOUNT_FIELDS']),
      'RAW_UNIT_UNVERIFIED',
      'MISSING_OBSERVED_AT',
      'ALGORITHM_THRESHOLDS_UNVERIFIED',
      'REVISION_RULES_UNVERIFIED',
      'LICENSE_REVIEW_PENDING',
    ],
  };
};

export const getMainFundFlowDirection = directionFromSignedValue;
