// 市场成交额历史来源、日期对齐与 VR 计算合同测试
import { afterEach, describe, expect, it, vi } from 'vitest';

// ---
import {
  buildTurnoverFeaturesFromExternalHistory,
  fetchEastmoneyTurnoverHistory,
  mergeEastmoneyTurnoverKlines,
  parseEastmoneyTurnoverKline,
} from '../utils/ai/market-snapshot';

describe('Eastmoney daily turnover history contract', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('parses strict daily amount in yuan and converts it to Yi', () => {
    expect(parseEastmoneyTurnoverKline('2026-08-13,3926.96,3946.68,3968.48,3924.64,572793677,1164203068529.80,1.11'))
      .toEqual({ date: '2026-08-13', amountYi: 11642.0307 });
    expect(parseEastmoneyTurnoverKline('2026-02-30,1,1,1,1,1,100,0')).toBeNull();
    expect(parseEastmoneyTurnoverKline('2026-08-13,1,1,1,1,1,100x,0')).toBeNull();
  });

  it('keeps only same-date rows shared by both index sources', () => {
    const merged = mergeEastmoneyTurnoverKlines({
      sh: [
        '2026-08-13,1,1,1,1,1,100000000,0',
        '2026-08-12,1,1,1,1,1,90000000,0',
      ],
      sz: [
        '2026-08-13,1,1,1,1,1,200000000,0',
        '2026-08-11,1,1,1,1,1,80000000,0',
      ],
    });

    expect(merged).toMatchObject({ status: 'DEGRADED', rows: [{ date: '2026-08-13', turnoverYi: 3 }] });
  });

  it('computes VR only when current date and twenty prior completed sessions align', () => {
    const rows = Array.from({ length: 21 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 7, 13 - index)).toISOString().slice(0, 10),
      turnoverYi: 100 + index,
    }));
    const result = buildTurnoverFeaturesFromExternalHistory(rows, '2026-08-13');

    expect(result).toMatchObject({
      status: 'READY',
      historyContractStatus: 'EXTERNAL_EASTMONEY_DAILY_KLINE',
      currentDate: '2026-08-13',
      todayTurnoverYi: 100,
      average20TurnoverYi: 110.5,
      vr: 0.9709,
    });
  });

  it('does not substitute a quote snapshot when the external series lacks the current date', () => {
    const result = buildTurnoverFeaturesFromExternalHistory([
      { date: '2026-08-12', turnoverYi: 100 },
    ], '2026-08-13');

    expect(result).toMatchObject({ status: 'MISSING', vr: null, reason: 'CURRENT_TURNOVER_HISTORY_NOT_ALIGNED' });
  });

  it('rotates the configured proxy and returns a timestamped external history envelope', async () => {
    const rows = Array.from({ length: 21 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 7, 13 - index)).toISOString().slice(0, 10);
      return `${date},1,1,1,1,1,${(100 + index) * 1e8},0`;
    });
    const fetchSpy = vi.fn().mockImplementation(async url => {
      if (url.includes('allorigins.win/get')) {
        return { ok: true, text: async () => JSON.stringify({ contents: JSON.stringify({ data: { klines: rows } }) }) };
      }
      return { ok: false, status: 502 };
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await fetchEastmoneyTurnoverHistory(
      { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
      { fetchedAt: '2026-08-14T00:00:00.000Z', tradingDate: '2026-08-13' },
    );

    expect(result).toMatchObject({ status: 'READY', observedAt: '2026-08-13T07:00:00.000Z' });
    expect(result.values.rows).toHaveLength(21);
    const customTargets = fetchSpy.mock.calls
      .map(([url]) => String(url))
      .filter(url => url.startsWith('https://proxy.example/?url='))
      .map(url => decodeURIComponent(url.split('?url=')[1]));
    expect(customTargets).toHaveLength(2);
    expect(customTargets.every(url => url.startsWith('https://push2delay.eastmoney.com/'))).toBe(true);
    expect(fetchSpy.mock.calls.filter(([url]) => url.includes('allorigins.win/get'))).toHaveLength(2);
  });

  it('keeps external source errors out of the returned history envelope', async () => {
    const sensitiveMessage = 'Authorization=Bearer secret-token';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(sensitiveMessage)));

    try {
      const result = await fetchEastmoneyTurnoverHistory(
        { proxyMode: 'custom', customProxyUrl: 'https://proxy.example/?url={{url}}' },
        { fetchedAt: '2026-08-14T00:00:00.000Z', tradingDate: '2026-08-13' },
      );

      expect(result).toMatchObject({ status: 'MISSING', reason: 'TURNOVER_HISTORY_SOURCE_ERROR' });
      expect(JSON.stringify(result)).not.toContain(sensitiveMessage);
      expect(warn).toHaveBeenCalled();
      expect(warn.mock.calls.at(-1)?.[1]).toEqual({ code: 'UNKNOWN_ERROR', name: 'Error' });
      expect(JSON.stringify(warn.mock.calls)).not.toContain(sensitiveMessage);
    } finally {
      warn.mockRestore();
    }
  });
});
