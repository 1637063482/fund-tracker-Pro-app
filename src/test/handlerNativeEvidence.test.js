// Handler 错误路径的原生 EvidenceEnvelope 回归测试
import { afterEach, describe, expect, it, vi } from 'vitest';

const financialNewsMock = vi.hoisted(() => ({
  fetchFinancialNews: vi.fn(),
}));

vi.mock('../utils/ai/financial-news', () => financialNewsMock);

// ---
import { HANDLER_MAP } from '../utils/ai/tools/handlers';
import { validateEvidenceEnvelope } from '../utils/ai/evidence/normalize';

describe('handler native evidence on known error paths', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('returns a missing native evidence envelope when financial news has no results', async () => {
    financialNewsMock.fetchFinancialNews.mockResolvedValue({
      source: 'news sources',
      fetchedAt: '2026-08-28T00:00:00.000Z',
      items: [],
      actionableClusters: [],
    });

    const result = await HANDLER_MAP.get('get_financial_news')({
      args: { topic: 'market' },
      settings: {},
      fullDateTimeStr: '2026-08-28 09:00:00',
    });

    expect(result.evidence).toEqual([
      expect.objectContaining({ status: 'MISSING', reason: 'NO_NEWS_RESULTS' }),
    ]);
    expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
  });

  it('returns an error envelope when transaction history reads throw', async () => {
    const result = await HANDLER_MAP.get('get_fund_transaction_history')({
      args: { fundCode: '000001' },
      portfolioStats: {
        computedFundsWithMetrics: [{
          fundCode: '000001',
          name: 'Fund',
          transactions: {},
        }],
      },
    });

    expect(result.evidence).toEqual([
      expect.objectContaining({ status: 'ERROR', reason: 'TRANSACTION_HISTORY_READ_FAILED' }),
    ]);
    expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
  });

  it('returns native error evidence when a market opportunity uses a trade direction', async () => {
    const result = await HANDLER_MAP.get('manage_plan_todo')({
      args: {
        plans: [{
          marketOpportunity: true,
          tradeDirection: 'buy',
          fundCode: '000001',
          fundName: 'Fund',
        }],
      },
    });

    expect(result.evidence).toEqual([
      expect.objectContaining({ status: 'ERROR', reason: 'INVALID_MARKET_OPPORTUNITY_DIRECTION_ARGS' }),
    ]);
    expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
  });

  it('returns native error evidence when a market opportunity lacks fund identity', async () => {
    const result = await HANDLER_MAP.get('manage_plan_todo')({
      args: {
        plans: [{
          marketOpportunity: true,
          tradeDirection: 'observe',
        }],
      },
    });

    expect(result.evidence).toEqual([
      expect.objectContaining({ status: 'ERROR', reason: 'INVALID_MARKET_OPPORTUNITY_FUND_ARGS' }),
    ]);
    expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
  });

  it('returns native error evidence when a todo condition uses relative time', async () => {
    const result = await HANDLER_MAP.get('manage_plan_todo')({
      args: {
        plans: [{
          manageType: 'add',
          condition: '今天确认',
          evidenceMode: 'DATA_GAP',
          evidenceRefs: ['call-1'],
        }],
      },
    });

    expect(result.evidence).toEqual([
      expect.objectContaining({ status: 'ERROR', reason: 'INVALID_TODO_CONDITION_ARGS' }),
    ]);
    expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
  });

  it('returns native error evidence when memo logic uses relative time', async () => {
    const result = await HANDLER_MAP.get('update_decision_memo')({
      args: {
        target: 'GLOBAL_MARKET',
        targetName: 'Market',
        decisionType: 'GLOBAL_MACRO',
        coreLogic: '明天复核',
        evidenceMode: 'DATA_GAP',
        evidenceRefs: ['call-1'],
      },
    });

    expect(result.evidence).toEqual([
      expect.objectContaining({ status: 'ERROR', reason: 'INVALID_MEMO_CORE_LOGIC_ARGS' }),
    ]);
    expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
  });

  it('returns native error evidence when index valuation arguments exceed the limit', async () => {
    const result = await HANDLER_MAP.get('get_index_valuation')({
      args: { codes: '000001,000002,000003,000004,000005,000006,000007,000008,000009' },
      settings: {},
    });

    expect(result.evidence).toEqual([
      expect.objectContaining({ status: 'ERROR', reason: 'INVALID_INDEX_VALUATION_ARGS' }),
    ]);
    expect(validateEvidenceEnvelope(result.evidence[0])).toEqual({ valid: true, errors: [] });
  });
});
