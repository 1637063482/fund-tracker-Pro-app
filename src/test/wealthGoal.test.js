// 累计收益目标领域合同与自然日/月分摊测试
import { describe, expect, it } from 'vitest';

// ---
import { deriveWealthGoal } from '../utils/wealthGoal';

describe('wealthGoal domain contract - date and allocation', () => {
  it('uses exact local calendar day distance across month boundaries', () => {
    // 2026-08-24 to 2026-08-31: 7 days
    const result = deriveWealthGoal({
      targetCumulativeProfit: 10000,
      currentCumulativeProfit: 3000,
      targetDate: '2026-08-31',
      asOfDate: '2026-08-24',
    });

    expect(result.gap).toBe(7000);
    expect(result.remainingDays).toBe(7);
    const avgMonth = 365.2425 / 12;
    expect(result.remainingMonthEquivalent).toBeCloseTo(7 / avgMonth, 5);
    expect(result.monthlyAverageTarget).toBeCloseTo(7000 / (7 / avgMonth), 2);
  });

  it('handles month-end, leap day, same day, and target date in the past', () => {
    // Same day
    const sameDay = deriveWealthGoal({
      targetCumulativeProfit: 10000,
      currentCumulativeProfit: 5000,
      targetDate: '2026-08-24',
      asOfDate: '2026-08-24',
    });
    expect(sameDay.remainingDays).toBe(0);
    expect(sameDay.monthlyAverageTarget).toBeNull();

    // Past date
    const past = deriveWealthGoal({
      targetCumulativeProfit: 10000,
      currentCumulativeProfit: 5000,
      targetDate: '2026-08-01',
      asOfDate: '2026-08-24',
    });
    expect(past.remainingDays).toBe(0);
    expect(past.monthlyAverageTarget).toBeNull();
    expect(past.status).toBe('OVERDUE');

    // Leap year leap day: 2028-02-28 to 2028-03-01 is 2 days in a leap year
    const leap = deriveWealthGoal({
      targetCumulativeProfit: 20000,
      currentCumulativeProfit: 10000,
      targetDate: '2028-03-01',
      asOfDate: '2028-02-28',
    });
    expect(leap.remainingDays).toBe(2);
  });

  it('rejects malformed or impossible calendar dates instead of propagating NaN', () => {
    expect(() => deriveWealthGoal({
      targetCumulativeProfit: 10000,
      currentCumulativeProfit: 5000,
      targetDate: 'not-a-date',
      asOfDate: '2026-08-24',
    })).toThrowError('INVALID_CALENDAR_DATE');

    expect(() => deriveWealthGoal({
      targetCumulativeProfit: 10000,
      currentCumulativeProfit: 5000,
      targetDate: '2026-02-31',
      asOfDate: '2026-08-24',
    })).toThrowError('INVALID_CALENDAR_DATE');
  });

  it('generates natural calendar month buckets proportionally', () => {
    // 2026-08-24 to 2026-09-30: 7 days in Aug, 30 days in Sep = 37 days total
    const result = deriveWealthGoal({
      targetCumulativeProfit: 37000,
      currentCumulativeProfit: 0,
      targetDate: '2026-09-30',
      asOfDate: '2026-08-24',
    });

    expect(result.remainingDays).toBe(37);
    expect(result.calendarMonthBuckets).toHaveLength(2);
    expect(result.calendarMonthBuckets[0]).toMatchObject({
      monthKey: '2026-08',
      daysInBucket: 7,
      targetAmount: 7000,
    });
    expect(result.calendarMonthBuckets[1]).toMatchObject({
      monthKey: '2026-09',
      daysInBucket: 30,
      targetAmount: 30000,
    });
  });
});

