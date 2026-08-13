// 未决目标金额语义在 LLM 上下文中 fail-closed 的测试
import { describe, expect, it } from 'vitest';

// ---
import { precomputePortfolioInsights } from '../utils/ai/precompute';
import { buildFullSystemPrompt } from '../utils/ai/prompts/system';
import { buildLatestStateWrapper } from '../utils/ai/prompts/wrapper';

const stats = {
  computedFundsWithMetrics: [],
  monthsLeft: 12,
  requiredMonthly: 1000,
  alpha: 0.01,
  deviationAmount: 2,
  totalCurrentValue: 100,
  totalProfit: 10,
  overallXirr: 0.08,
  overallSimpleReturn: 0.1,
};

describe('target amount semantics', () => {
  it('removes ambiguous target amount and monthly requirement from precomputed decision context', () => {
    const result = precomputePortfolioInsights(stats, { targetAmount: 123456, idleFunds: 0 });

    expect(result.summary.targetAmount).toBeUndefined();
    expect(result.summary.requiredMonthly).toBeUndefined();
    expect(result.summary.targetAmountContractState).toBe('BLOCKED_BY_DECISION');
  });

  it('marks DEC-01 as ambiguous without injecting either candidate numeric meaning', () => {
    const wrapper = buildLatestStateWrapper('', '', stats, {
      targetAmount: 123456,
      targetAnnualRate: 5,
      idleFunds: 0,
    }, '', '', '', 'hello');

    expect(wrapper).toContain('AMBIGUOUS_FIELD');
    expect(wrapper).toContain('DEC-01');
    expect(wrapper).not.toContain('123,456');
    expect(wrapper).not.toContain('月需新增: 1000');
  });

  it('does not instruct the model to persist the unresolved amount or horizon', () => {
    const systemPrompt = buildFullSystemPrompt();

    expect(systemPrompt).toContain('DEC-01');
    expect(systemPrompt).toContain('BLOCKED_BY_DECISION');
    expect(systemPrompt).not.toContain('目标：<目标金额>元');
    expect(systemPrompt).not.toContain('期限：<x>个月');
  });
});
