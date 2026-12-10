// AI 金融指标的日期规范化、同日对齐与收益率序列公共函数测试
import { describe, expect, it } from 'vitest';

// ---
import {
  alignPriceSeriesByDate,
  buildAlignedReturnSeries,
  normalizePriceSeries,
  priceLevelsToReturns,
} from '../utils/ai/metrics/series';

describe('AI dated series primitives', () => {
  it('normalizes trading dates, sorting, duplicates, and invalid price levels', () => {
    const result = normalizePriceSeries([
      { date: '2026-01-03', value: 103 },
      { date: '2026-01-01', value: 100 },
      { date: '2026-01-02', value: 101 },
      { date: '2026-01-02', value: 102 },
      { date: 'bad-date', value: 999 },
      { date: '2026-01-04', value: 'not-a-number' },
      { date: '2026-01-05', value: 0 },
      { date: '2026-01-06', value: -1 },
    ], { minSamples: 3 });

    expect(result.status).toBe('DEGRADED');
    expect(result.points).toEqual([
      { date: '2026-01-01', value: 100 },
      { date: '2026-01-02', value: 102 },
      { date: '2026-01-03', value: 103 },
    ]);
    expect(result.qualityFlags).toEqual(expect.arrayContaining([
      'DUPLICATE_DATE',
      'INVALID_DATE',
      'NON_NUMERIC_VALUE',
      'NON_POSITIVE_PRICE',
    ]));
  });

  it('uses the Asia/Shanghai trading date for timestamp observations', () => {
    const result = normalizePriceSeries([
      { date: '2026-01-01T15:59:59.000Z', value: 100 },
      { date: '2026-01-01T16:00:00.000Z', value: 101 },
    ], { minSamples: 2 });

    expect(result.points.map(point => point.date)).toEqual(['2026-01-01', '2026-01-02']);
  });

  it('rejects impossible calendar dates instead of normalizing them forward', () => {
    const result = normalizePriceSeries([
      { date: '2026-02-30', value: 100 },
      { date: '2026-03-02', value: 101 },
    ], { minSamples: 1 });

    expect(result.points).toEqual([{ date: '2026-03-02', value: 101 }]);
    expect(result.qualityFlags).toContain('INVALID_DATE');
  });

  it('inner-joins price levels by trading date instead of array position', () => {
    const result = alignPriceSeriesByDate(
      [
        { date: '2026-01-03', value: 103 },
        { date: '2026-01-01', value: 100 },
        { date: '2026-01-02', value: 101 },
      ],
      [
        { date: '2026-01-01', value: 200 },
        { date: '2026-01-03', value: 206 },
        { date: '2026-01-04', value: 208 },
      ],
      { minSamples: 2 },
    );

    expect(result.status).toBe('READY');
    expect(result.points).toEqual([
      { date: '2026-01-01', left: 100, right: 200 },
      { date: '2026-01-03', left: 103, right: 206 },
    ]);
  });

  it('converts positive price levels to interval returns', () => {
    const result = priceLevelsToReturns([
      { date: '2026-01-01', value: 100 },
      { date: '2026-01-02', value: 110 },
      { date: '2026-01-03', value: 99 },
    ], { minSamples: 2 });

    expect(result.status).toBe('READY');
    expect(result.points).toEqual([
      { date: '2026-01-02', value: 0.1 },
      { date: '2026-01-03', value: -0.1 },
    ]);
  });

  it('builds returns only after price levels share the same dates', () => {
    const result = buildAlignedReturnSeries(
      [
        { date: '2026-01-01', value: 100 },
        { date: '2026-01-02', value: 110 },
        { date: '2026-01-03', value: 121 },
      ],
      [
        { date: '2026-01-01', value: 200 },
        { date: '2026-01-03', value: 220 },
      ],
      { minSamples: 1 },
    );

    expect(result.points).toEqual([
      { date: '2026-01-03', left: 0.21, right: 0.1 },
    ]);
  });

  it('returns structured MISSING for non-overlap and insufficient samples', () => {
    const nonOverlap = buildAlignedReturnSeries(
      [{ date: '2026-01-01', value: 100 }, { date: '2026-01-02', value: 101 }],
      [{ date: '2026-02-01', value: 200 }, { date: '2026-02-02', value: 201 }],
      { minSamples: 1 },
    );
    const tooShort = priceLevelsToReturns(
      [{ date: '2026-01-01', value: 100 }, { date: '2026-01-02', value: 101 }],
      { minSamples: 2 },
    );

    expect(nonOverlap).toMatchObject({ status: 'MISSING', sampleSize: 0, reason: 'NO_OVERLAPPING_DATES' });
    expect(tooShort).toMatchObject({ status: 'MISSING', sampleSize: 1, reason: 'INSUFFICIENT_SAMPLES' });
  });
});
