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
});
