// 基金风险指标的显式基准选择与兼容性合同测试
import { describe, expect, it, vi } from 'vitest';

// ---
import { resolveFundBenchmark } from '../utils/ai/benchmark-contract';
import { defineTools } from '../utils/ai/tools-definitions';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

const explicitBenchmark = {
  code: 'sh000300',
  market: 'CN',
  currency: 'CNY',
  priceType: 'TOTAL_RETURN_INDEX',
};

describe('fund benchmark contract', () => {
  it('accepts a complete explicit benchmark compatible with trusted fund metadata', () => {
    const result = resolveFundBenchmark({
      fundMetadata: { type: '股票型', market: 'CN', currency: 'CNY' },
      benchmark: explicitBenchmark,
    });

    expect(result).toMatchObject({ status: 'READY', benchmark: explicitBenchmark });
  });

  it.each([
    ['QDII', { type: 'QDII', market: 'US', currency: 'USD' }],
    ['商品', { type: '商品型', market: 'GLOBAL', currency: 'USD' }],
    ['债券', { type: '债券型', market: 'CN', currency: 'CNY' }],
    ['混合', { type: '混合型' }],
  ])('does not default %s funds to an A-share broad index', (_, fundMetadata) => {
    const result = resolveFundBenchmark({ fundMetadata });

    expect(result).toMatchObject({ status: 'MISSING', reason: 'MISSING_BENCHMARK' });
    expect(result.benchmark).toBeNull();
  });

  it('rejects incomplete or incompatible explicit benchmarks', () => {
    const incomplete = resolveFundBenchmark({
      fundMetadata: { type: '股票型', market: 'CN', currency: 'CNY' },
      benchmark: { code: 'sh000300' },
    });
    const wrongCurrency = resolveFundBenchmark({
      fundMetadata: { type: 'QDII', market: 'US', currency: 'USD' },
      benchmark: explicitBenchmark,
    });

    expect(incomplete).toMatchObject({ status: 'MISSING', reason: 'MISSING_BENCHMARK_FIELDS' });
    expect(wrongCurrency).toMatchObject({ status: 'MISSING', reason: 'INCOMPATIBLE_BENCHMARK' });
  });

  it('does not claim compatibility when trusted fund market or currency metadata is missing', () => {
    const result = resolveFundBenchmark({
      fundMetadata: { type: 'QDII' },
      benchmark: explicitBenchmark,
    });

    expect(result).toMatchObject({ status: 'MISSING', reason: 'MISSING_FUND_COMPATIBILITY_METADATA' });
  });

  it.each([
    ['QDII', { type: 'QDII型', market: 'CN', currency: 'CNY' }],
    ['商品', { type: '商品型', market: 'CN', currency: 'CNY' }],
    ['债券', { type: '债券型', market: 'CN', currency: 'CNY' }],
    ['货币', { type: '货币型', market: 'CN', currency: 'CNY' }],
  ])('rejects an A-share benchmark for a trusted %s fund even when domicile metadata is CN/CNY', (_, fundMetadata) => {
    const result = resolveFundBenchmark({ fundMetadata, benchmark: explicitBenchmark });

    expect(result).toMatchObject({ status: 'MISSING', reason: 'INCOMPATIBLE_FUND_EXPOSURE' });
    expect(result.benchmark).toBeNull();
  });

  it('requires all benchmark fields in the risk tool definition', () => {
    const riskTool = defineTools({}).find(tool => tool.function.name === 'get_fund_risk_metrics');
    const benchmarkSchema = riskTool.function.parameters.properties.benchmark;

    expect(benchmarkSchema.type).toBe('object');
    expect(benchmarkSchema.required).toEqual(['code', 'market', 'currency', 'priceType']);
    expect(benchmarkSchema.properties.priceType.enum).toContain('TOTAL_RETURN_INDEX');
    expect(riskTool.function.parameters.properties.fundMetadata).toBeUndefined();
  });

  it('returns MISSING_BENCHMARK without calling the network when the handler lacks an explicit contract', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_fund_risk_metrics')({
      args: { fundCode: '000001', fundMetadata: { type: '混合型' } },
      settings: {},
    });

    expect(result.output).toContain('MISSING_BENCHMARK');
    expect(result.output).toContain('代码、市场、币种和价格类型');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('ignores model-supplied fund metadata when the application has no trusted compatibility record', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_fund_risk_metrics')({
      args: {
        fundCode: '000001',
        fundMetadata: { type: '股票型', market: 'CN', currency: 'CNY' },
        benchmark: explicitBenchmark,
      },
      settings: {},
      portfolioStats: { computedFundsWithMetrics: [] },
    });

    expect(result.output).toContain('MISSING_FUND_COMPATIBILITY_METADATA');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
