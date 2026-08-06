import { describe, expect, it } from 'vitest';

import { MAX_TOOL_ROUNDS, createToolBudget, getEffectiveToolLoopLimit } from '../utils/ai/tool-budget';

describe('AI tool budget', () => {
  it('allows an identical tool call only once during one AI reply', () => {
    const budget = createToolBudget();
    const result = budget.filter([
      { id: 'call_1', name: 'get_fund_comparison', args: { fundCodes: ['000001', '000002'] } },
      { id: 'call_2', name: 'get_fund_comparison', args: { fundCodes: ['000001', '000002'] } },
    ]);

    expect(result.allowed).toHaveLength(1);
    expect(result.blocked).toEqual([
      expect.objectContaining({ id: 'call_2', reason: expect.stringContaining('重复') }),
    ]);
  });

  it('allows only one fund comparison even when the candidate list changes', () => {
    const budget = createToolBudget();
    const first = budget.filter([{ id: 'call_1', name: 'get_fund_comparison', args: { fundCodes: ['000001', '000002'] } }]);
    const second = budget.filter([{ id: 'call_2', name: 'get_fund_comparison', args: { fundCodes: ['000003', '000004'] } }]);

    expect(first.allowed).toHaveLength(1);
    expect(second.allowed).toHaveLength(0);
    expect(second.blocked[0].reason).toContain('上限');
  });

  it('caps every reply at six tool rounds even when settings request more', () => {
    expect(MAX_TOOL_ROUNDS).toBe(6);
    expect(getEffectiveToolLoopLimit(12)).toBe(6);
    expect(getEffectiveToolLoopLimit(3)).toBe(3);
  });

  it('keeps candidate verification available after the holding refresh consumes its batch slot', () => {
    const budget = createToolBudget();

    expect(budget.filter([
      { id: 'holdings', name: 'get_batch_fund_data', args: { fundCodes: ['000001'] } },
    ]).allowed).toHaveLength(1);
    expect(budget.filter([
      { id: 'search', name: 'search_fund_products', args: { query: '红利低波' } },
    ]).allowed).toHaveLength(1);

    const candidates = budget.filter([
      { id: 'candidate-check', name: 'get_batch_fund_data', args: { fundCodes: ['021987', '159622', '022301'] } },
    ]);

    expect(candidates.allowed).toHaveLength(1);
    expect(candidates.blocked).toHaveLength(0);
  });

  it('keeps the candidate realtime, history, risk, and comparison chain available', () => {
    const budget = createToolBudget();

    budget.filter([{ id: 'holdings-batch', name: 'get_batch_fund_data', args: { fundCodes: ['000001'] } }]);
    budget.filter([{ id: 'holdings-realtime', name: 'get_realtime_fund_data', args: { fundCode: '000001' } }]);
    budget.filter([
      { id: 'history-1', name: 'get_fund_history_data', args: { fundCode: '000001', days: 30 } },
      { id: 'history-2', name: 'get_fund_history_data', args: { fundCode: '000002', days: 30 } },
      { id: 'history-3', name: 'get_fund_history_data', args: { fundCode: '000003', days: 30 } },
    ]);
    budget.filter([
      { id: 'risk-1', name: 'get_fund_risk_metrics', args: { fundCode: '000001' } },
      { id: 'risk-2', name: 'get_fund_risk_metrics', args: { fundCode: '000002' } },
      { id: 'risk-3', name: 'get_fund_risk_metrics', args: { fundCode: '000003' } },
    ]);
    budget.filter([{ id: 'comparison', name: 'get_fund_comparison', args: { fundCodes: ['000001', '000002'] } }]);
    budget.filter([{ id: 'search', name: 'search_fund_products', args: { query: '红利低波' } }]);

    const candidates = budget.filter([
      { id: 'candidate-realtime-1', name: 'get_realtime_fund_data', args: { fundCode: '021987' } },
      { id: 'candidate-realtime-2', name: 'get_realtime_fund_data', args: { fundCode: '159622' } },
      { id: 'candidate-realtime-3', name: 'get_realtime_fund_data', args: { fundCode: '022301' } },
      { id: 'candidate-history-1', name: 'get_fund_history_data', args: { fundCode: '021987', days: 30 } },
      { id: 'candidate-history-2', name: 'get_fund_history_data', args: { fundCode: '159622', days: 30 } },
      { id: 'candidate-history-3', name: 'get_fund_history_data', args: { fundCode: '022301', days: 30 } },
      { id: 'candidate-risk-1', name: 'get_fund_risk_metrics', args: { fundCode: '021987' } },
      { id: 'candidate-risk-2', name: 'get_fund_risk_metrics', args: { fundCode: '159622' } },
      { id: 'candidate-risk-3', name: 'get_fund_risk_metrics', args: { fundCode: '022301' } },
      { id: 'candidate-comparison', name: 'get_fund_comparison', args: { fundCodes: ['021987', '159622', '022301'] } },
    ]);

    expect(candidates.allowed.map((call) => call.id)).toEqual([
      'candidate-realtime-1',
      'candidate-realtime-2',
      'candidate-realtime-3',
      'candidate-history-1',
      'candidate-history-2',
      'candidate-history-3',
      'candidate-risk-1',
      'candidate-risk-2',
      'candidate-risk-3',
      'candidate-comparison',
    ]);
    expect(candidates.blocked).toHaveLength(0);
  });

  it('does not quota or deduplicate execute_javascript calls', () => {
    const budget = createToolBudget();
    const result = budget.filter(Array.from({ length: 8 }, (_, index) => ({
      id: `calculation-${index}`,
      name: 'execute_javascript',
      args: { code: 'return 1', reasoning: 'exploration' },
    })));

    expect(result.allowed).toHaveLength(8);
    expect(result.blocked).toHaveLength(0);
  });
});
