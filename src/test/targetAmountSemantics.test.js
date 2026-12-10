// 累计收益目标语义、Hook、Wrapper 与 Prompt 一致性测试 (DEC-01)
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';

// ---
import { useFundMetrics } from '../hooks/useFundMetrics';
import { precomputePortfolioInsights } from '../utils/ai/precompute';
import { buildFullSystemPrompt } from '../utils/ai/prompts/system';
import { buildLatestStateWrapper } from '../utils/ai/prompts/wrapper';
import { deriveWealthGoal } from '../utils/wealthGoal';

const mockPortfolioStats = {
  computedFundsWithMetrics: [],
  monthsLeft: 4.23,
  requiredMonthly: 2362.5,
  alpha: 0.01,
  deviationAmount: 200,
  totalCurrentValue: 100000,
  totalProfit: 10000,
  overallXirr: 0.08,
  overallSimpleReturn: 0.1,
  safeTargetAmount: 20000,
  wealthGoal: {
    targetCumulativeProfit: 20000,
    currentCumulativeProfit: 10000,
    gap: 10000,
    targetDate: '2026-12-31',
    asOfDate: '2026-08-24',
    remainingDays: 129,
    remainingMonthEquivalent: 4.238,
    monthlyAverageTarget: 2359.5,
    calendarMonthBuckets: [],
    status: 'ACTIVE',
    isOverdue: false,
    isAchieved: false,
    isCurrentlyAchieved: false,
    isActive: true,
  },
};

describe('target amount semantics - DEC-01 TARGET_CUMULATIVE_PROFIT', () => {
  it('uses TARGET_CUMULATIVE_PROFIT instead of total asset target in precomputed context', () => {
    const result = precomputePortfolioInsights(mockPortfolioStats, {
      targetAmount: 20000,
      targetDate: '2026-12-31',
      idleFunds: 5000,
    });

    expect(result.summary.targetCumulativeProfit).toBe(20000);
    expect(result.summary.currentCumulativeProfit).toBe(10000);
    expect(result.summary.targetProfitGap).toBe(10000);
    expect(result.summary.targetDate).toBe('2026-12-31');
    expect(result.summary.goalStatus).toBe('ACTIVE');
    expect(result.summary.targetAmountContractState).toBe('RESOLVED_TARGET_CUMULATIVE_PROFIT');
    // idleFunds is recorded separately and does not alter target profit gap
    expect(result.summary.idleFunds).toBe(5000);
  });

  it('injects structured cumulative profit target fields in wrapper without ambiguous fallback', () => {
    const wrapper = buildLatestStateWrapper(
      'MARKET_READY',
      'MEMOS_TEXT',
      mockPortfolioStats,
      {
        targetAmount: 20000,
        targetDate: '2026-12-31',
        targetAnnualRate: 5,
        idleFunds: 5000,
      },
      'ACTIVE_FUNDS_COMPACT',
      'TODOS_CONTEXT',
      'ALERTS_TEXT',
      'hello'
    );

    expect(wrapper).toContain('累计收益目标: 20,000 元');
    expect(wrapper).toContain('当前全盘累计收益: 10,000 元');
    expect(wrapper).toContain('差额: 10,000 元');
    expect(wrapper).toContain('目标日期: 2026-12-31');
    expect(wrapper).toContain('状态: ACTIVE');
    expect(wrapper).not.toContain('AMBIGUOUS_FIELD');
    expect(wrapper).not.toContain('BLOCKED_BY_DECISION');
    // idleFunds remains distinct
    expect(wrapper).toContain('空闲子弹: 5,000 元');
  });

  it('instructs system prompt on TARGET_CUMULATIVE_PROFIT boundaries', () => {
    const systemPrompt = buildFullSystemPrompt();

    expect(systemPrompt).toContain('TARGET_CUMULATIVE_PROFIT');
    expect(systemPrompt).toContain('累计收益目标');
    expect(systemPrompt).not.toContain('BLOCKED_BY_DECISION | DEC-01');
  });

  it('ensures idle funds are never included in target denominator or return denominator', () => {
    const goal = deriveWealthGoal({
      targetCumulativeProfit: 30000,
      currentCumulativeProfit: 10000,
      targetDate: '2026-12-31',
      asOfDate: '2026-08-24',
    });

    // Gap is purely targetCumulativeProfit - currentCumulativeProfit
    expect(goal.gap).toBe(20000);
  });

  it('derives the wealth goal inside useFundMetrics without duplicating the legacy month formula', () => {
    const { result } = renderHook(() => useFundMetrics([], {}, {
      targetAmount: 18000,
      targetDate: '2026-12-31',
      targetAnnualRate: 2.5,
    }, {}));

    const { portfolioStats } = result.current;
    expect(portfolioStats.wealthGoal.targetCumulativeProfit).toBe(18000);
    expect(portfolioStats.wealthGoal.currentCumulativeProfit).toBe(0);
    expect(portfolioStats.gap).toBe(portfolioStats.wealthGoal.gap);
    expect(portfolioStats.monthsLeft).toBe(portfolioStats.wealthGoal.remainingMonthEquivalent);
    expect(portfolioStats.requiredMonthly).toBe(portfolioStats.wealthGoal.monthlyAverageTarget);
    expect(portfolioStats.goalStatus).toBe(portfolioStats.wealthGoal.status);
  });
});
