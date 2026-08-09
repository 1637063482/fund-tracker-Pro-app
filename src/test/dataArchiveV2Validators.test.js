// 数据归档 V2 校验器测试：覆盖易失行情和各数据域质量边界
import { describe, expect, it } from 'vitest';
import {
  validateBreadthSnapshot,
  validateIntradaySeries,
  validateMacroSnapshot,
  validateSectorFlowSnapshot,
  validateTurnoverHistory,
} from '../services/dataArchiveV2/validators';

const makeMinuteSeries = ({ missing = [], duplicate = false, finalPrice = 3000 } = {}) => {
  const points = [];
  const sessions = [[9, 30, 120], [13, 0, 120]];
  sessions.forEach(([hour, minute, count]) => {
    for (let index = 0; index < count; index += 1) {
      const total = hour * 60 + minute + index;
      const hh = String(Math.floor(total / 60)).padStart(2, '0');
      const mm = String(total % 60).padStart(2, '0');
      const time = `${hh}:${mm}`;
      if (!missing.includes(time)) points.push({ time, price: index === count - 1 && hour === 13 ? finalPrice : 2990 + index / 10 });
    }
  });
  if (duplicate) points.splice(10, 0, { ...points[10] });
  return points;
};

describe('validateIntradaySeries', () => {
  it('accepts a complete two-session minute curve with the legal lunch break', () => {
    const result = validateIntradaySeries({
      dayKey: '2026-08-07',
      points: makeMinuteSeries(),
      closeQuote: 3000,
      tolerancePct: 0.002,
    });
    expect(result.status).toBe('AVAILABLE');
    expect(result.metrics.coverageRatio).toBe(1);
  });

  it('rejects duplicate timestamps and coverage below 98 percent', () => {
    expect(validateIntradaySeries({ dayKey: '2026-08-07', points: makeMinuteSeries({ duplicate: true }), closeQuote: 3000 }).status).toBe('INVALID');
    expect(validateIntradaySeries({
      dayKey: '2026-08-07',
      points: makeMinuteSeries({ missing: ['09:30', '09:31', '09:32', '09:33', '09:34', '09:35'] }),
      closeQuote: 3000,
    }).status).toBe('INVALID');
  });
});

describe('domain validators', () => {
  it('marks breadth without limit counts as degraded and a scope-changing fallback as degraded', () => {
    expect(validateBreadthSnapshot({ upCount: 2000, downCount: 1800, flatCount: 100, scope: '沪深京A股' }).domainStatus).toBe('DEGRADED');
    expect(validateBreadthSnapshot({ upCount: 2000, downCount: 1800, flatCount: 100, limitUpCount: 50, limitDownCount: 10, scope: '指数汇总', isFallback: true }).domainStatus).toBe('DEGRADED');
  });

  it('distinguishes complete, partial, and empty sector snapshots', () => {
    expect(validateSectorFlowSnapshot({ expectedCount: 2, sectors: [{ name: 'A' }, { name: 'B' }], failedPages: [] }).domainStatus).toBe('READY');
    expect(validateSectorFlowSnapshot({ expectedCount: 3, sectors: [{ name: 'A' }], failedPages: [2] }).domainStatus).toBe('DEGRADED');
    expect(validateSectorFlowSnapshot({ expectedCount: 3, sectors: [], failedPages: [1] }).domainStatus).toBe('FAILED');
  });

  it('keeps turnover derived fields not eligible until 5 and 20 prior trading days exist', () => {
    expect(validateTurnoverHistory(1000, [900, 950, 980, 1020]).fields.vr.status).toBe('NOT_YET_ELIGIBLE');
    expect(validateTurnoverHistory(1000, [900, 950, 980, 1020, 1000]).fields.vr.status).toBe('AVAILABLE');
    expect(validateTurnoverHistory(1000, Array.from({ length: 19 }, () => 900)).fields.average20.status).toBe('NOT_YET_ELIGIBLE');
    expect(validateTurnoverHistory(1000, Array.from({ length: 20 }, () => 900)).fields.average20.status).toBe('AVAILABLE');
  });

  it('never turns missing macro values into zero', () => {
    const result = validateMacroSnapshot([
      { indicator: 'CPI', value: null, period: '2026-07', publishedAt: '2026-08-09T01:30:00Z', effectiveAvailableAt: '2026-08-09T01:30:00Z' },
    ], new Date('2026-08-09T08:00:00Z'));
    expect(result.domainStatus).toBe('FAILED');
    expect(result.fields[0].value).toBeNull();
    expect(result.fields[0].status).toBe('MISSING');
  });
});
