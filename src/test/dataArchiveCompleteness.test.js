// 数据归档完整性测试：仅从政策起始日对交易日缺档负责
import { describe, expect, it } from 'vitest';
import { classifyArchiveCalendarDay } from '../services/dataArchiveV2/completeness';

describe('archive completeness calendar', () => {
  it('separates not-in-scope, non-trading, missing and official days', () => {
    expect(classifyArchiveCalendarDay({ dayKey: '2026-07-31', isTradingDay: true })).toBe('NOT_IN_SCOPE');
    expect(classifyArchiveCalendarDay({ dayKey: '2026-08-08', isTradingDay: false })).toBe('NON_TRADING_DAY');
    expect(classifyArchiveCalendarDay({ dayKey: '2026-08-07', isTradingDay: true })).toBe('MISSING_DAY');
    expect(classifyArchiveCalendarDay({ dayKey: '2026-08-07', isTradingDay: true, lifecycleStatus: 'OFFICIAL_DEGRADED' })).toBe('OFFICIAL_DEGRADED');
  });
});
