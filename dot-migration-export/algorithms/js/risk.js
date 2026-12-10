// AI 基金分析共用的相关性、Sharpe、基准风险与回撤纯计算函数
import { buildAlignedReturnSeries, normalizePriceSeries } from './series.js';

const STANDARD_DEVIATION_EPSILON = 1e-12;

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
  if (standardDeviation <= STANDARD_DEVIATION_EPSILON) {
    return missing('ZERO_VARIANCE', points.length, { ...metadata, periodicRiskFreeRate });
  }

  return {
    status: input?.status === 'DEGRADED' || points.length !== rawPoints.length ? 'DEGRADED' : 'READY',
    reason: points.length !== rawPoints.length ? 'INVALID_RETURNS_REMOVED' : (input?.reason || null),
    sampleSize: points.length,
    value: (meanExcessReturn / standardDeviation) * Math.sqrt(periodsPerYear),
    periodicRiskFreeRate,
    ...metadata,
  };
};

export const calculateMaxDrawdown = input => {
  const normalized = normalizePriceSeries(input, { minSamples: 1 });
  const points = normalized.points;
  if (points.length === 0) return missing('INSUFFICIENT_SAMPLES', 0, { maxDrawdown: null });

  let peak = points[0];
  let drawdownPeak = points[0];
  let trough = points[0];
  let troughIndex = 0;
  let maxDrawdown = 0;
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    if (point.value > peak.value) peak = point;
    const drawdown = (peak.value - point.value) / peak.value;
    if (drawdown > maxDrawdown) {
      maxDrawdown = drawdown;
      drawdownPeak = peak;
      trough = point;
      troughIndex = index;
    }
  }

  let recoveryDate = maxDrawdown === 0 ? drawdownPeak.date : null;
  let recoveryTradingDays = maxDrawdown === 0 ? 0 : null;
  if (maxDrawdown > 0) {
    for (let index = troughIndex + 1; index < points.length; index += 1) {
      if (points[index].value >= drawdownPeak.value) {
        recoveryDate = points[index].date;
        recoveryTradingDays = index - troughIndex;
        break;
      }
    }
  }

  const unrecovered = maxDrawdown > 0 && recoveryDate == null;
  return {
    status: unrecovered || normalized.status === 'DEGRADED' ? 'DEGRADED' : 'READY',
    reason: unrecovered ? 'UNRECOVERED_DRAWDOWN' : normalized.reason,
    sampleSize: points.length,
    maxDrawdown,
    peakDate: drawdownPeak.date,
    troughDate: trough.date,
    recoveryDate,
    recoveryTradingDays,
    qualityFlags: normalized.qualityFlags,
    asOf: normalized.asOf,
    method: 'HISTORICAL_PEAK_TO_TROUGH',
  };
};

export const calculateBenchmarkRiskMetrics = (fundPrices, benchmarkPrices, {
  minSamples = 20,
  periodsPerYear = 252,
  annualRiskFreeRate = 0.02,
} = {}) => {
  const aligned = buildAlignedReturnSeries(fundPrices, benchmarkPrices, { minSamples });
  if (aligned.status === 'MISSING') {
    return missing(aligned.reason, aligned.sampleSize, {
      method: 'DATE_ALIGNED_INTERVAL_RETURNS',
      drawdown: calculateMaxDrawdown(fundPrices),
    });
  }

  const points = aligned.points;
  const fundReturns = points.map(point => point.left);
  const benchmarkReturns = points.map(point => point.right);
  const fundMean = fundReturns.reduce((sum, value) => sum + value, 0) / points.length;
  const benchmarkMean = benchmarkReturns.reduce((sum, value) => sum + value, 0) / points.length;
  const benchmarkVariance = benchmarkReturns.reduce(
    (sum, value) => sum + ((value - benchmarkMean) ** 2),
    0,
  ) / (points.length - 1);
  if (benchmarkVariance === 0) {
    return missing('ZERO_BENCHMARK_VARIANCE', points.length, {
      method: 'DATE_ALIGNED_INTERVAL_RETURNS',
      drawdown: calculateMaxDrawdown(fundPrices),
    });
  }

  const covariance = points.reduce(
    (sum, point) => sum + ((point.left - fundMean) * (point.right - benchmarkMean)),
    0,
  ) / (points.length - 1);
  const beta = covariance / benchmarkVariance;
  const periodicRiskFreeRate = ((1 + annualRiskFreeRate) ** (1 / periodsPerYear)) - 1;
  const dailyAlpha = (fundMean - periodicRiskFreeRate) - beta * (benchmarkMean - periodicRiskFreeRate);
  const excessReturns = points.map(point => point.left - point.right);
  const trackingErrorAnnualized = sampleStandardDeviation(excessReturns) * Math.sqrt(periodsPerYear);
  const downsideRiskAnnualized = Math.sqrt(
    fundReturns.reduce((sum, value) => sum + (Math.min(value - periodicRiskFreeRate, 0) ** 2), 0) / fundReturns.length,
  ) * Math.sqrt(periodsPerYear);
  const sharpe = calculateAnnualizedSharpe(
    points.map(point => ({ date: point.date, value: point.left })),
    { minSamples, periodsPerYear, annualRiskFreeRate },
  );
  const drawdown = calculateMaxDrawdown(fundPrices);

  if (sharpe.status === 'MISSING') {
    return missing(sharpe.reason, points.length, {
      asOf: aligned.asOf,
      sharpe,
      drawdown,
      periodsPerYear,
      annualRiskFreeRate,
      method: 'DATE_ALIGNED_INTERVAL_RETURNS',
    });
  }

  return {
    status: aligned.status === 'DEGRADED' || drawdown.status === 'DEGRADED' || sharpe.status === 'DEGRADED'
      ? 'DEGRADED'
      : 'READY',
    reason: aligned.reason || drawdown.reason || sharpe.reason || null,
    qualityFlags: [...new Set([
      ...(aligned.qualityFlags || []),
      ...(drawdown.qualityFlags || []),
      ...(sharpe.qualityFlags || []),
    ])],
    sampleSize: points.length,
    asOf: aligned.asOf,
    beta,
    alphaAnnualized: dailyAlpha * periodsPerYear,
    downsideRiskAnnualized,
    trackingErrorAnnualized,
    sharpe,
    drawdown,
    periodsPerYear,
    annualRiskFreeRate,
    method: 'DATE_ALIGNED_INTERVAL_RETURNS',
  };
};
