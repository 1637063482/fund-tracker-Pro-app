import { describe, expect, it } from 'vitest';

import { calculateMarketReviewOutcome } from '../utils/ai/market-review-outcomes';

const bars = Array.from({ length: 21 }, (_, index) => ({
  date: `2026-01-${String(index + 2).padStart(2, '0')}`,
  close: index === 3 ? 97 : 100 + index,
}));

describe('market review outcomes', () => {
  it('keeps a review pending until the requested trading-day horizon is available', () => {
    expect(calculateMarketReviewOutcome({ date: '2026-01-02' }, bars.slice(0, 7), 7)).toEqual({
      status: 'PENDING',
      horizonTradingDays: 7,
      reason: 'insufficient_future_trading_days',
    });
  });

  it('calculates a 7-trading-day return and entry-relative maximum drawdown', () => {
    expect(calculateMarketReviewOutcome({ date: '2026-01-02' }, bars, 7)).toMatchObject({
      status: 'READY',
      horizonTradingDays: 7,
      entryDate: '2026-01-02',
      asOfDate: '2026-01-09',
      returnPct: 7,
      maxDrawdownPct: -3,
      reviewRequired: true,
    });
  });

  it('calculates a 20-trading-day outcome from the same close series', () => {
    expect(calculateMarketReviewOutcome({ date: '2026-01-02' }, bars, 20)).toMatchObject({
      status: 'READY',
      horizonTradingDays: 20,
      asOfDate: '2026-01-22',
      returnPct: 20,
    });
  });
});
