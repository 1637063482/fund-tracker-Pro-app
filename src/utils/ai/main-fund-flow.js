// 东方财富上证指数主力资金流证据：保留原始金额、亿元派生值、时间和字段级 provenance。
import { isTradingDayKey } from '../holidayCalendar';

export const MAIN_FUND_FLOW_FIELDS = Object.freeze([
  'f135', 'f136', 'f137', 'f138', 'f139', 'f140',
]);

// f86 is the quote observation epoch for the stock/get response. f124 is kept
// as a source-compatible fallback, but the Shanghai index currently returns 0.
export const MAIN_FUND_FLOW_OBSERVED_FIELDS = Object.freeze(['f86', 'f124']);
export const MAIN_FUND_FLOW_URL = 'https://push2delay.eastmoney.com/api/qt/stock/get?secid=1.000001&fields=f135,f136,f137,f138,f139,f140,f86,f124';

// Keep the legacy label for existing consumers while publishing an explicit
// source-unit contract beside it. The raw values are CNY; Yi values divide by
// 1e8 and are never used as a replacement for raw values.
export const MAIN_FUND_FLOW_AMOUNT_UNIT = 'EASTMONEY_RAW_UNVERIFIED';
export const MAIN_FUND_FLOW_RAW_AMOUNT_UNIT = 'CNY';
export const MAIN_FUND_FLOW_DERIVED_AMOUNT_UNIT = 'CNY_YI';
export const MAIN_FUND_FLOW_RAW_FIELD_REFS = Object.freeze([...MAIN_FUND_FLOW_FIELDS]);
export const MAIN_FUND_FLOW_IDENTITY_METHOD_VERSION = 'main-fund-flow.inflow-identity.v1';
export const MAIN_FUND_FLOW_IDENTITY_CONFIRMED = true;

const toFiniteRawAmount = value => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const numeric = typeof value === 'string' ? Number(value.trim()) : value;
  return Number.isFinite(numeric) ? numeric : null;
};

const toEpochObservedAt = value => {
  const numeric = toFiniteRawAmount(value);
  if (numeric === null || !Number.isSafeInteger(numeric) || numeric <= 0) return null;
  const text = String(numeric);
  if (!/^\d{10}$/.test(text)) return null;
  const timestamp = new Date(numeric * 1000);
  return Number.isNaN(timestamp.getTime()) ? null : timestamp.toISOString();
};

const toIsoObservedAt = value => {
  if (value === null || value === undefined || value === '') return null;
  const epoch = toEpochObservedAt(value);
  if (epoch) return epoch;
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime()) ? null : timestamp.toISOString();
};

const toShanghaiDay = value => {
  if (!value) return null;
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(value));
  } catch {
    return null;
  }
};

const toYi = value => {
  const numeric = toFiniteRawAmount(value);
  return numeric === null ? null : numeric / 1e8;
};

const directionFromSignedValue = value => {
  if (value === null || value === undefined || value === '') return 'MISSING';
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 'MISSING';
  if (numeric > 0) return 'INFLOW';
  if (numeric < 0) return 'OUTFLOW';
  return 'FLAT';
};

const extractPayloadData = payload => {
  const outer = payload?.data || payload || {};
  // Accept both the fetch helper's { data: { f135 } } shape and a nested
  // { data: { data: { f135 } } } fixture without accepting arbitrary text.
  return outer?.data && typeof outer.data === 'object' && !MAIN_FUND_FLOW_FIELDS.some(field => Object.hasOwn(outer, field))
    ? outer.data
    : outer;
};

const resolveObservedAt = (data, options = {}) => {
  if (options.observedAt) return { observedAt: toIsoObservedAt(options.observedAt), field: 'provided' };
  for (const field of MAIN_FUND_FLOW_OBSERVED_FIELDS) {
    const observedAt = toIsoObservedAt(data?.[field]);
    if (observedAt) return { observedAt, field };
  }
  return { observedAt: null, field: null };
};

