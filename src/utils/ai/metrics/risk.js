// AI 基金分析共用的相关性与 Sharpe 纯计算函数
const missing = (reason, sampleSize = 0, extra = {}) => ({
  status: 'MISSING',
  reason,
  sampleSize,
  value: null,
  ...extra,
});

const sampleStandardDeviation = values => {
  if (values.length < 2) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / (values.length - 1);
  return Math.sqrt(variance);
};

export const calculatePearsonCorrelation = (alignedSeries, { minSamples = 20 } = {}) => {
  if (alignedSeries?.status === 'MISSING') {
    return missing(alignedSeries.reason || 'INSUFFICIENT_SAMPLES', alignedSeries.sampleSize || 0);
  }
  const points = (alignedSeries?.points || []).filter(point => Number.isFinite(point.left) && Number.isFinite(point.right));
  if (points.length < minSamples) return missing('INSUFFICIENT_SAMPLES', points.length);

  const leftMean = points.reduce((sum, point) => sum + point.left, 0) / points.length;
  const rightMean = points.reduce((sum, point) => sum + point.right, 0) / points.length;
  let covariance = 0;
  let leftSquares = 0;
  let rightSquares = 0;
  for (const point of points) {
    const leftDelta = point.left - leftMean;
    const rightDelta = point.right - rightMean;
    covariance += leftDelta * rightDelta;
    leftSquares += leftDelta ** 2;
    rightSquares += rightDelta ** 2;
  }
  if (leftSquares === 0 || rightSquares === 0) return missing('ZERO_VARIANCE', points.length);
  const rawValue = covariance / Math.sqrt(leftSquares * rightSquares);
  const value = Math.round(Math.max(-1, Math.min(1, rawValue)) * 1e6) / 1e6;
  return {
    status: alignedSeries.status === 'DEGRADED' ? 'DEGRADED' : 'READY',
    reason: alignedSeries.status === 'DEGRADED' ? alignedSeries.reason : null,
    sampleSize: points.length,
    value,
    asOf: alignedSeries.asOf || points.at(-1)?.date || null,
    method: 'PEARSON_ON_DATE_ALIGNED_RETURNS',
  };
};

export const calculateAnnualizedSharpe = (input, {
  minSamples = 20,
  periodsPerYear = 252,
  annualRiskFreeRate = 0.02,
} = {}) => {
  const metadata = {
    frequency: 'DAILY',
    periodsPerYear,
    annualRiskFreeRate,
    standardDeviation: 'SAMPLE',
  };
  if (!Number.isFinite(periodsPerYear) || periodsPerYear <= 0
    || !Number.isFinite(annualRiskFreeRate) || annualRiskFreeRate <= -1) {
    return missing('INVALID_METRIC_PARAMETERS', 0, metadata);
  }

  const rawPoints = Array.isArray(input) ? input : (input?.points || []);
  const points = rawPoints.filter(point => Number.isFinite(point?.value));
  if (points.length < minSamples) return missing('INSUFFICIENT_SAMPLES', points.length, metadata);

  const periodicRiskFreeRate = ((1 + annualRiskFreeRate) ** (1 / periodsPerYear)) - 1;
  const excessReturns = points.map(point => point.value - periodicRiskFreeRate);
  const meanExcessReturn = excessReturns.reduce((sum, value) => sum + value, 0) / excessReturns.length;
  const standardDeviation = sampleStandardDeviation(excessReturns);
  if (standardDeviation === 0) return missing('ZERO_VARIANCE', points.length, { ...metadata, periodicRiskFreeRate });

  return {
    status: input?.status === 'DEGRADED' || points.length !== rawPoints.length ? 'DEGRADED' : 'READY',
    reason: points.length !== rawPoints.length ? 'INVALID_RETURNS_REMOVED' : (input?.reason || null),
    sampleSize: points.length,
    value: (meanExcessReturn / standardDeviation) * Math.sqrt(periodsPerYear),
    periodicRiskFreeRate,
    ...metadata,
  };
};
