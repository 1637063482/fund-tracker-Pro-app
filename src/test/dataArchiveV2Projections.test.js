// 数据归档 V2 历史投影测试：锁定状态过滤、周月派生和分时叠加上限
import { describe, expect, it } from 'vitest';
import { aggregateDailyBars, appendMovingAverages, prepareHistoryEntries, selectIntradayOverlays } from '../services/dataArchiveV2/projections';

describe('archive history projections', () => {
  it('excludes voided and invalid evidence by default but can retain degraded versions', () => {
    const entries = [
      { dayKey: '2026-08-01', lifecycleStatus: 'VOIDED' },
      { dayKey: '2026-08-02', lifecycleStatus: 'OFFICIAL_READY', qualityStatus: 'INVALID' },
      { dayKey: '2026-08-03', lifecycleStatus: 'OFFICIAL_DEGRADED' },
    ];
    expect(prepareHistoryEntries(entries)).toEqual([entries[2]]);
    expect(prepareHistoryEntries(entries, { includeDegraded: false })).toEqual([]);
  });

  it('derives weekly and monthly bars from daily facts', () => {
    const daily = [
      { dayKey: '2026-08-03', open: 10, high: 12, low: 9, close: 11, volume: 100 },
      { dayKey: '2026-08-04', open: 11, high: 14, low: 10, close: 13, volume: 200 },
    ];
    expect(aggregateDailyBars(daily, 'week')[0]).toMatchObject({ open: 10, high: 14, low: 9, close: 13, volume: 300 });
    expect(aggregateDailyBars(daily, 'month')).toHaveLength(1);
  });

  it('selects at most five latest intraday days in chronological order and normalizes the continuous window from its first point', () => {
    const days = Array.from({ length: 7 }, (_, index) => ({ dayKey: `2026-08-0${index + 1}`, points: [{ price: 100 + index * 10 }, { price: 101 + index * 10 }] }));
    const selected = selectIntradayOverlays(days, { limit: 8, mode: 'normalized' });
    expect(selected).toHaveLength(5);
    expect(selected.map(day => day.dayKey)).toEqual(['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07']);
    expect(selected[0].points[0].value).toBe(0);
    expect(selected[1].points[0].value).toBeCloseTo(8.3333, 4);
  });

  it('derives MA5, MA20 and MA60 from chronological closes without inventing insufficient samples', () => {
    const rows = Array.from({ length: 60 }, (_, index) => ({
      date: `2026-${String(Math.floor(index / 28) + 1).padStart(2, '0')}-${String(index % 28 + 1).padStart(2, '0')}`,
      close: index + 1,
    }));
    const projected = appendMovingAverages(rows);

    expect(projected[3].ma5).toBeUndefined();
    expect(projected[4].ma5).toBe(3);
    expect(projected[18].ma20).toBeUndefined();
    expect(projected[19].ma20).toBe(10.5);
    expect(projected[58].ma60).toBeUndefined();
    expect(projected[59].ma60).toBe(30.5);
  });
});
