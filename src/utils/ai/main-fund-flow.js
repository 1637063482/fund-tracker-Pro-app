// 东方财富主力资金流方向证据：只保留方向上下文，不把金额当作可用合同

export const MAIN_FUND_FLOW_URL = 'https://push2delay.eastmoney.com/api/qt/stock/get?secid=1.000001&fields=f136,f137,f138,f139,f140';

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
  const mainNetDirection = directionFromSignedValue(data.f137);
  const superLargeNetDirection = directionFromSignedValue(data.f140);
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
    rawFieldRefs: ['f137', 'f140'],
    mainNetDirection,
    superLargeNetDirection,
    amountsUsable: false,
    scoreUsable: false,
    actionUsable: false,
    licenseReview: 'PENDING',
    reason: 'MAIN_FUND_FLOW_LIMITED_CONTEXT_ONLY',
    values: {
      domain: 'MAIN_FUND_FLOW',
      entityId: '1.000001',
      entityName: '上证指数',
      mainNetDirection,
      superLargeNetDirection,
      amountsUsable: false,
      scoreUsable: false,
      actionUsable: false,
    },
    qualityFlags: [
      'MISSING_OBSERVED_AT',
      'RAW_UNIT_UNVERIFIED',
      'ALGORITHM_THRESHOLDS_UNVERIFIED',
      'REVISION_RULES_UNVERIFIED',
      'LICENSE_REVIEW_PENDING',
    ],
  };
};

export const getMainFundFlowDirection = directionFromSignedValue;
