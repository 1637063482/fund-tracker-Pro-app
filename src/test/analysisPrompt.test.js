// 单次分析 Prompt 证据与建议边界测试
import { beforeEach, describe, expect, it, vi } from 'vitest';

const coreSpies = vi.hoisted(() => ({
  orchestrator: vi.fn(),
  fetchSnapshot: vi.fn(),
  persistSnapshot: vi.fn(),
  tavily: vi.fn(),
}));

vi.mock('../utils/ai/orchestrator', () => ({
  orchestratorChat: coreSpies.orchestrator,
}));

vi.mock('../utils/ai/market-snapshot', () => ({
  fetchQuantitativeSnapshot: coreSpies.fetchSnapshot,
  persistQuantitativeSnapshot: coreSpies.persistSnapshot,
}));

vi.mock('../utils/ai/search-engines', () => ({
  fetchTavilySearch: coreSpies.tavily,
}));

vi.mock('../config/firebase', () => ({
  auth: { currentUser: null },
  appId: 'test-app',
  db: {},
}));

vi.mock('../config/featureFlags', () => ({
  ENABLE_AI_ANALYSIS_REGENERATION: true,
  assertAiAnalysisEnabled: vi.fn(),
}));

import { analyzeFundWithAI, analyzePortfolioWithAI } from '../utils/ai/core';
import { buildFundAnalysisPrompt, buildPortfolioAnalysisPrompt } from '../utils/ai/prompts/analysis';

const profile = {
  fd_name: '测试基金',
  type_desc: '混合型',
  sec_header_base_data: [],
  fund_derived: {},
};

const fund = {
  name: '测试基金',
  fundCode: '000001',
  netInvested: 1000,
  totalInvested: 1000,
  currentValue: 1050,
  profit: 50,
  transactions: [],
};

const portfolioStats = {
  overallXirr: 0.1,
  overallSimpleReturn: 0.05,
  alpha: 0.02,
  deviationAmount: 10,
  totalInvested: 1000,
  totalCurrentValue: 1050,
  totalProfit: 50,
  computedFundsWithMetrics: [],
  assetAllocationData: [],
};

