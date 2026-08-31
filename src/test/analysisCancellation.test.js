// 单次分析行情预取取消传播测试
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const marketDataSpies = vi.hoisted(() => ({
  buildMarketQuoteQuery: vi.fn(() => 'sh000001'),
  fetchAdvancedMarketSnapshot: vi.fn(),
}));

const firestoreSpies = vi.hoisted(() => ({
  collection: vi.fn(),
  doc: vi.fn(),
  getDocs: vi.fn(),
  getDocsFromCache: vi.fn(),
  limit: vi.fn(),
  orderBy: vi.fn(),
  query: vi.fn(),
  setDoc: vi.fn(),
}));

vi.mock('../utils/ai/market-data', () => marketDataSpies);

vi.mock('firebase/firestore', () => firestoreSpies);

import { fetchQuantitativeSnapshot } from '../utils/ai/market-snapshot';

describe('analysis market prefetch cancellation', () => {
  beforeEach(() => {
    marketDataSpies.fetchAdvancedMarketSnapshot.mockReset();
    firestoreSpies.getDocs.mockReset();
    firestoreSpies.getDocsFromCache.mockReset();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network disabled in test')));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('passes the caller signal to market prefetch and stops before follow-up requests', async () => {
    const controller = new AbortController();
    marketDataSpies.fetchAdvancedMarketSnapshot.mockImplementation(async (_settings, _depth, options) => {
      expect(options.signal).toBe(controller.signal);
      controller.abort();
      return {
        text: 'market snapshot',
        snapshot: { status: 'READY', asOf: '2026-08-12T09:30:00+08:00' },
      };
    });

    await expect(fetchQuantitativeSnapshot({}, {
      depth: 'full',
      marketEnabled: true,
      signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });

    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('rejects before any provider-owned prefetch when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(fetchQuantitativeSnapshot({}, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });

    expect(marketDataSpies.fetchAdvancedMarketSnapshot).not.toHaveBeenCalled();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('does not read legacy Firestore turnover history without a lifecycle contract', async () => {
    const controller = new AbortController();
    marketDataSpies.fetchAdvancedMarketSnapshot.mockResolvedValue({
      text: 'market snapshot',
      snapshot: { status: 'READY', asOf: '2026-08-12T09:30:00+08:00' },
    });

    const result = await fetchQuantitativeSnapshot({}, {
      depth: 'full',
      marketEnabled: true,
      firestoreContext: { db: {}, appId: 'test-app', userId: 'user-1' },
      signal: controller.signal,
    });

    expect(result.datasets.turnover).toMatchObject({
      status: 'MISSING',
      values: { historyContractStatus: 'MISSING_HISTORY_CONTRACT', vr: null },
    });
    expect(Object.keys(result.datasets)).toEqual(['market', 'turnover', 'mainFundFlow', 'macro', 'sectorFlow']);
    expect(result.datasets).not.toHaveProperty('northbound');
    expect(result.datasets).not.toHaveProperty('northboundDailyTurnover');
    expect(result.evidence.some(item => item.data?.dataset === 'northbound')).toBe(false);
    expect(result.evidence.some(item => item.data?.dataset === 'northboundDailyTurnover')).toBe(false);
    expect(result.datasets.mainFundFlow.values).toMatchObject({
      mainInflow: null,
      mainOutflow: null,
      mainNetInflow: null,
      superLargeInflow: null,
      superLargeOutflow: null,
      superLargeNetInflow: null,
      amountUnit: 'EASTMONEY_RAW_UNVERIFIED',
      amountContextUsable: false,
    });
    expect(result.status).toBe('DEGRADED');
    expect(firestoreSpies.getDocsFromCache).not.toHaveBeenCalled();
    expect(firestoreSpies.getDocs).not.toHaveBeenCalled();
  });

  it('carries external turnover fallback into the quantitative snapshot dataset', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T07:00:00.000Z'));
    marketDataSpies.fetchAdvancedMarketSnapshot.mockResolvedValue({
      text: 'market snapshot',
      snapshot: {
        status: 'READY',
        tradingDate: '2026-08-13',
        asOf: '2026-08-13T07:00:00.000Z',
        observedAt: '2026-08-13T07:00:00.000Z',
        requestCompletedAt: '2026-08-13T07:00:01.000Z',
        todayTurnoverYi: 100,
      },
    });
    const archiveHistoryReader = vi.fn().mockResolvedValue({
      status: 'MISSING',
      methodVersion: 'archive-v2-history-reader.v2',
      asOf: '2026-08-13T07:00:01.000Z',
      eligibleRecords: [],
      excludedSummary: [],
    });
    const rows = ['2026-08-13', '2026-08-12', '2026-08-11', '2026-08-10', '2026-08-07', '2026-08-06']
      .map((date, index) => ({
        date,
        turnoverYi: 100 + index,
        observedAt: `${date}T07:00:00.000Z`,
      }));
    const turnoverHistoryFetcher = vi.fn().mockResolvedValue({
      status: 'READY',
      source: 'Eastmoney historical daily turnover (test proxy)',
      sourceUrl: 'https://push2delay.eastmoney.com/api/qt/stock/kline/get',
      sourceUrls: ['https://push2delay.eastmoney.com/api/qt/stock/kline/get'],
      values: { rows },
    });

    const result = await fetchQuantitativeSnapshot({}, {
      marketEnabled: true,
      firestoreContext: { appId: 'fund-tracker', userId: 'owner-user' },
      archiveHistoryReader,
      turnoverHistoryFetcher,
    });

    expect(result.datasets.turnover).toMatchObject({
      status: 'DEGRADED',
      source: 'Eastmoney historical daily turnover (test proxy)',
      observedAt: '2026-08-13T07:00:00.000Z',
      values: {
        historyContractStatus: 'EXTERNAL_EASTMONEY_DAILY_KLINE',
        vr: 0.9709,
      },
    });
    expect(archiveHistoryReader).toHaveBeenCalledOnce();
    expect(turnoverHistoryFetcher).toHaveBeenCalledOnce();
  });

  it('allows the delayed Archive V2 turnover fallback to finish within the default domain budget', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T07:00:00.000Z'));
    marketDataSpies.fetchAdvancedMarketSnapshot.mockResolvedValue({
      text: 'market snapshot',
      snapshot: {
        status: 'READY',
        tradingDate: '2026-08-13',
        asOf: '2026-08-13T07:00:00.000Z',
        observedAt: '2026-08-13T07:00:00.000Z',
        requestCompletedAt: '2026-08-13T07:00:01.000Z',
        todayTurnoverYi: 100,
      },
    });
    const archiveHistoryReader = vi.fn().mockResolvedValue({
      status: 'MISSING',
      methodVersion: 'archive-v2-history-reader.v2',
      asOf: '2026-08-13T07:00:01.000Z',
      eligibleRecords: [],
      excludedSummary: [],
    });
    const rows = [
      ['2026-08-13', 100],
      ['2026-08-12', 90],
      ['2026-08-11', 80],
      ['2026-08-10', 70],
      ['2026-08-07', 60],
      ['2026-08-06', 50],
    ].map(([date, turnoverYi]) => ({ date, turnoverYi, observedAt: `${date}T07:00:00.000Z` }));
    const turnoverHistoryFetcher = vi.fn().mockImplementation((_settings, { signal }) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve({
        status: 'READY',
        source: 'Eastmoney historical daily turnover (delayed test fixture)',
        sourceUrl: 'https://push2delay.eastmoney.com/api/qt/stock/kline/get',
        fetchedAt: '2026-08-13T07:00:01.000Z',
        values: { rows },
      }), 11_500);
      signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        const error = new Error('delayed turnover fixture aborted');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    }));

    try {
      const pending = fetchQuantitativeSnapshot({}, {
        marketEnabled: true,
        firestoreContext: { appId: 'fund-tracker', userId: 'owner-user' },
        archiveHistoryReader,
        turnoverHistoryFetcher,
      });

      await vi.advanceTimersByTimeAsync(11_500);
      const result = await pending;

      expect(result.datasets.turnover).toMatchObject({
        status: 'DEGRADED',
        source: 'Eastmoney historical daily turnover (delayed test fixture)',
        values: {
          historyContractStatus: 'EXTERNAL_EASTMONEY_DAILY_KLINE',
          vr: 1.4286,
        },
      });
      expect(result.datasets.turnover.reason).not.toBe('QUANTITATIVE_TURNOVER_TIMEOUT');
      expect(archiveHistoryReader).toHaveBeenCalledOnce();
      expect(turnoverHistoryFetcher).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps an explicit turnover timeout override fail-fast', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-13T07:00:00.000Z'));
    marketDataSpies.fetchAdvancedMarketSnapshot.mockResolvedValue({
      text: 'market snapshot',
      snapshot: {
        status: 'READY',
        tradingDate: '2026-08-13',
        asOf: '2026-08-13T07:00:00.000Z',
        observedAt: '2026-08-13T07:00:00.000Z',
        requestCompletedAt: '2026-08-13T07:00:01.000Z',
        todayTurnoverYi: 100,
      },
    });
    const archiveHistoryReader = vi.fn().mockResolvedValue({
      status: 'MISSING',
      methodVersion: 'archive-v2-history-reader.v2',
      asOf: '2026-08-13T07:00:01.000Z',
      eligibleRecords: [],
      excludedSummary: [],
    });
    const turnoverHistoryFetcher = vi.fn().mockImplementation((_settings, { signal }) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => {
        const error = new Error('explicit timeout fixture aborted');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    }));

    try {
      const pending = fetchQuantitativeSnapshot({}, {
        marketEnabled: true,
        firestoreContext: { appId: 'fund-tracker', userId: 'owner-user' },
        archiveHistoryReader,
        turnoverHistoryFetcher,
        quantitativeTimeouts: { turnoverMs: 20 },
      });

      await vi.advanceTimersByTimeAsync(25);
      const result = await pending;

      expect(result.datasets.turnover).toMatchObject({
        status: 'MISSING',
        reason: 'QUANTITATIVE_TURNOVER_TIMEOUT',
      });
      expect(turnoverHistoryFetcher).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
