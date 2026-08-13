// Sharpe 指标的频率、无风险利率和样本标准差口径测试
import { describe, expect, it } from 'vitest';

// ---
import { calculateAnnualizedSharpe } from '../utils/ai/metrics/risk';

describe('annualized Sharpe metric', () => {
  it('uses daily frequency, compounded risk-free conversion, and sample standard deviation', () => {
    const returns = [0.01, -0.005, 0.012, -0.002, 0.008].map((value, index) => ({
      date: `2026-01-0${index + 1}`,
      value,
    }));
    const result = calculateAnnualizedSharpe(returns, {
      minSamples: 5,
      periodsPerYear: 252,
      annualRiskFreeRate: 0.02,
    });

    const periodicRiskFree = Math.pow(1.02, 1 / 252) - 1;
    const excess = returns.map(point => point.value - periodicRiskFree);
    const mean = excess.reduce((sum, value) => sum + value, 0) / excess.length;
    const sampleVariance = excess.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / (excess.length - 1);
    const expected = (mean / Math.sqrt(sampleVariance)) * Math.sqrt(252);

    expect(result.status).toBe('READY');
    expect(result.value).toBeCloseTo(expected, 10);
    expect(result).toMatchObject({
      sampleSize: 5,
      frequency: 'DAILY',
      periodsPerYear: 252,
      annualRiskFreeRate: 0.02,
      standardDeviation: 'SAMPLE',
    });
  });

  it('returns MISSING for short samples, zero variance, and invalid parameters', () => {
    const short = calculateAnnualizedSharpe([{ date: '2026-01-01', value: 0.01 }], { minSamples: 2 });
    const zeroVariance = calculateAnnualizedSharpe([
      { date: '2026-01-01', value: 0.01 },
      { date: '2026-01-02', value: 0.01 },
      { date: '2026-01-03', value: 0.01 },
    ], { minSamples: 3 });
    const invalidFrequency = calculateAnnualizedSharpe([
      { date: '2026-01-01', value: 0.01 },
      { date: '2026-01-02', value: 0.02 },
    ], { minSamples: 2, periodsPerYear: 0 });

    expect(short).toMatchObject({ status: 'MISSING', reason: 'INSUFFICIENT_SAMPLES' });
    expect(zeroVariance).toMatchObject({ status: 'MISSING', reason: 'ZERO_VARIANCE' });
    expect(invalidFrequency).toMatchObject({ status: 'MISSING', reason: 'INVALID_METRIC_PARAMETERS' });
  });
});
