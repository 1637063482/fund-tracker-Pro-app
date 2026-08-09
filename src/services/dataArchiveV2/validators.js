// 数据归档 V2 质量校验器：把来源响应转换成字段级证据与数据域结论
const finiteNumber = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const round = (value, digits = 4) => Number(Number(value).toFixed(digits));

const minuteIndex = (time) => {
  const match = String(time || '').match(/(?:T|\s)?(\d{2}):(\d{2})/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
};

const EXPECTED_MINUTES = Object.freeze([
  ...Array.from({ length: 120 }, (_, index) => 9 * 60 + 30 + index),
  ...Array.from({ length: 120 }, (_, index) => 13 * 60 + index),
]);

export const validateIntradaySeries = ({ dayKey, points = [], closeQuote, tolerancePct = 0.003 } = {}) => {
  const issues = [];
  const normalized = points.map((point, index) => ({
    index,
    time: point.time || point.timestamp || point.datetime,
    minute: minuteIndex(point.time || point.timestamp || point.datetime),
    price: finiteNumber(point.price ?? point.close ?? point.value),
    dayKey: point.dayKey || (String(point.timestamp || point.datetime || '').match(/^\d{4}-\d{2}-\d{2}/) || [])[0] || dayKey,
  }));
  const minuteSet = new Set();
  let previousMinute = -1;

  normalized.forEach((point) => {
    if (point.dayKey !== dayKey) issues.push({ code: 'WRONG_TRADING_DAY', index: point.index });
    if (point.minute === null) issues.push({ code: 'INVALID_TIMESTAMP', index: point.index });
    if (point.price === null || point.price <= 0) issues.push({ code: 'INVALID_PRICE', index: point.index });
    if (point.minute !== null) {
      if (minuteSet.has(point.minute)) issues.push({ code: 'DUPLICATE_TIMESTAMP', minute: point.minute });
      if (point.minute < previousMinute) issues.push({ code: 'NON_MONOTONIC_TIMESTAMP', minute: point.minute });
      minuteSet.add(point.minute);
      previousMinute = point.minute;
    }
  });

  const presentExpected = EXPECTED_MINUTES.filter(minute => minuteSet.has(minute));
  const missingMinutes = EXPECTED_MINUTES.filter(minute => !minuteSet.has(minute));
  const coverageRatio = presentExpected.length / EXPECTED_MINUTES.length;
  if (coverageRatio < 0.98) issues.push({ code: 'INSUFFICIENT_COVERAGE', coverageRatio });
  if (!presentExpected.some(minute => minute < 11 * 60 + 30)) issues.push({ code: 'MISSING_MORNING_SESSION' });
  if (!presentExpected.some(minute => minute >= 13 * 60)) issues.push({ code: 'MISSING_AFTERNOON_SESSION' });
  if (!presentExpected.some(minute => minute >= 14 * 60 + 55)) issues.push({ code: 'MISSING_CLOSE_WINDOW' });

  const last = [...normalized].reverse().find(point => point.price !== null);
  const close = finiteNumber(closeQuote);
  if (last && close && Math.abs(last.price - close) / close > tolerancePct) {
    issues.push({ code: 'CLOSE_MISMATCH', lastPrice: last.price, closeQuote: close, tolerancePct });
  }

  return {
    status: issues.length === 0 ? 'AVAILABLE' : 'INVALID',
    issues,
    metrics: {
      pointCount: normalized.length,
      expectedPointCount: EXPECTED_MINUTES.length,
      coverageRatio: round(coverageRatio, 6),
      missingMinutes,
    },
  };
};

export const validateBreadthSnapshot = (snapshot = {}) => {
  const countKeys = ['upCount', 'downCount', 'flatCount'];
  const counts = Object.fromEntries(countKeys.map(key => [key, finiteNumber(snapshot[key])]));
  const issues = [];
  countKeys.forEach((key) => {
    if (counts[key] === null || counts[key] < 0 || !Number.isInteger(counts[key])) issues.push({ fieldId: key, status: 'INVALID' });
  });
  const total = Object.values(counts).every(value => value !== null) ? Object.values(counts).reduce((sum, value) => sum + value, 0) : null;
  if (total !== null && (total < 1000 || total > 10000)) issues.push({ fieldId: 'totalCount', status: 'INVALID' });
  ['limitUpCount', 'limitDownCount'].forEach((key) => {
    const value = finiteNumber(snapshot[key]);
    if (value === null) issues.push({ fieldId: key, status: 'MISSING' });
    else if (value < 0 || !Number.isInteger(value)) issues.push({ fieldId: key, status: 'INVALID' });
  });
  if (!snapshot.scope) issues.push({ fieldId: 'scope', status: 'MISSING' });
  if (snapshot.isFallback) issues.push({ fieldId: 'scope', status: 'CONFLICT', reason: 'fallback_scope_differs' });
  return { domainStatus: issues.some(issue => issue.status === 'INVALID' && countKeys.includes(issue.fieldId)) ? 'FAILED' : issues.length ? 'DEGRADED' : 'READY', totalCount: total, issues };
};

export const validateSectorFlowSnapshot = ({ expectedCount = 0, sectors = [], failedPages = [] } = {}) => {
  const validSectors = sectors.filter(row => row && row.name);
  if (validSectors.length === 0) return { domainStatus: 'FAILED', issues: [{ fieldId: 'sectors', status: 'MISSING' }] };
  const complete = failedPages.length === 0 && expectedCount > 0 && validSectors.length >= expectedCount;
  return {
    domainStatus: complete ? 'READY' : 'DEGRADED',
    issues: complete ? [] : [{ fieldId: 'sectorSnapshotCount', status: 'MISSING', expectedCount, actualCount: validSectors.length }],
    sectorSnapshotCount: validSectors.length,
  };
};

export const validateTurnoverHistory = (today, prior = []) => {
  const current = finiteNumber(today);
  const history = prior.map(finiteNumber).filter(value => value !== null);
  const average = count => history.length >= count ? history.slice(0, count).reduce((sum, value) => sum + value, 0) / count : null;
  const average5 = average(5);
  const average20 = average(20);
  const derived = (value, eligible) => ({ status: eligible ? value === null ? 'INVALID' : 'AVAILABLE' : 'NOT_YET_ELIGIBLE', value: value === null ? null : round(value) });
  return {
    fields: {
      today: { status: current === null ? 'MISSING' : 'AVAILABLE', value: current },
      average5: derived(average5, history.length >= 5),
      average20: derived(average20, history.length >= 20),
      vr: derived(current !== null && average5 ? current / average5 : null, history.length >= 5),
    },
  };
};

export const validateMacroSnapshot = (indicators = [], capturedAt = new Date()) => {
  const captureTime = capturedAt instanceof Date ? capturedAt : new Date(capturedAt);
  const fields = indicators.map((indicator) => {
    const value = finiteNumber(indicator.value);
    const effectiveTime = indicator.effectiveAvailableAt ? new Date(indicator.effectiveAvailableAt) : null;
    let status = 'AVAILABLE';
    if (value === null) status = 'MISSING';
    else if (!indicator.period || !indicator.publishedAt || !effectiveTime || Number.isNaN(effectiveTime.getTime())) status = 'INVALID';
    else if (effectiveTime > captureTime) status = 'INVALID';
    else if (indicator.expectedLatestPeriod && indicator.period !== indicator.expectedLatestPeriod) status = 'STALE';
    return { ...indicator, value, capturedAt: captureTime.toISOString(), status };
  });
  const availableCount = fields.filter(field => field.status === 'AVAILABLE').length;
  return { fields, domainStatus: availableCount === fields.length && fields.length > 0 ? 'READY' : availableCount > 0 ? 'DEGRADED' : 'FAILED' };
};

