// 基金风险指标的代理解包、日期对齐、回撤与降级合同测试
import { afterEach, describe, expect, it, vi } from 'vitest';

// ---
import { calculateBenchmarkRiskMetrics, calculateMaxDrawdown } from '../utils/ai/metrics/risk';
import { HANDLER_MAP } from '../utils/ai/tools/handlers';

const benchmark = { code: 'sh000300', market: 'CN', currency: 'CNY', priceType: 'PRICE_INDEX' };
const fundMetadata = { type: '股票型', market: 'CN', currency: 'CNY' };
const dates = Array.from({ length: 31 }, (_, index) => `2026-07-${String(index + 1).padStart(2, '0')}`);
const levelsFromReturns = (initial, returns) => {
  const levels = [initial];
  for (const value of returns) levels.push(levels.at(-1) * (1 + value));
  return levels;
};
const fundPayload = levels => ({ Data: { LSJZList: levels.map((value, index) => ({ FSRQ: dates[index], DWJZ: String(value) })).reverse() } });
const benchmarkPayload = levels => ({ data: { sh000300: { day: levels.map((value, index) => [dates[index], String(value), String(value), String(value), String(value), '1000']) } } });
const portfolioStatsFor = (metadata = fundMetadata) => ({
  computedFundsWithMetrics: [{ fundCode: '000001', riskBenchmarkMetadata: metadata }],
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('fund benchmarked risk metrics', () => {
  it('calculates beta, alpha, downside risk, tracking error, Sharpe, and recovered drawdown from aligned dates', () => {
    const benchmarkReturns = Array.from({ length: 30 }, (_, index) => (index % 2 === 0 ? 0.01 : -0.005));
    const fundReturns = benchmarkReturns.map(value => value * 1.5 + 0.001);
    const result = calculateBenchmarkRiskMetrics(
      levelsFromReturns(1, fundReturns).map((value, index) => ({ date: dates[index], value })),
      levelsFromReturns(100, benchmarkReturns).map((value, index) => ({ date: dates[index], value })),
      { minSamples: 20, periodsPerYear: 252, annualRiskFreeRate: 0.02 },
    );

    expect(result.status).toBe('READY');
    expect(result.beta).toBeCloseTo(1.5, 10);
    expect(result.alphaAnnualized).toBeGreaterThan(0);
    expect(result.downsideRiskAnnualized).toBeGreaterThan(0);
    expect(result.trackingErrorAnnualized).toBeGreaterThan(0);
    expect(result.sharpe.status).toBe('READY');
    expect(result.sampleSize).toBe(30);
  });

  it('calculates peak-to-trough drawdown and waits for the prior peak to recover', () => {
    const recovered = calculateMaxDrawdown([
      { date: '2026-01-01', value: 100 },
      { date: '2026-01-02', value: 120 },
      { date: '2026-01-03', value: 90 },
      { date: '2026-01-04', value: 119 },
      { date: '2026-01-05', value: 120 },
    ]);
    const unrecovered = calculateMaxDrawdown([
      { date: '2026-01-01', value: 100 },
      { date: '2026-01-02', value: 80 },
      { date: '2026-01-03', value: 90 },
      { date: '2026-01-03', value: 95 },
    ]);
    const flat = calculateMaxDrawdown([{ date: '2026-01-01', value: 100 }]);

    expect(recovered).toMatchObject({
      status: 'READY',
      maxDrawdown: 0.25,
      peakDate: '2026-01-02',
      troughDate: '2026-01-03',
      recoveryDate: '2026-01-05',
      recoveryTradingDays: 2,
    });
    expect(unrecovered).toMatchObject({ status: 'DEGRADED', recoveryDate: null, recoveryTradingDays: null });
    expect(unrecovered.qualityFlags).toContain('DUPLICATE_DATE');
    expect(flat).toMatchObject({ status: 'READY', maxDrawdown: 0, peakDate: '2026-01-01', troughDate: '2026-01-01', recoveryDate: '2026-01-01', recoveryTradingDays: 0 });
  });

  it('unwraps proxy responses and returns handler metrics with method metadata', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-01T08:00:00.000Z'));
    const benchmarkReturns = Array.from({ length: 30 }, (_, index) => (index % 2 === 0 ? 0.008 : -0.004));
    const fundReturns = benchmarkReturns.map(value => value * 1.2 + 0.0005);
    const fundBody = fundPayload(levelsFromReturns(1, fundReturns));
    const benchmarkBody = benchmarkPayload(levelsFromReturns(100, benchmarkReturns));
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      json: async () => ({ contents: JSON.stringify(url.includes('eastmoney.com') ? fundBody : benchmarkBody) }),
    })));

    const result = await HANDLER_MAP.get('get_fund_risk_metrics')({
      args: { fundCode: '000001', fundMetadata, benchmark },
      settings: { proxyMode: 'allorigins' },
      portfolioStats: portfolioStatsFor(),
    });

    expect(result.output).toContain('状态：READY');
    expect(result.output).toContain('方法：同日价格内连接→区间收益率');
    expect(result.output).toContain('Beta:');
    expect(result.output).toContain('Alpha(年化):');
    expect(result.output).toContain('Sharpe(日频,252年化,样本标准差):');
    expect(result.output).toContain('样本数: 30');
    expect(result.evidence).toHaveLength(3);
    expect(result.evidence.slice(0, 2).every(item => item.rawOrDerived === 'RAW')).toBe(true);
    expect(result.evidence[2]).toMatchObject({
      status: 'READY', contractState: 'STRUCTURED', rawOrDerived: 'DERIVED',
      methodVersion: 'benchmark-risk.v1',
    });
    expect(result.evidence.every(item => item.effectiveAvailableAt === '2026-08-01T08:00:00.000Z')).toBe(true);
    expect(result.evidence.every(item => item.staleAfter === '2026-08-04T07:00:00.000Z')).toBe(true);
    expect(result.evidence[2].inputRefs).toHaveLength(2);
  });

  it('rotates both fund and benchmark requests when the first CORS proxy fails', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-01T08:00:00.000Z'));
    const returns = Array.from({ length: 30 }, (_, index) => (index % 2 === 0 ? 0.008 : -0.004));
    const fundBody = fundPayload(levelsFromReturns(1, returns));
    const benchmarkBody = benchmarkPayload(levelsFromReturns(100, returns));
    const fetchSpy = vi.fn().mockImplementation(async url => {
      if (url.includes('allorigins.win/get')) return { ok: false, status: 502 };
      const decoded = decodeURIComponent(url);
      return {
        ok: true,
        json: async () => (decoded.includes('eastmoney.com') ? fundBody : benchmarkBody),
      };
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await HANDLER_MAP.get('get_fund_risk_metrics')({
      args: { fundCode: '000001', fundMetadata, benchmark },
      settings: { proxyMode: 'allorigins' },
      portfolioStats: portfolioStatsFor(),
    });

    expect(result.output).toContain('状态：READY');
    expect(fetchSpy.mock.calls.filter(([url]) => url.includes('corsproxy.io')).length).toBe(2);
  });

  it('does not keep risk metrics READY at the observed-date staleAfter boundary', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-04T07:00:00.000Z'));
    const returns = Array.from({ length: 30 }, (_, index) => (index % 2 === 0 ? 0.008 : -0.004));
    const fundBody = fundPayload(levelsFromReturns(1, returns));
    const benchmarkBody = benchmarkPayload(levelsFromReturns(100, returns));
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      json: async () => (url.includes('eastmoney.com') ? fundBody : benchmarkBody),
    })));

    const result = await HANDLER_MAP.get('get_fund_risk_metrics')({
      args: { fundCode: '000001', fundMetadata, benchmark },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
      portfolioStats: portfolioStatsFor(),
    });

    expect(result.output).not.toContain('状态：READY');
    expect(result.evidence.every(item => item.status === 'STALE')).toBe(true);
  });

  it('returns structured MISSING for empty responses, short samples, and unsupported benchmark sources', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ contents: '' }) }));
    const empty = await HANDLER_MAP.get('get_fund_risk_metrics')({
      args: { fundCode: '000001', fundMetadata, benchmark },
      settings: { proxyMode: 'allorigins' },
      portfolioStats: portfolioStatsFor(),
    });
    const short = calculateBenchmarkRiskMetrics(
      [{ date: '2026-01-01', value: 1 }, { date: '2026-01-02', value: 1.01 }],
      [{ date: '2026-01-01', value: 100 }, { date: '2026-01-02', value: 101 }],
      { minSamples: 20 },
    );
    const unsupported = await HANDLER_MAP.get('get_fund_risk_metrics')({
      args: {
        fundCode: '000001',
        fundMetadata: { type: 'QDII', market: 'US', currency: 'USD' },
        benchmark: { code: 'SPX', market: 'US', currency: 'USD', priceType: 'TOTAL_RETURN_INDEX' },
      },
      settings: {},
      portfolioStats: portfolioStatsFor({ type: 'QDII', market: 'US', currency: 'USD' }),
    });

    expect(empty.output).toContain('MISSING_SOURCE_DATA');
    expect(short).toMatchObject({ status: 'MISSING', reason: 'INSUFFICIENT_SAMPLES' });
    expect(unsupported.output).toContain('MISSING_BENCHMARK_SOURCE');
  });

  it('propagates a missing Sharpe result instead of formatting null as a number', async () => {
    const constantFundReturns = Array.from({ length: 30 }, () => 0.001);
    const varyingBenchmarkReturns = Array.from({ length: 30 }, (_, index) => (index % 2 === 0 ? 0.008 : -0.004));
    const fundBody = fundPayload(levelsFromReturns(1, constantFundReturns));
    const benchmarkBody = benchmarkPayload(levelsFromReturns(100, varyingBenchmarkReturns));
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      json: async () => (url.includes('eastmoney.com') ? fundBody : benchmarkBody),
    })));

    const metrics = calculateBenchmarkRiskMetrics(
      levelsFromReturns(1, constantFundReturns).map((value, index) => ({ date: dates[index], value })),
      levelsFromReturns(100, varyingBenchmarkReturns).map((value, index) => ({ date: dates[index], value })),
      { minSamples: 20 },
    );
    const result = await HANDLER_MAP.get('get_fund_risk_metrics')({
      args: { fundCode: '000001', fundMetadata, benchmark },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
      portfolioStats: portfolioStatsFor(),
    });

    expect(metrics).toMatchObject({ status: 'MISSING', reason: 'ZERO_VARIANCE' });
    expect(result.output).toContain('ZERO_VARIANCE');
    expect(result.output).not.toContain('MISSING_SOURCE_DATA');
  });

  it('requires adjusted qfq data for ETF price benchmarks', async () => {
    const returns = Array.from({ length: 30 }, (_, index) => (index % 2 === 0 ? 0.008 : -0.004));
    const fundBody = fundPayload(levelsFromReturns(1, returns));
    const rawOnlyBenchmark = benchmarkPayload(levelsFromReturns(100, returns));
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      json: async () => (url.includes('eastmoney.com') ? fundBody : rawOnlyBenchmark),
    })));

    const result = await HANDLER_MAP.get('get_fund_risk_metrics')({
      args: {
        fundCode: '000001',
        fundMetadata,
        benchmark: { ...benchmark, code: 'sh510300', priceType: 'ETF_PRICE' },
      },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
      portfolioStats: portfolioStatsFor(),
    });

    expect(result.output).toContain('MISSING_ADJUSTED_BENCHMARK_DATA');
    expect(result.output).toContain('qfqday');
  });

  it('fails closed when a source history contains malformed NAV or calendar dates', async () => {
    const returns = Array.from({ length: 30 }, (_, index) => (index % 2 === 0 ? 0.008 : -0.004));
    const malformedFund = fundPayload(levelsFromReturns(1, returns));
    malformedFund.Data.LSJZList[0].DWJZ = '1.01x';
    malformedFund.Data.LSJZList[1].FSRQ = '2026-02-30';
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async url => ({
      json: async () => (url.includes('eastmoney.com') ? malformedFund : benchmarkPayload(levelsFromReturns(100, returns))),
    })));

    const result = await HANDLER_MAP.get('get_fund_risk_metrics')({
      args: { fundCode: '000001', fundMetadata, benchmark },
      settings: { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url=' },
      portfolioStats: portfolioStatsFor(),
    });

    expect(result.output).toContain('INVALID_SOURCE_FIELDS');
    expect(result.output).not.toContain('鐘舵€侊細READY');
    expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0]).toMatchObject({ status: 'MISSING', reason: 'INVALID_SOURCE_FIELDS' });
  });
});