describe('wealthGoal 4-state lifecycle machine', () => {
  it('keeps the target-date state reversible until close settlement', () => {
    const activeAtTargetDate = deriveWealthGoal({
      targetCumulativeProfit: 50000,
      currentCumulativeProfit: 48000,
      targetDate: '2026-12-31',
      asOfDate: '2026-12-31',
      settledAtTargetClose: false,
    });
    const currentlyAchievedAtTargetDate = deriveWealthGoal({
      targetCumulativeProfit: 50000,
      currentCumulativeProfit: 51000,
      targetDate: '2026-12-31',
      asOfDate: '2026-12-31',
      settledAtTargetClose: false,
    });

    expect(activeAtTargetDate.status).toBe('ACTIVE');
    expect(currentlyAchievedAtTargetDate.status).toBe('CURRENTLY_ACHIEVED');
    expect(activeAtTargetDate.monthlyAverageTarget).toBeNull();
  });

  it('returns ACTIVE before target date when gap remains', () => {
    const result = deriveWealthGoal({
      targetCumulativeProfit: 50000,
      currentCumulativeProfit: 20000,
      targetDate: '2026-12-31',
      asOfDate: '2026-08-24',
    });

    expect(result.status).toBe('ACTIVE');
    expect(result.isActive).toBe(true);
    expect(result.isCurrentlyAchieved).toBe(false);
    expect(result.isAchieved).toBe(false);
    expect(result.isOverdue).toBe(false);
    expect(result.gap).toBe(30000);
    expect(result.monthlyAverageTarget).toBeGreaterThan(0);
  });

  it('returns CURRENTLY_ACHIEVED before target date and can fall back', () => {
    // When reached before target date
    const achievedEarly = deriveWealthGoal({
      targetCumulativeProfit: 50000,
      currentCumulativeProfit: 52000,
      targetDate: '2026-12-31',
      asOfDate: '2026-08-24',
      settledAtTargetClose: false,
    });

    expect(achievedEarly.status).toBe('CURRENTLY_ACHIEVED');
    expect(achievedEarly.isCurrentlyAchieved).toBe(true);
    expect(achievedEarly.gap).toBe(0);
    expect(achievedEarly.monthlyAverageTarget).toBe(0);

    // If profit falls back below target before target date
    const fellBack = deriveWealthGoal({
      targetCumulativeProfit: 50000,
      currentCumulativeProfit: 48000,
      targetDate: '2026-12-31',
      asOfDate: '2026-09-01',
      settledAtTargetClose: false,
    });

    expect(fellBack.status).toBe('ACTIVE');
    expect(fellBack.isActive).toBe(true);
    expect(fellBack.gap).toBe(2000);
    expect(fellBack.monthlyAverageTarget).toBeGreaterThan(0);
  });

  it('locks ACHIEVED only at close or explicit settlement', () => {
    // At target date with target reached
    const closedAchieved = deriveWealthGoal({
      targetCumulativeProfit: 50000,
      currentCumulativeProfit: 51000,
      targetDate: '2026-08-24',
      asOfDate: '2026-08-24',
      settledAtTargetClose: true,
    });

    expect(closedAchieved.status).toBe('ACHIEVED');
    expect(closedAchieved.isAchieved).toBe(true);
    expect(closedAchieved.isOverdue).toBe(false);
    expect(closedAchieved.monthlyAverageTarget).toBeNull();

    // Prior to target date but explicitly settled by user
    const settledEarly = deriveWealthGoal({
      targetCumulativeProfit: 50000,
      currentCumulativeProfit: 51000,
      targetDate: '2026-12-31',
      asOfDate: '2026-08-24',
      settledAtTargetClose: true,
    });

    expect(settledEarly.status).toBe('ACHIEVED');
    expect(settledEarly.isAchieved).toBe(true);
  });

  it('returns OVERDUE without one-month fallback', () => {
    // Past target date and profit is below target
    const overdue = deriveWealthGoal({
      targetCumulativeProfit: 50000,
      currentCumulativeProfit: 30000,
      targetDate: '2026-08-01',
      asOfDate: '2026-08-24',
    });

    expect(overdue.status).toBe('OVERDUE');
    expect(overdue.isOverdue).toBe(true);
    expect(overdue.isAchieved).toBe(false);
    expect(overdue.gap).toBe(20000);
    // Crucial: No 1-month fallback fabrication
    expect(overdue.remainingDays).toBe(0);
    expect(overdue.remainingMonthEquivalent).toBe(0);
    expect(overdue.monthlyAverageTarget).toBeNull();
    expect(overdue.calendarMonthBuckets).toEqual([]);
  });
});
