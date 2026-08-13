// 基金相关性必须基于日期对齐后的同区间收益率
import { describe, expect, it, vi } from 'vitest';

// ---
import { calculatePearsonCorrelation } from '../utils/ai/metrics/risk';
import { buildAlignedReturnSeries } from '../utils/ai/metrics/series';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

const dates = Array.from({ length: 30 }, (_, index) => `2026-07-${String(index + 1).padStart(2, '0')}`);
const levelsFromReturns = (initial, returns) => {
  const levels = [initial];
  for (const value of returns) levels.push(levels.at(-1) * (1 + value));
  return levels;
};
const asSeries = levels => levels.map((value, index) => ({ date: dates[index], value }));
const asNavPayload = levels => ({
  Data: {
    LSJZList: levels.map((value, index) => ({ FSRQ: dates[index], DWJZ: String(value) })).reverse(),
  },
});
const fundProfile = (code, name) => ({
  data: {
    fd_name: name,
    fd_code: code,
    type_desc: '混合型',
    manager_name: '基金经理',
    fund_derived: { unit_nav: '1.0', nav_grl1m: '1', nav_grl3m: '2', nav_grl6m: '3', nav_grl1y: '4', nav_grl3y: '5' },
    fund_rates: { subscribe_rate: '1.5', subscribe_discount: '0.1' },
  },
});

describe('fund return correlation', () => {
  it('returns +1 and -1 for identical and inverse aligned return vectors', () => {
    const left = asSeries(levelsFromReturns(100, [0.01, 0.02, -0.01, 0.03]));
    const same = asSeries(levelsFromReturns(200, [0.01, 0.02, -0.01, 0.03]));
    const inverse = asSeries(levelsFromReturns(200, [-0.01, -0.02, 0.01, -0.03]));

    const positive = calculatePearsonCorrelation(buildAlignedReturnSeries(left, same, { minSamples: 4 }), { minSamples: 4 });
    const negative = calculatePearsonCorrelation(buildAlignedReturnSeries(left, inverse, { minSamples: 4 }), { minSamples: 4 });

    expect(positive).toMatchObject({ status: 'READY', value: 1, sampleSize: 4 });
    expect(negative.value).toBeCloseTo(-1, 3);
  });

  it('degrades rather than correlating mismatched dates or short samples', () => {
    const left = asSeries(levelsFromReturns(100, [0.01, 0.02, 0.03]));
    const wrongDates = [
      { date: '2026-08-01', value: 200 },
      { date: '2026-08-02', value: 202 },
      { date: '2026-08-03', value: 204 },
    ];

    const nonOverlap = calculatePearsonCorrelation(buildAlignedReturnSeries(left, wrongDates, { minSamples: 2 }), { minSamples: 2 });
    const tooShort = calculatePearsonCorrelation(buildAlignedReturnSeries(left, left, { minSamples: 20 }), { minSamples: 20 });

    expect(nonOverlap).toMatchObject({ status: 'MISSING', reason: 'NO_OVERLAPPING_DATES' });
    expect(tooShort).toMatchObject({ status: 'MISSING', reason: 'INSUFFICIENT_SAMPLES' });
  });

  it('restores the comparison matrix only when the handler has enough aligned returns', async () => {
    const returns = Array.from({ length: 29 }, (_, index) => (index % 3 === 0 ? 0.01 : index % 3 === 1 ? -0.005 : 0.002));
    const firstLevels = levelsFromReturns(1, returns);
    const secondLevels = levelsFromReturns(2, returns);
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => {
      if (url.includes('danjuanfunds.com/djapi/fund/000001')) return { json: async () => fundProfile('000001', '基金甲') };
      if (url.includes('danjuanfunds.com/djapi/fund/000002')) return { json: async () => fundProfile('000002', '基金乙') };
      if (url.includes('fundCode=000001')) return { json: async () => asNavPayload(firstLevels) };
      if (url.includes('fundCode=000002')) return { json: async () => asNavPayload(secondLevels) };
      throw new Error(`unexpected URL: ${url}`);
    }));

    const result = await HANDLER_MAP.get('get_fund_comparison')({
      args: { fundCodes: ['000001', '000002'] },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(result.output).toContain('【日期对齐收益率相关性矩阵】');
    expect(result.output).toContain('样本=29');
    expect(result.output).toMatch(/000001.*1\.000/);
    expect(result.output).not.toContain('NAV 水平或数组位置对齐');
  });

  it('does not emit a precise diagonal when a fund lacks the minimum return sample', async () => {
    const shortLevels = levelsFromReturns(1, [0.01, 0.02, -0.01]);
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => {
      if (url.includes('danjuanfunds.com/djapi/fund/000001')) return { json: async () => fundProfile('000001', '基金甲') };
      if (url.includes('danjuanfunds.com/djapi/fund/000002')) return { json: async () => fundProfile('000002', '基金乙') };
      return { json: async () => asNavPayload(shortLevels) };
    }));

    const result = await HANDLER_MAP.get('get_fund_comparison')({
      args: { fundCodes: ['000001', '000002'] },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
    });

    expect(result.output).toContain('MISSING(INSUFFICIENT_SAMPLES,样本=3)');
    expect(result.output).not.toContain('1.000 (样本=3)');
  });
});