const createFieldProvenance = ({ raw, values, identityConfirmed }) => {
  const fields = {
    mainInflow: { sourceField: 'f135', rawOrDerived: raw.f135 === null ? 'MISSING' : 'RAW' },
    mainOutflow: { sourceField: 'f136', rawOrDerived: raw.f136 === null ? 'MISSING' : 'RAW' },
    mainNetInflow: { sourceField: 'f137', rawOrDerived: raw.f137 === null ? 'MISSING' : 'RAW' },
    superLargeInflow: { sourceField: 'f138', rawOrDerived: raw.f138 === null ? 'MISSING' : 'RAW' },
    superLargeOutflow: { sourceField: 'f139', rawOrDerived: raw.f139 === null ? 'MISSING' : 'RAW' },
    superLargeNetInflow: { sourceField: 'f140', rawOrDerived: raw.f140 === null ? 'MISSING' : 'RAW' },
  };

  if (raw.f135 === null && values.mainInflow !== null && identityConfirmed) {
    fields.mainInflow = {
      sourceField: 'f135',
      rawOrDerived: 'DERIVED',
      inputFields: ['f136', 'f137'],
      methodVersion: MAIN_FUND_FLOW_IDENTITY_METHOD_VERSION,
    };
  }
  return fields;
};

export const createMainFundFlowDataset = (
  payload,
  source = 'unknown',
  fetchedAt = null,
  options = {},
) => {
  const data = extractPayloadData(payload);
  const raw = Object.fromEntries(
    MAIN_FUND_FLOW_FIELDS.map(field => [field, toFiniteRawAmount(data?.[field])]),
  );
  const allRawFieldsFinite = MAIN_FUND_FLOW_FIELDS.every(field => raw[field] !== null);
  const allRawFieldsZero = allRawFieldsFinite && MAIN_FUND_FLOW_FIELDS.every(field => raw[field] === 0);
  const identityConfirmed = options.identityConfirmed === undefined
    ? MAIN_FUND_FLOW_IDENTITY_CONFIRMED
    : options.identityConfirmed === true;
  const canDeriveMainInflow = raw.f135 === null
    && identityConfirmed
    && raw.f136 !== null
    && raw.f137 !== null
    && Number.isFinite(raw.f136 + raw.f137);
  const mainInflow = raw.f135 ?? (canDeriveMainInflow ? raw.f136 + raw.f137 : null);
  const amountValues = {
    mainInflow,
    mainOutflow: raw.f136,
    mainNetInflow: raw.f137,
    superLargeInflow: raw.f138,
    superLargeOutflow: raw.f139,
    superLargeNetInflow: raw.f140,
  };
  const allAmountsAvailable = Object.values(amountValues).every(value => value !== null);
  const observed = resolveObservedAt(data, options);
  const tradingDate = options.tradingDate || data?.tradingDate || toShanghaiDay(observed.observedAt);
  const tradingDayResolver = options.tradingDayResolver || isTradingDayKey;
  const tradingDayValid = Boolean(tradingDate && tradingDayResolver(tradingDate) === true);
  const observationValid = Boolean(observed.observedAt && tradingDayValid);
  const invalidTradingObservation = Boolean(observed.observedAt && !tradingDayValid);
  const invalidFlatObservation = allRawFieldsZero && !observationValid;

  let status = 'MISSING';
  if (invalidTradingObservation) status = 'MISSING';
  else if (observationValid && allRawFieldsZero) status = 'READY';
  else if (observationValid && allRawFieldsFinite) status = 'READY';
  else if (!observed.observedAt && allAmountsAvailable && !invalidFlatObservation) status = 'DEGRADED_CONTEXT_ONLY';
  else if (observed.observedAt && allAmountsAvailable) status = 'DEGRADED';

  const mainNetDirection = invalidFlatObservation || invalidTradingObservation
    ? 'MISSING'
    : directionFromSignedValue(raw.f137);
  const superLargeNetDirection = invalidFlatObservation || invalidTradingObservation
    ? 'MISSING'
    : directionFromSignedValue(raw.f140);
  const valueState = allRawFieldsZero && observationValid ? 'CONFIRMED_FLAT' : null;
  const fieldProvenance = createFieldProvenance({ raw, values: amountValues, identityConfirmed });
  const amountsYi = Object.fromEntries(Object.entries(amountValues).map(([key, value]) => [`${key}Yi`, toYi(value)]));
  const sourceProvenance = {
    provider: 'EASTMONEY',
    source,
    sourceUrl: MAIN_FUND_FLOW_URL,
    entityId: '1.000001',
    entityName: '上证指数',
    rawFieldRefs: [...MAIN_FUND_FLOW_RAW_FIELD_REFS],
    observedAtField: observed.field,
    rawAmountUnit: MAIN_FUND_FLOW_RAW_AMOUNT_UNIT,
    derivedAmountUnit: MAIN_FUND_FLOW_DERIVED_AMOUNT_UNIT,
    identityConfirmed,
    identityMethodVersion: identityConfirmed ? MAIN_FUND_FLOW_IDENTITY_METHOD_VERSION : null,
  };
  const reason = invalidTradingObservation
    ? 'MAIN_FUND_FLOW_NON_TRADING_DAY'
    : invalidFlatObservation
      ? 'MAIN_FUND_FLOW_OBSERVED_AT_MISSING'
      : !allAmountsAvailable
        ? 'MAIN_FUND_FLOW_FIELDS_MISSING'
        : !observationValid
          ? 'MAIN_FUND_FLOW_LIMITED_CONTEXT_ONLY'
          : null;
  const qualityFlags = [
    ...(allRawFieldsFinite ? [] : ['MISSING_RAW_AMOUNT_FIELDS']),
    ...MAIN_FUND_FLOW_FIELDS.filter(field => raw[field] === null).map(field => `MISSING_RAW_${field.toUpperCase()}`),
    ...(canDeriveMainInflow ? ['DERIVED_MAIN_INFLOW', 'MAIN_FUND_FLOW_IDENTITY_CONFIRMED'] : []),
    ...(observed.observedAt ? [] : ['MISSING_OBSERVED_AT']),
    ...(invalidTradingObservation ? ['NON_TRADING_DAY_OBSERVATION'] : []),
    ...(allRawFieldsZero && observationValid ? ['CONFIRMED_FLAT'] : []),
  ];
  const values = {
    domain: 'MAIN_FUND_FLOW',
    entityId: '1.000001',
    entityName: '上证指数',
    mainInflow: amountValues.mainInflow,
    mainOutflow: amountValues.mainOutflow,
    mainNetInflow: amountValues.mainNetInflow,
    superLargeInflow: amountValues.superLargeInflow,
    superLargeOutflow: amountValues.superLargeOutflow,
    superLargeNetInflow: amountValues.superLargeNetInflow,
    mainInflowCny: amountValues.mainInflow,
    mainOutflowCny: amountValues.mainOutflow,
    mainNetInflowCny: amountValues.mainNetInflow,
    superLargeInflowCny: amountValues.superLargeInflow,
    superLargeOutflowCny: amountValues.superLargeOutflow,
    superLargeNetInflowCny: amountValues.superLargeNetInflow,
    ...amountsYi,
    mainNetDirection,
    superLargeNetDirection,
    ...(valueState ? { valueState } : {}),
    amountUnit: MAIN_FUND_FLOW_AMOUNT_UNIT,
    rawAmountUnit: MAIN_FUND_FLOW_RAW_AMOUNT_UNIT,
    derivedAmountUnit: MAIN_FUND_FLOW_DERIVED_AMOUNT_UNIT,
    amountContextUsable: allAmountsAvailable,
    scoreUsable: false,
    actionUsable: false,
    raw,
    rawFieldRefs: [...MAIN_FUND_FLOW_RAW_FIELD_REFS],
    fieldProvenance,
    sourceProvenance,
  };

  return {
    status,
    domain: 'MAIN_FUND_FLOW',
    entityId: '1.000001',
    entityName: '上证指数',
    provider: 'EASTMONEY',
    methodLabel: '东方财富主力资金口径',
    source: `Eastmoney push2delay (${source})`,
    sourceUrl: MAIN_FUND_FLOW_URL,
    fetchedAt: fetchedAt || null,
    observedAt: observed.observedAt,
    tradingDate,
    effectiveAvailableAt: fetchedAt || null,
    amountUnit: MAIN_FUND_FLOW_AMOUNT_UNIT,
    rawAmountUnit: MAIN_FUND_FLOW_RAW_AMOUNT_UNIT,
    derivedAmountUnit: MAIN_FUND_FLOW_DERIVED_AMOUNT_UNIT,
    amountContextUsable: allAmountsAvailable,
    scoreUsable: false,
    actionUsable: false,
    raw,
    rawFieldRefs: [...MAIN_FUND_FLOW_RAW_FIELD_REFS],
    fieldProvenance,
    sourceProvenance,
    mainNetDirection,
    superLargeNetDirection,
    ...(valueState ? { valueState } : {}),
    licenseReview: 'PENDING',
    reason,
    provenance: '程序预计算',
    qualityFlags: qualityFlags.length > 0 ? [...new Set(qualityFlags)] : [],
    values,
  };
};

export const getMainFundFlowDirection = directionFromSignedValue;
