import { describe, expect, it } from 'vitest';
import { buildArchiveTrendData } from '../services/archiveTrend';

const marketRecord = ({ dayKey, capturedAt, close, intradayPrice, rows = null }) => ({
  recordId: `market-${dayKey}`,
  kind: 'archive-market',
  capturedAt,
  status: 'READY',
  data: {
    assets: [{ code: 'sh000001', name: '上证指数' }],
    intraday: [{ code: 'sh000001', name: '上证指数', points: [{ time: '09:30', price: intradayPrice }] }],
    klines: {
      day: [{
        code: 'sh000001',
        name: '上证指数',
        rows: rows || [{ date: dayKey, open: 10, close, high: 12, low: 9, volume: 100 }],
      }],
      week: [],
      month: [],
    },
  },
});

describe('archive trend data', () => {
  it('deduplicates repeated K-line rows and keeps daily trend datasets', () => {
    const result = buildArchiveTrendData({
      entries: [
        {
          dayKey: '2026-08-04',
          records: [
            marketRecord({ dayKey: '2026-08-04', capturedAt: '2026-08-04T07:00:00.000Z', close: 11, intradayPrice: 11 }),
            { kind: 'archive-turnover', capturedAt: '2026-08-04T07:00:00.000Z', status: 'READY', data: { todayTurnoverYi: 200, average5TurnoverYi: 180, average20TurnoverYi: 160, vr: 1.11 } },
            { kind: 'archive-northbound', capturedAt: '2026-08-04T07:00:00.000Z', status: 'READY', data: { raw: { f136: 100, f137: 3, f138: 60, f139: 40, f140: -1 } } },
            { kind: 'archive-main-fund-flow', capturedAt: '2026-08-04T07:00:00.000Z', status: 'READY', data: { mainNetDirection: 'INFLOW', superLargeNetDirection: 'OUTFLOW' } },
            { kind: 'archive-breadth', capturedAt: '2026-08-04T07:00:00.000Z', status: 'READY', data: { upCount: 3000, downCount: 1800, flatCount: 100, limitUpCount: 80, limitDownCount: 2, totalCount: 4900, breadthRatio: 0.245 } },
          ],
        },
        {
          dayKey: '2026-08-03',
          records: [
            marketRecord({
              dayKey: '2026-08-03',
              capturedAt: '2026-08-03T07:00:00.000Z',
              close: 10,
              intradayPrice: 10,
              rows: [
                { date: '2026-08-03', open: 9, close: 10, high: 11, low: 8, volume: 90 },
                { date: '2026-08-04', open: 10, close: 9, high: 12, low: 8, volume: 95 },
              ],
            }),
            { kind: 'archive-turnover', capturedAt: '2026-08-03T07:00:00.000Z', status: 'READY', data: { todayTurnoverYi: 150, vr: 0.9 } },
            { kind: 'archive-northbound', capturedAt: '2026-08-03T07:00:00.000Z', status: 'READY', data: { raw: { f136: 98, f137: -2, f138: 50, f139: 48, f140: 1 } } },
            { kind: 'archive-main-fund-flow', capturedAt: '2026-08-03T07:00:00.000Z', status: 'READY', data: { mainNetDirection: 'OUTFLOW', superLargeNetDirection: 'INFLOW' } },
            { kind: 'archive-breadth', capturedAt: '2026-08-03T07:00:00.000Z', status: 'READY', data: { upCount: 2500, downCount: 2200, flatCount: 120, limitUpCount: 60, limitDownCount: 4, totalCount: 4820, breadthRatio: 0.062 } },
          ],
        },
      ],
    });

    expect(result.availableIndices).toEqual([{ code: 'sh000001', name: '上证指数' }]);
    expect(result.kline.day).toHaveLength(2);
    expect(result.kline.day.find(row => row.date === '2026-08-04').close).toBe(11);
    expect(result.turnover.map(row => row.todayTurnoverYi)).toEqual([150, 200]);
    expect(result.northbound).toEqual([]);
    expect(result.mainFundFlow.map(row => row.mainNetDirection)).toEqual(['OUTFLOW', 'INFLOW']);
    expect(result.breadth.map(row => row.limitUpCount)).toEqual([60, 80]);
  });

  it('precomputes sector rank aggregates for historical trend charts', () => {
    const result = buildArchiveTrendData({
      entries: [{
        dayKey: '2026-08-04',
        records: [{
          kind: 'archive-sectorflow',
          status: 'READY',
          data: {
            topInflow: [
              { name: '电力设备', mainNetInflowYi: 10 },
              { name: '通信', mainNetInflowYi: 2.5 },
            ],
            topOutflow: [
              { name: '房地产', mainNetInflowYi: -6 },
              { name: '银行', mainNetInflowYi: -2.2 },
            ],
          },
        }],
      }],
    });

    expect(result.sectorFlow[0].topInflowTotalYi).toBe(12.5);
    expect(result.sectorFlow[0].topOutflowTotalYi).toBe(-8.2);
  });

  it('builds a separate time series for each saved sector', () => {
    const result = buildArchiveTrendData({
      entries: [
        { dayKey: '2026-08-03', records: [{ kind: 'archive-sectorflow', status: 'READY', data: {
          sectors: [{ code: 'BK01', name: '电子', mainNetInflowYi: -5.2, changePct: -1.1 }],
        } }] },
        { dayKey: '2026-08-04', records: [{ kind: 'archive-sectorflow', status: 'READY', data: {
          sectors: [{ code: 'BK01', name: '电子', mainNetInflowYi: 8.6, changePct: 2.3 }],
        } }] },
      ],
    });

    const electronic = result.sectorSeries.find(series => series.code === 'BK01');
    expect(electronic).toMatchObject({ code: 'BK01', name: '电子' });
    expect(electronic.points.map(point => point.value)).toEqual([-5.2, 8.6]);
    expect(electronic.points.map(point => point.dayKey)).toEqual(['2026-08-03', '2026-08-04']);
  });
});
