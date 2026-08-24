// 数据归档 V2 质量门禁测试：关键资产缺失必须阻断普通正式发布
import { describe, expect, it } from 'vitest';
import { ARCHIVE_MARKET_ASSETS } from '../services/archiveMarketConfig';
import { CRITICAL_MARKET_ASSET_CODES } from '../services/dataArchiveV2/domain';
import { evaluateArchiveRecords } from '../services/dataArchiveV2/quality';

const intradayPoints = () => [
  ...Array.from({ length: 120 }, (_, index) => ({ time: `${String(9 + Math.floor((30 + index) / 60)).padStart(2, '0')}:${String((30 + index) % 60).padStart(2, '0')}`, price: 100 })),
  ...Array.from({ length: 120 }, (_, index) => ({ time: `${String(13 + Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}`, price: 100 })),
];

const completeRecords = () => {
  const assets = ARCHIVE_MARKET_ASSETS.map(asset => ({ ...asset, marketCode: asset.code, price: 100, status: 'READY' }));
  const intraday = ARCHIVE_MARKET_ASSETS.map(asset => ({ code: asset.code, status: 'READY', points: intradayPoints() }));
  const day = ARCHIVE_MARKET_ASSETS.map(asset => ({ code: asset.code, status: 'READY', rows: [{ date: '2026-08-07', open: 99, close: 100, high: 101, low: 98 }] }));
  const macroIndicators = ['cpiYoY', 'pmi', 'm2BalanceWanYi', 'm2YoY', 'socialFinancingStockWanYi', 'socialFinancingStockYoY', 'socialFinancingIncrementWanYi', 'lpr1Y', 'lpr5Y'].map(id => ({ id, value: 1, period: '2026-07', publishedAt: '2026-08-07T07:00:00.000Z', effectiveAvailableAt: '2026-08-07T07:00:00.000Z' }));
  return [
    { kind: 'archive-market', capturedAt: '2026-08-07T07:10:00.000Z', data: { assets, intraday, klines: { day } } },
    { kind: 'archive-breadth', data: { upCount: 3000, downCount: 2000, flatCount: 100, limitUpCount: 80, limitDownCount: 5, breadthScope: '沪深京A股（含ST）' } },
    { kind: 'archive-turnover', data: { todayTurnoverYi: 20000, prior20TurnoverYi: [18000, 18100, 18200, 18300, 18400] } },
    { kind: 'archive-sectorflow', data: { totalSectors: 2, sectorSnapshotComplete: true, sectors: [{ name: '电子' }, { name: '银行' }] } },
    { kind: 'archive-macro', capturedAt: '2026-08-07T07:10:00.000Z', data: { macroIndicators } },
  ];
};

describe('数据归档 V2 质量编排', () => {
  it('完整关键证据允许普通正式发布，20日样本不足不构成降级', () => {
    const result = evaluateArchiveRecords({ dayKey: '2026-08-07', records: completeRecords() });
    expect(result.canSaveOfficial).toBe(true);
    expect(result.profileStatuses.intraday).toBe('READY');
    expect(result.fields.find(item => item.fieldId === 'average20')).toMatchObject({ status: 'NOT_YET_ELIGIBLE' });
  });

  it('任一关键指数的一分钟分时缺失会阻断普通正式发布', () => {
    const records = completeRecords();
    const market = records.find(record => record.kind === 'archive-market');
    market.data.intraday = market.data.intraday.filter(series => series.code !== CRITICAL_MARKET_ASSET_CODES[0]);
    const result = evaluateArchiveRecords({ dayKey: '2026-08-07', records });
    expect(result.canSaveOfficial).toBe(false);
    expect(result.canSaveDegraded).toBe(true);
    expect(result.blockingIssues).toEqual(expect.arrayContaining([expect.objectContaining({ fieldId: `intraday:${CRITICAL_MARKET_ASSET_CODES[0]}` })]));
  });

  it('keeps official archive eligible when optional main fund flow is degraded', () => {
    const result = evaluateArchiveRecords({
      dayKey: '2026-08-07',
      records: [
        ...completeRecords(),
        { kind: 'archive-main-fund-flow', status: 'DEGRADED', data: { mainNetDirection: 'MISSING', superLargeNetDirection: 'MISSING' } },
      ],
    });

    expect(result.canSaveOfficial).toBe(true);
    expect(result.profileStatuses.mainFundFlow).toBe('DEGRADED');
  });

  it('keeps official archive eligible when main fund flow is missing without retired northbound data', () => {
    const result = evaluateArchiveRecords({
      dayKey: '2026-08-07',
      records: [
        ...completeRecords(),
        { kind: 'archive-main-fund-flow', status: 'MISSING', data: null },
      ],
    });

    expect(result.canSaveOfficial).toBe(true);
    expect(result.profileStatuses.mainFundFlow).toBe('DEGRADED');
    expect(result.fields.some(field => field.domainId === 'northbound')).toBe(false);
  });
});