describe('single-shot analysis evidence contract', () => {
  beforeEach(() => {
    coreSpies.orchestrator.mockReset().mockResolvedValue('report');
    coreSpies.fetchSnapshot.mockReset().mockResolvedValue({
      marketText: '数据截至=2026-08-12T09:30:00+08:00 | 抓取时间=2026-08-12T09:31:00+08:00',
      text: 'market snapshot',
      datasets: { market: { status: 'READY' } },
    });
    coreSpies.persistSnapshot.mockReset().mockResolvedValue({ persisted: false });
    coreSpies.tavily.mockReset().mockResolvedValue('');
  });

  it('labels evidence states and forbids false certainty or precise unsupported trade execution', () => {
    const prompt = buildFundAnalysisPrompt(
      fund,
      profile,
      { idleFunds: 500 },
      '数据截至=2026-08-12T09:30:00+08:00 | 抓取时间=2026-08-12T09:31:00+08:00',
      '',
    );

    expect(prompt).toContain('VERIFIED');
    expect(prompt).toContain('DERIVED');
    expect(prompt).toContain('STALE');
    expect(prompt).toContain('MISSING');
    expect(prompt).toContain('观察时间');
    expect(prompt).toContain('抓取时间');
    expect(prompt).toContain('本轮 single-shot 不调用工具');
    expect(prompt).toContain('条件式建议');
    expect(prompt).not.toMatch(/绝对真实|Ground Truth|交易执行引擎|明确到金额|确定买卖点/);
    expect(prompt).not.toContain('现价/净值低于多少');
  });

  it('does not promote derived fund profile metrics with unknown freshness to VERIFIED', () => {
    const prompt = buildFundAnalysisPrompt(fund, {
      ...profile,
      sec_header_base_data: [{ data_name: '最大回撤', data_value_str: '-12.34%' }],
      fund_derived: {
        srank_l1y: '12/100',
        srank_l3y: '30/100',
        yield_history: [{ name: '近1月', yield: '2.5' }],
      },
    }, {}, '数据截至=2026-08-12T09:30:00+08:00 | 抓取时间=2026-08-12T09:31:00+08:00', '');

    const verifiedSection = prompt.split('【VERIFIED｜调用方注入的基金资料原值】')[1]
      .split('【DERIVED + STALE｜基金资料指标】')[0];
    expect(verifiedSection).not.toMatch(/同类排名|最大回撤|阶段表现/);
    expect(prompt).toContain('【DERIVED + STALE｜基金资料指标】');
    expect(prompt).toContain('来源及更新时间未注入');
    expect(prompt).toContain('近1年同类排名：12/100');
    expect(prompt).toContain('最大回撤：-12.34%');
  });

  it('turns missing evidence into a data gap and does not authorize invented precision', () => {
    const prompt = buildPortfolioAnalysisPrompt({
      ...portfolioStats,
      computedFundsWithMetrics: [],
    }, {}, '', '');

    expect(prompt).toContain('MISSING');
    expect(prompt).toContain('数据缺口');
    expect(prompt).toContain('只能给出数据缺口和条件式建议');
    expect(prompt).toContain('空闲资金记录：MISSING元');
    expect(prompt).not.toMatch(/精确金额|确定买入|确定卖出|目标净值/);
  });

  it('passes a safe system contract to both core analysis entry points', async () => {
    await analyzeFundWithAI({ tavilyApiKey: '' }, fund, profile);
    await analyzePortfolioWithAI({ tavilyApiKey: '' }, portfolioStats, []);

    expect(coreSpies.orchestrator).toHaveBeenCalledTimes(2);
    for (const [input] of coreSpies.orchestrator.mock.calls) {
      expect(input.analysisSystem).not.toMatch(/Ground Truth|交易执行引擎|禁止质疑/);
      expect(input.analysisSystem).toMatch(/证据|条件式/);
    }
  });

  it('never requests web search for single-shot analysis even when the caller opts in', async () => {
    await analyzeFundWithAI({ tavilyApiKey: 'tavily-key' }, fund, profile);

    expect(coreSpies.tavily).not.toHaveBeenCalled();
    expect(coreSpies.orchestrator.mock.calls[0][0].useWebSearch).toBe(false);

    await analyzeFundWithAI({ tavilyApiKey: 'tavily-key' }, fund, profile, undefined, { useWebSearch: true });

    expect(coreSpies.tavily).not.toHaveBeenCalled();
    expect(coreSpies.orchestrator.mock.calls[1][0].useWebSearch).toBe(false);
  });

  it('does not inject legacy market values without evidence metadata', async () => {
    await analyzePortfolioWithAI({}, portfolioStats, [{
      name: 'legacy market quote',
      price: 123,
      change: 0,
      percent: null,
    }]);

    const analysisPrompt = coreSpies.orchestrator.mock.calls[0][0].analysisPrompt;
    expect(analysisPrompt).not.toContain('旧版基准行情补充');
    expect(analysisPrompt).not.toContain('legacy market quote');
    expect(analysisPrompt).not.toMatch(/legacy market quote:[^\n]*0\.00%/);
  });

  it('injects the formatted snapshot once instead of bypassing the evidence wrapper with raw marketText', async () => {
    coreSpies.fetchSnapshot.mockResolvedValue({
      marketText: 'RAW_MARKET_SUMMARY_SHOULD_NOT_BYPASS_CONTRACT',
      text: 'FORMATTED_QUANTITATIVE_SNAPSHOT',
      datasets: { market: { status: 'READY' } },
    });

    await analyzeFundWithAI({}, fund, profile);

    const analysisPrompt = coreSpies.orchestrator.mock.calls[0][0].analysisPrompt;
    expect(analysisPrompt).toContain('FORMATTED_QUANTITATIVE_SNAPSHOT');
    expect(analysisPrompt).not.toContain('RAW_MARKET_SUMMARY_SHOULD_NOT_BYPASS_CONTRACT');
  });

  it('blocks provider dispatch and exposes the market data status when the snapshot is degraded', async () => {
    coreSpies.fetchSnapshot.mockResolvedValue({
      marketText: 'market snapshot',
      text: 'market snapshot',
      datasets: {
        market: { status: 'DEGRADED', reason: 'quote fields are incomplete' },
      },
    });

    const fundError = await analyzeFundWithAI({}, fund, profile).catch(value => value);
    const portfolioError = await analyzePortfolioWithAI({}, portfolioStats, []).catch(value => value);

    expect(fundError).toMatchObject({ code: 'AI_MARKET_DATA_UNAVAILABLE', status: 'DEGRADED' });
    expect(portfolioError).toMatchObject({ code: 'AI_MARKET_DATA_UNAVAILABLE', status: 'DEGRADED' });
    expect(fundError.message).toContain('DEGRADED');
    expect(coreSpies.orchestrator).not.toHaveBeenCalled();
  });

  it('propagates the cancellation signal through snapshot prefetch and provider dispatch', async () => {
    const controller = new AbortController();

    await analyzeFundWithAI({}, fund, profile, undefined, { signal: controller.signal });

    expect(coreSpies.fetchSnapshot.mock.calls[0][1].signal).toBe(controller.signal);
    expect(coreSpies.orchestrator.mock.calls[0][0].signal).toBe(controller.signal);
  });

  it('does not issue a Firestore snapshot write for cancellable analysis', async () => {
    const controller = new AbortController();

    await analyzeFundWithAI({}, fund, profile, undefined, { signal: controller.signal });

    expect(coreSpies.persistSnapshot).not.toHaveBeenCalled();
    expect(coreSpies.orchestrator).toHaveBeenCalledOnce();
  });

  it('does not continue to provider dispatch when cancellable prefetch is aborted', async () => {
    const controller = new AbortController();
    coreSpies.fetchSnapshot.mockImplementation(async () => {
      controller.abort();
      return {
        marketText: 'market snapshot',
        text: 'market snapshot',
        datasets: { market: { status: 'READY' } },
      };
    });

    const error = await analyzeFundWithAI({}, fund, profile, undefined, { signal: controller.signal })
      .catch(value => value);

    expect(error).toMatchObject({ name: 'AbortError' });
    expect(coreSpies.persistSnapshot).not.toHaveBeenCalled();
    expect(coreSpies.orchestrator).not.toHaveBeenCalled();
  });

  it('does not derive precise allocation or non-finite values from missing inputs', () => {
    const prompt = buildPortfolioAnalysisPrompt({
      totalCurrentValue: null,
      totalInvested: null,
      computedFundsWithMetrics: [{
        name: '缺失资产',
        currentValue: 100,
        totalInvested: Infinity,
        profit: NaN,
        transactions: [],
      }],
      assetAllocationData: [{ name: '未知', value: 100 }],
    }, {}, '', '');

    expect(prompt).toContain('大类资产配置：MISSING');
    expect(prompt).toContain('当前市值：100元');
    expect(prompt).toContain('累计盈亏率：MISSING%');
    expect(prompt).not.toContain('NaN');
    expect(prompt).not.toContain('Infinity');
  });

  it('renders non-finite single-fund values as MISSING', () => {
    const prompt = buildFundAnalysisPrompt({
      ...fund,
      netInvested: NaN,
      currentValue: Infinity,
      profit: NaN,
      totalInvested: Infinity,
      xirr: NaN,
      simpleReturn: Infinity,
    }, profile, {}, '', '');

    expect(prompt).toContain('总投入本金：MISSING元');
    expect(prompt).toContain('当前持仓市值：MISSING元');
    expect(prompt).toContain('当前累计盈亏：MISSING元');
    expect(prompt).toContain('盈亏率：MISSING%');
    expect(prompt).toContain('年化 XIRR：MISSING');
    expect(prompt).not.toContain('NaN');
    expect(prompt).not.toContain('Infinity');
  });

  it('does not coerce null or empty financial evidence into zeroes', () => {
    const fundPrompt = buildFundAnalysisPrompt({
      ...fund,
      totalInvested: 1000,
      profit: null,
      xirr: '',
      simpleReturn: null,
    }, profile, {}, '', '');
    const portfolioPrompt = buildPortfolioAnalysisPrompt({
      ...portfolioStats,
      overallXirr: null,
      overallSimpleReturn: '',
      alpha: null,
      deviationAmount: null,
      computedFundsWithMetrics: [{
        name: 'missing evidence fund',
        currentValue: 100,
        totalInvested: 1000,
        profit: null,
        xirr: '',
        transactions: [],
      }],
    }, {}, '', '');

    expect(fundPrompt).toContain('MISSING');
    expect(portfolioPrompt).toContain('MISSING');
    expect(fundPrompt).not.toContain('0.00%');
    expect(portfolioPrompt).not.toContain('0.00%');
  });
});
